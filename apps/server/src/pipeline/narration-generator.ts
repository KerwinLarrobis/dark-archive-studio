import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile } from "node:fs/promises";
import path from "node:path";
import type { GenerationControls, NarrationArtifact, ReferenceVideoManifest, RunMode, ScriptArtifact, SubtitleCue, SubtitleCueGroup, VariantKind } from "@dark-archive/shared";
import { appConfig } from "../config.js";
import { EdgeTtsProvider, type EdgeNarrationResult } from "../providers/edge-tts-provider.js";
import { ElevenLabsTtsProvider, type ElevenLabsNarrationResult } from "../providers/elevenlabs-tts-provider.js";
import { MockTtsProvider } from "../providers/mock-tts-provider.js";
import { OpenAiTtsProvider } from "../providers/openai-tts-provider.js";
import { WindowsOneCoreTtsProvider } from "../providers/windows-onecore-tts-provider.js";
import { WindowsTtsProvider } from "../providers/windows-tts-provider.js";
import { getMediaDurationSeconds } from "../utils/ffmpeg.js";
import { ensureDir, toRepoRelative, writeTextFile } from "../utils/fs-utils.js";
import { buildSubtitleProfile, cuesToAss, cuesToSrt, cuesToVtt } from "../utils/subtitles.js";

type NarrationProviderKind = "elevenlabs" | "openai" | "edge" | "windows-onecore" | "windows-sapi" | "mock";

interface NarrationSynthesisResult {
  provider: NarrationProviderKind;
  voiceName?: string;
  voiceId?: string;
  model?: string;
  settings?: Record<string, string | number | boolean>;
}

interface NarrationCacheDescriptor {
  provider: NarrationProviderKind;
  voiceName?: string;
  voiceId?: string;
  model?: string;
  settings?: Record<string, string | number | boolean>;
}

const minimumCueDurationMs = 1300;
const minimumCueGroupDurationMs = 2200;
const subtitleSoftBreakPattern = /[,;:—-]$/;
const subtitleConnectorWords = new Set(["and", "but", "because", "after", "before", "when", "while", "where", "that", "which"]);
const subtitleAlignmentMode = "audio-duration-phrase-pause-heuristic-v2";

const chunkSubtitleLine = (value: string, maxWords = 10, maxChars = 54): string[] => {
  const words = value.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return [];
  }

  const chunks: string[] = [];
  let currentWords: string[] = [];

  const flush = (): void => {
    if (!currentWords.length) {
      return;
    }
    chunks.push(currentWords.join(" "));
    currentWords = [];
  };

  for (let index = 0; index < words.length; index += 1) {
    const word = words[index]!;
    const next = [...currentWords, word];
    const nextText = next.join(" ");
    const nextWord = words[index + 1]?.toLowerCase().replace(/[^a-z]/g, "");
    const shouldBreakSoon =
      (subtitleSoftBreakPattern.test(word) && next.length >= 5) ||
      (next.length >= Math.max(7, maxWords - 1) && nextWord !== undefined && subtitleConnectorWords.has(nextWord));

    if (nextText.length <= maxChars && next.length <= maxWords) {
      currentWords = next;
      if (shouldBreakSoon) {
        flush();
      }
      continue;
    }

    if (currentWords.length) {
      flush();
    }
    currentWords = [word];
  }

  flush();

  if (chunks.length >= 2) {
    const last = chunks[chunks.length - 1]!;
    const previous = chunks[chunks.length - 2]!;
    const merged = `${previous} ${last}`;
    if (last.split(/\s+/).length <= 2 && merged.length <= maxChars + 14) {
      chunks.splice(chunks.length - 2, 2, merged);
    }
  }

  return chunks;
};

const buildCueTimingsFromTotalMs = (lines: string[], totalDurationMs: number): SubtitleCue[] => {
  const totalMs = Math.max(Math.round(totalDurationMs), minimumCueDurationMs);
  const canEnforceMinimum = totalMs >= lines.length * minimumCueDurationMs;
  const weights = lines.map((line) => Math.max(line.split(/\s+/).length, 4));
  const totalWeight = weights.reduce((sum, value) => sum + value, 0);
  const cues: SubtitleCue[] = [];
  let cursor = 0;

  lines.forEach((line, index) => {
    const rawDuration = Math.round((weights[index] / totalWeight) * totalMs);
    const duration = canEnforceMinimum ? Math.max(rawDuration, minimumCueDurationMs) : rawDuration;
    const startMs = cursor;
    const endMs = index === lines.length - 1 ? totalMs : Math.min(totalMs, startMs + duration);
    cues.push({
      startMs,
      endMs,
      text: line
    });
    cursor = endMs;
  });

  if (cues.length > 0) {
    cues[cues.length - 1] = { ...cues[cues.length - 1]!, endMs: totalMs };
  }

  return cues;
};

