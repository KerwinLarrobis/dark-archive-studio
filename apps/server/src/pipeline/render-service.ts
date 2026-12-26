import { constants as fsConstants } from "node:fs";
import { access, copyFile } from "node:fs/promises";
import path from "node:path";
import { VARIANT_PRESETS, type AssetRecord, type NarrationArtifact, type RenderArtifact, type Scene, type SoundDesignArtifact, type VariantKind } from "@dark-archive/shared";
import { appConfig } from "../config.js";
import { ensureDir, fromRepoRelative, toRepoRelative } from "../utils/fs-utils.js";
import { analyzeAudioVolume, getMediaDurationSeconds, runFfmpeg } from "../utils/ffmpeg.js";
import { drawtextFontPath, escapeDrawtext, escapeFfmpegFilterPath } from "../utils/text-utils.js";
import { renderStudioTimeline } from "../studio/render.js";

const safeOverlayText = (value: string): string =>
  value
    .replace(/['"â€™â€˜]/g, "")
    .replace(/\s+/g, " ")
    .trim();

const rebalanceWrappedLines = (lines: string[], maxCharsPerLine: number): string[] => {
  const buckets = lines.map((line) => line.split(/\s+/).filter(Boolean));
  let changed = true;

  while (changed) {
    changed = false;
    for (let index = buckets.length - 1; index > 0; index -= 1) {
      const previous = buckets[index - 1]!;
      const current = buckets[index]!;
      if (previous.length <= 1) {
        continue;
      }

      const previousText = previous.join(" ");
      const currentText = current.join(" ");
      const movedWord = previous[previous.length - 1]!;
      const nextPrevious = previous.slice(0, -1);
      const nextCurrent = [movedWord, ...current];
      const nextPreviousText = nextPrevious.join(" ");
      const nextCurrentText = nextCurrent.join(" ");
      const currentTooShort = current.length === 1 || currentText.length < Math.max(10, Math.floor(maxCharsPerLine * 0.46));
      const badlyImbalanced = previousText.length - currentText.length > 9;

      if ((currentTooShort || badlyImbalanced) && nextCurrentText.length <= maxCharsPerLine && nextPreviousText.length >= 8) {
        buckets[index - 1] = nextPrevious;
        buckets[index] = nextCurrent;
        changed = true;
      }
    }
  }

  return buckets.map((bucket) => bucket.join(" "));
};

const wrapTextLines = (value: string, maxCharsPerLine: number, maxLines: number): { lines: string[]; truncated: boolean } => {
  const words = safeOverlayText(value).split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return {
      lines: [],
      truncated: false
    };
  }

  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (!current || next.length <= maxCharsPerLine) {
      current = next;
      continue;
    }

    lines.push(current);
    current = word;
    if (lines.length >= maxLines) {
      return {
        lines: [],
        truncated: true
      };
    }
  }

  if (current) {
    lines.push(current);
  }

  if (lines.length > maxLines) {
    return {
      lines: [],
      truncated: true
    };
  }

  return {
    lines: rebalanceWrappedLines(lines, maxCharsPerLine),
    truncated: false
  };
};

interface IntroOverlayLayout {
  titleLines: string[];
  bodyLines: string[];
  titleFontSize: number;
  bodyFontSize: number;
  titleLineHeight: number;
  bodyLineHeight: number;
  boxX: number;
  boxY: number;
  boxWidth: number;
  boxHeight: number;
  titleY: number;
  bodyY?: number;
  titleTruncated: boolean;
  fullTitleRendered: boolean;
}

