import { constants as fsConstants, existsSync } from "node:fs";
import { access, copyFile, writeFile } from "node:fs/promises";
import path from "node:path";
import mime from "mime-types";
import type {
  AssetRecord,
  CandidateAiImagePlan,
  CandidateAiImageTarget,
  CandidateBeatPreview,
  CandidateVisualOption,
  EvidenceBundle,
  GenerationControls,
  NarrationArtifact,
  ReferenceAssetOverride,
  ReferenceBeatManifest,
  ReferenceVideoManifest,
  RunMode,
  ScriptArtifact,
  StoryPacket
} from "@dark-archive/shared";
import { appConfig } from "../config.js";
import { OpenAiImageProvider } from "../providers/openai-image-provider.js";
import { ProviderRegistry } from "../providers/provider-registry.js";
import type { AssetCandidate } from "../providers/provider-types.js";
import { ensureDir, fromRepoRelative, toRepoRelative } from "../utils/fs-utils.js";
import { runFfmpeg } from "../utils/ffmpeg.js";
import { drawtextFontPath, escapeDrawtext, sanitizeFilename } from "../utils/text-utils.js";
import { buildVisualBeats, keywordTokens, literalVisualTargets, type VisualBeat } from "./story-visuals.js";

interface SelectedAssetCandidate {
  candidate: AssetCandidate;
  beatIds: string[];
  subjectHints: string[];
  visualRole: AssetRecord["visualRole"];
}

export interface AssetFetchResult {
  assets: AssetRecord[];
  aiImageCount: number;
  aiImageGeneratedCount: number;
  aiImageCacheHitCount: number;
  estimatedAiImageCount: number;
}

const imageExtension = (candidate: AssetCandidate, contentType?: string | null): string => {
  const fromHeader = contentType ? mime.extension(contentType) : undefined;
  if (fromHeader) {
    return `.${fromHeader}`;
  }

  if (!candidate.remoteUrl) {
    return ".jpg";
  }

  const parsed = path.extname(new URL(candidate.remoteUrl).pathname);
  return parsed || ".jpg";
};

const strongLocationPenaltyPattern =
  /\b(big sur|boston|chinatown|correction|death valley|los angeles|massacre|mistitled|monterey county|pie town|san francisco|earthquake)\b/i;
const peopleHeavyPattern =
  /\b(nurse|doctor|patient|portrait|children|child|baby|x-ray|technician|reading|book|reception|worker|workers|meeting|singer|dancer|birthday|family)\b/i;
const nonPhotoPattern = /\b(map|flag|logo|seal|coat of arms|diagram|poster|cartoon)\b/i;
const documentScanPattern = /\b(pdf|djvu|volume|frontispiece|plate|text page|book scan|book illustration)\b/i;
const animalMismatchPattern = /\b(catfish|dragon|bird|horse|dog|cat|fish|cow|goat|eagle|bear|lion|tiger|snake)\b/i;
const folkloreArtPattern = /\b(engraving|etching|illustration|woodcut|painting|drawing|print)\b/i;
const grainyArchivePattern = /\b(archival|archive|historic|grainy|photograph|photo|portrait|military|barracks|fort|hospital|sanatorium|asylum|staircase|corridor)\b/i;
const figurePattern = /\b(figure|shadow|ghostly|apparition|lady|sentry|soldier|mask|monk|nun|priest)\b/i;
const dollPattern = /\b(doll|toy|nursery|music box)\b/i;
const occultPattern = /\b(occult|ritual|demon|devil|witch|nun|priest|monk|church|altar|ceremony)\b/i;
const creaturePattern = /\b(creature|monster|cryptid|beast|ghoul|apparition|ghost|shadow|figure|doll|mask|witch|devil|demon)\b/i;
const usefulVisualPattern =
  /\b(ghost town|abandoned|historic|old|ruin|ruins|building|buildings|street|storefront|mine|church|road|window|town|house|desert|engraving|illustration|hospital|fort|barracks|military|photograph|photo|figure|staircase|corridor|ward|bridge|forest|woods|mask|doll|altar)\b/i;
const entityBeatPattern =
  /\b(ghoul|demon|devil|witch|creature|monster|cryptid|shadow|figure|ghost|doll|nun|monk|priest|mask|soldier|apparition|entity|child|watcher)\b/i;
const archiveBeatPattern = /\b(newspaper|archive|photo|photograph|portrait|clipping|court|report)\b/i;

const metadataText = (candidate: Pick<AssetCandidate, "title" | "searchText">): string =>
  `${candidate.title} ${candidate.searchText ?? ""}`.toLowerCase();

const unique = (values: Array<string | undefined>): string[] =>
  Array.from(
    new Set(
      values
        .map((value) => value?.trim())
        .filter((value): value is string => Boolean(value))
    )
  );

const eventIdentifierPattern = /\b(?:Flight\s*\d{2,4}[A-Z]?|FLT\s*\d{2,4}[A-Z]?|Operation\s+[A-Z][A-Za-z0-9'-]+(?:\s+[A-Z][A-Za-z0-9'-]+){0,3}|(?:RMS|SS|USS|HMS|MV|USCGC)\s+[A-Z][A-Za-z0-9'-]+(?:\s+[A-Z][A-Za-z0-9'-]+){0,3})\b/g;

const cleanEventPhrase = (value: string | undefined): string | undefined => {
  const cleaned = value?.replace(/\s+/g, " ").trim();
  if (!cleaned || cleaned.length < 6 || cleaned.length > 120) {
    return undefined;
  }
  return cleaned;
};

const storyEventIdentityPhrases = (story: StoryPacket, evidenceBundle?: EvidenceBundle): string[] =>
  unique([
    story.title,
    story.location.split(",")[0]?.trim(),
    ...story.sourceList.map((source) => source.title),
    ...(evidenceBundle?.lead.aliases ?? []),
    ...(evidenceBundle?.lead.peopleEntities ?? []),
    ...story.visualQueries
  ]
    .map((value) => cleanEventPhrase(value))
    .filter((value): value is string => Boolean(value))
    .concat(
      [story.title, ...story.sourceList.map((source) => source.title)]
        .flatMap((value) => Array.from((value ?? "").matchAll(eventIdentifierPattern)).map((match) => match[0]?.trim()))
        .filter((value): value is string => Boolean(value))
    )).slice(0, 16);

const primaryProviderIdsForStory = (story: StoryPacket): Array<AssetCandidate["provider"]> => {
  const ids = new Set<AssetCandidate["provider"]>([
    "library-of-congress",
    "wikimedia-commons",
    "europeana",
    "internet-archive",
    "nara"
  ]);
  const joined = `${story.title} ${story.location} ${story.tags.join(" ")} ${story.sourceList.map((source) => source.title).join(" ")}`.toLowerCase();
  if (/\b(flight|aircraft|plane|airliner|aviation)\b/.test(joined)) {
    ids.add("ntsb");
    ids.add("faa");
  }
  if (/\b(ship|shipwreck|marine|vessel|ocean|sea|navy|torpedo)\b/.test(joined)) {
    ids.add("nara");
  }
  if (/\b(military|war|battle|operation|fort|barracks|army|navy|marines)\b/.test(joined)) {
    ids.add("dvids");
    ids.add("nara");
  }
  return [...ids];
};

const subjectHintsForBeat = (story: StoryPacket, beat: VisualBeat): string[] =>
  unique([
    ...literalVisualTargets(beat.text),
    ...beat.terms,
    story.title,
    story.location.split(",")[0]?.trim()
  ]).slice(0, 8);

const visualRoleForText = (provider: AssetRecord["provider"], text: string): AssetRecord["visualRole"] => {
  if (provider === "openai-image" && /\b(doll|figure|shadow|ghost|monster|creature|demon|witch|mask|nun|monk)\b/i.test(text)) {
    return "ai-entity";
  }
  if (/\b(doll|toy|music box|artifact|box|mask|camera|photo|portrait)\b/i.test(text)) {
    return "object";
  }
  if (/\b(figure|shadow|ghost|monster|creature|demon|witch|nun|monk|priest|child)\b/i.test(text)) {
    return "entity";
  }
  if (/\b(engraving|etching|illustration|woodcut|painting|drawing|print)\b/i.test(text)) {
    return "folklore-art";
  }
  if (/\b(military|fort|barracks|uniform|sentry|soldier|bunker)\b/i.test(text)) {
    return "military";
  }
  if (/\b(newspaper|archive|archival|photograph|portrait|clipping)\b/i.test(text)) {
    return "archive";
  }
  if (/\b(room|hallway|corridor|ward|bedroom|nursery|basement|cellar|tunnel)\b/i.test(text)) {
    return "interior";
  }
  if (/\b(road|bridge|woods|forest|church|building|house|hotel|fort|hospital)\b/i.test(text)) {
    return "place";
  }
  return "exterior";
};

const normalizePlanningKey = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const realAssetProvider = (provider: AssetRecord["provider"]): boolean => provider !== "openai-image" && provider !== "generated";

