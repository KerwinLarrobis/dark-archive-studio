import type { AssetCandidate } from "./provider-types.js";

export class PixabayProvider {
  constructor(private readonly apiKey: string) {}

  isEnabled(): boolean {
    return Boolean(this.apiKey);
  }

  async search(query: string, limit = 5): Promise<AssetCandidate[]> {
    if (!this.apiKey) {
      return [];
    }

    const response = await fetch(
      `https://pixabay.com/api/?key=${encodeURIComponent(this.apiKey)}&q=${encodeURIComponent(query)}&image_type=photo&per_page=${limit}`
    );

    if (!response.ok) {
      throw new Error(`Pixabay request failed: ${response.status}`);
    }

    const payload = (await response.json()) as {
      hits?: Array<{
        largeImageURL?: string;
        pageURL?: string;
        user?: string;
        tags?: string;
      }>;
    };

    return (payload.hits ?? [])
      .slice(0, limit)
      .map((hit) => ({
        provider: "pixabay" as const,
        title: hit.tags || query,
        remoteUrl: hit.largeImageURL || "",
        thumbnailUrl: hit.largeImageURL || "",
        sourcePageUrl: hit.pageURL || "",
        license: "Pixabay Free Stock",
        rightsSummary: "Pixabay Free Stock",
        attribution: hit.user,
        query,
        searchText: [hit.tags, hit.user].filter(Boolean).join(" "),
        assetType: "stock-photo",
        evidenceClassification: "generic-context",
        providerPriority: 20,
        rightsCleared: true,
        usableAsVisual: true
      }))
      .filter((item) => item.remoteUrl && item.sourcePageUrl);
  }
}
