import type { CANDIDATE_STATES, DISCOVERY_LANES, MUSIC_MOODS, PIPELINE_STEP_ORDER, STORY_LANES, VARIANT_PRESETS } from "./constants.js";

export type StoryLaneId = (typeof STORY_LANES)[number]["id"];
export type DiscoveryLaneId = (typeof DISCOVERY_LANES)[number]["id"];
export type VariantKind = keyof typeof VARIANT_PRESETS;
export type PipelineStepId = (typeof PIPELINE_STEP_ORDER)[number];
export type MusicMoodId = (typeof MUSIC_MOODS)[number];
export type CandidateState = (typeof CANDIDATE_STATES)[number];
export type StoryLeadStatus = "unseen" | "surfaced" | "approved" | "generated" | "rejected" | "archived" | "hidden";
export type StoryLeadBankState =
  | "discovered"
  | "researched"
  | "surfaced"
  | "reviewed"
  | "approved"
  | "rejected"
  | "generated"
  | "archived"
  | "duplicate"
  | "stale"
  | "weak"
  | "superseded";
export type StoryLeadResearchDepth = "snippet-only" | "verified-page" | "verified-record";
export type StoryLeadSourceType =
  | "news-article"
  | "newspaper-report"
  | "official-record"
  | "investigation-record"
  | "archival-record"
  | "entity-record"
  | "fallback-seed"
  | "migrated-candidate";
export type PipelineStepStatus = "pending" | "running" | "completed" | "failed";
export type ProjectStatus = "queued" | "running" | "ready" | "failed";
export type ReviewStatus = "pending" | "approved" | "rejected";
export type ReferenceHoldPreference = "punch" | "normal" | "linger";
export type RunMode = "prep" | "cheap" | "production";
export type ReferenceVisualMode = "asset-only" | "asset-then-ai" | "ai-then-asset" | "ai-only";
export type CandidateBeatType = "hook" | "setup" | "context" | "escalation" | "reveal" | "aftermath" | "closing";
export type VisualCoverageType = "real" | "ai";
export type MediaKind = "image" | "video";
export type AudioAssetSource =
  | "local"
  | "local-curated"
  | "wikimedia-commons"
  | "openverse"
  | "freesound"
  | "internet-archive"
  | "generated";
export type VisualPurpose =
  | "title-hero"
  | "main-figure"
  | "main-location"
  | "main-event"
  | "key-evidence"
  | "aftermath"
  | "reported-encounter";
export type EvidenceAssetClassification =
  | "actual-case"
  | "actual-location"
  | "actual-person-or-object"
  | "archival-context"
  | "era-context"
  | "generic-context";
export type EvidenceAssetType =
  | "photo"
  | "document"
  | "newspaper"
  | "official-report"
  | "archival-scan"
  | "illustration"
  | "stock-photo"
  | "report-page"
  | "artifact-photo";
export type EvidenceProviderId =
  | "you"
  | "gdelt"
  | "library-of-congress"
  | "chronicling-america"
  | "trove"
  | "national-archives"
  | "nara"
  | "pexels"
  | "pixabay"
  | "wikimedia-commons"
  | "wikidata"
  | "met-museum"
  | "europeana"
  | "dvids"
  | "ntsb"
  | "faa"
  | "internet-archive"
  | "openai"
  | "local";

export interface SourceReference {
  id: string;
  type: EvidenceProviderId;
  title: string;
  url: string;
  publisher: string;
  year?: string;
  notes: string;
}

export interface StoryLead {
  canonicalTitle: string;
  aliases: string[];
  year?: string;
  location?: string;
  peopleEntities: string[];
  category: string;
  sourceProvider?: EvidenceProviderId;
  sourceReference?: string;
  initialEvidenceIndicators: string[];
}

