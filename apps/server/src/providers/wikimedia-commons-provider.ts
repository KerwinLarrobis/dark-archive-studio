import { appConfig } from "../config.js";
import { stripHtml } from "../utils/text-utils.js";
import type { AssetCandidate } from "./provider-types.js";

interface WikimediaQueryPage {
  title?: string;
  imageinfo?: Array<{
    thumburl?: string;
    url?: string;
    descriptionurl?: string;
    extmetadata?: Record<string, { value?: string }>;
  }>;
}

const alwaysExcludedPattern = /\b(map|locator|flag|logo|seal|coat of arms|diagram|chart|icon|poster|stamp|pdf|djvu|volume|frontispiece|plate)\b/i;
const illustrationPattern = /\b(drawing|sketch|painting|illustration|engraving|etching|woodcut|print)\b/i;
const artFriendlyQueryPattern =
  /\b(public domain|illustration|engraving|etching|woodcut|painting|drawing|folklore|occult|ritual|witch|devil|demon|monster|creature|cryptid|figure|shadow|ghost|nun|monk|doll|mask|priest)\b/i;

const photoPattern = /\b(photo|photograph|photographs|image|ghost town|buildings|bodie|street|house|ruin|mine)\b/i;
const scaryArtPattern =
  /\b(illustration|engraving|etching|woodcut|painting|drawing|devil|demon|witch|monster|creature|cryptid|ghost|shadow|figure|nun|monk|doll|ritual|occult|mask|soldier)\b/i;

export class WikimediaCommonsProvider {
  async search(query: string, limit = 6): Promise<AssetCandidate[]> {
    const url = `https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrlimit=${Math.max(
      limit * 2,
      8
    )}&prop=imageinfo&iiprop=url|mime|extmetadata&iiurlwidth=1920&gsrsearch=${encodeURIComponent(query)}`;
    const requestWithHeaders = async (headers: Record<string, string>) =>
      await fetch(url, { headers });
    const baseHeaders: Record<string, string> = { "User-Agent": "DarkArchiveAutomator/0.1" };
    const response =
      appConfig.wikimediaAccessToken
        ? await requestWithHeaders({
            ...baseHeaders,
            Authorization: `Bearer ${appConfig.wikimediaAccessToken}`
          }).then(async (result) => (result.ok ? result : await requestWithHeaders(baseHeaders)))
        : await requestWithHeaders(baseHeaders);

    if (!response.ok) {
      throw new Error(`Wikimedia Commons request failed: ${response.status}`);
    }

    const payload = (await response.json()) as { query?: { pages?: Record<string, WikimediaQueryPage> } };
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
          remoteUrl: info?.thumburl || info?.url || "",
          thumbnailUrl: info?.thumburl || info?.url || "",
          sourcePageUrl: info?.descriptionurl || "",
          license,
          rightsSummary: license,
          attribution: attribution || undefined,
          query,
          searchText,
          assetType: illustrationPattern.test(title) || illustrationPattern.test(searchText) ? "illustration" : "photo",
          evidenceClassification: photoPattern.test(searchText) ? "archival-context" : "era-context",
          providerPriority: 72,
          rightsCleared: !/unknown|non-free|copyright/i.test(license),
          usableAsVisual: true
        };
      })
      .filter((candidate) => {
        const artFriendly = artFriendlyQueryPattern.test(query);
        if (!candidate.remoteUrl || !candidate.sourcePageUrl) {
          return false;
        }

        if (/\.(pdf|djvu)$/i.test(candidate.title)) {
          return false;
        }

        if (!/\.(jpe?g|png)$/i.test(candidate.remoteUrl)) {
          return false;
        }

        if (alwaysExcludedPattern.test(candidate.title) || alwaysExcludedPattern.test(candidate.searchText ?? "")) {
          return false;
        }

        if (illustrationPattern.test(candidate.title) || illustrationPattern.test(candidate.searchText ?? "")) {
          return artFriendly && scaryArtPattern.test(candidate.searchText ?? candidate.title);
        }

        return photoPattern.test(candidate.searchText ?? candidate.title) || (artFriendly && scaryArtPattern.test(candidate.searchText ?? candidate.title));
      })
      .slice(0, limit);
  }
}