const visualPurposeForBeat = (story: StoryPacket, beat: VisualBeat): CandidateAiImageTarget["visualPurpose"] => {
  const text = `${beat.text} ${beat.terms.join(" ")}`.toLowerCase();
  if (beat.index === 0) {
    return "title-hero";
  }
  if (/\b(found dead|body|bodies|aftermath|afterward|remains|exhumed|burned|discovered inside)\b/i.test(text)) {
    return "aftermath";
  }
  if (/\b(photo|photograph|camera|portrait|mask|masks|note|notes|letter|letters|report|document|paper|papers|evidence|radio|transmission)\b/i.test(text)) {
    return "key-evidence";
  }
  if (/\b(figure|ghost|apparition|shadow|monster|creature|demon|witch|doll|nun|monk|priest|watcher|entity)\b/i.test(text)) {
    return "main-figure";
  }
  if (/\b(room|hallway|corridor|ward|church|house|hotel|fort|barracks|bridge|woods|forest|road|ship|radio room|deck|hospital|asylum|sanatorium)\b/i.test(text)) {
    return "main-location";
  }
  if (beat.index >= Math.max(2, Math.floor((story.keyFacts.length + 1) / 2)) || /\b(found|caught fire|appeared|followed|accused|convicted|vanished|stood)\b/i.test(text)) {
    return "main-event";
  }
  return "reported-encounter";
};

const topicKeyForBeat = (story: StoryPacket, beat: VisualBeat, matchedHint?: string): string => {
  const anchor =
    matchedHint ||
    literalVisualTargets(beat.text)[0] ||
    beat.terms[0] ||
    beat.queries[0] ||
    story.title;
  return normalizePlanningKey(anchor)
    .split(/\s+/)
    .filter((token) => token.length >= 3)
    .slice(0, 5)
    .join("-");
};

const literalMatchScore = (beat: VisualBeat | undefined, target: string): number => {
  if (!beat) {
    return 0;
  }

  const literalTargets = literalVisualTargets(beat.text);
  if (literalTargets.length === 0) {
    return 0;
  }

  return literalTargets.reduce((score, phrase) => {
    const tokens = keywordTokens(phrase);
    const phraseMatch = target.includes(phrase.toLowerCase()) ? 9 : 0;
    const tokenMatch = tokens.reduce((tokenScore, token) => tokenScore + (target.includes(token) ? 2 : 0), 0);
    return score + phraseMatch + tokenMatch;
  }, 0);
};

const allowsFolkloreArt = (story: StoryPacket): boolean =>
  story.tags.some((tag) => ["creature", "demon", "witch", "legend", "cursed-object", "figure", "ghost"].includes(tag));

const allowsPeopleImages = (story: StoryPacket): boolean =>
  story.tags.some((tag) => ["figure", "photo", "military", "hospital", "ghost"].includes(tag));

const boostForProvider = (provider: AssetCandidate["provider"]): number => {
  switch (provider) {
    case "ntsb":
      return 22;
    case "faa":
      return 20;
    case "dvids":
      return 16;
    case "europeana":
      return 14;
    case "internet-archive":
      return 13;
    case "nara":
      return 12;
    case "wikimedia-commons":
      return 6;
    case "library-of-congress":
      return 4;
    case "met-museum":
      return 2;
    case "pexels":
      return -2;
    case "pixabay":
      return -4;
    default:
      return 0;
  }
};

const scoreCandidateForBeat = (story: StoryPacket, beat: VisualBeat | undefined, candidate: AssetCandidate): number => {
  const target = metadataText(candidate);
  const storyTokens = keywordTokens(`${story.location} ${story.title} ${story.era} ${story.visualQueries.join(" ")}`);
  const beatTokens = beat ? keywordTokens(`${beat.text} ${beat.terms.join(" ")}`) : [];
  const locationTokens = keywordTokens(story.location);
  const identityPhrases = storyEventIdentityPhrases(story);
  const exactPlace = story.location.split(",")[0]?.toLowerCase() ?? "";
  const titleLower = candidate.title.toLowerCase();
  const termScore = beatTokens.reduce((score, token) => score + (target.includes(token) ? 4 : 0), 0);
  const locationScore = locationTokens.reduce((score, token) => score + (target.includes(token) ? 6 : 0), 0);
  const storyScore = storyTokens.reduce((score, token) => score + (target.includes(token) ? 1 : 0), 0);
  const exactPlaceBoost = exactPlace && target.includes(exactPlace) ? 10 : 0;
  const archivalBoost = usefulVisualPattern.test(target) ? 3 : 0;
  const queryHintBoost = beat && beat.queries.includes(candidate.query) ? 2 : 0;
  const literalBoost = literalMatchScore(beat, target);
  const identityBoost = identityPhrases.reduce((score, phrase) => score + (target.includes(phrase.toLowerCase()) ? 9 : 0), 0);
  const peoplePenalty = peopleHeavyPattern.test(target) ? (allowsPeopleImages(story) ? -1 : -12) : 0;
  const nonPhotoPenalty = nonPhotoPattern.test(target) ? -10 : 0;
  const documentScanPenalty = documentScanPattern.test(target) ? -18 : 0;
  const folkloreArtScore = folkloreArtPattern.test(target) ? (allowsFolkloreArt(story) ? 8 : -6) : 0;
  const grainyArchiveScore = grainyArchivePattern.test(target) ? 5 : 0;
  const figureScore = figurePattern.test(target) && story.tags.some((tag) => ["figure", "ghost", "creature", "military", "doll"].includes(tag)) ? 8 : 0;
  const dollScore = dollPattern.test(target) && story.tags.some((tag) => ["cursed-object", "figure", "ghost", "doll"].includes(tag)) ? 10 : 0;
  const occultScore = occultPattern.test(target) && story.tags.some((tag) => ["demon", "witch", "ritual", "church"].includes(tag)) ? 8 : 0;
  const evidenceClassificationBoost =
    candidate.evidenceClassification === "actual-case"
      ? 26
      : candidate.evidenceClassification === "actual-location"
        ? 18
        : candidate.evidenceClassification === "actual-person-or-object"
          ? 15
          : candidate.evidenceClassification === "archival-context"
            ? 10
            : candidate.evidenceClassification === "era-context"
              ? 4
              : 0;
  const providerPriorityBoost = Math.round((candidate.providerPriority ?? 40) / 10) - 4;
  const entityBeatScore = beat && entityBeatPattern.test(`${beat.text} ${beat.terms.join(" ")}`) ? (creaturePattern.test(target) ? 14 : -14) : 0;
  const mismatchPenalty = strongLocationPenaltyPattern.test(target) && !titleLower.includes(exactPlace) ? -18 : 0;
  const animalPenalty = beat && entityBeatPattern.test(`${beat.text} ${beat.terms.join(" ")}`) && animalMismatchPattern.test(target) ? -18 : 0;
  const robertText = beat?.text ?? "";
  const robertBeatScore =
    story.storyId === "robert-the-doll"
      ? (/\brobert the doll\b/i.test(target) ? 38 : 0) +
        (/\bdoll|face|stare|eyes|listening\b/i.test(robertText) && /\b(robert the doll|doll|antique doll|museum case|display case|sailor suit)\b/i.test(target) ? 18 : 0) +
        (/\bletter|letters|apolog(?:y|ies)|mail\b/i.test(robertText) && /\b(letter|letters|mail|envelope|handwritten)\b/i.test(target) ? 16 : 0) +
        (/\bphoto|photograph|camera|picture\b/i.test(robertText) && /\b(photo|photograph|portrait|camera|robert the doll)\b/i.test(target) ? 14 : 0) +
        (/\bglass case|museum|room|display\b/i.test(robertText) && /\b(case|museum|display|room|interior|robert the doll)\b/i.test(target) ? 14 : 0) -
        (/\bhemingway|sailfish|jenny lind|opera|christmas tree|milliner\b/i.test(target) ? 36 : 0)
      : 0;

  return (
    termScore +
    locationScore +
    storyScore +
    exactPlaceBoost +
    archivalBoost +
    queryHintBoost +
    literalBoost +
    identityBoost +
    boostForProvider(candidate.provider) +
    peoplePenalty +
    nonPhotoPenalty +
    documentScanPenalty +
    folkloreArtScore +
    grainyArchiveScore +
    figureScore +
    dollScore +
    occultScore +
    evidenceClassificationBoost +
    providerPriorityBoost +
    entityBeatScore +
    robertBeatScore +
    mismatchPenalty +
    animalPenalty
  );
};

const scoreCandidateOverall = (story: StoryPacket, beats: VisualBeat[], candidate: AssetCandidate): number =>
  Math.max(...beats.map((beat) => scoreCandidateForBeat(story, beat, candidate)), scoreCandidateForBeat(story, undefined, candidate));

const sleep = async (ms: number): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, ms));
};

const patternFromString = (value?: string): RegExp | undefined => {
  if (!value?.trim()) {
    return undefined;
  }

  try {
    return new RegExp(value, "i");
  } catch {
    return undefined;
  }
};

