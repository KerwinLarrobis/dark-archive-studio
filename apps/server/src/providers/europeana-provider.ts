import { appConfig } from "../config.js";
import type { AssetCandidate, ProviderSearchContext, SourceProvider } from "./provider-types.js";

interface EuropeanaSearchResponse {
  items?: Array<{
    id?: string;
    title?: string[];
    dcCreator?: string[];
    edmPreview?: string[];
    guid?: string;
    rights?: string[];
    year?: string[];
    type?: string;
    dataProvider?: string[];
    edmPlaceLabel?: Array<{ def?: string[] }>;
  }>;
}

const typeToAssetType = (value?: string): AssetCandidate["assetType"] => {
  const lowered = value?.toLowerCase() ?? "";
  if (lowered.includes("text")) {
    return "document";
  }
  if (lowered.includes("image")) {
    return "photo";
  }
  return "archival-scan";
};

export class EuropeanaProvider implements SourceProvider {
  readonly id = "europeana" as const;

  isEnabled(): boolean {
    return appConfig.providerEuropeanaEnabled && Boolean(appConfig.europeanaApiKey);
  }

  getAvailability() {
    return {
      enabled: appConfig.providerEuropeanaEnabled,
      ready: this.isEnabled(),
      configured: Boolean(appConfig.europeanaApiKey),
      authConfigured: Boolean(appConfig.europeanaApiKey),
      authMode: "api-key" as const,
      note: this.isEnabled() ? "Europeana archival search ready." : "Requires EUROPEANA_API_KEY."
    };
  }

  async search(query: string, limit: number, context?: ProviderSearchContext): Promise<AssetCandidate[]> {
    if (!this.isEnabled()) {
      return [];
    }

    const response = await fetch(
      `https://api.europeana.eu/record/v2/search.json?wskey=${encodeURIComponent(appConfig.europeanaApiKey)}&rows=${Math.max(
        limit,
        6
      )}&query=${encodeURIComponent(query)}`,
      {
        headers: {
          "User-Agent": "DarkArchiveAutomator/0.1",
          Accept: "application/json"
        }
      }
    );

    if (!response.ok) {
      throw new Error(`Europeana request failed: ${response.status}`);
    }

    const payload = (await response.json()) as EuropeanaSearchResponse;
    return (payload.items ?? [])
      .map((item) => {
        const title = item.title?.[0]?.trim() || query;
        const preview = item.edmPreview?.[0];
        const rights = item.rights?.[0] ?? "Europeana item";
        const place = item.edmPlaceLabel?.flatMap((entry) => entry.def ?? []).join(" ");
        return {
          provider: "europeana" as const,
          title,
          remoteUrl: preview,
          thumbnailUrl: preview,
          sourcePageUrl: item.guid || `https://www.europeana.eu/en/search?query=${encodeURIComponent(query)}`,
          license: rights,
          rightsSummary: rights,
          attribution: item.dcCreator?.[0] || item.dataProvider?.[0],
          query,
          searchText: [title, ...(item.dcCreator ?? []), place].filter(Boolean).join(" "),
          providerRecordId: item.id,
          assetType: typeToAssetType(item.type),
          evidenceClassification: "archival-context",
          providerPriority: 70,
          year: item.year?.[0],
          usableAsVisual: Boolean(preview),
          rightsCleared: !/copyright|restricted|unknown/i.test(rights)
        } satisfies AssetCandidate;
      })
      .filter((item) => Boolean(item.sourcePageUrl))
      .slice(0, limit);
  }
}
