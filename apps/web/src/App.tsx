import { Component, type ClipboardEvent, type DragEvent, type ReactNode, useEffect, useRef, useState } from "react";
import type {
  DiscoveryLaneId,
  DiscoveryProviderHealthStatus,
  NarratorDiagnostics,
  ProjectRecord,
  ReviewStatus,
  StoryCandidate,
  StoryLeadRecord,
  StoryLaneId
} from "@dark-archive/shared";
import { DISCOVERY_LANES, STORY_LANES } from "@dark-archive/shared";
import { frontendBuildInfo } from "./generated/build-info";

type ActiveTab = "unapproved" | "approved" | "generated";

interface RuntimeStatusPayload {
  ok: boolean;
  backend: {
    target: string;
    version: string;
    commitHash: string;
    buildTimestamp: string;
    buildId: string;
  };
  runtime: {
    appVersion: string;
    configProfile: string;
    mode: string;
    scriptPrepMode: string;
    narrationProvider: string;
    configuredNarrationProvider: string;
    narrationCostMode: string;
    aiImageMode: string;
    sfxEnabled: boolean;
    dataDir: string;
    cacheDir: string;
    projectsDir: string;
    remoteAudioCacheDir: string;
    narrationCacheDir: string;
    aiImageCacheDir: string;
    evidenceBundleCacheDir: string;
    candidatePreviewsDir: string;
    uploadedImagesDir: string;
    uploadedVideosDir: string;
    musicDir: string;
    sfxDir: string;
  };
  providers?: Record<
    string,
    {
      enabled: boolean;
      ready: boolean;
      configured: boolean;
      authConfigured?: boolean;
      authMode?: string;
      note?: string;
    }
  >;
  discoveryProviders?: Record<string, DiscoveryProviderHealthStatus>;
  audioProviders?: Record<
    string,
    {
      enabled: boolean;
      ready: boolean;
      configured: boolean;
      authConfigured?: boolean;
      authMode?: string;
      note?: string;
    }
  >;
  narrator: NarratorDiagnostics;
}

interface StorageBucketPayload {
  label: string;
  path: string;
  fileCount: number;
  totalBytes: number;
  referencedFileCount?: number;
  referencedBytes?: number;
  unusedFileCount?: number;
  unusedBytes?: number;
  notes?: string;
}

interface StorageSummaryPayload {
  scannedAt: string;
  generatedProjectCount: number;
  candidateCounts: Record<StoryCandidate["state"], number>;
  projectDirectories: StorageBucketPayload & {
    orphanDirectoryCount: number;
    orphanDirectoryBytes: number;
  };
  candidateUploads: StorageBucketPayload;
  candidatePreviewAssets: StorageBucketPayload;
  cachedAudioPreviews: StorageBucketPayload;
  cachedAudioLibrary: StorageBucketPayload;
  looseTempAudio: StorageBucketPayload;
  narrationCache: StorageBucketPayload;
  aiImageCache: StorageBucketPayload;
}

interface StoryLeadDiscoveryStatusPayload {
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
  lastActionDetails?: string[];
}

interface DiscoveryModeCycleReportPayload {
  cycleNumber: number;
  durationMs: number;
  mode: "manual" | "background";
  lane?: DiscoveryLaneId | StoryLaneId;
  executionMode: "manual" | "background";
  startedAt: string;
  finishedAt: string;
  queryCount: number;
  cacheHitCount: number;
  remoteSearchCallCount: number;
  youSearchCallCount: number;
  deepFetchCount: number;
  estimatedSearchCostUsd: number;
  cachePolicy: "allow-cache" | "force-fresh";
  usedCacheOnly: boolean;
  rawSourceCount: number;
  rawLeadCount: number;
  resultsInspectedCount: number;
  narrativeCandidateCount: number;
  acceptedProviderNativeCount: number;
  duplicateRejectedCount: number;
  weakRejectedCount: number;
  triageRejectedCount: number;
  deepVerificationRejectedCount: number;
  mediaOnlyRejectedCount: number;
  thinSummaryRejectedCount: number;
  nonStoryRejectedCount: number;
  offThemeRejectedCount: number;
  tooRecentRejectedCount: number;
  tooRoutineRejectedCount: number;
  fallbackCount: number;
  hiddenWeakCount: number;
  surfacedAddedCount: number;
  surfacedReplacedCount: number;
  surfacedChangedCount: number;
  surfacedCount: number;
  unseenCount: number;
  hiddenCount: number;
  totalCount: number;
  providersSearched: string[];
  collectorsSearched: string[];
  lanesSearched: string[];
  queryPackLabels: string[];
  acceptedByLane: Record<string, number>;
  acceptedLeadIds: string[];
  stopReason?: string;
  stoppedEarly: boolean;
  budgetExhausted: boolean;
  maxSearchCalls: number;
  maxResultsPerSearch: number;
  strongCandidateTarget: number;
  summary: string;
  details: string[];
}

interface DiscoveryModeStatusPayload {
  mode: "idle" | "running" | "stopping";
  freeOnly: true;
  startedAt?: string;
  stoppedAt?: string;
  currentCycleNumber: number;
  currentCycleStartedAt?: string;
  currentMessage?: string;
  nextCycleAt?: string;
  intervalMs: number;
  rawLeadTarget: number;
  surfacedTargetCount: number;
  searchCallBudget: number;
  resultsPerSearch: number;
  strongCandidateTarget: number;
  targetUnsurfacedLeadCount: number;
  dailySearchBudget: number;
  forceFresh: boolean;
  estimatedMaxSearchCostUsdPerCycle?: number;
  lane?: DiscoveryLaneId | StoryLaneId;
  recentCycles: DiscoveryModeCycleReportPayload[];
  lastError?: string;
}

type StorageCleanupAction =
  | "clear-stale-audio-previews"
  | "clear-unused-audio-library"
  | "clear-unused-candidate-assets"
  | "clear-stale-temp-audio"
  | "clear-ai-image-cache"
  | "remove-orphan-project-dirs"
  | "prune-project-history";

interface PrepActionStatus {
  tone: "working" | "success" | "warning" | "error";
  message: string;
  updatedAt: string;
  details?: string[];
}

interface ScriptRewriteSuggestion {
  title: string;
  scriptText: string;
  scriptPreview?: StoryCandidate["scriptPreview"];
  beatOutline?: StoryCandidate["beatOutline"];
}

interface PendingUploadItem {
  id: string;
  kind: "file" | "remote-image" | "source-page";
  mediaKind: "image" | "video";
  file?: File;
  previewUrl?: string;
  displayName: string;
  imageUrl?: string;
  sourcePageUrl?: string;
  status: "queued" | "uploading" | "failed";
  errorMessage?: string;
}

const inProgressProjectStates = new Set(["queued", "running"]);