export interface StoryLeadRecord {
  id: string;
  canonicalStoryKey: string;
  canonicalEventKey?: string;
  leadFamilyId?: string;
  sourceFingerprint: string;
  status: StoryLeadStatus;
  bankState?: StoryLeadBankState;
  discoveryOrigin: "provider-native" | "local-pack-fallback" | "migrated-candidate";
  discoveryLane?: DiscoveryLaneId;
  collectorId?: string;
  collectorName?: string;
  collectorSource?: string;
  leadSourceType?: StoryLeadSourceType;
  topicFamily?: string;
  discoveredAt: string;
  updatedAt: string;
  researchedAt?: string;
  reviewedAt?: string;
  surfacedAt?: string;
  surfacedCount: number;
  approvedAt?: string;
  generatedAt?: string;
  rejectedAt?: string;
  archivedAt?: string;
  hiddenAt?: string;
  staleAt?: string;
  weakAt?: string;
  surfacedRank?: number;
  researchDepth?: StoryLeadResearchDepth;
  deepVerificationFetchedAt?: string;
  deepVerificationSourceUrl?: string;
  deepVerificationSnippetCount?: number;
  deepVerificationScore?: number;
  supersededByLeadId?: string;
  upgradedFromLeadId?: string;
  lane: StoryLaneId;
  category: string;
  title: string;
  summary: string;
  leadSummary?: string;
  coreIncident?: string;
  scaryHook?: string;
  whyItSticks?: string;
  incidentDate?: string;
  sourcePublicationDate?: string;
  publicationYear?: string;
  sourceDomain?: string;
  normalizedLocationKey?: string;
  entityFingerprints?: string[];
  summaryQualityScore?: number;
  narrativeSentenceCount?: number;
  summaryBuiltFrom?: string[];
  mediaOnly?: boolean;
  storyQualityGatePassed?: boolean;
  confidenceScore?: number;
  evidenceSnippets?: string[];
  channelFitScore?: number;
  channelFitSignals?: string[];
  passReasons?: string[];
  rejectedReason?: string;
  whyDisturbing: string;
  whySelected: string[];
  documentationSummary: string;
  realAssetSummary: string;
  providerMatchCount: number;
  actualCaseImageCount: number;
  documentAssetCount: number;
  newspaperAssetCount: number;
  officialReportCount: number;
  sourceDiversityCount: number;
  rightsClearedAssetCount: number;
  evidenceBundleStrength: number;
  actualCaseCoverageRatio: number;
  documentationStrengthScore: number;
  realVisualAvailabilityScore: number;
  sourceRichnessScore: number;
  caseSpecificityScore: number;
  providerIds: EvidenceProviderId[];
  sourceReferences: SourceReference[];
  sampleAssets: EvidenceBundleAsset[];
  dedupeKeys: string[];
  sourceQueryTerms: string[];
  lead: StoryLead;
  storySeed: StorySeed;
  approvedCandidateId?: string;
  generatedProjectId?: string;
}

export interface EvidenceBundleAsset {
  id: string;
  provider: EvidenceProviderId;
  providerRecordId?: string;
  title: string;
  caption?: string;
  assetType: EvidenceAssetType;
  classification: EvidenceAssetClassification;
  sourceUrl: string;
  thumbnailUrl?: string;
  remoteUrl?: string;
  query: string;
  searchText?: string;
  license?: string;
  rightsSummary?: string;
  attribution?: string;
  year?: string;
  usableAsVisual: boolean;
  rightsCleared: boolean;
  actualCaseScore: number;
  relevanceScore: number;
  providerPriority: number;
  notes?: string[];
}

export interface EvidenceBundleMetrics {
  providerMatchCount: number;
  actualCaseImageCount: number;
  documentAssetCount: number;
  newspaperAssetCount: number;
  officialReportCount: number;
  sourceDiversityCount: number;
  rightsClearedAssetCount: number;
  evidenceBundleStrength: number;
  actualCaseCoverageRatio: number;
}

export interface EvidenceBundle {
  generatedAt: string;
  lead: StoryLead;
  summary: string;
  providersUsed: EvidenceProviderId[];
  assets: EvidenceBundleAsset[];
  metrics: EvidenceBundleMetrics;
}

export interface ProviderAvailabilityStatus {
  enabled: boolean;
  ready: boolean;
  configured: boolean;
  authConfigured?: boolean;
  authMode?: "public" | "token" | "oauth" | "api-key" | "none";
  note?: string;
}

export type DiscoveryProviderRole = "collector-grade" | "collector-support" | "enrichment-only" | "stubbed";

export interface DiscoveryProviderHealthStatus extends ProviderAvailabilityStatus {
  role: DiscoveryProviderRole;
  reachable?: boolean;
  usableForStoryDiscovery?: boolean;
  probeQuery?: string;
  resultCount?: number;
  usableResultCount?: number;
  narrativeResultCount?: number;
  lastCheckedAt?: string;
  lastError?: string;
}

