import type { AssetCandidate } from "./provider-types.js";

export class PexelsProvider {
  constructor(private readonly apiKey: string) {}

  isEnabled(): boolean {
    return Boolean(this.apiKey);
  }

  async search(query: string, limit = 5): Promise<AssetCandidate[]> {
    if (!this.apiKey) {
      return [];
    }

    const response = await fetch(
      `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=${limit}`,
      {
        headers: {
          Authorization: this.apiKey
        }
      }
    );

    if (!response.ok) {
      throw new Error(`Pexels request failed: ${response.status}`);
    }

    const payload = (await response.json()) as {
      photos?: Array<{
        alt?: string;
        url?: string;
        photographer?: string;
        src?: { large2x?: string; large?: string; original?: string };
      }>;
    };

    return (payload.photos ?? [])
      .filter((photo) => photo.src?.large2x || photo.src?.large || photo.src?.original)
      .slice(0, limit)
      .map((photo) => ({
        provider: "pexels" as const,
        title: photo.alt || query,
        remoteUrl: photo.src?.large2x || photo.src?.large || photo.src?.original || "",
        thumbnailUrl: photo.src?.large || photo.src?.large2x || photo.src?.original || "",
        sourcePageUrl: photo.url || "",
        license: "Pexels Free Stock",
        rightsSummary: "Pexels Free Stock",
        attribution: photo.photographer,
        query,
        searchText: [photo.alt, photo.photographer].filter(Boolean).join(" "),
        assetType: "stock-photo",
        evidenceClassification: "generic-context",
        providerPriority: 22,
        rightsCleared: true,
        usableAsVisual: true
      }))
      .filter((item) => item.remoteUrl && item.sourcePageUrl);
  }
}