const matchesReferenceOverride = (candidate: AssetCandidate, override: ReferenceAssetOverride): boolean => {
  const target = metadataText(candidate);
  if (override.provider && candidate.provider !== override.provider) {
    return false;
  }
  if (override.remoteUrl && candidate.remoteUrl !== override.remoteUrl) {
    return false;
  }

  const titlePattern = patternFromString(override.titlePattern);
  if (titlePattern && !titlePattern.test(candidate.title)) {
    return false;
  }

  if (override.titleIncludes?.length) {
    const lowered = candidate.title.toLowerCase();
    if (!override.titleIncludes.every((value) => lowered.includes(value.toLowerCase()))) {
      return false;
    }
  }

  if (override.searchText && !target.includes(override.searchText.toLowerCase())) {
    return false;
  }

  return true;
};

export class AssetFetcher {
  private readonly providers = new ProviderRegistry();
  private readonly openAiImages = new OpenAiImageProvider();

  private aiImageLimitForMode(runMode: RunMode, generationControls?: GenerationControls): number {
    if (generationControls?.enableAiImages) {
      return Math.max(
        0,
        Math.min(
          generationControls.aiImageMaxCount ?? (runMode === "cheap" ? 3 : 4),
          runMode === "cheap" ? 3 : 4
        )
      );
    }

    if (runMode === "prep") {
      return 0;
    }

    return runMode === "cheap"
      ? Math.min(appConfig.aiImageMaxCount, appConfig.cheapAiImageMaxCount)
      : Math.min(appConfig.aiImageMaxCount, appConfig.productionAiImageMaxCount);
  }

  private aiImageQualityForMode(runMode: RunMode, generationControls?: GenerationControls): string {
    if (generationControls?.aiImageQuality?.trim()) {
      return generationControls.aiImageQuality.trim();
    }

    return runMode === "cheap" ? appConfig.cheapAiImageQuality : appConfig.productionAiImageQuality;
  }

  private aiImagesEnabled(runMode: RunMode, generationControls?: GenerationControls): boolean {
    if (generationControls?.enableAiImages) {
      return this.openAiImages.isAvailable() && this.aiImageLimitForMode(runMode, generationControls) > 0;
    }

    return appConfig.aiImageMode !== "off" && this.openAiImages.isAvailable() && this.aiImageLimitForMode(runMode) > 0;
  }

  private async isReadable(filePath: string): Promise<boolean> {
    try {
      await access(filePath, fsConstants.R_OK);
      return true;
    } catch {
      return false;
    }
  }

  private async prepareRenderableImage(projectDir: string, sourcePath: string, fileStem: string): Promise<string | undefined> {
    const preparedDir = path.join(projectDir, "assets", "prepared");
    await ensureDir(preparedDir);
    const preparedPath = path.join(preparedDir, `${fileStem}.jpg`);

    try {
      await runFfmpeg([
        "-y",
        "-i",
        sourcePath,
        "-frames:v",
        "1",
        "-filter_complex",
        "[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=24:1,eq=contrast=1.02:saturation=0.78:brightness=-0.05[bg];" +
          "[0:v]scale=1032:1840:force_original_aspect_ratio=decrease,setsar=1,eq=contrast=1.02:saturation=0.88[fg];" +
          "[bg][fg]overlay=(W-w)/2:(H-h)/2,drawbox=x=28:y=44:w=1024:h=1832:color=0x111111@0.20:t=4[out]",
        "-map",
        "[out]",
        preparedPath
      ]);
      return (await this.isReadable(preparedPath)) ? preparedPath : undefined;
    } catch {
      return undefined;
    }
  }

  private async createFallbackStill(projectDir: string, story: StoryPacket): Promise<string> {
    const fallbackPath = path.join(projectDir, "assets", "prepared", "fallback-still.jpg");
    await ensureDir(path.dirname(fallbackPath));
    const font = drawtextFontPath(appConfig.fontFile);
    const title = escapeDrawtext(story.location);
    const tag = escapeDrawtext("ARCHIVE STILL");
    const note = escapeDrawtext("Validated fallback visual");

    await runFfmpeg([
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=0x5e4b3c:s=1080x1920",
      "-frames:v",
      "1",
      "-vf",
      `noise=alls=6:allf=t,drawgrid=w=180:h=180:t=1:c=0xD1B48A@0.10,drawbox=x=62:y=62:w=956:h=1796:color=0x1a1512@0.45:t=fill,drawbox=x=108:y=124:w=864:h=264:color=0x80684f@0.22:t=fill,drawtext=fontfile='${font}':text='${tag}':fontcolor=0xF5E7D3:fontsize=42:x=118:y=174,drawtext=fontfile='${font}':text='${title}':fontcolor=0xFFF4E6:fontsize=78:x=118:y=264,drawtext=fontfile='${font}':text='${note}':fontcolor=0xE9D5B5:fontsize=34:x=118:y=350`,
      fallbackPath
    ]);

    return fallbackPath;
  }

  private async downloadCandidate(candidate: AssetCandidate): Promise<{ buffer: Buffer; contentType: string | null } | undefined> {
    if (!candidate.remoteUrl) {
      return undefined;
    }

    const retryDelays = [0, 1200, 2600, 5000];
    const headers: Record<string, string> = {
      "User-Agent": "DarkArchiveAutomator/0.1"
    };

    if (candidate.provider === "wikimedia-commons") {
      headers.Referer = "https://commons.wikimedia.org/";
      headers.Accept = "image/avif,image/webp,image/apng,image/*,*/*;q=0.8";
    }

    for (const delay of retryDelays) {
      if (delay > 0) {
        await sleep(delay);
      }

      const response = await fetch(candidate.remoteUrl, { headers });
      if (response.ok) {
        return {
          buffer: Buffer.from(await response.arrayBuffer()),
          contentType: response.headers.get("content-type")
        };
      }

      if (response.status !== 429 && response.status !== 503) {
        return undefined;
      }
    }

    return undefined;
  }

  private async candidateToRecord(
    projectDir: string,
    candidate: AssetCandidate,
    fileStem: string,
    options?: {
      beatIds?: string[];
      subjectHints?: string[];
      referenceLockedBeatId?: string;
      coverageType?: AssetRecord["coverageType"];
      visualPurpose?: AssetRecord["visualPurpose"];
      topicKey?: string;
      generationReason?: string;
      matchedHint?: string;
    }
  ): Promise<AssetRecord | undefined> {
    const assetsDir = path.join(projectDir, "assets");
    await ensureDir(assetsDir);
    const payload = await this.downloadCandidate(candidate);
    if (!payload) {
      return undefined;
    }

    const extension = imageExtension(candidate, payload.contentType);
    if (extension.toLowerCase() === ".gif") {
      return undefined;
    }

    const absolutePath = path.join(assetsDir, `${fileStem}${extension}`);
    await writeFile(absolutePath, payload.buffer);
    if (!(await this.isReadable(absolutePath))) {
      return undefined;
    }

    const preparedPath = await this.prepareRenderableImage(projectDir, absolutePath, fileStem);
    if (!preparedPath) {
      return undefined;
    }

    return {
      id: `asset-${fileStem}`,
      provider: candidate.provider,
      title: candidate.title,
      localPath: toRepoRelative(absolutePath),
      preparedPath: toRepoRelative(preparedPath),
      remoteUrl: candidate.remoteUrl ?? "",
      thumbnailUrl: candidate.thumbnailUrl,
      sourcePageUrl: candidate.sourcePageUrl,
      license: candidate.license,
      rightsSummary: candidate.rightsSummary,
      attribution: candidate.attribution,
      query: candidate.query,
      searchText: candidate.searchText,
      usable: true,
      beatIds: options?.beatIds,
      subjectHints: options?.subjectHints,
      referenceLockedBeatId: options?.referenceLockedBeatId,
      visualRole: visualRoleForText(candidate.provider, metadataText(candidate)),
      coverageType: options?.coverageType ?? (realAssetProvider(candidate.provider) ? "real" : "ai"),
      visualPurpose: options?.visualPurpose,
      topicKey: options?.topicKey,
      generationReason: options?.generationReason,
      matchedHint: options?.matchedHint,
      assetType: candidate.assetType,
      evidenceClassification: candidate.evidenceClassification,
      providerRecordId: candidate.providerRecordId,
      providerPriority: candidate.providerPriority
    };
  }

