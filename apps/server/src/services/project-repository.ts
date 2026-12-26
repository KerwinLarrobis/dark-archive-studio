import { randomUUID } from "node:crypto";
import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import {
  PIPELINE_STEP_ORDER,
  STORY_LANES,
  type PipelineStep,
  type PipelineStepId,
  type ProjectRecord,
  type StoryLaneId,
  type StorySeed
} from "@dark-archive/shared";
import { appConfig } from "../config.js";
import { serverBuildInfo } from "../generated/build-info.js";
import { ensureDir, readJsonFile, writeJsonFile } from "../utils/fs-utils.js";

const pipelineLabels: Record<PipelineStepId, string> = {
  story: "Story Selection",
  risk: "Risk Filter",
  research: "Research Pack",
  scripts: "Script Generator",
  narration: "Narration",
  assets: "Asset Fetch",
  scenes: "Scene Planner",
  sound: "Sound Design",
  render: "Video Render",
  metadata: "Metadata",
  package: "Download Package"
};

const buildPipelineSteps = (): PipelineStep[] =>
  PIPELINE_STEP_ORDER.map((id) => ({
    id,
    label: pipelineLabels[id],
    status: "pending",
    updatedAt: new Date().toISOString()
  }));

export const laneLabel = (lane: StoryLaneId): string =>
  STORY_LANES.find((entry) => entry.id === lane)?.label ?? lane;

export class ProjectRepository {
  getProjectDir(projectId: string): string {
    return path.join(appConfig.projectsDir, projectId);
  }

  getManifestPath(projectId: string): string {
    return path.join(this.getProjectDir(projectId), "project.json");
  }

  async createProject(
    story: StorySeed,
    candidateId?: string,
    options?: {
      referenceManifestId?: string;
      referenceManifestLabel?: string;
      referenceMode?: boolean;
      runMode?: ProjectRecord["runMode"];
      generationControls?: ProjectRecord["generationControls"];
    }
  ): Promise<ProjectRecord> {
    const projectId = randomUUID();
    const now = new Date().toISOString();
    const projectDir = this.getProjectDir(projectId);
    await ensureDir(projectDir);

    const project: ProjectRecord = {
      id: projectId,
      createdAt: now,
      updatedAt: now,
      status: "queued",
      reviewStatus: "pending",
      lane: story.lane,
      title: story.title,
      summary: story.overview,
      seedId: story.id,
      candidateId,
      runMode: options?.runMode,
      generationControls: options?.generationControls,
      referenceMode: options?.referenceMode ?? false,
      referenceManifestId: options?.referenceManifestId,
      referenceManifestLabel: options?.referenceManifestLabel,
      scripts: {},
      narration: {},
      assets: [],
      scenes: {},
      soundDesign: {},
      renders: {},
      sources: story.sourceList,
      usage: options?.runMode
        ? {
            runMode: options.runMode,
            aiImageCount: 0,
            aiImageGeneratedCount: 0,
            aiImageCacheHitCount: 0,
            estimatedAiImageCount: 0,
            narrationGenerationCount: 0,
            narrationCacheHitCount: 0,
            estimatedNarrationNeeded: true,
            paidNarrationUsed: false
          }
        : undefined,
      pipeline: buildPipelineSteps(),
      logs: [`Queued project for ${story.title}.`],
      buildSnapshot: {
        backendBuildId: serverBuildInfo.buildId,
        backendBuildTimestamp: serverBuildInfo.buildTimestamp,
        backendCommitHash: serverBuildInfo.commitHash,
        appVersion: appConfig.appVersion,
        configProfile: appConfig.configProfile,
        narrationProvider: appConfig.narrationProvider,
        aiImageMode: appConfig.aiImageMode
      }
    };

    await this.saveProject(project);
    return project;
  }

  async saveProject(project: ProjectRecord): Promise<void> {
    project.updatedAt = new Date().toISOString();
    await writeJsonFile(this.getManifestPath(project.id), project);
  }

