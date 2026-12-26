import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import type {
  EvidenceAssetClassification,
  EvidenceAssetType,
  EvidenceBundle,
  EvidenceBundleAsset,
  EvidenceBundleMetrics,
  StoryLead,
  StoryPacket,
  StorySeed
} from "@dark-archive/shared";
import { appConfig } from "../config.js";
import { ProviderRegistry } from "../providers/provider-registry.js";
import type { AssetCandidate } from "../providers/provider-types.js";
import { ensureDir, readJsonFile, writeJsonFile } from "../utils/fs-utils.js";

const clamp = (value: number, min = 0, max = 100): number => Math.max(min, Math.min(max, value));

const unique = (values: Array<string | undefined>): string[] =>
  Array.from(
    new Set(
      values
        .map((value) => value?.trim())
        .filter((value): value is string => Boolean(value))
    )
  );

const tokenize = (value: string): string[] =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 3);

const stopTokens = new Set([
  "the",
  "that",
  "still",
  "sound",
  "sounds",
  "nervous",
  "ghost",
  "haunting",
  "case",
  "message",
  "lady",
  "story",
  "voice",
  "dark",
  "letters",
  "testimony"
]);

const extractYear = (storySeed: StorySeed): string | undefined => {
  const candidates = [
    storySeed.era,
    ...storySeed.sourceList.map((source) => source.year ?? ""),
    storySeed.hook,
    storySeed.overview
  ].join(" ");
  const match = candidates.match(/\b(18|19|20)\d{2}\b/);
  return match?.[0];
};

const hashKey = (value: string): string => createHash("sha1").update(value).digest("hex").slice(0, 16);

const dedupeKey = (asset: EvidenceBundleAsset): string =>
  [asset.provider, asset.providerRecordId, asset.sourceUrl, asset.remoteUrl, asset.title.toLowerCase().replace(/\s+/g, " ").trim()]
    .filter(Boolean)
    .join("::");

const isVisualAssetType = (assetType: EvidenceAssetType): boolean =>
  ["photo", "archival-scan", "illustration", "artifact-photo", "stock-photo"].includes(assetType);

const caseObjectPattern = /\b(mask|masks|note|notes|letter|letters|box|chair|doll|photograph|photo|camera|radio|ship|plane|aircraft|train|ladder|bedroom|ward|cell|fort|church|hall|bridge|room)\b/i;
const placePattern = /\b(hall|house|hotel|hospital|asylum|sanatorium|church|fort|barracks|bridge|road|ship|aircraft|bedroom|room|ward|corridor|tunnel|cemetery|rectory|prison)\b/i;
const genericCompilationPattern =
  /\b(summary statistics|scariest places|most terrifying|extreme hauntings|ghost stories|hauntings|guide to|catalog|catalogue|anthology|collected|handbook|reader|history of|introduction to)\b/i;
const eventIdentifierPattern = /\b(?:Flight\s*\d{2,4}[A-Z]?|FLT\s*\d{2,4}[A-Z]?|Operation\s+[A-Z][A-Za-z0-9'-]+(?:\s+[A-Z][A-Za-z0-9'-]+){0,3}|(?:RMS|SS|USS|HMS|MV|USCGC)\s+[A-Z][A-Za-z0-9'-]+(?:\s+[A-Z][A-Za-z0-9'-]+){0,3})\b/g;

const cleanQueryPhrase = (value: string | undefined): string | undefined => {
  const cleaned = value?.replace(/\s+/g, " ").trim();
  if (!cleaned || cleaned.length < 6 || cleaned.length > 120 || genericCompilationPattern.test(cleaned)) {
    return undefined;
  }
  return cleaned;
};

const eventIdentityPhrases = (...values: Array<string | undefined>): string[] => {
  const phrases = values
    .map((value) => cleanQueryPhrase(value))
    .filter((value): value is string => Boolean(value));
  const identifiers = values
    .flatMap((value) => Array.from((value ?? "").matchAll(eventIdentifierPattern)).map((match) => match[0]?.trim()))
    .filter((value): value is string => Boolean(value));

  return unique([...phrases, ...identifiers]).slice(0, 16);
};

export class EvidenceBundleService {
  private readonly providers = new ProviderRegistry();

