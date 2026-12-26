import { appConfig } from "../config.js";
import type { AssetCandidate, ProviderSearchContext, SourceProvider } from "./provider-types.js";

interface NaraCatalogResponse {
  body?: {
    hits?: {
      hits?: Array<{
        _id?: string;
        _source?: {
          record?: NaraRecord;
          extractedText?: unknown;
          [key: string]: unknown;
        };
      }>;
    };
  };
}

interface NaraRecord {
  naId?: string | number;
  title?: string;
  levelOfDescription?: string;
  scopeAndContentNote?: string;
  generalRecordsTypes?: string[];
  localIdentifier?: string;
  accessRestriction?: { status?: string };
  useRestriction?: { status?: string };
  digitalObjects?: Array<{
    objectId?: string | number;
    objectType?: string;
    objectUrl?: string;
    objectFilename?: string;
    thumbnailUrl?: string;
  }>;
  productionDates?: Array<{
    year?: string | number;
    logicalDate?: string;
  }>;
  ancestors?: Array<{
    title?: string;
    naId?: string | number;
  }>;
  creators?: Array<{
    heading?: string;
  }>;
  physicalOccurrences?: Array<{
    referenceUnits?: Array<{
      name?: string;
      city?: string;
      state?: string;
    }>;
  }>;
  [key: string]: unknown;
}

const toArray = <T>(value?: T | T[]): T[] => {
  if (value === undefined || value === null) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
};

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

const countMatches = (haystack: string, tokens: string[]): number =>
  tokens.reduce((count, token) => count + (haystack.includes(token) ? 1 : 0), 0);

const collectTextValues = (value: unknown, keyPattern: RegExp, depth = 0, collected: string[] = []): string[] => {
  if (depth > 5 || collected.length >= 12 || value === null || value === undefined) {
    return collected;
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed) {
      collected.push(trimmed);
    }
    return collected;
  }

  if (Array.isArray(value)) {
    for (const entry of value) {
      collectTextValues(entry, keyPattern, depth + 1, collected);
      if (collected.length >= 12) {
        break;
      }
    }
    return collected;
  }

  if (typeof value === "object") {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (collected.length >= 12) {
        break;
      }
      if (keyPattern.test(key)) {
        collectTextValues(nested, keyPattern, depth + 1, collected);
      } else if (depth < 2) {
        collectTextValues(nested, keyPattern, depth + 1, collected);
      }
    }
  }

  return collected;
};

const assetTypeForRecord = (record: NaraRecord, objectType?: string): AssetCandidate["assetType"] => {
  const loweredObjectType = (objectType ?? "").toLowerCase();
  const recordTypes = (record.generalRecordsTypes ?? []).join(" ").toLowerCase();
  const titleText = `${record.title ?? ""} ${record.scopeAndContentNote ?? ""}`.toLowerCase();

  if (/\b(image|jpg|jpeg|png|gif|tif|tiff|photo|photograph|graphic)\b/.test(loweredObjectType) || /\bphotograph|graphic materials|prints\/drawings\b/.test(recordTypes)) {
    return "photo";
  }
  if (/\b(pdf|page|document|text)\b/.test(loweredObjectType)) {
    return /\b(report|investigation|dossier|case file|coroner|inquest|memorandum|record of\b)/.test(titleText) ? "official-report" : "report-page";
  }
  if (/\btextual records|text\b/.test(recordTypes)) {
    return /\b(report|investigation|dossier|case file|coroner|inquest|memorandum|record of\b)/.test(titleText) ? "official-report" : "document";
  }
  if (/\bmap|chart\b/.test(recordTypes)) {
    return "archival-scan";
  }

  return "archival-scan";
};

const classificationForRecord = (record: NaraRecord, context: ProviderSearchContext | undefined, title: string, searchText: string): AssetCandidate["evidenceClassification"] => {
  const normalizedTitle = title.toLowerCase();
  const normalizedSearchText = searchText.toLowerCase();
  const queryTokens = tokenize(context?.storyTitle ?? "");
  const locationTokens = tokenize(context?.location ?? "");
  const titleMatches = countMatches(normalizedTitle, queryTokens);
  const searchMatches = countMatches(normalizedSearchText, queryTokens);
  const locationMatches = countMatches(normalizedSearchText, locationTokens);

  if (titleMatches >= 2 || searchMatches >= 4) {
    return "actual-case";
  }
  if (locationMatches >= 2 && /\b(hospital|prison|camp|hall|building|bridge|fort|station|office|ward|room|site)\b/.test(normalizedSearchText)) {
    return "actual-location";
  }
  if (/\b(mask|letter|note|camera|radio|artifact|object|aircraft|ship|ladder|weapon|doll|box|body|photograph)\b/.test(normalizedSearchText) && searchMatches >= 2) {
    return "actual-person-or-object";
  }

  return "archival-context";
};

