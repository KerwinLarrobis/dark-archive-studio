import { randomUUID } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CandidatePrepStatus, CandidateState, MediaKind, ProjectRecord, StoryCandidate, StoryLaneId, StoryLeadRecord, StorySeed, StoryPacket } from "@dark-archive/shared";
import { CandidateRepository, type CandidateQueueMeta } from "./candidate-repository.js";
import { CandidatePrepService, CANDIDATE_PREP_VERSION } from "./candidate-prep-service.js";
import { ProjectRepository } from "./project-repository.js";
import { appConfig } from "../config.js";
import { StorySelector } from "../pipeline/story-selector.js";
import { deriveStoryProfile } from "../pipeline/story-profile.js";
import { ensureDir, toRepoRelative } from "../utils/fs-utils.js";
import { sanitizeFilename } from "../utils/text-utils.js";

const prepTargetCount = 40;
const activeReviewStates = new Set<CandidateState>(["ungenerated"]);
const activeQueueStates = new Set<CandidateState>(["ungenerated", "approved", "generating"]);
const spookyKeywords = [
  "haunted",
  "ghost",
  "witch",
  "devil",
  "demon",
  "monster",
  "creature",
  "cryptid",
  "entity",
  "figure",
  "shadow",
  "apparition",
  "watcher",
  "photograph",
  "photo",
  "curse",
  "cursed",
  "doll",
  "box",
  "abandoned",
  "whisper",
  "watched",
  "scream",
  "ritual",
  "occult",
  "graveyard",
  "church",
  "bridge",
  "road",
  "hotel",
  "hospital",
  "sanatorium",
  "asylum",
  "fort",
  "barracks",
  "military",
  "bunker",
  "house",
  "forest",
  "woods",
  "panic",
  "legend",
  "watching",
  "listening",
  "apology",
  "sentry",
  "ward",
  "corridor",
  "ritual",
  "archive",
  "clipping",
  "case",
  "incident",
  "report",
  "witness",
  "witnesses",
  "deputy",
  "sheriff",
  "investigator",
  "inquest",
  "deposition",
  "affidavit",
  "evidence",
  "coroner",
  "exhumed",
  "autopsy",
  "unidentified",
  "body on the beach",
  "dying statement",
  "broken neck",
  "body",
  "scene",
  "unsolved",
  "unexplained",
  "file"
];
const entityKeywords = [
  "devil",
  "demon",
  "witch",
  "creature",
  "monster",
  "beast",
  "ghost",
  "lady",
  "figure",
  "sentry",
  "shadow",
  "soldier",
  "doll",
  "box",
  "watcher",
  "chair",
  "photograph",
  "photo",
  "bridge",
  "hospital",
  "sanatorium",
  "fort",
  "barracks"
];
const imageryKeywords = [
  "woods",
  "forest",
  "graveyard",
  "church",
  "bell",
  "corridor",
  "hallway",
  "road",
  "bridge",
  "fort",
  "barracks",
  "military",
  "photograph",
  "photo",
  "archive",
  "engraving",
  "illustration",
  "mask",
  "ritual",
  "ruins",
  "hospital",
  "asylum",
  "sanatorium",
  "archive",
  "clipping",
  "report",
  "case file",
  "evidence",
  "witness",
  "coroner",
  "statement",
  "clerk"
];
const revealKeywords = ["answered", "returned", "followed", "watched", "screamed", "stood", "appeared", "vanished", "noticed", "wrong", "human"];
const intensityKeywords = [
  "eyes",
  "horn",
  "claws",
  "stairs",
  "shadow",
  "corridor",
  "sentry",
  "photo",
  "photograph",
  "bell",
  "bridge",
  "ward",
  "figure",
  "ritual",
  "woods",
  "doll",
  "box",
  "smoke",
  "horn",
  "wings",
  "report",
  "witness",
  "incident",
  "file",
  "evidence",
  "coroner",
  "statement"
];
const flatPenaltyPattern = /\b(interesting|famous|well known|popular|history|reputation)\b/i;
const toneFlatPattern = /\b(works best|appeal comes from|charm comes from|staying power|tied to a real place|documentary enough)\b/i;
const riskPattern = /\b(graphic gore|active missing|missing child|active investigation|school shooting|terror(?:ist|ism| attack)?|current tragedy)\b/i;
const caseDrivenKeywords = [
  "case",
  "file",
  "archive",
  "evidence",
  "witness",
  "coroner",
  "inquest",
  "jury",
  "trial",
  "autopsy",
  "exhumed",
  "body",
  "skull",
  "photograph",
  "note",
  "letters",
  "statement",
  "report",
  "investigator"
];

const clamp = (value: number, min = 0, max = 100): number => Math.max(min, Math.min(max, value));

const wordCount = (value: string): number => value.trim().split(/\s+/).filter(Boolean).length;

const countMatches = (value: string, needles: string[]): number => {
  const lowered = value.toLowerCase();
  return needles.reduce((count, needle) => count + (lowered.includes(needle) ? 1 : 0), 0);
};