const fitIntroOverlay = (scene: Scene, width: number, height: number): IntroOverlayLayout | undefined => {
  const rawTitle = safeOverlayText(scene.overlayTitle ?? "");
  if (!rawTitle) {
    return undefined;
  }

  const rawBody = safeOverlayText(scene.overlayBody ?? "");
  const boxX = 70;
  const boxWidth = width - boxX * 2;

  for (let titleFontSize = 96; titleFontSize >= 42; titleFontSize -= 4) {
    const titleChars = Math.max(
      8,
      Math.min(appConfig.introMaxTitleChars + 10, Math.floor((boxWidth - 108) / (titleFontSize * 0.52)))
    );

    for (const titleMaxLines of [2, 3, 4]) {
      const titleWrap = wrapTextLines(rawTitle, titleChars, titleMaxLines);
      if (titleWrap.truncated) {
        continue;
      }

      const bodyFontSize = Math.max(30, Math.min(46, titleFontSize - 26));
      const bodyChars = Math.max(
        12,
        Math.min(appConfig.introMaxBodyChars + 8, Math.floor((boxWidth - 132) / (bodyFontSize * 0.5)))
      );
      const bodyWrap = rawBody ? wrapTextLines(rawBody, bodyChars, 3) : { lines: [], truncated: false };
      if (bodyWrap.truncated) {
        continue;
      }

      const titleLines = titleWrap.lines;
      const bodyLines = bodyWrap.lines;
      const titleLineHeight = Math.round(titleFontSize * 1.05);
      const bodyLineHeight = Math.round(bodyFontSize * 1.1);
      const titleHeight = titleLines.length * titleLineHeight;
      const bodyHeight = bodyLines.length > 0 ? bodyLines.length * bodyLineHeight : 0;
      const boxHeight = 186 + titleHeight + (bodyHeight > 0 ? bodyHeight + 46 : 0);
      const boxY = Math.max(132, Math.round(height * 0.09));

      if (boxHeight <= height - boxY - 170) {
        return {
          titleLines,
          bodyLines,
          titleFontSize,
          bodyFontSize,
          titleLineHeight,
          bodyLineHeight,
          boxX,
          boxY,
          boxWidth,
          boxHeight,
          titleY: boxY + 100,
          bodyY: bodyLines.length > 0 ? boxY + 112 + titleHeight + 22 : undefined,
          titleTruncated: false,
          fullTitleRendered: titleLines.join(" ") === rawTitle
        };
      }
    }
  }

  return undefined;
};

const introOverlayFilter = (scene: Scene, width: number, height: number): string => {
  const layout = fitIntroOverlay(scene, width, height);
  if (!layout) {
    throw new Error(`Unable to fit full intro title card for "${scene.overlayTitle ?? "Untitled"}".`);
  }

  const font = drawtextFontPath(appConfig.fontFile);
  const enable = `enable='lt(t,${appConfig.introDisplaySeconds.toFixed(2)})'`;
  const fadeInSeconds = 0.28;
  const fadeOutSeconds = 0.34;
  const alphaExpr = `if(lt(t,${fadeInSeconds.toFixed(2)}),t/${fadeInSeconds.toFixed(2)},if(lt(t,${Math.max(
    appConfig.introDisplaySeconds - fadeOutSeconds,
    fadeInSeconds
  ).toFixed(2)}),1,max(0,(${appConfig.introDisplaySeconds.toFixed(2)}-t)/${fadeOutSeconds.toFixed(2)})))`;
  const tagY = layout.boxY + 34;
  const accentY = layout.boxY + 82;
  const filters = [
    `drawbox=x=0:y=0:w=${width}:h=${height}:color=black@0.30:t=fill:${enable}`,
    `drawbox=x=${layout.boxX}:y=${layout.boxY}:w=${layout.boxWidth}:h=${layout.boxHeight}:color=0x090806@0.74:t=fill:${enable}`,
    `drawbox=x=${layout.boxX + 22}:y=${layout.boxY + 22}:w=${layout.boxWidth - 44}:h=${layout.boxHeight - 44}:color=0x160f0d@0.54:t=fill:${enable}`,
    `drawbox=x=${layout.boxX}:y=${layout.boxY}:w=${layout.boxWidth}:h=${layout.boxHeight}:color=0xE9D1AF@0.22:t=3:${enable}`,
    `drawbox=x=${layout.boxX + 30}:y=${accentY}:w=${layout.boxWidth - 60}:h=5:color=0x9C2E25@0.72:t=fill:${enable}`,
    `drawtext=fontfile='${font}':text='CASE FILE':fontcolor=0xD8B78C:alpha='${alphaExpr}':fontsize=28:x=${layout.boxX + 32}:y=${tagY}:${enable}`
  ];

  for (const [index, line] of layout.titleLines.entries()) {
    filters.push(
      `drawtext=fontfile='${font}':text='${escapeDrawtext(line)}':fontcolor=0xFFF5E8:alpha='${alphaExpr}':borderw=5:bordercolor=0x050404@1.0:fontsize=${layout.titleFontSize}:x=(w-text_w)/2:y=${layout.titleY + index * layout.titleLineHeight}:shadowx=0:shadowy=0:${enable}`
    );
  }

  if (layout.bodyY !== undefined) {
    for (const [index, line] of layout.bodyLines.entries()) {
      filters.push(
        `drawtext=fontfile='${font}':text='${escapeDrawtext(line)}':fontcolor=0xE9D5B5:alpha='${alphaExpr}':borderw=3:bordercolor=0x090807@1.0:fontsize=${layout.bodyFontSize}:x=(w-text_w)/2:y=${layout.bodyY + index * layout.bodyLineHeight}:${enable}`
      );
    }
  }

  return `,${filters.join(",")}`;
};