export interface ReferenceTrackChoice {
  label: string;
  source?: Exclude<AudioAssetSource, "generated">;
  localPath?: string;
  query?: string;
  titlePattern?: string;
  startSeconds?: number;
  required?: boolean;
}

export interface ReferenceCueChoice {
  label: string;
  localPath?: string;
  query?: string;
  titlePattern?: string;
  offsetMs?: number;
  gain?: number;
  required?: boolean;
}

export interface ReferenceAssetOverride {
  provider?:
    | "library-of-congress"
    | "pexels"
    | "pixabay"
    | "wikimedia-commons"
    | "wikidata"
    | "met-museum"
    | "europeana"
    | "dvids"
    | "ntsb"
    | "faa"
    | "internet-archive"
    | "nara"
    | "openai-image"
    | "generated";
  localPath?: string;
  remoteUrl?: string;
  sourcePageUrl?: string;
  query?: string;
  titlePattern?: string;
  titleIncludes?: string[];
  searchText?: string;
}

export interface ReferenceBeatManifest {
  id: string;
  narrationText: string;
  subtitleText?: string;
  visualQuery: string;
  subjectHints?: string[];
  assetOverride?: ReferenceAssetOverride;
  aiImagePrompt?: string;
  visualMode?: ReferenceVisualMode;
  sfxCue?: ReferenceCueChoice;
  holdPreference?: ReferenceHoldPreference;
}

export interface ReferenceNarrationManifest {
  provider: string;
  voiceName?: string;
  voiceId?: string;
  model?: string;
  strict?: boolean;
  fallbackProviders?: string[];
  settings?: Record<string, string | number | boolean>;
}

export interface ReferenceAudioManifest {
  musicTrack: ReferenceTrackChoice;
  ambienceTrack?: ReferenceTrackChoice;
  musicGain?: number;
  ambienceGain?: number;
  sfxGain?: number;
  duckingRatio?: number;
  allowAutoCues?: boolean;
  allowGeneratedMusicFallback?: boolean;
  allowGeneratedAmbienceFallback?: boolean;
  allowGeneratedCueFallback?: boolean;
}

export interface ReferenceVideoManifest {
  id: string;
  label: string;
  storyId: string;
  introHookTitle: string;
  introHookBody?: string;
  narration: ReferenceNarrationManifest;
  audio: ReferenceAudioManifest;
  beats: ReferenceBeatManifest[];
  notes?: string[];
}

export interface StorySeed {
  id: string;
  lane: StoryLaneId;
  packId?: string;
  title: string;
  hook: string;
  location: string;
  era: string;
  tone: string[];
  overview: string;
  keyFacts: string[];
  notableMoments: string[];
  visualQueries: string[];
  sourceHints: string[];
  sfxHints: string[];
  disallowedTopics: string[];
  tags?: string[];
  musicMood?: MusicMoodId;
  visualStyle?: string;
  sourceList: SourceReference[];
}

export interface StoryPacket {
  storyId: string;
  lane: StoryLaneId;
  packId?: string;
  title: string;
  titleCardSubtitle?: string;
  location: string;
  era: string;
  hook: string;
  overview: string;
  tone: string[];
  keyFacts: string[];
  notableMoments: string[];
  sourceList: SourceReference[];
  visualQueries: string[];
  sfxHints: string[];
  tags: string[];
  musicMood: MusicMoodId;
  visualStyle: string;
}

export interface RiskAssessment {
  approved: boolean;
  reasons: string[];
  warnings: string[];
}

export interface ResearchPack {
  summary: string;
  whyItWorks: string[];
  keyFacts: string[];
  visualBrief: string[];
  sourceList: SourceReference[];
  warnings: string[];
}

export interface ScriptArtifact {
  variant: VariantKind;
  text: string;
  paragraphs: string[];
  sentenceBlocks: string[];
  subtitleBlocks?: string[];
  wordCount: number;
  introHookTitle: string;
  introHookBody?: string;
  referenceManifestId?: string;
  quality: {
    hookStrength: number;
    firstThreeSecondsScore: number;
    pacingScore: number;
    endingStrength: number;
    visualPayoffDensity: number;
    subtitleReadability: number;
    overallScore: number;
    weakLineFlags: string[];
  };
}