const apiFetch = (input: string, init?: RequestInit): Promise<Response> => {
  const headers = new Headers(init?.headers ?? undefined);
  headers.set("Cache-Control", "no-store");
  if (init?.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  return fetch(input, {
    cache: "no-store",
    ...init,
    headers
  });
};

const toErrorMessage = async (response: Response, fallback: string): Promise<string> => {
  try {
    const payload = (await response.json()) as { message?: string };
    return payload.message ?? fallback;
  } catch {
    return fallback;
  }
};

const mediaPath = (repoRelativePath?: string, cacheBust?: string): string | undefined => {
  if (!repoRelativePath) {
    return undefined;
  }
  if (/^(?:blob:|data:|https?:)/i.test(repoRelativePath)) {
    return repoRelativePath;
  }

  const normalizedPath = repoRelativePath
    .replace(/\\/g, "/")
    .replace(/^data\//, "")
    .replace(/^(?:\.\.\/)+data\//, "");
  const basePath = `/media/${normalizedPath}`;
  return cacheBust ? `${basePath}?v=${encodeURIComponent(cacheBust)}` : basePath;
};

const laneLabel = (lane: StoryLaneId): string => STORY_LANES.find((entry) => entry.id === lane)?.label ?? lane;
const formatTimestamp = (value?: string): string => (value ? new Date(value).toLocaleString() : "n/a");
const formatCountdown = (value?: string): string => {
  if (!value) {
    return "n/a";
  }
  const remainingMs = new Date(value).getTime() - Date.now();
  if (remainingMs <= 0) {
    return "due now";
  }
  const totalSeconds = Math.ceil(remainingMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
};
const formatCueTime = (value?: number): string => {
  if (!Number.isFinite(value ?? Number.NaN)) {
    return "n/a";
  }

  const totalMs = Math.max(0, Math.round(value ?? 0));
  const totalSeconds = Math.floor(totalMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const milliseconds = totalMs % 1000;
  return `${minutes}:${seconds.toString().padStart(2, "0")}.${milliseconds.toString().padStart(3, "0")}`;
};
const formatBytes = (value?: number): string => {
  if (!Number.isFinite(value ?? Number.NaN)) {
    return "n/a";
  }

  const units = ["B", "KB", "MB", "GB"];
  let remaining = value ?? 0;
  let unitIndex = 0;
  while (remaining >= 1024 && unitIndex < units.length - 1) {
    remaining /= 1024;
    unitIndex += 1;
  }
  return `${remaining.toFixed(remaining >= 100 || unitIndex === 0 ? 0 : 1)} ${units[unitIndex]}`;
};
const formatDb = (value?: number): string => (typeof value === "number" && Number.isFinite(value) ? `${value.toFixed(1)} dB` : "n/a");
const shortId = (value?: string): string => (value ? value.slice(0, 8) : "n/a");
const projectLabel = (project: ProjectRecord): string => project.storyPacket?.title ?? project.title;
const projectStoryId = (project: ProjectRecord): string => project.storyPacket?.storyId ?? project.seedId;
const projectOrigin = (project: ProjectRecord): string => project.storyPacket?.packId ?? project.sources?.[0]?.publisher ?? "Local";
const labelize = (value?: string): string => (value ? value.replace(/-/g, " ") : "n/a");
const providerLabel = (value?: string): string => {
  switch (value) {
    case "you":
      return "You.com";
    case "gdelt":
      return "GDELT";
    case "library-of-congress":
      return "Library of Congress";
    case "trove":
      return "Trove";
    case "ntsb":
      return "NTSB";
    case "faa":
      return "FAA";
    default:
      return value ? value.replace(/-/g, " ") : "unknown";
  }
};
const providerRoleLabel = (value?: DiscoveryProviderHealthStatus["role"]): string => {
  switch (value) {
    case "collector-grade":
      return "collector-grade";
    case "collector-support":
      return "collector-support";
    case "enrichment-only":
      return "enrichment-only";
    case "stubbed":
      return "stubbed";
    default:
      return "unknown";
  }
};
const providerHealthStatusLabel = (provider: DiscoveryProviderHealthStatus): string => {
  if (!provider.enabled) {
    return "disabled";
  }
  if (!provider.configured) {
    return "not configured";
  }
  if (provider.reachable === false) {
    return "configured but unreachable";
  }
  if (provider.usableForStoryDiscovery) {
    return "returning usable story leads";
  }
  if (provider.ready) {
    return "reachable but weak";
  }
  return "configured but not ready";
};
const discoveryLaneLabel = (value?: string): string =>
  DISCOVERY_LANES.find((lane) => lane.id === value)?.label ?? labelize(value);
const sameStringList = (left: string[], right: string[]): boolean =>
  left.length === right.length && left.every((value, index) => value === right[index]);
const uniqueTrimmedStrings = (values: Array<string | undefined | null>): string[] => {
  const seen = new Set<string>();
  const ordered: string[] = [];
  values.forEach((value) => {
    const trimmed = value?.trim();
    if (!trimmed) {
      return;
    }
    const key = trimmed.toLowerCase();
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    ordered.push(trimmed);
  });
  return ordered;
};
const joinSearchParts = (...values: Array<string | undefined | null>): string | undefined => {
  const joined = uniqueTrimmedStrings(values).join(" ");
  return joined.trim() || undefined;
};
const extractSearchIdentifiers = (values: string[]): string[] => {
  const patterns = [
    /\b(?:flight|flt)\s+[A-Z0-9-]{2,12}\b/gi,
    /\b(?:operation|mission)\s+[A-Z][A-Za-z0-9-]{2,40}\b/g,
    /\b(?:USS|HMS|RMS|SS)\s+[A-Z][A-Za-z0-9'’.-]{2,40}\b/g,
    /\b[A-Z]{2,6}-\d{1,5}\b/g
  ];
  const matches: string[] = [];
  values.forEach((value) => {
    patterns.forEach((pattern) => {
      for (const match of value.matchAll(pattern)) {
        matches.push(match[0]);
      }
    });
  });
  return uniqueTrimmedStrings(matches).slice(0, 4);
};
const buildCandidateSearchQueries = (candidate?: StoryCandidate | null): string[] => {
  if (!candidate) {
    return [];
  }

  const lead = candidate.evidenceBundle?.lead;
  const seed = candidate.storySeed;
  const yearOrEra = lead?.year ?? candidate.era ?? seed?.era;
  const location = lead?.location ?? candidate.location ?? seed?.location;
  const aliases = uniqueTrimmedStrings(lead?.aliases ?? []).slice(0, 3);
  const entities = uniqueTrimmedStrings(lead?.peopleEntities ?? []).slice(0, 4);
  const sourceTitles = uniqueTrimmedStrings([
    ...(seed?.sourceList ?? []).map((source) => source.title),
    ...candidate.whySelected
  ]).slice(0, 3);
  const visualQueries = uniqueTrimmedStrings(seed?.visualQueries ?? []).slice(0, 3);
  const identifiers = extractSearchIdentifiers([
    candidate.title,
    candidate.summary,
    ...aliases,
    ...entities,
    ...sourceTitles,
    ...visualQueries
  ]);

  return uniqueTrimmedStrings([
    joinSearchParts(candidate.title, yearOrEra, location),
    ...aliases.map((alias) => joinSearchParts(alias, yearOrEra, location)),
    joinSearchParts(candidate.title, ...entities.slice(0, 2), yearOrEra),
    ...identifiers.map((identifier) => joinSearchParts(candidate.title, identifier, yearOrEra ?? location)),
    ...visualQueries.map((query) => joinSearchParts(query, yearOrEra, location)),
    joinSearchParts(candidate.title, sourceTitles[0], yearOrEra)
  ]).slice(0, 5);
};
const latestCompletedDiscoveryCycleKey = (status?: DiscoveryModeStatusPayload | null): string =>
  status?.recentCycles[0] ? `${status.recentCycles[0].cycleNumber}:${status.recentCycles[0].finishedAt}` : "";
const formatUsd = (value?: number): string => `$${(value ?? 0).toFixed(4)}`;
const buildSearchFeedback = (
  leadStatus: StoryLeadDiscoveryStatusPayload,
  options?: {
    laneLabel?: string;
    forceFresh?: boolean;
  }
): Omit<PrepActionStatus, "updatedAt"> => {
  const remoteCalls = leadStatus.lastFindRemoteSearchCallCount ?? 0;
  const searchCallsUsed = leadStatus.lastFindQueryCount ?? 0;
  const resultsInspected = leadStatus.lastFindResultsInspectedCount ?? 0;
  const deepFetchCount = leadStatus.lastFindDeepFetchCount ?? 0;
  const strongAccepted = leadStatus.lastFindAcceptedProviderNativeCount ?? 0;
  const surfacedChanged = (leadStatus.lastTopUpAddedCount ?? 0) + (leadStatus.lastTopUpReplacedCount ?? 0);
  const bankedStrong = leadStatus.bankedStrongUnsurfacedCount ?? 0;
  const triageRejected = leadStatus.lastFindTriageRejectedCount ?? 0;
  const deepRejected = leadStatus.lastFindDeepVerificationRejectedCount ?? 0;
  const laneLabel = options?.laneLabel ?? "default story-first lanes";
  const tooWeakCount = Math.max(
    0,
    (leadStatus.lastFindWeakRejectedCount ?? 0) -
      (leadStatus.lastFindOffThemeRejectedCount ?? 0) -
      (leadStatus.lastFindTooRecentRejectedCount ?? 0) -
      (leadStatus.lastFindTooRoutineRejectedCount ?? 0)
  );
  const details = [
    `This was a real backend search run for ${laneLabel}.`,
    leadStatus.lastFindCachePolicy === "force-fresh" || options?.forceFresh
      ? "Cache policy: force fresh. Discovery cache was bypassed, so this run performed live remote search."
      : leadStatus.lastFindUsedCacheOnly
        ? "Cache policy: allow cache. This run reused cached discovery results only, so it consumed no new remote search calls."
        : (leadStatus.lastFindCacheHitCount ?? 0) > 0
          ? "Cache policy: allow cache. This run mixed fresh remote search with cached shortlist reuse."
          : "Cache policy: allow cache. This run used fresh remote search without cache reuse.",
    `Execution mode: ${leadStatus.lastFindExecutionMode === "background" ? "background collection" : "manual find more stories"}.`,
    `Remote search calls used: ${remoteCalls} (${leadStatus.lastFindYouSearchCallCount ?? 0} counted You.com call${(leadStatus.lastFindYouSearchCallCount ?? 0) === 1 ? "" : "s"}).`,
    `Deep verification fetches: ${deepFetchCount}.`,
    `Search steps used: ${searchCallsUsed}/${leadStatus.lastFindSearchCallBudget ?? 0}. Results inspected: ${resultsInspected}/${(leadStatus.lastFindSearchCallBudget ?? 0) * (leadStatus.lastFindResultsPerSearch ?? 0)}.`,
    `Narrative candidates shortlisted: ${leadStatus.lastFindNarrativeCandidateCount ?? 0}. Accepted strong leads: ${strongAccepted}. Surfaced queue changes: ${surfacedChanged}.`,
    `Lead bank now has ${bankedStrong} strong unsurfaced lead${bankedStrong === 1 ? "" : "s"} ready for later queue rebuilds or top-ups.`,
    `Rejected ${triageRejected} candidate${triageRejected === 1 ? "" : "s"} at cheap triage and ${deepRejected} after deep verification.`,
    `Rejected ${leadStatus.lastFindOffThemeRejectedCount ?? 0} off-theme, ${leadStatus.lastFindTooRecentRejectedCount ?? 0} too-recent, ${leadStatus.lastFindTooRoutineRejectedCount ?? 0} too-routine, ${tooWeakCount} too-weak/metadata-heavy result${tooWeakCount === 1 ? "" : "s"}, and skipped ${leadStatus.lastFindDuplicateRejectedCount ?? 0} duplicate${(leadStatus.lastFindDuplicateRejectedCount ?? 0) === 1 ? "" : "s"}.`,
    `Estimated search cost this run: ${formatUsd(leadStatus.lastFindEstimatedSearchCostUsd)}.`
  ];
  if (leadStatus.lastFindQueryPacks?.length) {
    details.push(`Query packs: ${leadStatus.lastFindQueryPacks.join(", ")}.`);
  }
  if (leadStatus.lastFindStopReason) {
    details.push(`Stop reason: ${leadStatus.lastFindStopReason}.`);
  }
  if (leadStatus.lastActionDetails?.length) {
    details.push(...leadStatus.lastActionDetails.slice(0, 4));
  }

  if ((leadStatus.lastFindRawCount ?? 0) === 0) {
    return {
      tone: "warning",
      message: "The search ran, but none of the checked sources returned usable narrative records.",
      details
    };
  }

  if (strongAccepted === 0 && surfacedChanged === 0) {
    return {
      tone: "warning",
      message: "The search completed honestly, but nothing strong enough passed the story gate or improved the queue.",
      details
    };
  }

  if (strongAccepted === 0 || surfacedChanged === 0) {
    return {
      tone: "warning",
      message:
        strongAccepted > 0
          ? `Found ${strongAccepted} new strong lead${strongAccepted === 1 ? "" : "s"}, but the visible queue did not need to change yet.`
          : "The search refreshed stored ranking, but no new strong story leads were accepted.",
      details
    };
  }

  return {
    tone: "success",
    message:
      leadStatus.lastActionSummary ??
      `Found ${strongAccepted} strong lead${strongAccepted === 1 ? "" : "s"} and changed ${surfacedChanged} surfaced queue slot${surfacedChanged === 1 ? "" : "s"}.`,
    details
  };
};
const buildDiscoveryCycleFeedback = (
  cycle: DiscoveryModeCycleReportPayload | null | undefined,
  leadStatus: StoryLeadDiscoveryStatusPayload | null | undefined
): Omit<PrepActionStatus, "updatedAt"> => {
  if (!cycle) {
    return {
      tone: "warning",
      message:
        leadStatus?.lastActionSummary ??
        "The discovery run finished, but there was no cycle report explaining what changed.",
      details: leadStatus?.lastActionDetails
    };
  }

  const rejectedCount = cycle.weakRejectedCount;
  const details = [
    `This was a real backend discovery run${cycle.usedCacheOnly ? ", and it completed entirely from cached provider results" : ""}.`,
    `Execution mode: ${cycle.executionMode === "background" ? "background collection" : "manual search"}.`,
    `Lane${cycle.lanesSearched.length === 1 ? "" : "s"}: ${cycle.lanesSearched.map((lane) => discoveryLaneLabel(lane)).join(", ") || "n/a"} | providers: ${cycle.providersSearched.join(", ") || "n/a"}.`,
    `Cache policy: ${cycle.cachePolicy}. Cache hits: ${cycle.cacheHitCount}/${cycle.queryCount} search step${cycle.queryCount === 1 ? "" : "s"}.`,
    `Remote search calls: ${cycle.remoteSearchCallCount} total (${cycle.youSearchCallCount} counted You.com call${cycle.youSearchCallCount === 1 ? "" : "s"}). Deep verification fetches: ${cycle.deepFetchCount}. Estimated search cost: ${formatUsd(cycle.estimatedSearchCostUsd)}.`,
    `Used ${cycle.queryCount}/${cycle.maxSearchCalls} search step${cycle.maxSearchCalls === 1 ? "" : "s"}, inspected ${cycle.resultsInspectedCount}/${cycle.maxSearchCalls * cycle.maxResultsPerSearch} result slot${cycle.maxSearchCalls * cycle.maxResultsPerSearch === 1 ? "" : "s"}, and extracted ${cycle.narrativeCandidateCount} narrative candidate page${cycle.narrativeCandidateCount === 1 ? "" : "s"}.`,
    `Query pack${cycle.queryPackLabels.length === 1 ? "" : "s"}: ${cycle.queryPackLabels.join(", ") || "n/a"}.`,
    `Fetched ${cycle.rawSourceCount} raw source record${cycle.rawSourceCount === 1 ? "" : "s"} and built ${cycle.rawLeadCount} internal story draft${cycle.rawLeadCount === 1 ? "" : "s"}.`,
    `Accepted ${cycle.acceptedProviderNativeCount} provider-native lead${cycle.acceptedProviderNativeCount === 1 ? "" : "s"}, skipped ${cycle.duplicateRejectedCount} duplicate${cycle.duplicateRejectedCount === 1 ? "" : "s"}, rejected ${cycle.triageRejectedCount} at cheap triage, rejected ${cycle.deepVerificationRejectedCount} after deep verification, rejected ${cycle.offThemeRejectedCount} off-theme, ${cycle.tooRecentRejectedCount} too-recent, ${cycle.tooRoutineRejectedCount} too-routine, and ${cycle.mediaOnlyRejectedCount + cycle.nonStoryRejectedCount + cycle.thinSummaryRejectedCount} too-weak/media item${cycle.mediaOnlyRejectedCount + cycle.nonStoryRejectedCount + cycle.thinSummaryRejectedCount === 1 ? "" : "s"} (${rejectedCount} total rejected).`,
    `Surfaced ${cycle.surfacedAddedCount} addition${cycle.surfacedAddedCount === 1 ? "" : "s"} and replaced ${cycle.surfacedReplacedCount} older slot${cycle.surfacedReplacedCount === 1 ? "" : "s"}. Queue now has ${cycle.surfacedCount} surfaced and ${cycle.unseenCount} unseen lead${cycle.unseenCount === 1 ? "" : "s"}.`,
    `Lead bank strength after this cycle: ${leadStatus?.bankedStrongUnsurfacedCount ?? 0} strong unsurfaced lead${(leadStatus?.bankedStrongUnsurfacedCount ?? 0) === 1 ? "" : "s"}.`
  ];
  if (cycle.stopReason) {
    details.push(`Stop reason: ${cycle.stopReason}.`);
  }

  if (cycle.rawSourceCount === 0) {
    return {
      tone: "warning",
      message:
        cycle.budgetExhausted
          ? "The discovery cycle used its full request budget, but none of the checked providers returned usable narrative records."
          : "The discovery cycle ran, but none of the checked providers returned usable narrative records.",
      details
    };
  }

  if (cycle.acceptedProviderNativeCount === 0 && cycle.surfacedChangedCount === 0) {
    return {
      tone: "warning",
      message: "The cycle finished, but nothing new cleared the story-quality gate or improved the surfaced queue.",
      details
    };
  }

  if (cycle.acceptedProviderNativeCount === 0 || cycle.surfacedChangedCount === 0) {
    return {
      tone: "warning",
      message:
        cycle.acceptedProviderNativeCount > 0
          ? `Accepted ${cycle.acceptedProviderNativeCount} new lead${cycle.acceptedProviderNativeCount === 1 ? "" : "s"}, but none outranked the current surfaced queue yet.`
          : "The cycle reshuffled the surfaced queue, but no new provider-native leads cleared the story gate.",
      details
    };
  }

  return {
    tone: "success",
    message:
      cycle.summary ??
      leadStatus?.lastActionSummary ??
      `Accepted ${cycle.acceptedProviderNativeCount} new provider-native leads and changed ${cycle.surfacedChangedCount} surfaced slot${cycle.surfacedChangedCount === 1 ? "" : "s"}.`,
    details
  };
};
const buildQueueFeedback = (
  action: "top-up" | "refresh",
  leadStatus: StoryLeadDiscoveryStatusPayload,
  refreshedStatus: StoryLeadDiscoveryStatusPayload
): Omit<PrepActionStatus, "updatedAt"> => {
  const changedCount =
    action === "top-up"
      ? (leadStatus.lastTopUpAddedCount ?? 0) + (leadStatus.lastTopUpReplacedCount ?? 0)
      : leadStatus.lastRefreshChangedCount ?? 0;
  const summary =
    leadStatus.lastActionSummary ??
    (action === "top-up"
      ? `Surfaced queue now has ${refreshedStatus.surfacedCount} lead${refreshedStatus.surfacedCount === 1 ? "" : "s"}.`
      : "Visible queue refreshed from the stored lead bank.");
  if (changedCount > 0) {
    return {
      tone: "success",
      message: summary,
      details: [
        "This was a ledger-only lead-bank action. No provider search ran.",
        `Strong unsurfaced leads still in the bank: ${refreshedStatus.bankedStrongUnsurfacedCount ?? 0}.`,
        ...(leadStatus.lastActionDetails ?? [])
      ]
    };
  }

  return {
    tone: "warning",
    message:
      leadStatus.lastTopUpSkippedReason ??
      summary ??
      (action === "top-up"
        ? "No stronger stored unseen leads were available to surface."
        : "Refresh ran, but no stronger stored leads were available to change the surfaced queue."),
    details: [
      "This was a ledger-only lead-bank action. No provider search ran.",
      `Strong unsurfaced leads still in the bank: ${refreshedStatus.bankedStrongUnsurfacedCount ?? 0}.`,
      ...(leadStatus.lastActionDetails ?? [])
    ]
  };
};

const narratorLabel = (project?: ProjectRecord | null): string => {
  const narration = project?.narration?.short;
  return narration ? `${narration.provider}${narration.voiceName ? ` / ${narration.voiceName}` : ""}` : "Pending";
};

const musicChoiceKey = (label: string, source?: string, localPath?: string): string =>
  [source ?? "unknown", localPath?.replace(/\\/g, "/").toLowerCase(), label.toLowerCase()].filter(Boolean).join("::");
const musicChoiceSelectionKey = (choice: NonNullable<StoryCandidate["editorialAudioPlan"]>["suggestedMusic"][number]): string =>
  choice.selectionKey ?? musicChoiceKey(choice.label, choice.source, choice.localPath);
const selectedMusicKey = (candidate?: StoryCandidate | null): string => {
  const plan = candidate?.editorialAudioPlan;
  if (!plan) {
    return "";
  }
  if (plan.selectedMusicKey) {
    return plan.selectedMusicKey;
  }
  const byLabel = plan.selectedMusicLabel
    ? plan.suggestedMusic.find((choice) => choice.label === plan.selectedMusicLabel)
    : undefined;
  return byLabel ? musicChoiceSelectionKey(byLabel) : plan.suggestedMusic[0] ? musicChoiceSelectionKey(plan.suggestedMusic[0]) : "";
};
const selectedMusicLabel = (candidate?: StoryCandidate | null, selectionKey?: string): string => {
  const plan = candidate?.editorialAudioPlan;
  if (!plan) {
    return "Pending";
  }
  const selected =
    (selectionKey ? plan.suggestedMusic.find((choice) => musicChoiceSelectionKey(choice) === selectionKey) : undefined) ??
    (plan.selectedMusicKey ? plan.suggestedMusic.find((choice) => musicChoiceSelectionKey(choice) === plan.selectedMusicKey) : undefined) ??
    (plan.selectedMusicLabel ? plan.suggestedMusic.find((choice) => choice.label === plan.selectedMusicLabel) : undefined) ??
    plan.suggestedMusic[0];
  return selected?.label ?? plan.selectedMusicLabel ?? "Pending";
};

const projectFallbackUsed = (project?: ProjectRecord | null): boolean => {
  const narration = project?.narration?.short;
  const sound = project?.soundDesign?.short;
  const cues = sound?.cues ?? [];
  return Boolean(
    narration?.fallbackUsed ||
      sound?.musicSource === "generated" ||
      sound?.ambienceSource === "generated" ||
      cues.some((cue) => cue.source === "generated")
  );
};

const candidateListSummary = (candidate: StoryCandidate): string => {
  const summary = candidate.summary?.trim() || candidate.hook.trim();
  return summary.length <= 150 ? summary : `${summary.slice(0, 147).replace(/\s+\S*$/, "").trim()}...`;
};

const trimPreview = (value: string | undefined, maxLength = 180): string => {
  const text = value?.trim() ?? "";
  if (!text) {
    return "";
  }
  return text.length <= maxLength ? text : `${text.slice(0, maxLength - 3).replace(/\s+\S*$/, "").trim()}...`;
};

const leadUiNoisePattern =
  /\b(what makes|why it sticks|why this lead is strong|it is worth reviewing|worth a video|works as a|strong short material|story stays alive because|case sticks because|story keeps its edge because|story is unsettling because|story is stronger than|best part of the story|part that sticks|staying power comes from|is the kind of documented|became the center of a documented|archival material tied directly|source reference(?:s)?|visual lead(?:s)?|provider match(?:es)?|surfaced through|real archival visual support|documentary short|curated seed entry|use for|free-use|source trail starts|primary source trail|areas of significance include|this resource is located|architectural classifications include|photograph-centered cases work best|maritime disasters often|industrial disasters tend to|official crash records|archive-style visuals|grounds and exterior imagery|visual query hints available|thumbnail preview only)\b/i;
const leadUiBoilerplatePattern =
  /\b(register reference number|original caption|persistent url|repository:|access restrictions?|use restrictions?|created by:|production date:|from: photographic prints)\b/i;
const leadUiFilenamePattern = /\.(jpg|jpeg|png|webp|tif|tiff|gif)\b/i;
const leadUiNarrativeVerbPattern =
  /\b(is|was|were|said|found|killed|died|sank|burned|burnt|disappeared|struck|reported|accused|left|occurred|took|trapped|attacked|saw|heard|discovered|exhumed|centered|unfolded|collapsed|survived|rescued|haunted|claimed)\b/i;

const ensureSentenceEnding = (value: string): string => {
  const trimmed = value.replace(/\s+/g, " ").trim();
  if (!trimmed) {
    return "";
  }
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
};

const leadFallbackSummaryText = (lead: StoryLeadRecord): string => {
  const title = ensureSentenceEnding(lead.title);
  const year = lead.lead.year?.trim();
  const location = lead.lead.location?.trim();
  if (!year && !location) {
    return title;
  }
  return ensureSentenceEnding(`${year ? `In ${year}, ` : ""}${lead.title}${location ? ` in ${location}` : ""}`);
};

const visibleLeadSummaryText = (lead: StoryLeadRecord): string => {
  const candidateText = [
    lead.leadSummary,
    lead.summary
  ]
    .filter(Boolean)
    .join(" ");
  const cleanedSentences = candidateText
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => ensureSentenceEnding(sentence))
    .filter((sentence) => sentence.length >= 18)
    .filter((sentence, index, array) => array.indexOf(sentence) === index)
    .filter((sentence) => !leadUiNoisePattern.test(sentence))
      .filter((sentence) => !leadUiBoilerplatePattern.test(sentence))
      .filter((sentence) => !leadUiFilenamePattern.test(sentence))
      .filter((sentence) => leadUiNarrativeVerbPattern.test(sentence) || sentence.includes(lead.title))
      .slice(0, 6);

  if (cleanedSentences.length) {
    const fallback = leadFallbackSummaryText(lead);
    const firstTitleWords = lead.title
      .toLowerCase()
      .split(/\s+/)
      .filter((token) => token.length >= 4)
      .slice(0, 3);
    const mentionsLeadTitle = cleanedSentences.some((sentence) =>
      firstTitleWords.some((token) => sentence.toLowerCase().includes(token))
    );
    const combinedSentences = mentionsLeadTitle ? cleanedSentences : [fallback, ...cleanedSentences];
    return combinedSentences
      .filter((sentence, index, array) => array.indexOf(sentence) === index)
      .slice(0, 6)
      .join(" ");
  }

  return leadFallbackSummaryText(lead);
};

const readFileAsBase64 = async (file: File): Promise<string> =>
  await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Unable to read ${file.name}.`));
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const base64 = result.includes(",") ? result.split(",")[1] : result;
      resolve(base64);
    };
    reader.readAsDataURL(file);
  });

const uploadMediaKind = (file: File): "image" | "video" =>
  file.type.startsWith("video/") ? "video" : "image";

const isProbablyImageUrl = (value: string): boolean => /\.(?:png|jpe?g|webp|gif|bmp|avif)(?:[?#].*)?$/i.test(value);

const normalizeHttpUrl = (value: string): string | undefined => {
  const trimmed = value.trim();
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

class DetailErrorBoundary extends Component<{ itemKey?: string; children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidUpdate(prevProps: Readonly<{ itemKey?: string }>): void {
    if (prevProps.itemKey !== this.props.itemKey && this.state.hasError) {
      this.setState({ hasError: false });
    }
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <section className="box">
          <h2>Detail Unavailable</h2>
          <p>This record is missing a field the current view expected. Pick another item or refresh the page.</p>
        </section>
      );
    }

    return this.props.children;
  }
}

interface RuntimePanelProps {
  runtimeStatus: RuntimeStatusPayload | null;
  latestProject?: ProjectRecord | null;
  latestReadyProject?: ProjectRecord | null;
  selectedProject?: ProjectRecord | null;
  lastRefreshedAt?: string;
}

function RuntimePanel({ runtimeStatus, latestProject, latestReadyProject, selectedProject, lastRefreshedAt }: RuntimePanelProps) {
  const providerEntries = Object.entries(runtimeStatus?.providers ?? {});
  const discoveryProviderEntries = Object.entries(runtimeStatus?.discoveryProviders ?? {});
  const audioProviderEntries = Object.entries(runtimeStatus?.audioProviders ?? {});
  return (
    <section className="box build-status-box">
      <h2>Current Build / Runtime</h2>
      <div className="runtime-grid">
        <div><strong>Frontend build</strong><div>{frontendBuildInfo.buildId}</div></div>
        <div><strong>Frontend time</strong><div>{formatTimestamp(frontendBuildInfo.buildTimestamp)}</div></div>
        <div><strong>Backend build</strong><div>{runtimeStatus?.backend.buildId ?? "loading..."}</div></div>
        <div><strong>Backend time</strong><div>{formatTimestamp(runtimeStatus?.backend.buildTimestamp)}</div></div>
        <div><strong>App / profile</strong><div>v{runtimeStatus?.runtime.appVersion ?? frontendBuildInfo.version} / {runtimeStatus?.runtime.configProfile ?? "loading..."}</div></div>
        <div><strong>Runtime mode</strong><div>{runtimeStatus?.runtime.mode ?? "loading..."}</div></div>
        <div><strong>Script prep mode</strong><div>{runtimeStatus?.runtime.scriptPrepMode ?? "loading..."}</div></div>
        <div><strong>Configured narrator</strong><div>{runtimeStatus?.runtime.configuredNarrationProvider ?? "loading..."}</div></div>
        <div><strong>Effective narrator</strong><div>{runtimeStatus?.runtime.narrationProvider ?? "loading..."} / {runtimeStatus?.runtime.narrationCostMode ?? "loading..."}</div></div>
        <div><strong>AI visuals</strong><div>{runtimeStatus?.runtime.aiImageMode ?? "loading..."}</div></div>
        <div><strong>SFX pipeline</strong><div>{runtimeStatus?.runtime.sfxEnabled ? "enabled" : "disabled by default"}</div></div>
        <div><strong>Paid narration</strong><div>{runtimeStatus?.runtime.narrationCostMode === "no-cost-local" ? "disabled for this pass" : "enabled"}</div></div>
        <div><strong>Data root</strong><div>{runtimeStatus?.runtime.dataDir ?? "loading..."}</div></div>
        <div><strong>Cache root</strong><div>{runtimeStatus?.runtime.cacheDir ?? "loading..."}</div></div>
        <div><strong>Projects dir</strong><div>{runtimeStatus?.runtime.projectsDir ?? "loading..."}</div></div>
        <div><strong>Narration cache</strong><div>{runtimeStatus?.runtime.narrationCacheDir ?? "loading..."}</div></div>
        <div><strong>AI image cache</strong><div>{runtimeStatus?.runtime.aiImageCacheDir ?? "loading..."}</div></div>
        <div><strong>Music dir</strong><div>{runtimeStatus?.runtime.musicDir ?? "loading..."}</div></div>
        <div><strong>SFX dir</strong><div>{runtimeStatus?.runtime.sfxDir ?? "loading..."}</div></div>
        <div><strong>ElevenLabs key</strong><div>{runtimeStatus?.narrator.elevenLabsKeyLoaded ? "loaded" : "missing"}</div></div>
        <div><strong>Voice found</strong><div>{runtimeStatus?.narrator.elevenLabsVoiceIdFoundForAccount ? "yes" : "no"}</div></div>
        <div><strong>Resolved voice</strong><div>{runtimeStatus?.narrator.resolvedVoiceDisplayName ?? runtimeStatus?.narrator.error ?? "loading..."}</div></div>
        <div><strong>Production narrator ready</strong><div>{runtimeStatus?.narrator.productionReady ? "yes" : "no"}</div></div>
        <div><strong>Latest run</strong><div>{latestProject ? `${latestProject.title} (${shortId(latestProject.id)})` : "none yet"}</div></div>
        <div><strong>Latest ready video</strong><div>{latestReadyProject ? `${latestReadyProject.title} (${shortId(latestReadyProject.id)})` : "none yet"}</div></div>
        <div><strong>Selected project</strong><div>{selectedProject ? `${selectedProject.title} (${shortId(selectedProject.id)})` : "none selected"}</div></div>
        <div><strong>Last sync</strong><div>{formatTimestamp(lastRefreshedAt)}</div></div>
      </div>
      <div className="provider-status-grid">
        {providerEntries.map(([providerId, provider]) => (
          <div key={providerId} className="provider-status-card">
            <strong>{providerLabel(providerId)}</strong>
            <div>{provider.ready ? "ready" : provider.enabled ? "configured but not ready" : "disabled"}</div>
            <div>auth: {provider.authMode ?? "n/a"} / key {provider.configured ? "loaded" : "missing"}</div>
            <div className="small-note">{provider.note ?? "No provider note."}</div>
          </div>
        ))}
        {!providerEntries.length ? <div className="small-note">Provider diagnostics loading...</div> : null}
      </div>
      <div className="provider-status-grid">
        {discoveryProviderEntries.map(([providerId, provider]) => (
          <div key={`discovery-${providerId}`} className="provider-status-card">
            <strong>{providerLabel(providerId)}</strong>
            <div>{providerHealthStatusLabel(provider)}</div>
            <div>role: {providerRoleLabel(provider.role)}</div>
            <div>probe: {provider.probeQuery ?? "n/a"}</div>
            <div>
              results: {provider.resultCount ?? 0} raw / {provider.usableResultCount ?? 0} usable / {provider.narrativeResultCount ?? 0} narrative
            </div>
            <div>auth: {provider.authMode ?? "n/a"} / key {provider.configured ? "loaded" : "missing"}</div>
            <div className="small-note">
              {provider.note ?? "No discovery health note."}
              {provider.lastError ? ` Error: ${provider.lastError}` : ""}
            </div>
          </div>
        ))}
        {!discoveryProviderEntries.length ? <div className="small-note">Discovery provider health loading...</div> : null}
      </div>
      <div className="provider-status-grid">
        {audioProviderEntries.map(([providerId, provider]) => (
          <div key={providerId} className="provider-status-card">
            <strong>{providerLabel(providerId)} audio</strong>
            <div>{provider.ready ? "ready" : provider.enabled ? "configured but not ready" : "disabled"}</div>
            <div>auth: {provider.authMode ?? "n/a"} / key {provider.configured ? "loaded" : "missing"}</div>
            <div className="small-note">{provider.note ?? "No provider note."}</div>
          </div>
        ))}
        {!audioProviderEntries.length ? <div className="small-note">Audio provider diagnostics loading...</div> : null}
      </div>
      <p className="small-note">
        Heavy runtime data lives under <code>{runtimeStatus?.runtime.dataDir ?? "DATA_DIR"}</code>. Safe to exclude when sharing the repo if you do not need prior outputs or caches:
        {" "}projects, cache, candidate previews, uploaded images, and uploaded videos.
      </p>
    </section>
  );
}

interface StoragePanelProps {
  storageSummary: StorageSummaryPayload | null;
  isCleaningAction?: StorageCleanupAction;
  onRefresh: () => Promise<void>;
  onCleanup: (action: StorageCleanupAction) => Promise<void>;
}

function StoragePanel({ storageSummary, isCleaningAction, onRefresh, onCleanup }: StoragePanelProps) {
  const rows = storageSummary
      ? [
        storageSummary.projectDirectories,
        storageSummary.candidateUploads,
        storageSummary.candidatePreviewAssets,
        storageSummary.cachedAudioPreviews,
        storageSummary.cachedAudioLibrary,
        storageSummary.looseTempAudio,
        storageSummary.narrationCache,
        storageSummary.aiImageCache
      ]
    : [];

  return (
    <section className="box">
      <div className="title-row">
        <div>
          <h2>Assets / Storage</h2>
          <p className="small-note">
            Scan time {formatTimestamp(storageSummary?.scannedAt)}. Generated projects {storageSummary?.generatedProjectCount ?? "n/a"}.
            {" "}Orphan project folders {storageSummary?.projectDirectories.orphanDirectoryCount ?? "n/a"}.
          </p>
        </div>
        <div className="button-row">
          <button onClick={() => void onRefresh()}>Refresh Storage View</button>
          <button
            onClick={() => void onCleanup("remove-orphan-project-dirs")}
            disabled={isCleaningAction === "remove-orphan-project-dirs"}
          >
            {isCleaningAction === "remove-orphan-project-dirs" ? "Cleaning..." : "Remove Orphan Project Folders"}
          </button>
          <button
            onClick={() => void onCleanup("prune-project-history")}
            disabled={isCleaningAction === "prune-project-history"}
          >
            {isCleaningAction === "prune-project-history" ? "Pruning..." : "Keep Latest 5 Projects"}
          </button>
        </div>
      </div>

      <table className="info-table compact-storage-table">
        <thead>
          <tr>
            <th>Area</th>
            <th>Files</th>
            <th>Total Size</th>
            <th>Unused</th>
            <th>Cleanup</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const actionByLabel: Partial<Record<string, StorageCleanupAction>> = {
              "Candidate uploads": "clear-unused-candidate-assets",
              "Candidate preview visuals": "clear-unused-candidate-assets",
              "Cached editorial audio previews": "clear-stale-audio-previews",
              "Cached audio library": "clear-unused-audio-library",
              "Loose temp audio": "clear-stale-temp-audio",
              "AI image cache": "clear-ai-image-cache"
            };
            const cleanupAction = actionByLabel[row.label];
            return (
              <tr key={row.label}>
                <th>{row.label}</th>
                <td>{row.fileCount}</td>
                <td>{formatBytes(row.totalBytes)}</td>
                <td>{typeof row.unusedFileCount === "number" ? `${row.unusedFileCount} / ${formatBytes(row.unusedBytes)}` : "n/a"}</td>
                <td>
                  {cleanupAction ? (
                    <button
                      onClick={() => void onCleanup(cleanupAction)}
                      disabled={isCleaningAction === cleanupAction}
                    >
                      {isCleaningAction === cleanupAction ? "Cleaning..." : "Clear Unused"}
                    </button>
                  ) : (
                    <span>n/a</span>
                  )}
                </td>
              </tr>
            );
          })}
          {!rows.length ? (
            <tr>
              <td colSpan={5}>Storage summary is still loading.</td>
            </tr>
          ) : null}
        </tbody>
      </table>
      <p className="small-note">
        Candidate states: unapproved {storageSummary?.candidateCounts.ungenerated ?? 0}, Editor Stage {storageSummary?.candidateCounts.approved ?? 0}, generating{" "}
        {storageSummary?.candidateCounts.generating ?? 0}, generated {storageSummary?.candidateCounts.generated ?? 0}.
      </p>
    </section>
  );
}

interface StoryListProps {
  title: string;
  items: StoryCandidate[];
  selectedId?: string;
  onSelect: (id: string) => void;
  emptyText: string;
}

function StoryList({ title, items, selectedId, onSelect, emptyText }: StoryListProps) {
  return (
    <section className="box list-box">
      <h2>{title}</h2>
      <div className="project-list">
        {items.map((candidate) => (
          <button
            key={candidate.id}
            className={`project-row ${selectedId === candidate.id ? "selected" : ""}`}
            onClick={() => onSelect(candidate.id)}
          >
            <strong>{candidate.title}</strong>
            <span className="candidate-summary">{candidateListSummary(candidate)}</span>
            <span>{candidate.sourceOrigin} / {laneLabel(candidate.lane)}</span>
            <span>{candidate.storyType} / {candidate.estimatedMoodMusicType}</span>
            <span>score {candidate.totalScore} / script {candidate.scriptPreview?.overallScore ?? "n/a"}</span>
          </button>
        ))}
        {items.length === 0 ? <p>{emptyText}</p> : null}
      </div>
    </section>
  );
}

interface UnapprovedDetailProps {
  lead?: StoryLeadRecord | null;
  transitionLeadId?: string;
  transitionLabel?: string;
  onApprove: (leadId: string) => Promise<void>;
  onReject: (leadId: string) => Promise<void>;
}

interface LeadListProps {
  title: string;
  items: StoryLeadRecord[];
  selectedId?: string;
  onSelect: (id: string) => void;
  emptyText: string;
  isLoading?: boolean;
}

function LeadList({ title, items, selectedId, onSelect, emptyText, isLoading }: LeadListProps) {
  return (
    <section className="box list-box">
      <h2>{title}</h2>
      {isLoading && <div className="list-loading-bar">Searching...</div>}
      <div className="project-list">
        {items.map((lead) => (
          <button
            key={lead.id}
            className={`project-row ${selectedId === lead.id ? "selected" : ""}`}
            onClick={() => onSelect(lead.id)}
          >
            <strong>{lead.title}</strong>
            <span className="lead-meta-line">
              {lead.category} / {discoveryLaneLabel(lead.discoveryLane ?? lead.lane)}
              {lead.lead.year ? ` / ${lead.lead.year}` : ""}
              {lead.lead.location ? ` / ${lead.lead.location}` : ""}
              {lead.sourceDomain ? ` / ${lead.sourceDomain}` : ""}
            </span>
            <span className="candidate-summary lead-list-summary">{trimPreview(visibleLeadSummaryText(lead), 280)}</span>
            <span>docs {lead.documentationStrengthScore} / visuals {lead.realVisualAvailabilityScore} / providers {lead.providerMatchCount}</span>
          </button>
        ))}
        {!items.length ? <p>{emptyText}</p> : null}
      </div>
    </section>
  );
}

function UnapprovedDetail({
  lead,
  transitionLeadId,
  transitionLabel,
  onApprove,
  onReject
}: UnapprovedDetailProps) {
  if (!lead) {
    return (
      <section className="box">
        <h2>No story lead selected</h2>
        <p>Find or top up lightweight story leads here, then approve one when it looks strong enough to move into Editor Stage.</p>
      </section>
    );
  }

  const isTransitioning = transitionLeadId === lead.id;

  return (
    <>
      {/* Hero — always visible, compact */}
      <section className="box">
        <h2 className="lead-hero-title">{lead.title}</h2>
        <p className="project-badges">
          <span className="status-badge">{lead.status.toUpperCase()}</span>
          <span className="status-badge muted">{lead.discoveryOrigin.replace(/-/g, " ")}</span>
          <span className="status-badge muted">{lead.category}</span>
          {lead.topicFamily ? <span className="status-badge muted">{lead.topicFamily.replace(/-/g, " ")}</span> : null}
        </p>
        <p className="candidate-hook lead-story-summary">{visibleLeadSummaryText(lead)}</p>
        <p className="lead-key-stats">
          docs {lead.documentationStrengthScore} / visuals {lead.realVisualAvailabilityScore} / evidence {lead.evidenceBundleStrength} / providers {lead.providerMatchCount}
          {lead.channelFitScore != null ? ` / fit ${lead.channelFitScore}` : ""}
          {lead.lead.year ? ` · ${lead.lead.year}` : ""}
          {lead.lead.location ? ` · ${lead.lead.location}` : ""}
        </p>
        <div className="button-row">
          <button onClick={() => void onApprove(lead.id)} disabled={isTransitioning}>
            {isTransitioning && transitionLabel === "approve" ? "Approving..." : "Approve"}
          </button>
          <button onClick={() => void onReject(lead.id)} disabled={isTransitioning}>
            {isTransitioning && transitionLabel === "reject" ? "Rejecting..." : "Reject"}
          </button>
        </div>
        {isTransitioning ? <p className="small-note">Building the deeper Editor Stage project data now that you approved this lead...</p> : null}
      </section>

      <details className="lead-detail-section">
        <summary>Full Metadata</summary>
        <div className="lead-detail-body">
          <table className="info-table">
            <tbody>
              <tr><th>Lead ID</th><td>{lead.id}</td><th>Status</th><td>{lead.status}</td></tr>
              <tr><th>Category</th><td>{lead.category}</td><th>Lane</th><td>{discoveryLaneLabel(lead.discoveryLane ?? lead.lane)}</td></tr>
              <tr><th>Collector</th><td>{lead.collectorName ?? labelize(lead.collectorId)}</td><th>Lead source</th><td>{labelize(lead.leadSourceType)}</td></tr>
              <tr><th>Incident year/date</th><td>{lead.incidentDate ?? lead.lead.year ?? "n/a"}</td><th>Source published</th><td>{lead.sourcePublicationDate ?? "n/a"}</td></tr>
              <tr><th>Location</th><td>{lead.lead.location ?? "n/a"}</td><th>Source domain</th><td>{lead.sourceDomain ?? "n/a"}</td></tr>
              <tr><th>Documentation</th><td>{lead.documentationStrengthScore}</td><th>Real visual potential</th><td>{lead.realVisualAvailabilityScore}</td></tr>
              <tr><th>Source richness</th><td>{lead.sourceRichnessScore}</td><th>Case specificity</th><td>{lead.caseSpecificityScore}</td></tr>
              <tr><th>Evidence strength</th><td>{lead.evidenceBundleStrength}</td><th>Provider matches</th><td>{lead.providerMatchCount}</td></tr>
              <tr><th>Channel fit</th><td>{lead.channelFitScore ?? "n/a"}</td><th>Confidence</th><td>{lead.confidenceScore ?? "n/a"}</td></tr>
              <tr><th>Actual-case images</th><td>{lead.actualCaseImageCount}</td><th>Docs / reports</th><td>{lead.documentAssetCount}</td></tr>
              <tr><th>Source diversity</th><td>{lead.sourceDiversityCount}</td><th>Sample previews</th><td>{lead.sampleAssets.length}</td></tr>
              <tr><th>Discovered</th><td>{formatTimestamp(lead.discoveredAt)}</td><th>Last surfaced</th><td>{formatTimestamp(lead.surfacedAt)}</td></tr>
            </tbody>
          </table>
        </div>
      </details>

      <details className="lead-detail-section">
        <summary>Source Trail ({lead.sourceReferences.length})</summary>
        <div className="lead-detail-body">
          <ul className="plain-list compact-list">
            {lead.sourceReferences.map((source) => (
              <li key={source.id}>
                <strong>{source.title}</strong> ({providerLabel(source.type)})
                <br />
                {source.publisher}
                {source.year ? ` / ${source.year}` : ""}
              </li>
            ))}
            {!lead.sourceReferences.length ? <li>No source references stored yet.</li> : null}
          </ul>
        </div>
      </details>

      {lead.sampleAssets.length > 0 && (
        <details className="lead-detail-section">
          <summary>Sample Previews ({Math.min(lead.sampleAssets.length, 3)})</summary>
          <div className="lead-detail-body">
            <div className="lead-sample-grid">
              {lead.sampleAssets.slice(0, 3).map((asset) => (
                <figure key={asset.id} className="lead-sample-card">
                  {asset.thumbnailUrl || asset.remoteUrl ? (
                    <img src={asset.thumbnailUrl ?? asset.remoteUrl} alt={asset.title} loading="lazy" />
                  ) : (
                    <div className="evidence-placeholder">No preview</div>
                  )}
                  <figcaption>
                    <strong>{asset.title}</strong>
                    <br />
                    {providerLabel(asset.provider)} / {labelize(asset.assetType)}
                    <br />
                    {labelize(asset.classification)}
                    {asset.sourceUrl ? (
                      <>
                        <br />
                        <a href={asset.sourceUrl} target="_blank" rel="noreferrer">Source link</a>
                      </>
                    ) : null}
                  </figcaption>
                </figure>
              ))}
            </div>
          </div>
        </details>
      )}
    </>
  );
}

interface ApprovedDetailProps {
  candidate?: StoryCandidate | null;
  latestPrepBatchId?: string;
  titleDraft: string;
  titleCardSubtitleDraft: string;
  scriptDraft: string;
  selectedMusicDraft: string;
  selectedCueDraft: string[];
  includeSubscribeOverlayDraft: boolean;
  aiHintDraft: string;
  aiHintDrafts: string[];
  editorialAiImageCountDraft: number;
  uploadTitleDraft: string;
  uploadDescriptionDraft: string;
  uploadBeatIdDraft: string;
  uploadPlacementHintDraft: string;
  uploadImageUrlDraft: string;
  uploadSourcePageUrlDraft: string;
  uploadCreditLicenseDraft: string;
  searchQueries: string[];
  pendingUploadItems: PendingUploadItem[];
  hiddenMusicChoiceKeys: string[];
  editorialStatus?: string;
  editorIsDirty: boolean;
  isSaving: boolean;
  isGenerating: boolean;
  isUploading: boolean;
  isImprovingScript: boolean;
  useAiAssist: boolean;
  togglingVisualIds: string[];
  rewriteSuggestion?: ScriptRewriteSuggestion | null;
  transitionCandidateId?: string;
  transitionLabel?: string;
  deletingCandidateId?: string;
  onTitleDraftChange: (value: string) => void;
  onTitleCardSubtitleDraftChange: (value: string) => void;
  onScriptDraftChange: (value: string) => void;
  onUseAiAssistChange: (value: boolean) => void;
  onSelectedMusicChange: (value: string) => void;
  onIncludeSubscribeOverlayChange: (value: boolean) => void;
  onToggleCueSelection: (label: string, enabled: boolean) => void;
  onEditorialAiImageCountChange: (value: number) => void;
  onAiHintDraftChange: (value: string) => void;
  onAddAiHint: () => void;
  onRemoveAiHint: (value: string) => void;
  onUploadTitleChange: (value: string) => void;
  onUploadDescriptionChange: (value: string) => void;
  onUploadBeatIdChange: (value: string) => void;
  onUploadPlacementHintChange: (value: string) => void;
  onUploadImageUrlDraftChange: (value: string) => void;
  onUploadSourcePageUrlDraftChange: (value: string) => void;
  onUploadCreditLicenseDraftChange: (value: string) => void;
  onAddPendingUploadFiles: (files: FileList | File[] | null) => void;
  onQueueRemoteUpload: (input: { imageUrl?: string; sourcePageUrl?: string }) => void;
  onHandleUploadPaste: (event: ClipboardEvent<HTMLDivElement>) => void;
  onRemovePendingUploadItem: (uploadId: string) => void;
  onOpenGoogleImages: () => void;
  onOpenWebSearch: () => void;
  onSave: (candidateId: string) => Promise<unknown>;
  onDiscard: () => void;
  onImproveScript: (candidateId: string) => Promise<void>;
  onApplyRewriteSuggestion: () => void;
  onDismissRewriteSuggestion: () => void;
  onGenerate: (candidateId: string) => Promise<void>;
  onReturn: (candidateId: string) => Promise<void>;
  onArchive: (candidateId: string) => Promise<void>;
  onDelete: (candidateId: string) => Promise<void>;
  onUpdateVisual: (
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
  ) => Promise<void>;
  onHideMusicChoice: (label: string, source?: string, localPath?: string) => void;
  onShowAllMusicChoices: () => void;
}

function ApprovedDetail({
  candidate,
  latestPrepBatchId,
  titleDraft,
  titleCardSubtitleDraft,
  scriptDraft,
  selectedMusicDraft,
  selectedCueDraft,
  includeSubscribeOverlayDraft,
  aiHintDraft,
  aiHintDrafts,
  editorialAiImageCountDraft,
  uploadTitleDraft,
  uploadDescriptionDraft,
  uploadBeatIdDraft,
  uploadPlacementHintDraft,
  uploadImageUrlDraft,
  uploadSourcePageUrlDraft,
  uploadCreditLicenseDraft,
  searchQueries,
  pendingUploadItems,
  hiddenMusicChoiceKeys,
  editorialStatus,
  editorIsDirty,
  isSaving,
  isGenerating,
  isUploading,
  isImprovingScript,
  useAiAssist,
  togglingVisualIds,
  rewriteSuggestion,
  transitionCandidateId,
  transitionLabel,
  deletingCandidateId,
  onTitleDraftChange,
  onTitleCardSubtitleDraftChange,
  onScriptDraftChange,
  onUseAiAssistChange,
  onSelectedMusicChange,
  onIncludeSubscribeOverlayChange,
  onToggleCueSelection,
  onEditorialAiImageCountChange,
  onAiHintDraftChange,
  onAddAiHint,
  onRemoveAiHint,
  onUploadTitleChange,
  onUploadDescriptionChange,
  onUploadBeatIdChange,
  onUploadPlacementHintChange,
  onUploadImageUrlDraftChange,
  onUploadSourcePageUrlDraftChange,
  onUploadCreditLicenseDraftChange,
  onAddPendingUploadFiles,
  onQueueRemoteUpload,
  onHandleUploadPaste,
  onRemovePendingUploadItem,
  onOpenGoogleImages,
  onOpenWebSearch,
  onSave,
  onDiscard,
  onImproveScript,
  onApplyRewriteSuggestion,
  onDismissRewriteSuggestion,
  onGenerate,
  onReturn,
  onArchive,
  onDelete,
  onUpdateVisual,
  onHideMusicChoice,
  onShowAllMusicChoices
}: ApprovedDetailProps) {
  const [musicFilter, setMusicFilter] = useState("");
  const [activeMusicPreviewKey, setActiveMusicPreviewKey] = useState<string | undefined>();
  const [draggingVisualId, setDraggingVisualId] = useState<string | undefined>();
  const [dropTarget, setDropTarget] = useState<{ visualId: string; position: "before" | "after"; axis: "x" | "y" } | undefined>();
  const musicPreviewRefs = useRef<Record<string, HTMLAudioElement | null>>({});

  if (!candidate) {
    return (
      <section className="box">
        <h2>No Editor Stage story selected</h2>
        <p>Approve a story from Unapproved, or create a blank manual project from the Editor Stage list, to edit title, script, visuals, and audio before generation.</p>
      </section>
    );
  }

  const enabledVisualCount = (candidate.visualOptions ?? []).filter((visual) => visual.enabled).length;
  const effectiveSelectedMusicKey = selectedMusicDraft || selectedMusicKey(candidate);
  const effectiveSelectedMusic = selectedMusicLabel(candidate, effectiveSelectedMusicKey);
  const musicChoices = (candidate.editorialAudioPlan?.suggestedMusic ?? [])
    .filter((choice) => {
      const key = musicChoiceSelectionKey(choice);
      return !hiddenMusicChoiceKeys.includes(key) || effectiveSelectedMusicKey === key;
    })
    .filter((choice) => {
      const query = musicFilter.trim().toLowerCase();
      if (!query) {
        return true;
      }
      return [choice.label, choice.fileName, choice.reason, choice.source].some((value) => value?.toLowerCase().includes(query));
    });
  const cueChoices = (candidate.editorialAudioPlan?.cueSuggestions ?? []).filter((cue) => cue.previewPath);
  const isTransitioning = transitionCandidateId === candidate.id;
  const aiPlanTargets = candidate.aiImagePlan?.targets.filter((target) => target.shouldGenerateAi) ?? [];
  const visualOptions = [...(candidate.visualOptions ?? [])].sort(
    (left, right) => (left.sortOrder ?? Number.MAX_SAFE_INTEGER) - (right.sortOrder ?? Number.MAX_SAFE_INTEGER)
  );
  const primarySearchQuery = searchQueries[0];
  const canGenerate = Boolean(titleDraft.trim() && scriptDraft.trim() && enabledVisualCount);
  const clearVisualDragState = (): void => {
    setDraggingVisualId(undefined);
    setDropTarget(undefined);
  };
  const handleVisualDragStart = (event: DragEvent<HTMLElement>, visualId: string): void => {
    const target = event.target instanceof HTMLElement ? event.target : undefined;
    if (target?.closest("input,textarea,select,button,a,audio,video,summary,details")) {
      event.preventDefault();
      return;
    }

    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", visualId);
    setDraggingVisualId(visualId);
  };
  const handleVisualDragOver = (event: DragEvent<HTMLElement>, visualId: string): void => {
    if (!draggingVisualId || draggingVisualId === visualId) {
      return;
    }

    event.preventDefault();
    const bounds = event.currentTarget.getBoundingClientRect();
    const centerX = bounds.left + bounds.width / 2;
    const centerY = bounds.top + bounds.height / 2;
    const horizontalDistance = Math.abs(event.clientX - centerX) / Math.max(bounds.width, 1);
    const verticalDistance = Math.abs(event.clientY - centerY) / Math.max(bounds.height, 1);
    const axis = horizontalDistance > verticalDistance * 1.35 ? "x" : "y";
    const position = axis === "x" ? (event.clientX < centerX ? "before" : "after") : event.clientY < centerY ? "before" : "after";
    event.dataTransfer.dropEffect = "move";
    setDropTarget({ visualId, position, axis });
  };
  const handleVisualDrop = (event: DragEvent<HTMLElement>, targetVisualId: string): void => {
    event.preventDefault();
    const draggedId = draggingVisualId ?? event.dataTransfer.getData("text/plain");
    const target = dropTarget?.visualId === targetVisualId ? dropTarget : { visualId: targetVisualId, position: "after" as const, axis: "y" as const };
    clearVisualDragState();
    if (!draggedId || draggedId === target.visualId) {
      return;
    }

    const fromIndex = visualOptions.findIndex((visual) => visual.id === draggedId);
    const targetIndex = visualOptions.findIndex((visual) => visual.id === target.visualId);
    if (fromIndex < 0 || targetIndex < 0) {
      return;
    }

    let insertIndex = targetIndex + (target.position === "after" ? 1 : 0);
    if (fromIndex < insertIndex) {
      insertIndex -= 1;
    }

    void onUpdateVisual(candidate.id, draggedId, { sortOrder: Math.max(0, insertIndex) });
  };
  const handleMusicPreviewPlay = (key: string): void => {
    for (const [entryKey, audio] of Object.entries(musicPreviewRefs.current)) {
      if (entryKey !== key) {
        audio?.pause();
      }
    }
    setActiveMusicPreviewKey(key);
  };

  return (
    <>
      <section className="box">
        <div className="title-row">
          <div>
            <h2>{candidate.title}</h2>
            <p className="project-badges">
              <span className="status-badge">{candidate.state.toUpperCase()}</span>
              <span className="status-badge muted">{candidate.prepStatus.toUpperCase()}</span>
              <span className="status-badge muted">{candidate.manualProject ? "MANUAL PROJECT" : "EDITOR STAGE"}</span>
            </p>
            <p>{candidate.summary}</p>
          </div>
        </div>

        <table className="info-table">
          <tbody>
            <tr><th>Story ID</th><td>{candidate.storyId}</td><th>Source</th><td>{candidate.sourceOrigin}</td></tr>
            <tr><th>Category</th><td>{laneLabel(candidate.lane)}</td><th>Theme</th><td>{candidate.storyType}</td></tr>
            <tr><th>Music mood</th><td>{candidate.editorialAudioPlan?.musicMood ?? candidate.estimatedMoodMusicType}</td><th>Selected track</th><td>{effectiveSelectedMusic}</td></tr>
            <tr><th>Cue plan</th><td>{selectedCueDraft.join(", ") || "No cue plan yet"}</td><th>Enabled visuals</th><td>{enabledVisualCount}</td></tr>
            <tr><th>AI image cap</th><td>{editorialAiImageCountDraft}</td><th>Required selected visuals</th><td>{visualOptions.filter((visual) => visual.enabled).length}</td></tr>
            <tr><th>Evidence bundle</th><td>{candidate.evidenceBundleStrength ?? "n/a"}</td><th>Provider matches</th><td>{candidate.providerMatchCount ?? "n/a"}</td></tr>
            <tr><th>Actual-case images</th><td>{candidate.actualCaseImageCount ?? "n/a"}</td><th>Docs / reports</th><td>{candidate.documentAssetCount ?? "n/a"}</td></tr>
            <tr><th>Source diversity</th><td>{candidate.sourceDiversityCount ?? "n/a"}</td><th>Rights-cleared assets</th><td>{candidate.rightsClearedAssetCount ?? "n/a"}</td></tr>
            <tr><th>AI image plan</th><td>{candidate.aiImagePlan?.planSummary ?? "Planner not ready yet."}</td><th>Hints</th><td>{aiHintDrafts.length ? aiHintDrafts.join(", ") : "No editorial AI hints set"}</td></tr>
            <tr><th>Prep version</th><td>{candidate.prepVersion ?? "n/a"}</td><th>Prepared</th><td>{formatTimestamp(candidate.preparedAt)}</td></tr>
            <tr><th>Prep pass</th><td>{candidate.prepBatchId && candidate.prepBatchId === latestPrepBatchId ? "current refill" : "older cached prep"}</td><th>Generated from tab</th><td>Editor Stage only</td></tr>
          </tbody>
        </table>

        <div className="button-row">
          <button onClick={() => void onSave(candidate.id)} disabled={!editorIsDirty || isSaving || isGenerating || isTransitioning}>
            {isSaving ? "Saving..." : editorIsDirty ? "Save Editorial Changes" : "Saved"}
          </button>
          <button onClick={() => onDiscard()} disabled={!editorIsDirty || isSaving || isGenerating || isTransitioning}>
            Discard Draft Changes
          </button>
          <button onClick={() => void onImproveScript(candidate.id)} disabled={isSaving || isGenerating || isImprovingScript || isTransitioning}>
            {isImprovingScript ? "Improving Script..." : "Improve Script"}
          </button>
          <button onClick={() => void onGenerate(candidate.id)} disabled={!canGenerate || isSaving || isGenerating || isTransitioning}>
            {isGenerating ? "Generating..." : useAiAssist ? "Generate Focused AI Test" : "Generate"}
          </button>
          {!candidate.manualProject ? (
            <button onClick={() => void onReturn(candidate.id)} disabled={isSaving || isGenerating || isTransitioning}>
              {isTransitioning && transitionLabel === "return" ? "Returning..." : "Return to Unapproved"}
            </button>
          ) : null}
          <button onClick={() => void onArchive(candidate.id)} disabled={isSaving || isGenerating || isTransitioning}>
            {isTransitioning && transitionLabel === "archive" ? "Archiving..." : "Archive"}
          </button>
          <button onClick={() => void onDelete(candidate.id)} disabled={isSaving || isGenerating || isTransitioning || deletingCandidateId === candidate.id}>
            {deletingCandidateId === candidate.id ? "Deleting..." : "Delete Editor Stage Story"}
          </button>
        </div>
        {editorialStatus ? <p className="small-note">{editorialStatus}</p> : null}
        {editorIsDirty ? <p className="small-note">Unsaved editorial changes are currently protected from background refresh while you work.</p> : null}
        <label className="checkbox-row">
          <input type="checkbox" checked={useAiAssist} onChange={(event) => onUseAiAssistChange(event.target.checked)} disabled={isSaving || isGenerating} />
          <span>Use the configured AI voice for this run. AI images still stay capped by the Editor Stage selector below and only fill uncovered beats.</span>
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={includeSubscribeOverlayDraft}
            onChange={(event) => onIncludeSubscribeOverlayChange(event.target.checked)}
            disabled={isSaving || isGenerating}
          />
          <span>Include Subscribe Overlay near the end of this video.</span>
        </label>
        {!canGenerate ? <p className="small-note">Generation needs a title, a script, and at least one enabled visual.</p> : null}
        <p className="small-note">Final generation starts only from Editor Stage. The saved title, script, enabled visuals, selected audio, image order, repeat settings, and AI image guidance here become the source of truth.</p>
      </section>

      <div className="split-row">
        <section className="box">
          <h2>Editable Title</h2>
          <label>
            <textarea className="editor-input title-editor" value={titleDraft} onChange={(event) => onTitleDraftChange(event.target.value)} />
          </label>
          <h2>Title Card Subtitle</h2>
          <label>
            <textarea
              className="editor-input title-editor"
              value={titleCardSubtitleDraft}
              onChange={(event) => onTitleCardSubtitleDraftChange(event.target.value)}
              placeholder="Short line shown under the title on the opening card"
            />
          </label>
          <h2>Editable Script</h2>
          <label>
            <textarea className="editor-input script-editor" value={scriptDraft} onChange={(event) => onScriptDraftChange(event.target.value)} />
          </label>
          {rewriteSuggestion ? (
            <div className="prep-feedback success">
              <strong>AI rewrite ready to review</strong>
              <div>{rewriteSuggestion.scriptPreview?.overallScore ? `Preview score ${rewriteSuggestion.scriptPreview.overallScore}.` : "A rewritten script draft is ready."}</div>
              <div className="button-row">
                <button onClick={() => onApplyRewriteSuggestion()} disabled={isSaving || isGenerating}>
                  Apply Rewrite To Draft
                </button>
                <button onClick={() => onDismissRewriteSuggestion()} disabled={isSaving || isGenerating}>
                  Keep Current Draft
                </button>
              </div>
              <pre>{rewriteSuggestion.scriptText}</pre>
            </div>
          ) : null}
        </section>

        <section className="box">
          <h2>Music / SFX Review</h2>
          <p><strong>Selected music track:</strong> {effectiveSelectedMusic}</p>
          <p><strong>Music mood:</strong> {candidate.editorialAudioPlan?.musicMood ?? candidate.estimatedMoodMusicType}</p>
          <div className="button-row">
            <label className="inline-field music-filter-field">
              <span>Filter music</span>
              <input
                value={musicFilter}
                onChange={(event) => setMusicFilter(event.target.value)}
                placeholder="title, filename, mood"
                disabled={isSaving || isGenerating}
              />
            </label>
            <label className="inline-field">
              <span>AI image count</span>
              <select
                value={editorialAiImageCountDraft}
                onChange={(event) => onEditorialAiImageCountChange(Number(event.target.value))}
                disabled={isSaving || isGenerating}
              >
                {[0, 1, 2, 3, 4, 5, 6].map((count) => (
                  <option key={count} value={count}>
                    {count}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" onClick={() => onShowAllMusicChoices()} disabled={!hiddenMusicChoiceKeys.length}>
              Show Hidden Tracks ({hiddenMusicChoiceKeys.length})
            </button>
          </div>
          <div className="audio-choice-list scrollable-audio-list">
            {musicChoices.map((choice) => {
              const key = musicChoiceSelectionKey(choice);
              const previewSource = mediaPath(choice.previewPath ?? choice.localPath);
              return (
                <div key={key} className={`audio-choice ${activeMusicPreviewKey === key ? "active-preview" : ""}`}>
                  <label className="audio-choice-main">
                    <input
                      type="radio"
                      name={`music-${candidate.id}`}
                      checked={effectiveSelectedMusicKey === key}
                      onChange={() => onSelectedMusicChange(key)}
                    />
                    <span>
                      <strong>{choice.label}</strong> ({providerLabel(choice.source)})
                      {choice.fileName ? <em> / {choice.fileName}</em> : null}
                      <br />
                      {choice.reason}
                    </span>
                  </label>
                  {previewSource ? (
                    <audio
                      ref={(node) => {
                        musicPreviewRefs.current[key] = node;
                      }}
                      key={previewSource}
                      controls
                      preload="metadata"
                      src={previewSource}
                      onPlay={() => handleMusicPreviewPlay(key)}
                      onEnded={() => setActiveMusicPreviewKey((current) => (current === key ? undefined : current))}
                      onPause={() => setActiveMusicPreviewKey((current) => (current === key ? undefined : current))}
                    />
                  ) : (
                    <span className="small-note">No local preview source is available yet; generation will resolve this track from the saved catalog query.</span>
                  )}
                  <button type="button" onClick={() => onHideMusicChoice(choice.label, choice.source, choice.localPath)} disabled={isSaving || isGenerating}>
                    Hide Track
                  </button>
                </div>
              );
            })}
            {!musicChoices.length ? <p>No suggested tracks yet.</p> : null}
          </div>
          <h2>Planned Cue Selection</h2>
          <div className="audio-choice-list scrollable-audio-list">
            {cueChoices.map((cue) => (
              <label key={cue.label} className="audio-choice">
                <input
                  type="checkbox"
                  checked={selectedCueDraft.includes(cue.label)}
                  onChange={(event) => onToggleCueSelection(cue.label, event.target.checked)}
                />
                <span>
                  <strong>{cue.label}</strong> ({providerLabel(cue.source)}) - {cue.reason}
                </span>
                  <audio key={cue.previewPath} controls preload="auto" src={mediaPath(cue.previewPath)} />
                </label>
              ))}
            {!cueChoices.length ? <p>No cue previews prepared for this story.</p> : null}
          </div>
          <h2>AI Image Guidance</h2>
          <div className="button-row">
            <input
              value={aiHintDraft}
              onChange={(event) => onAiHintDraftChange(event.target.value)}
              placeholder="figure in the window"
              disabled={isSaving || isGenerating}
            />
            <button onClick={() => onAddAiHint()} disabled={!aiHintDraft.trim() || isSaving || isGenerating}>
              Add
            </button>
          </div>
          <div className="tag-list">
            {aiHintDrafts.map((hint) => (
              <span key={hint} className="tag-chip">
                {hint}
                <button type="button" onClick={() => onRemoveAiHint(hint)} disabled={isSaving || isGenerating}>
                  x
                </button>
              </span>
            ))}
            {!aiHintDrafts.length ? <span className="small-note">No manual AI hints yet. Leave this empty if real visuals already cover the story well.</span> : null}
          </div>
          <div className="prep-feedback">
            <strong>Planner preview</strong>
            <div>{candidate.aiImagePlan?.planSummary ?? "Planner preview will appear after the next editorial save."}</div>
            <div>
              Real-covered beats {candidate.aiImagePlan?.realCoveredBeatCount ?? 0} / uncovered beats {candidate.aiImagePlan?.uncoveredBeatCount ?? 0} / minimum needed AI images {candidate.aiImagePlan?.minimumNeededCount ?? 0}
            </div>
          </div>
          <div className="ai-plan-list">
            {aiPlanTargets.map((target) => (
              <div key={target.beatId} className="ai-plan-item">
                <strong>{target.visualPurpose.replace(/-/g, " ")}</strong>
                <div>{target.beatText}</div>
                <div>
                  topic {target.topicKey}
                  {target.matchedHint ? ` / hint "${target.matchedHint}"` : ""}
                </div>
                <div>{target.generationReason}</div>
              </div>
            ))}
            {!aiPlanTargets.length ? <p className="small-note">The planner currently expects 0 AI images because the Editor Stage real visuals already cover the key beats, or no uncovered beat is strong enough to justify AI.</p> : null}
          </div>
        </section>
      </div>

      <section className="box">
        <h2>Images / Videos</h2>
        <p className="small-note">
          {candidate.evidenceBundle?.summary ?? "No evidence bundle summary yet."} Enabled items here are the required visual set for generation. Every enabled item is expected to appear at least once.
        </p>
        <div className="split-row upload-review-row">
        <section className="box nested-box unified-upload-box">
          <h2>Add Images / Videos</h2>
          <p className="small-note">Fast intake first: drag, paste, choose files, or paste URLs. Rename and refine metadata on the asset cards afterward.</p>
          {primarySearchQuery ? (
            <details className="compact-details">
              <summary>Search query used for Google/Web lookup</summary>
              <div className="prep-feedback">
                <strong>Current search query</strong>
                <div>{primarySearchQuery}</div>
                {searchQueries.length > 1 ? <div className="small-note">Alternates: {searchQueries.slice(1, 3).join(" | ")}</div> : null}
              </div>
            </details>
          ) : null}
          <div className="button-row compact-button-row">
            <button type="button" onClick={() => onOpenGoogleImages()}>
              Open Google Images
            </button>
            <button type="button" onClick={() => onOpenWebSearch()}>
              Open Web Search
            </button>
          </div>
          <div
            className="upload-dropzone"
            onDragOver={(event) => {
              event.preventDefault();
            }}
            onDrop={(event) => {
              event.preventDefault();
              if (event.dataTransfer.files?.length) {
                onAddPendingUploadFiles(Array.from(event.dataTransfer.files ?? []));
                return;
              }
              const droppedUrl = event.dataTransfer.getData("text/uri-list") || event.dataTransfer.getData("text/plain");
              const normalizedUrl = normalizeHttpUrl(droppedUrl ?? "");
              if (normalizedUrl) {
                onQueueRemoteUpload(isProbablyImageUrl(normalizedUrl) ? { imageUrl: normalizedUrl } : { sourcePageUrl: normalizedUrl });
              }
            }}
            onPaste={(event) => {
              onHandleUploadPaste(event);
            }}
          >
            <strong>Drop files here to import immediately</strong>
            <span>Paste clipboard images, image URLs, or source-page URLs here too.</span>
            <label className="upload-file-picker">
              <span>Choose files</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,video/mp4,video/quicktime,video/webm,video/x-m4v"
                multiple
                onChange={(event) => {
                  onAddPendingUploadFiles(event.target.files);
                  event.currentTarget.value = "";
                }}
                disabled={isUploading}
              />
            </label>
          </div>
            <div className="split-row compact-upload-fields">
              <label>
                <span>Paste image URL</span>
                <input
                  value={uploadImageUrlDraft}
                  onChange={(event) => onUploadImageUrlDraftChange(event.target.value)}
                  placeholder="https://..."
                  disabled={isUploading}
                />
              </label>
              <label>
                <span>Paste source page URL</span>
                <input
                  value={uploadSourcePageUrlDraft}
                  onChange={(event) => onUploadSourcePageUrlDraftChange(event.target.value)}
                  placeholder="https://..."
                  disabled={isUploading}
                />
              </label>
            </div>
            <div className="button-row">
              <button type="button" onClick={() => onQueueRemoteUpload({ imageUrl: uploadImageUrlDraft })} disabled={isUploading || !uploadImageUrlDraft.trim()}>
                Import Image URL
              </button>
              <button type="button" onClick={() => onQueueRemoteUpload({ sourcePageUrl: uploadSourcePageUrlDraft })} disabled={isUploading || !uploadSourcePageUrlDraft.trim()}>
                Import Source Page
              </button>
            </div>
            <details className="upload-advanced-details compact-details">
              <summary>Optional import defaults</summary>
              <p className="small-note">These apply to the next import batch only. You can also edit every field later on each card.</p>
              <label>
                <span>Name / title override</span>
                <input value={uploadTitleDraft} onChange={(event) => onUploadTitleChange(event.target.value)} placeholder="Main scary image" />
              </label>
              <label>
                <span>Description</span>
                <textarea className="editor-input upload-editor" value={uploadDescriptionDraft} onChange={(event) => onUploadDescriptionChange(event.target.value)} placeholder="What the image shows and why it matters" />
              </label>
              <label>
                <span>Beat association</span>
                <select value={uploadBeatIdDraft} onChange={(event) => onUploadBeatIdChange(event.target.value)}>
                  <option value="">General / no specific beat</option>
                  {(candidate.beatOutline ?? []).map((beat) => (
                    <option key={beat.id} value={beat.id}>
                      {beat.beatType}: {beat.spokenLine.slice(0, 70)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Placement hint</span>
                <input value={uploadPlacementHintDraft} onChange={(event) => onUploadPlacementHintChange(event.target.value)} placeholder="Use this for the final reveal" />
              </label>
              <label>
                <span>Credit / license note</span>
                <input
                  value={uploadCreditLicenseDraft}
                  onChange={(event) => onUploadCreditLicenseDraftChange(event.target.value)}
                  placeholder="Archive credit, photographer, rights note"
                />
              </label>
            </details>
            <p className="small-note">
              {isUploading
                ? "Importing selected media..."
                : "Drop, paste, or choose media and it auto-adds with an optimistic preview. Rename and refine details on the visual cards afterward."}
            </p>
            <div className="pending-upload-grid import-activity-grid">
              {pendingUploadItems.map((item) => (
                <figure key={item.id} className="asset-figure pending-upload-figure">
                  {item.mediaKind === "video" && item.previewUrl ? (
                    <video src={item.previewUrl} muted playsInline controls preload="metadata" />
                  ) : item.previewUrl ? (
                    <img src={item.previewUrl} alt={item.displayName} />
                  ) : (
                    <div className="evidence-placeholder">Source page importing</div>
                  )}
                  <figcaption>
                    <strong>{item.displayName}</strong>
                    <br />
                    <span className={`status-badge ${item.status === "failed" ? "warning" : "muted"}`}>
                      {item.status === "uploading" ? "IMPORTING" : item.status === "failed" ? "FAILED" : "STARTING"}
                    </span>
                    <br />
                    {item.kind === "file" ? `${item.mediaKind} file` : item.kind === "remote-image" ? "image URL" : "source page"}
                    {item.file ? (
                      <>
                        <br />
                        {(item.file.size / (1024 * 1024)).toFixed(1)} MB
                      </>
                    ) : null}
                    {item.sourcePageUrl ? (
                      <>
                        <br />
                        source: <a href={item.sourcePageUrl} target="_blank" rel="noreferrer">open</a>
                      </>
                    ) : null}
                    {item.errorMessage ? (
                      <>
                        <br />
                        <span className="small-note upload-error-note">{item.errorMessage}</span>
                      </>
                    ) : null}
                    <div className="button-row compact-button-row">
                      <button type="button" onClick={() => onRemovePendingUploadItem(item.id)} disabled={isUploading}>
                        Remove
                      </button>
                    </div>
                  </figcaption>
                </figure>
              ))}
              {!pendingUploadItems.length ? <p className="small-note">No active imports. New imports appear in the visual set right away.</p> : null}
            </div>
          </section>
        </div>
        <div className="asset-grid">
          {visualOptions.map((visual, index) => (
            <figure
              key={visual.id}
              draggable={!visual.remoteUrl?.startsWith("pending-import://")}
              onDragStart={(event) => handleVisualDragStart(event, visual.id)}
              onDragOver={(event) => handleVisualDragOver(event, visual.id)}
              onDragLeave={() => setDropTarget((current) => (current?.visualId === visual.id ? undefined : current))}
              onDrop={(event) => handleVisualDrop(event, visual.id)}
              onDragEnd={clearVisualDragState}
              className={[
                visual.enabled ? "asset-figure enabled" : "asset-figure disabled",
                visual.remoteUrl?.startsWith("pending-import://") ? "pending-asset-figure" : "",
                draggingVisualId === visual.id ? "dragging-asset" : "",
                dropTarget?.visualId === visual.id ? `asset-drop-target drop-${dropTarget.position} drop-axis-${dropTarget.axis}` : ""
              ].filter(Boolean).join(" ")}
            >
              {dropTarget?.visualId === visual.id ? (
                <span className="asset-insertion-label">
                  {dropTarget.position === "before" ? `Insert before #${index + 1}` : `Insert after #${index + 1}`}
                </span>
              ) : null}
              {visual.mediaKind === "video" ? (
                <video
                  src={mediaPath(visual.localPath, candidate.updatedAt)}
                  muted
                  playsInline
                  controls
                  preload="metadata"
                />
              ) : mediaPath(visual.preparedPath ?? visual.localPath, candidate.updatedAt) ? (
                <img src={mediaPath(visual.preparedPath ?? visual.localPath, candidate.updatedAt)} alt={visual.title} />
              ) : visual.remoteUrl?.startsWith("pending-import://") ? (
                <div className="evidence-placeholder">Importing preview...</div>
              ) : null}
              <figcaption>
                <div className="asset-card-header">
                  <strong>{index + 1}. {visual.title}</strong>
                  <span className="asset-card-badges">
                    {visual.userProvided ? <span className="status-badge muted">IMPORT</span> : null}
                    {visual.remoteUrl?.startsWith("pending-import://") ? <span className="status-badge muted">IMPORTING</span> : null}
                    <span className={visual.enabled ? "status-badge" : "status-badge muted"}>{visual.enabled ? "USED" : "OFF"}</span>
                  </span>
                  <span className="asset-drag-handle" title="Drag this card to reorder visuals">Drag to reorder</span>
                </div>
                <p className="asset-card-context">{visual.previewReason ?? visual.query}</p>
                <p className="asset-card-meta">
                  {providerLabel(visual.provider)} / {labelize(visual.assetType)} / {visual.mediaKind ?? "image"} / {(visual.beatIds ?? []).join(", ") || "general"}
                </p>
                {visual.editorialDescription || visual.placementHint ? (
                  <p className="asset-card-note">
                    {visual.editorialDescription}
                    {visual.editorialDescription && visual.placementHint ? " / " : ""}
                    {visual.placementHint ? `hint: ${visual.placementHint}` : ""}
                  </p>
                ) : null}
                <div className="asset-card-links">
                  {visual.sourcePageUrl ? <a href={visual.sourcePageUrl} target="_blank" rel="noreferrer">Source</a> : null}
                  {visual.sourceImageUrl ? <a href={visual.sourceImageUrl} target="_blank" rel="noreferrer">Image URL</a> : null}
                </div>
                <div className="asset-quick-controls">
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={visual.enabled}
                      onChange={(event) => void onUpdateVisual(candidate.id, visual.id, { enabled: event.target.checked })}
                      disabled={togglingVisualIds.includes(visual.id) || visual.remoteUrl?.startsWith("pending-import://")}
                    />
                    <span>{visual.remoteUrl?.startsWith("pending-import://") ? "Importing..." : togglingVisualIds.includes(visual.id) ? "Saving..." : "Use"}</span>
                  </label>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={visual.confirmedRelevant ?? visual.enabled}
                      onChange={(event) => void onUpdateVisual(candidate.id, visual.id, { confirmedRelevant: event.target.checked })}
                      disabled={togglingVisualIds.includes(visual.id) || visual.remoteUrl?.startsWith("pending-import://")}
                    />
                    <span>Relevant</span>
                  </label>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={visual.allowRepeat ?? false}
                      onChange={(event) => void onUpdateVisual(candidate.id, visual.id, { allowRepeat: event.target.checked })}
                      disabled={togglingVisualIds.includes(visual.id) || !visual.enabled || visual.remoteUrl?.startsWith("pending-import://")}
                    />
                    <span>Allow duplicates</span>
                  </label>
                </div>
                <div className="button-row compact-button-row asset-order-controls">
                  <button
                    type="button"
                    onClick={() => void onUpdateVisual(candidate.id, visual.id, { moveDirection: "up" })}
                    disabled={togglingVisualIds.includes(visual.id) || index === 0 || visual.remoteUrl?.startsWith("pending-import://")}
                  >
                    Move Up
                  </button>
                  <button
                    type="button"
                    onClick={() => void onUpdateVisual(candidate.id, visual.id, { moveDirection: "down" })}
                    disabled={togglingVisualIds.includes(visual.id) || index === visualOptions.length - 1 || visual.remoteUrl?.startsWith("pending-import://")}
                  >
                    Move Down
                  </button>
                </div>
                <details className="asset-edit-details">
                  <summary>Edit metadata</summary>
                  <div className="visual-meta-editor">
                    <label className="visual-meta-field visual-meta-field-wide">
                      <span>Name / title</span>
                      <input
                        className="compact-input"
                        defaultValue={visual.title}
                        placeholder="Descriptive asset title"
                        disabled={visual.remoteUrl?.startsWith("pending-import://")}
                        onBlur={(event) => {
                          const nextValue = event.target.value.trim();
                          if (nextValue && nextValue !== visual.title) {
                            void onUpdateVisual(candidate.id, visual.id, { title: nextValue });
                          }
                        }}
                      />
                    </label>
                    <label className="visual-meta-field">
                      <span>Source page URL</span>
                      <input
                        className="compact-input"
                        defaultValue={visual.sourcePageUrl ?? ""}
                        placeholder="https://source-page"
                        disabled={visual.remoteUrl?.startsWith("pending-import://")}
                        onBlur={(event) => {
                          const nextValue = event.target.value.trim();
                          if (nextValue !== (visual.sourcePageUrl ?? "")) {
                            void onUpdateVisual(candidate.id, visual.id, { sourcePageUrl: nextValue || undefined });
                          }
                        }}
                      />
                    </label>
                    <label className="visual-meta-field">
                      <span>Image URL</span>
                      <input
                        className="compact-input"
                        defaultValue={visual.sourceImageUrl ?? ""}
                        placeholder="https://image-file"
                        disabled={visual.remoteUrl?.startsWith("pending-import://")}
                        onBlur={(event) => {
                          const nextValue = event.target.value.trim();
                          if (nextValue !== (visual.sourceImageUrl ?? "")) {
                            void onUpdateVisual(candidate.id, visual.id, { sourceImageUrl: nextValue || undefined });
                          }
                        }}
                      />
                    </label>
                    <label className="visual-meta-field">
                      <span>Beat tag</span>
                      <input
                        className="compact-input"
                        defaultValue={visual.manualBeatTag ?? ""}
                        placeholder="beat-3 / reveal"
                        disabled={visual.remoteUrl?.startsWith("pending-import://")}
                        onBlur={(event) => {
                          const nextValue = event.target.value.trim();
                          if (nextValue !== (visual.manualBeatTag ?? "")) {
                            void onUpdateVisual(candidate.id, visual.id, { manualBeatTag: nextValue || undefined });
                          }
                        }}
                      />
                    </label>
                    <label className="visual-meta-field">
                      <span>Credit / license</span>
                      <input
                        className="compact-input"
                        defaultValue={visual.creditLicenseNote ?? visual.rightsSummary ?? ""}
                        placeholder="Archive credit, photographer, rights note"
                        disabled={visual.remoteUrl?.startsWith("pending-import://")}
                        onBlur={(event) => {
                          const nextValue = event.target.value.trim();
                          if (nextValue !== (visual.creditLicenseNote ?? visual.rightsSummary ?? "")) {
                            void onUpdateVisual(candidate.id, visual.id, { creditLicenseNote: nextValue || undefined });
                          }
                        }}
                      />
                    </label>
                    <label className="visual-meta-field visual-meta-field-wide">
                      <span>Notes</span>
                      <textarea
                        className="editor-input visual-notes-editor"
                        defaultValue={visual.editorialNotes ?? visual.editorialDescription ?? ""}
                        placeholder="What this image shows, source context, or where it should land."
                        disabled={visual.remoteUrl?.startsWith("pending-import://")}
                        onBlur={(event) => {
                          const nextValue = event.target.value.trim();
                          if (nextValue !== (visual.editorialNotes ?? visual.editorialDescription ?? "")) {
                            void onUpdateVisual(candidate.id, visual.id, {
                              editorialNotes: nextValue || undefined,
                              editorialDescription: nextValue || undefined
                            });
                          }
                        }}
                      />
                    </label>
                  </div>
                </details>
              </figcaption>
            </figure>
          ))}
          {!visualOptions.length ? <p>No prepared visuals yet for this story.</p> : null}
        </div>
      </section>

      <div className="split-row">
        <section className="box">
          <h2>Saved Script Preview</h2>
          <pre>{candidate.scriptPreview?.text ?? candidate.editorialScriptText ?? "No saved script."}</pre>
        </section>

        <section className="box">
          <h2>Beat Outline</h2>
          <ul className="plain-list compact-list">
            {(candidate.beatOutline ?? []).map((beat) => (
              <li key={beat.id}>
                <strong>{beat.beatType}</strong>: {beat.spokenLine}
                <br />
                visual {beat.visualTarget}
                {beat.sfxTarget ? ` / sfx ${beat.sfxTarget}` : ""}
              </li>
            ))}
            {!candidate.beatOutline?.length ? <li>No beat outline available.</li> : null}
          </ul>
        </section>
      </div>
    </>
  );
}