const colorSceneFilter = (inputIndex: number, scene: Scene, width: number, height: number, fps: number): string => {
  const title = scene.overlayTitle ? escapeDrawtext(safeOverlayText(scene.overlayTitle)) : "";
  const body = scene.overlayBody ? escapeDrawtext(safeOverlayText(scene.overlayBody)) : "";
  const font = drawtextFontPath(appConfig.fontFile);
  const base = `[${inputIndex}:v]fps=${fps},format=yuv420p,setsar=1`;
  if (scene.overlayStyle === "intro" && title) {
    return `${base}${introOverlayFilter(scene, width, height)}[v${inputIndex}]`;
  }

  const withTitle = title
    ? `${base},drawbox=x=80:y=84:w=${width - 160}:h=146:color=black@0.34:t=fill,drawtext=fontfile='${font}':text='${title}':fontcolor=white:fontsize=50:x=110:y=112`
    : base;

  const withBody = body
    ? `${withTitle},drawtext=fontfile='${font}':text='${body}':fontcolor=white@0.9:fontsize=34:x=110:y=170`
    : withTitle;

  return `${withBody}[v${inputIndex}]`;
};

const imageSceneFilter = (inputIndex: number, scene: Scene, width: number, height: number, fps: number): string => {
  const frames = Math.max(1, Math.round(scene.durationSeconds * fps));
  const motionEnabled = scene.durationSeconds >= 2.8;
  const zoomMax = scene.durationSeconds >= 4 ? 1.03 : 1.018;
  const zoomStep = motionEnabled ? Number(((zoomMax - 1) / Math.max(frames - 1, 1)).toFixed(6)) : 0;
  const startZoom = inputIndex % 2 === 0 ? 1.0 : zoomMax;
  const zoomExpression = motionEnabled
    ? inputIndex % 2 === 0
      ? `if(lte(on,1),${startZoom.toFixed(3)},min(zoom+${zoomStep},${zoomMax.toFixed(3)}))`
      : `if(lte(on,1),${startZoom.toFixed(3)},max(zoom-${zoomStep},1.000))`
    : "1.0";

  const sceneOverlayFilters = (scene: Scene, width: number, height: number): string => {
    const font = drawtextFontPath(appConfig.fontFile);
    const introGrade = scene.overlayStyle === "intro" ? ",eq=contrast=1.10:saturation=0.52:brightness=-0.08,vignette=PI/6" : "";
    const labelFilter =
      scene.overlayStyle === "intro" && scene.overlayTitle
        ? introOverlayFilter(scene, width, height)
        : scene.overlayTitle
          ? `,drawbox=x=86:y=92:w=${width - 172}:h=138:color=black@0.24:t=fill,drawtext=fontfile='${font}':text='${escapeDrawtext(
              safeOverlayText(scene.overlayTitle)
            )}':fontcolor=white:fontsize=48:x=118:y=118`
          : "";
    const bodyFilter =
      scene.overlayStyle === "intro"
        ? ""
        : scene.overlayBody
          ? `,drawtext=fontfile='${font}':text='${escapeDrawtext(safeOverlayText(scene.overlayBody))}':fontcolor=white@0.9:fontsize=32:x=118:y=172`
          : "";

    return `${introGrade}${labelFilter}${bodyFilter}`;
  };

  const font = drawtextFontPath(appConfig.fontFile);
  return `[${inputIndex}:v]fps=${fps},format=yuv420p,setsar=1,zoompan=z='${zoomExpression}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${width}x${height}:fps=${fps}${sceneOverlayFilters(scene, width, height)}[v${inputIndex}]`;
};

