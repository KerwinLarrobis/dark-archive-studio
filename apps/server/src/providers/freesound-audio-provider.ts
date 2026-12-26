import { appConfig } from "../config.js";
import type { AudioCandidate, AudioSearchContext, RemoteAudioProvider } from "./audio-provider-types.js";

interface FreesoundSearchResponse {
  results?: Array<{
    id?: number;
    url?: string;
    name?: string;
    tags?: string[];
    license?: string;
    type?: string;
    previews?: Record<string, string>;
  }>;
}

const noisyRejectPattern = /\b(joke|meme|voice test|test tone|tone generator|podcast|tutorial|spoken word|lecture|placeholder|demo|beep|sine)\b/i;

export class FreesoundAudioProvider implements RemoteAudioProvider {
  readonly id = "freesound";

  isEnabled(): boolean {
    return appConfig.providerFreesoundEnabled && Boolean(appConfig.freesoundApiKey);
  }

  getAvailability() {
    return {
      enabled: appConfig.providerFreesoundEnabled,
      ready: this.isEnabled(),
      configured: Boolean(appConfig.freesoundApiKey),
      authConfigured: Boolean(appConfig.freesoundApiKey),
      authMode: "api-key",
      note: this.isEnabled() ? "Freesound search ready for real SFX and ambience." : "Set FREESOUND_API_KEY to enable."
    } as const;
  }

  async search(query: string, limit: number, context?: AudioSearchContext): Promise<AudioCandidate[]> {
    if (!this.isEnabled()) {
      return [];
    }

    const filter =
      context?.role === "music"
        ? "duration:[20 TO 900] license:\"Creative Commons 0\" OR license:\"Attribution\""
        : "duration:[0 TO 30] license:\"Creative Commons 0\" OR license:\"Attribution\"";
    const response = await fetch(
      `https://freesound.org/apiv2/search/text/?query=${encodeURIComponent(query)}&fields=id,name,previews,license,type,tags,url&page_size=${Math.max(
        limit * 2,
        8
      )}&filter=${encodeURIComponent(filter)}`,
      {
        headers: {
          Authorization: `Token ${appConfig.freesoundApiKey}`,
          "User-Agent": "DarkArchiveAutomator/0.1"
        }
      }
    );
    if (!response.ok) {
      throw new Error(`Freesound request failed: ${response.status}`);
    }

    const payload = (await response.json()) as FreesoundSearchResponse;
    return (payload.results ?? [])
      .map((entry) => {
        const title = (entry.name ?? query).trim();
        const remoteUrl =
          entry.previews?.["preview-hq-mp3"] ??
          entry.previews?.["preview-hq-ogg"] ??
          entry.previews?.["preview-lq-mp3"] ??
          entry.previews?.["preview-lq-ogg"] ??
          "";
        const tags = (entry.tags ?? []).map((tag) => tag.trim()).filter(Boolean);
        return {
          provider: "freesound" as const,
          title,
          remoteUrl,
          sourcePageUrl: entry.url ?? "",
          license: entry.license ?? "Freesound",
          attribution: "Freesound contributor",
          query,
          searchText: [title, ...tags].join(" ").trim(),
          mime: entry.type ? `audio/${entry.type}` : undefined,
          providerRecordId: entry.id ? String(entry.id) : undefined,
          tags
        } satisfies AudioCandidate;
      })
      .filter((candidate) => candidate.remoteUrl && candidate.sourcePageUrl)
      .filter((candidate) => !noisyRejectPattern.test(`${candidate.title} ${candidate.searchText ?? ""}`))
      .filter((candidate) => {
        if (context?.role === "music") {
          return /\b(ambient|drone|dark|dread|mystery|suspense|cinematic|score|underscore|atmosphere|tension)\b/i.test(
            `${candidate.title} ${candidate.searchText ?? ""}`
          );
        }

        return true;
      })
      .slice(0, limit);
  }
}
