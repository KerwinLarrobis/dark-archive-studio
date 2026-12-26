import { type Response, Router } from "express";
import { z } from "zod";
import { fromRepoRelative } from "../utils/fs-utils.js";
import { sanitizeWindowsFilename } from "../utils/text-utils.js";
import { GenerationService } from "../services/generation-service.js";

const generateSchema = z.object({
  lane: z.string().optional(),
  storyId: z.string().optional(),
  candidateId: z.string().optional(),
  referenceId: z.string().optional(),
  mode: z.enum(["prep", "cheap", "production", "dry-run"]).optional(),
  generationControls: z
    .object({
      enableAiImages: z.boolean().optional(),
      aiImageMaxCount: z.number().int().min(0).max(6).optional(),
      aiImageQuality: z.string().trim().min(1).max(40).optional(),
      useConfiguredAiNarration: z.boolean().optional(),
      includeSubscribeOverlay: z.boolean().optional()
    })
    .optional()
});

const reviewSchema = z.object({
  reviewStatus: z.enum(["approved", "rejected"])
});

const cleanupSchema = z.object({
  keepLatest: z.number().int().min(1).max(50).optional()
});

const storyLeadActionSchema = z.object({
  lane: z.string().optional(),
  count: z.number().int().min(1).max(50).optional(),
  forceFresh: z.boolean().optional()
});

const discoveryModeSchema = z.object({
  lane: z.string().optional(),
  count: z.number().int().min(1).max(50).optional(),
  surfacedTargetCount: z.number().int().min(8).max(15).optional(),
  intervalMs: z.number().int().min(3000).max(600000).optional(),
  forceFresh: z.boolean().optional()
});

const storyLeadStateSchema = z.object({
  status: z.enum(["surfaced", "rejected", "archived", "hidden"])
});

const candidateStateSchema = z.object({
  state: z.enum(["ungenerated", "approved", "generating", "generated", "rejected", "archived"])
});

const candidateGenerateSchema = z.object({
  mode: z.enum(["cheap", "production"]).optional(),
  generationControls: z
    .object({
      enableAiImages: z.boolean().optional(),
      aiImageMaxCount: z.number().int().min(0).max(6).optional(),
      aiImageQuality: z.string().trim().min(1).max(40).optional(),
      useConfiguredAiNarration: z.boolean().optional(),
      includeSubscribeOverlay: z.boolean().optional()
    })
    .optional()
});

const storageCleanupSchema = z.object({
  action: z.enum([
    "clear-stale-audio-previews",
    "clear-unused-audio-library",
    "clear-unused-candidate-assets",
    "clear-stale-temp-audio",
    "clear-ai-image-cache",
    "remove-orphan-project-dirs",
    "prune-project-history"
  ]),
  keepLatest: z.number().int().min(1).max(50).optional()
});

const candidateEditorialSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  titleCardSubtitle: z.string().trim().max(180).optional(),
  scriptText: z.string().trim().max(4000).optional(),
  selectedMusicLabel: z.string().trim().min(1).max(160).optional(),
  selectedMusicKey: z.string().trim().min(1).max(600).optional(),
  selectedCueLabels: z.array(z.string().trim().min(1).max(80)).max(16).optional(),
  editorialAiHints: z.array(z.string().trim().min(1).max(120)).max(8).optional(),
  editorialAiImageCount: z.number().int().min(0).max(6).optional(),
  includeSubscribeOverlay: z.boolean().optional()
});

const manualCandidateSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  scriptText: z.string().trim().max(4000).optional()
});

const candidateImproveScriptSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  scriptText: z.string().trim().min(1).max(4000).optional()
});