const videoSceneFilter = (inputIndex: number, scene: Scene, width: number, height: number, fps: number, loopVideo = false): string => {
  const duration = Math.max(scene.durationSeconds, 0.8).toFixed(3);
  const overlayFilters = (() => {
    const font = drawtextFontPath(appConfig.fontFile);
    const introGrade = scene.overlayStyle === "intro" ? ",eq=contrast=1.10:saturation=0.52:brightness=-0.08,vignette=PI/6" : "";
    const labelFilter =
      scene.overlayStyle === "intro" && scene.overlayTitle
        ? introOverlayFilter(scene, width, height)
        : scene.overlayTitle
          ? `,drawbox=x=86:y=92:w=${width - 172}:h=138:color=black@0.24:t=fill,drawtext=fontfile='${font}':text='${escapeDrawtext(
              safeOverlayText(scene.overlayTitle)
            )}':fontcolor=white:fontsize=48:x=118:y=118`
          : "";
    const bodyFilter =
      scene.overlayStyle === "intro"
        ? ""
        : scene.overlayBody
          ? `,drawtext=fontfile='${font}':text='${escapeDrawtext(safeOverlayText(scene.overlayBody))}':fontcolor=white@0.9:fontsize=32:x=118:y=172`
          : "";

    return `${introGrade}${labelFilter}${bodyFilter}`;
  })();

  return (
    `[${inputIndex}:v]fps=${fps},format=yuv420p,setsar=1,split=2[bgsrc${inputIndex}][fgsrc${inputIndex}];` +
    `[bgsrc${inputIndex}]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},boxblur=24:1,eq=contrast=1.02:saturation=0.78:brightness=-0.05[bg${inputIndex}];` +
    `[fgsrc${inputIndex}]scale=${width - 48}:${height - 80}:force_original_aspect_ratio=decrease,setsar=1,eq=contrast=1.02:saturation=0.88[fg${inputIndex}];` +
    `[bg${inputIndex}][fg${inputIndex}]overlay=(W-w)/2:(H-h)/2,drawbox=x=28:y=44:w=${width - 56}:h=${height - 88}:color=0x111111@0.20:t=4${loopVideo ? "" : `,tpad=stop_mode=clone:stop_duration=${duration}`},trim=duration=${duration},setpts=PTS-STARTPTS${overlayFilters}[v${inputIndex}]`
  );
};

type SubscribeOverlayMetadata = NonNullable<RenderArtifact["subscribeOverlay"]>;

interface PreparedSubscribeOverlay extends SubscribeOverlayMetadata {
  inputPath?: string;
}

const climaxBeatPattern = /\b(final|last|reveal|body|corpse|dead|death|dying|killer|murder|blood|vanished|screamed|scream|apparition|shadow|figure|found|opened|looked back)\b/i;

const clampNumber = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));

const finiteOrFallback = (value: number, fallback: number): number => (Number.isFinite(value) ? value : fallback);

const getFinitePositiveDuration = (value: number): number | undefined =>
  Number.isFinite(value) && value > 0 ? value : undefined;

const safeChromaColor = (value: string): string => (/^0x[0-9a-f]{6}$/i.test(value.trim()) ? value.trim() : "0x00ff00");

