import { appConfig } from "../config.js";
import type { AssetCandidate, ProviderSearchContext, SourceProvider } from "./provider-types.js";

interface DvidsSearchResponse {
  results?: Array<{
    id?: string;
    title?: string;
    type?: string;
    short_description?: string;
    keywords?: string;
    source_file?: string;
    thumbnail?: string;
    url?: string;
    credit?: string;
    branch?: string;
    unit_name?: string;
    date_published?: string;
  }>;
}

const dvidsAssetType = (value?: string): AssetCandidate["assetType"] => {
  switch ((value ?? "").toLowerCase()) {
    case "graphics":
      return "illustration";
    case "publication_issue":
      return "document";
    case "image":
    default:
      return "photo";
  }
};

export class DvidsProvider implements SourceProvider {
  readonly id = "dvids" as const;

  isEnabled(): boolean {
    return appConfig.providerDvidsEnabled && Boolean(appConfig.dvidsApiKey);
  }

  getAvailability() {
    return {
      enabled: appConfig.providerDvidsEnabled,
      ready: this.isEnabled(),
      configured: Boolean(appConfig.dvidsApiKey),
      authConfigured: Boolean(appConfig.dvidsApiKey),
      authMode: "api-key" as const,
      note: this.isEnabled() ? "DVIDS military imagery search ready." : "Requires DVIDS_API_KEY."
    };
  }

  async search(query: string, limit: number, context?: ProviderSearchContext): Promise<AssetCandidate[]> {
    if (!this.isEnabled()) {
      return [];
    }

    const params = new URLSearchParams({
      q: query,
      type: "image",
      max_results: String(Math.max(limit, 6)),
      api_key: appConfig.dvidsApiKey
    });

    const response = await fetch(`https://api.dvidshub.net/search?${params.toString()}`, {
      headers: {
        "User-Agent": "DarkArchiveAutomator/0.1",
        Accept: "application/json"
      }
    });

    if (!response.ok) {
      throw new Error(`DVIDS request failed: ${response.status}`);
    }

    const payload = (await response.json()) as DvidsSearchResponse;
    return (payload.results ?? [])
      .map((item) => {
        const title = item.title?.trim() || query;
        const rights = "Public affairs release via DVIDS";
        return {
          provider: "dvids" as const,
          title,
          remoteUrl: item.source_file || item.thumbnail,
          thumbnailUrl: item.thumbnail || item.source_file,
          sourcePageUrl: item.url || "https://www.dvidshub.net/",
          license: rights,
          rightsSummary: rights,
          attribution: item.credit || item.unit_name,
          query,
          searchText: [title, item.short_description, item.keywords, item.branch, item.unit_name]
            .filter(Boolean)
            .join(" "),
          providerRecordId: item.id,
          assetType: dvidsAssetType(item.type),
          evidenceClassification: context?.tags?.includes("military") ? "actual-location" : "archival-context",
          providerPriority: 76,
          year: item.date_published?.slice(0, 4),
          usableAsVisual: Boolean(item.source_file || item.thumbnail),
          rightsCleared: true
        } satisfies AssetCandidate;
      })
      .filter((item) => Boolean(item.sourcePageUrl))
      .slice(0, limit);
  }
}
