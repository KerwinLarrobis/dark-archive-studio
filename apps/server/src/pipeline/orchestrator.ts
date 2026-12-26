import type { GenerationRequest } from "@dark-archive/shared";
import { appConfig } from "../config.js";
import { AssetFetcher } from "./asset-fetcher.js";
import { MetadataGenerator } from "./metadata-generator.js";
import { NarrationGenerator } from "./narration-generator.js";
import { CandidateRepository } from "../services/candidate-repository.js";
import { PackageService } from "../services/package-service.js";
import { ProjectRepository } from "../services/project-repository.js";
import { RenderService } from "./render-service.js";
import { ResearchPackGenerator } from "./research-pack-generator.js";
import { RiskFilter } from "./risk-filter.js";
import { ScenePlanner } from "./scene-planner.js";
import { ScriptGenerator } from "./script-generator.js";
import { SoundDesigner } from "./sound-design.js";
import { StorySelector } from "./story-selector.js";
import { ReferenceManifestService } from "../services/reference-manifest-service.js";
import { QualityGateService } from "./quality-gate.js";

class DeletedProjectError extends Error {
  constructor(projectId: string) {
    super(`Project ${projectId} was deleted during generation.`);
    this.name = "DeletedProjectError";
  }
}

export class PipelineOrchestrator {
  private readonly selector = new StorySelector();
  private readonly riskFilter = new RiskFilter();
  private readonly researchGenerator = new ResearchPackGenerator();
  private readonly scriptGenerator = new ScriptGenerator();
  private readonly narrationGenerator = new NarrationGenerator();
  private readonly assetFetcher = new AssetFetcher();
  private readonly scenePlanner = new ScenePlanner();
  private readonly soundDesigner = new SoundDesigner();
  private readonly renderService = new RenderService();
  private readonly metadataGenerator = new MetadataGenerator();
  private readonly packageService = new PackageService();
  private readonly referenceManifests = new ReferenceManifestService();
  private readonly qualityGate = new QualityGateService();
  private readonly candidateRepository = new CandidateRepository();

  constructor(private readonly repository: ProjectRepository) {}

  private async ensureProjectActive(projectId: string): Promise<void> {
    const project = await this.repository.readProject(projectId);
    if (project.deletedAt) {
      throw new DeletedProjectError(projectId);
    }
  }

