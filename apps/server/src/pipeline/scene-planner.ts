import type { AssetRecord, NarrationArtifact, ReferenceVideoManifest, Scene, ScriptArtifact, StoryPacket, VariantKind } from "@dark-archive/shared";
import { limitWords } from "../utils/text-utils.js";
import { buildVisualBeats, keywordTokens, literalVisualTargets, type VisualBeat } from "./story-visuals.js";

const MIN_STILL_IMAGE_DURATION_SECONDS = 2;

const assetCategory = (asset: AssetRecord): string => {
  const text = `${asset.title} ${asset.query} ${asset.searchText ?? ""}`.toLowerCase();
  if (asset.provider === "openai-image") {
    return /\b(figure|ghost|apparition|shadow|monster|creature|demon|witch|doll|monk|nun|mask)\b/.test(text) ? "entity" : "ai";
  }
  if (/\b(illustration|engraving|woodcut|painting|drawing)\b/.test(text)) {
    return "illustration";
  }
  if (/\b(newspaper|clipping|archive)\b/.test(text)) {
    return "archive";
  }
  if (/\b(figure|ghost|apparition|shadow|monster|creature|demon|witch|doll|monk|nun|mask)\b/.test(text)) {
    return "entity";
  }
  if (/\b(photo|photograph|portrait|soldier|hospital|fort|corridor|road|bridge)\b/.test(text)) {
    return "documentary";
  }
  return "place";
};

const literalBeatBoost = (beat: VisualBeat, metadata: string): number =>
  literalVisualTargets(beat.text).reduce((score, phrase) => {
    const phraseMatch = metadata.includes(phrase.toLowerCase()) ? 10 : 0;
    const tokenMatch = keywordTokens(phrase).reduce((tokenScore, token) => tokenScore + (metadata.includes(token) ? 2 : 0), 0);
    return score + phraseMatch + tokenMatch;
  }, 0);

