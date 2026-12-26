import type { CandidateState, StoryCandidate } from "@dark-archive/shared";
import { appConfig } from "../config.js";
import { ensureDir, readJsonFile, writeJsonFile } from "../utils/fs-utils.js";

export interface CandidateQueueMeta {
  lastAction?: "bootstrap" | "top-up" | "reprepare";
  lastActionAt?: string;
  lastActionSummary?: string;
  lastTopUpAt?: string;
  lastTopUpAddedCount?: number;
  lastTopUpSkippedReason?: string;
  lastReprepareAt?: string;
}

interface CandidateStore {
  candidates: StoryCandidate[];
  queueMeta?: CandidateQueueMeta;
}

const defaultStore = (): CandidateStore => ({ candidates: [], queueMeta: {} });

const normalizeState = (state: string | undefined): CandidateState => {
  switch (state) {
    case "approved":
    case "generating":
    case "generated":
    case "rejected":
    case "archived":
    case "ungenerated":
      return state;
    case "discovered":
    case "shortlisted":
    default:
      return "ungenerated";
  }
};

export class CandidateRepository {
  private async readStore(): Promise<CandidateStore> {
    try {
      return await readJsonFile<CandidateStore>(appConfig.candidateQueuePath);
    } catch {
      await ensureDir(appConfig.dataDir);
      await writeJsonFile(appConfig.candidateQueuePath, defaultStore());
      return defaultStore();
    }
  }

  private async saveStore(store: CandidateStore): Promise<void> {
    await writeJsonFile(appConfig.candidateQueuePath, store);
  }

  async listCandidates(): Promise<StoryCandidate[]> {
    const store = await this.readStore();
    const normalizedCandidates = store.candidates.map((candidate) => ({
      ...candidate,
      state: normalizeState(candidate.state)
    }));

    return [...normalizedCandidates].sort((left, right) => {
      const statePriority = this.statePriority(left.state) - this.statePriority(right.state);
      if (statePriority !== 0) {
        return statePriority;
      }

      if (right.totalScore !== left.totalScore) {
        return right.totalScore - left.totalScore;
      }

      return right.discoveredAt.localeCompare(left.discoveredAt);
    });
  }

  async readCandidate(candidateId: string): Promise<StoryCandidate> {
    const candidates = await this.listCandidates();
    const candidate = candidates.find((entry) => entry.id === candidateId);
    if (!candidate) {
      throw new Error(`Unknown candidate: ${candidateId}`);
    }

    return candidate;
  }

  async upsertCandidate(candidate: StoryCandidate): Promise<StoryCandidate> {
    const store = await this.readStore();
    const index = store.candidates.findIndex((entry) => entry.id === candidate.id);
    if (index >= 0) {
      store.candidates[index] = candidate;
    } else {
      store.candidates.push(candidate);
    }

    await this.saveStore(store);
    return candidate;
  }

  async updateCandidate(candidateId: string, updater: (candidate: StoryCandidate) => StoryCandidate): Promise<StoryCandidate> {
    const store = await this.readStore();
    const index = store.candidates.findIndex((entry) => entry.id === candidateId);
    if (index < 0) {
      throw new Error(`Unknown candidate: ${candidateId}`);
    }

    store.candidates[index] = updater(store.candidates[index]!);
    await this.saveStore(store);
    return store.candidates[index]!;
  }

  async setCandidateState(candidateId: string, state: CandidateState): Promise<StoryCandidate> {
    return await this.updateCandidate(candidateId, (candidate) => ({
      ...candidate,
      state,
      updatedAt: new Date().toISOString()
    }));
  }

  async deleteCandidate(candidateId: string): Promise<StoryCandidate> {
    const store = await this.readStore();
    const index = store.candidates.findIndex((entry) => entry.id === candidateId);
    if (index < 0) {
      throw new Error(`Unknown candidate: ${candidateId}`);
    }

    const [removed] = store.candidates.splice(index, 1);
    await this.saveStore(store);
    return {
      ...removed!,
      state: normalizeState(removed?.state)
    };
  }

  async getQueueMeta(): Promise<CandidateQueueMeta> {
    const store = await this.readStore();
    return store.queueMeta ?? {};
  }

  async updateQueueMeta(updater: (meta: CandidateQueueMeta) => CandidateQueueMeta): Promise<CandidateQueueMeta> {
    const store = await this.readStore();
    const nextMeta = updater(store.queueMeta ?? {});
    store.queueMeta = nextMeta;
    await this.saveStore(store);
    return nextMeta;
  }

  private statePriority(state: CandidateState): number {
    switch (state) {
      case "generating":
        return 0;
      case "approved":
        return 1;
      case "ungenerated":
        return 2;
      case "generated":
        return 3;
      case "rejected":
        return 4;
      case "archived":
      default:
        return 5;
    }
  }
}