  private async localFileToRecord(
    projectDir: string,
    story: StoryPacket,
    sourcePath: string,
    title: string,
    fileStem: string,
    beat: VisualBeat,
    override: ReferenceAssetOverride
  ): Promise<AssetRecord | undefined> {
    if (!(await this.isReadable(sourcePath))) {
      return undefined;
    }

    const assetsDir = path.join(projectDir, "assets");
    await ensureDir(assetsDir);
    const extension = path.extname(sourcePath) || ".jpg";
    const absolutePath = path.join(assetsDir, `${fileStem}${extension}`);
    await copyFile(sourcePath, absolutePath);
    const preparedPath = await this.prepareRenderableImage(projectDir, absolutePath, fileStem);
    if (!preparedPath) {
      return undefined;
    }

    return {
      id: `asset-${fileStem}`,
      provider: override.provider ?? "generated",
      title,
      localPath: toRepoRelative(absolutePath),
      preparedPath: toRepoRelative(preparedPath),
      remoteUrl: override.remoteUrl ?? "",
      sourcePageUrl: override.sourcePageUrl ?? "",
      license: override.provider === "openai-image" ? `Generated with ${appConfig.openAiImageModel}` : "Local reference asset",
      query: override.query ?? beat.queries[0] ?? beat.text,
      searchText: override.searchText,
      usable: true,
      beatIds: [beat.id],
      subjectHints: unique([override.query, ...(beat.terms ?? [])]),
      referenceLockedBeatId: beat.id,
      visualRole: visualRoleForText(override.provider ?? "generated", `${title} ${override.searchText ?? ""}`),
      coverageType: override.provider === "openai-image" ? "ai" : "real",
      visualPurpose: visualPurposeForBeat(story, beat),
      topicKey: topicKeyForBeat(story, beat),
      generationReason: "Reference override locked this beat to an explicit editorial asset."
    };
  }

  private async resolveReferenceAssetOverride(
    projectDir: string,
    story: StoryPacket,
    beat: VisualBeat,
    referenceBeat: ReferenceBeatManifest,
    index: number
  ): Promise<AssetRecord | undefined> {
    const override = referenceBeat.assetOverride;
    if (!override) {
      return undefined;
    }

    const fileStem = `reference-${index + 1}-${sanitizeFilename(referenceBeat.id)}`;
    if (override.localPath) {
      const localPath = path.isAbsolute(override.localPath) ? override.localPath : path.resolve(appConfig.repoRoot, override.localPath);
      return await this.localFileToRecord(projectDir, story, localPath, `${referenceBeat.visualQuery} reference asset`, fileStem, beat, override);
    }

    if (!override.query && !override.remoteUrl) {
      return undefined;
    }

    const candidates = override.remoteUrl
      ? (() => {
          const provider =
            override.provider &&
            override.provider !== "openai-image" &&
            override.provider !== "generated"
              ? override.provider
              : "wikimedia-commons";
          return [
            {
              provider,
              title: referenceBeat.visualQuery,
              remoteUrl: override.remoteUrl,
              sourcePageUrl: override.sourcePageUrl ?? override.remoteUrl,
              license: "Reference override",
              query: override.query ?? referenceBeat.visualQuery,
              searchText: override.searchText
            } satisfies AssetCandidate
          ];
        })()
      : await this.collectCandidates(story, [override.query ?? referenceBeat.visualQuery]);
    const constrainedOverride = Boolean(
      override.remoteUrl ||
        override.provider ||
        override.titlePattern ||
        (override.titleIncludes && override.titleIncludes.length > 0) ||
        override.searchText
    );
    const match = candidates.find((candidate) => matchesReferenceOverride(candidate, override)) ?? (constrainedOverride ? undefined : candidates[0]);
    if (!match) {
      return undefined;
    }

    return await this.candidateToRecord(projectDir, match, fileStem, {
      beatIds: [beat.id],
      subjectHints: unique([referenceBeat.visualQuery, ...(referenceBeat.subjectHints ?? []), ...beat.terms]),
      referenceLockedBeatId: beat.id
    });
  }

  private async generateReferenceAiAsset(
    projectDir: string,
    story: StoryPacket,
    beat: VisualBeat,
    referenceBeat: ReferenceBeatManifest,
    index: number,
    runMode: RunMode
  ): Promise<{ asset?: AssetRecord; cacheHit: boolean }> {
    if (!referenceBeat.aiImagePrompt || !this.openAiImages.isAvailable()) {
      return { cacheHit: false };
    }

    const aiDir = path.join(projectDir, "assets", "generated");
    await ensureDir(aiDir);
    const fileStem = `reference-ai-${index + 1}-${sanitizeFilename(referenceBeat.id)}`;
    const absolutePath = path.join(aiDir, `${fileStem}.png`);
    const imageResult = await this.openAiImages.generate(referenceBeat.aiImagePrompt, absolutePath, {
      quality: this.aiImageQualityForMode(runMode)
    });
    if (!(await this.isReadable(absolutePath))) {
      return { cacheHit: imageResult.cacheHit };
    }

    const preparedPath = await this.prepareRenderableImage(projectDir, absolutePath, fileStem);
    if (!preparedPath) {
      return { cacheHit: imageResult.cacheHit };
    }

    return {
      cacheHit: imageResult.cacheHit,
      asset: {
        id: `asset-${fileStem}`,
        provider: "openai-image",
        title: `Reference AI still: ${referenceBeat.visualQuery}`,
        localPath: toRepoRelative(absolutePath),
        preparedPath: toRepoRelative(preparedPath),
        remoteUrl: "",
        sourcePageUrl: "",
        license: `Generated with ${appConfig.openAiImageModel}`,
        attribution: imageResult.revisedPrompt ? `Prompt revised by ${appConfig.openAiImageModel}` : undefined,
        query: referenceBeat.visualQuery,
        searchText: referenceBeat.aiImagePrompt,
        usable: true,
        beatIds: [beat.id],
        subjectHints: unique([referenceBeat.visualQuery, ...(referenceBeat.subjectHints ?? []), ...beat.terms]),
        referenceLockedBeatId: beat.id,
        visualRole: "ai-entity",
        coverageType: "ai",
        visualPurpose: visualPurposeForBeat(story, beat),
        topicKey: topicKeyForBeat(story, beat, referenceBeat.visualQuery),
        generationReason: "Reference manifest explicitly requested an AI visual for this beat."
      }
    };
  }

  private evidenceAssetToCandidate(asset: EvidenceBundle["assets"][number]): AssetCandidate {
    return {
      provider: asset.provider === "wikidata" ? "wikimedia-commons" : asset.provider,
      title: asset.title,
      remoteUrl: asset.remoteUrl,
      thumbnailUrl: asset.thumbnailUrl,
      sourcePageUrl: asset.sourceUrl,
      license: asset.license ?? asset.rightsSummary ?? "Source asset",
      rightsSummary: asset.rightsSummary,
      attribution: asset.attribution,
      query: asset.query,
      searchText: asset.searchText,
      providerRecordId: asset.providerRecordId,
      assetType: asset.assetType,
      evidenceClassification: asset.classification,
      providerPriority: asset.providerPriority,
      year: asset.year,
      usableAsVisual: asset.usableAsVisual,
      rightsCleared: asset.rightsCleared,
      actualCaseScore: asset.actualCaseScore,
      relevanceScore: asset.relevanceScore,
      notes: asset.notes
    };
  }

  private async collectCandidates(
    story: StoryPacket,
    queries: string[],
    evidenceBundle?: EvidenceBundle
  ): Promise<AssetCandidate[]> {
    const fromEvidence = (evidenceBundle?.assets ?? [])
      .filter((asset) => asset.usableAsVisual)
      .map((asset) => this.evidenceAssetToCandidate(asset));
    const eventPhrases = storyEventIdentityPhrases(story, evidenceBundle);
    const searchContext = {
      lead: evidenceBundle?.lead ?? {
        canonicalTitle: story.title,
        aliases: eventPhrases.slice(0, 8),
        location: story.location,
        category: story.tags[0] ?? story.lane,
        peopleEntities: [],
        initialEvidenceIndicators: eventPhrases.slice(0, 8)
      },
      storyTitle: story.title,
      location: story.location,
      era: story.era,
      tags: story.tags,
      sourceHints: eventPhrases
    };
    const primaryProviders = primaryProviderIdsForStory(story);
    const discoveredPrimary =
      fromEvidence.length >= 14
        ? []
        : await this.providers.searchAssets(queries, searchContext, {
            limitPerProvider: 4,
            includeSupportingSources: false,
            providerIds: primaryProviders
          });
    const supportingProvidersNeeded = fromEvidence.length + discoveredPrimary.length < 10;
    const discoveredSupporting =
      supportingProvidersNeeded
        ? await this.providers.searchAssets(queries, searchContext, {
            limitPerProvider: 3,
            includeSupportingSources: true,
            providerIds: ["pexels", "pixabay", "met-museum"]
          })
        : [];

    const seen = new Set<string>();
    return [...fromEvidence, ...discoveredPrimary, ...discoveredSupporting].filter((candidate) => {
      const key = [candidate.providerRecordId, candidate.sourcePageUrl, candidate.remoteUrl, candidate.title].filter(Boolean).join("::");
      if (!candidate.remoteUrl || seen.has(key)) {
        return false;
      }

      seen.add(key);
      return true;
    });
  }

