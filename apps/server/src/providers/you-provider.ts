import { appConfig } from "../config.js";
import type { AssetCandidate, ProviderSearchContext, SourceProvider } from "./provider-types.js";

interface YouSearchWebResult {
  url?: string;
  title?: string;
  description?: string;
  snippets?: string[];
  thumbnail_url?: string;
  page_age?: string;
}

interface YouSearchResponse {
  results?: {
    web?: YouSearchWebResult[];
  };
}

const tokenize = (value: string): string[] =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 3);

const countMatches = (haystack: string, tokens: string[]): number =>
  tokens.reduce((count, token) => count + (haystack.includes(token) ? 1 : 0), 0);

const uniqueStrings = (values: Array<string | undefined>): string[] =>
  Array.from(
    new Set(
      values
        .map((value) => value?.replace(/\s+/g, " ").trim())
        .filter((value): value is string => Boolean(value))
    )
  );

const nonNarrativeTitlePattern =
  /\b(latest news|latest photos|latest videos|topic|tag|category|gallery|images|photo gallery|video gallery|results|search)\b/i;
const nonNarrativePathPattern = /\/(?:topic|topics|tag|tags|category|categories|gallery|galleries|photos|images|search)(?:\/|$)/i;
const narrativeVerbPattern =
  /\b(killed|died|missing|disappeared|found|reported|investigated|collapsed|burned|burnt|crashed|survived|searched|arrested|witnessed|opened|closed|abandoned|haunted|claimed|injured|rescued|vanished|discovered)\b/i;

const looksNarrativeEnough = (title: string, snippets: string[], url: string): boolean => {
  if (nonNarrativeTitlePattern.test(title) || nonNarrativePathPattern.test(url)) {
    return false;
  }

  const narrativeSnippetCount = snippets.filter((snippet) => narrativeVerbPattern.test(snippet)).length;
  return narrativeSnippetCount >= 2;
};

export class YouProvider implements SourceProvider {
  readonly id = "you" as const;

  isEnabled(): boolean {
    return appConfig.providerYouEnabled && Boolean(appConfig.youApiKey);
  }

  getAvailability() {
    return {
      enabled: appConfig.providerYouEnabled,
      ready: this.isEnabled(),
      configured: Boolean(appConfig.youApiKey),
      authConfigured: Boolean(appConfig.youApiKey),
      authMode: "api-key" as const,
      note: this.isEnabled()
        ? "You.com Search API ready for narrative-first discovery."
        : "Enable with PROVIDER_YOU_ENABLED=true and YOU_API_KEY."
    };
  }

  async search(query: string, limit: number, context?: ProviderSearchContext): Promise<AssetCandidate[]> {
    if (!this.isEnabled()) {
      return [];
    }

    const count = Math.max(1, Math.min(limit, appConfig.discoveryMaxResultsPerSearch));
    const params = new URLSearchParams({
      query,
      count: String(count)
    });
    const response = await fetch(`https://ydc-index.io/v1/search?${params.toString()}`, {
      headers: {
        "User-Agent": "DarkArchiveAutomator/0.1",
        Accept: "application/json",
        "X-API-Key": appConfig.youApiKey
      }
    });

    if (!response.ok) {
      throw new Error(`You search request failed: ${response.status}`);
    }

    const payload = (await response.json()) as YouSearchResponse;
    const queryTokens = tokenize([query, context?.storyTitle, context?.location, ...(context?.tags ?? [])].filter(Boolean).join(" "));

    return (payload.results?.web ?? [])
      .map((result) => {
        const title = result.title?.trim();
        const sourcePageUrl = result.url?.trim();
        if (!title || !sourcePageUrl) {
          return undefined;
        }

        const snippets = uniqueStrings([result.description, ...(result.snippets ?? [])]).slice(0, 4);
        if (!looksNarrativeEnough(title, snippets, sourcePageUrl)) {
          return undefined;
        }

        const searchText = [title, ...snippets].join(" ");
        const normalized = searchText.toLowerCase();
        const titleMatches = countMatches(title.toLowerCase(), queryTokens);
        const searchMatches = countMatches(normalized, queryTokens);
        const evidenceClassification =
          titleMatches >= 2 || searchMatches >= 4
            ? "actual-case"
            : searchMatches >= 2
              ? "actual-location"
              : "archival-context";
        const providerPriority =
          evidenceClassification === "actual-case"
            ? 104
            : evidenceClassification === "actual-location"
              ? 96
              : 90;

        return {
          provider: "you" as const,
          title,
          remoteUrl: result.thumbnail_url,
          thumbnailUrl: result.thumbnail_url,
          sourcePageUrl,
          license: "Narrative web result discovered via You.com Search API",
          rightsSummary: "Review the linked page for reuse rights.",
          attribution: (() => {
            try {
              return new URL(sourcePageUrl).hostname;
            } catch {
              return "web";
            }
          })(),
          query,
          searchText,
          providerRecordId: sourcePageUrl,
          assetType: "document" as const,
          evidenceClassification,
          providerPriority,
          year: result.page_age?.slice(0, 4),
          usableAsVisual: Boolean(result.thumbnail_url),
          rightsCleared: false,
          notes: snippets
        } satisfies AssetCandidate;
      })
      .filter((candidate): candidate is AssetCandidate => Boolean(candidate))
      .slice(0, count);
  }
}