export interface CandidateScriptPreview {
  text: string;
  wordCount: number;
  introHookTitle: string;
  introHookBody?: string;
  hookStrength: number;
  firstThreeSecondsScore: number;
  pacingScore: number;
  endingStrength: number;
  visualPayoffDensity: number;
  subtitleReadability: number;
  overallScore: number;
  bannedFillerCount?: number;
  missingContextFlags?: string[];
  weakLineFlags: string[];
}

export interface CandidateBeatPreview {
  id: string;
  beatType: CandidateBeatType;
  spokenLine: string;
  subtitleLine: string;
  subject: string;
  entityOrObject?: string;
  location?: string;
  mood: string;
  visualTarget: string;
  visualMode: "real" | "real-first" | "ai-if-needed";
  sfxTarget?: string;
  holdMs: number;
  priority: number;
  isReveal: boolean;
}

export interface CandidateVisualOption extends AssetRecord {
  enabled: boolean;
  previewReason?: string;
  editorialDescription?: string;
  placementHint?: string;
  userProvided?: boolean;
}

export interface CandidateMusicSuggestion {
  selectionKey?: string;
  label: string;
  source: Exclude<AudioAssetSource, "generated">;
  reason: string;
  fileName?: string;
  query?: string;
  startSeconds?: number;
  localPath?: string;
  previewPath?: string;
}

export interface CandidateCueSuggestion {
  label: string;
  source: Exclude<AudioAssetSource, "generated">;
  reason: string;
  localPath?: string;
  previewPath?: string;
}

export interface CandidateAudioPlan {
  musicMood: MusicMoodId;
  selectedMusicKey?: string;
  selectedMusicLabel?: string;
  suggestedMusic: CandidateMusicSuggestion[];
  selectedCueLabels: string[];
  cueCategories: string[];
  cueSuggestions: CandidateCueSuggestion[];
}

export interface GenerationControls {
  enableAiImages?: boolean;
  aiImageMaxCount?: number;
  aiImageQuality?: string;
  useConfiguredAiNarration?: boolean;
  includeSubscribeOverlay?: boolean;
}

export interface SubtitleCue {
  startMs: number;
  endMs: number;
  text: string;
}

export interface SubtitleCueGroup {
  sourceText: string;
  startMs: number;
  endMs: number;
  cues: SubtitleCue[];
}

export interface SubtitleProfile {
  fontName: string;
  fontSize: number;
  maxCharsPerLine: number;
  maxLines: number;
  marginL: number;
  marginR: number;
  marginV: number;
  readabilityScore: number;
}

export interface NarrationArtifact {
  intendedProvider?: string;
  intendedVoiceName?: string;
  intendedVoiceId?: string;
  intendedModel?: string;
  intendedSettings?: Record<string, string | number | boolean>;
  source: "reused" | "generated";
  cacheKey?: string;
  generationReason?: string;
  characterCount?: number;
  provider: string;
  voiceName?: string;
  voiceId?: string;
  model?: string;
  fallbackUsed: boolean;
  fallbackFrom?: string;
  fallbackReason?: string;
  requestedVoiceHonored?: boolean;
  attempts: Array<{
    provider: string;
    voiceName?: string;
    model?: string;
    succeeded: boolean;
    reason?: string;
  }>;
  settings?: Record<string, string | number | boolean>;
  cacheHit?: boolean;
  generationCount?: number;
  audioPath: string;
  durationSeconds: number;
  subtitlesSrtPath: string;
  subtitlesVttPath: string;
  subtitlesAssPath?: string;
  subtitleProfile?: SubtitleProfile;
  subtitleAlignmentMode?: string;
  cues: SubtitleCue[];
  cueGroups?: SubtitleCueGroup[];
}