interface GeneratedDetailProps {
  project?: ProjectRecord | null;
  latestProjectId?: string;
  latestReadyProjectId?: string;
  onReviewStatus: (reviewStatus: ReviewStatus) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
  deletingProjectId?: string;
}

function GeneratedDetail({ project, latestProjectId, latestReadyProjectId, onReviewStatus, onDeleteProject, deletingProjectId }: GeneratedDetailProps) {
  if (!project) {
    return (
      <section className="box">
        <h2>No generated project selected</h2>
        <p>Generated videos will appear here after you finish Editor Stage review and click Generate.</p>
      </section>
    );
  }

  const render = project.renders?.short;
  const sound = project.soundDesign?.short;
  const script = project.scripts?.short;
  const previewStamp = project.updatedAt;

  return (
    <>
      <section className="box">
        <div className="title-row">
          <div>
            <h2>{project.title}</h2>
            <p className="project-badges">
              <span className="status-badge">{project.id === latestReadyProjectId ? "CURRENT WORKING VIDEO" : project.id === latestProjectId ? "LATEST RUN" : "SAVED"}</span>
              <span className="status-badge muted">{project.status.toUpperCase()}</span>
              <span className="status-badge muted">{project.reviewStatus.toUpperCase()}</span>
            </p>
            <p>{project.summary || "Summary pending."}</p>
          </div>
          <div className="title-actions">
            {render?.videoPath ? (
              <a href={`/api/projects/${project.id}/video`} download={project.outputPackage?.videoFileName ?? true}>
                Download Video
              </a>
            ) : (
              <span>Video pending</span>
            )}
            {project.outputPackage ? (
              <a href={`/api/projects/${project.id}/download`}>Download Package</a>
            ) : (
              <span>Package pending</span>
            )}
          </div>
        </div>

        <table className="info-table">
          <tbody>
            <tr><th>Project ID</th><td>{project.id}</td><th>Story ID</th><td>{projectStoryId(project)}</td></tr>
            <tr><th>Story</th><td>{projectLabel(project)}</td><th>Origin</th><td>{projectOrigin(project)}</td></tr>
            <tr><th>Narrator</th><td>{narratorLabel(project)}</td><th>Paid narration used</th><td>{project.usage?.paidNarrationUsed ? "Yes" : "No"}</td></tr>
            <tr><th>Configured voice ID</th><td>{project.narration?.short?.intendedVoiceId ?? "n/a"}</td><th>Actual voice ID</th><td>{project.narration?.short?.voiceId ?? "n/a"}</td></tr>
            <tr><th>Requested voice honored</th><td>{project.narration?.short?.requestedVoiceHonored ? "Yes" : project.narration?.short ? "No" : "Pending"}</td><th>Narration file</th><td>{project.narration?.short?.audioPath ?? "Pending"}</td></tr>
            <tr><th>Narration source</th><td>{project.narration?.short?.source ?? "Pending"}</td><th>Narration cache key</th><td>{project.narration?.short?.cacheKey ?? "n/a"}</td></tr>
            <tr><th>Narration reason</th><td>{project.narration?.short?.generationReason ?? "Pending"}</td><th>Script characters</th><td>{project.narration?.short?.characterCount ?? script?.text.length ?? "Pending"}</td></tr>
            <tr><th>AI-assisted run</th><td>{project.generationControls?.enableAiImages || project.generationControls?.useConfiguredAiNarration ? "Yes" : "No"}</td><th>Requested AI images</th><td>{project.generationControls?.enableAiImages ? project.generationControls?.aiImageMaxCount ?? 0 : 0}</td></tr>
            <tr><th>Subscribe requested</th><td>{project.generationControls?.includeSubscribeOverlay === false ? "No" : "Yes"}</td><th>Video filename</th><td>{project.outputPackage?.videoFileName ?? "Pending"}</td></tr>
            <tr><th>Music</th><td>{sound?.musicTrackLabel ?? "Pending"}</td><th>Fallback used</th><td>{projectFallbackUsed(project) ? "Yes" : "No"}</td></tr>
            <tr><th>AI visuals</th><td>{project.usage?.aiImageCount ?? 0}</td><th>Narration cache</th><td>{project.usage?.narrationGenerationCount ?? 0} generated / {project.usage?.narrationCacheHitCount ?? 0} hits</td></tr>
            <tr><th>Story prep path</th><td>{project.usage?.storyPrepPath ?? "Pending"}</td><th>AI image path</th><td>{project.usage?.aiImageRunState ?? "Pending"}</td></tr>
            <tr><th>Subtitle alignment</th><td>{project.narration?.short?.subtitleAlignmentMode ?? "Pending"}</td><th>Validation</th><td>{project.validation ? "Recorded" : "Pending"}</td></tr>
            <tr><th>Created</th><td>{formatTimestamp(project.createdAt)}</td><th>Updated</th><td>{formatTimestamp(project.updatedAt)}</td></tr>
          </tbody>
        </table>

        <div className="button-row">
          <button onClick={() => void onReviewStatus("approved")} disabled={project.reviewStatus === "approved"}>Mark Approved</button>
          <button onClick={() => void onReviewStatus("rejected")} disabled={project.reviewStatus === "rejected"}>Mark Rejected</button>
          <button onClick={() => void onDeleteProject(project.id)} disabled={deletingProjectId === project.id}>
            {deletingProjectId === project.id ? "Deleting..." : "Delete Project"}
          </button>
        </div>
      </section>

      <div className="split-row">
        <section className="box">
          <h2>Preview</h2>
          {render?.videoPath ? (
            <video controls key={project.id} poster={mediaPath(render.posterPath, previewStamp)} src={mediaPath(render.videoPath, previewStamp)} />
          ) : (
            <p>Render pending.</p>
          )}
        </section>

        <section className="box">
          <h2>Audio Summary</h2>
          <table className="info-table">
            <tbody>
              <tr><th>Music track</th><td>{sound?.musicTrackLabel ?? "Pending"}</td></tr>
              <tr><th>Music source</th><td>{sound?.musicSource ?? "Pending"}</td></tr>
              <tr><th>Music asset</th><td>{sound?.musicTrackPath ?? sound?.musicPath ?? "Pending"}</td></tr>
              <tr><th>Music reason</th><td>{sound?.musicSelectionReason ?? "n/a"}</td></tr>
              <tr><th>Ambience</th><td>{sound?.ambienceTrackLabel ?? "Pending"}</td></tr>
              <tr><th>Ambience source</th><td>{sound?.ambienceSource ?? "Pending"}</td></tr>
              <tr><th>Ambience asset</th><td>{sound?.ambienceTrackPath ?? sound?.ambiencePath ?? "Pending"}</td></tr>
              <tr><th>SFX status</th><td>{sound?.sfxEnabled ? "Enabled" : sound?.sfxDisabledReason ?? "Disabled"}</td></tr>
              <tr><th>Requested cues</th><td>{sound?.cuePlanningSkipped ? "Cue planning skipped while SFX are disabled." : sound?.requestedCueLabels?.join(", ") || "No editorial cue plan selected"}</td></tr>
              <tr><th>Cues used</th><td>{sound?.cuePlanningSkipped ? "SFX disabled in the normal pipeline." : sound?.cues.map((cue) => `${cue.label} (${cue.source})`).join(", ") || "No cues matched in the final mix"}</td></tr>
              <tr><th>Unused requested cues</th><td>{sound?.cuePlanningSkipped ? "n/a while disabled" : sound?.unmatchedCueLabels?.join(", ") || "none"}</td></tr>
              <tr><th>Rejected cues</th><td>{sound?.cuePlanningSkipped ? "n/a while disabled" : sound?.rejectedCueDiagnostics?.map((cue) => `${cue.label}: ${cue.reason}`).join(" | ") || "none recorded"}</td></tr>
              <tr><th>Audio manifest</th><td>{sound?.audioManifestPath ?? "Pending"}</td></tr>
              <tr><th>Mix gains</th><td>{sound ? `music ${sound.settings.musicGain.toFixed(2)} / ambience ${sound.settings.ambienceGain.toFixed(2)} / sfx ${sound.settings.sfxGain.toFixed(2)}` : "Pending"}</td></tr>
              <tr><th>Narration</th><td>{formatDb(sound?.analysis.narration.meanVolumeDb)}</td></tr>
              <tr><th>Music</th><td>{formatDb(sound?.analysis.music.meanVolumeDb)}</td></tr>
              <tr><th>Ambience</th><td>{formatDb(sound?.analysis.ambience.meanVolumeDb)}</td></tr>
              <tr><th>Final mix</th><td>{formatDb(sound?.analysis.mixed.meanVolumeDb)}</td></tr>
            </tbody>
          </table>
        </section>
      </div>

      <section className="box">
        <h2>Production Checks</h2>
        <table className="info-table">
          <tbody>
            <tr><th>Full title rendered</th><td>{project.validation?.fullTitleRendered ? "Yes" : project.validation ? "No" : "Pending"}</td></tr>
            <tr><th>Title truncated</th><td>{project.validation?.titleTruncated ? "Yes" : project.validation ? "No" : "Pending"}</td></tr>
            <tr><th>Title line count</th><td>{project.validation?.titleLineCount ?? "Pending"}</td></tr>
            <tr><th>Requested voice honored</th><td>{project.validation?.requestedVoiceHonored ? "Yes" : project.validation ? "No" : "Pending"}</td></tr>
            <tr><th>AI image cap respected</th><td>{project.validation?.aiImageWithinCap ? "Yes" : project.validation ? "No" : "Pending"}</td></tr>
            <tr><th>Cue fallback used</th><td>{project.validation?.cueFallbackUsed ? "Yes" : project.validation ? "No" : "Pending"}</td></tr>
            <tr><th>Low-quality cues rejected</th><td>{project.validation?.lowQualityCueRejectedCount ?? "Pending"}</td></tr>
            <tr><th>Narration duration</th><td>{project.validation?.narrationDurationSeconds?.toFixed(2) ?? "Pending"}s</td></tr>
            <tr><th>Subtitle end</th><td>{project.validation?.subtitleEndSeconds?.toFixed(2) ?? "Pending"}s</td></tr>
            <tr><th>Visual plan end</th><td>{project.validation?.visualPlanDurationSeconds?.toFixed(2) ?? "Pending"}s</td></tr>
            <tr><th>Render target</th><td>{project.validation?.targetRenderDurationSeconds?.toFixed(2) ?? "Pending"}s</td></tr>
            <tr><th>Final render duration</th><td>{project.validation?.finalRenderDurationSeconds?.toFixed(2) ?? "Pending"}s</td></tr>
            <tr><th>Render duration safe</th><td>{project.validation?.renderDurationSafe ? "Yes" : project.validation ? "No" : "Pending"}</td></tr>
            <tr>
              <th>Subscribe overlay</th>
              <td>
                {render?.subscribeOverlay
                  ? render.subscribeOverlay.applied
                    ? `Applied at ${render.subscribeOverlay.startSeconds?.toFixed(2) ?? "n/a"}s for ${render.subscribeOverlay.durationSeconds?.toFixed(2) ?? "n/a"}s, width ${render.subscribeOverlay.width ?? "n/a"}px, top ${render.subscribeOverlay.topMargin ?? "n/a"}px.`
                    : render.subscribeOverlay.skippedReason ?? (render.subscribeOverlay.enabled ? "Skipped" : "Disabled")
                  : "Pending"}
              </td>
            </tr>
            <tr><th>Banned filler count</th><td>{project.validation?.bannedFillerCount ?? "Pending"}</td></tr>
            <tr><th>Missing context flags</th><td>{project.validation?.missingContextFlags.join(" | ") || "none recorded"}</td></tr>
            <tr><th>Selected images</th><td>{project.validation?.selectedImageCount ?? "Pending"}</td></tr>
            <tr><th>Selected images used</th><td>{project.validation?.selectedImagesUsedCount ?? "Pending"}</td></tr>
            <tr><th>Skipped selected images</th><td>{project.validation?.skippedSelectedImageIds.join(" | ") || "none recorded"}</td></tr>
            <tr><th>Repeated images</th><td>{project.validation?.repeatImageIds.join(" | ") || "none recorded"}</td></tr>
            <tr><th>Hold summary</th><td>{project.validation?.holdDurationsSummary.join(" | ") || "Pending"}</td></tr>
            <tr><th>Approved-only generation</th><td>{project.validation?.generatedFromApprovedOnly ? "Yes" : project.validation ? "No" : "Pending"}</td></tr>
            <tr><th>Visual beat summary</th><td>{project.validation?.visualBeatPlanSummary.join(" | ") || "Pending"}</td></tr>
          </tbody>
        </table>
      </section>

      <section className="box">
        <h2>Audio Asset Verification</h2>
        <table className="info-table">
          <tbody>
            <tr>
              <th>Rendered music file</th>
              <td>{sound?.musicPath ?? "Pending"}</td>
            </tr>
            <tr>
              <th>Rendered ambience file</th>
              <td>{sound?.ambiencePath ?? "Pending"}</td>
            </tr>
            <tr>
              <th>Mixed audio file</th>
              <td>{sound?.mixedPath ?? "Pending"}</td>
            </tr>
          </tbody>
        </table>
        <div className="box nested-box">
          <h2>Placed Cues</h2>
          <ul className="plain-list compact-list">
            {sound?.cuePlanningSkipped ? <li>{sound.sfxDisabledReason ?? "SFX are disabled for this pass."}</li> : null}
            {(sound?.cues ?? []).map((cue) => (
              <li key={`${project.id}-${cue.id}`}>
                <strong>{cue.label}</strong> at {formatCueTime(cue.startMs)} for {formatCueTime(cue.durationMs)} | gain {cue.gain.toFixed(2)} | {cue.source} | {cue.filePath}
              </li>
            ))}
            {!sound?.cuePlanningSkipped && !sound?.cues?.length ? <li>No real cues landed in the final mix.</li> : null}
          </ul>
        </div>
        <div className="box nested-box">
          <h2>Rejected Cue Attempts</h2>
          <ul className="plain-list compact-list">
            {sound?.cuePlanningSkipped ? <li>Rejected cue attempts are not recorded while SFX are disabled.</li> : null}
            {(sound?.rejectedCueDiagnostics ?? []).map((cue, index) => (
              <li key={`${project.id}-rejected-${index}`}>
                <strong>{cue.label}</strong>: {cue.reason}
                {cue.candidatePath ? ` | ${cue.candidatePath}` : ""}
              </li>
            ))}
            {!sound?.cuePlanningSkipped && !sound?.rejectedCueDiagnostics?.length ? <li>No rejected cue attempts recorded.</li> : null}
          </ul>
        </div>
      </section>

      <div className="split-row">
        <section className="box">
          <h2>Script</h2>
          <pre>{script?.text ?? "Script pending."}</pre>
        </section>

        <section className="box">
          <h2>Project Notes</h2>
          <ul className="plain-list compact-list">
            {(project.logs ?? []).slice(-12).map((log, index) => <li key={`${project.id}-${index}`}>{log}</li>)}
            {!project.logs?.length ? <li>No logs yet.</li> : null}
          </ul>
        </section>
      </div>

      <section className="box">
        <h2>Assets</h2>
        <div className="asset-grid">
          {(project.assets ?? []).map((asset) => (
            <figure key={asset.id} className="asset-figure">
              {asset.mediaKind === "video" ? (
                <video src={mediaPath(asset.localPath, previewStamp)} muted playsInline controls preload="metadata" />
              ) : mediaPath(asset.preparedPath ?? asset.localPath, previewStamp) ? (
                <img src={mediaPath(asset.preparedPath ?? asset.localPath, previewStamp)} alt={asset.title} />
              ) : null}
              <figcaption>
                <strong>{asset.title}</strong>
                <br />
                {asset.query}
                <br />
                <span>{asset.provider} / {asset.mediaKind ?? "image"}</span>
                {asset.beatIds?.length ? (
                  <>
                    <br />
                    <span>beats: {asset.beatIds.join(", ")}</span>
                  </>
                ) : null}
                {asset.provider === "openai-image" && asset.searchText ? (
                  <>
                    <br />
                    <span>prompt: {asset.searchText}</span>
                  </>
                ) : null}
              </figcaption>
            </figure>
          ))}
          {!project.assets?.length ? <p>No asset data.</p> : null}
        </div>
      </section>
    </>
  );
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("unapproved");
  const [leads, setLeads] = useState<StoryLeadRecord[]>([]);
  const [candidates, setCandidates] = useState<StoryCandidate[]>([]);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [runtimeStatus, setRuntimeStatus] = useState<RuntimeStatusPayload | null>(null);
  const [leadStatus, setLeadStatus] = useState<StoryLeadDiscoveryStatusPayload | null>(null);
  const [discoveryModeStatus, setDiscoveryModeStatus] = useState<DiscoveryModeStatusPayload | null>(null);
  const [storageSummary, setStorageSummary] = useState<StorageSummaryPayload | null>(null);
  const [selectedLeadId, setSelectedLeadId] = useState<string | undefined>();
  const [selectedApprovedId, setSelectedApprovedId] = useState<string | undefined>();
  const [selectedProjectId, setSelectedProjectId] = useState<string | undefined>();
  const [selectedSearchLane, setSelectedSearchLane] = useState("");
  const [forceFreshSearch, setForceFreshSearch] = useState(true);
  const [isFindingLeads, setIsFindingLeads] = useState(false);
  const [isToppingUpLeads, setIsToppingUpLeads] = useState(false);
  const [isRefreshingSurfacedLeads, setIsRefreshingSurfacedLeads] = useState(false);
  const [isRunningBackgroundCycle, setIsRunningBackgroundCycle] = useState(false);
  const [isStartingDiscoveryMode, setIsStartingDiscoveryMode] = useState(false);
  const [isStoppingDiscoveryMode, setIsStoppingDiscoveryMode] = useState(false);
  const [message, setMessage] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string | undefined>();
  const [prepActionStatus, setPrepActionStatus] = useState<PrepActionStatus | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [titleCardSubtitleDraft, setTitleCardSubtitleDraft] = useState("");
  const [scriptDraft, setScriptDraft] = useState("");
  const [selectedMusicDraft, setSelectedMusicDraft] = useState("");
  const [selectedCueDraft, setSelectedCueDraft] = useState<string[]>([]);
  const [includeSubscribeOverlayDraft, setIncludeSubscribeOverlayDraft] = useState(true);
  const [draftSourceCandidateId, setDraftSourceCandidateId] = useState<string | undefined>();
  const [aiHintDraft, setAiHintDraft] = useState("");
  const [aiHintDrafts, setAiHintDrafts] = useState<string[]>([]);
  const [editorialAiImageCountDraft, setEditorialAiImageCountDraft] = useState(0);
  const [uploadTitleDraft, setUploadTitleDraft] = useState("");
  const [uploadDescriptionDraft, setUploadDescriptionDraft] = useState("");
  const [uploadBeatIdDraft, setUploadBeatIdDraft] = useState("");
  const [uploadPlacementHintDraft, setUploadPlacementHintDraft] = useState("");
  const [uploadImageUrlDraft, setUploadImageUrlDraft] = useState("");
  const [uploadSourcePageUrlDraft, setUploadSourcePageUrlDraft] = useState("");
  const [uploadCreditLicenseDraft, setUploadCreditLicenseDraft] = useState("");
  const [pendingUploadItems, setPendingUploadItems] = useState<PendingUploadItem[]>([]);
  const [hiddenMusicChoiceKeys, setHiddenMusicChoiceKeys] = useState<string[]>(() => {
    try {
      const raw = typeof window !== "undefined" ? window.localStorage.getItem("dark-archive-hidden-music") : null;
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const [rewriteSuggestion, setRewriteSuggestion] = useState<ScriptRewriteSuggestion | null>(null);
  const [editorialStatus, setEditorialStatus] = useState<string | undefined>();
  const [isSavingEditorial, setIsSavingEditorial] = useState(false);
  const [isGeneratingEditorial, setIsGeneratingEditorial] = useState(false);
  const [isCreatingManualProject, setIsCreatingManualProject] = useState(false);
  const [isUploadingVisuals, setIsUploadingVisuals] = useState(false);
  const [isImprovingScript, setIsImprovingScript] = useState(false);
  const [useAiAssistForNextGenerate, setUseAiAssistForNextGenerate] = useState(false);
  const [togglingVisualIds, setTogglingVisualIds] = useState<string[]>([]);
  const [transitioningCandidateId, setTransitioningCandidateId] = useState<string | undefined>();
  const [transitioningCandidateLabel, setTransitioningCandidateLabel] = useState<string | undefined>();
  const [deletingCandidateId, setDeletingCandidateId] = useState<string | undefined>();
  const [deletingProjectId, setDeletingProjectId] = useState<string | undefined>();
  const [cleaningStorageAction, setCleaningStorageAction] = useState<StorageCleanupAction | undefined>();
  const lastDiscoveryCycleKeyRef = useRef("");
  const lastDiscoveryModeRef = useRef<DiscoveryModeStatusPayload["mode"] | undefined>(undefined);

  const currentGeneratingProject = projects.find((project) => inProgressProjectStates.has(project.status)) ?? null;
  const latestProject = [...projects].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0] ?? null;
  const latestReadyProject =
    projects.find((project) => project.status === "ready" && Boolean(project.renders?.short?.videoPath)) ??
    projects.find((project) => project.status === "ready") ??
    null;
  const orderedProjects = [...projects].sort((left, right) => {
    const leftRank = inProgressProjectStates.has(left.status) ? 0 : left.status === "ready" ? 1 : 2;
    const rightRank = inProgressProjectStates.has(right.status) ? 0 : right.status === "ready" ? 1 : 2;
    if (leftRank !== rightRank) {
      return leftRank - rightRank;
    }

    return right.updatedAt.localeCompare(left.updatedAt);
  });
  const unapprovedLeads = [...leads].sort(
    (left, right) =>
      (left.surfacedRank ?? Number.MAX_SAFE_INTEGER) - (right.surfacedRank ?? Number.MAX_SAFE_INTEGER) ||
      right.evidenceBundleStrength - left.evidenceBundleStrength ||
      right.documentationStrengthScore - left.documentationStrengthScore ||
      left.title.localeCompare(right.title)
  );
  const approvedCandidates = candidates
    .filter((candidate) => candidate.state === "approved")
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  const latestPreparedCandidate =
    [...candidates]
      .filter((candidate) => candidate.preparedAt)
      .sort((left, right) => (right.preparedAt ?? "").localeCompare(left.preparedAt ?? ""))[0] ?? null;
  const latestPrepBatchId = latestPreparedCandidate?.prepBatchId;
  const discoveryVersionLabel = leadStatus?.discoveryVersion ?? "n/a";
  const discoveryModeActive = discoveryModeStatus?.mode === "running" || discoveryModeStatus?.mode === "stopping";
  const latestDiscoveryCycle = discoveryModeStatus?.recentCycles[0] ?? null;
  const primaryDiscoveryLanes = DISCOVERY_LANES.filter((lane) => lane.id !== "recent-cases");
  const advancedDiscoveryLanes = DISCOVERY_LANES.filter((lane) => lane.id === "recent-cases");
  const lastActionRemoteSearch = leadStatus?.lastActionType === "remote-search";
  const lastActionEstimatedCostUsd =
    leadStatus?.lastActionType === "remote-search" ? leadStatus?.lastFindEstimatedSearchCostUsd ?? 0 : 0;
  const lastActionDeepFetchCount =
    leadStatus?.lastActionType === "remote-search" ? leadStatus?.lastFindDeepFetchCount ?? 0 : 0;
  const selectedUnapproved = unapprovedLeads.find((lead) => lead.id === selectedLeadId) ?? unapprovedLeads[0] ?? null;
  const selectedApproved = approvedCandidates.find((candidate) => candidate.id === selectedApprovedId) ?? approvedCandidates[0] ?? null;
  const selectedApprovedSearchQueries = buildCandidateSearchQueries(selectedApproved);
  const selectedProject =
    orderedProjects.find((project) => project.id === selectedProjectId) ?? currentGeneratingProject ?? latestReadyProject ?? latestProject ?? null;
  const draftBaselineCandidate =
    (draftSourceCandidateId
      ? candidates.find((candidate) => candidate.id === draftSourceCandidateId) ?? null
      : null) ?? selectedApproved;
  const draftBaselineTitle = draftBaselineCandidate?.title ?? "";
  const draftBaselineTitleCardSubtitle = draftBaselineCandidate?.titleCardSubtitle ?? "";
  const draftBaselineScript = draftBaselineCandidate?.editorialScriptText ?? draftBaselineCandidate?.scriptPreview?.text ?? "";
  const draftBaselineMusic = selectedMusicKey(draftBaselineCandidate);
  const draftBaselineCues = draftBaselineCandidate?.editorialAudioPlan?.selectedCueLabels ?? draftBaselineCandidate?.editorialAudioPlan?.cueCategories ?? [];
  const draftBaselineIncludeSubscribeOverlay = draftBaselineCandidate?.includeSubscribeOverlay ?? true;
  const draftBaselineHints = draftBaselineCandidate?.editorialAiHints ?? [];
  const draftBaselineAiImageCount = draftBaselineCandidate?.editorialAiImageCount ?? 0;
  const editorIsDirty = Boolean(
    draftSourceCandidateId &&
      (titleDraft !== draftBaselineTitle ||
        titleCardSubtitleDraft !== draftBaselineTitleCardSubtitle ||
        scriptDraft !== draftBaselineScript ||
        selectedMusicDraft !== draftBaselineMusic ||
        !sameStringList(selectedCueDraft, draftBaselineCues) ||
        includeSubscribeOverlayDraft !== draftBaselineIncludeSubscribeOverlay ||
        !sameStringList(aiHintDrafts, draftBaselineHints) ||
        editorialAiImageCountDraft !== draftBaselineAiImageCount ||
        Boolean(aiHintDraft.trim()) ||
        Boolean(uploadTitleDraft.trim()) ||
        Boolean(uploadDescriptionDraft.trim()) ||
        Boolean(uploadBeatIdDraft.trim()) ||
        Boolean(uploadPlacementHintDraft.trim()) ||
        Boolean(uploadImageUrlDraft.trim()) ||
        Boolean(uploadSourcePageUrlDraft.trim()) ||
        Boolean(uploadCreditLicenseDraft.trim()) ||
        pendingUploadItems.length > 0 ||
        useAiAssistForNextGenerate)
  );

  const clearPendingUploadItems = (): void => {
    setPendingUploadItems((current) => {
      current.forEach((item) => {
        if (item.previewUrl?.startsWith("blob:")) {
          URL.revokeObjectURL(item.previewUrl);
        }
      });
      return [];
    });
  };
  const markPendingUploads = (status: PendingUploadItem["status"], errorMessage?: string, uploadIds?: Set<string>): void => {
    setPendingUploadItems((current) =>
      current.map((item) =>
        uploadIds && !uploadIds.has(item.id)
          ? item
          : {
              ...item,
              status,
              errorMessage
            }
      )
    );
  };

  const removePendingUploadItemsById = (uploadIds: Set<string>): void => {
    setPendingUploadItems((current) => {
      current.forEach((item) => {
        if (uploadIds.has(item.id) && item.previewUrl?.startsWith("blob:")) {
          URL.revokeObjectURL(item.previewUrl);
        }
      });
      return current.filter((item) => !uploadIds.has(item.id));
    });
  };

  const syncDrafts = (candidate?: StoryCandidate | null): void => {
    setTitleDraft(candidate?.title ?? "");
    setTitleCardSubtitleDraft(candidate?.titleCardSubtitle ?? "");
    setScriptDraft(candidate?.editorialScriptText ?? candidate?.scriptPreview?.text ?? "");
    setSelectedMusicDraft(selectedMusicKey(candidate));
    setSelectedCueDraft(candidate?.editorialAudioPlan?.selectedCueLabels ?? candidate?.editorialAudioPlan?.cueCategories ?? []);
    setIncludeSubscribeOverlayDraft(candidate?.includeSubscribeOverlay ?? true);
    setDraftSourceCandidateId(candidate?.id);
    setAiHintDraft("");
    setAiHintDrafts(candidate?.editorialAiHints ?? []);
    setEditorialAiImageCountDraft(candidate?.editorialAiImageCount ?? 0);
    setUploadTitleDraft("");
    setUploadDescriptionDraft("");
    setUploadBeatIdDraft("");
    setUploadPlacementHintDraft("");
    setUploadImageUrlDraft("");
    setUploadSourcePageUrlDraft("");
    setUploadCreditLicenseDraft("");
    clearPendingUploadItems();
    setRewriteSuggestion(null);
    setEditorialStatus(undefined);
    setUseAiAssistForNextGenerate(false);
  };

  const upsertCandidateInState = (candidate: StoryCandidate): void => {
    setCandidates((current) => {
      const next = current.filter((entry) => entry.id !== candidate.id);
      next.push(candidate);
      return next;
    });
  };

  const addAiHint = (): void => {
    const normalized = aiHintDraft.trim();
    if (!normalized) {
      return;
    }

    setAiHintDrafts((current) => (current.some((entry) => entry.toLowerCase() === normalized.toLowerCase()) ? current : [...current, normalized]));
    setAiHintDraft("");
  };

  const removeAiHint = (value: string): void => {
    setAiHintDrafts((current) => current.filter((entry) => entry !== value));
  };

  const addPendingUploadFiles = (files: FileList | File[] | null): void => {
    const candidateId = selectedApproved?.id;
    if (!candidateId) {
      setEditorialStatus("Select an Editor Stage story before importing visuals.");
      return;
    }

    const nextFiles = files ? Array.from(files) : [];
    if (!nextFiles.length) {
      return;
    }

    const uploadItems = nextFiles.map((file) => ({
        id: `${file.name}-${file.size}-${Math.random().toString(36).slice(2, 8)}`,
        kind: "file" as const,
        file,
        previewUrl: URL.createObjectURL(file),
        mediaKind: uploadMediaKind(file),
        displayName: file.name,
        status: "queued" as const
      }));
    setPendingUploadItems((current) => [...current, ...uploadItems]);
    setEditorialStatus(`Importing ${uploadItems.length} file${uploadItems.length === 1 ? "" : "s"} into the visual set...`);
    void uploadCandidateVisuals(candidateId, uploadItems);
  };

  const queueRemoteUpload = (input: { imageUrl?: string; sourcePageUrl?: string }): void => {
    const candidateId = selectedApproved?.id;
    if (!candidateId) {
      setEditorialStatus("Select an Editor Stage story before importing visuals.");
      return;
    }

    const imageUrl = normalizeHttpUrl(input.imageUrl ?? "");
    const sourcePageUrl = normalizeHttpUrl(input.sourcePageUrl ?? "");
    if (!imageUrl && !sourcePageUrl) {
      setEditorialStatus("Paste a direct image URL or a source page URL first.");
      return;
    }

    const preferredUrl = imageUrl ?? sourcePageUrl!;
    const displayName = (() => {
      try {
        const parsed = new URL(preferredUrl);
        return decodeURIComponent(parsed.pathname.split("/").filter(Boolean).pop() ?? parsed.hostname);
      } catch {
        return preferredUrl;
      }
    })();

    const uploadItem: PendingUploadItem = {
        id: `remote-${Math.random().toString(36).slice(2, 10)}`,
        kind: imageUrl ? "remote-image" : "source-page",
        mediaKind: "image",
        previewUrl: imageUrl,
        displayName,
        imageUrl,
        sourcePageUrl,
        status: "queued"
      };

    setPendingUploadItems((current) => [...current, uploadItem]);
    setUploadImageUrlDraft("");
    setUploadSourcePageUrlDraft("");
    setEditorialStatus(`Importing ${imageUrl ? "image URL" : "source page"} into the visual set...`);
    void uploadCandidateVisuals(candidateId, [uploadItem]);
  };

  const handleUploadTrayPaste = (event: ClipboardEvent<HTMLDivElement>): void => {
    const clipboardFiles = Array.from(event.clipboardData.files ?? []);
    if (clipboardFiles.length) {
      event.preventDefault();
      addPendingUploadFiles(clipboardFiles);
      return;
    }

    const text = event.clipboardData.getData("text/plain")?.trim();
    const normalizedUrl = normalizeHttpUrl(text ?? "");
    if (!normalizedUrl) {
      return;
    }

    event.preventDefault();
    if (isProbablyImageUrl(normalizedUrl)) {
      queueRemoteUpload({ imageUrl: normalizedUrl });
    } else {
      queueRemoteUpload({ sourcePageUrl: normalizedUrl });
    }
  };

  const removePendingUploadItem = (uploadId: string): void => {
    setPendingUploadItems((current) => {
      const item = current.find((entry) => entry.id === uploadId);
      if (item?.previewUrl?.startsWith("blob:")) {
        URL.revokeObjectURL(item.previewUrl);
      }
      return current.filter((entry) => entry.id !== uploadId);
    });
  };

  const hideMusicChoice = (label: string, source?: string, localPath?: string): void => {
    const key = musicChoiceKey(label, source, localPath);
    setHiddenMusicChoiceKeys((current) => (current.includes(key) ? current : [...current, key]));
    if (selectedMusicDraft === key) {
      setSelectedMusicDraft("");
    }
  };

  const showAllMusicChoices = (): void => {
    setHiddenMusicChoiceKeys([]);
  };

  const discardDraftChanges = (): void => {
    syncDrafts(selectedApproved);
    setMessage("Discarded unsaved editorial changes.");
  };

  const selectApprovedCandidate = (candidateId: string): void => {
    if (candidateId === selectedApprovedId) {
      return;
    }

    if (editorIsDirty) {
      const confirmed = window.confirm("Discard the current unsaved editorial changes and switch stories?");
      if (!confirmed) {
        return;
      }
    }

    setSelectedApprovedId(candidateId);
  };

  const refreshCandidates = async (options?: { preserveDirtyEditor?: boolean }): Promise<StoryCandidate[]> => {
    const response = await apiFetch("/api/candidates");
    if (!response.ok) {
      throw new Error(await toErrorMessage(response, "Unable to load candidates."));
    }

    const payload = (await response.json()) as StoryCandidate[];
    const protectedCandidate =
      options?.preserveDirtyEditor && draftSourceCandidateId
        ? candidates.find((candidate) => candidate.id === draftSourceCandidateId) ?? null
        : null;
    const nextPayload = protectedCandidate
      ? payload.some((candidate) => candidate.id === protectedCandidate.id)
        ? payload.map((candidate) => (candidate.id === protectedCandidate.id ? protectedCandidate : candidate))
        : [protectedCandidate, ...payload]
      : payload;
    setCandidates(nextPayload);
    setSelectedApprovedId((current) => {
      if (options?.preserveDirtyEditor && draftSourceCandidateId && current === draftSourceCandidateId) {
        return current;
      }
      if (current && nextPayload.some((candidate) => candidate.id === current && candidate.state === "approved")) {
        return current;
      }
      return nextPayload.find((candidate) => candidate.state === "approved")?.id;
    });
    return nextPayload;
  };

  const refreshLeads = async (): Promise<StoryLeadRecord[]> => {
    const response = await apiFetch("/api/leads");
    if (!response.ok) {
      throw new Error(await toErrorMessage(response, "Unable to load story leads."));
    }

    const payload = (await response.json()) as StoryLeadRecord[];
    setLeads(payload);
    setSelectedLeadId((current) => {
      if (current && payload.some((lead) => lead.id === current)) {
        return current;
      }
      return payload[0]?.id;
    });
    return payload;
  };

  const refreshProjects = async (): Promise<ProjectRecord[]> => {
    const response = await apiFetch("/api/projects");
    if (!response.ok) {
      throw new Error(await toErrorMessage(response, "Unable to load generated projects."));
    }

    const payload = (await response.json()) as ProjectRecord[];
    setProjects(payload);
    setSelectedProjectId((current) => {
      if (current && payload.some((project) => project.id === current)) {
        return current;
      }
      return [...payload]
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0]
        ?.id;
    });
    return payload;
  };

  const refreshRuntimeStatus = async (): Promise<void> => {
    const response = await apiFetch("/api/runtime");
    if (!response.ok) {
      throw new Error(await toErrorMessage(response, "Unable to load runtime status."));
    }

    setRuntimeStatus((await response.json()) as RuntimeStatusPayload);
  };

  const refreshLeadStatus = async (): Promise<StoryLeadDiscoveryStatusPayload> => {
    const response = await apiFetch("/api/leads/status");
    if (!response.ok) {
      throw new Error(await toErrorMessage(response, "Unable to load story lead status."));
    }

    const payload = (await response.json()) as StoryLeadDiscoveryStatusPayload;
    setLeadStatus(payload);
    return payload;
  };

  const refreshDiscoveryModeStatus = async (): Promise<DiscoveryModeStatusPayload> => {
    const response = await apiFetch("/api/leads/background-collection");
    if (!response.ok) {
      throw new Error(await toErrorMessage(response, "Unable to load background collection status."));
    }

    const payload = (await response.json()) as DiscoveryModeStatusPayload;
    setDiscoveryModeStatus(payload);
    return payload;
  };

  const refreshStorageSummary = async (): Promise<void> => {
    const response = await apiFetch("/api/storage");
    if (!response.ok) {
      throw new Error(await toErrorMessage(response, "Unable to load storage summary."));
    }

    setStorageSummary((await response.json()) as StorageSummaryPayload);
  };

  const refreshAll = async (options?: { preserveDirtyEditor?: boolean; skipCandidates?: boolean }): Promise<void> => {
    const tasks: Array<Promise<unknown>> = [refreshProjects(), refreshRuntimeStatus(), refreshLeadStatus(), refreshDiscoveryModeStatus(), refreshLeads()];
    if (!options?.skipCandidates) {
      tasks.push(refreshCandidates({ preserveDirtyEditor: options?.preserveDirtyEditor }));
    }
    await Promise.all(tasks);
    setLastRefreshedAt(new Date().toISOString());
  };
  const syncLeadDashboard = async (): Promise<{
    leads: StoryLeadRecord[];
    leadStatus: StoryLeadDiscoveryStatusPayload;
    refreshedAt: string;
  }> => {
    const [nextLeads, nextLeadStatus] = await Promise.all([refreshLeads(), refreshLeadStatus()]);
    const refreshedAt = new Date().toISOString();
    setLastRefreshedAt(refreshedAt);
    return {
      leads: nextLeads,
      leadStatus: nextLeadStatus,
      refreshedAt
    };
  };
  const refreshStorageSummaryInBackground = (): void => {
    void refreshStorageSummary().catch(() => undefined);
  };

  const applyBackgroundCycleFeedback = (
    runnerStatus: DiscoveryModeStatusPayload,
    leadDashboard: {
      leads: StoryLeadRecord[];
      leadStatus: StoryLeadDiscoveryStatusPayload;
      refreshedAt: string;
    }
  ): void => {
    const nextFeedback = buildDiscoveryCycleFeedback(runnerStatus.recentCycles[0], leadDashboard.leadStatus);
    setPrepActionStatus({
      tone: nextFeedback.tone,
      message: nextFeedback.message,
      updatedAt: leadDashboard.refreshedAt,
      details: nextFeedback.details
    });
  };

  useEffect(() => {
    void Promise.all([refreshAll(), refreshStorageSummary()]).catch((loadError) => {
      setError(loadError instanceof Error ? loadError.message : "Unable to load dashboard.");
    });
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem("dark-archive-hidden-music", JSON.stringify(hiddenMusicChoiceKeys));
    }
  }, [hiddenMusicChoiceKeys]);

  useEffect(() => {
    if (!projects.some((project) => inProgressProjectStates.has(project.status))) {
      return;
    }

    const interval = window.setInterval(() => {
      void refreshProjects()
        .then(async (nextProjects) => {
          if (!nextProjects.some((project) => inProgressProjectStates.has(project.status))) {
            if (editorIsDirty) {
              await refreshLeadStatus();
              return;
            }
            await Promise.all([refreshCandidates({ preserveDirtyEditor: true }), refreshLeadStatus(), refreshLeads()]);
          }
          return undefined;
        })
        .then(() => setLastRefreshedAt(new Date().toISOString()))
        .catch(() => undefined);
    }, 6000);

    return () => window.clearInterval(interval);
  }, [projects, editorIsDirty]);

  useEffect(() => {
    if (!discoveryModeActive) {
      return;
    }

    const interval = window.setInterval(() => {
      void refreshDiscoveryModeStatus()
        .then(async (nextStatus) => {
          const nextCycleKey = latestCompletedDiscoveryCycleKey(nextStatus);
          const previousCycleKey = lastDiscoveryCycleKeyRef.current;
          const previousMode = lastDiscoveryModeRef.current;
          lastDiscoveryCycleKeyRef.current = nextCycleKey;
          lastDiscoveryModeRef.current = nextStatus.mode;
          if (nextCycleKey !== previousCycleKey || previousMode !== nextStatus.mode || Boolean(nextStatus.lastError)) {
            const leadDashboard = await syncLeadDashboard();
            if (nextCycleKey !== previousCycleKey && nextStatus.recentCycles[0]) {
              applyBackgroundCycleFeedback(nextStatus, leadDashboard);
            } else if (nextStatus.lastError) {
              setPrepActionStatus({
                tone: "error",
                message: nextStatus.lastError,
                updatedAt: leadDashboard.refreshedAt,
                details: nextStatus.recentCycles[0]?.details
              });
            }
          }
        })
        .catch(() => undefined);
    }, 4000);

    return () => window.clearInterval(interval);
  }, [discoveryModeActive]);

  useEffect(() => {
    lastDiscoveryCycleKeyRef.current = latestCompletedDiscoveryCycleKey(discoveryModeStatus);
    lastDiscoveryModeRef.current = discoveryModeStatus?.mode;
  }, [discoveryModeStatus?.mode, discoveryModeStatus?.recentCycles?.[0]?.cycleNumber, discoveryModeStatus?.recentCycles?.[0]?.finishedAt]);

  useEffect(
    () => () => {
      pendingUploadItems.forEach((item) => {
        if (item.previewUrl?.startsWith("blob:")) {
          URL.revokeObjectURL(item.previewUrl);
        }
      });
    },
    [pendingUploadItems]
  );

  useEffect(() => {
    if (!selectedApproved) {
      if (draftSourceCandidateId) {
        syncDrafts(undefined);
      }
      return;
    }

    if (selectedApproved.id !== draftSourceCandidateId) {
      syncDrafts(selectedApproved);
    }
  }, [selectedApproved?.id, draftSourceCandidateId]);

  const findNewStories = async (laneOverride?: DiscoveryLaneId): Promise<void> => {
    const activeLane = laneOverride;
    const activeLaneLabel = laneOverride ? discoveryLaneLabel(laneOverride) : "default story-first lanes";
    setError(undefined);
    setMessage(undefined);
    setIsFindingLeads(true);
    setPrepActionStatus({
      tone: "working",
      message: laneOverride
        ? `Running a fresh remote search for ${activeLaneLabel}${forceFreshSearch ? " with cache bypassed" : ""}...`
        : `Finding more stories with a fresh remote search across the default story-first lanes${forceFreshSearch ? " with cache bypassed" : ""}...`,
      updatedAt: new Date().toISOString(),
      details: undefined
    });

    try {
      const response = await apiFetch("/api/leads/find", {
        method: "POST",
        body: JSON.stringify({ lane: activeLane, forceFresh: forceFreshSearch })
      });
      if (!response.ok) {
        throw new Error(await toErrorMessage(response, "Unable to search for more stories."));
      }

      const actionStatus = (await response.json()) as StoryLeadDiscoveryStatusPayload;
      const { leadStatus: nextLeadStatus, refreshedAt } = await syncLeadDashboard();
      const nextFeedback = buildSearchFeedback(actionStatus, {
        laneLabel: activeLaneLabel,
        forceFresh: forceFreshSearch
      });
      setPrepActionStatus({
        tone: nextFeedback.tone,
        message: nextFeedback.message,
        updatedAt: refreshedAt,
        details: nextFeedback.details
      });
      setActiveTab("unapproved");
    } catch (refreshError) {
      setError(refreshError instanceof Error ? refreshError.message : "Unable to search for more stories.");
      setPrepActionStatus({
        tone: "error",
        message: refreshError instanceof Error ? refreshError.message : "Unable to search for more stories.",
        updatedAt: new Date().toISOString(),
        details: undefined
      });
    } finally {
      setIsFindingLeads(false);
    }
  };

  const topUpLeads = async (): Promise<void> => {
    setError(undefined);
    setMessage(undefined);
    setIsToppingUpLeads(true);
    setPrepActionStatus({
      tone: "working",
      message: "Topping up Unapproved from stored leads only. No new remote search will run...",
      updatedAt: new Date().toISOString(),
      details: undefined
    });

    try {
      const response = await apiFetch("/api/leads/top-up", {
        method: "POST",
        body: JSON.stringify({})
      });
        if (!response.ok) {
          throw new Error(await toErrorMessage(response, "Unable to top up surfaced story leads."));
        }

        const actionStatus = (await response.json()) as StoryLeadDiscoveryStatusPayload;
        const { leadStatus: nextLeadStatus, refreshedAt } = await syncLeadDashboard();
      const nextFeedback = buildQueueFeedback("top-up", actionStatus, nextLeadStatus);
      setPrepActionStatus({
        tone: nextFeedback.tone,
        message: nextFeedback.message,
        updatedAt: refreshedAt,
        details: nextFeedback.details
      });
      setActiveTab("unapproved");
    } catch (refreshError) {
      setError(refreshError instanceof Error ? refreshError.message : "Unable to top up surfaced story leads.");
      setPrepActionStatus({
        tone: "error",
        message: refreshError instanceof Error ? refreshError.message : "Unable to top up surfaced story leads.",
        updatedAt: new Date().toISOString(),
        details: undefined
      });
    } finally {
      setIsToppingUpLeads(false);
    }
  };

  const refreshSurfacedQueue = async (): Promise<void> => {
    setError(undefined);
    setMessage(undefined);
    setIsRefreshingSurfacedLeads(true);
    setPrepActionStatus({
      tone: "working",
      message: "Rebuilding Unapproved from stored leads only. No new remote search will run...",
      updatedAt: new Date().toISOString(),
      details: undefined
    });

    try {
      const response = await apiFetch("/api/leads/refresh-surfaced", {
        method: "POST",
        body: JSON.stringify({})
      });
        if (!response.ok) {
          throw new Error(await toErrorMessage(response, "Unable to refresh the surfaced queue."));
        }

        const actionStatus = (await response.json()) as StoryLeadDiscoveryStatusPayload;
        const { leadStatus: nextLeadStatus, refreshedAt } = await syncLeadDashboard();
      const nextFeedback = buildQueueFeedback("refresh", actionStatus, nextLeadStatus);
      setPrepActionStatus({
        tone: nextFeedback.tone,
        message: nextFeedback.message,
        updatedAt: refreshedAt,
        details: nextFeedback.details
      });
    } catch (refreshError) {
      setError(refreshError instanceof Error ? refreshError.message : "Unable to refresh the surfaced queue.");
      setPrepActionStatus({
        tone: "error",
        message: refreshError instanceof Error ? refreshError.message : "Unable to refresh the surfaced queue.",
        updatedAt: new Date().toISOString(),
        details: undefined
      });
      } finally {
        setIsRefreshingSurfacedLeads(false);
      }
    };

  const runBackgroundCollectionCycle = async (): Promise<void> => {
    setError(undefined);
    setMessage(undefined);
    setIsRunningBackgroundCycle(true);
    setPrepActionStatus({
      tone: "working",
      message: `Running one background collection cycle${forceFreshSearch ? " with cache bypassed" : ""}. This is still remote search, but it banks leads before reshaping the surfaced queue.`,
      updatedAt: new Date().toISOString(),
      details: undefined
    });

    try {
      const response = await apiFetch("/api/leads/background-collection/run-once", {
        method: "POST",
        body: JSON.stringify({ forceFresh: forceFreshSearch })
      });
      if (!response.ok) {
        throw new Error(await toErrorMessage(response, "Unable to run a background collection cycle."));
      }

      const runnerStatus = (await response.json()) as DiscoveryModeStatusPayload;
      setDiscoveryModeStatus(runnerStatus);
      const leadDashboard = await syncLeadDashboard();
      applyBackgroundCycleFeedback(runnerStatus, leadDashboard);
      setActiveTab("unapproved");
    } catch (cycleError) {
      setError(cycleError instanceof Error ? cycleError.message : "Unable to run a background collection cycle.");
      setPrepActionStatus({
        tone: "error",
        message: cycleError instanceof Error ? cycleError.message : "Unable to run a background collection cycle.",
        updatedAt: new Date().toISOString(),
        details: undefined
      });
    } finally {
      setIsRunningBackgroundCycle(false);
    }
  };

  const startDiscoveryMode = async (): Promise<void> => {
      setError(undefined);
      setMessage(undefined);
      setIsStartingDiscoveryMode(true);
      setPrepActionStatus({
        tone: "working",
        message: `Starting background collection across the default story-first lanes. This repeats remote search${forceFreshSearch ? " with cache bypassed" : ""} until you stop it, but stays on the free lead-collection path only.`,
        updatedAt: new Date().toISOString(),
        details: undefined
      });

      try {
        const response = await apiFetch("/api/leads/background-collection/start", {
          method: "POST",
          body: JSON.stringify({ intervalMs: 12000, forceFresh: forceFreshSearch })
        });
        if (!response.ok) {
          throw new Error(await toErrorMessage(response, "Unable to start background collection."));
        }

        const runnerStatus = (await response.json()) as DiscoveryModeStatusPayload;
        setDiscoveryModeStatus(runnerStatus);
        const { refreshedAt: updatedAt } = await syncLeadDashboard();
        setPrepActionStatus({
          tone: "success",
          message: runnerStatus.currentMessage ?? "Background collection started.",
          updatedAt,
          details: [
            `Background collection runs every ${Math.round(runnerStatus.intervalMs / 1000)} seconds.`,
            `Each cycle uses up to ${runnerStatus.searchCallBudget} search call${runnerStatus.searchCallBudget === 1 ? "" : "s"} and inspects up to ${runnerStatus.resultsPerSearch} result${runnerStatus.resultsPerSearch === 1 ? "" : "s"} per search.`,
            `It stops automatically once the bank holds about ${runnerStatus.targetUnsurfacedLeadCount} strong unsurfaced lead${runnerStatus.targetUnsurfacedLeadCount === 1 ? "" : "s"} or the daily search budget is reached.`,
            runnerStatus.estimatedMaxSearchCostUsdPerCycle !== undefined
              ? `Estimated max remote search cost per cycle: ${formatUsd(runnerStatus.estimatedMaxSearchCostUsdPerCycle)} based on configured You.com pricing assumptions.`
              : "Estimated remote search cost per cycle is unavailable until discovery pricing assumptions are configured."
          ]
        });
      } catch (startError) {
        setError(startError instanceof Error ? startError.message : "Unable to start background collection.");
        setPrepActionStatus({
          tone: "error",
          message: startError instanceof Error ? startError.message : "Unable to start background collection.",
          updatedAt: new Date().toISOString(),
          details: undefined
        });
      } finally {
        setIsStartingDiscoveryMode(false);
      }
    };

    const stopDiscoveryMode = async (): Promise<void> => {
      setError(undefined);
      setMessage(undefined);
      setIsStoppingDiscoveryMode(true);

      try {
        const response = await apiFetch("/api/leads/background-collection/stop", {
          method: "POST"
        });
        if (!response.ok) {
          throw new Error(await toErrorMessage(response, "Unable to stop background collection."));
        }

        const runnerStatus = (await response.json()) as DiscoveryModeStatusPayload;
        setDiscoveryModeStatus(runnerStatus);
        const { refreshedAt: updatedAt } = await syncLeadDashboard();
        setPrepActionStatus({
          tone: "success",
          message: runnerStatus.currentMessage ?? "Background collection stop requested.",
          updatedAt,
          details: runnerStatus.recentCycles[0]?.details
        });
      } catch (stopError) {
        setError(stopError instanceof Error ? stopError.message : "Unable to stop background collection.");
        setPrepActionStatus({
          tone: "error",
          message: stopError instanceof Error ? stopError.message : "Unable to stop background collection.",
          updatedAt: new Date().toISOString(),
          details: undefined
        });
      } finally {
        setIsStoppingDiscoveryMode(false);
      }
    };

  const updateLeadState = async (leadId: string, status: "rejected" | "archived" | "hidden"): Promise<void> => {
    setError(undefined);
    setMessage(status === "rejected" ? "Rejecting story lead..." : `Updating lead to ${status}...`);
    setTransitioningCandidateId(leadId);
    setTransitioningCandidateLabel(status === "rejected" ? "reject" : status);

    try {
      const response = await apiFetch(`/api/leads/${leadId}/state`, {
        method: "POST",
        body: JSON.stringify({ status })
      });
      if (!response.ok) {
        throw new Error(await toErrorMessage(response, "Unable to update story lead state."));
      }

      await Promise.all([refreshLeads(), refreshLeadStatus()]);
      setLastRefreshedAt(new Date().toISOString());
      setMessage(`Story lead marked ${status}.`);
    } catch (stateError) {
      setMessage(undefined);
      setError(stateError instanceof Error ? stateError.message : "Unable to update story lead state.");
    } finally {
      setTransitioningCandidateId(undefined);
      setTransitioningCandidateLabel(undefined);
    }
  };

  const updateCandidateState = async (candidateId: string, state: StoryCandidate["state"]): Promise<void> => {
    setError(undefined);
    setMessage(
      state === "ungenerated"
        ? "Moving story back to the unapproved lane..."
        : state === "archived"
          ? "Archiving story..."
          : state === "rejected"
            ? "Rejecting story..."
            : `Updating story to ${state}...`
    );
    setTransitioningCandidateId(candidateId);
    setTransitioningCandidateLabel(
      state === "ungenerated" ? "return" : state === "archived" ? "archive" : state === "rejected" ? "reject" : state
    );

    try {
      const response = await apiFetch(`/api/candidates/${candidateId}/state`, {
        method: "POST",
        body: JSON.stringify({ state })
      });
      if (!response.ok) {
        throw new Error(await toErrorMessage(response, "Unable to update candidate state."));
      }

      await Promise.all([refreshCandidates({ preserveDirtyEditor: true }), refreshLeadStatus(), refreshLeads()]);
      setLastRefreshedAt(new Date().toISOString());
      setMessage(`Candidate marked ${state}.`);
      if (state === "ungenerated") {
        setActiveTab("unapproved");
      }
    } catch (stateError) {
      setMessage(undefined);
      setError(stateError instanceof Error ? stateError.message : "Unable to update candidate state.");
    } finally {
      setTransitioningCandidateId(undefined);
      setTransitioningCandidateLabel(undefined);
    }
  };

  const approveCandidate = async (leadId: string): Promise<void> => {
    setError(undefined);
    setMessage("Approving story lead and preparing the deeper Editor Stage project...");
    setTransitioningCandidateId(leadId);
    setTransitioningCandidateLabel("approve");

    try {
      const response = await apiFetch(`/api/leads/${leadId}/approve`, { method: "POST" });
      if (!response.ok) {
        throw new Error(await toErrorMessage(response, "Unable to approve story lead."));
      }

      const candidate = (await response.json()) as StoryCandidate;
      upsertCandidateInState(candidate);
      setSelectedApprovedId(candidate.id);
      syncDrafts(candidate);
      setActiveTab("approved");
      await syncLeadDashboard();
      refreshStorageSummaryInBackground();
      setMessage(`Moved ${candidate.title} into Editor Stage.`);
    } catch (approveError) {
      setMessage(undefined);
      setError(approveError instanceof Error ? approveError.message : "Unable to approve story lead.");
    } finally {
      setTransitioningCandidateId(undefined);
      setTransitioningCandidateLabel(undefined);
    }
  };

  const createManualProject = async (): Promise<void> => {
    setError(undefined);
    setMessage("Creating a blank manual project...");
    setIsCreatingManualProject(true);
    setEditorialStatus("Creating a clean manual Editor Stage project. No discovery or research is running.");

    try {
      const response = await apiFetch("/api/candidates/manual", {
        method: "POST",
        body: JSON.stringify({})
      });
      if (!response.ok) {
        throw new Error(await toErrorMessage(response, "Unable to create a blank manual project."));
      }

      const candidate = (await response.json()) as StoryCandidate;
      upsertCandidateInState(candidate);
      setSelectedApprovedId(candidate.id);
      syncDrafts(candidate);
      setActiveTab("approved");
      setLastRefreshedAt(new Date().toISOString());
      setEditorialStatus("Blank manual project ready. Add a title, script, visuals, and music, then save.");
      setMessage("Blank manual project created in Editor Stage.");
    } catch (manualError) {
      setMessage(undefined);
      setError(manualError instanceof Error ? manualError.message : "Unable to create a blank manual project.");
      setEditorialStatus("Manual project creation failed.");
    } finally {
      setIsCreatingManualProject(false);
    }
  };

  const saveEditorialChanges = async (candidateId: string, announce = true): Promise<StoryCandidate | undefined> => {
    setError(undefined);
    if (announce) {
      setMessage("Saving editorial changes...");
    }
    setIsSavingEditorial(true);
    setEditorialStatus("Saving edits...");

    try {
      const currentCandidate = candidates.find((entry) => entry.id === candidateId) ?? selectedApproved;
      const selectedMusicChoice = currentCandidate?.editorialAudioPlan?.suggestedMusic.find(
        (choice) => musicChoiceSelectionKey(choice) === selectedMusicDraft
      );
      const response = await apiFetch(`/api/candidates/${candidateId}/editorial`, {
        method: "PATCH",
        body: JSON.stringify({
          title: titleDraft,
          titleCardSubtitle: titleCardSubtitleDraft,
          scriptText: scriptDraft,
          selectedMusicKey: selectedMusicDraft || undefined,
          selectedMusicLabel: selectedMusicChoice?.label,
          selectedCueLabels: selectedCueDraft,
          includeSubscribeOverlay: includeSubscribeOverlayDraft,
          editorialAiHints: aiHintDrafts,
          editorialAiImageCount: editorialAiImageCountDraft
        })
      });
      if (!response.ok) {
        throw new Error(await toErrorMessage(response, "Unable to save editorial changes."));
      }

      const candidate = (await response.json()) as StoryCandidate;
      upsertCandidateInState(candidate);
      setSelectedApprovedId(candidate.id);
      syncDrafts(candidate);
      setLastRefreshedAt(new Date().toISOString());
      if (announce) {
        setMessage(`Saved editorial changes for ${candidate.title}.`);
      }
      setEditorialStatus("Saved. Ready to generate.");
      return candidate;
    } catch (saveError) {
      if (announce) {
        setMessage(undefined);
      }
      setError(saveError instanceof Error ? saveError.message : "Unable to save editorial changes.");
      setEditorialStatus("Save failed.");
      return undefined;
    } finally {
      setIsSavingEditorial(false);
    }
  };

  const improveScript = async (candidateId: string): Promise<void> => {
    setError(undefined);
    setMessage("Improving script with AI...");
    setIsImprovingScript(true);
    setEditorialStatus("Rewriting script with the higher-quality AI pass...");

    try {
      const response = await apiFetch(`/api/candidates/${candidateId}/improve-script`, {
        method: "POST",
        body: JSON.stringify({
          title: titleDraft,
          scriptText: scriptDraft
        })
      });
      if (!response.ok) {
        throw new Error(await toErrorMessage(response, "Unable to improve the script."));
      }

      const payload = (await response.json()) as ScriptRewriteSuggestion;
      setRewriteSuggestion(payload);
      setEditorialStatus("AI rewrite ready to review. It has not replaced your draft yet.");
      setMessage("AI rewrite ready. Review it before applying.");
    } catch (rewriteError) {
      setMessage(undefined);
      setError(rewriteError instanceof Error ? rewriteError.message : "Unable to improve the script.");
      setEditorialStatus("Script improvement failed.");
    } finally {
      setIsImprovingScript(false);
    }
  };

  const applyRewriteSuggestion = (): void => {
    if (!rewriteSuggestion) {
      return;
    }

    setTitleDraft(rewriteSuggestion.title);
    setScriptDraft(rewriteSuggestion.scriptText);
    setRewriteSuggestion(null);
    setEditorialStatus("AI rewrite applied to the draft. Save when ready.");
  };

  const dismissRewriteSuggestion = (): void => {
    setRewriteSuggestion(null);
    setEditorialStatus("Kept the current draft.");
  };

  const openCandidateSearch = (mode: "images" | "web"): void => {
    const queries = buildCandidateSearchQueries(selectedApproved);
    const query = queries[0] ?? "";
    if (!query || typeof window === "undefined") {
      setEditorialStatus("Select an Editor Stage story first so the search query can be built from its title, aliases, date, place, and named entities.");
      return;
    }

    const baseUrl =
      mode === "images"
        ? `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(query)}`
        : `https://www.google.com/search?q=${encodeURIComponent(query)}`;
    window.open(baseUrl, "_blank", "noopener,noreferrer");
    setEditorialStatus(
      `${mode === "images" ? "Opened Google Images" : "Opened web search"} for "${query}".${queries[1] ? ` Alternate query ready: "${queries[1]}".` : ""}`
    );
  };

  const updateCandidateVisual = async (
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
  ): Promise<void> => {
    setError(undefined);
    const previous = candidates.find((entry) => entry.id === candidateId) ?? null;
    setTogglingVisualIds((current) => (current.includes(visualId) ? current : [...current, visualId]));
    setCandidates((current) =>
      current.map((candidate) =>
        candidate.id !== candidateId
          ? candidate
          : (() => {
              const visuals = [...(candidate.visualOptions ?? [])].sort(
                (left, right) => (left.sortOrder ?? Number.MAX_SAFE_INTEGER) - (right.sortOrder ?? Number.MAX_SAFE_INTEGER)
              );
              const currentIndex = visuals.findIndex((visual) => visual.id === visualId);
              if (currentIndex < 0) {
                return candidate;
              }

              const updatedVisuals = visuals.map((visual) =>
                visual.id === visualId
                  ? {
                      ...visual,
                      enabled: updates.enabled ?? visual.enabled,
                      allowRepeat: updates.allowRepeat ?? visual.allowRepeat,
                      title: updates.title ?? visual.title,
                      editorialDescription: updates.editorialDescription ?? visual.editorialDescription,
                      editorialNotes: updates.editorialNotes ?? visual.editorialNotes,
                      placementHint: updates.placementHint ?? visual.placementHint,
                      sourcePageUrl: updates.sourcePageUrl ?? visual.sourcePageUrl,
                      sourceImageUrl: updates.sourceImageUrl ?? visual.sourceImageUrl,
                      manualBeatTag: updates.manualBeatTag ?? visual.manualBeatTag,
                      confirmedRelevant: updates.confirmedRelevant ?? visual.confirmedRelevant,
                      creditLicenseNote: updates.creditLicenseNote ?? visual.creditLicenseNote
                    }
                  : visual
              );

              if (updates.moveDirection) {
                const swapIndex = updates.moveDirection === "up" ? currentIndex - 1 : currentIndex + 1;
                if (swapIndex >= 0 && swapIndex < updatedVisuals.length) {
                  const swapped = [...updatedVisuals];
                  const currentVisual = swapped[currentIndex]!;
                  swapped[currentIndex] = swapped[swapIndex]!;
                  swapped[swapIndex] = currentVisual;
                  return {
                    ...candidate,
                    visualOptions: swapped.map((visual, index) => ({
                      ...visual,
                      sortOrder: index
                    }))
                  };
                }
              }

              if (updates.sortOrder !== undefined) {
                const reordered = [...updatedVisuals];
                const [movedVisual] = reordered.splice(currentIndex, 1);
                if (movedVisual) {
                  const targetIndex = Math.max(0, Math.min(updates.sortOrder, reordered.length));
                  reordered.splice(targetIndex, 0, movedVisual);
                  return {
                    ...candidate,
                    visualOptions: reordered.map((visual, index) => ({
                      ...visual,
                      sortOrder: index
                    }))
                  };
                }
              }

              return {
                ...candidate,
                visualOptions: updatedVisuals
              };
            })()
      )
    );

    try {
      const response = await apiFetch(`/api/candidates/${candidateId}/visuals/${visualId}`, {
        method: "POST",
        body: JSON.stringify(updates)
      });
      if (!response.ok) {
        throw new Error(await toErrorMessage(response, "Unable to update reviewed visual."));
      }

      const candidate = (await response.json()) as StoryCandidate;
      upsertCandidateInState(candidate);
      if (selectedApprovedId === candidate.id) {
        setSelectedApprovedId(candidate.id);
      }
    } catch (toggleError) {
      if (previous) {
        upsertCandidateInState(previous);
      }
      setError(toggleError instanceof Error ? toggleError.message : "Unable to update reviewed visual.");
    } finally {
      setTogglingVisualIds((current) => current.filter((entry) => entry !== visualId));
    }
  };

  const uploadCandidateVisuals = async (candidateId: string, uploadItems?: PendingUploadItem[]): Promise<void> => {
    const queuedItems = uploadItems?.length ? [...uploadItems] : [...pendingUploadItems];
    if (!queuedItems.length) {
      return;
    }

    const queuedItemIds = new Set(queuedItems.map((item) => item.id));
    const optimisticVisualIds = new Set(queuedItems.map((item) => `pending-upload-${item.id}`));
    const previousCandidate = candidates.find((entry) => entry.id === candidateId) ?? null;
    const beat = previousCandidate?.beatOutline?.find((entry) => entry.id === uploadBeatIdDraft);
    const currentSearchQuery = buildCandidateSearchQueries(previousCandidate)[0];
    setError(undefined);
    setMessage("Importing media...");
    setIsUploadingVisuals(true);
    setEditorialStatus("Media is importing now. You can keep editing the rest of the story while the files and metadata finish processing.");
    markPendingUploads("uploading", undefined, queuedItemIds);

    if (previousCandidate) {
      const existingVisualCount = previousCandidate.visualOptions?.length ?? 0;
      const optimisticVisuals = queuedItems.map((item, index) => {
        const optimisticId = `pending-upload-${item.id}`;
        const fallbackTitle = item.displayName.replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ").trim();
        const title =
          queuedItems.length === 1 && uploadTitleDraft.trim()
            ? uploadTitleDraft.trim()
            : fallbackTitle || `Imported visual ${existingVisualCount + index + 1}`;
        const previewPath = item.previewUrl ?? item.imageUrl ?? `pending-import://${candidateId}/${optimisticId}`;
        const query = uploadPlacementHintDraft.trim() || beat?.visualTarget || title;
        return {
          id: optimisticId,
          provider: "local-upload" as const,
          title,
          localPath: previewPath,
          preparedPath: previewPath,
          remoteUrl: `pending-import://${candidateId}/${optimisticId}`,
          sourcePageUrl: item.sourcePageUrl ?? item.imageUrl ?? `pending-import://${candidateId}/${optimisticId}`,
          sourceImageUrl: item.imageUrl,
          license: uploadCreditLicenseDraft.trim() || "Pending import",
          attribution: "Editorial upload",
          query,
          searchText: uniqueTrimmedStrings([
            currentSearchQuery,
            uploadDescriptionDraft,
            uploadPlacementHintDraft,
            beat?.spokenLine,
            title
          ]).join(" | "),
          beatIds: uploadBeatIdDraft ? [uploadBeatIdDraft] : [],
          coverageType: "real" as const,
          mediaKind: item.mediaKind,
          manualBeatTag: uploadBeatIdDraft || undefined,
          confirmedRelevant: true,
          creditLicenseNote: uploadCreditLicenseDraft.trim() || undefined,
          sortOrder: existingVisualCount + index,
          allowRepeat: false,
          requiredUse: true,
          selectedByEditor: true,
          enabled: true,
          previewReason: uploadPlacementHintDraft.trim() || currentSearchQuery || "Uploading editorial import...",
          editorialDescription: uploadDescriptionDraft.trim() || undefined,
          editorialNotes: uploadDescriptionDraft.trim() || undefined,
          placementHint: uploadPlacementHintDraft.trim() || undefined,
          userProvided: true
        };
      });

      upsertCandidateInState({
        ...previousCandidate,
        visualOptions: [...(previousCandidate.visualOptions ?? []), ...optimisticVisuals],
        updatedAt: new Date().toISOString()
      });
      setSelectedApprovedId(candidateId);
    }

    await new Promise<void>((resolve) => window.setTimeout(resolve, 0));

    try {
      const payloadFiles = await Promise.all(
        queuedItems
          .filter((item): item is PendingUploadItem & { kind: "file"; file: File } => item.kind === "file" && Boolean(item.file))
          .map(async (item) => ({
          fileName: item.file.name,
          mimeType: item.file.type,
          contentBase64: await readFileAsBase64(item.file)
        }))
      );
      const remoteImports = queuedItems
        .filter((item) => item.kind !== "file")
        .map((item) => ({
          imageUrl: item.imageUrl,
          sourcePageUrl: item.sourcePageUrl,
          fileName: item.displayName,
          title: uploadTitleDraft || undefined
        }));

      const response = await apiFetch(`/api/candidates/${candidateId}/uploads`, {
        method: "POST",
        body: JSON.stringify({
          files: payloadFiles,
          remoteImports,
          title: uploadTitleDraft || undefined,
          description: uploadDescriptionDraft || undefined,
          beatId: uploadBeatIdDraft || undefined,
          placementHint: uploadPlacementHintDraft || undefined,
          creditLicenseNote: uploadCreditLicenseDraft || undefined,
          searchContext: currentSearchQuery || undefined
        })
      });
      if (!response.ok) {
        throw new Error(await toErrorMessage(response, "Unable to import media."));
      }

      const candidate = (await response.json()) as StoryCandidate;
      upsertCandidateInState(candidate);
      setSelectedApprovedId(candidate.id);
      setUploadTitleDraft("");
      setUploadDescriptionDraft("");
      setUploadBeatIdDraft("");
      setUploadPlacementHintDraft("");
      setUploadImageUrlDraft("");
      setUploadSourcePageUrlDraft("");
      setUploadCreditLicenseDraft("");
      removePendingUploadItemsById(queuedItemIds);
      refreshStorageSummaryInBackground();
      setEditorialStatus("Imported media added to the Editor Stage visual set.");
      const importedCount = payloadFiles.length + remoteImports.length;
      setMessage(`Added ${importedCount} imported visual${importedCount === 1 ? "" : "s"} to ${candidate.title}.`);
    } catch (uploadError) {
      if (previousCandidate) {
        setCandidates((current) =>
          current.map((candidate) =>
            candidate.id === candidateId
              ? {
                  ...candidate,
                  visualOptions: (candidate.visualOptions ?? []).filter((visual) => !optimisticVisualIds.has(visual.id)),
                  updatedAt: new Date().toISOString()
                }
              : candidate
          )
        );
      }
      markPendingUploads("failed", uploadError instanceof Error ? uploadError.message : "Unable to import media.", queuedItemIds);
      setMessage(undefined);
      setError(uploadError instanceof Error ? uploadError.message : "Unable to import media.");
      setEditorialStatus("Import failed. The failed item stays in the tray so you can remove it or try again.");
    } finally {
      setIsUploadingVisuals(false);
    }
  };

  const generateApprovedCandidate = async (candidateId: string): Promise<void> => {
    setError(undefined);
    setMessage("Saving edits and generating project...");
    setIsGeneratingEditorial(true);
    setEditorialStatus("Saving edits before generation...");

    const saved = await saveEditorialChanges(candidateId, false);
    if (!saved) {
      setMessage(undefined);
      setIsGeneratingEditorial(false);
      return;
    }

    try {
      setEditorialStatus("Creating project...");
      const response = await apiFetch(`/api/candidates/${candidateId}/generate`, {
        method: "POST",
        body: JSON.stringify({
          mode: useAiAssistForNextGenerate ? "production" : "cheap",
          generationControls: useAiAssistForNextGenerate
            ? {
                enableAiImages: editorialAiImageCountDraft > 0,
                aiImageMaxCount: editorialAiImageCountDraft,
                aiImageQuality: "medium",
                useConfiguredAiNarration: true,
                includeSubscribeOverlay: includeSubscribeOverlayDraft
              }
            : {
                includeSubscribeOverlay: includeSubscribeOverlayDraft
              }
        })
      });
      if (!response.ok) {
        throw new Error(await toErrorMessage(response, "Unable to generate the Editor Stage story."));
      }

      const project = (await response.json()) as ProjectRecord;
      setProjects((current) => [project, ...current.filter((entry) => entry.id !== project.id)]);
      upsertCandidateInState({
        ...saved,
        state: "generating",
        generatedProjectId: project.id,
        updatedAt: new Date().toISOString()
      });
      setSelectedProjectId(project.id);
      setActiveTab("generated");
      setLastRefreshedAt(new Date().toISOString());
      setEditorialStatus("Generation started.");
      setMessage(`Started project ${shortId(project.id)} from Editor Stage.`);
      setUseAiAssistForNextGenerate(false);
      void Promise.all([refreshProjects(), refreshLeadStatus(), refreshLeads(), refreshStorageSummary()]).catch(() => undefined);
    } catch (generateError) {
      setMessage(undefined);
      setError(generateError instanceof Error ? generateError.message : "Unable to generate the Editor Stage story.");
      setEditorialStatus("Generation failed.");
    } finally {
      setIsGeneratingEditorial(false);
    }
  };

  const deleteApprovedCandidate = async (candidateId: string): Promise<void> => {
    const candidate = candidates.find((entry) => entry.id === candidateId);
    const confirmed = window.confirm(`Delete "${candidate?.title ?? "this Editor Stage story"}" and its staged assets?`);
    if (!confirmed) {
      return;
    }

    setError(undefined);
    setMessage("Deleting Editor Stage story...");
    setDeletingCandidateId(candidateId);

    try {
      const response = await apiFetch(`/api/candidates/${candidateId}`, { method: "DELETE" });
      if (!response.ok) {
        throw new Error(await toErrorMessage(response, "Unable to delete the Editor Stage story."));
      }

      setCandidates((current) => current.filter((entry) => entry.id !== candidateId));
      setSelectedApprovedId((current) => (current === candidateId ? undefined : current));
      await syncLeadDashboard();
      refreshStorageSummaryInBackground();
      setMessage(`Deleted Editor Stage story ${shortId(candidateId)}.`);
    } catch (deleteError) {
      setMessage(undefined);
      setError(deleteError instanceof Error ? deleteError.message : "Unable to delete the Editor Stage story.");
    } finally {
      setDeletingCandidateId(undefined);
    }
  };

  const updateReviewStatus = async (reviewStatus: ReviewStatus): Promise<void> => {
    if (!selectedProject) {
      return;
    }

    setError(undefined);
    setMessage(undefined);

    try {
      const response = await apiFetch(`/api/projects/${selectedProject.id}/review`, {
        method: "POST",
        body: JSON.stringify({ reviewStatus })
      });
      if (!response.ok) {
        throw new Error(await toErrorMessage(response, "Unable to update review status."));
      }

      await refreshProjects();
      setLastRefreshedAt(new Date().toISOString());
      setMessage(`Marked project as ${reviewStatus}.`);
    } catch (reviewError) {
      setError(reviewError instanceof Error ? reviewError.message : "Unable to update review status.");
    }
  };

  const deleteProject = async (projectId: string): Promise<void> => {
    const confirmed = window.confirm("Delete this generated project and its files?");
    if (!confirmed) {
      return;
    }

    setError(undefined);
    setMessage("Deleting project...");
    setDeletingProjectId(projectId);

    try {
      const response = await apiFetch(`/api/projects/${projectId}`, { method: "DELETE" });
      if (!response.ok) {
        throw new Error(await toErrorMessage(response, "Unable to delete project."));
      }

      await refreshAll({ preserveDirtyEditor: true });
      refreshStorageSummaryInBackground();
      setMessage(`Deleted project ${shortId(projectId)}.`);
    } catch (deleteError) {
      setMessage(undefined);
      setError(deleteError instanceof Error ? deleteError.message : "Unable to delete project.");
    } finally {
      setDeletingProjectId(undefined);
    }
  };

  const cleanupStorage = async (action: StorageCleanupAction): Promise<void> => {
    const confirmed = window.confirm("Run this cleanup action? It will remove unused cached or orphaned files.");
    if (!confirmed) {
      return;
    }

    setError(undefined);
    setMessage("Cleaning storage...");
    setCleaningStorageAction(action);

    try {
      const response = await apiFetch("/api/storage/cleanup", {
        method: "POST",
        body: JSON.stringify({
          action,
          keepLatest: action === "prune-project-history" ? 5 : undefined
        })
      });
      if (!response.ok) {
        throw new Error(await toErrorMessage(response, "Unable to clean storage."));
      }

      const payload = (await response.json()) as { deletedCount: number; deletedProjectIds?: string[] };
      await refreshAll({ preserveDirtyEditor: true });
      refreshStorageSummaryInBackground();
      setMessage(
        action === "prune-project-history"
          ? `Pruned ${payload.deletedProjectIds?.length ?? payload.deletedCount} old project folders.`
          : `Cleaned ${payload.deletedCount} unused storage item${payload.deletedCount === 1 ? "" : "s"}.`
      );
    } catch (cleanupError) {
      setMessage(undefined);
      setError(cleanupError instanceof Error ? cleanupError.message : "Unable to clean storage.");
    } finally {
      setCleaningStorageAction(undefined);
    }
  };

  const renderUnapprovedTab = () => (
    <div className="workspace page-workspace">
      <aside className="rail">
        <div className="discovery-toolbar">
          <div className="discovery-toolbar-section">
            <div className="discovery-toolbar-heading">
              <strong>Fresh Remote Search</strong>
              <span>Find More Stories runs remote search for the selected lane. Rebuild Queue and Top Up stay zero-cost stored-lead actions.</span>
            </div>
            <div className="discovery-toolbar-primary">
              <label className="discovery-filter-field" title="Choose what Find More Stories searches">
                <span>Search lane</span>
                <select value={selectedSearchLane} onChange={(event) => setSelectedSearchLane(event.target.value)}>
                  <option value="">Search all</option>
                  {primaryDiscoveryLanes.map((lane) => (
                    <option key={lane.id} value={lane.id}>{lane.label}</option>
                  ))}
                </select>
              </label>
              <button
                onClick={() => void findNewStories((selectedSearchLane || undefined) as DiscoveryLaneId | undefined)}
                disabled={isFindingLeads || isRunningBackgroundCycle || discoveryModeActive || isStartingDiscoveryMode}
              >
                {isFindingLeads ? "Searching..." : "Find More Stories"}
            </button>
            <button onClick={() => void refreshSurfacedQueue()} disabled={isRefreshingSurfacedLeads || isRunningBackgroundCycle || discoveryModeActive} title="Rebuild queue from stored leads — no remote search cost">
              {isRefreshingSurfacedLeads ? "Rebuilding..." : "Rebuild Queue From Stored Leads"}
            </button>
            <button onClick={() => void topUpLeads()} disabled={isToppingUpLeads || isRunningBackgroundCycle || discoveryModeActive} title="Top up from stored leads — no remote search cost">
              {isToppingUpLeads ? "Topping Up..." : "Top Up From Stored Leads"}
            </button>
            <label className="check-field">
              <input type="checkbox" checked={forceFreshSearch} onChange={(event) => setForceFreshSearch(event.target.checked)} />
              <span>Force fresh remote search</span>
            </label>
          </div>
          </div>
          {(isFindingLeads || isRefreshingSurfacedLeads || isToppingUpLeads || isRunningBackgroundCycle) && (
            <div className="discovery-searching-bar">
              {isFindingLeads
                ? "Remote search running..."
                : isRunningBackgroundCycle
                  ? "Background collection cycle running..."
                  : isRefreshingSurfacedLeads
                    ? "Rebuilding queue from stored leads..."
                    : "Topping up from stored leads..."}
            </div>
          )}
          <div className="discovery-toolbar-status">
            <span>{unapprovedLeads.length} surfaced now</span>
            <span> · {leadStatus?.bankedStrongUnsurfacedCount ?? 0} strong unsurfaced in bank</span>
            {leadStatus?.unseenCount ? <span> · {leadStatus.unseenCount} unseen stored</span> : null}
            {leadStatus?.lastAction ? <span> · {leadStatus.lastActionType ?? leadStatus.lastAction} @ {formatTimestamp(leadStatus.lastActionAt)}</span> : null}
            <span>
              {" "}·{" "}
              {lastActionRemoteSearch
                ? `${leadStatus?.lastFindRemoteSearchCallCount ?? 0} remote calls / ${lastActionDeepFetchCount} deep fetches / ${formatUsd(lastActionEstimatedCostUsd)}`
                : "last action cost $0.0000"}
            </span>
          </div>
        </div>

        {/* Story list — fills remaining height with its own scroll */}
        <div className="lead-list-region">
          <div className="project-list">
            {unapprovedLeads.map((lead) => (
              <button
                key={lead.id}
                className={`project-row${selectedUnapproved?.id === lead.id ? " selected" : ""}`}
                onClick={() => setSelectedLeadId(lead.id)}
              >
                <strong>{lead.title}</strong>
                <span className="lead-meta-line">
                  {lead.category} · {discoveryLaneLabel(lead.discoveryLane ?? lead.lane)}
                  {lead.lead.year ? ` · ${lead.lead.year}` : ""}
                  {lead.lead.location ? ` · ${lead.lead.location}` : ""}
                </span>
                <span className="lead-list-summary candidate-summary">{trimPreview(visibleLeadSummaryText(lead), 140)}</span>
              </button>
            ))}
            {!unapprovedLeads.length && (
              <p className="lead-list-empty">
                {isFindingLeads ? "Search running..." : "No surfaced leads. Use Find More Stories or a stored-lead action."}
              </p>
            )}
          </div>
        </div>

        {/* Collapsible footer: status + all diagnostics */}
        <details className="discovery-footer-panel">
          <summary>Discovery Status / Diagnostics</summary>
          <div className="discovery-footer-content">
            <div className={`prep-feedback ${prepActionStatus?.tone ?? "idle"}`}>
              <div className="title-row">
                <strong>Lead discovery status</strong>
                {prepActionStatus ? <span className={`status-badge ${prepActionStatus.tone === "warning" ? "warning" : prepActionStatus.tone === "error" ? "error" : "muted"}`}>{prepActionStatus.tone}</span> : null}
              </div>
              <div>
                {prepActionStatus?.message ??
                  leadStatus?.lastActionSummary ??
                  "Idle. Find More Stories runs a real remote search. Rebuild Queue and Top Up are ledger-only with zero remote search cost."}
              </div>
              <div>{prepActionStatus ? `Updated ${formatTimestamp(prepActionStatus.updatedAt)}` : `Last list sync ${formatTimestamp(lastRefreshedAt)}`}</div>
              {(prepActionStatus?.details?.length || leadStatus?.lastActionDetails?.length) ? (
                <ul className="plain-list compact-list prep-feedback-list">
                  {(prepActionStatus?.details ?? leadStatus?.lastActionDetails ?? []).map((detail) => (
                    <li key={detail}>{detail}</li>
                  ))}
                </ul>
              ) : null}
            </div>

            <details className="rail-collapsible">
              <summary>Lead Bank / Discovery Stats</summary>
              <div className="prep-summary-grid">
                <div className="prep-summary-card">
                  <strong>Discovery version</strong>
                  <span>{discoveryVersionLabel}</span>
                </div>
                <div className="prep-summary-card">
                  <strong>Latest discovered</strong>
                  <span>{formatTimestamp(leadStatus?.latestDiscoveredAt)}</span>
                </div>
                <div className="prep-summary-card">
                  <strong>Surfaced now</strong>
                  <span>{leadStatus?.surfacedCount ?? unapprovedLeads.length}</span>
                </div>
                <div className="prep-summary-card">
                  <strong>Strong unsurfaced bank</strong>
                  <span>{leadStatus?.bankedStrongUnsurfacedCount ?? 0}</span>
                </div>
                <div className="prep-summary-card">
                  <strong>Discovered</strong>
                  <span>{leadStatus?.discoveredCount ?? 0}</span>
                </div>
                <div className="prep-summary-card">
                  <strong>Researched</strong>
                  <span>{leadStatus?.researchedCount ?? 0}</span>
                </div>
                <div className="prep-summary-card">
                  <strong>Reviewed / approved</strong>
                  <span>{`${leadStatus?.reviewedCount ?? 0} / ${leadStatus?.approvedCount ?? 0}`}</span>
                </div>
                <div className="prep-summary-card">
                  <strong>Generated</strong>
                  <span>{leadStatus?.generatedCount ?? 0}</span>
                </div>
                <div className="prep-summary-card">
                  <strong>Weak / stale</strong>
                  <span>{`${leadStatus?.weakCount ?? 0} / ${leadStatus?.staleCount ?? 0}`}</span>
                </div>
                <div className="prep-summary-card">
                  <strong>Duplicate / superseded</strong>
                  <span>{`${leadStatus?.duplicateCount ?? 0} / ${leadStatus?.supersededCount ?? 0}`}</span>
                </div>
                <div className="prep-summary-card">
                  <strong>Stored unseen leads</strong>
                  <span>{leadStatus?.unseenCount ?? "n/a"}</span>
                </div>
                <div className="prep-summary-card">
                  <strong>Search budget</strong>
                  <span>
                    {leadStatus?.lastFindSearchCallBudget ?? discoveryModeStatus?.searchCallBudget ?? 6} calls /{" "}
                    {leadStatus?.lastFindResultsPerSearch ?? discoveryModeStatus?.resultsPerSearch ?? 5} results
                  </span>
                </div>
                <div className="prep-summary-card">
                  <strong>Last remote cost</strong>
                  <span>{formatUsd(lastActionEstimatedCostUsd)}</span>
                </div>
                <div className="prep-summary-card">
                  <strong>Editor Stage waiting</strong>
                  <span>{approvedCandidates.length}</span>
                </div>
                <div className="prep-summary-card">
                  <strong>Last action</strong>
                  <span>
                    {leadStatus?.lastAction
                      ? `${leadStatus.lastActionType ?? leadStatus.lastAction} @ ${formatTimestamp(leadStatus.lastActionAt)}`
                      : formatTimestamp(lastRefreshedAt)}
                  </span>
                </div>
                <div className="prep-summary-card">
                  <strong>Background collection</strong>
                  <span>{discoveryModeStatus?.mode ?? "idle"}</span>
                </div>
                <div className="prep-summary-card">
                  <strong>Strong lead cap</strong>
                  <span>{leadStatus?.lastFindStrongCandidateTarget ?? discoveryModeStatus?.strongCandidateTarget ?? 2} per run</span>
                </div>
                <div className="prep-summary-card">
                  <strong>Next background cycle</strong>
                  <span>{discoveryModeActive ? formatCountdown(discoveryModeStatus?.nextCycleAt) : "idle"}</span>
                </div>
                <div className="prep-summary-card">
                  <strong>Search scope</strong>
                  <span>{selectedSearchLane ? discoveryLaneLabel(selectedSearchLane) : "Search all"}</span>
                </div>
              </div>
            </details>

            <details className="rail-collapsible">
              <summary>Search Usage / Cost</summary>
              <div className="usage-summary-grid">
                <div className="prep-feedback idle usage-panel">
                  <div className="title-row">
                    <strong>Discovery Usage / Cost</strong>
                    <span className={`status-badge ${lastActionRemoteSearch ? "muted" : "warning"}`}>
                      {lastActionRemoteSearch ? "last action used remote search" : "last action was ledger-only"}
                    </span>
                  </div>
                  <div className="usage-card-grid">
                    <div className="usage-card">
                      <strong>This run</strong>
                      <span>{leadStatus?.lastActionType === "remote-search" ? `${leadStatus?.lastFindRemoteSearchCallCount ?? 0} remote calls` : "0 remote calls"}</span>
                      <span>{leadStatus?.lastActionType === "remote-search" ? `${leadStatus?.lastFindResultsInspectedCount ?? 0} results inspected` : "ledger-only action"}</span>
                      <span>{leadStatus?.lastActionType === "remote-search" ? `${leadStatus?.lastFindDeepFetchCount ?? 0} deep fetches` : "0 deep fetches"}</span>
                      <span>{leadStatus?.lastActionType === "remote-search" ? `${leadStatus?.lastFindUsedCacheOnly ? "cache only" : leadStatus?.lastFindCachePolicy ?? "allow-cache"}` : "no provider search"}</span>
                      <span>{formatUsd(lastActionEstimatedCostUsd)}</span>
                    </div>
                    <div className="usage-card">
                      <strong>This session</strong>
                      <span>{leadStatus?.sessionRemoteSearchCallCount ?? 0} remote calls</span>
                      <span>{leadStatus?.sessionYouSearchCallCount ?? 0} counted You.com calls</span>
                      <span>{leadStatus?.sessionDeepFetchCount ?? 0} deep fetches</span>
                      <span>{formatUsd(leadStatus?.sessionEstimatedSearchCostUsd)}</span>
                      <span>{formatTimestamp(leadStatus?.searchUsageSessionStartedAt)}</span>
                    </div>
                    <div className="usage-card">
                      <strong>Manual remote search</strong>
                      <span>{leadStatus?.recordedManualRemoteSearchCallCount ?? 0} remote calls</span>
                      <span>{formatUsd(leadStatus?.recordedManualEstimatedSearchCostUsd)}</span>
                      <span>{leadStatus?.lastFindExecutionMode === "manual" ? "last remote run was manual" : "tracked separately from background"}</span>
                    </div>
                    <div className="usage-card">
                      <strong>Background collection</strong>
                      <span>{leadStatus?.recordedBackgroundRemoteSearchCallCount ?? 0} remote calls</span>
                      <span>{formatUsd(leadStatus?.recordedBackgroundEstimatedSearchCostUsd)}</span>
                      <span>
                        today {leadStatus?.backgroundCollectionDayRemoteSearchCallCount ?? 0}/{discoveryModeStatus?.dailySearchBudget ?? 0} calls
                      </span>
                    </div>
                    <div className="usage-card">
                      <strong>Recorded by app</strong>
                      <span>{leadStatus?.recordedRemoteSearchCallCount ?? 0} remote calls</span>
                      <span>{leadStatus?.recordedYouSearchCallCount ?? 0} counted You.com calls</span>
                      <span>{leadStatus?.recordedDeepFetchCount ?? 0} deep fetches</span>
                      <span>{formatUsd(leadStatus?.recordedEstimatedSearchCostUsd)}</span>
                      <span>
                        {leadStatus?.estimatedRemainingSearchCreditsUsd !== undefined
                          ? `${formatUsd(leadStatus.estimatedRemainingSearchCreditsUsd)} estimated credits left`
                          : "remaining credits not configured"}
                      </span>
                    </div>
                  </div>
                  <p className="small-note">
                    {leadStatus?.searchCostEstimateNote ??
                      "Exact remaining You.com credits are not available through a documented public API here. Confirm the exact balance in the You.com dashboard."}
                  </p>
                </div>
              </div>
            </details>

            <details className="discovery-advanced">
              <summary>Background collection and optional recent cases</summary>
              <div className="prep-feedback idle">
                <div className="title-row">
                  <strong>Background Collection</strong>
                  <span className="status-badge muted">{discoveryModeStatus?.mode ?? "idle"}</span>
                </div>
                <div>
                  Background collection quietly grows the lead bank over time. It stays on the free lead-collection path only, but it can still consume remote search calls each cycle.
                </div>
                <div>
                  {discoveryModeStatus
                    ? `Each cycle can use up to ${discoveryModeStatus.searchCallBudget} search calls and ${discoveryModeStatus.resultsPerSearch} inspected results per call${discoveryModeStatus.estimatedMaxSearchCostUsdPerCycle !== undefined ? `, for an estimated max of ${formatUsd(discoveryModeStatus.estimatedMaxSearchCostUsdPerCycle)} per cycle based on your configured pricing assumptions` : ""}. It stops when the bank holds about ${discoveryModeStatus.targetUnsurfacedLeadCount} strong unsurfaced leads or the daily budget of ${discoveryModeStatus.dailySearchBudget} calls is reached.`
                    : "Background collection status is unavailable."}
                </div>
                <div className="queue-toolbar prep-toolbar">
                  <button onClick={() => void runBackgroundCollectionCycle()} disabled={isRunningBackgroundCycle || discoveryModeActive || isStartingDiscoveryMode}>
                    {isRunningBackgroundCycle ? "Running..." : "Run One Background Cycle"}
                  </button>
                  <button onClick={() => void startDiscoveryMode()} disabled={discoveryModeActive || isStartingDiscoveryMode}>
                    {isStartingDiscoveryMode ? "Starting..." : "Start Background Collection"}
                  </button>
                  <button onClick={() => void stopDiscoveryMode()} disabled={!discoveryModeActive || isStoppingDiscoveryMode}>
                    {isStoppingDiscoveryMode ? "Stopping..." : "Stop Background Collection"}
                  </button>
                  {advancedDiscoveryLanes.map((lane) => (
                    <button
                      key={lane.id}
                      type="button"
                      className="discovery-lane-button"
                      onClick={() => void findNewStories(lane.id)}
                      disabled={isFindingLeads || isRunningBackgroundCycle || discoveryModeActive || isStartingDiscoveryMode}
                    >
                      {`Search ${lane.label}`}
                    </button>
                  ))}
                </div>
                <div>
                  {discoveryModeActive
                    ? `Cycle ${discoveryModeStatus?.currentCycleNumber ?? 0}${discoveryModeStatus?.currentCycleStartedAt ? ` started ${formatTimestamp(discoveryModeStatus.currentCycleStartedAt)}` : ""}. Next cycle ${formatCountdown(discoveryModeStatus?.nextCycleAt)}.`
                    : `Background collection is ${discoveryModeStatus?.mode ?? "idle"}.`}
                </div>
                <div>
                  {latestDiscoveryCycle
                    ? `Latest cycle used ${latestDiscoveryCycle.remoteSearchCallCount} remote search call${latestDiscoveryCycle.remoteSearchCallCount === 1 ? "" : "s"}, inspected ${latestDiscoveryCycle.resultsInspectedCount} result slots, deep-fetched ${latestDiscoveryCycle.deepFetchCount} page${latestDiscoveryCycle.deepFetchCount === 1 ? "" : "s"}, accepted ${latestDiscoveryCycle.acceptedProviderNativeCount} lead${latestDiscoveryCycle.acceptedProviderNativeCount === 1 ? "" : "s"}, and changed ${latestDiscoveryCycle.surfacedChangedCount} surfaced slot${latestDiscoveryCycle.surfacedChangedCount === 1 ? "" : "s"}.`
                    : "No background collection cycles recorded yet."}
                </div>
                {discoveryModeStatus?.recentCycles.length ? (
                  <ul className="plain-list compact-list prep-feedback-list discovery-cycle-list">
                    {discoveryModeStatus.recentCycles.slice(0, 4).map((cycle) => (
                      <li key={`cycle-${cycle.cycleNumber}-${cycle.finishedAt}`}>
                        <strong>Cycle {cycle.cycleNumber}</strong>: {cycle.summary}
                        <br />
                        providers {cycle.providersSearched.join(", ") || "n/a"} | lanes {cycle.lanesSearched.map((lane) => discoveryLaneLabel(lane)).join(", ") || "n/a"}
                        <br />
                        remote calls {cycle.remoteSearchCallCount} | You calls {cycle.youSearchCallCount} | deep fetches {cycle.deepFetchCount} | inspected {cycle.resultsInspectedCount}/{cycle.maxSearchCalls * cycle.maxResultsPerSearch} | cost {formatUsd(cycle.estimatedSearchCostUsd)} | accepted {cycle.acceptedProviderNativeCount} | changed {cycle.surfacedChangedCount}
                        {cycle.queryPackLabels.length ? (
                          <>
                            <br />
                            query packs {cycle.queryPackLabels.join(", ")}
                          </>
                        ) : null}
                        {cycle.stopReason ? (
                          <>
                            <br />
                            stop reason {cycle.stopReason}
                          </>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </details>
          </div>
        </details>
      </aside>

      <main className="detail-stack page-panel">
        <div className="detail-scroll">
          <UnapprovedDetail
            lead={selectedUnapproved}
            transitionLeadId={transitioningCandidateId}
            transitionLabel={transitioningCandidateLabel}
            onApprove={approveCandidate}
            onReject={(leadId) => updateLeadState(leadId, "rejected")}
          />
        </div>
      </main>
    </div>
  );

  const renderApprovedTab = () => (
    <div className="workspace page-workspace">
      <aside className="rail">
        <section className="box manual-project-box">
          <h2>Manual Project</h2>
          <p className="small-note">Start from a blank Editor Stage project. No discovery, research, or story approval is required.</p>
          <button type="button" onClick={() => void createManualProject()} disabled={isCreatingManualProject || isGeneratingEditorial}>
            {isCreatingManualProject ? "Creating..." : "New Blank Project"}
          </button>
        </section>
        <StoryList
          title="Editor Stage"
          items={approvedCandidates}
          selectedId={selectedApproved?.id}
          onSelect={selectApprovedCandidate}
          emptyText="No stories are staged in Editor Stage yet."
        />
      </aside>

      <main className="detail-stack page-panel">
        <div className="detail-scroll">
          <ApprovedDetail
            candidate={selectedApproved}
            latestPrepBatchId={latestPrepBatchId}
            titleDraft={titleDraft}
            titleCardSubtitleDraft={titleCardSubtitleDraft}
            scriptDraft={scriptDraft}
            selectedMusicDraft={selectedMusicDraft}
            selectedCueDraft={selectedCueDraft}
            includeSubscribeOverlayDraft={includeSubscribeOverlayDraft}
            aiHintDraft={aiHintDraft}
            aiHintDrafts={aiHintDrafts}
            editorialAiImageCountDraft={editorialAiImageCountDraft}
            uploadTitleDraft={uploadTitleDraft}
            uploadDescriptionDraft={uploadDescriptionDraft}
            uploadBeatIdDraft={uploadBeatIdDraft}
            uploadPlacementHintDraft={uploadPlacementHintDraft}
            uploadImageUrlDraft={uploadImageUrlDraft}
            uploadSourcePageUrlDraft={uploadSourcePageUrlDraft}
            uploadCreditLicenseDraft={uploadCreditLicenseDraft}
            searchQueries={selectedApprovedSearchQueries}
            pendingUploadItems={pendingUploadItems}
            hiddenMusicChoiceKeys={hiddenMusicChoiceKeys}
            editorialStatus={editorialStatus}
            editorIsDirty={editorIsDirty}
            isSaving={isSavingEditorial}
            isGenerating={isGeneratingEditorial}
            isUploading={isUploadingVisuals}
            isImprovingScript={isImprovingScript}
            useAiAssist={useAiAssistForNextGenerate}
            togglingVisualIds={togglingVisualIds}
            rewriteSuggestion={rewriteSuggestion}
            transitionCandidateId={transitioningCandidateId}
            transitionLabel={transitioningCandidateLabel}
            deletingCandidateId={deletingCandidateId}
            onTitleDraftChange={setTitleDraft}
            onTitleCardSubtitleDraftChange={setTitleCardSubtitleDraft}
            onScriptDraftChange={setScriptDraft}
            onUseAiAssistChange={setUseAiAssistForNextGenerate}
            onSelectedMusicChange={setSelectedMusicDraft}
            onIncludeSubscribeOverlayChange={setIncludeSubscribeOverlayDraft}
            onToggleCueSelection={(label, enabled) =>
              setSelectedCueDraft((current) =>
                enabled ? Array.from(new Set([...current, label])) : current.filter((entry) => entry !== label)
              )
            }
            onEditorialAiImageCountChange={setEditorialAiImageCountDraft}
            onAiHintDraftChange={setAiHintDraft}
            onAddAiHint={addAiHint}
            onRemoveAiHint={removeAiHint}
            onUploadTitleChange={setUploadTitleDraft}
            onUploadDescriptionChange={setUploadDescriptionDraft}
            onUploadBeatIdChange={setUploadBeatIdDraft}
            onUploadPlacementHintChange={setUploadPlacementHintDraft}
            onUploadImageUrlDraftChange={setUploadImageUrlDraft}
            onUploadSourcePageUrlDraftChange={setUploadSourcePageUrlDraft}
            onUploadCreditLicenseDraftChange={setUploadCreditLicenseDraft}
            onAddPendingUploadFiles={addPendingUploadFiles}
            onQueueRemoteUpload={queueRemoteUpload}
            onHandleUploadPaste={handleUploadTrayPaste}
            onRemovePendingUploadItem={removePendingUploadItem}
            onOpenGoogleImages={() => openCandidateSearch("images")}
            onOpenWebSearch={() => openCandidateSearch("web")}
            onSave={saveEditorialChanges}
            onDiscard={discardDraftChanges}
            onImproveScript={improveScript}
            onApplyRewriteSuggestion={applyRewriteSuggestion}
            onDismissRewriteSuggestion={dismissRewriteSuggestion}
            onGenerate={generateApprovedCandidate}
            onReturn={(candidateId) => updateCandidateState(candidateId, "ungenerated")}
            onArchive={(candidateId) => updateCandidateState(candidateId, "archived")}
            onDelete={deleteApprovedCandidate}
            onUpdateVisual={updateCandidateVisual}
            onHideMusicChoice={hideMusicChoice}
            onShowAllMusicChoices={showAllMusicChoices}
          />
        </div>
      </main>
    </div>
  );

  const renderGeneratedTab = () => (
    <div className="workspace page-workspace">
      <aside className="rail">
        <section className="box list-box">
          <h2>Generated Videos</h2>
          <p className="small-note">
            {currentGeneratingProject
              ? `Generation is running for ${currentGeneratingProject.title}. The active job stays pinned at the top until it finishes.`
              : "Queued or running projects stay pinned at the top. Finished projects remain below for review or deletion."}
          </p>
          <div className="project-list">
            {orderedProjects.map((project) => (
              <button
                key={project.id}
                className={`project-row ${selectedProject?.id === project.id ? "selected" : ""}`}
                onClick={() => setSelectedProjectId(project.id)}
              >
                <strong>{project.title}</strong>
                <span>
                  {project.id === currentGeneratingProject?.id
                    ? "CURRENTLY GENERATING"
                    : project.id === latestReadyProject?.id
                      ? "LATEST READY VIDEO"
                      : project.id === latestProject?.id
                        ? "LATEST RUN"
                        : "Saved project"}
                </span>
                <span>{formatTimestamp(project.createdAt)}</span>
                <span>{project.status} / {project.reviewStatus}</span>
                <span>{narratorLabel(project)}</span>
                <span>{project.soundDesign?.short?.musicTrackLabel ?? "Music pending"}</span>
              </button>
            ))}
            {orderedProjects.length === 0 ? <p>No generated videos yet.</p> : null}
          </div>
        </section>
      </aside>

      <main className="detail-stack page-panel">
        <div className="detail-scroll">
          <DetailErrorBoundary itemKey={selectedProject?.id}>
            <GeneratedDetail
              key={selectedProject?.id ?? "empty"}
              project={selectedProject}
              latestProjectId={latestProject?.id}
              latestReadyProjectId={latestReadyProject?.id}
              onReviewStatus={updateReviewStatus}
              onDeleteProject={deleteProject}
              deletingProjectId={deletingProjectId}
            />
          </DetailErrorBoundary>
        </div>
      </main>
    </div>
  );

  return (
    <div className="app-shell app-page-shell">
      <header className="masthead">
        <h1>Dark Archive Automator</h1>
        <p>discover stories -&gt; approve for editorial review -&gt; edit title/script/visuals -&gt; generate -&gt; review video -&gt; download</p>
      </header>

      <details className="diagnostics-panel">
        <summary>System / Storage Diagnostics</summary>
        <RuntimePanel
          runtimeStatus={runtimeStatus}
          latestProject={latestProject}
          latestReadyProject={latestReadyProject}
          selectedProject={selectedProject}
          lastRefreshedAt={lastRefreshedAt}
        />
        <StoragePanel
          storageSummary={storageSummary}
          isCleaningAction={cleaningStorageAction}
          onRefresh={refreshStorageSummary}
          onCleanup={cleanupStorage}
        />
      </details>

      <nav className="tab-strip">
        <button className={activeTab === "unapproved" ? "tab-button active" : "tab-button"} onClick={() => setActiveTab("unapproved")}>
          Unapproved
        </button>
        <button className={activeTab === "approved" ? "tab-button active" : "tab-button"} onClick={() => setActiveTab("approved")}>
          Editor Stage
        </button>
        <button className={activeTab === "generated" ? "tab-button active" : "tab-button"} onClick={() => setActiveTab("generated")}>
          Generated Videos
        </button>
      </nav>

      {message ? <p className="message-text">{message}</p> : null}
      {error ? <p className="error-text">{error}</p> : null}

      {activeTab === "unapproved" ? renderUnapprovedTab() : activeTab === "approved" ? renderApprovedTab() : renderGeneratedTab()}
    </div>
  );
}