  async readProject(projectId: string): Promise<ProjectRecord> {
    return await readJsonFile<ProjectRecord>(this.getManifestPath(projectId));
  }

  async updateProject(
    projectId: string,
    updater: (project: ProjectRecord) => ProjectRecord | Promise<ProjectRecord>
  ): Promise<ProjectRecord> {
    const project = await this.readProject(projectId);
    const updated = await updater(project);
    await this.saveProject(updated);
    return updated;
  }

  async setStepStatus(projectId: string, stepId: PipelineStepId, status: PipelineStep["status"], detail?: string): Promise<void> {
    await this.updateProject(projectId, async (project) => {
      project.pipeline = project.pipeline.map((step) =>
        step.id === stepId
          ? {
              ...step,
              status,
              detail,
              updatedAt: new Date().toISOString()
            }
          : step
      );

      if (status === "failed") {
        project.status = "failed";
      } else if (project.status === "queued") {
        project.status = "running";
      }

      if (detail) {
        project.logs.push(`${pipelineLabels[stepId]}: ${detail}`);
      }

      return project;
    });
  }

  async listProjects(options?: { includeDeleted?: boolean }): Promise<ProjectRecord[]> {
    const directories = await readdir(appConfig.projectsDir, { withFileTypes: true });
    const projects = await Promise.all(
      directories
        .filter((entry) => entry.isDirectory())
        .map(async (entry) => {
          try {
            return await this.readProject(entry.name);
          } catch {
            return undefined;
          }
        })
    );

    return projects
      .filter((project): project is ProjectRecord => Boolean(project))
      .filter((project) => options?.includeDeleted ? true : !project.deletedAt)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  async markProjectDeleted(projectId: string, reason: string): Promise<ProjectRecord> {
    return await this.updateProject(projectId, async (project) => ({
      ...project,
      deletedAt: new Date().toISOString(),
      deleteReason: reason,
      logs: [...project.logs, `Project deleted: ${reason}`]
    }));
  }

  async updateReviewStatus(projectId: string, reviewStatus: ProjectRecord["reviewStatus"]): Promise<ProjectRecord> {
    return await this.updateProject(projectId, async (project) => {
      project.reviewStatus = reviewStatus;
      project.logs.push(`Review status set to ${reviewStatus}.`);
      return project;
    });
  }

  async deleteProject(projectId: string): Promise<ProjectRecord> {
    const project = await this.readProject(projectId);
    await rm(this.getProjectDir(projectId), { recursive: true, force: true });
    return project;
  }

  async cleanupProjects(keepLatest = appConfig.projectRetentionCount): Promise<{
    deletedProjectIds: string[];
    keptProjectIds: string[];
    keepLatest: number;
  }> {
    const projects = await this.listProjects({ includeDeleted: true });
    const safeKeepLatest = Math.max(1, keepLatest);
    const protectedIds = new Set<string>();

    projects.filter((project) => !project.deletedAt).slice(0, safeKeepLatest).forEach((project) => protectedIds.add(project.id));
    projects
      .filter((project) => project.status === "queued" || project.status === "running")
      .forEach((project) => protectedIds.add(project.id));

    const newestReady = projects.find((project) => project.status === "ready");
    const newestApproved = projects.find((project) => project.reviewStatus === "approved");

    if (newestReady) {
      protectedIds.add(newestReady.id);
    }

    if (newestApproved) {
      protectedIds.add(newestApproved.id);
    }

    const deletedProjectIds: string[] = [];
    for (const project of projects) {
      if (protectedIds.has(project.id)) {
        continue;
      }

      await rm(this.getProjectDir(project.id), { recursive: true, force: true });
      deletedProjectIds.push(project.id);
    }

    return {
      deletedProjectIds,
      keptProjectIds: projects.filter((project) => protectedIds.has(project.id)).map((project) => project.id),
      keepLatest: safeKeepLatest
    };
  }
}