const candidateVisualSchema = z
  .object({
    enabled: z.boolean().optional(),
    allowRepeat: z.boolean().optional(),
    moveDirection: z.enum(["up", "down"]).optional(),
    sortOrder: z.number().int().min(0).max(500).optional(),
    title: z.string().trim().min(1).max(180).optional(),
    editorialDescription: z.string().trim().min(1).max(600).optional(),
    editorialNotes: z.string().trim().min(1).max(600).optional(),
    placementHint: z.string().trim().min(1).max(200).optional(),
    sourcePageUrl: z.string().url().max(600).optional(),
    sourceImageUrl: z.string().url().max(600).optional(),
    manualBeatTag: z.string().trim().min(1).max(120).optional(),
    confirmedRelevant: z.boolean().optional(),
    creditLicenseNote: z.string().trim().min(1).max(240).optional()
  })
  .refine(
    (value) =>
      value.enabled !== undefined ||
      value.allowRepeat !== undefined ||
      value.moveDirection !== undefined ||
      value.sortOrder !== undefined ||
      value.title !== undefined ||
      value.editorialDescription !== undefined ||
      value.editorialNotes !== undefined ||
      value.placementHint !== undefined ||
      value.sourcePageUrl !== undefined ||
      value.sourceImageUrl !== undefined ||
      value.manualBeatTag !== undefined ||
      value.confirmedRelevant !== undefined ||
      value.creditLicenseNote !== undefined,
    {
    message: "At least one visual update is required."
    }
  );

const candidateUploadSchema = z.object({
  files: z
    .array(
      z.object({
        fileName: z.string().min(1).max(220),
        mimeType: z.string().max(120).optional(),
        contentBase64: z.string().min(1)
      })
    )
    .max(8)
    .default([]),
  remoteImports: z
    .array(
      z
        .object({
          imageUrl: z.string().url().max(600).optional(),
          sourcePageUrl: z.string().url().max(600).optional(),
          fileName: z.string().trim().min(1).max(220).optional(),
          title: z.string().trim().min(1).max(160).optional()
        })
        .refine((value) => Boolean(value.imageUrl || value.sourcePageUrl), {
          message: "A remote import needs either an image URL or a source page URL."
        })
    )
    .max(8)
    .default([]),
  title: z.string().trim().min(1).max(160).optional(),
  description: z.string().trim().min(1).max(600).optional(),
  beatId: z.string().trim().min(1).max(120).optional(),
  placementHint: z.string().trim().min(1).max(200).optional(),
  creditLicenseNote: z.string().trim().min(1).max(240).optional(),
  searchContext: z.string().trim().min(1).max(320).optional()
}).refine((value) => value.files.length > 0 || value.remoteImports.length > 0, {
  message: "At least one local file or remote import is required."
});