const sceneWindows = (scenes: Scene[]): Array<{ scene: Scene; index: number; startSeconds: number; endSeconds: number }> => {
  let cursorSeconds = 0;
  return scenes.map((scene, index) => {
    const startSeconds = typeof scene.startMs === "number" ? scene.startMs / 1000 : cursorSeconds;
    const endSeconds =
      typeof scene.endMs === "number"
        ? scene.endMs / 1000
        : startSeconds + Math.max(0.1, scene.durationSeconds);
    cursorSeconds = endSeconds;
    return { scene, index, startSeconds, endSeconds };
  });
};

const chooseSubscribeOverlayStart = (targetDurationSeconds: number, overlayDurationSeconds: number, scenes: Scene[]): number => {
  const ratioStart = targetDurationSeconds * clampNumber(
    finiteOrFallback(appConfig.subscribeOverlayStartRatio, 0.68),
    0.52,
    0.82
  );
  const endBufferSeconds = Math.max(1.5, finiteOrFallback(appConfig.subscribeOverlayEndBufferSeconds, 3));
  const latestStart = Math.max(0, targetDurationSeconds - overlayDurationSeconds - endBufferSeconds);
  const minStart = Math.min(
    Math.max(2, finiteOrFallback(appConfig.subscribeOverlayMinStartSeconds, 8)),
    latestStart
  );
  let startSeconds = clampNumber(ratioStart, minStart, latestStart);
  const windows = sceneWindows(scenes);
  const finalWindow = windows[windows.length - 1];

  if (finalWindow && startSeconds + overlayDurationSeconds > finalWindow.startSeconds && finalWindow.startSeconds - overlayDurationSeconds > minStart) {
    startSeconds = clampNumber(finalWindow.startSeconds - overlayDurationSeconds - 0.4, minStart, latestStart);
  }

  const overlapsClimax = windows.find(
    (window) =>
      startSeconds < window.endSeconds &&
      startSeconds + overlayDurationSeconds > window.startSeconds &&
      climaxBeatPattern.test(window.scene.narrationText)
  );
  if (overlapsClimax) {
    const beforeClimax = overlapsClimax.startSeconds - overlayDurationSeconds - 0.45;
    const afterClimax = overlapsClimax.endSeconds + 0.35;
    if (beforeClimax >= minStart) {
      startSeconds = clampNumber(beforeClimax, minStart, latestStart);
    } else if (afterClimax <= latestStart) {
      startSeconds = clampNumber(afterClimax, minStart, latestStart);
    }
  }

  return Number(startSeconds.toFixed(3));
};

export class RenderService {
  renderTimeline = renderStudioTimeline;
  private async isReadable(filePath: string): Promise<boolean> {
    try {
      await access(filePath, fsConstants.R_OK);
      return true;
    } catch {
      return false;
    }
  }

