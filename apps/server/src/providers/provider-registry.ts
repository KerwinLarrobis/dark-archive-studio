import type { EvidenceProviderId, ProviderAvailabilityStatus } from "@dark-archive/shared";
import { appConfig } from "../config.js";
import { DvidsProvider } from "./dvids-provider.js";
import { EuropeanaProvider } from "./europeana-provider.js";
import { FaaProvider } from "./faa-provider.js";
import { InternetArchiveProvider } from "./internet-archive-provider.js";
import { LocFreeToUseProvider } from "./loc-free-to-use-provider.js";
import { MetMuseumProvider } from "./met-museum-provider.js";
import { NaraProvider } from "./nara-provider.js";
import { NtsbProvider } from "./ntsb-provider.js";
import { PexelsProvider } from "./pexels-provider.js";
import { PixabayProvider } from "./pixabay-provider.js";
import { TroveProvider } from "./trove-provider.js";
import type { AssetCandidate, LeadSourceCandidate, ProviderSearchContext } from "./provider-types.js";
import { WikimediaCommonsProvider } from "./wikimedia-commons-provider.js";
import { WikidataProvider } from "./wikidata-provider.js";
import { YouProvider } from "./you-provider.js";

type RegistryProvider = {
  id: AssetCandidate["provider"] | "wikidata";
  priority: number;
  search: (query: string, limit: number, context?: ProviderSearchContext) => Promise<AssetCandidate[]>;
  availability: () => ProviderAvailabilityStatus;
  assetSearch?: boolean;
  leadSearch?: boolean;
};

export interface ProviderProbeResult {
  providerId: RegistryProvider["id"];
  availability: ProviderAvailabilityStatus;
  assets: AssetCandidate[];
  leadSources: LeadSourceCandidate[];
  error?: string;
}

const dedupeKey = (candidate: AssetCandidate): string =>
  [
    candidate.provider,
    candidate.providerRecordId,
    candidate.sourcePageUrl,
    candidate.remoteUrl,
    candidate.title.toLowerCase().replace(/\s+/g, " ").trim()
  ]
    .filter(Boolean)
    .join("::");

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const narrativeVerbPattern =
  /\b(is|was|were|said|found|killed|died|sank|burned|burnt|disappeared|struck|reported|accused|left|occurred|took|trapped|attacked|saw|heard|discovered|exhumed|centered|unfolded|collapsed|survived|rescued|haunted|claimed|destroyed|exploded|murdered|vanished|investigated|witnessed|ordered|opened|closed|abused|confessed|searched|recovered|identified|testified)\b/i;
const mediaOnlyTitlePattern =
  /^(image \d+ of|page \d+ of|view of|photograph of|portrait of|interior of|exterior of|inspection of|inspecting|demonstration|arrival of|departure of|wreckage of)\b/i;
const recordLabelPattern =
  /\b(record group|scope and content|original caption|thumbnail preview only|object number|historic district|photographic prints?|catalog(?:ue)?|index card|cover page|textual records|register reference number|this resource is located|reference unit|digital object type|level:)\b/i;
const thinNarrativePattern =
  /\b(search reference|official reference|public reference|finding aid|metadata only|public affairs release)\b/i;

