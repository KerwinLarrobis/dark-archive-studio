import { appConfig } from "../config.js";
import type { AudioCandidate, AudioSearchContext, RemoteAudioProvider } from "./audio-provider-types.js";

interface ArchiveSearchResponse {
  response?: {
    docs?: Array<{
      identifier?: string;
      title?: string;
      creator?: string;
      mediatype?: string;
    }>;
  };
}

interface ArchiveMetadataResponse {
  files?: Array<{
    name?: string;
    format?: string;
    source?: string;
  }>;
}

const audioNamePattern = /\.(mp3|wav|ogg|oga|flac|m4a|aac)$/i;
const rejectPattern = /\b(podcast|spoken word|lecture|lesson|tutorial|audiobook|speech)\b/i;

export class InternetArchiveAudioProvider implements RemoteAudioProvider {
  readonly id = "internet-archive";

  isEnabled(): boolean {
    return appConfig.providerInternetArchiveEnabled;
  }

  getAvailability() {
    return {
      enabled: appConfig.providerInternetArchiveEnabled,
      ready: appConfig.providerInternetArchiveEnabled,
      configured: true,
      authConfigured: false,
      authMode: "public",
      note: "Public Internet Archive audio search."
    } as const;
  }

  async search(query: string, limit: number, context?: AudioSearchContext): Promise<AudioCandidate[]> {
    if (!this.isEnabled()) {
      return [];
    }

    const roleBoost = context?.role === "music" ? " ambient OR drone OR soundtrack OR tension" : " sound OR effect OR ambience";
    const response = await fetch(
      `https://archive.org/advancedsearch.php?q=${encodeURIComponent(`mediatype:audio AND (${query}${roleBoost})`)}&fl[]=identifier&fl[]=title&fl[]=creator&rows=${Math.max(
        limit * 2,
        6
      )}&page=1&output=json`,
      {
        headers: { "User-Agent": "DarkArchiveAutomator/0.1" }
      }
    );
    if (!response.ok) {
      throw new Error(`Internet Archive audio search failed: ${response.status}`);
    }

    const payload = (await response.json()) as ArchiveSearchResponse;
    const docs = (payload.response?.docs ?? []).filter((doc) => doc.identifier);
    const results: AudioCandidate[] = [];

    for (const doc of docs) {
      if (results.length >= limit) {
        break;
      }

      try {
        const metadataResponse = await fetch(`https://archive.org/metadata/${encodeURIComponent(doc.identifier!)}`, {
          headers: { "User-Agent": "DarkArchiveAutomator/0.1" }
        });
        if (!metadataResponse.ok) {
          continue;
        }
        const metadata = (await metadataResponse.json()) as ArchiveMetadataResponse;
        const file = (metadata.files ?? []).find((entry) => entry.name && audioNamePattern.test(entry.name));
        if (!file?.name) {
          continue;
        }

        const title = (doc.title ?? file.name).trim();
        const searchText = [title, doc.creator, query].filter(Boolean).join(" ").trim();
        if (rejectPattern.test(searchText)) {
          continue;
        }

        results.push({
          provider: "internet-archive",
          title,
          remoteUrl: `https://archive.org/download/${encodeURIComponent(doc.identifier!)}/${encodeURIComponent(file.name)}`,
          sourcePageUrl: `https://archive.org/details/${encodeURIComponent(doc.identifier!)}`,
          license: "Internet Archive",
          attribution: doc.creator ?? undefined,
          query,
          searchText,
          providerRecordId: doc.identifier
        });
      } catch {
        continue;
      }
    }

    return results;
  }
}