const allowedImageUploadExtensions = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const allowedVideoUploadExtensions = new Set([".mp4", ".mov", ".webm", ".m4v"]);
const allowedUploadExtensions = new Set([...allowedImageUploadExtensions, ...allowedVideoUploadExtensions]);
const remoteImageUrlPattern = /\.(?:png|jpe?g|webp|gif|bmp|avif)(?:[?#].*)?$/i;

const normalizeUploadField = (value?: string): string | undefined => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
};

const uniqueTrimmedStrings = (values: Array<string | undefined>): string[] =>
  Array.from(
    new Set(
      values
        .map((value) => normalizeUploadField(value))
        .filter((value): value is string => Boolean(value))
    )
  );

const splitMetadataHints = (value?: string): string[] =>
  value
    ?.split("|")
    .map((entry) => normalizeUploadField(entry))
    .filter((entry): entry is string => Boolean(entry)) ?? [];

const safeUrl = (value?: string): string | undefined => {
  const trimmed = value?.trim();
  if (!trimmed) {
    return undefined;
  }

  try {
    const parsed = new URL(trimmed);
    if (!["http:", "https:"].includes(parsed.protocol)) {
      return undefined;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
};

const decodeHtmlEntities = (value: string): string =>
  value
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");

const extractRemotePreviewUrl = (sourcePageUrl: string, html: string): string | undefined => {
  const patterns = [
    /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i,
    /<link[^>]+rel=["']image_src["'][^>]+href=["']([^"']+)["']/i,
    /<img[^>]+src=["']([^"']+\.(?:png|jpe?g|webp|gif|bmp|avif)(?:\?[^"']*)?)["']/i
  ];

  for (const pattern of patterns) {
    const match = html.match(pattern);
    const raw = match?.[1];
    if (!raw) {
      continue;
    }

    try {
      return new URL(decodeHtmlEntities(raw), sourcePageUrl).toString();
    } catch {
      continue;
    }
  }

  return undefined;
};

const uploadMediaKind = (fileName: string, mimeType?: string): MediaKind => {
  const extension = path.extname(fileName || "").toLowerCase();
  if (allowedVideoUploadExtensions.has(extension) || mimeType?.toLowerCase().startsWith("video/")) {
    return "video";
  }

  return "image";
};

const sortVisualsForEditorial = (visuals: NonNullable<StoryCandidate["visualOptions"]>): NonNullable<StoryCandidate["visualOptions"]> =>
  visuals
    .map((visual, index) => ({ visual, originalIndex: index }))
    .sort((left, right) => {
      const leftOrder = left.visual.sortOrder ?? left.originalIndex;
      const rightOrder = right.visual.sortOrder ?? right.originalIndex;
      if (leftOrder !== rightOrder) {
        return leftOrder - rightOrder;
      }

      return left.originalIndex - right.originalIndex;
    })
    .map(({ visual }, index) => ({
      ...visual,
      sortOrder: index,
      allowRepeat: visual.allowRepeat ?? false,
      requiredUse: visual.requiredUse ?? visual.enabled,
      selectedByEditor: visual.selectedByEditor ?? visual.enabled,
      confirmedRelevant: visual.confirmedRelevant ?? visual.enabled,
      mediaKind: visual.mediaKind ?? "image"
    }));

const withManualGenerationReadiness = (candidate: StoryCandidate): StoryCandidate => {
  if (!candidate.manualProject) {
    return candidate;
  }

  const hasScript = Boolean(candidate.editorialScriptText?.trim() || candidate.scriptPreview?.text?.trim());
  const hasEnabledVisual = (candidate.visualOptions ?? []).some((visual) => visual.enabled !== false);
  const readyForGeneration = hasScript && hasEnabledVisual;

  return {
    ...candidate,
    readyForGeneration,
    prepStatus: readyForGeneration ? "ready" : "needs-review",
    prepNotes: readyForGeneration
      ? ["Manual project has a script and at least one enabled visual."]
      : ["Manual project needs a script and at least one enabled visual before generation."]
  };
};

const visualRoleForUpload = (
  text: string
): "entity" | "place" | "object" | "archive" | "interior" | "military" => {
  const lowered = text.toLowerCase();
  if (/\b(doll|object|chair|mask|box|letter|photo|photograph|camera)\b/.test(lowered)) {
    return "object";
  }
  if (/\b(figure|ghost|shadow|monster|creature|demon|witch|nun|monk|priest|watcher)\b/.test(lowered)) {
    return "entity";
  }
  if (/\b(room|hallway|corridor|ward|interior|basement|bedroom|church interior|museum case)\b/.test(lowered)) {
    return "interior";
  }
  if (/\b(archive|newspaper|report|letter|document|clipping)\b/.test(lowered)) {
    return "archive";
  }
  if (/\b(fort|barracks|bunker|military)\b/.test(lowered)) {
    return "military";
  }
  return "place";
};

const storyTypeFromTags = (tags: string[]): string => {
  if (tags.includes("case") || tags.includes("witness")) {
    return "archive case or witness file";
  }
  if (tags.includes("cursed-object")) {
    return "cursed object";
  }
  if (tags.includes("creature")) {
    return "cryptid or monster";
  }
  if (tags.includes("demon")) {
    return "demon or devil folklore";
  }
  if (tags.includes("witch")) {
    return "witch legend";
  }
  if (tags.includes("photo")) {
    return "weird photograph or archive story";
  }
  if (tags.includes("military")) {
    return "military rumor or archive anomaly";
  }
  if (tags.includes("hospital")) {
    return "eerie institution";
  }
  if (tags.includes("road")) {
    return "roadside legend";
  }
  return "haunted place or dark archive story";
};

const identityStopWords = new Set([
  "a",
  "an",
  "and",
  "case",
  "disturbing",
  "file",
  "files",
  "ghost",
  "haunting",
  "incident",
  "legend",
  "message",
  "of",
  "story",
  "testimony",
  "the"
]);

const normalizeIdentityText = (value: string): string =>
  value
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const titleTokens = (value: string): string[] =>
  normalizeIdentityText(value)
    .split(/\s+/)
    .filter((token) => token.length > 2 && !identityStopWords.has(token));

const titleFingerprint = (value: string): string => titleTokens(value).join("-");
const locationFingerprint = (value: string): string => normalizeIdentityText(value.split(",")[0] ?? value).replace(/\s+/g, "-");

const sourceReferenceFingerprint = (story: StorySeed | StoryPacket): string =>
  story.sourceList
    .map((source) => {
      const normalizedUrl = source.url
        .toLowerCase()
        .replace(/^https?:\/\//, "")
        .replace(/^www\./, "")
        .replace(/[?#].*$/, "");
      return normalizedUrl || `${normalizeIdentityText(source.publisher)}:${normalizeIdentityText(source.title)}`;
    })
    .sort()
    .join("|");

const canonicalStoryKey = (story: StorySeed | StoryPacket): string =>
  `${titleFingerprint(story.title)}|${locationFingerprint(story.location)}`;

const titleTokenOverlap = (left: string, right: string): number => {
  const leftTokens = new Set(titleTokens(left));
  const rightTokens = new Set(titleTokens(right));
  if (leftTokens.size === 0 || rightTokens.size === 0) {
    return 0;
  }

  let overlap = 0;
  for (const token of leftTokens) {
    if (rightTokens.has(token)) {
      overlap += 1;
    }
  }

  return overlap / Math.max(1, Math.min(leftTokens.size, rightTokens.size));
};

const sameStoryFingerprint = (story: StorySeed, candidate: StoryCandidate): boolean =>
  Boolean(candidate.canonicalStoryKey && candidate.canonicalStoryKey === canonicalStoryKey(story)) ||
  Boolean(candidate.sourceFingerprint && candidate.sourceFingerprint === sourceReferenceFingerprint(story)) ||
  (locationFingerprint(story.location) === locationFingerprint(candidate.location) && titleTokenOverlap(story.title, candidate.title) >= 0.84);

const sameProjectFingerprint = (story: StorySeed, project: ProjectRecord): boolean =>
  project.seedId === story.id ||
  (project.storyPacket
    ? canonicalStoryKey(project.storyPacket) === canonicalStoryKey(story) ||
      sourceReferenceFingerprint(project.storyPacket) === sourceReferenceFingerprint(story) ||
      (locationFingerprint(project.storyPacket.location) === locationFingerprint(story.location) &&
        titleTokenOverlap(project.storyPacket.title, story.title) >= 0.84)
    : false);

const dedupeStoryPool = (stories: StorySeed[]): StorySeed[] => {
  const seenIds = new Set<string>();
  const seenCanonicalKeys = new Set<string>();
  const seenSourceFingerprints = new Set<string>();
  const uniqueStories: StorySeed[] = [];

  for (const story of stories) {
    const canonicalKey = canonicalStoryKey(story);
    const sourceKey = sourceReferenceFingerprint(story);
    if (seenIds.has(story.id) || seenCanonicalKeys.has(canonicalKey) || seenSourceFingerprints.has(sourceKey)) {
      continue;
    }

    seenIds.add(story.id);
    seenCanonicalKeys.add(canonicalKey);
    seenSourceFingerprints.add(sourceKey);
    uniqueStories.push(story);
  }

  return uniqueStories;
};

export class CandidateService {
  private readonly selector = new StorySelector();
  private readonly prepService = new CandidatePrepService();

  constructor(
    private readonly candidateRepository: CandidateRepository,
    private readonly projectRepository: ProjectRepository
  ) {}

  async listCandidates(): Promise<StoryCandidate[]> {
    const candidates = await this.syncCandidateStates();
    return candidates.filter((candidate) => candidate.state !== "ungenerated");
  }

  async readCandidate(candidateId: string): Promise<StoryCandidate> {
    return await this.candidateRepository.readCandidate(candidateId);
  }

  async approveStoryLead(lead: StoryLeadRecord): Promise<StoryCandidate> {
    const story = lead.storySeed;
    const preparedAt = new Date().toISOString();
    const prepBatchId = `approved-${preparedAt.replace(/[:.]/g, "-")}`;
    const currentCandidates = await this.candidateRepository.listCandidates();
    const projects = await this.projectRepository.listProjects();
    const existingCandidate = lead.approvedCandidateId
      ? currentCandidates.find((candidate) => candidate.id === lead.approvedCandidateId)
      : currentCandidates.find((candidate) => candidate.storyLeadId === lead.id);

    const baseCandidate = existingCandidate ?? this.buildCandidate(story, "approved", projects, currentCandidates);
    const candidateDraft: StoryCandidate = {
      ...baseCandidate,
      storyLeadId: lead.id,
      storySeed: story,
      state: "approved",
      discoveredAt: lead.discoveredAt,
      updatedAt: preparedAt,
      approvedAt: existingCandidate?.approvedAt ?? preparedAt,
      title: existingCandidate?.title ?? lead.title,
      titleCardSubtitle: existingCandidate?.titleCardSubtitle,
      hook: existingCandidate?.hook ?? lead.whyDisturbing,
      summary: existingCandidate?.summary ?? lead.summary,
      whySelected: existingCandidate?.whySelected?.length ? existingCandidate.whySelected : lead.whySelected,
      sourceOrigin: lead.discoveryOrigin === "provider-native" ? "Provider discovery" : lead.discoveryOrigin === "local-pack-fallback" ? "Local fallback reserve" : "Migrated candidate",
      sourceFamily: lead.providerIds.join(", ") || existingCandidate?.sourceFamily || "provider-led",
      storyType: lead.category,
      providerMatchCount: lead.providerMatchCount,
      actualCaseImageCount: lead.actualCaseImageCount,
      documentAssetCount: lead.documentAssetCount,
      newspaperAssetCount: lead.newspaperAssetCount,
      officialReportCount: lead.officialReportCount,
      sourceDiversityCount: lead.sourceDiversityCount,
      rightsClearedAssetCount: lead.rightsClearedAssetCount,
      evidenceBundleStrength: lead.evidenceBundleStrength,
      actualCaseCoverageRatio: lead.actualCaseCoverageRatio,
      documentationStrengthScore: lead.documentationStrengthScore,
      realVisualAvailabilityScore: lead.realVisualAvailabilityScore,
      sourceRichnessScore: lead.sourceRichnessScore,
      caseSpecificityScore: lead.caseSpecificityScore,
      editorialScriptText: existingCandidate?.editorialScriptText,
      editorialScriptManual: existingCandidate?.editorialScriptManual,
      editorialTitleManual: existingCandidate?.editorialTitleManual,
      editorialAiHints: existingCandidate?.editorialAiHints,
      editorialAiImageCount: existingCandidate?.editorialAiImageCount,
      includeSubscribeOverlay: existingCandidate?.includeSubscribeOverlay ?? true,
      visualOptions: existingCandidate?.visualOptions,
      editorialAudioPlan: existingCandidate?.editorialAudioPlan
    };

    const prepared = await this.prepService.prepare(candidateDraft, story, {
      preparedAt,
      prepBatchId,
      forceEvidenceRefresh: true
    });
    const approved = await this.prepService.prepareApprovedCandidate(
      {
        ...prepared,
        storyLeadId: lead.id,
        storySeed: story,
        state: "approved"
      },
      story
    );

    return await this.candidateRepository.upsertCandidate({
      ...approved,
      storyLeadId: lead.id,
      storySeed: story,
      state: "approved",
      approvedAt: existingCandidate?.approvedAt ?? preparedAt,
      updatedAt: new Date().toISOString()
    });
  }

  async createManualCandidate(input: { title?: string; scriptText?: string } = {}): Promise<StoryCandidate> {
    const now = new Date().toISOString();
    const manualId = `manual-${randomUUID()}`;
    const title = input.title?.trim() || "Untitled Manual Project";
    const scriptText = input.scriptText?.trim() ?? "";
    const storySeed: StorySeed = {
      id: manualId,
      lane: "dark-archive",
      packId: "manual",
      title,
      hook: scriptText || "Manual project built from user-provided script and visuals.",
      location: "Manual project",
      era: "User supplied",
      tone: ["manual", "documentary", "archive", "eerie"],
      overview: scriptText || "Manual project built from user-provided script and visuals.",
      keyFacts: scriptText ? [scriptText] : [],
      notableMoments: [],
      visualQueries: [title],
      sourceHints: [title],
      sfxHints: [],
      disallowedTopics: [],
      tags: ["manual", "archive"],
      musicMood: "mystery-investigation",
      visualStyle: "manual editorial visuals",
      sourceList: [
        {
          id: `${manualId}-source`,
          type: "local",
          title: "Manual editorial input",
          url: `local://manual-project/${manualId}`,
          publisher: "Dark Archive Automator",
          notes: "User-created blank project; no discovery or research was run at creation time."
        }
      ]
    };
    const editorialAudioPlan = await this.prepService.buildManualAudioPlan(storySeed, title);
    const candidate: StoryCandidate = {
      id: manualId,
      storyId: storySeed.id,
      storySeed,
      manualProject: true,
      canonicalStoryKey: `manual|${manualId}`,
      sourceFingerprint: `manual|${manualId}`,
      discoveredAt: now,
      updatedAt: now,
      preparedAt: now,
      state: "approved",
      lane: storySeed.lane,
      packId: storySeed.packId,
      title,
      titleCardSubtitle: undefined,
      hook: storySeed.hook,
      location: storySeed.location,
      era: storySeed.era,
      summary: "Manual project. Add your title, script, visuals, music, and generation settings here.",
      tags: ["manual", "archive"],
      spookyScore: 60,
      hookScore: 50,
      sourceConfidenceScore: 100,
      visualCoverageScore: 0,
      diversityScore: 100,
      documentationStrengthScore: 0,
      realVisualAvailabilityScore: 0,
      sourceRichnessScore: 0,
      caseSpecificityScore: 0,
      providerMatchCount: 0,
      actualCaseImageCount: 0,
      documentAssetCount: 0,
      newspaperAssetCount: 0,
      officialReportCount: 0,
      sourceDiversityCount: 0,
      rightsClearedAssetCount: 0,
      evidenceBundleStrength: 0,
      actualCaseCoverageRatio: 0,
      totalScore: 75,
      sourceCount: 1,
      sensitivityFlags: [],
      estimatedVisualStyle: storySeed.visualStyle ?? "manual editorial visuals",
      estimatedMoodMusicType: storySeed.musicMood ?? "mystery-investigation",
      whySelected: ["Manual project created directly in Editor Stage."],
      sourceOrigin: "Manual project",
      sourceFamily: "manual",
      storyType: "manual editorial project",
      prepMode: "prep",
      prepStatus: "needs-review",
      prepVersion: CANDIDATE_PREP_VERSION,
      readyForGeneration: false,
      editorialScriptText: scriptText,
      editorialScriptManual: true,
      editorialTitleManual: true,
      editorialAiHints: [],
      editorialAiImageCount: 0,
      includeSubscribeOverlay: true,
      approvedAt: now,
      visualOptions: [],
      editorialAudioPlan,
      prepNotes: ["Blank manual project created. Add a script and imported visuals before generating."]
    };

    return await this.candidateRepository.upsertCandidate(candidate);
  }

  async discoverCandidates(request: { lane?: StoryLaneId; count?: number; forceReprepare?: boolean } = {}): Promise<CandidatePrepStatus> {
    const count = Math.max(1, Math.min(request.count ?? prepTargetCount, 40));
    await this.topUpCandidatePool(count, request.lane);
    return await this.getPrepStatus();
  }

  async reprepareCandidates(request: { lane?: StoryLaneId; count?: number } = {}): Promise<CandidatePrepStatus> {
    const count = Math.max(1, Math.min(request.count ?? prepTargetCount, 40));
    await this.reprepareCurrentPool(count, request.lane);
    return await this.getPrepStatus();
  }

  async getPrepStatus(): Promise<CandidatePrepStatus> {
    const candidates = await this.candidateRepository.listCandidates();
    const projects = await this.projectRepository.listProjects();
    const queueMeta = await this.candidateRepository.getQueueMeta();
    const activeUnapproved = candidates.filter((candidate) => candidate.state === "ungenerated" && candidate.prepBatchId);
    const batchSummaries = activeUnapproved.reduce(
      (map, candidate) => {
        if (!candidate.prepBatchId) {
          return map;
        }

        const current = map.get(candidate.prepBatchId) ?? {
          count: 0,
          latestPreparedAt: candidate.preparedAt
        };
        current.count += 1;
        if ((candidate.preparedAt ?? "") > (current.latestPreparedAt ?? "")) {
          current.latestPreparedAt = candidate.preparedAt;
        }
        map.set(candidate.prepBatchId, current);
        return map;
      },
      new Map<string, { count: number; latestPreparedAt?: string }>()
    );
    const [latestPrepBatchId, latestBatchSummary] =
      [...batchSummaries.entries()].sort((left, right) => {
        if (right[1].count !== left[1].count) {
          return right[1].count - left[1].count;
        }
        return (right[1].latestPreparedAt ?? "").localeCompare(left[1].latestPreparedAt ?? "");
      })[0] ?? [];
    const allStories = this.selector.listStories();
    const unseenStoryCount = allStories.filter(
      (story) =>
        !candidates.some((candidate) => sameStoryFingerprint(story, candidate)) &&
        !candidates.some((candidate) => candidate.storyId === story.id) &&
        !projects.some((project) => sameProjectFingerprint(story, project))
    ).length;

    return {
      prepVersion: CANDIDATE_PREP_VERSION,
      latestPreparedAt: latestBatchSummary?.latestPreparedAt,
      latestPrepBatchId,
      currentPassCount: latestBatchSummary?.count ?? 0,
      unapprovedCount: candidates.filter((candidate) => candidate.state === "ungenerated").length,
      approvedCount: candidates.filter((candidate) => candidate.state === "approved").length,
      generatedCount: candidates.filter((candidate) => candidate.state === "generated").length,
      rejectedCount: candidates.filter((candidate) => candidate.state === "rejected").length,
      archivedCount: candidates.filter((candidate) => candidate.state === "archived").length,
      totalCount: candidates.length,
      unseenStoryCount,
      availableTargetCount: prepTargetCount,
      lastAction: queueMeta.lastAction,
      lastActionAt: queueMeta.lastActionAt,
      lastActionSummary: queueMeta.lastActionSummary,
      lastTopUpAt: queueMeta.lastTopUpAt,
      lastTopUpAddedCount: queueMeta.lastTopUpAddedCount,
      lastTopUpSkippedReason: queueMeta.lastTopUpSkippedReason,
      lastReprepareAt: queueMeta.lastReprepareAt
    };
  }

  async updateCandidateState(candidateId: string, state: CandidateState): Promise<StoryCandidate> {
    return await this.candidateRepository.setCandidateState(candidateId, state);
  }

  async approveCandidate(candidateId: string): Promise<StoryCandidate> {
    const candidate = await this.candidateRepository.readCandidate(candidateId);
    const story = this.resolveStorySeed(candidate);
    const basePrepared =
      candidate.state === "approved" && candidate.visualOptions?.length && !this.candidateNeedsPreparation(candidate)
        ? candidate
        : await this.prepService.prepare(candidate, story, {
            preparedAt: candidate.preparedAt ?? new Date().toISOString(),
            prepBatchId: candidate.prepBatchId,
            forceEvidenceRefresh: !candidate.evidenceBundle
          });
    const prepared = await this.prepService.prepareApprovedCandidate(
      {
        ...basePrepared,
        state: "approved"
      },
      story
    );

    return await this.candidateRepository.upsertCandidate({
      ...prepared,
      state: "approved",
      approvedAt: candidate.approvedAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });
  }

  async deleteCandidate(candidateId: string): Promise<{ deletedCandidateId: string }> {
    const candidate = await this.candidateRepository.readCandidate(candidateId);
    if (candidate.state === "generating" || candidate.state === "generated") {
      throw new Error("Only ungenerated or approved editorial-stage candidates can be deleted here.");
    }

    const previewDir = path.join(appConfig.candidatePreviewsDir, candidate.id);
    const sanitizedPreviewDir = path.join(appConfig.candidatePreviewsDir, sanitizeFilename(candidate.id));
    const uploadedImagesDir = path.join(appConfig.uploadedImagesDir, sanitizeFilename(candidate.id));
    const uploadedVideosDir = path.join(appConfig.uploadedVideosDir, sanitizeFilename(candidate.id));
    await Promise.all([
      rm(previewDir, { recursive: true, force: true }),
      rm(sanitizedPreviewDir, { recursive: true, force: true }),
      rm(uploadedImagesDir, { recursive: true, force: true }),
      rm(uploadedVideosDir, { recursive: true, force: true })
    ]);

    await this.candidateRepository.deleteCandidate(candidateId);
    return { deletedCandidateId: candidateId };
  }

  async updateCandidateEditorial(
    candidateId: string,
    updates: {
      title?: string;
      titleCardSubtitle?: string;
      scriptText?: string;
      selectedMusicLabel?: string;
      selectedMusicKey?: string;
      selectedCueLabels?: string[];
      editorialAiHints?: string[];
      editorialAiImageCount?: number;
      includeSubscribeOverlay?: boolean;
    }
  ): Promise<StoryCandidate> {
    const candidate = await this.candidateRepository.readCandidate(candidateId);
    const story = this.resolveStorySeed(candidate);
    const updated = candidate.manualProject
      ? await this.prepService.applyManualEditorialChanges(candidate, story, updates)
      : await this.prepService.applyEditorialChanges(candidate, story, updates);
    return await this.candidateRepository.upsertCandidate(updated);
  }

  async improveCandidateScript(
    candidateId: string,
    updates?: {
      title?: string;
      scriptText?: string;
    }
  ): Promise<{
    title: string;
    scriptText: string;
    scriptPreview: StoryCandidate["scriptPreview"];
    beatOutline: StoryCandidate["beatOutline"];
  }> {
    const candidate = await this.candidateRepository.readCandidate(candidateId);
    const story = this.resolveStorySeed(candidate);
    const improved = await this.prepService.improveEditorialScript(candidate, story, updates);
    return {
      title: improved.title,
      scriptText: improved.scriptPreview.text,
      scriptPreview: improved.scriptPreview,
      beatOutline: improved.beatOutline
    };
  }

  private async fetchWithTimeout(input: string): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), appConfig.webImportFetchTimeoutMs);
    try {
      return await fetch(input, {
        signal: controller.signal,
        headers: {
          "User-Agent": "DarkArchiveAutomator/0.1",
          Accept: "text/html,application/xhtml+xml,image/*,*/*;q=0.8"
        }
      });
    } finally {
      clearTimeout(timer);
    }
  }

  private async resolveRemoteImport(input: {
    imageUrl?: string;
    sourcePageUrl?: string;
    fileName?: string;
    title?: string;
  }): Promise<{
    fileName: string;
    mimeType?: string;
    content: Buffer;
    imageUrl: string;
    sourcePageUrl: string;
    title?: string;
  }> {
    const sourcePageUrl = safeUrl(input.sourcePageUrl);
    let imageUrl = safeUrl(input.imageUrl);

    if (!imageUrl && sourcePageUrl) {
      const pageResponse = await this.fetchWithTimeout(sourcePageUrl);
      if (!pageResponse.ok) {
        throw new Error(`Unable to open source page ${sourcePageUrl}.`);
      }
      const html = await pageResponse.text();
      imageUrl = extractRemotePreviewUrl(sourcePageUrl, html);
    }

    if (!imageUrl) {
      throw new Error("A direct image URL or a source page with a discoverable preview image is required.");
    }

    const imageResponse = await this.fetchWithTimeout(imageUrl);
    if (!imageResponse.ok) {
      throw new Error(`Unable to download ${imageUrl}.`);
    }

    const contentType = imageResponse.headers.get("content-type") ?? undefined;
    const content = Buffer.from(await imageResponse.arrayBuffer());
    const urlPath = (() => {
      try {
        return new URL(imageUrl).pathname;
      } catch {
        return "";
      }
    })();
    const inferredName = path.basename(urlPath || input.fileName || "web-import.jpg") || "web-import.jpg";

    return {
      fileName: input.fileName?.trim() || inferredName,
      mimeType: contentType,
      content,
      imageUrl,
      sourcePageUrl: sourcePageUrl ?? imageUrl,
      title: normalizeUploadField(input.title)
    };
  }

  async addCandidateUploadedVisual(
    candidateId: string,
    input: {
      files: Array<{
        fileName: string;
        mimeType?: string;
        contentBase64: string;
      }>;
      remoteImports?: Array<{
        imageUrl?: string;
        sourcePageUrl?: string;
        fileName?: string;
        title?: string;
      }>;
      title?: string;
      description?: string;
      beatId?: string;
      placementHint?: string;
      creditLicenseNote?: string;
      searchContext?: string;
    }
  ): Promise<StoryCandidate> {
    const candidate = await this.candidateRepository.readCandidate(candidateId);
    const beat = candidate.beatOutline?.find((entry) => entry.id === input.beatId);
    const imageUploadsDir = path.join(appConfig.uploadedImagesDir, sanitizeFilename(candidateId));
    const videoUploadsDir = path.join(appConfig.uploadedVideosDir, sanitizeFilename(candidateId));
    await Promise.all([ensureDir(imageUploadsDir), ensureDir(videoUploadsDir)]);
    const existingVisuals = sortVisualsForEditorial(candidate.visualOptions ?? []);
    const nextSortOrder = existingVisuals.length;
    const remoteImports = await Promise.all((input.remoteImports ?? []).map(async (entry) => await this.resolveRemoteImport(entry)));
    const uploadEntries = [
      ...input.files.map((file) => ({
        fileName: file.fileName,
        mimeType: file.mimeType,
        content: Buffer.from(file.contentBase64, "base64"),
        sourcePageUrl: undefined as string | undefined,
        sourceImageUrl: undefined as string | undefined,
        title: undefined as string | undefined
      })),
      ...remoteImports.map((entry) => ({
        fileName: entry.fileName,
        mimeType: entry.mimeType,
        content: entry.content,
        sourcePageUrl: entry.sourcePageUrl,
        sourceImageUrl: entry.imageUrl,
        title: entry.title
      }))
    ];

    if (!uploadEntries.length) {
      throw new Error("At least one local file or remote image import is required.");
    }

    const createdVisuals = await Promise.all(
      uploadEntries.map(async (file, index) => {
        const originalExtension = path.extname(file.fileName || "").toLowerCase();
        const mediaKind = uploadMediaKind(file.fileName, file.mimeType);
        const extension =
          allowedUploadExtensions.has(originalExtension)
            ? originalExtension
            : mediaKind === "video"
              ? ".mp4"
              : ".jpg";
        const visualId = `upload-${randomUUID()}`;
        const title =
          uploadEntries.length === 1 && input.title?.trim()
            ? input.title.trim()
            : normalizeUploadField(file.title) ??
              path.basename(file.fileName || `upload-${index + 1}`, originalExtension || extension).replace(/[-_]+/g, " ").trim();
        const safeBase = sanitizeFilename(title || `upload-${index + 1}`);
        const uploadsDir = mediaKind === "video" ? videoUploadsDir : imageUploadsDir;
        const absolutePath = path.join(uploadsDir, `${safeBase}-${visualId}${extension}`);
        await writeFile(absolutePath, file.content);

        const searchTerms = [
          input.searchContext,
          input.description,
          input.placementHint,
          beat?.spokenLine,
          beat?.visualTarget,
          beat?.subject,
          title
        ]
          .filter(Boolean)
          .join(" | ");
        const visualText = [title, input.description, input.placementHint, beat?.spokenLine].filter(Boolean).join(" ");

        return {
          id: visualId,
          provider: "local-upload" as const,
          title,
          localPath: toRepoRelative(absolutePath),
          preparedPath: toRepoRelative(absolutePath),
          remoteUrl: file.sourceImageUrl ?? `local://candidate-upload/${candidateId}/${visualId}`,
          sourcePageUrl: file.sourcePageUrl ?? `local://candidate-upload/${candidateId}/${visualId}`,
          sourceImageUrl: file.sourceImageUrl,
          license: input.creditLicenseNote?.trim() || "User supplied",
          attribution: "Editorial upload",
          query: input.placementHint?.trim() || beat?.visualTarget || title,
          searchText: searchTerms,
          usable: true,
          beatIds: beat ? [beat.id] : [],
          subjectHints: [beat?.subject, beat?.entityOrObject, beat?.visualTarget, input.placementHint, input.description]
            .filter((value): value is string => Boolean(value?.trim())),
          visualRole: visualRoleForUpload(visualText),
          coverageType: "real" as const,
          mediaKind,
          manualBeatTag: normalizeUploadField(input.beatId),
          confirmedRelevant: true,
          creditLicenseNote: normalizeUploadField(input.creditLicenseNote),
          sortOrder: nextSortOrder + index,
          allowRepeat: false,
          requiredUse: true,
          selectedByEditor: true,
          enabled: true,
          previewReason: input.placementHint?.trim() || input.searchContext?.trim() || "Editorial upload",
          editorialDescription: input.description?.trim(),
          editorialNotes: input.description?.trim(),
          placementHint: input.placementHint?.trim(),
          userProvided: true
        };
      })
    );

    const updated = await this.candidateRepository.updateCandidate(candidateId, (current) =>
      withManualGenerationReadiness({
        ...current,
        visualOptions: sortVisualsForEditorial([...(current.visualOptions ?? []), ...createdVisuals]),
        updatedAt: new Date().toISOString()
      })
    );
    return updated;
  }

  async updateCandidateVisual(
    candidateId: string,
    visualId: string,
    updates: {
      enabled?: boolean;
      allowRepeat?: boolean;
      moveDirection?: "up" | "down";
      sortOrder?: number;
      title?: string;
      editorialDescription?: string;
      editorialNotes?: string;
      placementHint?: string;
      sourcePageUrl?: string;
      sourceImageUrl?: string;
      manualBeatTag?: string;
      confirmedRelevant?: boolean;
      creditLicenseNote?: string;
    }
  ): Promise<StoryCandidate> {
    const updated = await this.candidateRepository.updateCandidate(candidateId, (candidate) =>
      withManualGenerationReadiness({
        ...candidate,
        visualOptions: (() => {
        const visuals = sortVisualsForEditorial(candidate.visualOptions ?? []);
        const currentIndex = visuals.findIndex((visual) => visual.id === visualId);
        if (currentIndex < 0) {
          return visuals;
        }

        const nextVisuals = visuals.map((visual) => {
          if (visual.id !== visualId) {
            return visual;
          }

          const nextVisual = {
            ...visual,
            title: updates.title?.trim() || visual.title,
            enabled: updates.enabled ?? visual.enabled,
            allowRepeat: updates.allowRepeat ?? visual.allowRepeat ?? false,
            editorialDescription: updates.editorialDescription ?? visual.editorialDescription,
            editorialNotes: updates.editorialNotes ?? visual.editorialNotes,
            placementHint: updates.placementHint ?? visual.placementHint,
            sourcePageUrl: updates.sourcePageUrl ?? visual.sourcePageUrl,
            sourceImageUrl: updates.sourceImageUrl ?? visual.sourceImageUrl,
            manualBeatTag: updates.manualBeatTag ?? visual.manualBeatTag,
            confirmedRelevant: updates.confirmedRelevant ?? visual.confirmedRelevant ?? visual.enabled,
            creditLicenseNote: updates.creditLicenseNote ?? visual.creditLicenseNote,
            requiredUse: updates.enabled ?? visual.enabled,
            selectedByEditor: updates.enabled ?? visual.enabled
          };
          const metadataHints = uniqueTrimmedStrings([
            ...splitMetadataHints(nextVisual.searchText),
            nextVisual.editorialDescription,
            nextVisual.editorialNotes,
            nextVisual.placementHint,
            nextVisual.manualBeatTag,
            nextVisual.sourcePageUrl,
            nextVisual.sourceImageUrl,
            nextVisual.creditLicenseNote,
            ...(nextVisual.subjectHints ?? [])
          ]);

          return {
            ...nextVisual,
            searchText: metadataHints.join(" | "),
            subjectHints: metadataHints.slice(0, 14),
            visualRole: visualRoleForUpload(`${nextVisual.title} ${metadataHints.join(" ")}`)
          };
        });

        if (updates.sortOrder !== undefined) {
          const reordered = [...nextVisuals];
          const [movedVisual] = reordered.splice(currentIndex, 1);
          if (movedVisual) {
            const targetIndex = Math.max(0, Math.min(updates.sortOrder, reordered.length));
            reordered.splice(targetIndex, 0, movedVisual);
            return reordered.map((visual, index) => ({
              ...visual,
              sortOrder: index,
              allowRepeat: visual.allowRepeat ?? false,
              requiredUse: visual.requiredUse ?? visual.enabled,
              selectedByEditor: visual.selectedByEditor ?? visual.enabled,
              mediaKind: visual.mediaKind ?? "image"
            }));
          }
        }

        if (updates.moveDirection) {
          const swapIndex = updates.moveDirection === "up" ? currentIndex - 1 : currentIndex + 1;
          if (swapIndex >= 0 && swapIndex < nextVisuals.length) {
            const moved = [...nextVisuals];
            const currentVisual = moved[currentIndex]!;
            moved[currentIndex] = moved[swapIndex]!;
            moved[swapIndex] = currentVisual;
            return moved.map((visual, index) => ({
              ...visual,
              sortOrder: index,
              allowRepeat: visual.allowRepeat ?? false,
              requiredUse: visual.requiredUse ?? visual.enabled,
              selectedByEditor: visual.selectedByEditor ?? visual.enabled,
              mediaKind: visual.mediaKind ?? "image"
            }));
          }
        }

        return sortVisualsForEditorial(nextVisuals);
      })(),
      updatedAt: new Date().toISOString()
      })
    );
    return updated;
  }

  async setCandidateVisualEnabled(candidateId: string, visualId: string, enabled: boolean): Promise<StoryCandidate> {
    return await this.updateCandidateVisual(candidateId, visualId, { enabled });
  }

  async markGenerating(candidateId: string, projectId: string): Promise<StoryCandidate> {
    return await this.candidateRepository.updateCandidate(candidateId, (candidate) => ({
      ...candidate,
      state: "generating",
      generatedProjectId: projectId,
      updatedAt: new Date().toISOString()
    }));
  }

  async markGenerated(candidateId: string, projectId: string): Promise<StoryCandidate> {
    return await this.candidateRepository.updateCandidate(candidateId, (candidate) => ({
      ...candidate,
      state: "generated",
      generatedProjectId: projectId,
      updatedAt: new Date().toISOString()
    }));
  }

  async restoreToApprovedFromDeletedProject(candidateId: string, projectId: string): Promise<StoryCandidate> {
    return await this.candidateRepository.updateCandidate(candidateId, (candidate) => ({
      ...candidate,
      state: candidate.generatedProjectId === projectId ? "approved" : candidate.state,
      generatedProjectId: candidate.generatedProjectId === projectId ? undefined : candidate.generatedProjectId,
      updatedAt: new Date().toISOString()
    }));
  }

  private async refreshApprovedVisualState(candidate: StoryCandidate): Promise<StoryCandidate> {
    const story = this.resolveStorySeed(candidate);
    const refreshed = await this.prepService.refreshApprovedVisualPlan(candidate, story);
    return await this.candidateRepository.upsertCandidate(refreshed);
  }

  listStories(): StorySeed[] {
    return this.selector.listStories();
  }

  private resolveStorySeed(candidate: StoryCandidate): StorySeed {
    if (candidate.storySeed) {
      return candidate.storySeed;
    }

    return this.selector.getStory(candidate.storyId);
  }

  private async ensurePreparedCandidates(): Promise<StoryCandidate[]> {
    const candidates = await this.syncCandidateStates();
    if (candidates.length === 0) {
      await this.topUpCandidatePool(prepTargetCount, undefined, "bootstrap");
      return await this.candidateRepository.listCandidates();
    }

    return await this.prepareCandidates(candidates, {
      states: ["ungenerated", "approved"]
    });
  }

  private candidateNeedsPreparation(candidate: StoryCandidate): boolean {
    if (candidate.manualProject) {
      return false;
    }

    const hasLegacyEditorialVisualState =
      (candidate.visualOptions?.length ?? 0) > 0 &&
      candidate.visualOptions!.some(
        (visual, index) =>
          visual.sortOrder === undefined ||
          visual.mediaKind === undefined ||
          visual.allowRepeat === undefined ||
          visual.requiredUse === undefined ||
          visual.selectedByEditor === undefined ||
          visual.sortOrder !== index
      );

    return (
      !candidate.scriptPreview ||
      !candidate.beatOutline ||
      !candidate.sourceOrigin ||
      !candidate.storyType ||
      !candidate.evidenceBundle ||
      candidate.prepVersion !== CANDIDATE_PREP_VERSION ||
      !candidate.preparedAt ||
      hasLegacyEditorialVisualState ||
      ((candidate.visualOptions?.length ?? 0) > 0 &&
        candidate.visualOptions?.every((visual) => !visual.userProvided && !visual.evidenceClassification)) ||
      ((candidate.state === "approved" || (candidate.visualOptions?.length ?? 0) > 0 || (candidate.editorialAiHints?.length ?? 0) > 0) &&
        !candidate.aiImagePlan)
    );
  }

  private async syncCandidateStates(): Promise<StoryCandidate[]> {
    const projects = await this.projectRepository.listProjects();
    const latestProjectByCandidateId = new Map<string, (typeof projects)[number]>();
    const latestProjectByStoryId = new Map<string, (typeof projects)[number]>();

    for (const project of projects) {
      if (project.candidateId && !latestProjectByCandidateId.has(project.candidateId)) {
        latestProjectByCandidateId.set(project.candidateId, project);
      }

      if (!latestProjectByStoryId.has(project.seedId)) {
        latestProjectByStoryId.set(project.seedId, project);
      }
    }

    const candidates = await this.candidateRepository.listCandidates();
    for (const candidate of candidates) {
      const relatedProject = latestProjectByCandidateId.get(candidate.id) ?? latestProjectByStoryId.get(candidate.storyId);
      if (!relatedProject) {
        if (candidate.state === "generating" || candidate.state === "generated") {
          await this.candidateRepository.updateCandidate(candidate.id, (current) => ({
            ...current,
            state: current.visualOptions?.length || current.editorialScriptText ? "approved" : "ungenerated",
            generatedProjectId: undefined,
            updatedAt: new Date().toISOString()
          }));
        }
        continue;
      }

      let nextState = candidate.state;
      if (relatedProject.status === "ready") {
        nextState = "generated";
      } else if (relatedProject.status === "queued" || relatedProject.status === "running") {
        nextState = "generating";
      } else if (relatedProject.status === "failed" && candidate.state === "generating") {
        nextState = "approved";
      }

      if (nextState !== candidate.state || candidate.generatedProjectId !== relatedProject.id) {
        await this.candidateRepository.updateCandidate(candidate.id, (current) => ({
          ...current,
          state: nextState,
          generatedProjectId: nextState === "generated" || nextState === "generating" ? relatedProject.id : current.generatedProjectId,
          updatedAt: new Date().toISOString()
        }));
      }
    }

    return await this.candidateRepository.listCandidates();
  }

  private async prepareCandidates(
    candidates: StoryCandidate[],
    options?: {
      forceReprepare?: boolean;
      forceEvidenceRefresh?: boolean;
      prepBatchId?: string;
      preparedAt?: string;
      lane?: StoryLaneId;
      states?: CandidateState[];
    }
  ): Promise<StoryCandidate[]> {
    for (const candidate of candidates) {
      if (options?.lane && candidate.lane !== options.lane) {
        continue;
      }

      if (options?.states?.length && !options.states.includes(candidate.state)) {
        continue;
      }

      if (!options?.forceReprepare && !this.candidateNeedsPreparation(candidate)) {
        continue;
      }

      const story = this.resolveStorySeed(candidate);
      const preparedCandidate = await this.prepService.prepare(candidate, story, {
        prepBatchId: options?.prepBatchId,
        preparedAt: options?.preparedAt,
        forceEvidenceRefresh: options?.forceEvidenceRefresh
      });
      await this.candidateRepository.upsertCandidate(preparedCandidate);
    }

    return await this.candidateRepository.listCandidates();
  }

  private async writeQueueMeta(
    updater: (meta: CandidateQueueMeta) => CandidateQueueMeta
  ): Promise<void> {
    await this.candidateRepository.updateQueueMeta(updater);
  }

  private async topUpCandidatePool(
    targetCount: number,
    lane?: StoryLaneId,
    action: "bootstrap" | "top-up" = "top-up"
  ): Promise<void> {
    const stories = dedupeStoryPool(
      this.selector
        .listStories()
        .filter((story) => !lane || story.lane === lane)
    );
    const preparedAt = new Date().toISOString();
    const prepBatchId = `prep-${preparedAt.replace(/[:.]/g, "-")}`;
    const projects = await this.projectRepository.listProjects();
    const syncedCandidates = await this.syncCandidateStates();
    const candidateByStoryId = new Map(syncedCandidates.map((candidate) => [candidate.storyId, candidate]));
    const activeStoryIds = new Set(syncedCandidates.filter((candidate) => activeQueueStates.has(candidate.state)).map((candidate) => candidate.storyId));
    const seenStoryIds = new Set(syncedCandidates.map((candidate) => candidate.storyId));
    const recentGeneratedStoryIds = new Set(projects.slice(0, 10).map((project) => project.seedId));

    for (const candidate of syncedCandidates) {
      const story = this.resolveStorySeed(candidate);
      const refreshedCandidate = this.buildCandidate(
        story,
        candidate.state,
        projects,
        syncedCandidates.filter((entry) => entry.storyId !== candidate.storyId),
        candidate.generatedProjectId,
        candidate
      );
      await this.candidateRepository.upsertCandidate({
        ...refreshedCandidate,
        title: candidate.title,
        hook: candidate.hook,
        summary: candidate.summary,
        sourceOrigin: candidate.sourceOrigin,
        sourceFamily: candidate.sourceFamily,
        storyType: candidate.storyType,
        prepMode: candidate.prepMode,
        prepStatus: candidate.prepStatus,
        prepVersion: candidate.prepVersion,
        readyForGeneration: candidate.readyForGeneration,
        scriptPreview: candidate.scriptPreview,
        beatOutline: candidate.beatOutline,
        prepNotes: candidate.prepNotes,
        editorialScriptText: candidate.editorialScriptText,
        editorialScriptManual: candidate.editorialScriptManual,
        editorialTitleManual: candidate.editorialTitleManual,
        editorialAiHints: candidate.editorialAiHints,
        aiImagePlan: candidate.aiImagePlan,
        approvedAt: candidate.approvedAt,
        visualOptions: candidate.visualOptions,
        editorialAudioPlan: candidate.editorialAudioPlan,
        providerMatchCount: candidate.providerMatchCount,
        actualCaseImageCount: candidate.actualCaseImageCount,
        documentAssetCount: candidate.documentAssetCount,
        newspaperAssetCount: candidate.newspaperAssetCount,
        officialReportCount: candidate.officialReportCount,
        sourceDiversityCount: candidate.sourceDiversityCount,
        rightsClearedAssetCount: candidate.rightsClearedAssetCount,
        evidenceBundleStrength: candidate.evidenceBundleStrength,
        actualCaseCoverageRatio: candidate.actualCaseCoverageRatio,
        evidenceBundle: candidate.evidenceBundle
      });
    }

    const currentCandidates = await this.candidateRepository.listCandidates();
    const currentAvailable = currentCandidates.filter(
      (candidate) => candidate.state === "ungenerated" && (!lane || candidate.lane === lane)
    );
    if (currentAvailable.length >= targetCount) {
      await this.writeQueueMeta((meta) => ({
        ...meta,
        lastAction: action,
        lastActionAt: preparedAt,
        lastActionSummary: `Top-up skipped because ${currentAvailable.length} available stories already fill the review queue.`,
        lastTopUpAt: preparedAt,
        lastTopUpAddedCount: 0,
        lastTopUpSkippedReason: "Queue already full"
      }));
      await this.prepareCandidates(currentCandidates, {
        states: ["ungenerated", "approved"]
      });
      return;
    }

    const sourcePool = stories.filter((story) => {
      if (activeStoryIds.has(story.id) || seenStoryIds.has(story.id)) {
        return false;
      }

      if (recentGeneratedStoryIds.has(story.id)) {
        return false;
      }

      if (currentCandidates.some((candidate) => sameStoryFingerprint(story, candidate))) {
        return false;
      }

      if (projects.some((project) => sameProjectFingerprint(story, project))) {
        return false;
      }

      return true;
    });

    const candidateDrafts = sourcePool.map((story) =>
      this.buildCandidate(story, "ungenerated", projects, currentCandidates, undefined, candidateByStoryId.get(story.id))
    );
    const selectedDrafts = this.pickDiverseCandidates(candidateDrafts, Math.max(0, targetCount - currentAvailable.length));

    if (selectedDrafts.length === 0) {
      await this.writeQueueMeta((meta) => ({
        ...meta,
        lastAction: action,
        lastActionAt: preparedAt,
        lastActionSummary:
          sourcePool.length === 0
            ? "No new unseen candidates were found. Existing used, rejected, and archived stories stayed hidden."
            : "Top-up skipped because the current queue already has enough distinct available stories.",
        lastTopUpAt: preparedAt,
        lastTopUpAddedCount: 0,
        lastTopUpSkippedReason: sourcePool.length === 0 ? "No new unseen candidates found yet" : "Queue already full"
      }));
      await this.prepareCandidates(currentCandidates, {
        states: ["ungenerated", "approved"]
      });
      return;
    }

    for (const candidate of selectedDrafts) {
      await this.candidateRepository.upsertCandidate(candidate);
    }

    await this.prepareCandidates(await this.candidateRepository.listCandidates(), {
      prepBatchId,
      preparedAt,
      forceEvidenceRefresh: true,
      lane,
      states: ["ungenerated"]
    });
    await this.writeQueueMeta((meta) => ({
      ...meta,
      lastAction: action,
      lastActionAt: preparedAt,
      lastActionSummary: `Fetched ${selectedDrafts.length} new unseen stor${selectedDrafts.length === 1 ? "y" : "ies"} into the available queue.`,
      lastTopUpAt: preparedAt,
      lastTopUpAddedCount: selectedDrafts.length,
      lastTopUpSkippedReason: undefined
    }));
  }

  private async reprepareCurrentPool(targetCount: number, lane?: StoryLaneId): Promise<void> {
    const preparedAt = new Date().toISOString();
    const prepBatchId = `prep-${preparedAt.replace(/[:.]/g, "-")}`;
    const currentCandidates = await this.syncCandidateStates();
    const currentPool = currentCandidates.filter(
      (candidate) => candidate.state === "ungenerated" && (!lane || candidate.lane === lane)
    );

    if (currentPool.length === 0) {
      await this.writeQueueMeta((meta) => ({
        ...meta,
        lastAction: "reprepare",
        lastActionAt: preparedAt,
        lastActionSummary: "Reprepare skipped because there are no available stories in the current pool.",
        lastReprepareAt: preparedAt
      }));
      return;
    }

    const reprepared = currentPool.slice(0, Math.min(targetCount, currentPool.length));
    await this.prepareCandidates(reprepared, {
      forceReprepare: true,
      forceEvidenceRefresh: true,
      prepBatchId,
      preparedAt,
      lane,
      states: ["ungenerated"]
    });
    await this.writeQueueMeta((meta) => ({
      ...meta,
      lastAction: "reprepare",
      lastActionAt: preparedAt,
      lastActionSummary: `Reprepared ${reprepared.length} available stor${reprepared.length === 1 ? "y" : "ies"} with prep version ${CANDIDATE_PREP_VERSION}.`,
      lastReprepareAt: preparedAt
    }));
  }

  private pickDiverseCandidates(candidates: StoryCandidate[], count: number): StoryCandidate[] {
    const remaining = [...candidates];
    const selected: StoryCandidate[] = [];

    while (selected.length < count && remaining.length > 0) {
      remaining.sort((left, right) => this.diverseCandidateScore(right, selected) - this.diverseCandidateScore(left, selected));
      selected.push(remaining.shift()!);
    }

    return selected;
  }

  private diverseCandidateScore(candidate: StoryCandidate, selected: StoryCandidate[]): number {
    const laneSeen = selected.some((entry) => entry.lane === candidate.lane);
    const moodSeen = selected.some((entry) => entry.estimatedMoodMusicType === candidate.estimatedMoodMusicType);
    const sourceSeen = selected.some((entry) => entry.sourceFamily === candidate.sourceFamily);
    const typeSeen = selected.some((entry) => entry.storyType === candidate.storyType);
    const locationSeen = selected.some((entry) => entry.location === candidate.location);
    const tagOverlap = selected.reduce((overlap, entry) => overlap + entry.tags.filter((tag) => candidate.tags.includes(tag)).length, 0);

    return (
      candidate.totalScore +
      (laneSeen ? 0 : 12) +
      (moodSeen ? 0 : 8) +
      (sourceSeen ? 0 : 6) +
      (typeSeen ? 0 : 10) -
      (locationSeen ? 14 : 0) -
      tagOverlap * 2
    );
  }

  private buildCandidate(
    story: StorySeed,
    state: CandidateState,
    recentProjects: Awaited<ReturnType<ProjectRepository["listProjects"]>>,
    existingCandidates: StoryCandidate[],
    generatedProjectId?: string,
    existingCandidate?: StoryCandidate
  ): StoryCandidate {
    const profile = deriveStoryProfile(story);
    const baseText = `${story.title} ${story.hook} ${story.overview} ${story.location} ${story.era}`;
    const spookyScore = clamp(
      42 +
        countMatches(baseText, spookyKeywords) * 6 +
        profile.tags.length * 3 +
        (profile.musicMood === "demonic-ritual" || profile.musicMood === "sacred-dread" ? 12 : 0) +
        (profile.tags.some((tag) => ["creature", "demon", "witch", "figure", "cursed-object", "hospital", "military", "graveyard"].includes(tag)) ? 14 : 0) +
        (profile.tags.some((tag) => ["case", "archive", "witness", "photo", "court"].includes(tag)) ? 10 : 0)
    );

    const hookLength = wordCount(story.hook);
    const hookCuriosity = countMatches(story.hook, ["but", "still", "reported", "claimed", "never", "when", "after", "dark", "deep", "before"]);
    const hookScore = clamp(
      50 +
        (hookLength >= 11 && hookLength <= 28 ? 20 : 8) +
        hookCuriosity * 6 +
        (story.location.includes(",") ? 10 : 0) +
        countMatches(story.hook, entityKeywords) * 4
    );

    const sourceConfidenceScore = clamp(
      28 +
        story.sourceList.length * 16 +
        countMatches(
          story.sourceList.map((source) => `${source.type} ${source.publisher}`).join(" "),
          ["chronicling-america", "library-of-congress", "national archives", "wikimedia-commons", "met-museum"]
        ) *
          7
    );

    const visualCoverageScore = clamp(
      34 +
        Math.min(story.visualQueries.length, 6) * 8 +
        countMatches(story.visualQueries.join(" "), [...imageryKeywords, "map", "town"]) * 4 +
        countMatches(`${story.hook} ${story.overview}`, intensityKeywords) * 3 +
        (profile.visualStyle.includes("illustration") ? 8 : 0) +
        (profile.visualStyle.includes("grainy") || profile.visualStyle.includes("archival") ? 7 : 0)
    );
    const documentationStrengthScore = clamp(
      32 +
        story.sourceList.length * 15 +
        countMatches(
          `${story.hook} ${story.overview} ${story.keyFacts.join(" ")} ${story.notableMoments.join(" ")}`,
          ["documented", "reported", "recorded", "photograph", "archive", "witness", "coroner", "autopsy", "inquest", "court", "trial", "statement", "report", "evidence"]
        ) * 4 +
        countMatches(story.sourceList.map((source) => `${source.publisher} ${source.type}`).join(" "), ["chronicling-america", "library-of-congress", "national archives", "court", "newspaper", "wikimedia-commons"]) * 7
    );
    const realVisualAvailabilityScore = clamp(
      30 +
        Math.min(story.visualQueries.length, 7) * 9 +
        countMatches(
          `${story.title} ${story.hook} ${story.overview} ${story.keyFacts.join(" ")} ${story.notableMoments.join(" ")} ${story.visualQueries.join(" ")}`,
          ["photo", "photograph", "portrait", "newspaper", "archive", "clipping", "building", "room", "hospital", "church", "bridge", "fort", "ship", "mask", "note", "letter", "courtroom", "grave", "camera"]
        ) * 3 +
        (profile.tags.some((tag) => ["photo", "case", "archive", "witness", "hospital", "military", "church", "road", "cursed-object"].includes(tag)) ? 10 : 0)
    );
    const sourceRichnessScore = clamp(
      30 +
        story.sourceList.length * 13 +
        new Set(story.sourceList.map((source) => source.publisher.toLowerCase())).size * 6 +
        new Set(story.sourceList.map((source) => source.type.toLowerCase())).size * 5
    );
    const caseSpecificityScore = clamp(
      34 +
        Math.min(story.keyFacts.length, 6) * 6 +
        Math.min(story.notableMoments.length, 5) * 5 +
        countMatches(
          `${story.title} ${story.hook} ${story.keyFacts.join(" ")} ${story.notableMoments.join(" ")}`,
          ["named", "found dead", "broken neck", "mask", "note", "body", "photograph", "trial", "convicted", "radio", "ship", "letters", "burned", "room", "ward", "hallway", "stairs"]
        ) * 3
    );

    const shortFormScore = clamp(
      46 +
        Math.min(story.keyFacts.length, 5) * 5 +
        Math.min(story.notableMoments.length, 4) * 6 +
        (story.hook.endsWith(".") ? 6 : 0) -
        (flatPenaltyPattern.test(story.overview) ? 8 : 0) -
        (toneFlatPattern.test(`${story.hook} ${story.overview} ${story.notableMoments.join(" ")}`) ? 10 : 0) +
        countMatches(`${story.title} ${story.hook} ${story.keyFacts.join(" ")} ${story.notableMoments.join(" ")}`, caseDrivenKeywords) * 2
    );

    const entityScore = clamp(
      34 +
        countMatches(`${story.title} ${story.hook} ${story.notableMoments.join(" ")}`, entityKeywords) * 6 +
        profile.tags.filter((tag) => ["creature", "demon", "witch", "figure", "cursed-object", "military", "hospital", "graveyard", "ritual"].includes(tag)).length * 9
    );

    const imageryScore = clamp(
      34 +
        countMatches(`${story.hook} ${story.overview} ${story.visualQueries.join(" ")} ${profile.visualStyle}`, imageryKeywords) * 5 +
        (profile.visualStyle.includes("illustration") ? 8 : 0) +
        (profile.visualStyle.includes("grainy") ? 10 : 0)
    );

    const endingScore = clamp(
      42 +
        countMatches(`${story.hook} ${story.notableMoments.join(" ")}`, revealKeywords) * 9 +
        countMatches(`${story.hook} ${story.notableMoments.join(" ")}`, ["suddenly", "gone", "standing", "watching", "there", "listening", "apologize", "returned"]) * 5
    );

    const diversityScore = this.computeDiversityScore(story, profile, recentProjects, existingCandidates);
    const riskPenalty = riskPattern.test(baseText) ? 10 : 0;
    const totalScore = clamp(
        Math.round(
        spookyScore * 0.16 +
          hookScore * 0.14 +
          sourceConfidenceScore * 0.05 +
          documentationStrengthScore * 0.12 +
          realVisualAvailabilityScore * 0.12 +
          sourceRichnessScore * 0.08 +
          caseSpecificityScore * 0.08 +
          visualCoverageScore * 0.1 +
          imageryScore * 0.07 +
          shortFormScore * 0.04 +
          endingScore * 0.06 +
          entityScore * 0.06 +
          diversityScore * 0.12 -
          riskPenalty
      )
    );

    const sensitivityFlags = this.buildSensitivityFlags(story);
    const whySelected = this.buildReasons({
      spookyScore,
      hookScore,
      sourceConfidenceScore,
      documentationStrengthScore,
      realVisualAvailabilityScore,
      sourceRichnessScore,
      caseSpecificityScore,
      visualCoverageScore,
      entityScore,
      imageryScore,
      diversityScore,
      musicMood: profile.musicMood,
      tags: profile.tags
    });

    const now = new Date().toISOString();

    return {
      id: `candidate-${story.id}`,
      storyId: story.id,
      canonicalStoryKey: canonicalStoryKey(story),
      sourceFingerprint: sourceReferenceFingerprint(story),
      discoveredAt: existingCandidate?.discoveredAt ?? now,
      updatedAt: now,
      state,
      lane: story.lane,
      packId: profile.packId,
      title: existingCandidate?.title ?? story.title,
      titleCardSubtitle: existingCandidate?.titleCardSubtitle,
      hook: existingCandidate?.hook ?? story.hook,
      location: story.location,
      era: story.era,
      summary: story.overview,
      tags: profile.tags,
      spookyScore,
      hookScore,
      sourceConfidenceScore,
      visualCoverageScore,
      documentationStrengthScore,
      realVisualAvailabilityScore,
      sourceRichnessScore,
      caseSpecificityScore,
      diversityScore,
      totalScore,
      sourceCount: story.sourceList.length,
      sensitivityFlags,
      estimatedVisualStyle: profile.visualStyle,
      estimatedMoodMusicType: profile.musicMood,
      whySelected,
      sourceOrigin: story.sourceList[0]?.title ?? story.packId ?? "Local curated story pack",
      sourceFamily: story.sourceList[0]?.publisher ?? story.sourceList[0]?.type ?? "local",
      storyType: storyTypeFromTags(profile.tags),
      prepMode: "prep",
      prepStatus: existingCandidate?.prepStatus ?? "needs-review",
      prepVersion: existingCandidate?.prepVersion,
      preparedAt: existingCandidate?.preparedAt,
      prepBatchId: existingCandidate?.prepBatchId,
      readyForGeneration: existingCandidate?.readyForGeneration ?? false,
      scriptPreview: existingCandidate?.scriptPreview,
      beatOutline: existingCandidate?.beatOutline,
      prepNotes: existingCandidate?.prepNotes,
      editorialScriptText: existingCandidate?.editorialScriptText,
      editorialScriptManual: existingCandidate?.editorialScriptManual,
      editorialTitleManual: existingCandidate?.editorialTitleManual,
      editorialAiHints: existingCandidate?.editorialAiHints,
      aiImagePlan: existingCandidate?.aiImagePlan,
      includeSubscribeOverlay: existingCandidate?.includeSubscribeOverlay ?? true,
      approvedAt: existingCandidate?.approvedAt,
      visualOptions: existingCandidate?.visualOptions,
      editorialAudioPlan: existingCandidate?.editorialAudioPlan,
      generatedProjectId: generatedProjectId ?? existingCandidate?.generatedProjectId
    };
  }

  private computeDiversityScore(
    story: StorySeed,
    profile: ReturnType<typeof deriveStoryProfile>,
    recentProjects: Awaited<ReturnType<ProjectRepository["listProjects"]>>,
    existingCandidates: StoryCandidate[]
  ): number {
    let score = 82;
    const recentGenerated = recentProjects.slice(0, 8);
    const activeCandidates = existingCandidates.filter((candidate) => activeQueueStates.has(candidate.state));

    for (const project of recentGenerated) {
      if (project.seedId === story.id) {
        return 0;
      }

      if (project.storyPacket?.location === story.location) {
        score -= 28;
      }

      if (project.lane === story.lane) {
        score -= 7;
      }

      const projectTags = project.storyPacket?.tags ?? [];
      score -= projectTags.filter((tag) => profile.tags.includes(tag)).length * 4;

      if (project.storyPacket?.musicMood === profile.musicMood) {
        score -= 5;
      }

      if (project.storyPacket?.visualStyle === profile.visualStyle) {
        score -= 4;
      }
    }

    for (const candidate of activeCandidates) {
      if (candidate.storyId === story.id) {
        return 0;
      }

      if (candidate.location === story.location) {
        score -= 18;
      }

      if (candidate.lane === story.lane) {
        score -= 4;
      }

      score -= candidate.tags.filter((tag) => profile.tags.includes(tag)).length * 3;

      if (candidate.estimatedMoodMusicType === profile.musicMood) {
        score -= 3;
      }
    }

    const recentLanes = new Set(recentGenerated.map((project) => project.lane));
    if (!recentLanes.has(story.lane)) {
      score += 6;
    }

    const recentTags = recentGenerated.flatMap((project) => project.storyPacket?.tags ?? []);
    if (!profile.tags.some((tag) => recentTags.includes(tag))) {
      score += 8;
    }

    if (!activeCandidates.some((candidate) => candidate.estimatedMoodMusicType === profile.musicMood)) {
      score += 5;
    }

    return clamp(score, 0, 100);
  }

  private buildSensitivityFlags(story: StorySeed): string[] {
    const flags: string[] = [];
    const text = `${story.title} ${story.hook} ${story.overview} ${story.era}`.toLowerCase();

    if (riskPattern.test(text)) {
      flags.push("sensitivity review");
    }

    if (/\b202[3-9]|203\d|current|ongoing\b/.test(text)) {
      flags.push("more modern or current-feeling");
    }

    if (/\bmurder|violence|execution|war\b/.test(text)) {
      flags.push("watch tone around violence");
    }

    if (flags.length === 0) {
      flags.push("low");
    }

    return flags;
  }

  private buildReasons(input: {
    spookyScore: number;
    hookScore: number;
    sourceConfidenceScore: number;
    documentationStrengthScore: number;
    realVisualAvailabilityScore: number;
    sourceRichnessScore: number;
    caseSpecificityScore: number;
    visualCoverageScore: number;
    entityScore: number;
    imageryScore: number;
    diversityScore: number;
    musicMood: StoryCandidate["estimatedMoodMusicType"];
    tags: string[];
  }): string[] {
    const reasons: string[] = [];

    if (input.spookyScore >= 78) {
      reasons.push("Strong eerie atmosphere and stronger spooky hook language.");
    }

    if (input.hookScore >= 74) {
      reasons.push("Hook opens curiosity quickly without giving away the ending.");
    }

    if (input.sourceConfidenceScore >= 70) {
      reasons.push("Backed by enough archive or curated source leads to prep cleanly.");
    }

    if (input.documentationStrengthScore >= 76) {
      reasons.push("Carries stronger documented case structure instead of a thin mystery premise.");
    }

    if (input.realVisualAvailabilityScore >= 76) {
      reasons.push("Has stronger real-photo or archival visual potential for the final video.");
    }

    if (input.sourceRichnessScore >= 74) {
      reasons.push("Has richer source coverage to support a more credible disturbing narrative.");
    }

    if (input.caseSpecificityScore >= 76) {
      reasons.push("Contains specific factual anchors instead of generic spooky summary material.");
    }

    if (input.visualCoverageScore >= 76) {
      reasons.push("Clear visual coverage for a Short with literal still-image potential.");
    }

    if (input.entityScore >= 74) {
      reasons.push("Has a distinctive entity, object, or place hook that reads quickly in Shorts.");
    }

    if (input.imageryScore >= 78) {
      reasons.push("Supports darker visuals like archives, figures, ruins, or folklore art.");
    }

    if (input.diversityScore >= 70) {
      reasons.push("Adds variety compared with recent generated stories and current prep queue.");
    }

    reasons.push(`Mood leans ${input.musicMood.replace(/-/g, " ")}.`);
    reasons.push(`Tags: ${input.tags.slice(0, 4).join(", ")}.`);

    return reasons.slice(0, 4);
  }
}