  private cachePath(storyId: string): string {
    return path.join(appConfig.evidenceBundleCacheDir, `${storyId}.json`);
  }

  private normalizeLead(storySeed: StorySeed, story: StoryPacket, wikidataAliases: string[]): StoryLead {
    const aliases = unique([
      story.title,
      story.title.replace(/^The\s+/i, ""),
      ...storySeed.sourceHints,
      ...storySeed.sourceList.map((source) => source.title),
      ...wikidataAliases
    ]).slice(0, 12);
    const peopleEntities = unique([
      ...storySeed.sourceHints.filter((hint) => /^[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,3}$/.test(hint)),
      ...eventIdentityPhrases(...storySeed.sourceList.map((source) => source.title))
    ]).slice(0, 8);

    return {
      canonicalTitle: story.title,
      aliases,
      year: extractYear(storySeed),
      location: story.location,
      peopleEntities,
      category: story.tags[0] ?? story.lane,
      sourceProvider: storySeed.sourceList[0]?.type,
      sourceReference: storySeed.sourceList[0]?.url,
      initialEvidenceIndicators: unique([
        ...storySeed.sourceHints,
        ...peopleEntities,
        ...storySeed.visualQueries.slice(0, 4),
        ...storySeed.keyFacts.filter((fact) => /\b(photo|report|witness|court|trial|document|newspaper|archive|body|autopsy|radio|flight|ship)\b/i.test(fact))
      ]).slice(0, 10)
    };
  }

  private buildQueries(storySeed: StorySeed, story: StoryPacket, lead: StoryLead): string[] {
    const title = lead.canonicalTitle;
    const place = story.location.split(",")[0]?.trim();
    const sourceTitles = storySeed.sourceList.map((source) => source.title);
    const identityPhrases = eventIdentityPhrases(title, place, ...lead.aliases, ...lead.peopleEntities, ...sourceTitles);
    const queries = unique([
      title,
      place ? `${title} ${place}` : undefined,
      place && lead.year ? `${place} ${lead.year} ${title}` : undefined,
      lead.year ? `${title} ${lead.year}` : undefined,
      ...identityPhrases.slice(0, 8),
      ...identityPhrases.slice(0, 5).map((phrase) => (place ? `${phrase} ${place}` : phrase)),
      ...lead.aliases.slice(0, 5),
      ...lead.peopleEntities.slice(0, 3).map((entity) => (lead.year ? `${entity} ${lead.year}` : entity)),
      ...sourceTitles.slice(0, 4),
      ...storySeed.sourceHints.slice(0, 5),
      ...story.visualQueries.slice(0, 4)
    ]);
    return queries.slice(0, 14);
  }

  private countTokenMatches(haystack: string, needles: string[]): number {
    const lowered = haystack.toLowerCase();
    return needles.reduce((count, needle) => count + (lowered.includes(needle.toLowerCase()) ? 1 : 0), 0);
  }

