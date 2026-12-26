import type { AssetCandidate } from "./provider-types.js";

interface MetSearchResponse {
  total?: number;
  objectIDs?: number[];
}

interface MetObjectResponse {
  objectID?: number;
  title?: string;
  objectName?: string;
  artistDisplayName?: string;
  primaryImageSmall?: string;
  objectURL?: string;
  isPublicDomain?: boolean;
  objectDate?: string;
  medium?: string;
  culture?: string;
  tags?: Array<{ term?: string }>;
}

const scaryArtPattern =
  /\b(witch|demon|devil|ghost|monster|creature|mask|nun|monk|priest|doll|occult|ritual|shadow|figure|death|grave|skull|night|bats?|church|forest|woods|soldier|war|apparition)\b/i;
const usefulObjectPattern = /\b(print|painting|drawing|etching|engraving|woodcut|photograph|sculpture|illustration|mask|armor)\b/i;

const buildSearchText = (item: MetObjectResponse): string =>
  [
    item.title,
    item.objectName,
    item.artistDisplayName,
    item.objectDate,
    item.medium,
    item.culture,
    ...(item.tags ?? []).map((tag) => tag.term ?? "")
  ]
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

export class MetMuseumProvider {
  async search(query: string, limit = 5): Promise<AssetCandidate[]> {
    const searchResponse = await fetch(
      `https://collectionapi.metmuseum.org/public/collection/v1/search?hasImages=true&q=${encodeURIComponent(query)}`,
      { headers: { "User-Agent": "DarkArchiveAutomator/0.1" } }
    );

    if (!searchResponse.ok) {
      throw new Error(`Met Museum search failed: ${searchResponse.status}`);
    }

    const searchPayload = (await searchResponse.json()) as MetSearchResponse;
    const objectIds = (searchPayload.objectIDs ?? []).slice(0, Math.max(limit * 4, 10));
    const results = await Promise.allSettled(
      objectIds.map(async (objectId) => {
        const response = await fetch(`https://collectionapi.metmuseum.org/public/collection/v1/objects/${objectId}`, {
          headers: { "User-Agent": "DarkArchiveAutomator/0.1" }
        });
        if (!response.ok) {
          throw new Error(`Met object lookup failed: ${response.status}`);
        }
        return (await response.json()) as MetObjectResponse;
      })
    );

    return results
      .flatMap((result) => (result.status === "fulfilled" ? [result.value] : []))
      .filter((item) => item.isPublicDomain && item.primaryImageSmall && item.objectURL)
      .map((item) => {
        const title = item.title?.trim() || query;
        const searchText = buildSearchText(item);
        return {
          provider: "met-museum" as const,
          title,
          remoteUrl: item.primaryImageSmall!,
          thumbnailUrl: item.primaryImageSmall!,
          sourcePageUrl: item.objectURL!,
          license: "Public Domain via The Met Open Access",
          rightsSummary: "Public Domain via The Met Open Access",
          attribution: item.artistDisplayName || undefined,
          query,
          searchText,
          assetType: /photograph/i.test(searchText) ? "photo" : "illustration",
          evidenceClassification: "era-context",
          providerPriority: 28,
          rightsCleared: true,
          usableAsVisual: true
        };
      })
      .filter((candidate) => usefulObjectPattern.test(candidate.searchText ?? candidate.title) || scaryArtPattern.test(candidate.searchText ?? candidate.title))
      .sort((left, right) => {
        const leftScore = (scaryArtPattern.test(left.searchText ?? left.title) ? 4 : 0) + (usefulObjectPattern.test(left.searchText ?? left.title) ? 2 : 0);
        const rightScore = (scaryArtPattern.test(right.searchText ?? right.title) ? 4 : 0) + (usefulObjectPattern.test(right.searchText ?? right.title) ? 2 : 0);
        return rightScore - leftScore;
      })
      .slice(0, limit);
  }
}
