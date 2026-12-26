import type { DiscoveryLaneId, StoryLaneId } from "@dark-archive/shared";
import { appConfig } from "../config.js";
import type { StoryLeadDiscoveryCycleReport, StoryLeadDiscoveryCycleResult, StoryLeadDiscoveryService } from "./story-lead-discovery-service.js";

export interface DiscoveryModeCycleReport extends StoryLeadDiscoveryCycleReport {
  cycleNumber: number;
  durationMs: number;
  mode: "manual" | "background";
  lane?: DiscoveryLaneId | StoryLaneId;
}

export interface DiscoveryModeStatus {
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
  recentCycles: DiscoveryModeCycleReport[];
  lastError?: string;
}

export class StoryLeadDiscoveryRunner {
  private mode: DiscoveryModeStatus["mode"] = "idle";
  private startedAt?: string;
  private stoppedAt?: string;
  private currentCycleNumber = 0;
  private currentCycleStartedAt?: string;
  private currentMessage?: string;
  private nextCycleAt?: string;
  private lastError?: string;
  private recentCycles: DiscoveryModeCycleReport[] = [];
  private intervalMs = appConfig.storyLeadDiscoveryCycleIntervalMs;
  private rawLeadTarget = appConfig.storyLeadDiscoveryModeRawFetchCount;
  private surfacedTargetCount = appConfig.storyLeadSurfacedTargetCount;
  private readonly searchCallBudget = appConfig.discoveryMaxSearchCallsPerRun;
  private readonly resultsPerSearch = appConfig.discoveryMaxResultsPerSearch;
  private readonly strongCandidateTarget = appConfig.discoveryMaxStrongCandidatesPerRun;
  private readonly targetUnsurfacedLeadCount = appConfig.storyLeadBackgroundTargetUnsurfacedCount;
  private readonly dailySearchBudget = appConfig.storyLeadBackgroundMaxDailySearchCalls;
  private forceFresh = false;
  private lane?: DiscoveryLaneId | StoryLaneId;
  private stopRequested = false;
  private cyclePromise?: Promise<void>;
  private timer?: NodeJS.Timeout;

  constructor(private readonly discovery: StoryLeadDiscoveryService) {}

  getStatus(): DiscoveryModeStatus {
    return {
      mode: this.mode,
      freeOnly: true,
      startedAt: this.startedAt,
      stoppedAt: this.stoppedAt,
      currentCycleNumber: this.currentCycleNumber,
      currentCycleStartedAt: this.currentCycleStartedAt,
      currentMessage: this.currentMessage,
      nextCycleAt: this.nextCycleAt,
      intervalMs: this.intervalMs,
      rawLeadTarget: this.rawLeadTarget,
      surfacedTargetCount: this.surfacedTargetCount,
      searchCallBudget: this.searchCallBudget,
      resultsPerSearch: this.resultsPerSearch,
      strongCandidateTarget: this.strongCandidateTarget,
      targetUnsurfacedLeadCount: this.targetUnsurfacedLeadCount,
      dailySearchBudget: this.dailySearchBudget,
      forceFresh: this.forceFresh,
      estimatedMaxSearchCostUsdPerCycle:
        appConfig.discoveryYouSearchCostPerCallUsd > 0
          ? Number((this.searchCallBudget * appConfig.discoveryYouSearchCostPerCallUsd).toFixed(4))
          : undefined,
      lane: this.lane,
      recentCycles: [...this.recentCycles],
      lastError: this.lastError
    };
  }

  async runOneCycle(options?: {
    lane?: DiscoveryLaneId | StoryLaneId;
    rawLeadTarget?: number;
    surfacedTargetCount?: number;
    forceFresh?: boolean;
  }): Promise<DiscoveryModeStatus> {
    if (this.mode === "running" || this.mode === "stopping" || this.cyclePromise) {
      throw new Error("Background collection is already running. Stop it before starting a manual search cycle.");
    }

    this.mode = "running";
    this.startedAt = new Date().toISOString();
    this.stoppedAt = undefined;
    this.currentCycleNumber = 0;
    this.currentCycleStartedAt = undefined;
    this.currentMessage = "Running one background collection cycle.";
    this.nextCycleAt = undefined;
    this.lastError = undefined;
    this.intervalMs = appConfig.storyLeadDiscoveryCycleIntervalMs;
    this.rawLeadTarget = Math.max(
      this.strongCandidateTarget,
      Math.min(options?.rawLeadTarget ?? appConfig.storyLeadDiscoveryModeRawFetchCount, this.searchCallBudget)
    );
    this.surfacedTargetCount = Math.max(8, Math.min(options?.surfacedTargetCount ?? appConfig.storyLeadSurfacedTargetCount, 15));
    this.lane = options?.lane;
    this.forceFresh = options?.forceFresh ?? false;

    try {
      await this.executeCycle("background", options);
    } finally {
      this.finishStop();
    }
    return this.getStatus();
  }