  private chooseCandidates(story: StoryPacket, beats: VisualBeat[], candidates: AssetCandidate[]): SelectedAssetCandidate[] {
    const targetCount = Math.max(appConfig.assetTargetCount, Math.min(22, beats.length + 6));
    const selected = new Map<string, SelectedAssetCandidate>();
    const exactPlace = story.location.split(",")[0]?.toLowerCase() ?? "";
    const exactPlaceCandidates = candidates.filter((candidate) => metadataText(candidate).includes(exactPlace));
    const entityDrivenStory = story.tags.some((tag) => ["creature", "demon", "witch", "figure", "ghost", "cursed-object", "doll", "photo"].includes(tag));
    const entityCandidates = candidates.filter((candidate) =>
      /\b(doll|figure|shadow|ghost|illustration|engraving|etching|painting|witch|devil|demon|monster|creature|cryptid|mask|monk|nun|soldier|portrait|photograph|photo)\b/i.test(
        metadataText(candidate)
      )
    );
    const candidatePool =
      exactPlaceCandidates.length >= Math.min(targetCount, 6) && !entityDrivenStory
        ? exactPlaceCandidates
        : Array.from(new Map([...entityCandidates, ...exactPlaceCandidates, ...candidates].map((candidate) => [candidate.remoteUrl, candidate])).values());

    for (const beat of beats) {
      const ranked = [...candidatePool]
        .map((candidate) => ({ candidate, score: scoreCandidateForBeat(story, beat, candidate) }))
        .filter((entry) => entry.score >= 8)
        .sort((left, right) => right.score - left.score);

      const topEntries = ranked.slice(0, 6);
      if (topEntries.length === 0) {
        continue;
      }

      let primary = topEntries[0]?.candidate;
      if (primary && (selected.get(primary.remoteUrl)?.beatIds.length ?? 0) >= 2) {
        primary =
          topEntries.find((entry) => (selected.get(entry.candidate.remoteUrl)?.beatIds.length ?? 0) < 2)?.candidate ??
          primary;
      }
      const alternate = topEntries.find(
        (entry) =>
          entry.candidate.remoteUrl !== primary?.remoteUrl &&
          visualRoleForText(entry.candidate.provider, metadataText(entry.candidate)) !==
            visualRoleForText(primary?.provider ?? entry.candidate.provider, metadataText(primary ?? entry.candidate)) &&
          entry.score >= (topEntries[0]?.score ?? 0) - 7
      )?.candidate;

      for (const match of [primary, alternate].filter(Boolean) as AssetCandidate[]) {
        const existing = selected.get(match.remoteUrl);
        const beatHints = subjectHintsForBeat(story, beat);
        const nextSelection: SelectedAssetCandidate = {
          candidate: match,
          beatIds: unique([...(existing?.beatIds ?? []), beat.id]).slice(0, 2),
          subjectHints: unique([...(existing?.subjectHints ?? []), ...beatHints]).slice(0, 10),
          visualRole: visualRoleForText(match.provider, metadataText(match))
        };
        selected.set(match.remoteUrl, nextSelection);
      }
    }

    const remaining = [...candidatePool]
      .filter((candidate) => !selected.has(candidate.remoteUrl))
      .map((candidate) => ({ candidate, score: scoreCandidateOverall(story, beats, candidate) }))
      .filter((entry) => entry.score >= 5)
      .sort((left, right) => right.score - left.score);

    for (const { candidate } of remaining) {
      if (selected.size >= targetCount) {
        break;
      }

      selected.set(candidate.remoteUrl, {
        candidate,
        beatIds: [],
        subjectHints: unique([story.title, story.location, candidate.query]).slice(0, 6),
        visualRole: visualRoleForText(candidate.provider, metadataText(candidate))
      });
    }

    return Array.from(selected.values()).slice(0, targetCount);
  }

  private buildPreviewBeats(story: StoryPacket, beatOutline: CandidateBeatPreview[]): VisualBeat[] {
    return beatOutline.map((beat, index) => ({
      id: beat.id,
      index,
      sentenceIndex: index,
      text: beat.subtitleLine || beat.spokenLine,
      sentenceText: beat.spokenLine,
      startMs: index * 1800,
      endMs: index * 1800 + Math.max(beat.holdMs, 1800),
      durationSeconds: Math.max(beat.holdMs / 1000, 1.8),
      terms: unique([
        beat.visualTarget,
        beat.subject,
        beat.entityOrObject,
        beat.location,
        story.title,
        story.location.split(",")[0]?.trim(),
        ...literalVisualTargets(beat.subtitleLine || beat.spokenLine)
      ]).slice(0, 6),
      queries: unique([
        beat.visualTarget,
        beat.subject,
        beat.entityOrObject ? `${story.location} ${beat.entityOrObject}` : undefined,
        beat.location ? `${beat.location} ${beat.visualTarget}` : undefined,
        story.visualQueries[index],
        ...literalVisualTargets(beat.subtitleLine || beat.spokenLine).flatMap((target) => [
          `${story.location} ${target}`,
          `${target} eerie documentary photo`
        ])
      ]).slice(0, 10)
    }));
  }

  async prepareCandidateVisuals(
    candidateId: string,
    story: StoryPacket,
    beatOutline: CandidateBeatPreview[],
    evidenceBundle?: EvidenceBundle
  ): Promise<CandidateVisualOption[]> {
    const previewDir = path.join(appConfig.candidatePreviewsDir, sanitizeFilename(candidateId));
    await ensureDir(previewDir);

    const beats = this.buildPreviewBeats(story, beatOutline);
    const eventPhrases = storyEventIdentityPhrases(story, evidenceBundle);
    const candidateQueries = Array.from(
      new Set([
        story.location,
        story.title,
        ...eventPhrases.slice(0, 8),
        ...eventPhrases.slice(0, 5).map((phrase) => `${phrase} ${story.location}`),
        ...story.visualQueries.slice(0, 6),
        ...beats.flatMap((beat) => beat.queries.slice(0, 6))
      ])
    );
    const candidates = await this.collectCandidates(story, candidateQueries, evidenceBundle);
    const chosenCandidates = this.chooseCandidates(story, beats, candidates).slice(0, Math.max(8, Math.min(12, beats.length + 2)));
    const visuals: CandidateVisualOption[] = [];

    for (const [index, selectedCandidate] of chosenCandidates.entries()) {
      const fileStem = `candidate-${index + 1}-${sanitizeFilename(selectedCandidate.candidate.query || selectedCandidate.candidate.title)}`;
      const record = await this.candidateToRecord(previewDir, selectedCandidate.candidate, fileStem, {
        beatIds: selectedCandidate.beatIds,
        subjectHints: selectedCandidate.subjectHints
      });
      if (!record) {
        continue;
      }

      visuals.push({
        ...record,
        id: `candidate-visual-${index + 1}`,
        enabled: true,
        previewReason:
          selectedCandidate.subjectHints[0] ??
          selectedCandidate.candidate.query ??
          selectedCandidate.candidate.title
      });
    }

    return visuals;
  }

  async cloneReviewedVisualsToProject(projectDir: string, visuals: CandidateVisualOption[]): Promise<AssetRecord[]> {
    const assetsDir = path.join(projectDir, "assets");
    const preparedDir = path.join(assetsDir, "prepared");
    await ensureDir(assetsDir);
    await ensureDir(preparedDir);

    const cloned: AssetRecord[] = [];
    for (const [index, visual] of visuals.entries()) {
      const localSource = fromRepoRelative(visual.localPath);
      const preparedSource = visual.preparedPath ? fromRepoRelative(visual.preparedPath) : undefined;
      const mediaKind = visual.mediaKind ?? "image";
      const localExtension = path.extname(localSource) || ".jpg";
      const localTarget = path.join(assetsDir, `reviewed-${index + 1}${localExtension}`);
      await copyFile(localSource, localTarget);

      let preparedTargetRepo: string | undefined;
      if (mediaKind === "image") {
        const regeneratedPreparedPath = await this.prepareRenderableImage(projectDir, localTarget, `reviewed-${index + 1}`);
        if (regeneratedPreparedPath) {
          preparedTargetRepo = toRepoRelative(regeneratedPreparedPath);
        } else if (preparedSource && existsSync(preparedSource)) {
          const preparedExtension = path.extname(preparedSource) || ".jpg";
          const preparedTarget = path.join(preparedDir, `reviewed-${index + 1}${preparedExtension}`);
          await copyFile(preparedSource, preparedTarget);
          preparedTargetRepo = toRepoRelative(preparedTarget);
        }
      } else if (preparedSource && existsSync(preparedSource)) {
        const preparedExtension = path.extname(preparedSource) || ".jpg";
        const preparedTarget = path.join(preparedDir, `reviewed-${index + 1}${preparedExtension}`);
        await copyFile(preparedSource, preparedTarget);
        preparedTargetRepo = toRepoRelative(preparedTarget);
      }

      cloned.push({
        ...visual,
        id: `asset-${index + 1}`,
        localPath: toRepoRelative(localTarget),
        preparedPath: preparedTargetRepo ?? toRepoRelative(localTarget),
        searchText: unique([
          visual.searchText,
          visual.editorialDescription,
          visual.editorialNotes,
          visual.placementHint,
          visual.manualBeatTag,
          visual.sourcePageUrl,
          visual.sourceImageUrl,
          visual.creditLicenseNote,
          ...(visual.subjectHints ?? [])
        ]).join(" | "),
        subjectHints: unique([
          ...(visual.subjectHints ?? []),
          visual.editorialDescription,
          visual.editorialNotes,
          visual.placementHint,
          visual.manualBeatTag
        ]).slice(0, 14),
        coverageType: visual.coverageType ?? (visual.provider === "openai-image" ? "ai" : "real"),
        mediaKind,
        sortOrder: visual.sortOrder ?? index,
        allowRepeat: visual.allowRepeat ?? false,
        requiredUse: visual.requiredUse ?? visual.enabled,
        selectedByEditor: visual.selectedByEditor ?? visual.enabled
      });
    }

    return cloned;
  }

