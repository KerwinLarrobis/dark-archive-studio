import type {
  CandidateState,
  DiscoveryLaneId,
  GenerationRequest,
  ProjectRecord,
  StoryCandidate,
  StoryLaneId,
  StoryLeadDiscoveryStatus,
  StoryLeadRecord,
  StorySeed
} from "@dark-archive/shared";
import { PipelineOrchestrator } from "../pipeline/orchestrator.js";
import { StorySelector } from "../pipeline/story-selector.js";
import { CandidateRepository } from "./candidate-repository.js";
import { CandidateService } from "./candidate-service.js";
import { NarratorDiagnosticsService } from "./narrator-diagnostics-service.js";
import { ProjectRepository } from "./project-repository.js";
import { ReferenceManifestService } from "./reference-manifest-service.js";
import { StorageService } from "./storage-service.js";
import { StoryLeadDiscoveryRunner } from "./story-lead-discovery-runner.js";
import { StoryLeadRepository } from "./story-lead-repository.js";
import { StoryLeadDiscoveryService } from "./story-lead-discovery-service.js";

export class GenerationService {
  private readonly repository = new ProjectRepository();
  private readonly candidateRepository = new CandidateRepository();
  private readonly leadRepository = new StoryLeadRepository();
  private readonly candidateService = new CandidateService(this.candidateRepository, this.repository);
  private readonly leadDiscovery = new StoryLeadDiscoveryService(this.leadRepository, this.candidateRepository, this.repository);
  private readonly discoveryRunner = new StoryLeadDiscoveryRunner(this.leadDiscovery);
  private readonly orchestrator = new PipelineOrchestrator(this.repository);
  private readonly selector = new StorySelector();
  private readonly referenceManifests = new ReferenceManifestService();
  private readonly narratorDiagnostics = new NarratorDiagnosticsService();
  private readonly storageService = new StorageService(this.candidateRepository, this.repository);
  private readonly activeRuns = new Set<string>();
  get busy() { return this.activeRuns.size > 0; }

  private normalizeLeadLane(lane?: string): DiscoveryLaneId | StoryLaneId | undefined {
    switch (lane) {
      case "recent-incidents":
      case "transport-investigations":
        return "recent-cases";
      case "historical-newspapers":
        return "disturbing-history";
      case "government-records":
        return "government-secrecy";
      default:
        return lane;
    }
  }

  listStories(): StorySeed[] {
    return this.selector.listStories();
  }

  async listCandidates(): Promise<StoryCandidate[]> {
    return await this.candidateService.listCandidates();
  }

  async listStoryLeads(lane?: string): Promise<StoryLeadRecord[]> {
    return await this.leadDiscovery.listSurfacedLeads(this.normalizeLeadLane(lane));
  }

  async findStoryLeads(request: { lane?: string; count?: number; forceFresh?: boolean }): Promise<StoryLeadDiscoveryStatus> {
    return await this.leadDiscovery.findNewLeads({
      lane: this.normalizeLeadLane(request.lane),
      rawLeadTarget: request.count,
      forceFresh: request.forceFresh
    });
  }

  async runStoryLeadDiscoveryCycle(request: { lane?: string; count?: number; forceFresh?: boolean }) {
    await this.discoveryRunner.runOneCycle({
      lane: this.normalizeLeadLane(request.lane),
      rawLeadTarget: request.count,
      forceFresh: request.forceFresh
    });
    return this.discoveryRunner.getStatus();
  }

  async startStoryLeadDiscoveryMode(request: {
    lane?: string;
    count?: number;
    surfacedTargetCount?: number;
    intervalMs?: number;
    forceFresh?: boolean;
  }) {
    return await this.discoveryRunner.start({
      lane: this.normalizeLeadLane(request.lane),
      rawLeadTarget: request.count,
      surfacedTargetCount: request.surfacedTargetCount,
      intervalMs: request.intervalMs,
      forceFresh: request.forceFresh
    });
  }

  async stopStoryLeadDiscoveryMode() {
    return await this.discoveryRunner.stop();
  }

  getStoryLeadDiscoveryModeStatus() {
    return this.discoveryRunner.getStatus();
  }

  async topUpStoryLeads(request: { lane?: string; count?: number }): Promise<StoryLeadDiscoveryStatus> {
    return await this.leadDiscovery.topUpSurfacedLeads({
      lane: this.normalizeLeadLane(request.lane),
      surfacedTargetCount: request.count
    });
  }

