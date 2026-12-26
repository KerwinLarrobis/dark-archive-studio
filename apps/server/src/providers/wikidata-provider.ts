import { appConfig } from "../config.js";

interface WikidataSearchResponse {
  search?: Array<{
    id?: string;
    label?: string;
    description?: string;
    aliases?: string[];
  }>;
}

export interface WikidataEntityMatch {
  id: string;
  label: string;
  description?: string;
  aliases: string[];
}

export class WikidataProvider {
  isEnabled(): boolean {
    return appConfig.providerWikimediaEnabled;
  }

  getAvailability() {
    return {
      enabled: appConfig.providerWikimediaEnabled,
      ready: this.isEnabled(),
      configured: true,
      authConfigured: Boolean(appConfig.wikimediaAccessToken || appConfig.wikimediaClientId),
      authMode: appConfig.wikimediaAccessToken ? ("token" as const) : ("public" as const),
      note: appConfig.wikimediaAccessToken ? "Wikidata enrichment using configured Wikimedia auth." : "Wikidata enrichment using public read mode."
    };
  }

  async searchAliases(query: string, limit = 4): Promise<WikidataEntityMatch[]> {
    if (!this.isEnabled() || !query.trim()) {
      return [];
    }

    const url = `https://www.wikidata.org/w/api.php?action=wbsearchentities&format=json&language=en&limit=${Math.max(
      limit,
      4
    )}&search=${encodeURIComponent(query)}`;
    const baseHeaders: Record<string, string> = { "User-Agent": "DarkArchiveAutomator/0.1" };
    const response =
      appConfig.wikimediaAccessToken
        ? await fetch(url, {
            headers: {
              ...baseHeaders,
              Authorization: `Bearer ${appConfig.wikimediaAccessToken}`
            }
          }).then(async (result) => (result.ok ? result : await fetch(url, { headers: baseHeaders })))
        : await fetch(url, { headers: baseHeaders });

    if (!response.ok) {
      throw new Error(`Wikidata request failed: ${response.status}`);
    }

    const payload = (await response.json()) as WikidataSearchResponse;
    return (payload.search ?? [])
      .map((entry) => ({
        id: entry.id ?? "",
        label: entry.label ?? query,
        description: entry.description,
        aliases: entry.aliases ?? []
      }))
      .filter((entry) => Boolean(entry.id))
      .slice(0, limit);
  }
}