  private async prepareSubscribeOverlay(
    projectDir: string,
    targetDurationSeconds: number,
    scenes: Scene[],
    width: number,
    height: number,
    includeSubscribeOverlay = true
  ): Promise<PreparedSubscribeOverlay> {
    if (!includeSubscribeOverlay) {
      return {
        enabled: false,
        applied: false,
        skippedReason: "Subscribe overlay was disabled for this project."
      };
    }

    if (!appConfig.subscribeOverlayEnabled) {
      return {
        enabled: false,
        applied: false,
        skippedReason: "Subscribe overlay is disabled by config."
      };
    }

    const sourcePath = appConfig.subscribeOverlaySourcePath;
    const sourcePathLabel = toRepoRelative(sourcePath);
    if (!(await this.isReadable(sourcePath))) {
      return {
        enabled: true,
        applied: false,
        sourcePath: sourcePathLabel,
        skippedReason: `Subscribe overlay source clip was not readable at ${sourcePath}.`
      };
    }

    const projectOverlayDir = path.join(projectDir, "assets", "overlays");
    await ensureDir(projectOverlayDir);
    const projectAssetPath = path.join(projectOverlayDir, "subscribe-overlay.mp4");
    if (path.resolve(sourcePath) !== path.resolve(projectAssetPath)) {
      await copyFile(sourcePath, projectAssetPath);
    }

    const clipDurationSeconds = getFinitePositiveDuration(await getMediaDurationSeconds(projectAssetPath));
    if (!clipDurationSeconds) {
      return {
        enabled: true,
        applied: false,
        sourcePath: sourcePathLabel,
        projectAssetPath: toRepoRelative(projectAssetPath),
        skippedReason: "Subscribe overlay source clip duration could not be read."
      };
    }

    const startSeconds = chooseSubscribeOverlayStart(targetDurationSeconds, clipDurationSeconds, scenes);
    const durationSeconds = Math.max(0, Math.min(clipDurationSeconds, targetDurationSeconds - startSeconds));
    if (durationSeconds <= 0.05) {
      return {
        enabled: true,
        applied: false,
        sourcePath: sourcePathLabel,
        projectAssetPath: toRepoRelative(projectAssetPath),
        skippedReason: "Render ended before the subscribe overlay could play."
      };
    }
    const overlayWidth = Math.round(
      clampNumber(finiteOrFallback(appConfig.subscribeOverlayWidth, width), Math.floor(width * 0.4), width)
    );
    const topMargin = Math.round(
      clampNumber(finiteOrFallback(appConfig.subscribeOverlayTopMargin, 0), 0, Math.floor(height * 0.12))
    );

    return {
      enabled: true,
      applied: true,
      sourcePath: sourcePathLabel,
      projectAssetPath: toRepoRelative(projectAssetPath),
      inputPath: projectAssetPath,
      startSeconds,
      durationSeconds: Number(durationSeconds.toFixed(3)),
      width: overlayWidth,
      topMargin,
      chromaKeyed: true
    };
  }