const buildCueTimings = (lines: string[], durationSeconds: number): SubtitleCue[] =>
  buildCueTimingsFromTotalMs(lines, durationSeconds * 1000);

const blockSpeechWeight = (block: string): number => {
  const trimmed = block.trim();
  const wordCount = trimmed.split(/\s+/).filter(Boolean).length;
  const punctuationBonus =
    /[?!]["']?$/.test(trimmed) ? 2.2 : /\.[\"']?$/.test(trimmed) ? 1.6 : /[;:]["']?$/.test(trimmed) ? 1.1 : /,[\"']?$/.test(trimmed) ? 0.8 : 0.35;
  return Math.max(wordCount + punctuationBonus + trimmed.length / 38, 4);
};

const trailingPauseWeight = (block: string): number => {
  const trimmed = block.trim();
  if (/[?!]["']?$/.test(trimmed)) {
    return 1.4;
  }
  if (/\.[\"']?$/.test(trimmed)) {
    return 1.1;
  }
  if (/[;:]["']?$/.test(trimmed)) {
    return 0.85;
  }
  if (/[,]["']?$/.test(trimmed)) {
    return 0.65;
  }
  return 0.35;
};

const buildGroupedCueTimings = (blocks: string[], durationSeconds: number): { cues: SubtitleCue[]; cueGroups: SubtitleCueGroup[] } => {
  const totalMs = Math.max(Math.round(durationSeconds * 1000), minimumCueDurationMs);
  const normalizedBlocks = blocks.map((block) => block.trim()).filter(Boolean);
  if (normalizedBlocks.length === 0) {
    return { cues: [], cueGroups: [] };
  }

  const groupWeights = normalizedBlocks.map((block) => blockSpeechWeight(block));
  const totalWeight = groupWeights.reduce((sum, value) => sum + value, 0);
  const pauseWeights = normalizedBlocks.slice(0, -1).map((block) => trailingPauseWeight(block));
  const requestedPauseBudget =
    normalizedBlocks.length > 1 ? Math.min(Math.round(totalMs * 0.1), (normalizedBlocks.length - 1) * 520) : 0;
  const speechBudget = Math.max(totalMs - requestedPauseBudget, minimumCueGroupDurationMs);
  const canEnforceMinimum = speechBudget >= normalizedBlocks.length * minimumCueGroupDurationMs;
  const durations = groupWeights.map((weight) => Math.round((weight / totalWeight) * speechBudget));
  if (canEnforceMinimum) {
    for (let index = 0; index < durations.length; index += 1) {
      durations[index] = Math.max(durations[index] ?? 0, minimumCueGroupDurationMs);
    }
  }

  const adjustedSpeechTotal = durations.reduce((sum, value) => sum + value, 0);
  if (adjustedSpeechTotal !== speechBudget) {
    durations[durations.length - 1] = Math.max((durations.at(-1) ?? 0) + (speechBudget - adjustedSpeechTotal), minimumCueDurationMs);
  }
  const actualSpeechTotal = durations.reduce((sum, value) => sum + value, 0);
  const actualPauseBudget = Math.max(0, totalMs - actualSpeechTotal);
  const totalPauseWeight = pauseWeights.reduce((sum, value) => sum + value, 0);
  const pauseDurations = pauseWeights.map((weight) =>
    totalPauseWeight > 0 ? Math.round((weight / totalPauseWeight) * actualPauseBudget) : 0
  );
  const adjustedPauseTotal = pauseDurations.reduce((sum, value) => sum + value, 0);
  if (pauseDurations.length > 0 && adjustedPauseTotal !== actualPauseBudget) {
    pauseDurations[pauseDurations.length - 1] = Math.max(0, (pauseDurations.at(-1) ?? 0) + (actualPauseBudget - adjustedPauseTotal));
  }

  const cueGroups: SubtitleCueGroup[] = [];
  const cues: SubtitleCue[] = [];
  let groupCursor = 0;

  normalizedBlocks.forEach((block, index) => {
    const lines = chunkSubtitleLine(block);
    const groupDurationMs = index === normalizedBlocks.length - 1 ? totalMs - groupCursor : Math.max(durations[index] ?? minimumCueGroupDurationMs, minimumCueGroupDurationMs);
    const localCues = buildCueTimingsFromTotalMs(lines.length > 0 ? lines : [block], groupDurationMs).map((cue) => ({
      startMs: cue.startMs + groupCursor,
      endMs: cue.endMs + groupCursor,
      text: cue.text
    }));

    cueGroups.push({
      sourceText: block,
      startMs: groupCursor,
      endMs: groupCursor + groupDurationMs,
      cues: localCues
    });
    cues.push(...localCues);
    groupCursor += groupDurationMs + (pauseDurations[index] ?? 0);
  });

  if (cueGroups.length > 0) {
    cueGroups[cueGroups.length - 1] = {
      ...cueGroups[cueGroups.length - 1]!,
      endMs: totalMs,
      cues: cueGroups[cueGroups.length - 1]!.cues.map((cue, index, list) =>
        index === list.length - 1
          ? {
              ...cue,
              endMs: totalMs
            }
          : cue
      )
    };
  }

  if (cues.length > 0) {
    cues[cues.length - 1] = {
      ...cues[cues.length - 1]!,
      endMs: totalMs
    };
  }

  return { cues, cueGroups };
};

export class NarrationGenerator {
  private readonly elevenLabsTts = new ElevenLabsTtsProvider();
  private readonly openAiTts = new OpenAiTtsProvider();
  private readonly edgeTts = new EdgeTtsProvider();
  private readonly oneCoreTts = new WindowsOneCoreTtsProvider();
  private readonly windowsTts = new WindowsTtsProvider();
  private readonly mockTts = new MockTtsProvider();

  private providerChain(runMode: RunMode = "cheap", generationControls?: GenerationControls): NarrationProviderKind[] {
    if (appConfig.mode === "mock") {
      return ["mock"];
    }

    if (generationControls?.useConfiguredAiNarration) {
      switch (appConfig.configuredNarrationProvider) {
        case "elevenlabs":
        case "openai":
        case "edge":
        case "windows-onecore":
        case "windows-sapi":
        case "mock":
          return [appConfig.configuredNarrationProvider];
        default:
          return [appConfig.narrationProvider as NarrationProviderKind];
      }
    }

    if (appConfig.narrationProvider === "elevenlabs") {
      if (runMode === "production") {
        return ["elevenlabs"];
      }
      return ["elevenlabs", "openai", "edge", "windows-onecore", "windows-sapi", "mock"];
    }

    if (appConfig.narrationProvider === "openai") {
      if (runMode === "production") {
        return ["openai"];
      }
      return ["openai", "edge", "windows-onecore", "windows-sapi", "mock"];
    }

    if (appConfig.narrationProvider === "edge") {
      if (runMode === "production") {
        return ["edge"];
      }
      return ["edge", "windows-onecore", "windows-sapi", "mock"];
    }

    if (appConfig.narrationProvider === "windows-onecore") {
      if (runMode === "production") {
        return ["windows-onecore"];
      }
      return ["windows-onecore", "windows-sapi", "mock"];
    }

    if (appConfig.narrationProvider === "windows-sapi") {
      if (runMode === "production") {
        return ["windows-sapi"];
      }
      return ["windows-sapi", "mock"];
    }

    if (appConfig.narrationProvider === "mock") {
      return ["mock"];
    }

    const providers: NarrationProviderKind[] = [];
    if (this.elevenLabsTts.isAvailable()) {
      providers.push("elevenlabs");
    }
    if (this.openAiTts.isAvailable()) {
      providers.push("openai");
    }
    if (this.edgeTts.isAvailable()) {
      providers.push("edge");
    }
    if (this.oneCoreTts.isAvailable()) {
      providers.push("windows-onecore");
    }
    if (this.windowsTts.isAvailable()) {
      providers.push("windows-sapi");
    }
    providers.push("mock");
    return providers;
  }

  private referenceProviderChain(referenceManifest: ReferenceVideoManifest, runMode: RunMode): NarrationProviderKind[] {
    const normalize = (value: string): NarrationProviderKind => {
      const lowered = value.trim().toLowerCase();
      switch (lowered) {
        case "elevenlabs":
        case "openai":
        case "edge":
        case "windows-onecore":
        case "windows-sapi":
        case "mock":
          return lowered;
        default:
          throw new Error(`Unsupported narration provider '${value}' in reference manifest '${referenceManifest.id}'.`);
      }
    };

    const requested = normalize(referenceManifest.narration.provider);
    if (runMode === "production") {
      return [requested];
    }
    const fallbacks = referenceManifest.narration.strict
      ? []
      : (referenceManifest.narration.fallbackProviders ?? []).map(normalize).filter((provider) => provider !== requested);

    return [requested, ...fallbacks];
  }

  private cacheTargetFor(text: string, descriptor: NarrationCacheDescriptor): { key: string; path: string } {
    const key = createHash("sha1")
      .update(
        JSON.stringify({
          text,
          descriptor
        })
      )
      .digest("hex");
    return {
      key,
      path: path.join(appConfig.narrationCacheDir, `${key}.wav`)
    };
  }

  private async descriptorForProvider(
    provider: NarrationProviderKind,
    referenceManifest?: ReferenceVideoManifest
  ): Promise<NarrationCacheDescriptor> {
    if (provider === "elevenlabs") {
      return await this.elevenLabsTts.preflight({
        voiceName: referenceManifest?.narration.voiceName,
        voiceId: referenceManifest?.narration.voiceId,
        model: referenceManifest?.narration.model,
        settings: referenceManifest?.narration.settings
      });
    }

    if (provider === "openai") {
      return {
        provider,
        voiceName: appConfig.openAiTtsVoice,
        model: appConfig.openAiTtsModel,
        settings: {
          instructions: appConfig.openAiTtsInstructions
        }
      };
    }

    if (provider === "edge") {
      return {
        provider,
        voiceName: appConfig.edgeTtsVoice,
        model: appConfig.edgeTtsOutputFormat,
        settings: {
          rate: appConfig.edgeTtsRate,
          pitch: appConfig.edgeTtsPitch,
          volume: appConfig.edgeTtsVolume
        }
      };
    }

    if (provider === "windows-onecore") {
      return {
        provider,
        voiceName: appConfig.oneCoreVoice,
        model: "windows-onecore",
        settings: {
          rate: appConfig.oneCoreRate,
          pitch: appConfig.oneCorePitch,
          volume: appConfig.oneCoreVolume
        }
      };
    }

    if (provider === "windows-sapi") {
      return {
        provider,
        voiceName: "Windows SAPI",
        model: "windows-sapi"
      };
    }

    return {
      provider,
      voiceName: "Mock voice",
      model: "mock"
    };
  }

  private async synthesizeWithProvider(
    provider: NarrationProviderKind,
    text: string,
    outputPath: string,
    referenceManifest?: ReferenceVideoManifest
  ): Promise<NarrationSynthesisResult> {
    if (provider === "elevenlabs") {
      const result = await this.elevenLabsTts.synthesize(text, outputPath, {
        voiceName: referenceManifest?.narration.voiceName,
        voiceId: referenceManifest?.narration.voiceId,
        model: referenceManifest?.narration.model,
        settings: referenceManifest?.narration.settings
      });
      return result;
    }

    if (provider === "openai") {
      await this.openAiTts.synthesize(text, outputPath);
      return {
        provider,
        voiceName: appConfig.openAiTtsVoice,
        model: appConfig.openAiTtsModel,
        settings: {
          instructions: appConfig.openAiTtsInstructions
        }
      };
    }

    if (provider === "edge") {
      const result = await this.edgeTts.synthesize(text, outputPath);
      return result;
    }

    if (provider === "windows-onecore") {
      await this.oneCoreTts.synthesize(text, outputPath);
      return {
        provider,
        voiceName: appConfig.oneCoreVoice,
        model: "windows-onecore",
        settings: {
          rate: appConfig.oneCoreRate,
          pitch: appConfig.oneCorePitch,
          volume: appConfig.oneCoreVolume
        }
      };
    }

    if (provider === "windows-sapi") {
      await this.windowsTts.synthesize(text, outputPath);
      return {
        provider,
        voiceName: "Windows SAPI",
        model: "windows-sapi"
      };
    }

    await this.mockTts.synthesize(text, outputPath);
    return {
      provider,
      voiceName: "Mock voice",
      model: "mock"
    };
  }

  private resultFromElevenLabs(result: ElevenLabsNarrationResult): NarrationSynthesisResult {
    return result;
  }

  private resultFromEdge(result: EdgeNarrationResult): NarrationSynthesisResult {
    return result;
  }

  async generate(
    projectDir: string,
    variant: VariantKind,
    script: ScriptArtifact,
    referenceManifest?: ReferenceVideoManifest,
    runMode: RunMode = "cheap",
    generationControls?: GenerationControls
  ): Promise<NarrationArtifact> {
    const narrationDir = path.join(projectDir, "audio");
    await ensureDir(narrationDir);
    const audioPath = path.join(narrationDir, `narration-${variant}.wav`);

    const chain = referenceManifest
      ? this.referenceProviderChain(referenceManifest, runMode)
      : this.providerChain(runMode, generationControls);
    const requestedProvider = chain[0] ?? "mock";
    let intendedDescriptor: NarrationCacheDescriptor | undefined;
    try {
      intendedDescriptor = await this.descriptorForProvider(requestedProvider, referenceManifest);
    } catch {
      intendedDescriptor = undefined;
    }
    const intendedProvider = intendedDescriptor?.provider ?? referenceManifest?.narration.provider ?? requestedProvider;
    const intendedVoiceName =
      intendedDescriptor?.voiceName ??
      (requestedProvider === "elevenlabs"
        ? appConfig.elevenLabsVoiceName || referenceManifest?.narration.voiceName
        : referenceManifest?.narration.voiceName);
    const intendedVoiceId =
      intendedDescriptor?.voiceId ??
      (requestedProvider === "elevenlabs"
        ? appConfig.elevenLabsVoiceId || referenceManifest?.narration.voiceId
        : referenceManifest?.narration.voiceId);
    const intendedModel =
      intendedDescriptor?.model ??
      (requestedProvider === "elevenlabs" ? appConfig.elevenLabsModel : referenceManifest?.narration.model);
    const intendedSettings =
      intendedDescriptor?.settings ??
      (requestedProvider === "elevenlabs"
        ? {
            outputFormat: appConfig.elevenLabsOutputFormat,
            stability: appConfig.elevenLabsStability,
            similarity_boost: appConfig.elevenLabsSimilarityBoost,
            style: appConfig.elevenLabsStyle,
            use_speaker_boost: appConfig.elevenLabsSpeakerBoost,
            speed: appConfig.elevenLabsSpeed
          }
        : referenceManifest?.narration.settings);
    let selected: NarrationSynthesisResult | undefined;
    let lastError: Error | undefined;
    let cacheHit = false;
    let generationCount = 1;
    let cacheKey: string | undefined;
    let narrationSource: "reused" | "generated" = "generated";
    let generationReason = "No matching narration cache entry exists for the final script and selected voice settings.";
    const attempts: NarrationArtifact["attempts"] = [];

    for (const candidate of chain) {
      try {
        const descriptor = await this.descriptorForProvider(candidate, referenceManifest);
        const cacheTarget = this.cacheTargetFor(script.text, descriptor);
        cacheKey = cacheTarget.key;
        if (existsSync(cacheTarget.path)) {
          await copyFile(cacheTarget.path, audioPath);
          selected = descriptor;
          cacheHit = true;
          generationCount = 0;
          narrationSource = "reused";
          generationReason = "Reused a narration cache hit for the exact final script and selected voice settings.";
          attempts.push({
            provider: candidate,
            voiceName: descriptor.voiceName,
            model: descriptor.model,
            succeeded: true,
            reason: "cache-hit"
          });
          lastError = undefined;
          break;
        }

        const result = await this.synthesizeWithProvider(candidate, script.text, audioPath, referenceManifest);
        selected =
          result.provider === "elevenlabs"
            ? this.resultFromElevenLabs(result as ElevenLabsNarrationResult)
            : result.provider === "edge"
              ? this.resultFromEdge(result as EdgeNarrationResult)
              : result;
        await copyFile(audioPath, cacheTarget.path);
        cacheHit = false;
        generationCount = 1;
        narrationSource = "generated";
        generationReason = "Generated a new narration because no exact cache hit existed for the final script and selected voice settings.";
        attempts.push({
          provider: candidate,
          voiceName: selected.voiceName,
          model: selected.model,
          succeeded: true
        });
        lastError = undefined;
        break;
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
        attempts.push({
          provider: candidate,
          succeeded: false,
          reason: lastError.message
        });
      }
    }

    if (!selected) {
      throw lastError ?? new Error("Narration generation failed.");
    }

    const durationSeconds = await getMediaDurationSeconds(audioPath);
    const subtitleBlocks = script.subtitleBlocks ?? script.sentenceBlocks;
    const groupedCues = buildGroupedCueTimings(subtitleBlocks.length > 0 ? subtitleBlocks : script.sentenceBlocks, durationSeconds);
    const cues = groupedCues.cues;
    const subtitlesSrtPath = path.join(narrationDir, `narration-${variant}.srt`);
    const subtitlesVttPath = path.join(narrationDir, `narration-${variant}.vtt`);
    const subtitlesAssPath = path.join(narrationDir, `narration-${variant}.ass`);
    const subtitleProfile = buildSubtitleProfile(cues);

    await writeTextFile(subtitlesSrtPath, cuesToSrt(cues));
    await writeTextFile(subtitlesVttPath, cuesToVtt(cues));
    await writeTextFile(subtitlesAssPath, cuesToAss(cues, subtitleProfile));

    return {
      intendedProvider,
      intendedVoiceName,
      intendedVoiceId,
      intendedModel,
      intendedSettings,
      source: narrationSource,
      cacheKey,
      generationReason,
      characterCount: script.text.length,
      provider: selected.provider,
      voiceName: selected.voiceName,
      voiceId: selected.voiceId,
      model: selected.model,
      fallbackUsed: selected.provider !== requestedProvider,
      fallbackFrom: selected.provider !== requestedProvider ? requestedProvider : undefined,
      fallbackReason:
        selected.provider !== requestedProvider
          ? attempts.find((attempt) => attempt.provider === requestedProvider && !attempt.succeeded)?.reason
          : undefined,
      requestedVoiceHonored:
        selected.provider === requestedProvider &&
        (!intendedVoiceId || !selected.voiceId || intendedVoiceId === selected.voiceId),
      attempts,
      settings: selected.settings,
      cacheHit,
      generationCount,
      audioPath: toRepoRelative(audioPath),
      durationSeconds,
      subtitlesSrtPath: toRepoRelative(subtitlesSrtPath),
      subtitlesVttPath: toRepoRelative(subtitlesVttPath),
      subtitlesAssPath: toRepoRelative(subtitlesAssPath),
      subtitleProfile,
      subtitleAlignmentMode,
      cues,
      cueGroups: groupedCues.cueGroups
    };
  }

  async estimate(
    script: ScriptArtifact,
    referenceManifest?: ReferenceVideoManifest,
    runMode: RunMode = "cheap",
    generationControls?: GenerationControls
  ): Promise<{ narrationGenerationNeeded: boolean; cacheHit: boolean; providerChain: string[]; reason?: string; cacheKey?: string }> {
    const chain = referenceManifest
      ? this.referenceProviderChain(referenceManifest, runMode)
      : this.providerChain(runMode, generationControls);
    const requestedProvider = chain[0] ?? "mock";

    try {
      const descriptor = await this.descriptorForProvider(requestedProvider, referenceManifest);
      const cacheTarget = this.cacheTargetFor(script.text, descriptor);
      const cacheHit = existsSync(cacheTarget.path);
      return {
        narrationGenerationNeeded: !cacheHit,
        cacheHit,
        providerChain: chain,
        cacheKey: cacheTarget.key,
        reason: cacheHit
          ? "A narration cache hit already exists for the final script and selected voice settings."
          : "No narration cache hit exists yet for the final script and selected voice settings."
      };
    } catch (error) {
      return {
        narrationGenerationNeeded: true,
        cacheHit: false,
        providerChain: chain,
        cacheKey: undefined,
        reason: error instanceof Error ? error.message : String(error)
      };
    }
  }
}