  private visualOptionToScoringCandidate(visual: CandidateVisualOption): AssetCandidate {
    return {
      provider:
        visual.provider === "local-upload" || visual.provider === "generated" || visual.provider === "openai-image"
          ? "wikimedia-commons"
          : visual.provider,
      title: visual.title,
      remoteUrl: visual.remoteUrl || visual.localPath,
      thumbnailUrl: visual.thumbnailUrl || visual.remoteUrl || visual.localPath,
      sourcePageUrl: visual.sourcePageUrl || visual.localPath,
      license: visual.license,
      rightsSummary: visual.rightsSummary,
      attribution: visual.attribution,
      query: visual.query,
      searchText: unique([
        visual.searchText,
        visual.editorialDescription,
        visual.placementHint,
        ...(visual.subjectHints ?? [])
      ]).join(" "),
      assetType: visual.assetType,
      evidenceClassification: visual.evidenceClassification,
      providerRecordId: visual.providerRecordId,
      providerPriority: visual.providerPriority
    };
  }

  private bestReviewedVisualScoreForBeat(
    story: StoryPacket,
    beat: VisualBeat,
    visuals: CandidateVisualOption[]
  ): number {
    return Math.max(
      ...visuals.map((visual) => {
        const scoringCandidate = this.visualOptionToScoringCandidate(visual);
        const baseScore = scoreCandidateForBeat(story, beat, scoringCandidate);
        const beatIdBoost = visual.beatIds?.includes(beat.id) ? 18 : 0;
        const hintText = `${visual.editorialDescription ?? ""} ${visual.placementHint ?? ""} ${(visual.subjectHints ?? []).join(" ")}`.toLowerCase();
        const hintBoost = beat.terms.reduce((score, term) => score + (hintText.includes(term.toLowerCase()) ? 2 : 0), 0);
        return baseScore + beatIdBoost + hintBoost;
      }),
      Number.NEGATIVE_INFINITY
    );
  }

  private bestRealScoreForBeat(story: StoryPacket, beat: VisualBeat, candidates: AssetCandidate[]): number {
    return Math.max(
      ...candidates.map((candidate) => scoreCandidateForBeat(story, beat, candidate)),
      Number.NEGATIVE_INFINITY
    );
  }

  private normalizeAiHints(hints?: string[]): string[] {
    return unique(hints)
      .map((hint) => hint.trim())
      .filter((hint) => hint.length >= 3)
      .slice(0, 8);
  }

  private hintScoreForBeat(hint: string, beat: VisualBeat): number {
    const hintKey = normalizePlanningKey(hint);
    const beatText = normalizePlanningKey(`${beat.text} ${beat.terms.join(" ")} ${beat.queries.join(" ")}`);
    if (!hintKey || !beatText) {
      return 0;
    }

    if (beatText.includes(hintKey)) {
      return 18;
    }

    const hintTokens = hintKey.split(/\s+/).filter((token) => token.length >= 3);
    return hintTokens.reduce((score, token) => score + (beatText.includes(token) ? 5 : 0), 0);
  }

  private bestMatchingHint(hints: string[], beat: VisualBeat): { hint?: string; score: number } {
    let bestHint: string | undefined;
    let bestScore = 0;
    for (const hint of hints) {
      const score = this.hintScoreForBeat(hint, beat);
      if (score > bestScore) {
        bestHint = hint;
        bestScore = score;
      }
    }

    return {
      hint: bestScore >= 6 ? bestHint : undefined,
      score: bestScore
    };
  }

  private reviewedCoverageForBeat(
    story: StoryPacket,
    beat: VisualBeat,
    visuals: CandidateVisualOption[]
  ): { bestRealScore: number; coveredByRealAssetIds: string[] } {
    const scoredVisuals = visuals
      .filter((visual) => realAssetProvider(visual.provider))
      .map((visual) => {
        const scoringCandidate = this.visualOptionToScoringCandidate(visual);
        const baseScore = scoreCandidateForBeat(story, beat, scoringCandidate);
        const beatIdBoost = visual.beatIds?.includes(beat.id) ? 18 : 0;
        const hintText = `${visual.editorialDescription ?? ""} ${visual.placementHint ?? ""} ${(visual.subjectHints ?? []).join(" ")}`.toLowerCase();
        const hintBoost = beat.terms.reduce((score, term) => score + (hintText.includes(term.toLowerCase()) ? 2 : 0), 0);
        return {
          id: visual.id,
          score: baseScore + beatIdBoost + hintBoost
        };
      })
      .sort((left, right) => right.score - left.score);

    const bestRealScore = scoredVisuals[0]?.score ?? Number.NEGATIVE_INFINITY;
    const coverageThreshold = beat.index === 0 || literalVisualTargets(beat.text).length > 0 ? 16 : 20;
    const coveredByRealAssetIds = scoredVisuals.filter((entry) => entry.score >= coverageThreshold).slice(0, 2).map((entry) => entry.id);

    return {
      bestRealScore,
      coveredByRealAssetIds
    };
  }

  private buildAiPlanFromReviewedVisuals(
    story: StoryPacket,
    beats: VisualBeat[],
    visuals: CandidateVisualOption[],
    options?: {
      maxAiImages?: number;
      hints?: string[];
    }
  ): CandidateAiImagePlan {
    const maxAiImages = Math.max(0, Math.min(options?.maxAiImages ?? 3, 4));
    const hints = this.normalizeAiHints(options?.hints);
    const rawTargets = beats.map((beat) => {
      const { bestRealScore, coveredByRealAssetIds } = this.reviewedCoverageForBeat(story, beat, visuals);
      const hintMatch = this.bestMatchingHint(hints, beat);
      const visualPurpose = visualPurposeForBeat(story, beat);
      const topicKey = topicKeyForBeat(story, beat, hintMatch.hint);
      const archiveHeavy = archiveBeatPattern.test(`${beat.text} ${beat.terms.join(" ")}`) && visualPurpose === "key-evidence";
      const coveredByReal = coveredByRealAssetIds.length > 0 || bestRealScore >= 20;
      const severityBoost = bestRealScore < 10 ? 16 : bestRealScore < 16 ? 9 : 0;
      const priority =
        (hintMatch.hint ? 36 + hintMatch.score : 0) +
        (beat.index === 0 ? 14 : 0) +
        (visualPurpose === "main-event" ? 12 : 0) +
        (visualPurpose === "key-evidence" ? 11 : 0) +
        (visualPurpose === "main-figure" ? 10 : 0) +
        (beat.durationSeconds >= 5 ? 6 : 0) +
        severityBoost;
      const shouldGenerateAi = !coveredByReal && !archiveHeavy && priority >= 16;
      const generationReason = coveredByReal
        ? `Covered by ${coveredByRealAssetIds.length} approved real visual(s).`
        : hintMatch.hint
          ? `Uncovered beat guided by editorial hint "${hintMatch.hint}" for ${visualPurpose.replace(/-/g, " ")} coverage.`
          : `No strong real visual covers this ${visualPurpose.replace(/-/g, " ")} beat cleanly.`;

      return {
        beatId: beat.id,
        beatText: beat.text,
        priority,
        visualPurpose,
        topicKey,
        matchedHint: hintMatch.hint,
        coveredByRealAssetIds,
        coveredByRealAsset: coveredByReal,
        bestRealScore: Number.isFinite(bestRealScore) ? Math.round(bestRealScore) : 0,
        shouldGenerateAi,
        generationReason
      } satisfies CandidateAiImageTarget;
    });

    const selectedTargets: CandidateAiImageTarget[] = [];
    const usedPurposes = new Set<string>();
    const usedTopics = new Set<string>();
    for (const target of [...rawTargets].filter((entry) => entry.shouldGenerateAi).sort((left, right) => right.priority - left.priority)) {
      if (selectedTargets.length >= maxAiImages) {
        break;
      }
      if (usedPurposes.has(target.visualPurpose) || usedTopics.has(target.topicKey)) {
        continue;
      }
      selectedTargets.push(target);
      usedPurposes.add(target.visualPurpose);
      usedTopics.add(target.topicKey);
    }

    const targets = rawTargets
      .map((target) => ({
        ...target,
        shouldGenerateAi: selectedTargets.some((selected) => selected.beatId === target.beatId)
      }))
      .sort((left, right) => (right.shouldGenerateAi ? 1 : 0) - (left.shouldGenerateAi ? 1 : 0) || right.priority - left.priority);

    const realCoveredBeatCount = rawTargets.filter((target) => target.coveredByRealAsset).length;
    const uncoveredBeatCount = rawTargets.filter((target) => !target.coveredByRealAsset).length;
    const selectedHintCount = selectedTargets.filter((target) => Boolean(target.matchedHint)).length;
    const planSummary =
      selectedTargets.length === 0
        ? `Current approved real visuals already cover the key beats well enough, so the planner would generate 0 AI images.`
        : `Planner would generate ${selectedTargets.length} AI image${selectedTargets.length === 1 ? "" : "s"} for ${selectedTargets
            .map((target) => target.visualPurpose.replace(/-/g, " "))
            .join(", ")} while leaving ${realCoveredBeatCount} beat${realCoveredBeatCount === 1 ? "" : "s"} covered by real visuals.`;

    return {
      maxAiImages,
      minimumNeededCount: selectedTargets.length,
      selectedTargetCount: selectedTargets.length,
      realCoveredBeatCount,
      uncoveredBeatCount,
      selectedHintCount,
      planSummary,
      targets
    };
  }

