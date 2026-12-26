import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import ffmpegPath from "ffmpeg-static";
import ffprobe from "ffprobe-static";
import type { StorySeed } from "@dark-archive/shared";

const currentFile = fileURLToPath(import.meta.url);
const currentDir = path.dirname(currentFile);

export const repoRoot = path.resolve(currentDir, "../../../");

dotenv.config({ path: path.join(repoRoot, ".env") });

const defaultConfig = JSON.parse(
  readFileSync(path.join(repoRoot, "config", "default.json"), "utf8")
) as {
  port: number;
  mode: "mock" | "hybrid" | "live";
  configProfile: string;
  assetTargetCount: number;
  projectRetentionCount: number;
  storyLeadRawFetchCount: number;
  storyLeadSurfacedTargetCount: number;
  storyLeadDiscoveryCacheHours: number;
  storyLeadPerCollectorTarget: number;
  storyLeadPerLaneTarget: number;
  storyLeadQueryWindow: number;
  storyLeadCollectorConcurrency: number;
  storyLeadRemoteNarrativeFetchLimit: number;
  storyLeadShortlistPerQuery: number;
  storyLeadDeepVerificationLimitPerRun: number;
  storyLeadBackgroundTargetUnsurfacedCount: number;
  storyLeadBackgroundMaxDailySearchCalls: number;
  discoveryMaxSearchCallsPerRun: number;
  discoveryMaxResultsPerSearch: number;
  discoveryMaxStrongCandidatesPerRun: number;
  discoveryEnableAutoMode: boolean;
  discoveryDefaultMaxIncidentYear: number;
  discoverySoftRecentIncidentYear: number;
  discoveryMaxQueryAttemptsPerFamily: number;
  discoveryYouSearchCostPerCallUsd: number;
  discoveryYouStartingCreditsUsd: number;
  storyLeadPreviewAssetCount: number;
  storyLeadMaxPerCategory: number;
  storyLeadMaxPerTopicFamily: number;
  storyLeadMaxTransportSurfaced: number;
  storyLeadMaxPerDiscoveryLane: number;
  storyLeadMaxFallbackSurfaced: number;
  storyLeadDiscoveryModeRawFetchCount: number;
  storyLeadDiscoveryCycleIntervalMs: number;
  storyLeadDiscoveryRecentCycles: number;
  providerSearchTimeoutMs: number;
  storyLeadMinNarrativeSentences: number;
  storyLeadMinSummaryQuality: number;
  storyLeadMinChannelFitScore: number;
  storyLeadStrongChannelFitScore: number;
  storyLeadWeakSurfacedScoreFloor: number;
  storyLeadLedgerPath: string;
  storyLeadDiscoveryCacheDir: string;
  webImportFetchTimeoutMs: number;
  editorMusicLibraryMaxChoices: number;
  musicGain: number;
  ambientGain: number;
  sfxGain: number;
  sfxEnabled: boolean;
  narrationGain: number;
  musicTargetMeanDb: number;
  musicTargetMaxDb: number;
  ambientTargetMeanDb: number;
  ambientTargetMaxDb: number;
  sfxTargetMeanDb: number;
  sfxTargetMaxDb: number;
  duckingThreshold: number;
  duckingRatio: number;
  duckingAttackMs: number;
  duckingReleaseMs: number;
  qualityGateThresholdCheap: number;
  qualityGateThresholdProduction: number;
  scriptPrepMode: "cheap" | "balanced" | "openai";
  defaultNarrationProvider: string;
  defaultFreeLocalNarrationProvider: string;
  narrationRate: number;
  aiImageMode: "off" | "hybrid" | "aggressive";
  aiImageMaxCount: number;
  cheapAiImageMaxCount: number;
  productionAiImageMaxCount: number;
  cheapAiImageQuality: string;
  productionAiImageQuality: string;
  elevenLabsDefaultVoiceName: string;
  elevenLabsModel: string;
  elevenLabsOutputFormat: string;
  elevenLabsStability: number;
  elevenLabsSimilarityBoost: number;
  elevenLabsStyle: number;
  elevenLabsSpeakerBoost: boolean;
  elevenLabsSpeed: number;
  edgeTtsVoice: string;
  edgeTtsOutputFormat: string;
  edgeTtsRate: string;
  edgeTtsPitch: string;
  edgeTtsVolume: string;
  edgeTtsTimeoutMs: number;
  openAiTtsModel: string;
  openAiTtsVoice: string;
  openAiImageModel: string;
  openAiImageQuality: string;
  openAiImageSize: string;
  openAiScriptModel: string;
  openAiTtsInstructions: string;
  oneCoreVoice: string;
  oneCoreRate: string;
  oneCorePitch: string;
  oneCoreVolume: string;
  renderTailPaddingSeconds: number;
  subscribeOverlayEnabled: boolean;
  subscribeOverlaySourcePath: string;
  subscribeOverlayWidth: number;
  subscribeOverlayTopMargin: number;
  subscribeOverlayStartRatio: number;
  subscribeOverlayEndBufferSeconds: number;
  subscribeOverlayMinStartSeconds: number;
  subscribeOverlayChromaColor: string;
  subscribeOverlayChromaSimilarity: number;
  subscribeOverlayChromaBlend: number;
  introDisplaySeconds: number;
  introMaxTitleChars: number;
  introMaxBodyChars: number;
  subtitleFontName: string;
  subtitleFontSize: number;
  subtitleMarginSide: number;
  subtitleMarginV: number;
  subtitleMaxCharsPerLine: number;
  subtitleMaxLines: number;
  remoteAudioCacheDir: string;
  narrationCacheDir: string;
  aiImageCacheDir: string;
  evidenceBundleCacheDir: string;
  candidatePreviewsDir: string;
  uploadedImagesDir: string;
  uploadedVideosDir: string;
  defaultMusicDir: string;
  defaultSfxDir: string;
  providerLocEnabled: boolean;
  providerYouEnabled: boolean;
  providerWikimediaEnabled: boolean;
  providerEuropeanaEnabled: boolean;
  providerTroveEnabled: boolean;
  providerPexelsEnabled: boolean;
  providerPixabayEnabled: boolean;
  providerDvidsEnabled: boolean;
  providerNtsbEnabled: boolean;
  providerFaaEnabled: boolean;
  providerInternetArchiveEnabled: boolean;
  providerOpenverseEnabled: boolean;
  providerFreesoundEnabled: boolean;
  providerNaraEnabled: boolean;
  cacheDir: string;
  projectsDir: string;
};
const packageJson = JSON.parse(readFileSync(path.join(repoRoot, "package.json"), "utf8")) as { version: string };
const envFlag = (name: string, fallback: boolean): boolean => {
  const value = process.env[name];
  if (value === undefined) {
    return fallback;
  }

  return !["0", "false", "off", "no"].includes(value.toLowerCase());
};
const resolveDataScopedPath = (overrideEnvValue: string | undefined, defaultRelativePath: string): string => {
  if (overrideEnvValue?.trim()) {
    return path.resolve(overrideEnvValue);
  }

  const normalizedDefault = defaultRelativePath.replace(/\\/g, "/");
  if (normalizedDefault === "data") {
    return dataDir;
  }
  if (normalizedDefault.startsWith("data/")) {
    return path.join(dataDir, normalizedDefault.slice("data/".length));
  }

  return path.join(repoRoot, defaultRelativePath);
};
const resolveRepoScopedPath = (overrideEnvValue: string | undefined, defaultRelativePath: string): string => {
  const value = overrideEnvValue?.trim() || defaultRelativePath;
  return path.isAbsolute(value) ? path.resolve(value) : path.join(repoRoot, value);
};
const scriptPrepMode = (() => {
  const explicit = (process.env.SCRIPT_PREP_MODE ?? "").trim().toLowerCase();
  if (explicit === "cheap" || explicit === "balanced" || explicit === "openai") {
    return explicit;
  }

  if (process.env.OPENAI_SCRIPT_PREP_ENABLED !== undefined) {
    return envFlag("OPENAI_SCRIPT_PREP_ENABLED", false) ? "openai" : "cheap";
  }

  return defaultConfig.scriptPrepMode;
})();
const sfxEnabled = envFlag("SFX_ENABLED", defaultConfig.sfxEnabled);
const subscribeOverlayEnabled = envFlag("SUBSCRIBE_OVERLAY_ENABLED", defaultConfig.subscribeOverlayEnabled);
const enableAiImages = (process.env.ENABLE_AI_IMAGES ?? "false").toLowerCase() === "true";
const allowPaidNarration = (process.env.ALLOW_PAID_NARRATION ?? "false").toLowerCase() === "true";
const configuredNarrationProvider = process.env.NARRATION_PROVIDER ?? defaultConfig.defaultNarrationProvider;
const freeLocalNarrationProvider = process.env.FREE_LOCAL_NARRATION_PROVIDER ?? defaultConfig.defaultFreeLocalNarrationProvider;
const effectiveNarrationProvider =
  !allowPaidNarration && ["elevenlabs", "openai"].includes(configuredNarrationProvider)
    ? freeLocalNarrationProvider
    : configuredNarrationProvider;