export interface AssetRecord {
  id: string;
  provider:
    | "library-of-congress"
    | "pexels"
    | "pixabay"
    | "wikimedia-commons"
    | "wikidata"
    | "met-museum"
    | "europeana"
    | "dvids"
    | "ntsb"
    | "faa"
    | "internet-archive"
    | "nara"
    | "openai-image"
    | "generated"
    | "local-upload";
  title: string;
  localPath: string;
  preparedPath?: string;
  remoteUrl: string;
  thumbnailUrl?: string;
  sourcePageUrl: string;
  license: string;
  rightsSummary?: string;
  attribution?: string;
  query: string;
  searchText?: string;
  usable?: boolean;
  beatIds?: string[];
  subjectHints?: string[];
  referenceLockedBeatId?: string;
  visualRole?: "entity" | "place" | "object" | "archive" | "interior" | "exterior" | "military" | "folklore-art" | "ai-entity";
  coverageType?: VisualCoverageType;
  mediaKind?: MediaKind;
  visualPurpose?: VisualPurpose;
  topicKey?: string;
  generationReason?: string;
  matchedHint?: string;
  assetType?: EvidenceAssetType;
  evidenceClassification?: EvidenceAssetClassification;
  providerRecordId?: string;
  providerPriority?: number;
  sourceImageUrl?: string;
  editorialNotes?: string;
  manualBeatTag?: string;
  confirmedRelevant?: boolean;
  creditLicenseNote?: string;
  sortOrder?: number;
  allowRepeat?: boolean;
  requiredUse?: boolean;
  selectedByEditor?: boolean;
}

export interface CandidateAiImageTarget {
  beatId: string;
  beatText: string;
  priority: number;
  visualPurpose: VisualPurpose;
  topicKey: string;
  matchedHint?: string;
  coveredByRealAssetIds: string[];
  coveredByRealAsset: boolean;
  bestRealScore: number;
  shouldGenerateAi: boolean;
  generationReason: string;
}

export interface CandidateAiImagePlan {
  maxAiImages: number;
  minimumNeededCount: number;
  selectedTargetCount: number;
  realCoveredBeatCount: number;
  uncoveredBeatCount: number;
  selectedHintCount: number;
  planSummary: string;
  targets: CandidateAiImageTarget[];
}

export interface Scene {
  id: string;
  kind: "card" | "image";
  variant: VariantKind;
  durationSeconds: number;
  narrationText: string;
  startMs?: number;
  endMs?: number;
  assetId?: string;
  beatIds?: string[];
  overlayTitle?: string;
  overlayBody?: string;
  overlayStyle?: "label" | "intro";
}

export interface SoundCue {
  id: string;
  label: string;
  startMs: number;
  durationMs: number;
  filePath: string;
  source: AudioAssetSource;
  gain: number;
}

export interface AudioLevelStats {
  meanVolumeDb: number;
  maxVolumeDb: number;
}

export interface SoundMixSettings {
  narrationGain: number;
  musicGain: number;
  ambienceGain: number;
  sfxGain: number;
  duckingThreshold: number;
  duckingRatio: number;
  duckingAttackMs: number;
  duckingReleaseMs: number;
  musicTargetMeanDb: number;
  musicTargetMaxDb: number;
  ambienceTargetMeanDb: number;
  ambienceTargetMaxDb: number;
  sfxTargetMeanDb: number;
  sfxTargetMaxDb: number;
}

export interface SoundDesignArtifact {
  musicPath: string;
  ambiencePath: string;
  mixedPath: string;
  audioManifestPath?: string;
  sfxEnabled: boolean;
  sfxDisabledReason?: string;
  cuePlanningSkipped?: boolean;
  musicSource: AudioAssetSource;
  musicTrackLabel: string;
  musicTrackPath?: string;
  musicSelectionReason?: string;
  ambienceSource: AudioAssetSource;
  ambienceTrackLabel: string;
  ambienceTrackPath?: string;
  ambienceSelectionReason?: string;
  settings: SoundMixSettings;
  analysis: {
    narration: AudioLevelStats;
    music: AudioLevelStats;
    ambience: AudioLevelStats;
    mixed: AudioLevelStats;
    residualBed: AudioLevelStats;
    cues: Array<{
      label: string;
      source: AudioAssetSource;
      levels: AudioLevelStats;
    }>;
  };
  requestedCueLabels?: string[];
  unmatchedCueLabels?: string[];
  rejectedCueDiagnostics?: Array<{
    label: string;
    reason: string;
    source?: AudioAssetSource;
    candidatePath?: string;
  }>;
  cueFallbackUsed?: boolean;
  cues: SoundCue[];
}