const pickDigitalObject = (record: NaraRecord): NaraRecord["digitalObjects"][number] | undefined => {
  const objects = toArray(record.digitalObjects);
  const scored = objects
    .map((digitalObject) => {
      const descriptor = `${digitalObject.objectType ?? ""} ${digitalObject.objectFilename ?? ""}`.toLowerCase();
      const score =
        (digitalObject.objectUrl ? 30 : 0) +
        (/\b(image|jpg|jpeg|png|gif|tif|tiff|photo)\b/.test(descriptor) ? 16 : 0) +
        (/\b(pdf|page|document|text)\b/.test(descriptor) ? 10 : 0);
      return { digitalObject, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score);

  return scored[0]?.digitalObject;
};

export class NaraProvider implements SourceProvider {
  readonly id = "nara" as const;

  isEnabled(): boolean {
    return appConfig.providerNaraEnabled && Boolean(appConfig.naraApiKey);
  }

  getAvailability() {
    return {
      enabled: appConfig.providerNaraEnabled,
      ready: this.isEnabled(),
      configured: Boolean(appConfig.naraApiKey),
      authConfigured: Boolean(appConfig.naraApiKey),
      authMode: "api-key" as const,
      note: this.isEnabled()
        ? "NARA Catalog API ready for archival records, digital objects, and extracted-text metadata."
        : "Optional. Enable with PROVIDER_NARA_ENABLED=true and NARA_API_KEY."
    };
  }

  async search(query: string, limit: number, context?: ProviderSearchContext): Promise<AssetCandidate[]> {
    if (!this.isEnabled()) {
      return [];
    }

    const params = new URLSearchParams({
      q: query,
      rows: String(Math.max(limit * 2, 8)),
      availableOnline: "true"
    });
    const response = await fetch(`https://catalog.archives.gov/api/v2/records/search?${params.toString()}`, {
      headers: {
        "User-Agent": "DarkArchiveAutomator/0.1",
        Accept: "application/json",
        "Content-Type": "application/json",
        "x-api-key": appConfig.naraApiKey
      }
    });

    const contentType = response.headers.get("content-type") ?? "";
    if (!response.ok) {
      throw new Error(`NARA request failed: ${response.status}`);
    }
    if (!contentType.toLowerCase().includes("json")) {
      throw new Error("NARA Catalog API returned non-JSON content.");
    }

    const payload = (await response.json()) as NaraCatalogResponse;
    const hits = payload.body?.hits?.hits ?? [];

    return hits
      .map((hit) => {
        const record = hit._source?.record;
        if (!record) {
          return undefined;
        }

        const naId = String(record.naId ?? hit._id ?? "").trim();
        if (!naId) {
          return undefined;
        }

        const title = record.title?.trim() || query;
        const digitalObject = pickDigitalObject(record);
        const sourcePageUrl = `https://catalog.archives.gov/id/${encodeURIComponent(naId)}`;
        const extractedNarrative = unique([
          record.scopeAndContentNote,
          ...collectTextValues(hit._source, /(extractedtext|ocr|transcription|scopeandcontentnote|description)/i)
        ]).slice(0, 5);
        const searchTextParts = unique([
          title,
          ...toArray(record.generalRecordsTypes),
          ...toArray(record.ancestors).map((ancestor) => ancestor.title),
          ...toArray(record.creators).map((creator) => creator.heading),
          ...toArray(record.physicalOccurrences)
            .flatMap((occurrence) => toArray(occurrence.referenceUnits))
            .map((unit) => [unit.name, unit.city, unit.state].filter(Boolean).join(" ")),
          ...extractedNarrative,
          record.localIdentifier
        ]);
        const searchText = searchTextParts.join(" ");
        const access = record.accessRestriction?.status ?? "Unknown";
        const use = record.useRestriction?.status ?? "Unknown";
        const rightsSummary = `Access: ${access}. Use: ${use}. See NARA record restrictions for details.`;
        const assetType = assetTypeForRecord(record, digitalObject?.objectType);
        const classification = classificationForRecord(record, context, title, searchText);
        const year =
          record.productionDates?.find((entry) => Boolean(entry.logicalDate || entry.year))?.logicalDate?.slice(0, 4) ??
          record.productionDates?.find((entry) => Boolean(entry.year))?.year?.toString();
        const hasExtractedText = /(?:^| )(?:ocr|extracted text|transcription)(?: |$)/i.test(searchText);
        const providerPriority =
          classification === "actual-case"
            ? 92
            : classification === "actual-location"
              ? 88
              : classification === "actual-person-or-object"
                ? 86
                : 82;

        return {
          provider: "nara" as const,
          title,
          remoteUrl: digitalObject?.objectUrl,
          thumbnailUrl: digitalObject?.thumbnailUrl ?? digitalObject?.objectUrl,
          sourcePageUrl,
          license: "NARA Catalog archival metadata",
          rightsSummary,
          attribution: toArray(record.creators)[0]?.heading ?? toArray(record.physicalOccurrences)[0]?.referenceUnits?.[0]?.name,
          query,
          searchText,
          providerRecordId: naId,
          assetType,
          evidenceClassification: classification,
          providerPriority,
          year,
          usableAsVisual: Boolean(digitalObject?.objectUrl),
          rightsCleared: !/\brestricted\b/i.test(`${access} ${use}`),
          notes: unique([
            ...extractedNarrative,
            digitalObject?.objectType ? `Digital object type: ${digitalObject.objectType}` : undefined,
            record.levelOfDescription ? `Level: ${record.levelOfDescription}` : undefined,
            hasExtractedText ? "Extracted text metadata present." : undefined
          ])
        } satisfies AssetCandidate;
      })
      .filter((candidate): candidate is AssetCandidate => Boolean(candidate))
      .slice(0, limit);
  }
}