  private buildValidation(input: {
    candidateId?: string;
    generationControls?: GenerationRequest["generationControls"];
    storyTitle: string;
    script: NonNullable<Awaited<ReturnType<ScriptGenerator["generate"]>>>;
    narration: NonNullable<Awaited<ReturnType<NarrationGenerator["generate"]>>>;
    assets: Awaited<ReturnType<AssetFetcher["fetch"]>>["assets"];
    scenes: ReturnType<ScenePlanner["plan"]>;
    sound: Awaited<ReturnType<SoundDesigner["build"]>>;
    render: Awaited<ReturnType<RenderService["render"]>>;
    runMode: string;
  }) {
    const requestedImageCap = input.generationControls?.enableAiImages
      ? input.generationControls.aiImageMaxCount ?? 0
      : input.runMode === "cheap"
        ? appConfig.cheapAiImageMaxCount
        : appConfig.productionAiImageMaxCount;
    const aiImageCount = input.assets.filter((asset) => asset.provider === "openai-image").length;
    const selectedAssets = input.assets.filter((asset) => asset.requiredUse || asset.selectedByEditor);
    const selectedAssetIds = new Set(selectedAssets.map((asset) => asset.id));
    const usedSelectedAssetIds = new Set(
      input.scenes.map((scene) => scene.assetId).filter((assetId): assetId is string => Boolean(assetId && selectedAssetIds.has(assetId)))
    );
    const skippedSelectedImageIds = selectedAssets
      .map((asset) => asset.id)
      .filter((assetId) => !usedSelectedAssetIds.has(assetId));
    const repeatCounts = new Map<string, number>();
    input.scenes.forEach((scene) => {
      if (!scene.assetId) {
        return;
      }
      repeatCounts.set(scene.assetId, (repeatCounts.get(scene.assetId) ?? 0) + 1);
    });
    const repeatImageIds = [...repeatCounts.entries()]
      .filter(([, count]) => count > 1)
      .map(([assetId]) => assetId);
    const titleCard = input.render.titleCard;
    const missingContextFlags = input.script.quality.missingContextFlags ?? [];
    const durationDiagnostics = input.render.durationDiagnostics;
    return {
      generatedFromApprovedOnly: Boolean(input.candidateId),
      fullTitleRendered: titleCard?.fullTitleRendered ?? false,
      titleTruncated: titleCard?.titleTruncated ?? true,
      titleLineCount: titleCard?.titleLineCount ?? 0,
      requestedVoiceHonored: input.narration.requestedVoiceHonored ?? false,
      subtitleAlignmentMode: input.narration.subtitleAlignmentMode ?? "duration-weighted-heuristic",
      aiImageCount,
      aiImageWithinCap: requestedImageCap <= 0 ? aiImageCount === 0 : aiImageCount <= requestedImageCap,
      cueFallbackUsed: input.sound.cueFallbackUsed ?? false,
      lowQualityCueRejectedCount: input.sound.rejectedCueDiagnostics?.length ?? 0,
      narrationDurationSeconds: durationDiagnostics?.narrationDurationSeconds ?? input.narration.durationSeconds,
      subtitleEndSeconds: durationDiagnostics?.subtitleEndSeconds ?? Math.max(...(input.narration.cues ?? []).map((cue) => cue.endMs / 1000), input.narration.durationSeconds),
      visualPlanDurationSeconds: durationDiagnostics?.visualPlanDurationSeconds ?? Math.max(...input.scenes.map((scene) => scene.endMs ? scene.endMs / 1000 : scene.durationSeconds), 0),
      targetRenderDurationSeconds: durationDiagnostics?.targetDurationSeconds ?? input.render.durationSeconds,
      finalRenderDurationSeconds: durationDiagnostics?.finalRenderDurationSeconds ?? input.render.durationSeconds,
      renderDurationSafe: durationDiagnostics?.durationSafe ?? true,
      selectedImageCount: selectedAssets.length,
      selectedImagesUsedCount: usedSelectedAssetIds.size,
      skippedSelectedImageIds,
      repeatImageIds,
      holdDurationsSummary: input.scenes.map((scene) => `${scene.assetId ?? "card"} ${(scene.durationSeconds ?? 0).toFixed(1)}s`),
      visualBeatPlanSummary: input.scenes.map((scene, index) => {
        const start = typeof scene.startMs === "number" ? `${(scene.startMs / 1000).toFixed(1)}s` : "0.0s";
        const end = typeof scene.endMs === "number" ? `${(scene.endMs / 1000).toFixed(1)}s` : `${scene.durationSeconds.toFixed(1)}s`;
        return `${index + 1}. ${start}-${end} ${scene.assetId ?? "card"}${scene.beatIds?.length ? ` [${scene.beatIds.join(", ")}]` : ""} :: ${scene.narrationText.slice(0, 72)}`;
      }),
      bannedFillerCount: input.script.quality.bannedFillerCount ?? 0,
      missingContextFlagCount: missingContextFlags.length,
      missingContextFlags,
      finalAssetManifestComplete: Boolean(
        input.sound.audioManifestPath &&
          input.render.videoPath &&
          input.narration.audioPath &&
          input.assets.length > 0
      )
    };
  }