const cleanNarrativeFragment = (value: string, title: string): string =>
  value
    .replace(new RegExp(`^${escapeRegExp(title)}\\s*`, "i"), "")
    .replace(/Read\s+&gt;&gt;&gt;our blog&lt;&lt;&lt;[^.]*\./gi, "")
    .replace(/Head to the\s+&gt;&gt;&gt;blog&lt;&lt;&lt;[^.]*\./gi, "")
    .replace(/If you can identify[^.]*\./gi, "")
    .replace(/Thank you for helping[^.]*\./gi, "")
    .replace(/Object number [A-Z0-9[\]() -]+\.?/gi, "")
    .replace(/\b(?:Digital object type|Level|Extracted text metadata present)\b[^.]*\.?/gi, "")
    .replace(/\b(?:textual records|graphic materials|reference units?|creators?)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

const narrativeSentenceParts = (text: string): string[] =>
  text
    .split(/(?<=[.!?])\s+|;\s+|\s{2,}/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length >= 24);

const countNarrativeSentences = (text: string): number =>
  narrativeSentenceParts(text).filter((sentence) => narrativeVerbPattern.test(sentence)).length;

const leadSourceTypeForCandidate = (candidate: AssetCandidate): LeadSourceCandidate["leadSourceType"] => {
  const text = `${candidate.title} ${candidate.searchText ?? ""}`.toLowerCase();
  if (candidate.provider === "trove" || candidate.assetType === "newspaper" || candidate.provider === "library-of-congress") {
    return "newspaper-report";
  }
  if (candidate.provider === "you" || candidate.provider === "gdelt") {
    return "news-article";
  }
  if (candidate.provider === "ntsb" || candidate.provider === "faa") {
    return "official-record";
  }
  if (
    candidate.provider === "nara" &&
    /\b(investigation|inquiry|hearing|report|case file|fatal|deaths?|fire|abuse|disaster|incident)\b/.test(text)
  ) {
    return "investigation-record";
  }
  if (candidate.assetType === "official-report") {
    return "official-record";
  }
  if (candidate.provider === "wikimedia-commons" || candidate.provider === "internet-archive" || candidate.provider === "europeana") {
    return "entity-record";
  }
  return "archival-record";
};

const normalizeLeadNarrativeText = (candidate: AssetCandidate): string => {
  if (candidate.provider === "ntsb" || candidate.provider === "faa") {
    return "";
  }

  const raw = [candidate.searchText, ...(candidate.notes ?? [])]
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  if (!raw) {
    return "";
  }

  return cleanNarrativeFragment(raw, candidate.title);
};

const minimumNarrativeSentences = (candidate: AssetCandidate): number => {
  switch (candidate.provider) {
    case "nara":
    case "trove":
    case "library-of-congress":
    case "you":
    case "gdelt":
      return 2;
    case "dvids":
    case "europeana":
      return 3;
    default:
      return 2;
  }
};

const toLeadSourceCandidate = (candidate: AssetCandidate): LeadSourceCandidate => {
  const narrativeText = normalizeLeadNarrativeText(candidate);
  const narrativeSentenceCount = countNarrativeSentences(narrativeText);
  const requiredNarrativeSentences = minimumNarrativeSentences(candidate);
  const mediaOnly =
    !narrativeText ||
    narrativeSentenceCount < requiredNarrativeSentences ||
    mediaOnlyTitlePattern.test(candidate.title) ||
    recordLabelPattern.test(candidate.title) ||
    recordLabelPattern.test(narrativeText) ||
    thinNarrativePattern.test(narrativeText);

  return {
    ...candidate,
    leadSourceType: leadSourceTypeForCandidate(candidate),
    narrativeText,
    narrativeSentenceCount,
    mediaOnly,
    summaryBuiltFrom: [
      candidate.searchText ? "provider-search-text" : undefined,
      candidate.notes?.length ? "provider-notes" : undefined,
      candidate.title ? "source-title" : undefined
    ].filter((value): value is string => Boolean(value))
  };
};

const withTimeout = async <T>(promise: Promise<T>, timeoutMs: number): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Provider search timed out after ${timeoutMs}ms.`)), timeoutMs);
      })
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
};

export class ProviderRegistry {
  private readonly loc = new LocFreeToUseProvider();
  private readonly wikimedia = new WikimediaCommonsProvider();
  private readonly wikidata = new WikidataProvider();
  private readonly europeana = new EuropeanaProvider();
  private readonly trove = new TroveProvider();
  private readonly you = new YouProvider();
  private readonly dvids = new DvidsProvider();
  private readonly internetArchive = new InternetArchiveProvider();
  private readonly ntsb = new NtsbProvider();
  private readonly faa = new FaaProvider();
  private readonly nara = new NaraProvider();
  private readonly met = new MetMuseumProvider();
  private readonly pexels = new PexelsProvider(appConfig.pexelsApiKey);
  private readonly pixabay = new PixabayProvider(appConfig.pixabayApiKey);

  private providers(): RegistryProvider[] {
    return [
      {
        id: "you",
        priority: 108,
        search: async (query, limit, context) => await this.you.search(query, limit, context),
        availability: () => this.you.getAvailability(),
        assetSearch: false,
        leadSearch: true
      },
      {
        id: "library-of-congress",
        priority: 100,
        search: async (query, limit) => await this.loc.search(query, limit),
        availability: () => ({
          enabled: appConfig.providerLocEnabled,
          ready: appConfig.providerLocEnabled,
          configured: true,
          authConfigured: false,
          authMode: "none",
          note: "Library of Congress public search ready."
        }),
        assetSearch: true,
        leadSearch: true
      },
      {
        id: "wikimedia-commons",
        priority: 96,
        search: async (query, limit) => await this.wikimedia.search(query, limit),
        availability: () => ({
          enabled: appConfig.providerWikimediaEnabled,
          ready: appConfig.providerWikimediaEnabled,
          configured: true,
          authConfigured: Boolean(appConfig.wikimediaAccessToken || appConfig.wikimediaClientId),
          authMode: appConfig.wikimediaAccessToken ? "token" : "public",
          note: appConfig.wikimediaAccessToken ? "Wikimedia Commons using configured auth token." : "Wikimedia Commons using public-read mode."
        }),
        assetSearch: true,
        leadSearch: true
      },
      {
        id: "wikidata",
        priority: 95,
        search: async () => [],
        availability: () => this.wikidata.getAvailability(),
        assetSearch: false,
        leadSearch: false
      },
      {
        id: "europeana",
        priority: 92,
        search: async (query, limit, context) => await this.europeana.search(query, limit, context),
        availability: () => this.europeana.getAvailability(),
        assetSearch: true,
        leadSearch: true
      },
      {
        id: "trove",
        priority: 92,
        search: async (query, limit, context) => await this.trove.search(query, limit, context),
        availability: () => this.trove.getAvailability(),
        assetSearch: false,
        leadSearch: true
      },
      {
        id: "dvids",
        priority: 90,
        search: async (query, limit, context) => await this.dvids.search(query, limit, context),
        availability: () => this.dvids.getAvailability(),
        assetSearch: true,
        leadSearch: true
      },
      {
        id: "nara",
        priority: 89,
        search: async (query, limit, context) => await this.nara.search(query, limit, context),
        availability: () => this.nara.getAvailability(),
        assetSearch: true,
        leadSearch: true
      },
      {
        id: "ntsb",
        priority: 88,
        search: async (query, limit, context) => await this.ntsb.search(query, limit, context),
        availability: () => this.ntsb.getAvailability(),
        assetSearch: true,
        leadSearch: true
      },
      {
        id: "faa",
        priority: 86,
        search: async (query, limit, context) => await this.faa.search(query, limit, context),
        availability: () => this.faa.getAvailability(),
        assetSearch: true,
        leadSearch: true
      },
      {
        id: "internet-archive",
        priority: 84,
        search: async (query, limit, context) => await this.internetArchive.search(query, limit, context),
        availability: () => this.internetArchive.getAvailability(),
        assetSearch: true,
        leadSearch: true
      },
      {
        id: "met-museum",
        priority: 26,
        search: async (query, limit) => await this.met.search(query, limit),
        availability: () => ({
          enabled: true,
          ready: true,
          configured: true,
          authConfigured: false,
          authMode: "none",
          note: "Met Museum public open-access search ready."
        }),
        assetSearch: true,
        leadSearch: false
      },
      {
        id: "pexels",
        priority: 18,
        search: async (query, limit) => await this.pexels.search(query, limit),
        availability: () => ({
          enabled: appConfig.providerPexelsEnabled,
          ready: appConfig.providerPexelsEnabled && this.pexels.isEnabled(),
          configured: Boolean(appConfig.pexelsApiKey),
          authConfigured: Boolean(appConfig.pexelsApiKey),
          authMode: "api-key",
          note: appConfig.providerPexelsEnabled ? "Supporting context source only." : "Disabled."
        }),
        assetSearch: true,
        leadSearch: false
      },
      {
        id: "pixabay",
        priority: 16,
        search: async (query, limit) => await this.pixabay.search(query, limit),
        availability: () => ({
          enabled: appConfig.providerPixabayEnabled,
          ready: appConfig.providerPixabayEnabled && this.pixabay.isEnabled(),
          configured: Boolean(appConfig.pixabayApiKey),
          authConfigured: Boolean(appConfig.pixabayApiKey),
          authMode: "api-key",
          note: appConfig.providerPixabayEnabled ? "Supporting context source only." : "Disabled."
        }),
        assetSearch: true,
        leadSearch: false
      }
    ];
  }

  private async executeProviderSearch(
    queries: string[],
    context: ProviderSearchContext,
    options: {
      limitPerProvider: number;
      providerIds?: Array<RegistryProvider["id"]>;
      includeSupportingSources?: boolean;
      mode: "asset" | "lead";
    }
  ): Promise<Array<AssetCandidate & { __priority: number }>> {
    const normalizedQueries = Array.from(
      new Set(
        queries
          .map((query) => query.trim())
          .filter((query) => query.length > 0)
      )
    ).slice(0, 8);
    const requestedProviderIds = options.providerIds?.length ? new Set(options.providerIds) : undefined;
    const providers = this.providers().filter((provider) => {
      if (requestedProviderIds && !requestedProviderIds.has(provider.id)) {
        return false;
      }
      if (options.mode === "asset") {
        if (provider.assetSearch === false) {
          return false;
        }
        if (!options.includeSupportingSources && (provider.id === "pexels" || provider.id === "pixabay" || provider.id === "met-museum")) {
          return false;
        }
      }
      if (options.mode === "lead" && provider.leadSearch === false) {
        return false;
      }
      return provider.availability().ready;
    });

    const collected: Array<AssetCandidate & { __priority: number }> = [];
    for (const query of normalizedQueries) {
      const results = await Promise.allSettled(
        providers.map(async (provider) => ({
          priority: provider.priority,
          items: await withTimeout(provider.search(query, options.limitPerProvider, context), appConfig.providerSearchTimeoutMs)
        }))
      );
      for (const result of results) {
        if (result.status !== "fulfilled") {
          continue;
        }
        collected.push(...result.value.items.map((item) => ({ ...item, __priority: result.value.priority })));
      }
    }

    return collected;
  }

  getAvailability(): Record<string, ProviderAvailabilityStatus> {
    return Object.fromEntries(this.providers().map((provider) => [provider.id, provider.availability()]));
  }

  async probeProvider(
    providerId: RegistryProvider["id"],
    query: string,
    context: ProviderSearchContext,
    options?: {
      limit?: number;
    }
  ): Promise<ProviderProbeResult> {
    const provider = this.providers().find((entry) => entry.id === providerId);
    if (!provider) {
      return {
        providerId,
        availability: {
          enabled: false,
          ready: false,
          configured: false,
          authConfigured: false,
          authMode: "none",
          note: "Unknown provider."
        },
        assets: [],
        leadSources: [],
        error: "Unknown provider."
      };
    }

    const availability = provider.availability();
    if (!availability.ready) {
      return {
        providerId,
        availability,
        assets: [],
        leadSources: []
      };
    }

    try {
      const assets = await withTimeout(provider.search(query, Math.max(1, options?.limit ?? 3), context), appConfig.providerSearchTimeoutMs);
      const leadSources =
        provider.leadSearch === false
          ? []
          : assets
              .map((candidate) => toLeadSourceCandidate(candidate))
              .filter((candidate) => !candidate.mediaOnly);
      return {
        providerId,
        availability,
        assets,
        leadSources
      };
    } catch (error) {
      return {
        providerId,
        availability,
        assets: [],
        leadSources: [],
        error: error instanceof Error ? error.message : "Unknown provider probe error."
      };
    }
  }

  async searchAssets(
    queries: string[],
    context: ProviderSearchContext,
    options?: {
      limitPerProvider?: number;
      includeSupportingSources?: boolean;
      providerIds?: Array<RegistryProvider["id"]>;
    }
  ): Promise<AssetCandidate[]> {
    const collected = await this.executeProviderSearch(queries, context, {
      limitPerProvider: Math.max(2, options?.limitPerProvider ?? 4),
      includeSupportingSources: options?.includeSupportingSources,
      providerIds: options?.providerIds,
      mode: "asset"
    });

    const seen = new Set<string>();
    return collected
      .sort((left, right) => (right.providerPriority ?? right.__priority) - (left.providerPriority ?? left.__priority))
      .filter((candidate) => {
        const key = dedupeKey(candidate);
        if (seen.has(key)) {
          return false;
        }
        seen.add(key);
        return true;
      })
      .map(({ __priority, ...candidate }) => ({
        ...candidate,
        providerPriority: candidate.providerPriority ?? __priority
      }));
  }

  async searchLeadSources(
    queries: string[],
    context: ProviderSearchContext,
    options?: {
      limitPerProvider?: number;
      providerIds?: Array<RegistryProvider["id"]>;
    }
  ): Promise<LeadSourceCandidate[]> {
    const collected = await this.executeProviderSearch(queries, context, {
      limitPerProvider: Math.max(2, options?.limitPerProvider ?? 3),
      providerIds: options?.providerIds,
      mode: "lead"
    });

    const seen = new Set<string>();
    return collected
      .sort((left, right) => (right.providerPriority ?? right.__priority) - (left.providerPriority ?? left.__priority))
      .map(({ __priority, ...candidate }) => ({
        ...candidate,
        providerPriority: candidate.providerPriority ?? __priority
      }))
      .map((candidate) => toLeadSourceCandidate(candidate))
      .filter((candidate) => !candidate.mediaOnly)
      .filter((candidate) => {
        const key = dedupeKey(candidate);
        if (seen.has(key)) {
          return false;
        }
        seen.add(key);
        return true;
      });
  }

  async enrichAliases(query: string): Promise<string[]> {
    const availability = this.wikidata.getAvailability();
    if (!availability.ready) {
      return [];
    }

    const matches = await this.wikidata.searchAliases(query, 4);
    return Array.from(
      new Set(
        matches.flatMap((match) => [match.label, ...match.aliases]).filter((value) => value.trim().length > 0)
      )
    ).slice(0, 8);
  }
}
