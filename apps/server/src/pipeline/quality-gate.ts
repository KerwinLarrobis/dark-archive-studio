import path from "node:path";
import type { AssetRecord, QualityGateReport, ReferenceVideoManifest, RunMode, ScriptArtifact, SoundDesignArtifact, StoryPacket } from "@dark-archive/shared";
import { appConfig } from "../config.js";
import { writeJsonFile } from "../utils/fs-utils.js";

const unique = (values: string[]): string[] => Array.from(new Set(values.filter(Boolean)));

export class QualityGateService {
  private thresholdForMode(runMode: RunMode): number {
    return runMode === "production" ? appConfig.qualityGateThresholdProduction : appConfig.qualityGateThresholdCheap;
  }

  private introFitScore(script: ScriptArtifact, referenceManifest?: ReferenceVideoManifest): number {
    const title = (referenceManifest?.introHookTitle ?? script.introHookTitle ?? "").trim();
    const body = (referenceManifest?.introHookBody ?? script.introHookBody ?? "").trim();
    const titleScore =
      title.length <= appConfig.introMaxTitleChars && title.split(/\s+/).filter(Boolean).length <= 6 ? 96 : 62;
    const bodyScore =
      !body || (body.length <= appConfig.introMaxBodyChars && body.split(/\s+/).filter(Boolean).length <= 8) ? 96 : 64;
    return Math.round((titleScore + bodyScore) / 2);
  }

  private visualScores(referenceManifest: ReferenceVideoManifest | undefined, assets?: AssetRecord[]): Pick<QualityGateReport, "visualCoverageScore" | "literalVisualMatchScore" | "duplicateAssetRiskScore"> {
    if (!referenceManifest) {
      return {
        visualCoverageScore: 72,
        literalVisualMatchScore: 68,
        duplicateAssetRiskScore: 70
      };
    }

    const beats = referenceManifest.beats;
    const plannedVisualBeats = beats.filter((beat) => Boolean(beat.assetOverride || beat.aiImagePrompt || beat.visualQuery)).length;
    const visualCoverageScore = Math.round((plannedVisualBeats / Math.max(beats.length, 1)) * 100);
    const literalBeats = beats.filter((beat) => {
      const text = `${beat.narrationText} ${beat.visualQuery} ${(beat.subjectHints ?? []).join(" ")}`.toLowerCase();
      return /\b(doll|face|stare|glass|letters|museum|room|photo|listening)\b/.test(text);
    }).length;
    const literalVisualMatchScore = Math.min(100, 60 + literalBeats * 6);

    const duplicateValues = assets
      ? assets
          .map((asset) => asset.referenceLockedBeatId ? `${asset.referenceLockedBeatId}:${asset.localPath ?? asset.remoteUrl}` : asset.localPath ?? asset.remoteUrl)
          .filter(Boolean)
      : beats
          .map((beat) => beat.assetOverride?.localPath ?? beat.assetOverride?.remoteUrl ?? beat.visualQuery)
          .filter(Boolean) as string[];
    const duplicatePenalty = duplicateValues.length - new Set(duplicateValues).size;
    const duplicateAssetRiskScore = Math.max(35, 96 - duplicatePenalty * 18);

    return {
      visualCoverageScore,
      literalVisualMatchScore,
      duplicateAssetRiskScore
    };
  }

  private audioCoverageScore(referenceManifest?: ReferenceVideoManifest, sound?: SoundDesignArtifact): number {
    if (sound) {
      const cueCoverage = Math.min((sound.cues.length / 4) * 24, 24);
      const realCore =
        sound.musicSource !== "generated" ? 34 : 10;
      const ambienceScore = sound.ambienceSource !== "generated" ? 18 : 8;
      return Math.round(Math.min(100, 24 + realCore + ambienceScore + cueCoverage));
    }

    if (!referenceManifest) {
      return 72;
    }

    const cuePlanned = referenceManifest.beats.filter((beat) => beat.sfxCue).length;
    return Math.round(
      Math.min(
        100,
        34 +
          (referenceManifest.audio.musicTrack ? 26 : 0) +
          (referenceManifest.audio.ambienceTrack ? 12 : 0) +
          Math.min(cuePlanned * 5, 24)
      )
    );
  }

  evaluate(
    projectDir: string,
    runMode: RunMode,
    story: StoryPacket,
    script: ScriptArtifact,
    referenceManifest?: ReferenceVideoManifest,
    assets?: AssetRecord[],
    sound?: SoundDesignArtifact
  ): QualityGateReport {
    const threshold = this.thresholdForMode(runMode);
    const visualScores = this.visualScores(referenceManifest, assets);
    const audioCoverageScore = this.audioCoverageScore(referenceManifest, sound);
    const subtitleReadabilityScore = sound ? script.quality.subtitleReadability : Math.min(100, script.quality.subtitleReadability + 4);
    const introFitScore = this.introFitScore(script, referenceManifest);

    const weakPoints: string[] = [];
    if (script.quality.hookStrength < 78) {
      weakPoints.push("Opening hook is not strong enough yet.");
    }
    if (visualScores.literalVisualMatchScore < 80) {
      weakPoints.push("Key beats still need more literal visual matching.");
    }
    if (audioCoverageScore < 80) {
      weakPoints.push("Audio coverage is still too weak for a golden reference.");
    }
    if (visualScores.duplicateAssetRiskScore < 70) {
      weakPoints.push("Too many beats still lean on repeated visuals.");
    }
    if (introFitScore < 80) {
      weakPoints.push("Intro hook text may be too long for clean 9:16 fit.");
    }

    const notes = unique([
      `Story: ${story.title}`,
      `Reference manifest: ${referenceManifest?.id ?? "generated"}`,
      `Run mode: ${runMode}`,
      referenceManifest ? `Reference beats: ${referenceManifest.beats.length}` : "",
      assets ? `Assets fetched: ${assets.length}` : "Assets not fetched in this report",
      sound ? `Music: ${sound.musicTrackLabel}` : "Sound not built in this report"
    ]);

    const overallScore = Math.round(
      script.quality.hookStrength * 0.14 +
        script.quality.firstThreeSecondsScore * 0.14 +
        script.quality.pacingScore * 0.14 +
        script.quality.endingStrength * 0.12 +
        visualScores.visualCoverageScore * 0.12 +
        visualScores.literalVisualMatchScore * 0.12 +
        audioCoverageScore * 0.1 +
        subtitleReadabilityScore * 0.06 +
        introFitScore * 0.04 +
        visualScores.duplicateAssetRiskScore * 0.02
    );

    const report: QualityGateReport = {
      runMode,
      threshold,
      passed: overallScore >= threshold,
      overallScore,
      hookStrength: script.quality.hookStrength,
      firstThreeSecondsScore: script.quality.firstThreeSecondsScore,
      pacingTensionScore: script.quality.pacingScore,
      endingStrength: script.quality.endingStrength,
      visualCoverageScore: visualScores.visualCoverageScore,
      literalVisualMatchScore: visualScores.literalVisualMatchScore,
      audioCoverageScore,
      subtitleReadabilityScore,
      introFitScore,
      duplicateAssetRiskScore: visualScores.duplicateAssetRiskScore,
      weakPoints,
      notes
    };

    void writeJsonFile(path.join(projectDir, "metadata", "quality-report.json"), report);
    return report;
  }
}