const narrationCostMode = allowPaidNarration ? "paid-enabled" : "no-cost-local";

const loadSeedStories = (): StorySeed[] => {
  const legacyPath = path.join(repoRoot, "config", "seed-stories.json");
  const storyPacksDir = path.join(repoRoot, "config", "story-packs");
  const stories: StorySeed[] = existsSync(legacyPath)
    ? (JSON.parse(readFileSync(legacyPath, "utf8")) as StorySeed[])
    : [];

  if (existsSync(storyPacksDir)) {
    const packFiles = readdirSync(storyPacksDir)
      .filter((fileName) => fileName.toLowerCase().endsWith(".json"))
      .sort((left, right) => left.localeCompare(right));

    for (const fileName of packFiles) {
      const filePath = path.join(storyPacksDir, fileName);
      const packStories = JSON.parse(readFileSync(filePath, "utf8")) as StorySeed[];
      stories.push(...packStories);
    }
  }

  return stories;
};

const seedStories = loadSeedStories();

const chooseFont = (): string => {
  if (process.env.FONT_FILE && existsSync(process.env.FONT_FILE)) {
    return process.env.FONT_FILE;
  }

  const candidates = [
    "C:/Windows/Fonts/georgiab.ttf",
    "C:/Windows/Fonts/georgia.ttf",
    "C:/Windows/Fonts/timesbd.ttf",
    "C:/Windows/Fonts/arial.ttf",
    "C:/Windows/Fonts/times.ttf"
  ];

  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0];
};