export interface RenderArtifact {
  variant: VariantKind;
  videoPath: string;
  posterPath: string;
  width: number;
  height: number;
  durationSeconds: number;
  durationDiagnostics?: {
    narrationDurationSeconds: number;
    mixedAudioDurationSeconds: number;
    subtitleEndSeconds: number;
    visualPlanDurationSeconds: number;
    targetDurationSeconds: number;
    tailPaddingSeconds: number;
    finalRenderDurationSeconds: number;
    durationSafe: boolean;
    warning?: string;
  };
  audioLevels?: AudioLevelStats;
  subscribeOverlay?: {
    enabled: boolean;
    applied: boolean;
    sourcePath?: string;
    projectAssetPath?: string;
    startSeconds?: number;
    durationSeconds?: number;
    width?: number;
    topMargin?: number;
    chromaKeyed?: boolean;
    skippedReason?: string;
  };
  titleCard?: {
    titleText: string;
    titleLines: string[];
    titleLineCount: number;
    titleFontSize: number;
    bodyLines?: string[];
    titleTruncated: boolean;
    fullTitleRendered: boolean;
  };
}

export interface MetadataArtifact {
  title: string;
  titleOptions: string[];
  description: string;
  thumbnailTextIdeas: string[];
  summary: string;
  introHookTitle?: string;
  introHookBody?: string;
  engagement: {
    hookStrength: number;
    firstThreeSecondsScore: number;
    pacingScore: number;
    endingStrength: number;
    visualPayoffDensity: number;
    subtitleReadability: number;
    overallScore: number;
  };
}

export interface OutputPackage {
  zipPath: string;
  createdAt: string;
  downloadFileName?: string;
  videoFileName?: string;
}

export interface QualityGateReport {
  runMode: RunMode;
  threshold: number;
  passed: boolean;
  overallScore: number;
  hookStrength: number;
  firstThreeSecondsScore: number;
  pacingTensionScore: number;
  endingStrength: number;
  visualCoverageScore: number;
  literalVisualMatchScore: number;
  audioCoverageScore: number;
  subtitleReadabilityScore: number;
  introFitScore: number;
  duplicateAssetRiskScore: number;
  weakPoints: string[];
  notes: string[];
}

export interface UsageMetrics {
  runMode: RunMode;
  aiImageCount: number;
  aiImageGeneratedCount: number;
  aiImageCacheHitCount: number;
  estimatedAiImageCount: number;
  aiImageRunState?: "disabled" | "reused" | "generated" | "skipped";
  narrationGenerationCount: number;
  narrationCacheHitCount: number;
  estimatedNarrationNeeded: boolean;
  storyPrepPath?: "cheap" | "balanced" | "openai";
  narrationSource?: "reused" | "generated";
  narrationCacheKey?: string;
  narrationReason?: string;
  narrationCharacterCount?: number;
  paidNarrationUsed?: boolean;
}

export interface ProjectValidationReport {
  generatedFromApprovedOnly: boolean;
  fullTitleRendered: boolean;
  titleTruncated: boolean;
  titleLineCount: number;
  requestedVoiceHonored: boolean;
  subtitleAlignmentMode: string;
  aiImageCount: number;
  aiImageWithinCap: boolean;
  cueFallbackUsed: boolean;
  lowQualityCueRejectedCount: number;
  narrationDurationSeconds: number;
  subtitleEndSeconds: number;
  visualPlanDurationSeconds: number;
  targetRenderDurationSeconds: number;
  finalRenderDurationSeconds: number;
  renderDurationSafe: boolean;
  visualBeatPlanSummary: string[];
  selectedImageCount: number;
  selectedImagesUsedCount: number;
  skippedSelectedImageIds: string[];
  repeatImageIds: string[];
  holdDurationsSummary: string[];
  bannedFillerCount: number;
  missingContextFlagCount: number;
  missingContextFlags: string[];
  finalAssetManifestComplete: boolean;
}

export interface NarratorDiagnostics {
  intendedProvider: string;
  configuredProvider?: string;
  effectiveProvider?: string;
  narrationCostMode?: "no-cost-local" | "paid-enabled";
  productionReady: boolean;
  elevenLabsKeyLoaded: boolean;
  elevenLabsVoiceIdConfigured?: string;
  elevenLabsVoiceIdFoundForAccount: boolean;
  resolvedVoiceDisplayName?: string;
  checkedAt: string;
  error?: string;
}