  private classifyAsset(asset: AssetCandidate, storySeed: StorySeed, story: StoryPacket, lead: StoryLead): EvidenceBundleAsset {
    const titleText = asset.title.toLowerCase();
    const metadata = `${asset.title} ${asset.searchText ?? ""}`.toLowerCase();
    const aliasPhraseMatch = lead.aliases.some((alias) => alias.length >= 10 && metadata.includes(alias.toLowerCase()));
    const aliasPhraseMatchInTitle = lead.aliases.some((alias) => alias.length >= 10 && titleText.includes(alias.toLowerCase()));
    const distinctiveTitleTokens = unique(
      tokenize(lead.canonicalTitle).filter((token) => !stopTokens.has(token))
    ).slice(0, 6);
    const distinctiveTokenMatches = distinctiveTitleTokens.filter((token) => metadata.includes(token)).length;
    const titleDistinctiveTokenMatches = distinctiveTitleTokens.filter((token) => titleText.includes(token)).length;
    const entityMatches = this.countTokenMatches(metadata, lead.peopleEntities);
    const locationTokens = tokenize(lead.location ?? "");
    const locationMatches = this.countTokenMatches(metadata, locationTokens);
    const assetType = asset.assetType ?? (asset.remoteUrl ? "photo" : "document");
    const visualAsset = isVisualAssetType(assetType);
    const genericCompilation = genericCompilationPattern.test(metadata);
    const actualCaseScore =
      (aliasPhraseMatch ? 42 : 0) +
      distinctiveTokenMatches * 14 +
      entityMatches * 14 +
      (locationMatches >= 2 ? 8 : 0);

    let classification: EvidenceAssetClassification = "generic-context";
    const strongTitleTokenMatch = titleDistinctiveTokenMatches >= 3;
    const titleLooksCaseSpecific = caseObjectPattern.test(titleText) || placePattern.test(titleText);

    if (asset.provider === "ntsb" || asset.provider === "faa") {
      classification = "actual-case";
    } else if (assetType === "official-report") {
      classification = "actual-case";
    } else if (
      assetType === "newspaper" &&
      !genericCompilation &&
      (aliasPhraseMatchInTitle || strongTitleTokenMatch || (titleDistinctiveTokenMatches >= 2 && entityMatches >= 1))
    ) {
      classification = "actual-case";
    } else if (
      asset.provider === "internet-archive" &&
      visualAsset &&
      !genericCompilation &&
      (aliasPhraseMatchInTitle || (strongTitleTokenMatch && titleLooksCaseSpecific))
    ) {
      classification = "actual-case";
    } else if (
      visualAsset &&
      !genericCompilation &&
      (aliasPhraseMatchInTitle || (strongTitleTokenMatch && (entityMatches >= 1 || titleLooksCaseSpecific)))
    ) {
      classification = "actual-case";
    } else if (visualAsset && locationMatches >= 2 && placePattern.test(metadata)) {
      classification = "actual-location";
    } else if (
      visualAsset &&
      !genericCompilation &&
      (entityMatches >= 1 || (titleDistinctiveTokenMatches >= 2 && caseObjectPattern.test(titleText))) &&
      /\b(person|portrait|mask|note|letter|object|artifact|camera|doll|chair|ship|plane|aircraft|box|radio)\b/i.test(metadata)
    ) {
      classification = "actual-person-or-object";
    } else if (["library-of-congress", "wikimedia-commons", "europeana", "internet-archive", "dvids", "nara"].includes(asset.provider)) {
      classification = "archival-context";
    } else if (asset.provider === "met-museum") {
      classification = "era-context";
    }

    const relevanceScore = clamp(
      (asset.providerPriority ?? 40) +
        actualCaseScore +
        (classification === "actual-case" ? 24 : 0) +
        (classification === "actual-location" ? 14 : 0) +
        (classification === "actual-person-or-object" ? 12 : 0) +
        (assetType === "official-report" ? 18 : 0) +
        (assetType === "newspaper" ? 10 : 0)
    );

    return {
      id: `${asset.provider}-${hashKey(asset.sourcePageUrl || `${asset.title}-${asset.query}`)}`,
      provider: asset.provider,
      providerRecordId: asset.providerRecordId,
      title: asset.title,
      caption: asset.searchText,
      assetType,
      classification,
      sourceUrl: asset.sourcePageUrl,
      thumbnailUrl: asset.thumbnailUrl,
      remoteUrl: asset.remoteUrl,
      query: asset.query,
      searchText: asset.searchText,
      license: asset.license,
      rightsSummary: asset.rightsSummary ?? asset.license,
      attribution: asset.attribution,
      year: asset.year ?? lead.year,
      usableAsVisual: asset.usableAsVisual ?? (Boolean(asset.remoteUrl || asset.thumbnailUrl) && isVisualAssetType(assetType)),
      rightsCleared: asset.rightsCleared ?? !/unknown|restricted|rights reserved|copyright/i.test(asset.rightsSummary ?? asset.license ?? ""),
      actualCaseScore: clamp(actualCaseScore, 0, 100),
      relevanceScore,
      providerPriority: asset.providerPriority ?? 40,
      notes: asset.notes
    };
  }

  private summarizeMetrics(metrics: EvidenceBundleMetrics): string {
    return `Found ${metrics.providerMatchCount} provider-backed match${metrics.providerMatchCount === 1 ? "" : "es"} across ${metrics.sourceDiversityCount} source${
      metrics.sourceDiversityCount === 1 ? "" : "s"
    }, including ${metrics.actualCaseImageCount} actual-case image${metrics.actualCaseImageCount === 1 ? "" : "s"} and ${metrics.documentAssetCount} document/report item${
      metrics.documentAssetCount === 1 ? "" : "s"
    }.`;
  }