const dataDir = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(repoRoot, "data");
const projectsDir = resolveDataScopedPath(process.env.PROJECTS_DIR, defaultConfig.projectsDir);
const cacheDir = resolveDataScopedPath(process.env.CACHE_DIR, defaultConfig.cacheDir);
const remoteAudioCacheDir = resolveDataScopedPath(process.env.REMOTE_AUDIO_CACHE_DIR, defaultConfig.remoteAudioCacheDir);
const narrationCacheDir = resolveDataScopedPath(process.env.NARRATION_CACHE_DIR, defaultConfig.narrationCacheDir);
const aiImageCacheDir = resolveDataScopedPath(process.env.AI_IMAGE_CACHE_DIR, defaultConfig.aiImageCacheDir);
const candidateQueuePath = path.join(dataDir, "candidate-queue.json");
const storyLeadLedgerPath = resolveDataScopedPath(process.env.STORY_LEAD_LEDGER_PATH, defaultConfig.storyLeadLedgerPath);
const storyLeadDiscoveryCacheDir = resolveDataScopedPath(
  process.env.STORY_LEAD_DISCOVERY_CACHE_DIR,
  defaultConfig.storyLeadDiscoveryCacheDir
);
const evidenceBundleCacheDir = resolveDataScopedPath(process.env.EVIDENCE_BUNDLE_CACHE_DIR, defaultConfig.evidenceBundleCacheDir);
const candidatePreviewsDir = resolveDataScopedPath(process.env.CANDIDATE_PREVIEWS_DIR, defaultConfig.candidatePreviewsDir);
const uploadedImagesDir = resolveDataScopedPath(process.env.UPLOADED_IMAGES_DIR, defaultConfig.uploadedImagesDir);
const uploadedVideosDir = resolveDataScopedPath(process.env.UPLOADED_VIDEOS_DIR, defaultConfig.uploadedVideosDir);
const musicDir = resolveDataScopedPath(process.env.MUSIC_DIR, defaultConfig.defaultMusicDir);
const sfxDir = resolveDataScopedPath(process.env.SFX_DIR, defaultConfig.defaultSfxDir);
const referenceVideosDir = path.join(repoRoot, "config", "reference-videos");
const subscribeOverlaySourcePath = resolveRepoScopedPath(
  process.env.SUBSCRIBE_OVERLAY_SOURCE_PATH,
  defaultConfig.subscribeOverlaySourcePath
);
const pexelsApiKey = process.env.PEXELS_API_KEY ?? process.env.PEXELS_KEY ?? "";
const pixabayApiKey = process.env.PIXABAY_API_KEY ?? process.env.PIXABAY_KEY ?? "";
const europeanaApiKey = process.env.EUROPEANA_API_KEY ?? process.env.EUROPEANA_WSKEY ?? "";
const dvidsApiKey = process.env.DVIDS_API_KEY ?? process.env.DVIDS_KEY ?? "";
const freesoundApiKey = process.env.FREESOUND_API_KEY ?? "";
const naraApiKey = process.env.NARA_API_KEY ?? "";
const youApiKey = process.env.YOU_API_KEY ?? "";
const wikimediaClientId = process.env.WIKIMEDIA_CLIENT_ID ?? "";
const wikimediaClientSecret = process.env.WIKIMEDIA_CLIENT_SECRET ?? "";
const wikimediaAccessToken = process.env.WIKIMEDIA_ACCESS_TOKEN ?? process.env.WIKIMEDIA_TOKEN ?? "";
const wikimediaCallbackUrl = process.env.WIKIMEDIA_CALLBACK_URL ?? "";
const providerLocEnabled = envFlag("PROVIDER_LOC_ENABLED", defaultConfig.providerLocEnabled);
const providerYouEnabled = envFlag("PROVIDER_YOU_ENABLED", defaultConfig.providerYouEnabled);
const providerWikimediaEnabled = envFlag("PROVIDER_WIKIMEDIA_ENABLED", defaultConfig.providerWikimediaEnabled);
const providerEuropeanaEnabled = envFlag("PROVIDER_EUROPEANA_ENABLED", defaultConfig.providerEuropeanaEnabled);
const providerTroveEnabled = envFlag("PROVIDER_TROVE_ENABLED", defaultConfig.providerTroveEnabled);
const providerPexelsEnabled = envFlag("PROVIDER_PEXELS_ENABLED", defaultConfig.providerPexelsEnabled);
const providerPixabayEnabled = envFlag("PROVIDER_PIXABAY_ENABLED", defaultConfig.providerPixabayEnabled);
const providerDvidsEnabled = envFlag("PROVIDER_DVIDS_ENABLED", defaultConfig.providerDvidsEnabled);
const providerNtsbEnabled = envFlag("PROVIDER_NTSB_ENABLED", defaultConfig.providerNtsbEnabled);
const providerFaaEnabled = envFlag("PROVIDER_FAA_ENABLED", defaultConfig.providerFaaEnabled);
const providerInternetArchiveEnabled = envFlag("PROVIDER_INTERNET_ARCHIVE_ENABLED", defaultConfig.providerInternetArchiveEnabled);
const providerOpenverseEnabled = envFlag("PROVIDER_OPENVERSE_ENABLED", defaultConfig.providerOpenverseEnabled);
const providerFreesoundEnabled = envFlag("PROVIDER_FREESOUND_ENABLED", defaultConfig.providerFreesoundEnabled);
const providerNaraEnabled = envFlag("PROVIDER_NARA_ENABLED", defaultConfig.providerNaraEnabled);

