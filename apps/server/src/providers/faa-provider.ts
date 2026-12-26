import { appConfig } from "../config.js";
import type { AssetCandidate, ProviderSearchContext, SourceProvider } from "./provider-types.js";

const aviationPattern = /\b(air|aircraft|plane|flight|pilot|airport|aviation|faa|runway|cockpit|midair)\b/i;

export class FaaProvider implements SourceProvider {
  readonly id = "faa" as const;

  isEnabled(): boolean {
    return appConfig.providerFaaEnabled;
  }

  getAvailability() {
    return {
      enabled: appConfig.providerFaaEnabled,
      ready: this.isEnabled(),
      configured: true,
      authConfigured: false,
      authMode: "none" as const,
      note: "Official FAA reference adapter enabled for aviation cases."
    };
  }

  async search(query: string, _limit: number, context?: ProviderSearchContext): Promise<AssetCandidate[]> {
    if (!this.isEnabled() || (!aviationPattern.test(query) && !aviationPattern.test(context?.storyTitle ?? ""))) {
      return [];
    }

    const sourcePageUrl = `https://www.faa.gov/search?search_api_fulltext=${encodeURIComponent(query)}`;
    return [
      {
        provider: "faa",
        title: `FAA search reference: ${query}`,
        sourcePageUrl,
        license: "Official public FAA reference",
        rightsSummary: "Official public FAA reference",
        query,
        searchText: [query, context?.storyTitle, context?.location].filter(Boolean).join(" "),
        assetType: "official-report",
        evidenceClassification: "actual-case",
        providerPriority: 82,
        usableAsVisual: false,
        rightsCleared: true,
        notes: ["Official FAA reference/search anchor for aviation cases."]
      }
    ];
  }
}
