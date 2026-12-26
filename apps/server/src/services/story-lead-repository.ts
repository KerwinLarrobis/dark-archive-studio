import type { StoryLeadRecord, StoryLeadStatus } from "@dark-archive/shared";
import path from "node:path";
import { appConfig } from "../config.js";
import { ensureDir, readJsonFile, writeJsonFile } from "../utils/fs-utils.js";

export interface StoryLeadQueueMeta {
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
  discoveryCursor?: number;
}

interface StoryLeadStore {
  leads: StoryLeadRecord[];
  queueMeta?: StoryLeadQueueMeta;
}

const defaultStore = (): StoryLeadStore => ({ leads: [], queueMeta: {} });

const leadStatusPriority = (status: StoryLeadStatus): number => {
  switch (status) {
    case "surfaced":
      return 0;
    case "approved":
      return 1;
    case "generated":
      return 2;
    case "unseen":
      return 3;
    case "rejected":
      return 4;
    case "archived":
      return 5;
    case "hidden":
    default:
      return 6;
  }
};

export class StoryLeadRepository {
  private async readStore(): Promise<StoryLeadStore> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const store = await readJsonFile<StoryLeadStore>(appConfig.storyLeadLedgerPath);
        return {
          leads: Array.isArray(store.leads) ? store.leads : [],
          queueMeta: store.queueMeta ?? {}
        };
      } catch (error) {
        const code = (error as NodeJS.ErrnoException | SyntaxError | undefined)?.["code"];
        if (code === "ENOENT") {
          await ensureDir(path.dirname(appConfig.storyLeadLedgerPath));
          const store = defaultStore();
          await writeJsonFile(appConfig.storyLeadLedgerPath, store);
          return store;
        }

        if (attempt < 2) {
          await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
          continue;
        }

        throw error;
      }
    }

    return defaultStore();
  }

  private async saveStore(store: StoryLeadStore): Promise<void> {
    await writeJsonFile(appConfig.storyLeadLedgerPath, store);
  }

  async listLeads(): Promise<StoryLeadRecord[]> {
    const store = await this.readStore();
    return [...store.leads].sort((left, right) => {
      const statusPriority = leadStatusPriority(left.status) - leadStatusPriority(right.status);
      if (statusPriority !== 0) {
        return statusPriority;
      }

      if ((left.surfacedRank ?? Number.MAX_SAFE_INTEGER) !== (right.surfacedRank ?? Number.MAX_SAFE_INTEGER)) {
        return (left.surfacedRank ?? Number.MAX_SAFE_INTEGER) - (right.surfacedRank ?? Number.MAX_SAFE_INTEGER);
      }

      if (right.evidenceBundleStrength !== left.evidenceBundleStrength) {
        return right.evidenceBundleStrength - left.evidenceBundleStrength;
      }

      return right.discoveredAt.localeCompare(left.discoveredAt);
    });
  }

  async listSurfacedLeads(lane?: StoryLeadRecord["lane"]): Promise<StoryLeadRecord[]> {
    const leads = await this.listLeads();
    return leads.filter((lead) => lead.status === "surfaced" && (!lane || lead.lane === lane));
  }

  async readLead(leadId: string): Promise<StoryLeadRecord> {
    const leads = await this.listLeads();
    const lead = leads.find((entry) => entry.id === leadId);
    if (!lead) {
      throw new Error(`Unknown story lead: ${leadId}`);
    }

    return lead;
  }

  async upsertLead(lead: StoryLeadRecord): Promise<StoryLeadRecord> {
    const store = await this.readStore();
    const index = store.leads.findIndex((entry) => entry.id === lead.id);
    if (index >= 0) {
      store.leads[index] = lead;
    } else {
      store.leads.push(lead);
    }

    await this.saveStore(store);
    return lead;
  }

  async upsertLeads(leads: StoryLeadRecord[]): Promise<void> {
    const store = await this.readStore();
    for (const lead of leads) {
      const index = store.leads.findIndex((entry) => entry.id === lead.id);
      if (index >= 0) {
        store.leads[index] = lead;
      } else {
        store.leads.push(lead);
      }
    }

    await this.saveStore(store);
  }

  async updateLead(leadId: string, updater: (lead: StoryLeadRecord) => StoryLeadRecord): Promise<StoryLeadRecord> {
    const store = await this.readStore();
    const index = store.leads.findIndex((entry) => entry.id === leadId);
    if (index < 0) {
      throw new Error(`Unknown story lead: ${leadId}`);
    }

    store.leads[index] = updater(store.leads[index]!);
    await this.saveStore(store);
    return store.leads[index]!;
  }

  async getQueueMeta(): Promise<StoryLeadQueueMeta> {
    const store = await this.readStore();
    return store.queueMeta ?? {};
  }

  async updateQueueMeta(updater: (meta: StoryLeadQueueMeta) => StoryLeadQueueMeta): Promise<StoryLeadQueueMeta> {
    const store = await this.readStore();
    const nextMeta = updater(store.queueMeta ?? {});
    store.queueMeta = nextMeta;
    await this.saveStore(store);
    return nextMeta;
  }
}
