import { appConfig } from "../config.js";
import type { AudioCandidate, AudioSearchContext, RemoteAudioProvider } from "./audio-provider-types.js";

interface OpenverseAudioResponse {
  results?: Array<{
    id?: string;
    title?: string;
    url?: string;
    foreign_landing_url?: string;
    creator?: string;
    license?: string;
    license_version?: string;
    license_url?: string;
    tags?: Array<{ name?: string }>;
    duration?: number;
    filetype?: string;
  }>;
}

const rejectedTokens = /\b(upbeat|happy|jolly|comedy|cheerful|ukulele|podcast|speech|tutorial|voice test|beep|sine|demo|placeholder)\b/i;

export class OpenverseAudioProvider implements RemoteAudioProvider {
  readonly id = "openverse";

  isEnabled(): boolean {
    return appConfig.providerOpenverseEnabled;
  }

  getAvailability() {
    return {
      enabled: appConfig.providerOpenverseEnabled,
      ready: appConfig.providerOpenverseEnabled,
      configured: true,
      authConfigured: false,
      authMode: "public",
      note: "Public Openverse audio search for free music and SFX."
    } as const;
  }

  async search(query: string, limit: number, context?: AudioSearchContext): Promise<AudioCandidate[]> {
    if (!this.isEnabled()) {
      return [];
    }

    const response = await fetch(
      `https://api.openverse.org/v1/audio/?q=${encodeURIComponent(query)}&page_size=${Math.max(limit * 2, 8)}`,
      {
        headers: { "User-Agent": "DarkArchiveAutomator/0.1" }
      }
    );
    if (!response.ok) {
      throw new Error(`Openverse audio request failed: ${response.status}`);
    }

    const payload = (await response.json()) as OpenverseAudioResponse;
    return (payload.results ?? [])
      .map((entry) => {
        const title = (entry.title ?? query).trim();
        const tagNames = (entry.tags ?? []).map((tag) => tag.name?.trim()).filter((tag): tag is string => Boolean(tag));
        const license = [entry.license, entry.license_version].filter(Boolean).join(" ") || entry.license_url || "Openverse";
        const searchText = [title, entry.creator, ...tagNames].filter(Boolean).join(" ").trim();
        return {
          provider: "openverse" as const,
          title,
          remoteUrl: entry.url ?? "",
          sourcePageUrl: entry.foreign_landing_url ?? entry.url ?? "",
          license,
          attribution: entry.creator || undefined,
          query,
          searchText,
          mime: entry.filetype ? `audio/${entry.filetype}` : undefined,
          providerRecordId: entry.id,
          durationSeconds: typeof entry.duration === "number" ? Math.max(entry.duration / 1000, 0) : undefined,
          tags: tagNames
        } satisfies AudioCandidate;
      })
      .filter((candidate) => candidate.remoteUrl && candidate.sourcePageUrl)
      .filter((candidate) => !rejectedTokens.test(`${candidate.title} ${candidate.searchText ?? ""}`))
      .filter((candidate) => {
        if (context?.role === "music") {
          return /\b(music|ambient|drone|dark|mystery|tension|score|soundtrack|underscore|cinematic|atmosphere)\b/i.test(
            `${candidate.title} ${candidate.searchText ?? ""}`
          );
        }

        return true;
      })
      .slice(0, limit);
  }
}
