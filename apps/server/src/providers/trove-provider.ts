import { appConfig } from "../config.js";
import type { AssetCandidate, ProviderSearchContext, SourceProvider } from "./provider-types.js";

interface TroveSearchArticle {
  id?: string | number;
  heading?: string;
  snippet?: string;
  title?: { value?: string; id?: string | number } | string;
  date?: string;
  troveUrl?: string;
  identifier?: string | Array<string | { value?: string }>;
}

interface TroveSearchCategory {
  records?: {
    article?: TroveSearchArticle | TroveSearchArticle[];
  };
}

interface TroveSearchResponse {
  category?: TroveSearchCategory | TroveSearchCategory[];
}

interface TroveArticleResponse {
  article?: {
    articleText?: string;
    snippet?: string;
    heading?: string;
    date?: string;
    troveUrl?: string;
    identifier?: string | Array<string | { value?: string }>;
    title?: { value?: string } | string;
  };
}

type TroveIdentifierValue = string | Array<string | { value?: string }> | undefined;
type TroveTitleValue = string | { value?: string; id?: string | number } | { value?: string } | undefined;

const toArray = <T>(value?: T | T[]): T[] => {
  if (value === undefined || value === null) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
};

const flattenIdentifier = (value: TroveIdentifierValue): string[] =>
  toArray(value)
    .map((entry) => (typeof entry === "string" ? entry : entry?.value))
    .filter((entry): entry is string => Boolean(entry?.trim()));

const titleValue = (value: TroveTitleValue): string | undefined =>
  typeof value === "string" ? value : value?.value;

const tokenize = (value: string): string[] =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 3);

const countMatches = (haystack: string, tokens: string[]): number =>
  tokens.reduce((count, token) => count + (haystack.includes(token) ? 1 : 0), 0);

const pickArticleText = (payload: TroveArticleResponse): string | undefined => {
  const raw = [payload.article?.articleText, payload.article?.snippet]
    .filter(Boolean)
    .join(" ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return raw || undefined;
};

export class TroveProvider implements SourceProvider {
  readonly id = "trove" as const;

  isEnabled(): boolean {
    return appConfig.providerTroveEnabled && Boolean(appConfig.troveApiKey);
  }

  getAvailability() {
    return {
      enabled: appConfig.providerTroveEnabled,
      ready: this.isEnabled(),
      configured: Boolean(appConfig.troveApiKey),
      authConfigured: Boolean(appConfig.troveApiKey),
      authMode: "api-key" as const,
      note: this.isEnabled()
        ? "Trove v3 newspaper article search ready for narrative-first historical lead collection."
        : "Optional. Enable with PROVIDER_TROVE_ENABLED=true and TROVE_API_KEY."
    };
  }

  private async fetchJson<T>(url: string): Promise<T> {
    const response = await fetch(url, {
      headers: {
        "User-Agent": "DarkArchiveAutomator/0.1",
        Accept: "application/json"
      }
    });

    if (!response.ok) {
      throw new Error(`Trove request failed: ${response.status}`);
    }

    return (await response.json()) as T;
  }

  async search(query: string, limit: number, context?: ProviderSearchContext): Promise<AssetCandidate[]> {
    if (!this.isEnabled()) {
      return [];
    }

    const baseSearchUrl =
      `https://api.trove.nla.gov.au/v3/result?key=${encodeURIComponent(appConfig.troveApiKey)}` +
      `&category=newspaper&q=${encodeURIComponent(query)}&encoding=json&reclevel=brief&n=${Math.max(limit, 6)}`;
    const payload = await this.fetchJson<TroveSearchResponse>(baseSearchUrl);
    const categories = toArray(payload.category);
    const articles = categories.flatMap((category) => toArray(category.records?.article)).slice(0, Math.max(limit, 6));
    const queryTokens = tokenize([query, context?.storyTitle, context?.location].filter(Boolean).join(" "));

    const candidates = await Promise.all(
      articles.map(async (article) => {
        const articleId = String(article.id ?? "").trim();
        const heading = article.heading?.trim() || titleValue(article.title)?.trim() || query;
        if (!articleId || !heading) {
          return undefined;
        }

        const articleUrl = `https://api.trove.nla.gov.au/v3/newspaper/${encodeURIComponent(articleId)}?key=${encodeURIComponent(appConfig.troveApiKey)}&encoding=json&include=articletext`;
        let articleText = article.snippet?.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        try {
          const articlePayload = await this.fetchJson<TroveArticleResponse>(articleUrl);
          articleText = pickArticleText(articlePayload) ?? articleText;
        } catch {
          // Keep the brief search result if full article text is unavailable.
        }

        const sourcePageUrl =
          article.troveUrl ??
          flattenIdentifier(article.identifier)[0] ??
          `https://trove.nla.gov.au/newspaper/article/${encodeURIComponent(articleId)}`;
        const searchText = [heading, articleText, titleValue(article.title), article.date].filter(Boolean).join(" ");
        const normalized = searchText.toLowerCase();
        const matchScore = countMatches(normalized, queryTokens);

        return {
          provider: "trove" as const,
          title: heading,
          sourcePageUrl,
          license: "Trove historical newspaper article reference",
          rightsSummary: "Historical newspaper text and metadata via Trove. Check linked article for rights details.",
          query,
          searchText,
          providerRecordId: articleId,
          assetType: "newspaper" as const,
          evidenceClassification: matchScore >= 3 ? "actual-case" : "archival-context",
          providerPriority: matchScore >= 3 ? 96 : 88,
          year: article.date?.slice(0, 4),
          usableAsVisual: false,
          rightsCleared: false,
          notes: articleText ? [articleText] : undefined
        } satisfies AssetCandidate;
      })
    );

    return candidates.filter((candidate): candidate is AssetCandidate => Boolean(candidate)).slice(0, limit);
  }
}