  private buildMetrics(assets: EvidenceBundleAsset[]): EvidenceBundleMetrics {
    const visualAssets = assets.filter((asset) => asset.usableAsVisual);
    const actualCaseImageCount = assets.filter((asset) => asset.usableAsVisual && asset.classification === "actual-case").length;
    const documentAssetCount = assets.filter((asset) => ["document", "official-report", "report-page", "archival-scan"].includes(asset.assetType)).length;
    const newspaperAssetCount = assets.filter((asset) => asset.assetType === "newspaper").length;
    const officialReportCount = assets.filter((asset) => asset.assetType === "official-report").length;
    const sourceDiversityCount = new Set(assets.map((asset) => asset.provider)).size;
    const rightsClearedAssetCount = assets.filter((asset) => asset.rightsCleared).length;
    const actualCaseCoverageRatio = visualAssets.length > 0 ? actualCaseImageCount / visualAssets.length : 0;
    const evidenceBundleStrength = clamp(
      Math.round(
        Math.min(assets.length, 18) * 3.5 +
          actualCaseImageCount * 11 +
          documentAssetCount * 4 +
          officialReportCount * 8 +
          sourceDiversityCount * 5 +
          rightsClearedAssetCount * 2 +
          actualCaseCoverageRatio * 24
      )
    );

    return {
      providerMatchCount: assets.length,
      actualCaseImageCount,
      documentAssetCount,
      newspaperAssetCount,
      officialReportCount,
      sourceDiversityCount,
      rightsClearedAssetCount,
      evidenceBundleStrength,
      actualCaseCoverageRatio: Number(actualCaseCoverageRatio.toFixed(2))
    };
  }

  private async readCachedBundle(storyId: string): Promise<EvidenceBundle | undefined> {
    const filePath = this.cachePath(storyId);
    if (!existsSync(filePath)) {
      return undefined;
    }

    try {
      return await readJsonFile<EvidenceBundle>(filePath);
    } catch {
      return undefined;
    }
  }

  async build(storySeed: StorySeed, story: StoryPacket, options?: { forceRefresh?: boolean }): Promise<EvidenceBundle> {
    await ensureDir(appConfig.evidenceBundleCacheDir);
    if (!options?.forceRefresh) {
      const cached = await this.readCachedBundle(storySeed.id);
      if (cached) {
        return cached;
      }
    }

    const wikidataAliases = await this.providers.enrichAliases(story.title).catch(() => []);
    const lead = this.normalizeLead(storySeed, story, wikidataAliases);
    const queries = this.buildQueries(storySeed, story, lead);
    const providerAssets = await this.providers.searchAssets(queries, {
      lead,
      storyTitle: story.title,
      location: story.location,
      era: story.era,
      tags: story.tags,
      sourceHints: storySeed.sourceHints
    }, {
      limitPerProvider: 4,
      includeSupportingSources: true
    });

    const assets = providerAssets
      .map((asset) => this.classifyAsset(asset, storySeed, story, lead))
      .sort((left, right) => {
        const classWeight = (value: EvidenceAssetClassification): number => {
          switch (value) {
            case "actual-case":
              return 5;
            case "actual-location":
              return 4;
            case "actual-person-or-object":
              return 3;
            case "archival-context":
              return 2;
            case "era-context":
              return 1;
            default:
              return 0;
          }
        };

        return (
          classWeight(right.classification) - classWeight(left.classification) ||
          right.relevanceScore - left.relevanceScore ||
          right.providerPriority - left.providerPriority
        );
      })
      .filter((asset, index, array) => array.findIndex((entry) => dedupeKey(entry) === dedupeKey(asset)) === index)
      .slice(0, 28);

    const metrics = this.buildMetrics(assets);
    const bundle: EvidenceBundle = {
      generatedAt: new Date().toISOString(),
      lead,
      summary: this.summarizeMetrics(metrics),
      providersUsed: Array.from(new Set(assets.map((asset) => asset.provider))),
      assets,
      metrics
    };

    await writeJsonFile(this.cachePath(storySeed.id), bundle);
    return bundle;
  }
}
