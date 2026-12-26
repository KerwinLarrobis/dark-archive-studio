import type { ProviderAvailabilityStatus } from "@dark-archive/shared";
import type { AudioCandidate, AudioSearchContext, RemoteAudioProvider } from "./audio-provider-types.js";
import { FreesoundAudioProvider } from "./freesound-audio-provider.js";
import { InternetArchiveAudioProvider } from "./internet-archive-audio-provider.js";
import { OpenverseAudioProvider } from "./openverse-audio-provider.js";
import { WikimediaCommonsAudioProvider } from "./wikimedia-commons-audio-provider.js";

type RegisteredAudioProvider = RemoteAudioProvider & { priority: number };

const dedupeKey = (candidate: AudioCandidate): string =>
  [candidate.provider, candidate.providerRecordId, candidate.sourcePageUrl, candidate.remoteUrl, candidate.title.toLowerCase()]
    .filter(Boolean)
    .join("::");

export class AudioProviderRegistry {
  private readonly wikimedia = new WikimediaCommonsAudioProvider();
  private readonly openverse = new OpenverseAudioProvider();
  private readonly freesound = new FreesoundAudioProvider();
  private readonly internetArchive = new InternetArchiveAudioProvider();

  private providers(context?: AudioSearchContext): RegisteredAudioProvider[] {
    const role = context?.role ?? "cue";
    return [
      Object.assign(this.freesound, { priority: role === "cue" ? 100 : 68 }),
      Object.assign(this.openverse, { priority: role === "music" ? 94 : 82 }),
      Object.assign(this.wikimedia, { priority: role === "music" ? 90 : 84 }),
      Object.assign(this.internetArchive, { priority: role === "music" ? 78 : 62 })
    ];
  }

  getAvailability(): Record<string, ProviderAvailabilityStatus> {
    return Object.fromEntries(this.providers().map((provider) => [provider.id, provider.getAvailability()]));
  }

  async search(query: string, limit: number, context?: AudioSearchContext): Promise<AudioCandidate[]> {
    const providers = this.providers(context).filter((provider) => provider.isEnabled());
    const settled = await Promise.allSettled(
      providers.map(async (provider) => ({
        priority: provider.priority,
        items: await provider.search(query, Math.max(limit, 4), context)
      }))
    );

    const collected: Array<AudioCandidate & { __priority: number }> = [];
    for (const result of settled) {
      if (result.status !== "fulfilled") {
        continue;
      }
      collected.push(...result.value.items.map((item) => ({ ...item, __priority: result.value.priority })));
    }

    const seen = new Set<string>();
    return collected
      .sort((left, right) => right.__priority - left.__priority)
      .filter((candidate) => {
        const key = dedupeKey(candidate);
        if (seen.has(key)) {
          return false;
        }
        seen.add(key);
        return true;
      })
      .slice(0, limit)
      .map(({ __priority, ...candidate }) => candidate);
  }
}