  buildApprovedAiImagePlan(
    story: StoryPacket,
    beatOutline: CandidateBeatPreview[],
    visuals: CandidateVisualOption[],
    hints?: string[],
    maxAiImages = 3
  ): CandidateAiImagePlan {
    const beats = this.buildPreviewBeats(story, beatOutline);
    return this.buildAiPlanFromReviewedVisuals(story, beats, visuals.filter((visual) => visual.enabled !== false), {
      maxAiImages,
      hints
    });
  }

  private shouldGenerateAiForBeat(
    story: StoryPacket,
    beat: VisualBeat,
    bestRealScore: number,
    aiCount: number,
    aiLimit: number,
    runMode: RunMode,
    generationControls?: GenerationControls
  ): boolean {
    if (!this.aiImagesEnabled(runMode, generationControls) || aiCount >= aiLimit) {
      return false;
    }

    const beatText = `${beat.text} ${beat.terms.join(" ")}`.toLowerCase();
    const entityHeavy = entityBeatPattern.test(beatText);
    const literalHeavy = literalVisualTargets(beat.text).length > 0;
    const archiveOnly = archiveBeatPattern.test(beatText) && !entityHeavy;
    const robertPriority =
      story.storyId === "robert-the-doll" &&
      /\bdoll|face|stare|eyes|listening|glass case\b/i.test(beatText) &&
      aiCount < Math.min(aiLimit, 2);
    if (archiveOnly && appConfig.aiImageMode !== "aggressive") {
      return false;
    }

    return (
      robertPriority ||
      (generationControls?.enableAiImages && beat.index === 0 && (entityHeavy || literalHeavy)) ||
      entityHeavy ||
      (literalHeavy && bestRealScore < 10) ||
      bestRealScore < 8 ||
      (appConfig.aiImageMode === "aggressive" && beat.index < 2)
    );
  }

  private buildAiPrompt(story: StoryPacket, beat: VisualBeat, target?: CandidateAiImageTarget): string {
    const place = story.location;
    const era = story.era;
    const visualTerms = beat.terms.slice(0, 5).join(", ");
    const literalTargets = literalVisualTargets(beat.text).join(", ");
    const purpose = target?.visualPurpose?.replace(/-/g, " ");
    const matchedHint = target?.matchedHint?.trim();
    const purposeDirection = purpose ? `Primary visual purpose: ${purpose}.` : "";
    const hintDirection = matchedHint
      ? `Editorial guidance: anchor the image around "${matchedHint}" while still composing a full believable scene, not a flat single-object cutout.`
      : "";
    const robertDirection =
      story.storyId === "robert-the-doll"
        ? "For Robert the Doll beats, favor a realistic antique doll closeup, glass museum case, uneasy facial expression, Key West museum mood, and found-footage documentary texture."
        : "";
    return [
      "Create a realistic eerie vertical documentary-style still for a spooky YouTube Short.",
      `Story location: ${place}. Era or feel: ${era}.`,
      `Narration beat: ${beat.text}`,
      purposeDirection,
      hintDirection,
      `Visual anchors: ${visualTerms || story.visualQueries.slice(0, 4).join(", ")}`,
      `Exact subject to show if possible: ${(literalTargets || visualTerms || story.visualQueries[0]) ?? "the key scary subject in the narration beat"}.`,
      robertDirection,
      "Style: photorealistic, cinematic but believable, dark, eerie, slightly grainy, low-key lighting, found-footage or documentary still, subtle film noise, realistic textures, horror mood, not glossy fantasy art.",
      "Keep the image YouTube-safe and non-graphic.",
      "If there is an entity, show it in a realistic unsettling way that fits the beat.",
      "No text, no watermark, no collage, no border, no extra limbs, no cartoon look, no surreal neon styling."
    ].join(" ");
  }

  private async generateAiAssets(
    projectDir: string,
    story: StoryPacket,
    beats: VisualBeat[],
    candidates: AssetCandidate[],
    runMode: RunMode,
    generationControls?: GenerationControls
  ): Promise<{ assets: AssetRecord[]; generatedCount: number; cacheHitCount: number }> {
    const aiDir = path.join(projectDir, "assets", "generated");
    await ensureDir(aiDir);
    const records: AssetRecord[] = [];
    let generatedCount = 0;
    let cacheHitCount = 0;
    const aiLimit = this.aiImageLimitForMode(runMode, generationControls);

    for (const beat of beats) {
      const bestRealScore = this.bestRealScoreForBeat(story, beat, candidates);
      if (!this.shouldGenerateAiForBeat(story, beat, bestRealScore, records.length, aiLimit, runMode, generationControls)) {
        continue;
      }

      try {
        const fileStem = `ai-${beat.index + 1}-${sanitizeFilename(literalVisualTargets(beat.text)[0] ?? beat.terms[0] ?? story.storyId)}`;
        const absolutePath = path.join(aiDir, `${fileStem}.png`);
        const prompt = this.buildAiPrompt(story, beat);
        const imageResult = await this.openAiImages.generate(prompt, absolutePath, {
          quality: this.aiImageQualityForMode(runMode, generationControls)
        });
        if (!(await this.isReadable(absolutePath))) {
          continue;
        }

        const preparedPath = await this.prepareRenderableImage(projectDir, absolutePath, fileStem);
        if (!preparedPath) {
          continue;
        }

        records.push({
          id: `asset-ai-${records.length + 1}`,
          provider: "openai-image",
          title: `AI scene still: ${beat.text}`,
          localPath: toRepoRelative(absolutePath),
          preparedPath: toRepoRelative(preparedPath),
          remoteUrl: "",
          sourcePageUrl: "",
          license: `Generated with ${appConfig.openAiImageModel}`,
          attribution: imageResult.revisedPrompt ? `Prompt revised by ${appConfig.openAiImageModel}` : undefined,
          query: beat.queries[0] ?? beat.text,
          searchText: prompt,
          usable: true,
          beatIds: [beat.id],
          subjectHints: subjectHintsForBeat(story, beat),
          visualRole: "ai-entity"
        });
        if (imageResult.cacheHit) {
          cacheHitCount += 1;
        } else {
          generatedCount += 1;
        }
      } catch {
        continue;
      }
    }

    return { assets: records, generatedCount, cacheHitCount };
  }

