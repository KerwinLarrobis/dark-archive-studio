import { appConfig } from "../config.js";
import type { AudioCandidate, AudioSearchContext, RemoteAudioProvider } from "./audio-provider-types.js";
import { stripHtml } from "../utils/text-utils.js";

interface WikimediaAudioQueryPage {
  title?: string;
  imageinfo?: Array<{
    url?: string;
    descriptionurl?: string;
    mime?: string;
    extmetadata?: Record<string, { value?: string }>;
  }>;
}

const excludedPattern = /\b(pdf|djvu|book|plate|frontispiece|scan|text page|poster|logo|diagram)\b/i;

const audioMimePattern = /^(audio\/|application\/ogg|audio\/x-flac)/i;

export class WikimediaCommonsAudioProvider implements RemoteAudioProvider {
  readonly id = "wikimedia-commons";

  isEnabled(): boolean {
    return appConfig.providerWikimediaEnabled;
  }

  getAvailability() {
    return {
      enabled: appConfig.providerWikimediaEnabled,
      ready: appConfig.providerWikimediaEnabled,
      configured: true,
      authConfigured: Boolean(appConfig.wikimediaAccessToken || appConfig.wikimediaClientId),
      authMode: appConfig.wikimediaAccessToken ? "token" : "public",
      note: "Free audio search from Wikimedia Commons."
    } as const;
  }

  async search(query: string, limit = 5, _context?: AudioSearchContext): Promise<AudioCandidate[]> {
    if (!this.isEnabled()) {
      return [];
    }

    const response = await fetch(
      `https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrlimit=${Math.max(
        limit * 3,
        10
      )}&prop=imageinfo&iiprop=url|mime|extmetadata&gsrsearch=${encodeURIComponent(query)}`,
      {
        headers: { "User-Agent": "DarkArchiveAutomator/0.1" }
      }
    );

    if (!response.ok) {
      throw new Error(`Wikimedia Commons audio request failed: ${response.status}`);
    }

    const payload = (await response.json()) as { query?: { pages?: Record<string, WikimediaAudioQueryPage> } };
    const pages = Object.values(payload.query?.pages ?? {});

    return pages
      .map((page) => {
        const info = page.imageinfo?.[0];
        const meta = info?.extmetadata ?? {};
        const title = (page.title ?? query).replace(/^File:/, "");
        const description = stripHtml(meta.ImageDescription?.value ?? "");
        const categories = stripHtml(meta.Categories?.value ?? "");
        const license = stripHtml(meta.LicenseShortName?.value ?? meta.Permission?.value ?? "Wikimedia Commons");
        const attribution = stripHtml(meta.Artist?.value ?? "");
        const searchText = [title, description, categories].join(" ").replace(/\s+/g, " ").trim();
        return {
          provider: "wikimedia-commons" as const,
          title,
          remoteUrl: info?.url || "",
          sourcePageUrl: info?.descriptionurl || "",
          license,
          attribution: attribution || undefined,
          query,
          searchText,
          mime: info?.mime
        };
      })
      .filter((candidate) => candidate.remoteUrl && candidate.sourcePageUrl && audioMimePattern.test(candidate.mime ?? "") && !excludedPattern.test(candidate.title))
      .slice(0, limit);
  }
}