[dataDir, projectsDir, cacheDir, storyLeadDiscoveryCacheDir, evidenceBundleCacheDir, candidatePreviewsDir, uploadedImagesDir, uploadedVideosDir, remoteAudioCacheDir, narrationCacheDir, aiImageCacheDir, musicDir, sfxDir, referenceVideosDir].forEach((directory) => {
  mkdirSync(directory, { recursive: true });
});

if (!ffmpegPath) {
  throw new Error("ffmpeg-static did not provide a binary path.");
}

export const appConfig = {
  appVersion: packageJson.version,
  port: Number(process.env.PORT ?? defaultConfig.port),
  mode: (process.env.APP_MODE as "mock" | "hybrid" | "live" | undefined) ?? defaultConfig.mode,
  configProfile: process.env.CONFIG_PROFILE ?? defaultConfig.configProfile,
  repoRoot,
  dataDir,
  projectsDir,
  cacheDir,
  storyLeadLedgerPath,
  storyLeadDiscoveryCacheDir,
  evidenceBundleCacheDir,
  candidatePreviewsDir,
  uploadedImagesDir,
  uploadedVideosDir,
  remoteAudioCacheDir,
  narrationCacheDir,
  aiImageCacheDir,
  candidateQueuePath,
  musicDir,
  sfxDir,
  referenceVideosDir,
  fontFile: chooseFont(),
  ffmpegPath: String(ffmpegPath),
  ffprobePath: ffprobe.path,
  assetTargetCount: defaultConfig.assetTargetCount,
  projectRetentionCount: Number(process.env.PROJECT_RETENTION_COUNT ?? defaultConfig.projectRetentionCount),
  storyLeadRawFetchCount: Number(process.env.STORY_LEAD_RAW_FETCH_COUNT ?? defaultConfig.storyLeadRawFetchCount),
  storyLeadSurfacedTargetCount: Number(process.env.STORY_LEAD_SURFACED_TARGET_COUNT ?? defaultConfig.storyLeadSurfacedTargetCount),
  storyLeadDiscoveryCacheHours: Number(
    process.env.STORY_LEAD_DISCOVERY_CACHE_HOURS ?? defaultConfig.storyLeadDiscoveryCacheHours
  ),
  storyLeadPerCollectorTarget: Number(process.env.STORY_LEAD_PER_COLLECTOR_TARGET ?? defaultConfig.storyLeadPerCollectorTarget),
  storyLeadPerLaneTarget: Number(process.env.STORY_LEAD_PER_LANE_TARGET ?? defaultConfig.storyLeadPerLaneTarget),
  storyLeadQueryWindow: Number(process.env.STORY_LEAD_QUERY_WINDOW ?? defaultConfig.storyLeadQueryWindow),
  storyLeadCollectorConcurrency: Number(process.env.STORY_LEAD_COLLECTOR_CONCURRENCY ?? defaultConfig.storyLeadCollectorConcurrency),
  storyLeadRemoteNarrativeFetchLimit: Number(
    process.env.STORY_LEAD_REMOTE_NARRATIVE_FETCH_LIMIT ?? defaultConfig.storyLeadRemoteNarrativeFetchLimit
  ),
  storyLeadShortlistPerQuery: Number(
    process.env.STORY_LEAD_SHORTLIST_PER_QUERY ?? defaultConfig.storyLeadShortlistPerQuery
  ),
  storyLeadDeepVerificationLimitPerRun: Number(
    process.env.STORY_LEAD_DEEP_VERIFICATION_LIMIT_PER_RUN ?? defaultConfig.storyLeadDeepVerificationLimitPerRun
  ),
  storyLeadBackgroundTargetUnsurfacedCount: Number(
    process.env.STORY_LEAD_BACKGROUND_TARGET_UNSURFACED_COUNT ?? defaultConfig.storyLeadBackgroundTargetUnsurfacedCount
  ),
  storyLeadBackgroundMaxDailySearchCalls: Number(
    process.env.STORY_LEAD_BACKGROUND_MAX_DAILY_SEARCH_CALLS ?? defaultConfig.storyLeadBackgroundMaxDailySearchCalls
  ),
  discoveryMaxSearchCallsPerRun: Number(
    process.env.DISCOVERY_MAX_SEARCH_CALLS_PER_RUN ?? defaultConfig.discoveryMaxSearchCallsPerRun
  ),
  discoveryMaxResultsPerSearch: Number(
    process.env.DISCOVERY_MAX_RESULTS_PER_SEARCH ?? defaultConfig.discoveryMaxResultsPerSearch
  ),
  discoveryMaxStrongCandidatesPerRun: Number(
    process.env.DISCOVERY_MAX_STRONG_CANDIDATES_PER_RUN ?? defaultConfig.discoveryMaxStrongCandidatesPerRun
  ),
  discoveryEnableAutoMode: envFlag("DISCOVERY_ENABLE_AUTO_MODE", defaultConfig.discoveryEnableAutoMode),
  discoveryDefaultMaxIncidentYear: Number(
    process.env.DISCOVERY_DEFAULT_MAX_INCIDENT_YEAR ?? defaultConfig.discoveryDefaultMaxIncidentYear
  ),
  discoverySoftRecentIncidentYear: Number(
    process.env.DISCOVERY_SOFT_RECENT_INCIDENT_YEAR ?? defaultConfig.discoverySoftRecentIncidentYear
  ),
  discoveryMaxQueryAttemptsPerFamily: Number(
    process.env.DISCOVERY_MAX_QUERY_ATTEMPTS_PER_FAMILY ?? defaultConfig.discoveryMaxQueryAttemptsPerFamily
  ),
  discoveryYouSearchCostPerCallUsd: Number(
    process.env.DISCOVERY_YOU_SEARCH_COST_PER_CALL_USD ?? defaultConfig.discoveryYouSearchCostPerCallUsd
  ),
  discoveryYouStartingCreditsUsd: Number(
    process.env.DISCOVERY_YOU_STARTING_CREDITS_USD ?? defaultConfig.discoveryYouStartingCreditsUsd
  ),
  storyLeadPreviewAssetCount: Number(process.env.STORY_LEAD_PREVIEW_ASSET_COUNT ?? defaultConfig.storyLeadPreviewAssetCount),
  storyLeadMaxPerCategory: Number(process.env.STORY_LEAD_MAX_PER_CATEGORY ?? defaultConfig.storyLeadMaxPerCategory),
  storyLeadMaxPerTopicFamily: Number(process.env.STORY_LEAD_MAX_PER_TOPIC_FAMILY ?? defaultConfig.storyLeadMaxPerTopicFamily),
  storyLeadMaxTransportSurfaced: Number(process.env.STORY_LEAD_MAX_TRANSPORT_SURFACED ?? defaultConfig.storyLeadMaxTransportSurfaced),
  storyLeadMaxPerDiscoveryLane: Number(
    process.env.STORY_LEAD_MAX_PER_DISCOVERY_LANE ?? defaultConfig.storyLeadMaxPerDiscoveryLane
  ),
  storyLeadMaxFallbackSurfaced: Number(process.env.STORY_LEAD_MAX_FALLBACK_SURFACED ?? defaultConfig.storyLeadMaxFallbackSurfaced),
  storyLeadDiscoveryModeRawFetchCount: Number(
    process.env.STORY_LEAD_DISCOVERY_MODE_RAW_FETCH_COUNT ?? defaultConfig.storyLeadDiscoveryModeRawFetchCount
  ),
  storyLeadDiscoveryCycleIntervalMs: Number(
    process.env.STORY_LEAD_DISCOVERY_CYCLE_INTERVAL_MS ?? defaultConfig.storyLeadDiscoveryCycleIntervalMs
  ),
  storyLeadDiscoveryRecentCycles: Number(
    process.env.STORY_LEAD_DISCOVERY_RECENT_CYCLES ?? defaultConfig.storyLeadDiscoveryRecentCycles
  ),
  providerSearchTimeoutMs: Number(process.env.PROVIDER_SEARCH_TIMEOUT_MS ?? defaultConfig.providerSearchTimeoutMs),
  storyLeadMinNarrativeSentences: Number(
    process.env.STORY_LEAD_MIN_NARRATIVE_SENTENCES ?? defaultConfig.storyLeadMinNarrativeSentences
  ),
  storyLeadMinSummaryQuality: Number(process.env.STORY_LEAD_MIN_SUMMARY_QUALITY ?? defaultConfig.storyLeadMinSummaryQuality),
  storyLeadMinChannelFitScore: Number(
    process.env.STORY_LEAD_MIN_CHANNEL_FIT_SCORE ?? defaultConfig.storyLeadMinChannelFitScore
  ),
  storyLeadStrongChannelFitScore: Number(
    process.env.STORY_LEAD_STRONG_CHANNEL_FIT_SCORE ?? defaultConfig.storyLeadStrongChannelFitScore
  ),
  storyLeadWeakSurfacedScoreFloor: Number(
    process.env.STORY_LEAD_WEAK_SURFACED_SCORE_FLOOR ?? defaultConfig.storyLeadWeakSurfacedScoreFloor
  ),
  webImportFetchTimeoutMs: Number(process.env.WEB_IMPORT_FETCH_TIMEOUT_MS ?? defaultConfig.webImportFetchTimeoutMs),
  editorMusicLibraryMaxChoices: Number(process.env.EDITOR_MUSIC_LIBRARY_MAX_CHOICES ?? defaultConfig.editorMusicLibraryMaxChoices),
  musicGain: defaultConfig.musicGain,
  ambientGain: defaultConfig.ambientGain,
  sfxGain: defaultConfig.sfxGain,
  sfxEnabled,
  narrationGain: defaultConfig.narrationGain,
  musicTargetMeanDb: defaultConfig.musicTargetMeanDb,
  musicTargetMaxDb: defaultConfig.musicTargetMaxDb,
  ambientTargetMeanDb: defaultConfig.ambientTargetMeanDb,
  ambientTargetMaxDb: defaultConfig.ambientTargetMaxDb,
  sfxTargetMeanDb: defaultConfig.sfxTargetMeanDb,
  sfxTargetMaxDb: defaultConfig.sfxTargetMaxDb,
  duckingThreshold: defaultConfig.duckingThreshold,
  duckingRatio: defaultConfig.duckingRatio,
  duckingAttackMs: defaultConfig.duckingAttackMs,
  duckingReleaseMs: defaultConfig.duckingReleaseMs,
  qualityGateThresholdCheap: Number(process.env.QUALITY_GATE_THRESHOLD_CHEAP ?? defaultConfig.qualityGateThresholdCheap),
  qualityGateThresholdProduction: Number(process.env.QUALITY_GATE_THRESHOLD_PRODUCTION ?? defaultConfig.qualityGateThresholdProduction),
  scriptPrepMode,
  narrationRate: defaultConfig.narrationRate,
  aiImageMode: enableAiImages
    ? ((process.env.AI_IMAGE_MODE as "off" | "hybrid" | "aggressive" | undefined) ?? defaultConfig.aiImageMode)
    : "off",
  aiImageMaxCount: Number(process.env.AI_IMAGE_MAX_COUNT ?? defaultConfig.aiImageMaxCount),
  cheapAiImageMaxCount: Number(process.env.CHEAP_AI_IMAGE_MAX_COUNT ?? defaultConfig.cheapAiImageMaxCount),
  productionAiImageMaxCount: Number(process.env.PRODUCTION_AI_IMAGE_MAX_COUNT ?? defaultConfig.productionAiImageMaxCount),
  cheapAiImageQuality: process.env.CHEAP_AI_IMAGE_QUALITY ?? defaultConfig.cheapAiImageQuality,
  productionAiImageQuality: process.env.PRODUCTION_AI_IMAGE_QUALITY ?? defaultConfig.productionAiImageQuality,
  renderTailPaddingSeconds: Number(process.env.RENDER_TAIL_PADDING_SECONDS ?? defaultConfig.renderTailPaddingSeconds),
  subscribeOverlayEnabled,
  subscribeOverlaySourcePath,
  subscribeOverlayWidth: Number(process.env.SUBSCRIBE_OVERLAY_WIDTH ?? defaultConfig.subscribeOverlayWidth),
  subscribeOverlayTopMargin: Number(process.env.SUBSCRIBE_OVERLAY_TOP_MARGIN ?? defaultConfig.subscribeOverlayTopMargin),
  subscribeOverlayStartRatio: Number(process.env.SUBSCRIBE_OVERLAY_START_RATIO ?? defaultConfig.subscribeOverlayStartRatio),
  subscribeOverlayEndBufferSeconds: Number(
    process.env.SUBSCRIBE_OVERLAY_END_BUFFER_SECONDS ?? defaultConfig.subscribeOverlayEndBufferSeconds
  ),
  subscribeOverlayMinStartSeconds: Number(
    process.env.SUBSCRIBE_OVERLAY_MIN_START_SECONDS ?? defaultConfig.subscribeOverlayMinStartSeconds
  ),
  subscribeOverlayChromaColor: process.env.SUBSCRIBE_OVERLAY_CHROMA_COLOR ?? defaultConfig.subscribeOverlayChromaColor,
  subscribeOverlayChromaSimilarity: Number(
    process.env.SUBSCRIBE_OVERLAY_CHROMA_SIMILARITY ?? defaultConfig.subscribeOverlayChromaSimilarity
  ),
  subscribeOverlayChromaBlend: Number(
    process.env.SUBSCRIBE_OVERLAY_CHROMA_BLEND ?? defaultConfig.subscribeOverlayChromaBlend
  ),
  introDisplaySeconds: Math.max(Number(process.env.INTRO_DISPLAY_SECONDS ?? defaultConfig.introDisplaySeconds), defaultConfig.introDisplaySeconds),
  introMaxTitleChars: Math.max(Number(process.env.INTRO_MAX_TITLE_CHARS ?? defaultConfig.introMaxTitleChars), defaultConfig.introMaxTitleChars),
  introMaxBodyChars: Math.max(Number(process.env.INTRO_MAX_BODY_CHARS ?? defaultConfig.introMaxBodyChars), defaultConfig.introMaxBodyChars),
  subtitleFontName: process.env.SUBTITLE_FONT_NAME ?? defaultConfig.subtitleFontName,
  subtitleFontSize: Number(process.env.SUBTITLE_FONT_SIZE ?? defaultConfig.subtitleFontSize),
  subtitleMarginSide: Number(process.env.SUBTITLE_MARGIN_SIDE ?? defaultConfig.subtitleMarginSide),
  subtitleMarginV: Number(process.env.SUBTITLE_MARGIN_V ?? defaultConfig.subtitleMarginV),
  subtitleMaxCharsPerLine: Math.max(Number(process.env.SUBTITLE_MAX_CHARS_PER_LINE ?? defaultConfig.subtitleMaxCharsPerLine), defaultConfig.subtitleMaxCharsPerLine),
  subtitleMaxLines: Math.max(Number(process.env.SUBTITLE_MAX_LINES ?? defaultConfig.subtitleMaxLines), defaultConfig.subtitleMaxLines),
  allowPaidNarration,
  narrationCostMode,
  configuredNarrationProvider,
  freeLocalNarrationProvider,
  narrationProvider: effectiveNarrationProvider,
  elevenLabsApiKey: process.env.ELEVENLABS_API_KEY ?? "",
  elevenLabsVoiceName: process.env.ELEVENLABS_VOICE_NAME ?? defaultConfig.elevenLabsDefaultVoiceName,
  elevenLabsVoiceId: process.env.ELEVENLABS_VOICE_ID ?? "",
  elevenLabsModel: process.env.ELEVENLABS_MODEL ?? defaultConfig.elevenLabsModel,
  elevenLabsOutputFormat: process.env.ELEVENLABS_OUTPUT_FORMAT ?? defaultConfig.elevenLabsOutputFormat,
  elevenLabsStability: Number(process.env.ELEVENLABS_STABILITY ?? defaultConfig.elevenLabsStability),
  elevenLabsSimilarityBoost: Number(process.env.ELEVENLABS_SIMILARITY_BOOST ?? defaultConfig.elevenLabsSimilarityBoost),
  elevenLabsStyle: Number(process.env.ELEVENLABS_STYLE ?? defaultConfig.elevenLabsStyle),
  elevenLabsSpeakerBoost: envFlag("ELEVENLABS_SPEAKER_BOOST", defaultConfig.elevenLabsSpeakerBoost),
  elevenLabsSpeed: Number(process.env.ELEVENLABS_SPEED ?? defaultConfig.elevenLabsSpeed),
  edgeTtsVoice: process.env.EDGE_TTS_VOICE ?? defaultConfig.edgeTtsVoice,
  edgeTtsOutputFormat: process.env.EDGE_TTS_OUTPUT_FORMAT ?? defaultConfig.edgeTtsOutputFormat,
  edgeTtsRate: process.env.EDGE_TTS_RATE ?? defaultConfig.edgeTtsRate,
  edgeTtsPitch: process.env.EDGE_TTS_PITCH ?? defaultConfig.edgeTtsPitch,
  edgeTtsVolume: process.env.EDGE_TTS_VOLUME ?? defaultConfig.edgeTtsVolume,
  edgeTtsTimeoutMs: Number(process.env.EDGE_TTS_TIMEOUT_MS ?? defaultConfig.edgeTtsTimeoutMs),
  openAiTtsModel: process.env.OPENAI_TTS_MODEL ?? defaultConfig.openAiTtsModel,
  openAiTtsVoice: process.env.OPENAI_TTS_VOICE ?? defaultConfig.openAiTtsVoice,
  openAiImageModel: process.env.OPENAI_IMAGE_MODEL ?? defaultConfig.openAiImageModel,
  openAiImageQuality: process.env.OPENAI_IMAGE_QUALITY ?? defaultConfig.openAiImageQuality,
  openAiImageSize: process.env.OPENAI_IMAGE_SIZE ?? defaultConfig.openAiImageSize,
  openAiScriptModel: process.env.OPENAI_SCRIPT_MODEL ?? defaultConfig.openAiScriptModel,
  openAiTtsInstructions:
    process.env.OPENAI_TTS_INSTRUCTIONS ?? defaultConfig.openAiTtsInstructions,
  oneCoreVoice: process.env.WINDOWS_ONECORE_VOICE ?? defaultConfig.oneCoreVoice,
  oneCoreRate: process.env.WINDOWS_ONECORE_RATE ?? defaultConfig.oneCoreRate,
  oneCorePitch: process.env.WINDOWS_ONECORE_PITCH ?? defaultConfig.oneCorePitch,
  oneCoreVolume: process.env.WINDOWS_ONECORE_VOLUME ?? defaultConfig.oneCoreVolume,
  pexelsApiKey,
  pixabayApiKey,
  europeanaApiKey,
  dvidsApiKey,
  freesoundApiKey,
  naraApiKey,
  youApiKey,
  wikimediaClientId,
  wikimediaClientSecret,
  wikimediaAccessToken,
  wikimediaCallbackUrl,
  providerLocEnabled,
  providerYouEnabled,
  providerWikimediaEnabled,
  providerEuropeanaEnabled,
  providerTroveEnabled,
  providerPexelsEnabled,
  providerPixabayEnabled,
  providerDvidsEnabled,
  providerNtsbEnabled,
  providerFaaEnabled,
  providerInternetArchiveEnabled,
  providerOpenverseEnabled,
  providerFreesoundEnabled,
  providerNaraEnabled,
  troveApiKey: process.env.TROVE_API_KEY ?? "",
  openAiApiKey: process.env.OPENAI_API_KEY ?? "",
  seedStories
};

export type AppConfig = typeof appConfig;