  async prepareEditorialAssets(
    projectDir: string,
    story: StoryPacket,
    script: ScriptArtifact,
    narration: NarrationArtifact,
    visuals: CandidateVisualOption[],
    runMode: RunMode = "cheap",
    generationControls?: GenerationControls,
    editorialAiHints?: string[]
  ): Promise<AssetFetchResult> {
    await ensureDir(path.join(projectDir, "assets"));

    const enabledVisuals = visuals.filter((visual) => visual.enabled !== false);
    const cloned = await this.cloneReviewedVisualsToProject(projectDir, enabledVisuals);
    if (!generationControls?.enableAiImages) {
      return {
        assets: cloned,
        aiImageCount: 0,
        aiImageGeneratedCount: 0,
        aiImageCacheHitCount: 0,
        estimatedAiImageCount: 0
      };
    }

    const beats = buildVisualBeats(story, script, narration);
    const aiPlan = this.buildAiPlanFromReviewedVisuals(story, beats, enabledVisuals, {
      maxAiImages: this.aiImageLimitForMode(runMode, generationControls),
      hints: [
        ...(editorialAiHints ?? []),
        ...enabledVisuals.flatMap((visual) => [visual.matchedHint, visual.placementHint, visual.editorialDescription]).filter(
          (value): value is string => Boolean(value?.trim())
        )
      ]
    });
    const aiDir = path.join(projectDir, "assets", "generated");
    await ensureDir(aiDir);
    const aiAssets: AssetRecord[] = [];
    let aiImageGeneratedCount = 0;
    let aiImageCacheHitCount = 0;
    const beatsById = new Map(beats.map((beat) => [beat.id, beat]));

    for (const target of aiPlan.targets.filter((entry) => entry.shouldGenerateAi)) {
      const beat = beatsById.get(target.beatId);
      if (!beat) {
        continue;
      }

      try {
        const fileStem = `editorial-ai-${beat.index + 1}-${sanitizeFilename(
          target.topicKey || (literalVisualTargets(beat.text)[0] ?? beat.terms[0] ?? story.storyId)
        )}`;
        const absolutePath = path.join(aiDir, `${fileStem}.png`);
        const prompt = this.buildAiPrompt(story, beat, target);
        const imageResult = await this.openAiImages.generate(prompt, absolutePath, {
          quality: this.aiImageQualityForMode(runMode, generationControls)
        });
        if (!(await this.isReadable(absolutePath))) {
          continue;
        }

        const preparedPath = await this.prepareRenderableImage(projectDir, absolutePath, fileStem);
        if (!preparedPath) {
          continue;
        }

        aiAssets.push({
          id: `asset-${cloned.length + aiAssets.length + 1}`,
          provider: "openai-image",
          title: `Editorial AI still: ${target.visualPurpose.replace(/-/g, " ")} / ${beat.text}`,
          localPath: toRepoRelative(absolutePath),
          preparedPath: toRepoRelative(preparedPath),
          remoteUrl: "",
          sourcePageUrl: "",
          license: `Generated with ${appConfig.openAiImageModel}`,
          attribution: imageResult.revisedPrompt ? `Prompt revised by ${appConfig.openAiImageModel}` : undefined,
          query: beat.queries[0] ?? beat.text,
          searchText: prompt,
          usable: true,
          beatIds: [beat.id],
          subjectHints: unique([target.matchedHint, ...subjectHintsForBeat(story, beat)]),
          visualRole: target.visualPurpose === "main-location" || target.visualPurpose === "title-hero" ? "place" : "ai-entity",
          coverageType: "ai",
          visualPurpose: target.visualPurpose,
          topicKey: target.topicKey,
          generationReason: target.generationReason,
          matchedHint: target.matchedHint
        });

        if (imageResult.cacheHit) {
          aiImageCacheHitCount += 1;
        } else {
          aiImageGeneratedCount += 1;
        }
      } catch {
        continue;
      }
    }

    return {
      assets: [...cloned, ...aiAssets],
      aiImageCount: aiAssets.length,
      aiImageGeneratedCount,
      aiImageCacheHitCount,
      estimatedAiImageCount: aiPlan.minimumNeededCount
    };
  }

  async fetch(
    projectDir: string,
    story: StoryPacket,
    script: ScriptArtifact,
    narration: NarrationArtifact,
    referenceManifest?: ReferenceVideoManifest,
    runMode: RunMode = "cheap",
    generationControls?: GenerationControls
  ): Promise<AssetFetchResult> {
    await ensureDir(path.join(projectDir, "assets"));

    const beats = buildVisualBeats(story, script, narration, referenceManifest);
    const records: AssetRecord[] = [];
    const lockedBeatIds = new Set<string>();
    let aiImageGeneratedCount = 0;
    let aiImageCacheHitCount = 0;
    const referenceAiLimit = this.aiImageLimitForMode(runMode, generationControls);
    let referenceAiCount = 0;

    if (referenceManifest) {
      for (const [index, beat] of beats.entries()) {
        const referenceBeat = referenceManifest.beats.find((entry) => entry.id === beat.id) ?? referenceManifest.beats[index];
        if (!referenceBeat) {
          continue;
        }

        try {
          const visualMode = referenceBeat.visualMode ?? "asset-then-ai";
          const tryAssetFirst = visualMode === "asset-only" || visualMode === "asset-then-ai";
          const tryAiFirst = visualMode === "ai-only" || visualMode === "ai-then-asset";
          const allowAi = referenceAiCount < referenceAiLimit;

          if (tryAiFirst && allowAi) {
            const aiResult = await this.generateReferenceAiAsset(projectDir, story, beat, referenceBeat, index, runMode);
            if (aiResult.asset) {
              records.push(aiResult.asset);
              lockedBeatIds.add(beat.id);
              referenceAiCount += 1;
              if (aiResult.cacheHit) {
                aiImageCacheHitCount += 1;
              } else {
                aiImageGeneratedCount += 1;
              }
              continue;
            }
          }

          if (tryAssetFirst || visualMode === "ai-then-asset") {
            const exactAsset = await this.resolveReferenceAssetOverride(projectDir, story, beat, referenceBeat, index);
            if (exactAsset) {
              records.push(exactAsset);
              lockedBeatIds.add(beat.id);
              continue;
            }
          }

          if (!tryAiFirst && visualMode !== "asset-only" && allowAi) {
            const aiResult = await this.generateReferenceAiAsset(projectDir, story, beat, referenceBeat, index, runMode);
            if (aiResult.asset) {
              records.push(aiResult.asset);
              lockedBeatIds.add(beat.id);
              referenceAiCount += 1;
              if (aiResult.cacheHit) {
                aiImageCacheHitCount += 1;
              } else {
                aiImageGeneratedCount += 1;
              }
            }
          }
        } catch {
          continue;
        }
      }
    }

    const eventPhrases = storyEventIdentityPhrases(story);
    const candidateQueries = Array.from(
      new Set([
        story.location,
        story.title,
        ...eventPhrases.slice(0, 8),
        ...eventPhrases.slice(0, 5).map((phrase) => `${phrase} ${story.location}`),
        ...story.visualQueries.map((query) => `${story.location} ${query}`),
        ...beats.flatMap((beat) => beat.queries.slice(0, 8)),
        ...beats.flatMap((beat) => beat.terms.slice(0, 4).map((term) => `${story.location} ${term}`)),
        ...beats.flatMap((beat) => literalVisualTargets(beat.text).flatMap((term) => [`${story.location} ${term}`, `${story.title} ${term}`, `${term} eerie documentary photo`])),
        ...(referenceManifest?.beats.flatMap((beat) => [beat.visualQuery, beat.assetOverride?.query].filter(Boolean)) ?? [])
      ])
    );

    const candidates = await this.collectCandidates(story, candidateQueries);
    const chosenCandidates = this.chooseCandidates(story, beats, candidates);

    for (const [index, selectedCandidate] of chosenCandidates.entries()) {
      try {
        const candidate = selectedCandidate.candidate;
        const fileStem = `${sanitizeFilename(candidate.query)}-${records.length + index + 1}`;
        const record = await this.candidateToRecord(projectDir, candidate, fileStem, {
          beatIds: selectedCandidate.beatIds,
          subjectHints: selectedCandidate.subjectHints
        });
        if (!record) {
          continue;
        }
        record.id = `asset-${records.length + 1}`;
        records.push(record);

        if (candidate.provider === "wikimedia-commons") {
          await sleep(650);
        }
      } catch {
        continue;
      }
    }

    if (!referenceManifest) {
      const aiAssets = await this.generateAiAssets(
        projectDir,
        story,
        beats,
        chosenCandidates.map((entry) => entry.candidate),
        runMode,
        generationControls
      );
      records.push(...aiAssets.assets.map((asset, index) => ({ ...asset, id: `asset-${records.length + index + 1}` })));
      aiImageGeneratedCount += aiAssets.generatedCount;
      aiImageCacheHitCount += aiAssets.cacheHitCount;
    } else {
      const uncoveredBeatIds = beats.filter((beat) => !lockedBeatIds.has(beat.id)).map((beat) => beat.id);
      records.forEach((asset) => {
        if (asset.beatIds?.some((beatId) => uncoveredBeatIds.includes(beatId))) {
          asset.subjectHints = unique([...(asset.subjectHints ?? []), "reference-assisted"]);
        }
      });
    }

    if (records.length === 0) {
      const fallbackPath = await this.createFallbackStill(projectDir, story);
      records.push({
        id: "asset-fallback",
        provider: "generated",
        title: `${story.location} fallback still`,
        localPath: toRepoRelative(fallbackPath),
        preparedPath: toRepoRelative(fallbackPath),
        remoteUrl: "",
        sourcePageUrl: "",
        license: "Generated fallback still",
        query: "fallback",
        searchText: "validated fallback visual",
        usable: true
      });
    }

    return {
      assets: records,
      aiImageCount: records.filter((asset) => asset.provider === "openai-image").length,
      aiImageGeneratedCount,
      aiImageCacheHitCount,
      estimatedAiImageCount:
        referenceManifest
          ? Math.min(
              this.aiImageLimitForMode(runMode, generationControls),
              referenceManifest.beats.filter(
                (beat) =>
                  Boolean(beat.aiImagePrompt) &&
                  beat.visualMode !== "asset-only"
              ).length
            )
          : Math.min(
              this.aiImageLimitForMode(runMode, generationControls),
              beats.filter((beat) =>
                this.shouldGenerateAiForBeat(
                  story,
                  beat,
                  this.bestRealScoreForBeat(story, beat, chosenCandidates.map((entry) => entry.candidate)),
                  0,
                  this.aiImageLimitForMode(runMode, generationControls),
                  runMode,
                  generationControls
                )
              ).length
            )
    };
  }
}