  async start(options?: {
    lane?: DiscoveryLaneId | StoryLaneId;
    rawLeadTarget?: number;
    surfacedTargetCount?: number;
    intervalMs?: number;
    forceFresh?: boolean;
  }): Promise<DiscoveryModeStatus> {
    if (this.mode === "running" || this.mode === "stopping") {
      return this.getStatus();
    }

    this.stopRequested = false;
    this.mode = "running";
    this.startedAt = new Date().toISOString();
    this.stoppedAt = undefined;
    this.currentCycleNumber = 0;
    this.currentCycleStartedAt = undefined;
    this.currentMessage = "Background collection is starting its first lead-bank collection cycle.";
    this.nextCycleAt = undefined;
    this.lastError = undefined;
    this.intervalMs = Math.max(3000, options?.intervalMs ?? appConfig.storyLeadDiscoveryCycleIntervalMs);
    this.rawLeadTarget = Math.max(
      this.strongCandidateTarget,
      Math.min(options?.rawLeadTarget ?? appConfig.storyLeadDiscoveryModeRawFetchCount, this.searchCallBudget)
    );
    this.surfacedTargetCount = Math.max(8, Math.min(options?.surfacedTargetCount ?? appConfig.storyLeadSurfacedTargetCount, 15));
    this.lane = options?.lane;
    this.forceFresh = options?.forceFresh ?? false;

    void this.runLoop();
    return this.getStatus();
  }

  async stop(): Promise<DiscoveryModeStatus> {
    this.stopRequested = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }

    if (this.cyclePromise) {
      this.mode = "stopping";
      this.currentMessage = "Stopping background collection after the current discovery cycle finishes.";
    } else {
      this.finishStop();
    }

    return this.getStatus();
  }

  private async runLoop(): Promise<void> {
    while (!this.stopRequested) {
      const cycleResult = await this.executeCycle("background", {
        lane: this.lane,
        rawLeadTarget: this.rawLeadTarget,
        surfacedTargetCount: this.surfacedTargetCount
      });
      const latestStatus = cycleResult.status;
      if ((latestStatus.bankedStrongUnsurfacedCount ?? 0) >= this.targetUnsurfacedLeadCount) {
        this.stopRequested = true;
        this.currentMessage = `Background collection stopped after reaching ${latestStatus.bankedStrongUnsurfacedCount} strong unsurfaced lead${latestStatus.bankedStrongUnsurfacedCount === 1 ? "" : "s"} in the bank.`;
        break;
      }
      const today = new Date().toISOString().slice(0, 10);
      if (
        latestStatus.backgroundCollectionDay === today &&
        (latestStatus.backgroundCollectionDayRemoteSearchCallCount ?? 0) >= this.dailySearchBudget
      ) {
        this.stopRequested = true;
        this.currentMessage = `Background collection stopped after using the daily remote-search budget of ${this.dailySearchBudget} calls.`;
        break;
      }
      if (this.stopRequested) {
        break;
      }

      const nextCycleAt = new Date(Date.now() + this.intervalMs).toISOString();
      this.nextCycleAt = nextCycleAt;
      this.currentMessage = `Waiting for the next background collection cycle while quietly growing the lead bank.`;
      await new Promise<void>((resolve) => {
        this.timer = setTimeout(() => {
          this.timer = undefined;
          resolve();
        }, this.intervalMs);
      });
    }

    this.finishStop();
  }

  private async executeCycle(
    mode: DiscoveryModeCycleReport["mode"],
    options?: {
      lane?: DiscoveryLaneId | StoryLaneId;
      rawLeadTarget?: number;
      surfacedTargetCount?: number;
      forceFresh?: boolean;
    }
  ): Promise<StoryLeadDiscoveryCycleResult> {
    const cycleNumber = this.currentCycleNumber + 1;
    const startedAt = new Date().toISOString();
    this.currentCycleNumber = cycleNumber;
    this.currentCycleStartedAt = startedAt;
    this.nextCycleAt = undefined;
    this.currentMessage =
      mode === "background"
        ? `Background collection cycle ${cycleNumber} is searching for stronger story leads.`
        : `Manual discovery cycle ${cycleNumber} is running a fresh story search.`;
    this.lastError = undefined;

    const promise = this.discovery.runDiscoveryCycle({
      lane: options?.lane,
      rawLeadTarget: options?.rawLeadTarget ?? this.rawLeadTarget,
      surfacedTargetCount: options?.surfacedTargetCount ?? this.surfacedTargetCount,
      forceFresh: options?.forceFresh ?? this.forceFresh,
      executionMode: mode
    });
    this.cyclePromise = promise.then(() => undefined);

    try {
      const result = await promise;
      const durationMs = Math.max(1, new Date(result.report.finishedAt).getTime() - new Date(result.report.startedAt).getTime());
      const cycleReport: DiscoveryModeCycleReport = {
        ...result.report,
        cycleNumber,
        durationMs,
        mode,
        lane: options?.lane ?? this.lane
      };
      this.recentCycles = [cycleReport, ...this.recentCycles].slice(0, appConfig.storyLeadDiscoveryRecentCycles);
      this.currentMessage = cycleReport.summary;
      return result;
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : "Discovery cycle failed.";
      this.currentMessage = this.lastError;
      throw error;
    } finally {
      this.cyclePromise = undefined;
      this.currentCycleStartedAt = undefined;
      if (this.stopRequested && this.mode !== "idle") {
        this.mode = "stopping";
      }
    }
  }

  private finishStop(): void {
    this.mode = "idle";
    this.stopRequested = false;
    this.currentCycleStartedAt = undefined;
    this.nextCycleAt = undefined;
    this.stoppedAt = new Date().toISOString();
    this.currentMessage = this.recentCycles[0]?.summary
      ? `Background collection stopped. ${this.recentCycles[0].summary}`
      : "Background collection is idle.";
  }
}