  async run(projectId: string, request: GenerationRequest): Promise<void> {
    const projectDir = this.repository.getProjectDir(projectId);
    const runMode = request.mode ?? (request.referenceId ? "cheap" : "production");
    const manualApprovedGeneration = Boolean(request.candidateId);
    const generationControls = request.generationControls;

    try {
      await this.ensureProjectActive(projectId);
      const referenceManifest = request.referenceId ? await this.referenceManifests.readManifest(request.referenceId) : undefined;
      const preparedCandidate = referenceManifest
        ? undefined
        : request.candidateId
          ? await this.candidateRepository.readCandidate(request.candidateId).catch(() => undefined)
          : undefined;
      const storySeed =
        preparedCandidate?.storySeed ??
        this.selector.selectStory({
          ...request,
          storyId: preparedCandidate?.storyId ?? request.storyId
        });
      const fallbackPreparedCandidate =
        preparedCandidate ??
        (await this.candidateRepository.listCandidates()).find(
          (candidate) =>
            candidate.storyId === storySeed.id &&
            candidate.prepStatus === "ready" &&
            Boolean(candidate.scriptPreview)
        );
      const storyPacket = this.researchGenerator.buildStoryPacket(storySeed);
      if (fallbackPreparedCandidate?.title?.trim()) {
        storyPacket.title = fallbackPreparedCandidate.title.trim();
      }
      storyPacket.titleCardSubtitle = fallbackPreparedCandidate?.titleCardSubtitle?.trim() || undefined;

      await this.repository.setStepStatus(projectId, "story", "running", `Selected ${storySeed.title}.`);
      await this.repository.updateProject(projectId, async (project) => {
        project.storyPacket = storyPacket;
        project.sources = storyPacket.sourceList;
        project.title = fallbackPreparedCandidate?.title?.trim() || storyPacket.title;
        project.summary = fallbackPreparedCandidate?.summary ?? storyPacket.overview;
        project.runMode = runMode;
        return project;
      });
      await this.repository.setStepStatus(projectId, "story", "completed", `Using ${storySeed.title}.`);
      await this.ensureProjectActive(projectId);

      await this.repository.setStepStatus(projectId, "risk", "running", "Checking story against safety rules.");
      const riskAssessment = this.riskFilter.assess(storySeed);
      if (!riskAssessment.approved) {
        throw new Error(`Risk filter rejected story: ${riskAssessment.reasons.join(", ")}`);
      }
      await this.repository.updateProject(projectId, async (project) => {
        project.riskAssessment = riskAssessment;
        return project;
      });
      await this.repository.setStepStatus(projectId, "risk", "completed", "Story passed the risk filter.");
      await this.ensureProjectActive(projectId);

      await this.repository.setStepStatus(projectId, "research", "running", "Building research packet.");
      const researchPack = await this.researchGenerator.generate(projectDir, storyPacket, riskAssessment.warnings);
      await this.repository.updateProject(projectId, async (project) => {
        project.researchPack = researchPack;
        return project;
      });
      await this.repository.setStepStatus(projectId, "research", "completed", "Research pack ready.");
      await this.ensureProjectActive(projectId);

      await this.repository.setStepStatus(projectId, "scripts", "running", "Writing the Shorts script.");
      const shortScript = await this.scriptGenerator.generate(projectDir, storyPacket, researchPack, "short", referenceManifest, {
        preparedPreview: fallbackPreparedCandidate?.scriptPreview,
        preparedBeatOutline: fallbackPreparedCandidate?.beatOutline
      });
      const narrationEstimate = await this.narrationGenerator.estimate(shortScript, referenceManifest, runMode, generationControls);
      const initialQualityReport = this.qualityGate.evaluate(projectDir, runMode, storyPacket, shortScript, referenceManifest);
      await this.repository.updateProject(projectId, async (project) => {
        project.scripts = { short: shortScript };
        project.qualityReport = initialQualityReport;
        project.usage = {
          runMode,
          aiImageCount: 0,
          aiImageGeneratedCount: 0,
          aiImageCacheHitCount: 0,
          estimatedAiImageCount:
            generationControls?.enableAiImages
              ? Math.min(
                  generationControls.aiImageMaxCount ?? (runMode === "cheap" ? 3 : 4),
                  referenceManifest?.beats.filter((beat) => Boolean(beat.aiImagePrompt) && beat.visualMode !== "asset-only").length ??
                    Math.min(shortScript.sentenceBlocks.length, generationControls.aiImageMaxCount ?? (runMode === "cheap" ? 3 : 4))
                )
              : Math.min(
                  runMode === "cheap" ? appConfig.cheapAiImageMaxCount : appConfig.productionAiImageMaxCount,
                  referenceManifest?.beats.filter((beat) => Boolean(beat.aiImagePrompt) && beat.visualMode !== "asset-only").length ?? 0
                ),
          narrationGenerationCount: 0,
          narrationCacheHitCount: narrationEstimate.cacheHit ? 1 : 0,
          estimatedNarrationNeeded: narrationEstimate.narrationGenerationNeeded,
          aiImageRunState: generationControls?.enableAiImages ? "skipped" : "disabled",
          storyPrepPath: appConfig.scriptPrepMode,
          narrationSource: narrationEstimate.cacheHit ? "reused" : "generated",
          narrationCacheKey: narrationEstimate.cacheKey,
          narrationReason: narrationEstimate.reason,
          narrationCharacterCount: shortScript.text.length,
          paidNarrationUsed: false
        };
        return project;
      });
      await this.repository.setStepStatus(
        projectId,
        "scripts",
        "completed",
        fallbackPreparedCandidate?.scriptPreview ? "Reused prepared script preview." : "Scripts generated."
      );
      await this.ensureProjectActive(projectId);

      if (runMode === "prep") {
        for (const stepId of ["narration", "assets", "scenes", "sound", "render", "metadata", "package"] as const) {
          await this.repository.setStepStatus(projectId, stepId, "completed", "Skipped in prep mode.");
        }
        await this.repository.updateProject(projectId, async (project) => {
          project.status = "ready";
          project.logs.push(`Prep mode completed with quality score ${initialQualityReport.overallScore}/${initialQualityReport.threshold}.`);
          return project;
        });
        return;
      }

      if (!initialQualityReport.passed && !manualApprovedGeneration) {
        throw new Error(`Quality gate failed before rendering: ${initialQualityReport.overallScore} < ${initialQualityReport.threshold}`);
      }
      if (!initialQualityReport.passed && manualApprovedGeneration) {
        await this.repository.updateProject(projectId, async (project) => {
          project.logs.push(
            `Quality gate warning only: ${initialQualityReport.overallScore} < ${initialQualityReport.threshold}. Manual approval allowed render to continue.`
          );
          return project;
        });
      }

      await this.repository.setStepStatus(projectId, "narration", "running", "Generating narration and subtitle files.");
      const shortNarration = await this.narrationGenerator.generate(
        projectDir,
        "short",
        shortScript,
        referenceManifest,
        runMode,
        generationControls
      );
      await this.repository.updateProject(projectId, async (project) => {
        project.narration = { short: shortNarration };
        project.usage = {
          runMode,
          aiImageCount: project.usage?.aiImageCount ?? 0,
          aiImageGeneratedCount: project.usage?.aiImageGeneratedCount ?? 0,
          aiImageCacheHitCount: project.usage?.aiImageCacheHitCount ?? 0,
          estimatedAiImageCount: project.usage?.estimatedAiImageCount ?? 0,
          aiImageRunState: project.usage?.aiImageRunState ?? (generationControls?.enableAiImages ? "skipped" : "disabled"),
          narrationGenerationCount: shortNarration.generationCount ?? 1,
          narrationCacheHitCount: shortNarration.cacheHit ? 1 : 0,
          estimatedNarrationNeeded: !shortNarration.cacheHit,
          storyPrepPath: project.usage?.storyPrepPath ?? appConfig.scriptPrepMode,
          narrationSource: shortNarration.source,
          narrationCacheKey: shortNarration.cacheKey,
          narrationReason: shortNarration.generationReason,
          narrationCharacterCount: shortNarration.characterCount,
          paidNarrationUsed: shortNarration.provider === "elevenlabs" || shortNarration.provider === "openai"
        };
        return project;
      });
      await this.repository.setStepStatus(
        projectId,
        "narration",
        "completed",
        `Narration ${shortNarration.source === "reused" ? "reused" : "generated"} with ${shortNarration.provider}${shortNarration.voiceName ? ` / ${shortNarration.voiceName}` : ""}${
          shortNarration.fallbackUsed ? ` (fallback from ${shortNarration.fallbackFrom})` : ""
        }.`
      );
      await this.ensureProjectActive(projectId);

      await this.repository.setStepStatus(projectId, "assets", "running", "Fetching archival and free-stock stills.");
      const enabledReviewedVisuals = (fallbackPreparedCandidate?.visualOptions ?? []).filter((visual) => visual.enabled);
      if (fallbackPreparedCandidate?.visualOptions?.length && enabledReviewedVisuals.length === 0) {
        throw new Error("All reviewed visuals are disabled. Re-enable at least one visual before generation.");
      }
      const assetResult =
        enabledReviewedVisuals.length > 0
          ? await this.assetFetcher.prepareEditorialAssets(
              projectDir,
              storyPacket,
              shortScript,
              shortNarration,
              enabledReviewedVisuals,
              runMode,
              generationControls,
              fallbackPreparedCandidate?.editorialAiHints
            )
          : await this.assetFetcher.fetch(projectDir, storyPacket, shortScript, shortNarration, referenceManifest, runMode, generationControls);
      const assets = assetResult.assets;
      await this.repository.updateProject(projectId, async (project) => {
        project.assets = assets;
        project.usage = {
          runMode,
          aiImageCount: assetResult.aiImageCount,
          aiImageGeneratedCount: assetResult.aiImageGeneratedCount,
          aiImageCacheHitCount: assetResult.aiImageCacheHitCount,
          estimatedAiImageCount: assetResult.estimatedAiImageCount,
          aiImageRunState:
            !generationControls?.enableAiImages
              ? "disabled"
              : assetResult.aiImageGeneratedCount > 0
                ? "generated"
                : assetResult.aiImageCacheHitCount > 0
                  ? "reused"
                  : "skipped",
          narrationGenerationCount: project.usage?.narrationGenerationCount ?? 0,
          narrationCacheHitCount: project.usage?.narrationCacheHitCount ?? 0,
          estimatedNarrationNeeded: project.usage?.estimatedNarrationNeeded ?? true,
          storyPrepPath: project.usage?.storyPrepPath ?? appConfig.scriptPrepMode,
          narrationSource: project.usage?.narrationSource,
          narrationCacheKey: project.usage?.narrationCacheKey,
          narrationReason: project.usage?.narrationReason,
          narrationCharacterCount: project.usage?.narrationCharacterCount,
          paidNarrationUsed: project.usage?.paidNarrationUsed ?? false
        };
        return project;
      });
      await this.repository.setStepStatus(
        projectId,
        "assets",
        "completed",
        enabledReviewedVisuals.length > 0
          ? (() => {
              const aiStillCount = assets.filter((asset) => asset.provider === "openai-image").length;
              const reviewedCount = Math.max(0, assets.length - aiStillCount);
              return aiStillCount > 0
                ? `Loaded ${reviewedCount} reviewed visuals and ${aiStillCount} AI-assisted stills from editorial staging.`
                : `Loaded ${reviewedCount} reviewed visuals from editorial staging.`;
            })()
          : assets.length > 0
            ? `Fetched ${assets.length} still images.`
            : "No remote images found. Card-based fallback is ready."
      );
      await this.ensureProjectActive(projectId);

      await this.repository.setStepStatus(projectId, "scenes", "running", "Planning vertical Shorts scenes.");
      const shortScenes = this.scenePlanner.plan("short", storyPacket, shortScript, shortNarration, assets, referenceManifest);
      await this.repository.updateProject(projectId, async (project) => {
        project.scenes = { short: shortScenes };
        return project;
      });
      await this.repository.setStepStatus(projectId, "scenes", "completed", "Scene plans created.");
      await this.ensureProjectActive(projectId);

      await this.repository.setStepStatus(projectId, "sound", "running", "Building ambience and sound-effect layers.");
      const shortSound = await this.soundDesigner.build(
        projectDir,
        "short",
        storyPacket,
        shortScript,
        shortNarration,
        shortScenes,
        referenceManifest,
        runMode,
        fallbackPreparedCandidate?.editorialAudioPlan
      );
      const verifiedQualityReport = this.qualityGate.evaluate(projectDir, runMode, storyPacket, shortScript, referenceManifest, assets, shortSound);
      await this.repository.updateProject(projectId, async (project) => {
        project.soundDesign = { short: shortSound };
        project.qualityReport = verifiedQualityReport;
        return project;
      });
      await this.repository.setStepStatus(
        projectId,
        "sound",
        "completed",
        shortSound.sfxEnabled
          ? `Sound mixed with ${shortSound.musicTrackLabel} and ${shortSound.cues.length} cue(s).`
          : `Sound mixed with ${shortSound.musicTrackLabel}. SFX were skipped by config.`
      );
      await this.ensureProjectActive(projectId);

      if (!verifiedQualityReport.passed && !manualApprovedGeneration) {
        throw new Error(`Quality gate failed after asset/audio build: ${verifiedQualityReport.overallScore} < ${verifiedQualityReport.threshold}`);
      }
      if (!verifiedQualityReport.passed && manualApprovedGeneration) {
        await this.repository.updateProject(projectId, async (project) => {
          project.logs.push(
            `Post-audio quality warning only: ${verifiedQualityReport.overallScore} < ${verifiedQualityReport.threshold}. Manual approval allowed render to continue.`
          );
          return project;
        });
      }

      await this.repository.setStepStatus(projectId, "render", "running", "Rendering YouTube Short.");
      const shortRender = await this.renderService.render(
        projectDir,
        "short",
        shortScenes,
        assets,
        shortSound,
        shortNarration,
        generationControls
      );
      const validation = this.buildValidation({
        candidateId: request.candidateId,
        generationControls,
        storyTitle: storyPacket.title,
        script: shortScript,
        narration: shortNarration,
        assets,
        scenes: shortScenes,
        sound: shortSound,
        render: shortRender,
        runMode
      });
      await this.repository.updateProject(projectId, async (project) => {
        project.renders = { short: shortRender };
        project.validation = validation;
        return project;
      });
      if (shortRender.durationDiagnostics?.warning) {
        await this.repository.updateProject(projectId, async (project) => {
          project.logs.push(shortRender.durationDiagnostics?.warning ?? "Render duration warning.");
          return project;
        });
      }
      await this.repository.setStepStatus(
        projectId,
        "render",
        "completed",
        `Video renders finished at ${shortRender.durationSeconds.toFixed(2)}s (narration ${(
          shortRender.durationDiagnostics?.narrationDurationSeconds ?? shortNarration.durationSeconds
        ).toFixed(2)}s / visuals ${(shortRender.durationDiagnostics?.visualPlanDurationSeconds ?? shortRender.durationSeconds).toFixed(2)}s).`
      );
      await this.ensureProjectActive(projectId);

      await this.repository.setStepStatus(projectId, "metadata", "running", "Generating title and description options.");
      const metadata = await this.metadataGenerator.generate(projectDir, storyPacket, researchPack, shortScript);
      await this.repository.updateProject(projectId, async (project) => {
        project.metadata = metadata;
        return project;
      });
      await this.repository.setStepStatus(projectId, "metadata", "completed", `Metadata generated with hook "${metadata.introHookTitle ?? metadata.title}".`);
      await this.ensureProjectActive(projectId);

      await this.repository.setStepStatus(projectId, "package", "running", "Building download package.");
      const outputPackage = await this.packageService.build(projectDir, projectId, storyPacket.title);
      await this.repository.updateProject(projectId, async (project) => {
        project.outputPackage = outputPackage;
        project.status = "ready";
        return project;
      });
      await this.repository.setStepStatus(projectId, "package", "completed", "Package ready.");
    } catch (error) {
      if (error instanceof DeletedProjectError) {
        await this.repository.deleteProject(projectId).catch(() => undefined);
        return;
      }
      const message = error instanceof Error ? error.message : "Unknown generation error";
      await this.repository.updateProject(projectId, async (project) => {
        project.status = "failed";
        project.error = message;
        project.logs.push(message);
        return project;
      });
      throw error;
    }
  }
}