  async refreshSurfacedStoryLeads(request: { lane?: string; count?: number }): Promise<StoryLeadDiscoveryStatus> {
    return await this.leadDiscovery.refreshSurfacedQueue({
      lane: this.normalizeLeadLane(request.lane),
      surfacedTargetCount: request.count
    });
  }

  async getStoryLeadStatus() {
    return await this.leadDiscovery.getStatus();
  }

  async updateStoryLeadStatus(leadId: string, status: "surfaced" | "rejected" | "archived" | "hidden") {
    return await this.leadDiscovery.setLeadStatus(leadId, status);
  }

  async updateCandidateState(candidateId: string, state: CandidateState): Promise<StoryCandidate> {
    const candidate = await this.candidateService.updateCandidateState(candidateId, state);
    if (candidate.storyLeadId) {
      if (state === "ungenerated") {
        await this.leadDiscovery.returnLeadToSurfaced(candidate.storyLeadId);
      } else if (state === "rejected" || state === "archived") {
        await this.leadDiscovery.setLeadStatus(candidate.storyLeadId, state);
      }
    }
    return candidate;
  }

  async approveStoryLead(leadId: string): Promise<StoryCandidate> {
    const lead = await this.leadDiscovery.readLead(leadId);
    const candidate = await this.candidateService.approveStoryLead(lead);
    await this.leadDiscovery.markLeadApproved(lead.id, candidate.id);
    return candidate;
  }

  async createManualCandidate(request: { title?: string; scriptText?: string } = {}): Promise<StoryCandidate> {
    return await this.candidateService.createManualCandidate(request);
  }

  async deleteCandidate(candidateId: string): Promise<{ deletedCandidateId: string }> {
    const candidate = await this.candidateService.readCandidate(candidateId);
    const result = await this.candidateService.deleteCandidate(candidateId);
    if (candidate.storyLeadId) {
      await this.leadDiscovery.setLeadStatus(candidate.storyLeadId, "hidden");
    }
    return result;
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
    return await this.candidateService.updateCandidateEditorial(candidateId, updates);
  }

  async improveCandidateScript(
    candidateId: string,
    updates?: {
      title?: string;
      scriptText?: string;
    }
  ) {
    return await this.candidateService.improveCandidateScript(candidateId, updates);
  }

  async setCandidateVisualEnabled(candidateId: string, visualId: string, enabled: boolean): Promise<StoryCandidate> {
    return await this.candidateService.setCandidateVisualEnabled(candidateId, visualId, enabled);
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
    return await this.candidateService.updateCandidateVisual(candidateId, visualId, updates);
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
    return await this.candidateService.addCandidateUploadedVisual(candidateId, input);
  }

  async createProject(request: GenerationRequest): Promise<ProjectRecord> {
    if (!request.storyId && !request.candidateId && !request.referenceId) {
      throw new Error("Discover and approve a story candidate before generating, or pass an explicit storyId.");
    }
    if ((request.generationControls?.enableAiImages || request.generationControls?.useConfiguredAiNarration) && !request.candidateId) {
      throw new Error("AI-assisted images or configured paid narration can only run from an explicitly approved editorial candidate.");
    }

    const runMode = request.mode ?? (request.referenceId ? "cheap" : "production");
    let story: StorySeed;
    let candidateId: string | undefined;
    let referenceManifestId: string | undefined;
    let referenceManifestLabel: string | undefined;
    let referenceMode = false;

    if (request.referenceId) {
      const manifest = await this.referenceManifests.readManifest(request.referenceId);
      story = this.selector.getStory(manifest.storyId);
      referenceManifestId = manifest.id;
      referenceManifestLabel = manifest.label;
      referenceMode = true;
    } else if (request.candidateId) {
      const candidate = await this.candidateService.readCandidate(request.candidateId);
      if (candidate.state === "rejected" || candidate.state === "archived" || candidate.state === "generated") {
        throw new Error("Only ungenerated or approved candidates can be generated.");
      }

      story = candidate.storySeed ?? this.selector.getStory(candidate.storyId);
      candidateId = candidate.id;
    } else {
      story = this.selector.getStory(request.storyId!);
    }

    const project = await this.repository.createProject(story, candidateId, {
      referenceManifestId,
      referenceManifestLabel,
      referenceMode,
      runMode,
      generationControls: request.generationControls
    });
    if (candidateId) {
      await this.candidateService.markGenerating(candidateId, project.id);
    }

    this.activeRuns.add(project.id);
    void this.orchestrator
      .run(project.id, { ...request, mode: runMode, storyId: story.id, candidateId })
      .catch(() => undefined)
      .finally(() => {
        this.activeRuns.delete(project.id);
      });

    return project;
  }

