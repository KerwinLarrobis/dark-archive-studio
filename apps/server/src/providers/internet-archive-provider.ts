import { appConfig } from "../config.js";
import type { AssetCandidate, ProviderSearchContext, SourceProvider } from "./provider-types.js";

interface InternetArchiveSearchResponse {
  response?: {
    docs?: Array<{
      identifier?: string;
      title?: string;
      mediatype?: string;
      description?: string | string[];
      creator?: string | string[];
      year?: string;
      date?: string;
      licenseurl?: string;
      subject?: string | string[];
    }>;
  };
}

const toArray = (value?: string | string[]): string[] => {
  if (!value) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
};

const archiveAssetType = (mediaType?: string): AssetCandidate["assetType"] => {
  switch ((mediaType ?? "").toLowerCase()) {
    case "texts":
      return "document";
    case "image":
      return "photo";
    case "movies":
      return "archival-scan";
    default:
      return "document";
  }
};

export class InternetArchiveProvider implements SourceProvider {
  readonly id = "internet-archive" as const;

  isEnabled(): boolean {
    return appConfig.providerInternetArchiveEnabled;
  }

  getAvailability() {
    return {
      enabled: appConfig.providerInternetArchiveEnabled,
      ready: this.isEnabled(),
      configured: true,
      authConfigured: false,
      authMode: "none" as const,
      note: "Internet Archive public search ready."
    };
  }

  async search(query: string, limit: number, context?: ProviderSearchContext): Promise<AssetCandidate[]> {
    if (!this.isEnabled()) {
      return [];
    }

    const advancedQuery = `(${query}) AND mediatype:(image OR texts)`;
    const params = new URLSearchParams({
      q: advancedQuery,
      "fl[]": "identifier,title,mediatype,description,creator,year,date,licenseurl,subject",
      rows: String(Math.max(limit, 6)),
      output: "json"
    });
    const response = await fetch(`https://archive.org/advancedsearch.php?${params.toString()}`, {
      headers: {
        "User-Agent": "DarkArchiveAutomator/0.1",
        Accept: "application/json"
      }
    });

    if (!response.ok) {
      throw new Error(`Internet Archive request failed: ${response.status}`);
    }

    const payload = (await response.json()) as InternetArchiveSearchResponse;
    return (payload.response?.docs ?? [])
      .map((item) => {
        const identifier = item.identifier?.trim();
        if (!identifier) {
          return undefined;
        }

        const title = item.title?.trim() || query;
        const sourcePageUrl = `https://archive.org/details/${encodeURIComponent(identifier)}`;
        const thumbnailUrl = `https://archive.org/services/img/${encodeURIComponent(identifier)}`;
        const license = item.licenseurl || "Internet Archive public item";
        return {
          provider: "internet-archive" as const,
          title,
          remoteUrl: thumbnailUrl,
          thumbnailUrl,
          sourcePageUrl,
          license,
          rightsSummary: license,
          attribution: toArray(item.creator)[0],
          query,
          searchText: [title, ...toArray(item.description), ...toArray(item.subject)].filter(Boolean).join(" "),
          providerRecordId: identifier,
          assetType: archiveAssetType(item.mediatype),
          evidenceClassification: item.mediatype === "image" ? "archival-context" : "era-context",
          providerPriority: 64,
          year: item.year || item.date?.slice(0, 4),
          usableAsVisual: true,
          rightsCleared: !/restricted|unknown/i.test(license),
          notes: item.mediatype === "texts" ? ["Thumbnail preview only; item is primarily documentary context."] : undefined
        } satisfies AssetCandidate;
      })
      .filter((item): item is AssetCandidate => Boolean(item))
      .slice(0, limit);
  }
}