export const createProjectsRouter = (generationService: GenerationService): Router => {
  const router = Router();
  const handleProjectMissing = (error: unknown, response: Response): boolean => {
    if (!(error instanceof Error)) {
      return false;
    }

    if (/ENOENT|no such file/i.test(error.message)) {
      response.status(404).json({ message: "Project not found." });
      return true;
    }

    return false;
  };

  router.get("/stories", (_request, response) => {
    response.json(generationService.listStories());
  });

  router.get("/projects", async (_request, response, next) => {
    try {
      response.json(await generationService.listProjects());
    } catch (error) {
      next(error);
    }
  });

  router.get("/candidates", async (_request, response, next) => {
    try {
      response.json(await generationService.listCandidates());
    } catch (error) {
      next(error);
    }
  });

  router.get("/leads", async (request, response, next) => {
    try {
      response.json(await generationService.listStoryLeads(typeof request.query.lane === "string" ? request.query.lane : undefined));
    } catch (error) {
      next(error);
    }
  });

  router.post("/leads/find", async (request, response, next) => {
    try {
      const payload = storyLeadActionSchema.parse(request.body ?? {});
      response.json(await generationService.findStoryLeads(payload));
    } catch (error) {
      next(error);
    }
  });

  router.post("/leads/top-up", async (request, response, next) => {
    try {
      const payload = storyLeadActionSchema.parse(request.body ?? {});
      response.json(await generationService.topUpStoryLeads(payload));
    } catch (error) {
      next(error);
    }
  });

  router.post("/leads/refresh-surfaced", async (request, response, next) => {
    try {
      const payload = storyLeadActionSchema.parse(request.body ?? {});
      response.json(await generationService.refreshSurfacedStoryLeads(payload));
    } catch (error) {
      next(error);
    }
  });

  router.get("/leads/status", async (_request, response, next) => {
    try {
      response.json(await generationService.getStoryLeadStatus());
    } catch (error) {
      next(error);
    }
  });

  router.get("/leads/discovery-mode", async (_request, response, next) => {
    try {
      response.json(generationService.getStoryLeadDiscoveryModeStatus());
    } catch (error) {
      next(error);
    }
  });

  router.post("/leads/discovery-mode/run-once", async (request, response, next) => {
    try {
      const payload = discoveryModeSchema.parse(request.body ?? {});
      response.json(await generationService.runStoryLeadDiscoveryCycle(payload));
    } catch (error) {
      next(error);
    }
  });

  router.post("/leads/discovery-mode/start", async (request, response, next) => {
    try {
      const payload = discoveryModeSchema.parse(request.body ?? {});
      response.json(await generationService.startStoryLeadDiscoveryMode(payload));
    } catch (error) {
      next(error);
    }
  });

  router.post("/leads/discovery-mode/stop", async (_request, response, next) => {
    try {
      response.json(await generationService.stopStoryLeadDiscoveryMode());
    } catch (error) {
      next(error);
    }
  });

  router.get("/leads/background-collection", async (_request, response, next) => {
    try {
      response.json(generationService.getStoryLeadDiscoveryModeStatus());
    } catch (error) {
      next(error);
    }
  });

  router.post("/leads/background-collection/run-once", async (request, response, next) => {
    try {
      const payload = discoveryModeSchema.parse(request.body ?? {});
      response.json(await generationService.runStoryLeadDiscoveryCycle(payload));
    } catch (error) {
      next(error);
    }
  });

  router.post("/leads/background-collection/start", async (request, response, next) => {
    try {
      const payload = discoveryModeSchema.parse(request.body ?? {});
      response.json(await generationService.startStoryLeadDiscoveryMode(payload));
    } catch (error) {
      next(error);
    }
  });

  router.post("/leads/background-collection/stop", async (_request, response, next) => {
    try {
      response.json(await generationService.stopStoryLeadDiscoveryMode());
    } catch (error) {
      next(error);
    }
  });

  router.post("/leads/:leadId/state", async (request, response, next) => {
    try {
      const payload = storyLeadStateSchema.parse(request.body ?? {});
      response.json(await generationService.updateStoryLeadStatus(request.params.leadId, payload.status));
    } catch (error) {
      next(error);
    }
  });

  router.post("/leads/:leadId/approve", async (request, response, next) => {
    try {
      response.json(await generationService.approveStoryLead(request.params.leadId));
    } catch (error) {
      next(error);
    }
  });

  router.post("/candidates/manual", async (request, response, next) => {
    try {
      const payload = manualCandidateSchema.parse(request.body ?? {});
      response.status(201).json(await generationService.createManualCandidate(payload));
    } catch (error) {
      next(error);
    }
  });

  router.post("/candidates/:candidateId/state", async (request, response, next) => {
    try {
      const payload = candidateStateSchema.parse(request.body ?? {});
      response.json(await generationService.updateCandidateState(request.params.candidateId, payload.state));
    } catch (error) {
      next(error);
    }
  });

  router.delete("/candidates/:candidateId", async (request, response, next) => {
    try {
      response.json(await generationService.deleteCandidate(request.params.candidateId));
    } catch (error) {
      next(error);
    }
  });

  router.patch("/candidates/:candidateId/editorial", async (request, response, next) => {
    try {
      const payload = candidateEditorialSchema.parse(request.body ?? {});
      response.json(await generationService.updateCandidateEditorial(request.params.candidateId, payload));
    } catch (error) {
      next(error);
    }
  });

  router.post("/candidates/:candidateId/improve-script", async (request, response, next) => {
    try {
      const payload = candidateImproveScriptSchema.parse(request.body ?? {});
      response.json(await generationService.improveCandidateScript(request.params.candidateId, payload));
    } catch (error) {
      next(error);
    }
  });

  router.post("/candidates/:candidateId/visuals/:visualId", async (request, response, next) => {
    try {
      const payload = candidateVisualSchema.parse(request.body ?? {});
      response.json(await generationService.updateCandidateVisual(request.params.candidateId, request.params.visualId, payload));
    } catch (error) {
      next(error);
    }
  });

  router.post("/candidates/:candidateId/uploads", async (request, response, next) => {
    try {
      const payload = candidateUploadSchema.parse(request.body ?? {});
      response.json(await generationService.addCandidateUploadedVisual(request.params.candidateId, payload));
    } catch (error) {
      next(error);
    }
  });

  router.post("/candidates/:candidateId/generate", async (request, response, next) => {
    try {
      const payload = candidateGenerateSchema.parse(request.body ?? {});
      response.status(202).json(await generationService.generateCandidate(request.params.candidateId, payload.mode, payload.generationControls));
    } catch (error) {
      next(error);
    }
  });

  router.post("/projects/generate", async (request, response, next) => {
    try {
      const payload = generateSchema.parse(request.body ?? {});
      const normalizedPayload = {
        ...payload,
        mode: payload.mode === "dry-run" ? "prep" : payload.mode
      };
      const project = await generationService.createProject(normalizedPayload);
      response.status(202).json(project);
    } catch (error) {
      next(error);
    }
  });

  router.get("/projects/:projectId", async (request, response, next) => {
    try {
      response.json(await generationService.getProject(request.params.projectId));
    } catch (error) {
      if (handleProjectMissing(error, response)) {
        return;
      }
      next(error);
    }
  });

  router.post("/projects/:projectId/review", async (request, response, next) => {
    try {
      const payload = reviewSchema.parse(request.body ?? {});
      response.json(await generationService.updateReviewStatus(request.params.projectId, payload.reviewStatus));
    } catch (error) {
      next(error);
    }
  });

  router.delete("/projects/:projectId", async (request, response, next) => {
    try {
      response.json(await generationService.deleteProject(request.params.projectId));
    } catch (error) {
      if (handleProjectMissing(error, response)) {
        return;
      }
      next(error);
    }
  });

  router.post("/projects/cleanup", async (request, response, next) => {
    try {
      const payload = cleanupSchema.parse(request.body ?? {});
      response.json(await generationService.cleanupProjects(payload.keepLatest));
    } catch (error) {
      next(error);
    }
  });

  router.get("/projects/:projectId/download", async (request, response, next) => {
    try {
      const project = await generationService.getProject(request.params.projectId);
      if (!project.outputPackage) {
        response.status(409).json({ message: "Package is not ready yet." });
        return;
      }

      response.download(
        fromRepoRelative(project.outputPackage.zipPath),
        project.outputPackage.downloadFileName ?? `${sanitizeWindowsFilename(project.title)}-package.zip`
      );
    } catch (error) {
      next(error);
    }
  });

  router.get("/projects/:projectId/video", async (request, response, next) => {
    try {
      const project = await generationService.getProject(request.params.projectId);
      const videoPath = project.renders.short?.videoPath;
      if (!videoPath) {
        response.status(409).json({ message: "Video render is not ready yet." });
        return;
      }

      const fileName = project.outputPackage?.videoFileName ?? `${sanitizeWindowsFilename(project.title)}.mp4`;
      response.download(fromRepoRelative(videoPath), fileName);
    } catch (error) {
      next(error);
    }
  });

  router.get("/storage", async (_request, response, next) => {
    try {
      response.json(await generationService.getStorageSummary());
    } catch (error) {
      next(error);
    }
  });

  router.post("/storage/cleanup", async (request, response, next) => {
    try {
      const payload = storageCleanupSchema.parse(request.body ?? {});
      response.json(await generationService.cleanupStorage(payload.action, payload.keepLatest));
    } catch (error) {
      next(error);
    }
  });

  return router;
};