  async generateCandidate(
    candidateId: string,
    mode?: GenerationRequest["mode"],
    generationControls?: GenerationRequest["generationControls"]
  ): Promise<ProjectRecord> {
    const candidate = await this.candidateService.readCandidate(candidateId);
    if (candidate.state !== "approved") {
      throw new Error("Only approved editorial-stage stories can be generated.");
    }
    if (candidate.manualProject) {
      if (!(candidate.editorialScriptText?.trim() || candidate.scriptPreview?.text?.trim())) {
        throw new Error("Manual projects need a script before generation.");
      }
      if (!(candidate.visualOptions ?? []).some((visual) => visual.enabled !== false)) {
        throw new Error("Manual projects need at least one enabled imported visual before generation.");
      }
    }

    return await this.createProject({
      candidateId,
      mode: mode ?? "cheap",
      generationControls: {
        includeSubscribeOverlay: candidate.includeSubscribeOverlay ?? true,
        ...generationControls
      }
    });
  }

  async getNarratorDiagnostics() {
    return await this.narratorDiagnostics.getDiagnostics();
  }

  async getDiscoveryProviderHealth() {
    return await this.leadDiscovery.getProviderHealth();
  }

  async listProjects(): Promise<ProjectRecord[]> {
    return await this.repository.listProjects();
  }

  async getProject(projectId: string): Promise<ProjectRecord> {
    return await this.repository.readProject(projectId);
  }

  async updateReviewStatus(projectId: string, reviewStatus: ProjectRecord["reviewStatus"]): Promise<ProjectRecord> {
    return await this.repository.updateReviewStatus(projectId, reviewStatus);
  }

  async deleteProject(projectId: string): Promise<{ deletedProjectId: string; restoredCandidateId?: string }> {
    const project = await this.repository.readProject(projectId);
    if (project.status === "queued" || project.status === "running") {
      if (this.activeRuns.has(projectId)) {
        await this.repository.markProjectDeleted(projectId, "Deleted while pending or generating.");
      } else {
        await this.repository.deleteProject(projectId);
      }
      if (project.candidateId) {
        const restoredCandidateId = await this.tryRestoreCandidateFromDeletedProject(project.candidateId, project.id);
        if (restoredCandidateId) {
          return {
            deletedProjectId: project.id,
            restoredCandidateId
          };
        }
        return {
          deletedProjectId: project.id
        };
      }

      return { deletedProjectId: project.id };
    }

    await this.repository.deleteProject(projectId);

    if (project.candidateId) {
      const restoredCandidateId = await this.tryRestoreCandidateFromDeletedProject(project.candidateId, project.id);
      if (restoredCandidateId) {
        return {
          deletedProjectId: project.id,
          restoredCandidateId
        };
      }
    }

    return { deletedProjectId: project.id };
  }

  async cleanupProjects(keepLatest?: number): Promise<{
    deletedProjectIds: string[];
    keptProjectIds: string[];
    keepLatest: number;
  }> {
    return await this.repository.cleanupProjects(keepLatest);
  }

  async getStorageSummary() {
    return await this.storageService.getSummary();
  }

  async cleanupStorage(
    action:
      | "clear-stale-audio-previews"
      | "clear-unused-audio-library"
      | "clear-unused-candidate-assets"
      | "clear-stale-temp-audio"
      | "clear-ai-image-cache"
      | "remove-orphan-project-dirs"
      | "prune-project-history",
    keepLatest?: number
  ) {
    return await this.storageService.cleanup(action, keepLatest);
  }

  private async tryRestoreCandidateFromDeletedProject(candidateId: string, projectId: string): Promise<string | undefined> {
    try {
      await this.candidateService.restoreToApprovedFromDeletedProject(candidateId, projectId);
      return candidateId;
    } catch (error) {
      if (error instanceof Error && /^Unknown candidate: /.test(error.message)) {
        return undefined;
      }
      throw error;
    }
  }
}