export interface ProjectBuildSnapshot {
  backendBuildId: string;
  backendBuildTimestamp: string;
  backendCommitHash: string;
  appVersion: string;
  configProfile: string;
  narrationProvider: string;
  aiImageMode: "off" | "hybrid" | "aggressive";
}

export interface StoryCandidate {
  id: string;
  storyId: string;
  storyLeadId?: string;
  storySeed?: StorySeed;
  manualProject?: boolean;
  canonicalStoryKey?: string;
  sourceFingerprint?: string;
  discoveredAt: string;
  updatedAt: string;
  preparedAt?: string;
  prepBatchId?: string;
  state: CandidateState;
  lane: StoryLaneId;
  packId?: string;
  title: string;
  titleCardSubtitle?: string;
  hook: string;
  location: string;
  era: string;
  summary: string;
  tags: string[];
  spookyScore: number;
  hookScore: number;
  sourceConfidenceScore: number;
  visualCoverageScore: number;
  diversityScore: number;
  documentationStrengthScore?: number;
  realVisualAvailabilityScore?: number;
  sourceRichnessScore?: number;
  caseSpecificityScore?: number;
  providerMatchCount?: number;
  actualCaseImageCount?: number;
  documentAssetCount?: number;
  newspaperAssetCount?: number;
  officialReportCount?: number;
  sourceDiversityCount?: number;
  rightsClearedAssetCount?: number;
  evidenceBundleStrength?: number;
  actualCaseCoverageRatio?: number;
  totalScore: number;
  sourceCount: number;
  sensitivityFlags: string[];
  estimatedVisualStyle: string;
  estimatedMoodMusicType: MusicMoodId;
  whySelected: string[];
  sourceOrigin: string;
  sourceFamily: string;
  storyType: string;
  prepMode: "prep";
  prepStatus: "ready" | "needs-review";
  prepVersion?: string;
  readyForGeneration: boolean;
  scriptPreview?: CandidateScriptPreview;
  beatOutline?: CandidateBeatPreview[];
  prepNotes?: string[];
  editorialScriptText?: string;
  editorialScriptManual?: boolean;
  editorialTitleManual?: boolean;
  editorialAiHints?: string[];
  editorialAiImageCount?: number;
  includeSubscribeOverlay?: boolean;
  approvedAt?: string;
  visualOptions?: CandidateVisualOption[];
  editorialAudioPlan?: CandidateAudioPlan;
  aiImagePlan?: CandidateAiImagePlan;
  evidenceBundle?: EvidenceBundle;
  generatedProjectId?: string;
}

export interface CandidatePrepStatus {
  prepVersion: string;
  latestPreparedAt?: string;
  latestPrepBatchId?: string;
  currentPassCount: number;
  unapprovedCount: number;
  approvedCount: number;
  generatedCount: number;
  rejectedCount: number;
  archivedCount: number;
  totalCount: number;
  unseenStoryCount: number;
  availableTargetCount: number;
  lastAction?: "bootstrap" | "top-up" | "reprepare";
  lastActionAt?: string;
  lastActionSummary?: string;
  lastTopUpAt?: string;
  lastTopUpAddedCount?: number;
  lastTopUpSkippedReason?: string;
  lastReprepareAt?: string;
}

