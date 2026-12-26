import { appConfig } from "../config.js";
import type { AssetCandidate, ProviderSearchContext, SourceProvider } from "./provider-types.js";

const aviationPattern = /\b(air|aircraft|plane|flight|pilot|airport|aviation|crash|midair|ntsb|faa)\b/i;
const marinePattern = /\b(ship|boat|marine|vessel|ferry|submarine|ocean|sea)\b/i;

export class NtsbProvider implements SourceProvider {
  readonly id = "ntsb" as const;

  isEnabled(): boolean {
    return appConfig.providerNtsbEnabled;
  }

  getAvailability() {
    return {
      enabled: appConfig.providerNtsbEnabled,
      ready: this.isEnabled(),
      configured: true,
      authConfigured: false,
      authMode: "none" as const,
      note: "Official NTSB report-reference adapter enabled for transport incidents."
    };
  }

  async search(query: string, _limit: number, context?: ProviderSearchContext): Promise<AssetCandidate[]> {
    if (!this.isEnabled() || (!aviationPattern.test(query) && !marinePattern.test(query) && !aviationPattern.test(context?.storyTitle ?? ""))) {
      return [];
    }

    const sourcePageUrl = `https://www.ntsb.gov/Pages/search.aspx?k=${encodeURIComponent(query)}`;
    return [
      {
        provider: "ntsb",
        title: `NTSB search reference: ${query}`,
        sourcePageUrl,
        license: "Official public NTSB reporting reference",
        rightsSummary: "Official public NTSB reporting reference",
        query,
        searchText: [query, context?.storyTitle, context?.location].filter(Boolean).join(" "),
        assetType: "official-report",
        evidenceClassification: "actual-case",
        providerPriority: 90,
        usableAsVisual: false,
        rightsCleared: true,
        notes: ["Official reference/search anchor for aviation or marine incident coverage."]
      }
    ];
  }
}
