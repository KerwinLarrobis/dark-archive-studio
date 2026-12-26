import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { appConfig } from "../config.js";
import type { AssetCandidate } from "./provider-types.js";

interface LocSearchResult {
  title?: string;
  image?: {
    full?: string;
    thumb?: string;
  };
  links?: {
    item?: string;
  };
}

interface LocItemResponse {
  unrestricted?: boolean;
  item?: {
    title?: string;
    link?: string;
    service_medium?: string;
    rights_information?: string;
    creators?: Array<{ creator?: string }>;
  };
}

interface LocCacheRecord {
  Title?: string;
  Url?: string;
  Preview_url?: string[];
  Rights?: string[];
  Contributors?: Array<{ Name?: string }>;
  Description?: string[];
  Subjects?: string[];
  Location_text?: string[];
}

const tokenize = (value: string): string[] =>
  value
    .toLowerCase()
    .split(/\s+/)
    .map((token) => token.replace(/[^a-z0-9]/g, ""))
    .filter(Boolean);

const scoreTitle = (query: string, title: string): number => {
  const tokens = tokenize(query);
  const target = title.toLowerCase();
  return tokens.reduce((score, token) => score + (target.includes(token) ? 2 : 0), 0);
};

export class LocFreeToUseProvider {
  private cacheRecords?: LocCacheRecord[];

  private cachePath(): string {
    return path.join(appConfig.cacheDir, "loc-free-to-use-metadata.json");
  }

  private getCacheRecords(): LocCacheRecord[] {
    if (this.cacheRecords) {
      return this.cacheRecords;
    }

    const filePath = this.cachePath();
    if (!existsSync(filePath)) {
      this.cacheRecords = [];
      return this.cacheRecords;
    }

    this.cacheRecords = JSON.parse(readFileSync(filePath, "utf8")) as LocCacheRecord[];
    return this.cacheRecords;
  }

  private searchLocalCache(query: string, limit: number): AssetCandidate[] {
    const records = this.getCacheRecords();
    const candidates: Array<AssetCandidate & { score: number }> = [];

    for (const record of records) {
      const rights = record.Rights?.join(" ").toLowerCase() ?? "";
      if (!/no known restrictions|free to use and reuse|public domain/.test(rights)) {
        continue;
      }

      const remoteUrl = record.Preview_url?.find((url) => /\.(jpe?g|png|jp2)/i.test(url) && !/\.gif/i.test(url))?.split("#")[0];
      if (!remoteUrl) {
        continue;
      }

      const title = record.Title ?? query;
      const searchText = [title, ...(record.Description ?? []), ...(record.Subjects ?? []), ...(record.Location_text ?? [])].join(" ");
      const score = scoreTitle(query, searchText);
      if (score <= 0) {
        continue;
      }

      candidates.push({
        provider: "library-of-congress",
        title,
        remoteUrl,
        thumbnailUrl: remoteUrl,
        sourcePageUrl: record.Url ?? remoteUrl,
        license: record.Rights?.find((value) => /no known restrictions|free to use and reuse|public domain/i.test(value)) ?? "No known restrictions on publication.",
        rightsSummary: record.Rights?.find((value) => /no known restrictions|free to use and reuse|public domain/i.test(value)) ?? "No known restrictions on publication.",
        attribution: record.Contributors?.[0]?.Name,
        query,
        searchText,
        assetType: /newspaper|news/i.test(searchText) ? "newspaper" : "photo",
        evidenceClassification: "archival-context",
        providerPriority: 78,
        rightsCleared: true,
        usableAsVisual: true,
        score
      });
    }

    return candidates
      .sort((left, right) => right.score - left.score)
      .slice(0, limit)
      .map(({ score: _score, ...candidate }) => candidate);
  }

  private async fetchItem(itemUrl: string): Promise<LocItemResponse | undefined> {
    const response = await fetch(`${itemUrl}${itemUrl.includes("?") ? "&" : "?"}fo=json`, {
      headers: { "User-Agent": "DarkArchiveAutomator/0.1" }
    });

    if (!response.ok) {
      return undefined;
    }

    return (await response.json()) as LocItemResponse;
  }

  async search(query: string, limit = 3): Promise<AssetCandidate[]> {
    try {
      const response = await fetch(
        `https://www.loc.gov/pictures/search/?q=${encodeURIComponent(query)}&fo=json&c=${Math.max(limit * 4, 8)}`,
        {
          headers: { "User-Agent": "DarkArchiveAutomator/0.1" }
        }
      );

      if (!response.ok) {
        throw new Error(`Library of Congress search failed: ${response.status}`);
      }

      const payload = (await response.json()) as { results?: LocSearchResult[] };
      const results = payload.results ?? [];
      const candidates: Array<AssetCandidate & { score: number }> = [];

      for (const result of results) {
        const itemUrl = result.links?.item;
        if (!itemUrl) {
          continue;
        }

        const item = await this.fetchItem(itemUrl);
        if (!item?.unrestricted) {
          continue;
        }

        const remoteUrl = item.item?.service_medium || result.image?.full || result.image?.thumb;
        if (!remoteUrl) {
          continue;
        }

        const title = item.item?.title || result.title || query;
        candidates.push({
          provider: "library-of-congress",
          title,
          remoteUrl,
          thumbnailUrl: result.image?.thumb || remoteUrl,
          sourcePageUrl: item.item?.link || itemUrl,
          license: item.item?.rights_information || "No known restrictions on publication",
          rightsSummary: item.item?.rights_information || "No known restrictions on publication",
          attribution: item.item?.creators?.[0]?.creator,
          query,
          searchText: title,
          assetType: /newspaper|news/i.test(title) ? "newspaper" : "photo",
          evidenceClassification: "archival-context",
          providerPriority: 78,
          rightsCleared: true,
          usableAsVisual: true,
          score: scoreTitle(query, title)
        });
      }

      if (candidates.length > 0) {
        return candidates
          .sort((left, right) => right.score - left.score)
          .slice(0, limit)
          .map(({ score: _score, ...candidate }) => candidate);
      }
    } catch {
      // Fall through to the local metadata cache when live LOC search is blocked.
    }

    return this.searchLocalCache(query, limit);
  }
}