export interface StoryLeadDiscoveryStatus {
  discoveryVersion: string;
  latestDiscoveredAt?: string;
  latestSurfacedAt?: string;
  lastRawLeadCount: number;
  surfacedCount: number;
  approvedCount: number;
  generatedCount: number;
  rejectedCount: number;
  archivedCount: number;
  hiddenCount: number;
  totalCount: number;
  unseenCount: number;
  discoveredCount?: number;
  researchedCount?: number;
  reviewedCount?: number;
  duplicateCount?: number;
  staleCount?: number;
  weakCount?: number;
  supersededCount?: number;
  bankedStrongUnsurfacedCount?: number;
  surfacedTargetCount: number;
  lastAction?: "bootstrap" | "find" | "top-up" | "refresh-surfaced" | "migrate";
  lastActionType?: "remote-search" | "ledger-only" | "maintenance";
  lastActionAt?: string;
  lastActionSummary?: string;
  lastActionDetails?: string[];
  lastFindAt?: string;
  lastFindRawCount?: number;
  lastFindNewCount?: number;
  lastFindQueryCount?: number;
  lastFindAcceptedProviderNativeCount?: number;
  lastFindWeakRejectedCount?: number;
  lastFindDuplicateRejectedCount?: number;
  lastFindCacheHitCount?: number;
  lastFindTriageRejectedCount?: number;
  lastFindDeepVerificationRejectedCount?: number;
  lastFindResultsInspectedCount?: number;
  lastFindNarrativeCandidateCount?: number;
  lastFindOffThemeRejectedCount?: number;
  lastFindTooRecentRejectedCount?: number;
  lastFindTooRoutineRejectedCount?: number;
  lastFindStopReason?: string;
  lastFindQueryPacks?: string[];
  lastFindSearchCallBudget?: number;
  lastFindResultsPerSearch?: number;
  lastFindStrongCandidateTarget?: number;
  lastFindCachePolicy?: "allow-cache" | "force-fresh";
  lastFindRemoteSearchCallCount?: number;
  lastFindYouSearchCallCount?: number;
  lastFindDeepFetchCount?: number;
  lastFindEstimatedSearchCostUsd?: number;
  lastFindUsedCacheOnly?: boolean;
  lastFindExecutionMode?: "manual" | "background";
  lastTopUpAt?: string;
  lastTopUpAddedCount?: number;
  lastTopUpReplacedCount?: number;
  lastTopUpSkippedReason?: string;
  lastRefreshAt?: string;
  lastRefreshChangedCount?: number;
  lastHiddenWeakCount?: number;
  searchUsageSessionStartedAt?: string;
  sessionRemoteSearchCallCount?: number;
  sessionYouSearchCallCount?: number;
  sessionDeepFetchCount?: number;
  sessionEstimatedSearchCostUsd?: number;
  recordedRemoteSearchCallCount?: number;
  recordedYouSearchCallCount?: number;
  recordedDeepFetchCount?: number;
  recordedEstimatedSearchCostUsd?: number;
  recordedManualRemoteSearchCallCount?: number;
  recordedBackgroundRemoteSearchCallCount?: number;
  recordedManualEstimatedSearchCostUsd?: number;
  recordedBackgroundEstimatedSearchCostUsd?: number;
  backgroundCollectionDay?: string;
  backgroundCollectionDayRemoteSearchCallCount?: number;
  backgroundCollectionDayEstimatedSearchCostUsd?: number;
  estimatedRemainingSearchCreditsUsd?: number;
  searchCostEstimateNote?: string;
  exactYouCreditBalanceAvailable?: false;
}

export interface PipelineStep {
  id: PipelineStepId;
  label: string;
  status: PipelineStepStatus;
  updatedAt: string;
  detail?: string;
}

export interface ProjectRecord {
  id: string;
  createdAt: string;
  updatedAt: string;
  status: ProjectStatus;
  reviewStatus: ReviewStatus;
  lane: StoryLaneId;
  title: string;
  summary: string;
  seedId: string;
  candidateId?: string;
  runMode?: RunMode;
  generationControls?: GenerationControls;
  referenceMode?: boolean;
  referenceManifestId?: string;
  referenceManifestLabel?: string;
  storyPacket?: StoryPacket;
  riskAssessment?: RiskAssessment;
  researchPack?: ResearchPack;
  scripts: Partial<Record<VariantKind, ScriptArtifact>>;
  narration: Partial<Record<VariantKind, NarrationArtifact>>;
  assets: AssetRecord[];
  scenes: Partial<Record<VariantKind, Scene[]>>;
  soundDesign: Partial<Record<VariantKind, SoundDesignArtifact>>;
  renders: Partial<Record<VariantKind, RenderArtifact>>;
  metadata?: MetadataArtifact;
  qualityReport?: QualityGateReport;
  usage?: UsageMetrics;
  sources: SourceReference[];
  pipeline: PipelineStep[];
  logs: string[];
  outputPackage?: OutputPackage;
  buildSnapshot?: ProjectBuildSnapshot;
  validation?: ProjectValidationReport;
  deletedAt?: string;
  deleteReason?: string;
  error?: string;
}

export interface GenerationRequest {
  lane?: StoryLaneId;
  storyId?: string;
  candidateId?: string;
  referenceId?: string;
  mode?: RunMode;
  generationControls?: GenerationControls;
}