const scoreAssetForBeat = (story: StoryPacket, beat: VisualBeat, asset: AssetRecord, reuseCount: number, previousAssetId?: string): number => {
  const editorialText = asset as AssetRecord & { editorialDescription?: string; placementHint?: string };
  const metadata = [
    asset.title,
    asset.searchText,
    asset.query,
    asset.editorialNotes,
    asset.manualBeatTag,
    asset.matchedHint,
    editorialText.editorialDescription,
    editorialText.placementHint,
    asset.sourcePageUrl,
    asset.sourceImageUrl,
    asset.creditLicenseNote,
    ...(asset.subjectHints ?? [])
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  const queryText = asset.query.toLowerCase();
  const beatTokens = keywordTokens(`${beat.text} ${beat.terms.join(" ")}`);
  const locationTokens = keywordTokens(story.location);
  const entityBeat = /\b(ghost|apparition|figure|shadow|monster|creature|demon|witch|ghoul|doll|monk|nun|mask|soldier)\b/i.test(
    `${beat.text} ${beat.terms.join(" ")}`
  );
  const beatScore = beatTokens.reduce((score, token) => score + (metadata.includes(token) ? 4 : 0), 0);
  const locationScore = locationTokens.reduce((score, token) => score + (metadata.includes(token) ? 5 : 0), 0);
  const queryHint = beat.queries.reduce((score, query) => score + (queryText === query.toLowerCase() ? 3 : 0), 0);
  const literalBoost = literalBeatBoost(beat, metadata);
  const beatSpecificBoost = asset.beatIds?.includes(beat.id) ? 42 : 0;
  const subjectHintBoost =
    asset.subjectHints?.reduce((score, hint) => {
      const hintTokens = keywordTokens(hint);
      return score + hintTokens.reduce((tokenScore, token) => tokenScore + (metadata.includes(token) ? 3 : 0), 0);
    }, 0) ?? 0;
  const manualTagTokens = keywordTokens(`${asset.manualBeatTag ?? ""} ${editorialText.placementHint ?? ""}`);
  const manualMetadataBoost =
    (asset.beatIds?.includes(beat.id) ? 42 : 0) +
    manualTagTokens.reduce((score, token) => score + (beat.text.toLowerCase().includes(token) || beat.terms.includes(token) ? 7 : 0), 0);
  const visualRoleBoost =
    entityBeat
      ? asset.visualRole === "entity" || asset.visualRole === "ai-entity" || asset.visualRole === "folklore-art" || asset.visualRole === "object"
        ? 16
        : asset.visualRole === "place"
          ? -10
          : 0
      : /\b(building|house|hotel|church|road|woods|bridge|hallway|room|basement|hospital|fort|bunker)\b/i.test(`${beat.text} ${beat.terms.join(" ")}`)
        ? asset.visualRole === "place" || asset.visualRole === "interior" || asset.visualRole === "military"
          ? 10
          : 0
        : 0;
  const entityScore = entityBeat
    ? /\b(figure|ghost|apparition|shadow|monster|creature|demon|witch|doll|monk|nun|mask|soldier|illustration|engraving)\b/.test(metadata)
      ? 12
      : -8
    : 0;
  const absurdMismatchPenalty =
    entityBeat && /\b(dragon|catfish|bird|horse|dog|cat|fish|cow|goat|eagle|bear|lion|tiger|snake)\b/.test(metadata) ? 20 : 0;
  const providerBoost =
    entityBeat && asset.provider === "openai-image"
      ? 10
      : entityBeat && asset.provider === "met-museum"
        ? 7
        : !entityBeat && asset.provider === "wikimedia-commons"
          ? 3
          : 0;
  const robertBoost =
    story.storyId === "robert-the-doll"
      ? (/\brobert the doll\b/.test(metadata) ? 52 : 0) +
        (/\bdoll|face|stare|eyes|listening\b/i.test(beat.text) && /\brobert the doll|antique doll|doll|sailor suit\b/.test(metadata) ? 26 : 0) +
        (/\bletter|letters|apolog(?:y|ies)|mail\b/i.test(beat.text) && /\bletter|letters|mail|envelope|paper\b/.test(metadata) ? 18 : 0) +
        (/\bphoto|photograph|camera|picture\b/i.test(beat.text) && /\brobert the doll|camera|photo|photograph|portrait\b/.test(metadata) ? 16 : 0) +
        (/\bglass case|museum|room|display\b/i.test(beat.text) && /\bmuseum|case|display|room|robert the doll\b/.test(metadata) ? 16 : 0) -
        (/\bhemingway|sailfish|jenny lind|opera|christmas tree|milliner\b/.test(metadata) ? 44 : 0)
      : 0;
  const revealBoost = beat.index >= 2 && /\b(witness|aware|wrong|watched|curse|apologize|appeared|answered|shadow|figure)\b/i.test(beat.text) ? 4 : 0;
  const purposeBoost =
    asset.visualPurpose === "title-hero" && beat.index === 0
      ? 18
      : asset.visualPurpose === "key-evidence" && /\b(photo|photograph|camera|mask|note|letter|evidence|report|archive)\b/i.test(beat.text)
        ? 14
        : asset.visualPurpose === "main-location" && /\b(room|hallway|corridor|ward|church|house|hotel|fort|bridge|woods|ship|hospital)\b/i.test(beat.text)
          ? 12
          : asset.visualPurpose === "main-figure" && entityBeat
            ? 12
            : asset.visualPurpose === "main-event" && /\b(found|appeared|stood|accused|convicted|burned|vanished|followed)\b/i.test(beat.text)
              ? 10
              : asset.visualPurpose === "aftermath" && /\b(body|remains|aftermath|exhumed|discovered|burned|dead)\b/i.test(beat.text)
                ? 10
                : 0;
  const aiBeatMismatchPenalty = asset.coverageType === "ai" && !asset.beatIds?.includes(beat.id) ? 26 : 0;
  const realAssetStabilityBoost = asset.coverageType === "real" ? 5 : 0;
  const repetitionPenalty =
    reuseCount *
    (asset.coverageType === "ai"
      ? beat.index === 0 || beat.index >= 5
        ? 42
        : 34
      : beat.index === 0 || beat.index >= 5
        ? 28
        : 22);
  const backToBackPenalty = previousAssetId === asset.id ? 140 : 0;
  return (
    beatScore +
    locationScore +
    queryHint +
    literalBoost +
    beatSpecificBoost +
    manualMetadataBoost +
    subjectHintBoost +
    visualRoleBoost +
    entityScore +
    providerBoost +
    robertBoost +
    purposeBoost +
    realAssetStabilityBoost +
    revealBoost -
    absurdMismatchPenalty -
    aiBeatMismatchPenalty -
    repetitionPenalty -
    backToBackPenalty
  );
};

const isStillSceneAsset = (asset?: AssetRecord): boolean => !asset || (asset.mediaKind ?? "image") !== "video";

const sortEditorialAssets = (assets: AssetRecord[]): AssetRecord[] =>
  assets
    .map((asset, index) => ({ asset, originalIndex: index }))
    .sort((left, right) => {
      const leftOrder = left.asset.sortOrder ?? left.originalIndex;
      const rightOrder = right.asset.sortOrder ?? right.originalIndex;
      if (leftOrder !== rightOrder) {
        return leftOrder - rightOrder;
      }

      return left.originalIndex - right.originalIndex;
    })
    .map(({ asset }) => asset);

const normalizeSubtitleComparison = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const titleCardSubtitleForIntro = (story: StoryPacket, script: ScriptArtifact): string | undefined => {
  const manualSubtitle = story.titleCardSubtitle?.trim();
  if (manualSubtitle) {
    return limitWords(manualSubtitle, 12);
  }

  const titleKey = normalizeSubtitleComparison(story.title);
  const fallback = [
    script.introHookBody,
    script.sentenceBlocks[0],
    story.hook,
    story.overview,
    "A Dark Archive case file"
  ]
    .map((value) => value?.replace(/[.!?]+$/g, "").trim())
    .filter((value): value is string => Boolean(value))
    .find((value) => normalizeSubtitleComparison(value) !== titleKey);

  return fallback ? limitWords(fallback, 10) : undefined;
};

const splitBeat = (beat: VisualBeat, splitIndex: number): [VisualBeat, VisualBeat] => {
  const midpoint = beat.startMs + Math.max(Math.round((beat.endMs - beat.startMs) / 2), 900);
  const clampedMidpoint = Math.min(midpoint, beat.endMs - 700);
  const firstEnd = Math.max(clampedMidpoint, beat.startMs + 700);
  const secondStart = firstEnd;

  return [
    {
      ...beat,
      id: `${beat.id}-part-${splitIndex}-a`,
      endMs: firstEnd,
      durationSeconds: Math.max((firstEnd - beat.startMs) / 1000, 0.9)
    },
    {
      ...beat,
      id: `${beat.id}-part-${splitIndex}-b`,
      startMs: secondStart,
      endMs: beat.endMs,
      durationSeconds: Math.max((beat.endMs - secondStart) / 1000, 0.9)
    }
  ];
};

const expandBeatsForRequiredAssets = (beats: VisualBeat[], requiredAssetCount: number): VisualBeat[] => {
  if (requiredAssetCount <= beats.length) {
    return beats.map((beat, index) => ({ ...beat, index }));
  }

  const expanded = beats.map((beat, index) => ({ ...beat, index }));
  let splitCounter = 1;
  while (expanded.length < requiredAssetCount) {
    let splitIndex = -1;
    let longestDuration = Number.NEGATIVE_INFINITY;

    expanded.forEach((beat, index) => {
      if (beat.durationSeconds > longestDuration) {
        longestDuration = beat.durationSeconds;
        splitIndex = index;
      }
    });

    if (splitIndex < 0) {
      break;
    }

    const beat = expanded[splitIndex]!;
    const [first, second] = splitBeat(beat, splitCounter++);
    expanded.splice(splitIndex, 1, first, second);
  }

  return expanded.map((beat, index) => ({ ...beat, index }));
};

const mergeHeldScenes = (variant: VariantKind, scenes: Scene[]): Scene[] => {
  if (scenes.length <= 1) {
    return scenes;
  }

  const merged: Scene[] = [];
  for (const scene of scenes) {
    const previous = merged.at(-1);
    if (previous && previous.assetId && previous.assetId === scene.assetId && previous.overlayStyle !== "intro" && scene.overlayStyle !== "intro") {
      const previousStartMs = previous.startMs ?? 0;
      const sceneEndMs = scene.endMs ?? previousStartMs + Math.round(scene.durationSeconds * 1000);
      previous.endMs = sceneEndMs;
      previous.durationSeconds = Math.max((sceneEndMs - previousStartMs) / 1000, 0.8);
      previous.narrationText = `${previous.narrationText} ${scene.narrationText}`.replace(/\s+/g, " ").trim();
      previous.beatIds = Array.from(new Set([...(previous.beatIds ?? []), ...(scene.beatIds ?? [])]));
      continue;
    }

    merged.push({
      ...scene,
      id: `${variant}-scene-${merged.length + 1}`
    });
  }

  return merged.map((scene, index) => ({
    ...scene,
    id: `${variant}-scene-${index + 1}`
  }));
};

const normalizeSceneTimeline = (variant: VariantKind, scenes: Scene[]): Scene[] => {
  let cursorMs = 0;
  return scenes.map((scene, index) => {
    const durationMs = Math.max(1, Math.round(scene.durationSeconds * 1000));
    const nextScene = {
      ...scene,
      id: `${variant}-scene-${index + 1}`,
      startMs: cursorMs,
      endMs: cursorMs + durationMs,
      durationSeconds: durationMs / 1000
    };
    cursorMs += durationMs;
    return nextScene;
  });
};

export class ScenePlanner {
  plan(
    variant: VariantKind,
    story: StoryPacket,
    script: ScriptArtifact,
    narration: NarrationArtifact,
    assets: AssetRecord[],
    referenceManifest?: ReferenceVideoManifest
  ): Scene[] {
    const baseBeats = buildVisualBeats(story, script, narration, referenceManifest);
    const usableAssets = assets.filter((asset) => asset.usable !== false);
    const requiredAssets = sortEditorialAssets(
      usableAssets.filter((asset) => asset.requiredUse || asset.selectedByEditor)
    );
    const requiredAssetIds = new Set(requiredAssets.map((asset) => asset.id));
    const beats = expandBeatsForRequiredAssets(baseBeats, requiredAssets.length);
    const reuseCounts = new Map<string, number>();
    const categoryCounts = new Map<string, number>();
    let previousAssetId: string | undefined;

    const rawScenes: Scene[] = beats.map((beat, index) => {
      const lockedAsset = usableAssets.find((asset) => asset.referenceLockedBeatId === beat.id);
      const orderedRequiredAsset = requiredAssets[index];
      const previousAsset = previousAssetId ? usableAssets.find((asset) => asset.id === previousAssetId) : undefined;
      const repeatableVideoAssets = sortEditorialAssets(
        usableAssets.filter((asset) => asset.mediaKind === "video" && asset.allowRepeat && asset.usable !== false)
      );
      const repeatEligibleAssets = usableAssets.filter((asset) => {
        if (!requiredAssetIds.has(asset.id)) {
          return true;
        }

        if (asset.id === previousAssetId) {
          return true;
        }

        return asset.allowRepeat ?? false;
      });
      const rankedAssets = usableAssets
        .map((asset) => ({
          asset,
          score:
            scoreAssetForBeat(story, beat, asset, reuseCounts.get(asset.id) ?? 0, previousAssetId) -
            (categoryCounts.get(assetCategory(asset)) ?? 0) * 4
        }))
        .sort((left, right) => right.score - left.score);

      const topScore = rankedAssets[0]?.score ?? Number.NEGATIVE_INFINITY;
      const unusedNearBest = rankedAssets.find((entry) => (reuseCounts.get(entry.asset.id) ?? 0) === 0 && entry.score >= topScore - 22)?.asset;
      const repeatRankedAssets = repeatEligibleAssets
        .map((asset) => ({
          asset,
          score:
            scoreAssetForBeat(story, beat, asset, reuseCounts.get(asset.id) ?? 0, previousAssetId) +
            (asset.id === previousAssetId ? 22 : 0) -
            (categoryCounts.get(assetCategory(asset)) ?? 0) * 4
        }))
        .sort((left, right) => right.score - left.score);
      const repeatableVideoPreferred =
        index >= requiredAssets.length
          ? repeatRankedAssets.find((entry) => entry.asset.mediaKind === "video" && entry.asset.allowRepeat)?.asset ?? repeatableVideoAssets[0]
          : undefined;
      const preferred =
        lockedAsset ??
        orderedRequiredAsset ??
        unusedNearBest ??
        repeatableVideoPreferred ??
        repeatRankedAssets.find((entry) => entry.score >= 8)?.asset ??
        previousAsset ??
        rankedAssets.find((entry) => (reuseCounts.get(entry.asset.id) ?? 0) <= 1 && entry.score >= 8)?.asset ??
        rankedAssets[0]?.asset;
      if (preferred) {
        reuseCounts.set(preferred.id, (reuseCounts.get(preferred.id) ?? 0) + 1);
        categoryCounts.set(assetCategory(preferred), (categoryCounts.get(assetCategory(preferred)) ?? 0) + 1);
        previousAssetId = preferred.id;
      }

      const showOverlay = index === 0;
      const durationSeconds = isStillSceneAsset(preferred)
        ? Math.max(beat.durationSeconds, MIN_STILL_IMAGE_DURATION_SECONDS)
        : beat.durationSeconds;

      return {
        id: referenceManifest ? beat.id : `${variant}-scene-${index + 1}`,
        kind: preferred ? "image" : "card",
        variant,
        durationSeconds,
        narrationText: beat.text,
        startMs: beat.startMs,
        endMs: beat.startMs + Math.round(durationSeconds * 1000),
        assetId: preferred?.id,
        beatIds: [beat.id],
        overlayTitle: showOverlay ? story.title : undefined,
        overlayBody: showOverlay ? titleCardSubtitleForIntro(story, script) : undefined,
        overlayStyle: showOverlay ? "intro" : undefined
      };
    });

    return normalizeSceneTimeline(variant, mergeHeldScenes(variant, rawScenes));
  }
}