  async render(
    projectDir: string,
    variant: VariantKind,
    scenes: Scene[],
    assets: AssetRecord[],
    soundDesign: SoundDesignArtifact,
    narration: NarrationArtifact,
    generationControls?: { includeSubscribeOverlay?: boolean }
  ): Promise<RenderArtifact> {
    const preset = VARIANT_PRESETS[variant];
    const workingPath = path.join(projectDir, "renders", `${variant}.base.mp4`);
    const outputPath = path.join(projectDir, "renders", `${variant}.mp4`);
    const posterPath = path.join(projectDir, "renders", `${variant}-poster.jpg`);
    await ensureDir(path.dirname(outputPath));
    const inputArgs: string[] = ["-y"];
    const filterParts: string[] = [];
    const assetMap = new Map(assets.map((asset) => [asset.id, asset]));
    const fallbackAsset = assets.find((asset) => asset.preparedPath) ?? assets[0];
    const fallbackPath = fallbackAsset?.preparedPath ? fromRepoRelative(fallbackAsset.preparedPath) : undefined;
    const readableFallbackPath = fallbackPath && (await this.isReadable(fallbackPath)) ? fallbackPath : undefined;
    const narrationDurationSeconds = narration.durationSeconds;
    const subtitleEndSeconds = Math.max(
      narrationDurationSeconds,
      ...(narration.cues ?? []).map((cue) => cue.endMs / 1000)
    );
    const visualPlanDurationSeconds = Math.max(
      scenes.reduce((sum, scene) => sum + scene.durationSeconds, 0),
      ...scenes.map((scene) => (typeof scene.endMs === "number" ? scene.endMs / 1000 : 0))
    );
    const mixedAudioDurationSeconds = await getMediaDurationSeconds(fromRepoRelative(soundDesign.mixedPath));
    const targetDurationSeconds = Math.max(narrationDurationSeconds, subtitleEndSeconds, visualPlanDurationSeconds) + appConfig.renderTailPaddingSeconds;
    const extraVideoPaddingSeconds = Math.max(0, targetDurationSeconds - visualPlanDurationSeconds);
    const extraAudioPaddingSeconds = Math.max(0, targetDurationSeconds - mixedAudioDurationSeconds);
    const subscribeOverlay = await this.prepareSubscribeOverlay(
      projectDir,
      targetDurationSeconds,
      scenes,
      preset.width,
      preset.height,
      generationControls?.includeSubscribeOverlay ?? true
    );

    for (const [index, scene] of scenes.entries()) {
      const asset = scene.assetId ? assetMap.get(scene.assetId) : undefined;
      const preparedCandidate = asset?.preparedPath ? fromRepoRelative(asset.preparedPath) : readableFallbackPath;
      const prepared = preparedCandidate && (await this.isReadable(preparedCandidate)) ? preparedCandidate : readableFallbackPath;

      if (prepared && (await this.isReadable(prepared))) {
        const shouldLoopVideo = asset?.mediaKind === "video" && Boolean(asset.allowRepeat);
        if (shouldLoopVideo) {
          inputArgs.push("-stream_loop", "-1");
        }
        inputArgs.push("-i", prepared);
        filterParts.push(
          asset?.mediaKind === "video"
            ? videoSceneFilter(index, scene, preset.width, preset.height, preset.fps, shouldLoopVideo)
            : imageSceneFilter(index, scene, preset.width, preset.height, preset.fps)
        );
        continue;
      }

      inputArgs.push("-f", "lavfi", "-t", scene.durationSeconds.toFixed(2), "-i", `color=c=0x2a221d:s=${preset.width}x${preset.height}`);
      filterParts.push(colorSceneFilter(index, scene, preset.width, preset.height, preset.fps));
    }

    const subscribeOverlayInputIndex = subscribeOverlay.inputPath ? scenes.length : undefined;
    if (subscribeOverlay.inputPath) {
      inputArgs.push("-stream_loop", "-1", "-i", subscribeOverlay.inputPath);
    }

    const audioInputIndex = scenes.length + (subscribeOverlay.inputPath ? 1 : 0);
    inputArgs.push("-i", fromRepoRelative(soundDesign.mixedPath));
    filterParts.push(
      `${scenes.map((_, index) => `[v${index}]`).join("")}concat=n=${scenes.length}:v=1:a=0[video_base]`
    );
    filterParts.push(
      extraVideoPaddingSeconds > 0
        ? `[video_base]tpad=stop_mode=clone:stop_duration=${extraVideoPaddingSeconds.toFixed(3)},trim=duration=${targetDurationSeconds.toFixed(3)},setpts=PTS-STARTPTS${subscribeOverlay.inputPath ? "[video_timed]" : "[video]"}`
        : `[video_base]trim=duration=${targetDurationSeconds.toFixed(3)},setpts=PTS-STARTPTS${subscribeOverlay.inputPath ? "[video_timed]" : "[video]"}`
    );
    if (subscribeOverlay.inputPath && subscribeOverlayInputIndex !== undefined) {
      const overlayEndSeconds = (subscribeOverlay.startSeconds ?? 0) + (subscribeOverlay.durationSeconds ?? 0);
      filterParts.push(
        `[${subscribeOverlayInputIndex}:v]fps=${preset.fps},format=rgba,chromakey=${safeChromaColor(appConfig.subscribeOverlayChromaColor)}:${clampNumber(finiteOrFallback(appConfig.subscribeOverlayChromaSimilarity, 0.3), 0.01, 1).toFixed(3)}:${clampNumber(finiteOrFallback(appConfig.subscribeOverlayChromaBlend, 0.08), 0, 1).toFixed(3)},scale=${subscribeOverlay.width}:-1:force_original_aspect_ratio=decrease,setsar=1,trim=duration=${(subscribeOverlay.durationSeconds ?? 0).toFixed(3)},setpts=PTS-STARTPTS+${(subscribeOverlay.startSeconds ?? 0).toFixed(3)}/TB[subscribe_overlay]`
      );
      filterParts.push(
        `[video_timed][subscribe_overlay]overlay=x=0:y=${subscribeOverlay.topMargin}:enable='between(t,${(subscribeOverlay.startSeconds ?? 0).toFixed(3)},${overlayEndSeconds.toFixed(3)})':eof_action=pass:format=auto[video]`
      );
    }
    filterParts.push(
      extraAudioPaddingSeconds > 0
        ? `[${audioInputIndex}:a]apad=pad_dur=${extraAudioPaddingSeconds.toFixed(3)},atrim=duration=${targetDurationSeconds.toFixed(3)},asetpts=PTS-STARTPTS[audio]`
        : `[${audioInputIndex}:a]atrim=duration=${targetDurationSeconds.toFixed(3)},asetpts=PTS-STARTPTS[audio]`
    );

    await runFfmpeg([
      ...inputArgs,
      "-filter_complex",
      filterParts.join(";"),
      "-map",
      "[video]",
      "-map",
      "[audio]",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-r",
      String(preset.fps),
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-movflags",
      "+faststart",
      workingPath
    ]);

    const subtitlesPath = narration.subtitlesAssPath ? fromRepoRelative(narration.subtitlesAssPath) : undefined;
    if (subtitlesPath && (await this.isReadable(subtitlesPath))) {
      const escapedSubtitles = escapeFfmpegFilterPath(subtitlesPath);
      await runFfmpeg([
        "-y",
        "-i",
        workingPath,
        "-vf",
        `subtitles='${escapedSubtitles}'`,
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "copy",
        "-movflags",
        "+faststart",
        outputPath
      ]);
    } else {
      await runFfmpeg([
        "-y",
        "-i",
        workingPath,
        "-c:v",
        "copy",
        "-c:a",
        "copy",
        outputPath
      ]);
    }

    await runFfmpeg(["-y", "-ss", "0.5", "-i", outputPath, "-frames:v", "1", posterPath]);
    const finalRenderDurationSeconds = await getMediaDurationSeconds(outputPath);
    const audioLevels = await analyzeAudioVolume(outputPath);
    const introScene = scenes.find((scene) => scene.overlayStyle === "intro" && scene.overlayTitle);
    const introLayout = introScene ? fitIntroOverlay(introScene, preset.width, preset.height) : undefined;
    const durationSafe = finalRenderDurationSeconds + 0.05 >= subtitleEndSeconds && finalRenderDurationSeconds + 0.05 >= narrationDurationSeconds;
    const durationWarning = durationSafe
      ? undefined
      : `Rendered video duration ${finalRenderDurationSeconds.toFixed(3)}s is shorter than narration/subtitle end (${Math.max(
          narrationDurationSeconds,
          subtitleEndSeconds
        ).toFixed(3)}s).`;

    return {
      variant,
      videoPath: toRepoRelative(outputPath),
      posterPath: toRepoRelative(posterPath),
      width: preset.width,
      height: preset.height,
      durationSeconds: finalRenderDurationSeconds,
      durationDiagnostics: {
        narrationDurationSeconds,
        mixedAudioDurationSeconds,
        subtitleEndSeconds,
        visualPlanDurationSeconds,
        targetDurationSeconds,
        tailPaddingSeconds: appConfig.renderTailPaddingSeconds,
        finalRenderDurationSeconds,
        durationSafe,
        warning: durationWarning
      },
      audioLevels,
      subscribeOverlay: {
        enabled: subscribeOverlay.enabled,
        applied: subscribeOverlay.applied,
        sourcePath: subscribeOverlay.sourcePath,
        projectAssetPath: subscribeOverlay.projectAssetPath,
        startSeconds: subscribeOverlay.startSeconds,
        durationSeconds: subscribeOverlay.durationSeconds,
        width: subscribeOverlay.width,
        topMargin: subscribeOverlay.topMargin,
        chromaKeyed: subscribeOverlay.chromaKeyed,
        skippedReason: subscribeOverlay.skippedReason
      },
      titleCard: introScene && introLayout
        ? {
            titleText: safeOverlayText(introScene.overlayTitle ?? ""),
            titleLines: introLayout.titleLines,
            titleLineCount: introLayout.titleLines.length,
            titleFontSize: introLayout.titleFontSize,
            bodyLines: introLayout.bodyLines,
            titleTruncated: introLayout.titleTruncated,
            fullTitleRendered: introLayout.fullTitleRendered
          }
        : undefined
    };
  }
}
