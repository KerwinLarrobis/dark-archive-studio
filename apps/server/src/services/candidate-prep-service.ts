import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  AudioAssetSource,
  CandidateAudioPlan,
  CandidateBeatPreview,
  CandidateBeatType,
  CandidateCueSuggestion,
  CandidateMusicSuggestion,
  CandidateScriptPreview,
  EvidenceBundle,
  ScriptArtifact,
  StoryCandidate,
  StoryPacket,
  StorySeed
} from "@dark-archive/shared";
import { appConfig } from "../config.js";
import { AssetFetcher } from "../pipeline/asset-fetcher.js";
import { deriveStoryProfile } from "../pipeline/story-profile.js";
import { AudioProviderRegistry } from "../providers/audio-provider-registry.js";
import type { AudioCandidate } from "../providers/audio-provider-types.js";
import { runFfmpeg } from "../utils/ffmpeg.js";
import { ResearchPackGenerator } from "../pipeline/research-pack-generator.js";
import { RiskFilter } from "../pipeline/risk-filter.js";
import { ScriptGenerator } from "../pipeline/script-generator.js";
import { literalVisualTargets } from "../pipeline/story-visuals.js";
import { EvidenceBundleService } from "./evidence-bundle-service.js";
import { ensureDir, fromRepoRelative, toRepoRelative } from "../utils/fs-utils.js";
import { sanitizeFilename } from "../utils/text-utils.js";

export const CANDIDATE_PREP_VERSION = "2026-04-02-prep-v29";
const weakPreviewAudioPattern = /\b(thorsten|tts|synth|sine|tone|demo|test|placeholder|sweep|beep)\b/i;
const semanticPreviewRejectPattern = /\b(musical training|understanding voiced|whispered speech|speech in noise|speech recording|lecture|tutorial|example sentence|voice test|test tone|tone generator|placeholder|spoken-word|spoken word|podcast)\b/i;
const brightMusicRejectPattern = /\b(happy|jolly|upbeat|cheerful|comic|whimsical|ukulele|party|summer|dance|playful|heroic|celebration)\b/i;
const cuePreviewRejectPatterns: Record<string, RegExp[]> = {
  whisper: [/\b(voiced|speech|training|musical|lecture|tutorial|example)\b/i],
  paper: [/\b(camera|shot sound|shutter)\b/i],
  camera: [/\b(paper|letter|archive handling)\b/i],
  static: [/\b(lecture|speech|podcast|voice)\b/i],
  stinger: [/\b(speech|lecture|podcast|whisper)\b/i]
};

const candidateMusicSuggestions: Record<StoryCandidate["estimatedMoodMusicType"], CandidateMusicSuggestion[]> = {
  "haunted-ghostly": [
    { label: "Danse Macabre", source: "wikimedia-commons", reason: "Dark orchestral ghost-story bed." },
    { label: "Dark Walk", source: "wikimedia-commons", reason: "Low, tense movement without cheerful lift." },
    { label: "Funeral March for Brass", source: "wikimedia-commons", reason: "Heavier dread for mournful stories." },
    { label: "Funeral March of a Marionette", source: "wikimedia-commons", reason: "Sharper puppet-funeral unease without turning playful." },
    { label: "Toccata and Fugue in D Minor", source: "wikimedia-commons", reason: "Formal church-horror tension without sounding playful." },
    { label: "Gnossienne No. 1", source: "wikimedia-commons", reason: "Hypnotic low-motion unease for witness or apparition files." },
    { label: "Night on Bald Mountain", source: "wikimedia-commons", reason: "Larger supernatural escalation when the case turns harsher." },
    { label: "Rites", source: "wikimedia-commons", reason: "Ritual unease when the ghost story feels more contaminating than mournful." }
  ],
  "demonic-ritual": [
    { label: "Toccata and Fugue in D Minor", source: "wikimedia-commons", reason: "Sacred-dread organ tone for ritual stories." },
    { label: "Rites", source: "wikimedia-commons", reason: "More ritual tension than melody-forward mood." },
    { label: "Night on Bald Mountain", source: "wikimedia-commons", reason: "Stronger infernal escalation." },
    { label: "Funeral March of a Marionette", source: "wikimedia-commons", reason: "Useful when ritual dread needs a colder clockwork feel." },
    { label: "Danse Macabre", source: "wikimedia-commons", reason: "Sharper dread when the ritual story needs more movement." }
  ],
  "abandoned-lonely": [
    { label: "Dark Walk", source: "wikimedia-commons", reason: "Lonely slow dread without sounding upbeat." },
    { label: "Music for Funeral Home Part 11", source: "wikimedia-commons", reason: "Empty-room melancholy for ruins." },
    { label: "Funeral March for Brass", source: "wikimedia-commons", reason: "Heavier abandoned-place tone." },
    { label: "Gnossienne No. 1", source: "wikimedia-commons", reason: "Sparse detached unease for empty-place files." },
    { label: "Danse Macabre", source: "wikimedia-commons", reason: "Adds motion without turning bright." },
    { label: "Rites", source: "wikimedia-commons", reason: "Sparse ritual pressure for places that feel contaminated instead of merely empty." }
  ],
  "woods-night": [
    { label: "Dark Walk", source: "wikimedia-commons", reason: "Night-woods suspense that stays restrained." },
    { label: "Rites", source: "wikimedia-commons", reason: "More menace for pursuit or entity stories." },
    { label: "Funeral March of a Marionette", source: "wikimedia-commons", reason: "Tighter mechanical dread for stalking or pursuit beats." },
    { label: "Night on Bald Mountain", source: "wikimedia-commons", reason: "Best fit when the woods beat turns monstrous." },
    { label: "Danse Macabre", source: "wikimedia-commons", reason: "Useful when the woods story needs sharper escalation." }
  ],
  "folk-horror": [
    { label: "Rites", source: "wikimedia-commons", reason: "Good ritual/folk-dread fit." },
    { label: "Danse Macabre", source: "wikimedia-commons", reason: "Classic dark folklore bed." },
    { label: "Funeral March for Brass", source: "wikimedia-commons", reason: "Slower heavier folklore dread." },
    { label: "Gnossienne No. 1", source: "wikimedia-commons", reason: "Quiet uncanny drift for witness-driven folklore." },
    { label: "Toccata and Fugue in D Minor", source: "wikimedia-commons", reason: "Good for church-adjacent or formal dread stories." }
  ],
  "mystery-investigation": [
    { label: "Dark Walk", source: "wikimedia-commons", reason: "Best forensic/archive tension bed." },
    { label: "Music for Funeral Home Part 11", source: "wikimedia-commons", reason: "Quiet archive unease." },
    { label: "Danse Macabre", source: "wikimedia-commons", reason: "Sharper mystery escalation." },
    { label: "Funeral March for Brass", source: "wikimedia-commons", reason: "Heavier courtroom or coroner-file dread." },
    { label: "Funeral March of a Marionette", source: "wikimedia-commons", reason: "Clockwork unease for procedural or staged-looking cases." },
    { label: "Gnossienne No. 1", source: "wikimedia-commons", reason: "Cool detached unease for unresolved evidence files." },
    { label: "Toccata and Fugue in D Minor", source: "wikimedia-commons", reason: "Formal dread when the case turns ecclesiastical or severe." },
    { label: "Rites", source: "wikimedia-commons", reason: "Cold procedural dread for case-file stories that feel ritualistic or deliberate." }
  ],
  "sacred-dread": [
    { label: "Toccata and Fugue in D Minor", source: "wikimedia-commons", reason: "Church dread and formal menace." },
    { label: "Funeral March for Brass", source: "wikimedia-commons", reason: "Works for monastery / church / funeral tones." },
    { label: "Rites", source: "wikimedia-commons", reason: "Ritual pressure without sounding bright." },
    { label: "Funeral March of a Marionette", source: "wikimedia-commons", reason: "Cold ceremonial unease with a more brittle edge." },
    { label: "Danse Macabre", source: "wikimedia-commons", reason: "Useful when sacred dread needs more motion." },
    { label: "Night on Bald Mountain", source: "wikimedia-commons", reason: "Bigger infernal pressure for church or rectory cases that turn hostile." }
  ],
  "desert-ruin": [
    { label: "Dark Walk", source: "wikimedia-commons", reason: "Better lonely-road and ghost-town mood." },
    { label: "Music for Funeral Home Part 11", source: "wikimedia-commons", reason: "Dry ruin unease." },
    { label: "Funeral March for Brass", source: "wikimedia-commons", reason: "Heavier abandoned-street dread." },
    { label: "Gnossienne No. 1", source: "wikimedia-commons", reason: "Sparse, drained tension for empty-place and roadside incident files." },
    { label: "Danse Macabre", source: "wikimedia-commons", reason: "Sharper isolation tension when the ruin story needs lift." }
  ]
};

const localMusicMoodTerms: Record<StoryCandidate["estimatedMoodMusicType"], string[]> = {
  "haunted-ghostly": ["dark", "ambient", "ghost", "haunt", "drone", "funeral", "macabre", "ominous"],
  "demonic-ritual": ["ritual", "dread", "dark", "sacred", "choir", "ominous", "drone"],
  "abandoned-lonely": ["empty", "lonely", "ambient", "funeral", "drone", "room", "dark"],
  "woods-night": ["woods", "night", "dark", "drone", "forest", "ominous", "tension"],
  "folk-horror": ["folk", "ritual", "dark", "ominous", "drone", "field", "forest"],
  "mystery-investigation": ["dark", "ambient", "archive", "investigation", "mystery", "dread", "drone", "tension"],
  "sacred-dread": ["church", "ritual", "organ", "funeral", "dark", "sacred", "ominous"],
  "desert-ruin": ["desert", "ruin", "empty", "dark", "ambient", "drone", "wind"]
};

const beatTypeFor = (index: number, total: number): CandidateBeatType => {
  if (index === 0) {
    return "hook";
  }
  if (index === total - 1) {
    return "closing";
  }
  if (index === total - 2) {
    return "reveal";
  }
  if (index === 1) {
    return "setup";
  }
  if (index === 2 && total >= 5) {
    return "context";
  }
  return "escalation";
};

const unique = (values: Array<string | undefined>): string[] =>
  Array.from(
    new Set(
      values
        .map((value) => value?.trim())
        .filter((value): value is string => Boolean(value))
    )
  );
const clamp = (value: number, min = 0, max = 100): number => Math.max(min, Math.min(max, value));
const clampAiImageCount = (value?: number): number => {
  if (!Number.isFinite(value ?? Number.NaN)) {
    return 0;
  }

  return Math.max(0, Math.min(6, Math.round(value ?? 0)));
};
const normalizeTitleCardSubtitle = (value?: string): string | undefined => {
  const trimmed = value?.replace(/\s+/g, " ").trim();
  return trimmed || undefined;
};
const normalizeEditorialVisuals = (visuals: NonNullable<StoryCandidate["visualOptions"]>): NonNullable<StoryCandidate["visualOptions"]> =>
  visuals
    .map((visual, index) => ({ visual, originalIndex: index }))
    .sort((left, right) => {
      const leftOrder = left.visual.sortOrder ?? left.originalIndex;
      const rightOrder = right.visual.sortOrder ?? right.originalIndex;
      if (leftOrder !== rightOrder) {
        return leftOrder - rightOrder;
      }

      return left.originalIndex - right.originalIndex;
    })
    .map(({ visual }, index) => ({
      ...visual,
      sortOrder: index,
      allowRepeat: visual.allowRepeat ?? false,
      requiredUse: visual.requiredUse ?? visual.enabled,
      selectedByEditor: visual.selectedByEditor ?? visual.enabled,
      mediaKind: visual.mediaKind ?? "image"
    }));

const audioExtensions = new Set([".wav", ".mp3", ".aac", ".m4a", ".flac", ".ogg", ".oga"]);

const cuePreviewTerms: Record<string, string[]> = {
  whisper: ["whisper"],
  creak: ["door", "creak"],
  footsteps: ["footsteps", "walking"],
  chain: ["chain", "metal"],
  paper: ["paper", "letter", "envelope"],
  static: ["static", "radio"],
  camera: ["camera", "shot sound", "shutter"],
  scream: ["scream", "shriek"],
  gunshot: ["gun", "shot", "pistol"],
  thunder: ["thunder"],
  wind: ["wind"],
  "desert-wind": ["wind"],
  stinger: ["thunder", "impact", "sting"],
  doll: ["music box", "doll"],
  bell: ["church bells", "bell"],
  drip: ["drip", "water"]
};
const weakAudioPlaceholderPattern = /\b(thorsten|tts|synth|sine|tone|demo|test|placeholder|sweep|beep)\b/i;

interface AudioPreviewSpec {
  query: string;
  titlePattern?: RegExp;
  rejectPattern?: RegExp;
  startSeconds?: number;
  durationSeconds?: number;
}

interface ResolvedAudioPreview {
  localPath: string;
  previewPath: string;
  source: Exclude<AudioAssetSource, "generated">;
}

const previewClipDirectory = path.join(appConfig.cacheDir, "editorial-audio-previews");

const musicPreviewSpecs: Record<string, AudioPreviewSpec> = {
  "Dark Walk": { query: "Dark Walk ISRC USUAN1100468", titlePattern: /Dark Walk/i, startSeconds: 8, durationSeconds: 16 },
  "Danse Macabre": { query: "Danse Macabre audio", titlePattern: /Danse Macabre/i, startSeconds: 18, durationSeconds: 16 },
  "Music for Funeral Home Part 11": {
    query: "Music for Funeral Home Part 11",
    titlePattern: /Funeral Home/i,
    startSeconds: 4,
    durationSeconds: 16
  },
  "Funeral March for Brass": {
    query: "Funeral March for Brass",
    titlePattern: /Funeral March/i,
    startSeconds: 4,
    durationSeconds: 16
  },
  "Toccata and Fugue in D Minor": {
    query: "Toccata and Fugue in D Minor",
    titlePattern: /Toccata and Fugue/i,
    startSeconds: 6,
    durationSeconds: 16
  },
  "Night on Bald Mountain": {
    query: "Night on Bald Mountain audio",
    titlePattern: /Bald Mountain|St\\. John/i,
    startSeconds: 12,
    durationSeconds: 16
  },
  Rites: { query: "Rites ISRC USUAN1100722", titlePattern: /Rites/i, startSeconds: 2, durationSeconds: 16 },
  "Funeral March of a Marionette": {
    query: "Funeral March of a Marionette",
    titlePattern: /Funeral March of a Marionette|Marionette/i,
    startSeconds: 12,
    durationSeconds: 16
  },
  "Gnossienne No. 1": {
    query: "Gnossienne No. 1",
    titlePattern: /Gnossienne/i,
    startSeconds: 10,
    durationSeconds: 16
  }
};

const cuePreviewSpecs: Record<string, AudioPreviewSpec> = {
  whisper: {
    query: "stage whisper sound effect",
    titlePattern: /stage whisper|whisper/i,
    rejectPattern: /tts|thorsten|synthetic|test/i,
    durationSeconds: 2.5
  },
  creak: {
    query: "Door handle creaking.ogg",
    titlePattern: /door handle creaking|door creaks|creak/i,
    rejectPattern: /office chair/i,
    durationSeconds: 2.4
  },
  footsteps: { query: "footsteps sound effect", titlePattern: /footstep|footsteps|walking/i, durationSeconds: 2.2 },
  paper: {
    query: "Book paper pages assorted.ogg",
    titlePattern: /paper|pages|letter/i,
    rejectPattern: /shot sound|camera/i,
    durationSeconds: 2.2
  },
  static: {
    query: "Radiostatictstorm.wav",
    titlePattern: /radiostatictstorm|radio|static/i,
    durationSeconds: 2.2
  },
  camera: {
    query: "Holga shuttersound.ogg",
    titlePattern: /holga shutter|shuttersound|shutter/i,
    rejectPattern: /footsteps|paper/i,
    durationSeconds: 1.2
  },
  scream: {
    query: "Scream-c.wav",
    titlePattern: /scream-c|scream|shriek/i,
    rejectPattern: /wilhelm|tts|synthetic|test/i,
    durationSeconds: 1.6
  },
  gunshot: {
    query: "9 mm gunshot-mike-koenig-123.wav",
    titlePattern: /9 mm gunshot|gunshots 8|gunshot|pistol|shot/i,
    durationSeconds: 1.2
  },
  thunder: { query: "Nosferatu thunderclap Richard Humphries", titlePattern: /thunderclap|thunder/i, durationSeconds: 2.6 },
  wind: { query: "wind sounds 2020-05-10 1625", titlePattern: /wind/i, durationSeconds: 2.8 },
  "desert-wind": { query: "wind sounds 2020-05-10 1625", titlePattern: /wind/i, durationSeconds: 2.8 },
  stinger: { query: "Nosferatu thunderclap Richard Humphries", titlePattern: /thunderclap/i, durationSeconds: 1.2 },
  doll: { query: "Music box notes 13.ogg", titlePattern: /music box/i, durationSeconds: 2.4 },
  bell: {
    query: "Church bells - Leverkusen, 2007.oga",
    titlePattern: /church bells|bell/i,
    durationSeconds: 2.5
  },
  chain: {
    query: "Rusty metal door clasp.ogg",
    titlePattern: /rusty metal door clasp|metal clasp|chain|metal/i,
    durationSeconds: 1.8
  },
  drip: {
    query: "water drip sound effect",
    titlePattern: /drip|water/i,
    durationSeconds: 1.8
  }
};

const recursiveAudioFiles = async (directory: string): Promise<string[]> => {
  try {
    const entries = await readdir(directory, { withFileTypes: true });
    const files = await Promise.all(
      entries.map(async (entry) => {
        const absolutePath = path.join(directory, entry.name);
        if (entry.isDirectory()) {
          return await recursiveAudioFiles(absolutePath);
        }

        return audioExtensions.has(path.extname(entry.name).toLowerCase()) ? [absolutePath] : [];
      })
    );

    return files.flat();
  } catch {
    return [];
  }
};

const normalizeAudioPath = (filePath: string): string => filePath.replace(/\\/g, "/").toLowerCase();
const resolveStoredAudioPath = (filePath?: string): string | undefined => {
  if (!filePath?.trim()) {
    return undefined;
  }

  return path.isAbsolute(filePath) ? filePath : fromRepoRelative(filePath);
};
const audioSelectionKey = (choice: Pick<CandidateMusicSuggestion, "label" | "source" | "localPath" | "selectionKey">): string =>
  choice.selectionKey ??
  [
    choice.source,
    choice.localPath ? normalizeAudioPath(choice.localPath) : undefined,
    choice.label.toLowerCase().replace(/\s+/g, " ").trim()
  ]
    .filter(Boolean)
    .join("::");
const withMusicSelectionKey = (choice: CandidateMusicSuggestion): CandidateMusicSuggestion => ({
  ...choice,
  selectionKey: audioSelectionKey(choice)
});

const audioChoiceSourceForPath = (filePath?: string): Exclude<AudioAssetSource, "generated"> => {
  if (!filePath) {
    return "local-curated";
  }

  const normalized = normalizeAudioPath(filePath);
  const musicDir = normalizeAudioPath(appConfig.musicDir);
  const sfxDir = normalizeAudioPath(appConfig.sfxDir);
  const remoteCacheDir = normalizeAudioPath(appConfig.remoteAudioCacheDir);

  if (normalized.startsWith(musicDir) || normalized.startsWith(sfxDir)) {
    return "local-curated";
  }

  if (normalized.startsWith(remoteCacheDir)) {
    if (path.basename(normalized).startsWith("freesound-")) {
      return "freesound";
    }
    if (path.basename(normalized).startsWith("openverse-")) {
      return "openverse";
    }
    if (path.basename(normalized).startsWith("internet-archive-")) {
      return "internet-archive";
    }
    return "wikimedia-commons";
  }

  return "local";
};

const previewRejectionReason = (label: string, fileNameOrTitle: string): string | undefined => {
  const lowered = fileNameOrTitle.toLowerCase();
  if (weakPreviewAudioPattern.test(lowered)) {
    return "placeholder-or-synthetic";
  }
  if (semanticPreviewRejectPattern.test(lowered)) {
    return "study-example-or-spoken-word";
  }
  if ((cuePreviewRejectPatterns[label] ?? []).some((pattern) => pattern.test(lowered))) {
    return "wrong-sound-for-cue";
  }
  return undefined;
};

const previewSourceQualityScore = (filePath: string): number => {
  const normalized = normalizeAudioPath(filePath);
  const fileName = path.basename(filePath).toLowerCase();
  let score = 0;

  if (normalized.startsWith(normalizeAudioPath(appConfig.musicDir)) || normalized.startsWith(normalizeAudioPath(appConfig.sfxDir))) {
    score += 38;
  }

  if (normalized.startsWith(normalizeAudioPath(appConfig.remoteAudioCacheDir))) {
    score += 18;
  }

  if (/\b(curated|underscore|ambient|drone|dread|ominous|archive|roomtone|stinger|creak|footstep|shutter|paper|static)\b/i.test(fileName)) {
    score += 10;
  }

  if (previewRejectionReason("", fileName)) {
    return Number.NEGATIVE_INFINITY;
  }

  try {
    const size = statSync(filePath).size;
    if (size < 24_000) {
      score -= 18;
    } else if (size > 140_000) {
      score += 6;
    }
  } catch {
    // Ignore unreadable size metadata and fall back to token matching only.
  }

  return score;
};

const previewScoreForTerms = (filePath: string, terms: string[]): number => {
  const normalizeLookup = (value: string): string => value.toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  const normalizedTerms = terms.map((term) => normalizeLookup(term)).filter(Boolean);
  const phraseTerms = normalizedTerms.filter((term) => term.length >= 4);
  const tokenTerms = Array.from(
    new Set(
      normalizedTerms.flatMap((term) =>
        term
          .split(" ")
          .map((token) => token.trim())
          .filter((token) => token.length >= 4 && /[a-z]/.test(token))
      )
    )
  );
  const lowered = normalizeLookup(path.basename(filePath));
  const phraseScore = phraseTerms.reduce((total, term) => total + (lowered.includes(term) ? 20 : 0), 0);
  const tokenScore = tokenTerms.reduce((total, term) => total + (lowered.includes(term) ? 6 : 0), 0);
  const directMatchScore = phraseScore + tokenScore;
  if (directMatchScore <= 0) {
    return Number.NEGATIVE_INFINITY;
  }

  return directMatchScore + previewSourceQualityScore(filePath);
};

const findSourcePathForTerms = (files: string[], terms: string[]): string | undefined => {
  const best = [...files]
    .map((filePath) => ({ filePath, score: previewScoreForTerms(filePath, terms) }))
    .filter((entry) => entry.score >= 12)
    .sort((left, right) => right.score - left.score)[0];

  return best?.filePath;
};

const detectSfxTarget = (line: string, story: StoryPacket): string | undefined => {
  const lowered = line.toLowerCase();
  if (/\bdoll|toy|music box\b/.test(lowered)) {
    return "doll";
  }
  if (/\bletter|letters|mail|envelope|apolog/.test(lowered)) {
    return "paper";
  }
  if (/\bphoto|photograph|camera\b/.test(lowered)) {
    return "camera";
  }
  if (/\bdoor|hallway|room|stairs|corridor|case\b/.test(lowered)) {
    return "creak";
  }
  if (/\bwalk|steps|footsteps|approach\b/.test(lowered)) {
    return "footsteps";
  }
  if (/\bwatch|listening|stare|eyes|voice|whisper\b/.test(lowered)) {
    return "whisper";
  }
  return story.sfxHints[0];
};

const detectEntityOrObject = (story: StoryPacket, line: string): string | undefined => {
  const lowered = `${story.title} ${line}`.toLowerCase();
  if (/\bdoll|toy\b/.test(lowered)) {
    return "doll";
  }
  if (/\bghost|spirit|apparition|figure|shadow\b/.test(lowered)) {
    return "figure";
  }
  if (/\bmonster|creature|cryptid|beast\b/.test(lowered)) {
    return "creature";
  }
  if (/\bwitch|devil|demon|nun|monk|priest\b/.test(lowered)) {
    return "entity";
  }
  if (/\bletter|mail|box|camera|photo|portrait\b/.test(lowered)) {
    return "object";
  }
  return story.tags[0];
};

const visualTargetFor = (story: StoryPacket, line: string, index: number): string => {
  const literal = literalVisualTargets(line)[0];
  if (literal) {
    return literal;
  }

  return (
    story.visualQueries[index] ??
    story.visualQueries[0] ??
    `${story.location.split(",")[0]?.trim() ?? story.location} documentary still`
  );
};

const visualModeFor = (_line: string): CandidateBeatPreview["visualMode"] => "real-first";

const subjectFor = (story: StoryPacket, line: string): string =>
  literalVisualTargets(line)[0] ?? story.location.split(",")[0]?.trim() ?? story.title;

const storyTypeFor = (story: StoryPacket): string => {
  if (story.tags.includes("cursed-object")) {
    return "cursed object";
  }
  if (story.tags.includes("creature")) {
    return "cryptid or monster";
  }
  if (story.tags.includes("demon")) {
    return "demon or devil folklore";
  }
  if (story.tags.includes("witch")) {
    return "witch legend";
  }
  if (story.tags.includes("photo")) {
    return "weird photograph or archive story";
  }
  if (story.tags.includes("military")) {
    return "military rumor or archive anomaly";
  }
  if (story.tags.includes("hospital")) {
    return "eerie institution";
  }
  return "haunted place or dark archive story";
};

export class CandidatePrepService {
  private readonly researchGenerator = new ResearchPackGenerator();
  private readonly riskFilter = new RiskFilter();
  private readonly scriptGenerator = new ScriptGenerator();
  private readonly assetFetcher = new AssetFetcher();
  private readonly evidenceBundles = new EvidenceBundleService();
  private readonly audioProviders = new AudioProviderRegistry();
  private audioSourceFilesPromise?: Promise<string[]>;

  private async getAudioSourceFiles(): Promise<string[]> {
    if (!this.audioSourceFilesPromise) {
      this.audioSourceFilesPromise = (async () => {
        const [musicFiles, sfxFiles, cachedFiles] = await Promise.all([
          recursiveAudioFiles(appConfig.musicDir),
          recursiveAudioFiles(appConfig.sfxDir),
          recursiveAudioFiles(appConfig.remoteAudioCacheDir)
        ]);

        return [...musicFiles, ...sfxFiles, ...cachedFiles];
      })();
    }

    return await this.audioSourceFilesPromise;
  }

  private async suggestLocalMusicChoices(story: StoryPacket): Promise<CandidateMusicSuggestion[]> {
    const files = await recursiveAudioFiles(appConfig.musicDir);
    const terms = [
      ...localMusicMoodTerms[story.musicMood],
      ...story.tone,
      ...story.tags
    ]
      .map((term) => term.toLowerCase())
      .filter(Boolean);
    const musicDir = normalizeAudioPath(appConfig.musicDir);

    return files
      .map((filePath) => {
        const title = path.basename(filePath, path.extname(filePath)).replace(/[-_]+/g, " ").trim();
        const lowered = title.toLowerCase();
        if (weakPreviewAudioPattern.test(lowered) || semanticPreviewRejectPattern.test(lowered) || brightMusicRejectPattern.test(lowered)) {
          return undefined;
        }

        const score =
          terms.reduce((total, term) => total + (lowered.includes(term) ? term.length >= 6 ? 10 : 6 : 0), 0) +
          (/\b(ambient|drone|underscore|dark|ominous|dread|archive|tension|funeral)\b/i.test(lowered) ? 10 : 0);
        const relativeFileName = normalizeAudioPath(filePath).startsWith(musicDir)
          ? path.relative(appConfig.musicDir, filePath)
          : path.basename(filePath);

        return {
          selectionKey: `local-curated::${normalizeAudioPath(toRepoRelative(filePath))}`,
          label: title,
          source: "local-curated" as const,
          reason:
            score >= 10
              ? `Matched your curated local music library for ${story.musicMood.replace(/-/g, " ")} mood.`
              : "Available from your configured local MUSIC_DIR.",
          fileName: relativeFileName,
          localPath: toRepoRelative(filePath)
        } satisfies CandidateMusicSuggestion;
      })
      .filter((choice): choice is CandidateMusicSuggestion => Boolean(choice))
      .sort((left, right) => {
        const leftScore = terms.reduce((total, term) => total + (left.label.toLowerCase().includes(term) ? term.length >= 6 ? 10 : 6 : 0), 0);
        const rightScore = terms.reduce((total, term) => total + (right.label.toLowerCase().includes(term) ? term.length >= 6 ? 10 : 6 : 0), 0);
        return rightScore - leftScore || left.label.localeCompare(right.label);
      })
      .slice(0, Math.max(8, appConfig.editorMusicLibraryMaxChoices))
      .map(withMusicSelectionKey);
  }

  private cachePathFor(candidate: AudioCandidate): string {
    const extension = path.extname(new URL(candidate.remoteUrl).pathname) || ".ogg";
    const hash = createHash("sha1").update(candidate.remoteUrl).digest("hex").slice(0, 10);
    return path.join(appConfig.remoteAudioCacheDir, `${candidate.provider}-${sanitizeFilename(candidate.title)}-${hash}${extension}`);
  }

  private async downloadRemoteAudio(candidate: AudioCandidate): Promise<string> {
    const cachePath = this.cachePathFor(candidate);
    if (existsSync(cachePath)) {
      return cachePath;
    }

    await ensureDir(path.dirname(cachePath));
    const headers: Record<string, string> = { "User-Agent": "DarkArchiveAutomator/0.1" };
    if (candidate.provider === "wikimedia-commons") {
      headers.Referer = "https://commons.wikimedia.org/";
    }
    const response = await fetch(candidate.remoteUrl, { headers });

    if (!response.ok) {
      throw new Error(`Unable to download preview audio: ${candidate.title}`);
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    await writeFile(cachePath, buffer);
    this.audioSourceFilesPromise = undefined;
    return cachePath;
  }

  private async ensurePreviewClip(
    label: string,
    sourcePath: string,
    startSeconds: number,
    durationSeconds: number,
    channelCount = 2
  ): Promise<string | undefined> {
    await ensureDir(previewClipDirectory);
    const hash = createHash("sha1")
      .update(`${sourcePath}|${startSeconds.toFixed(2)}|${durationSeconds.toFixed(2)}|${channelCount}`)
      .digest("hex")
      .slice(0, 10);
    const previewPath = path.join(previewClipDirectory, `${sanitizeFilename(label)}-${hash}.mp3`);
    if (!existsSync(previewPath)) {
      try {
        await runFfmpeg([
          "-y",
          "-ss",
          startSeconds.toFixed(2),
          "-i",
          sourcePath,
          "-t",
          durationSeconds.toFixed(2),
          "-vn",
          "-ac",
          String(channelCount),
          "-ar",
          "44100",
          "-b:a",
          "128k",
          previewPath
        ]);
      } catch {
        return undefined;
      }
    }

    return existsSync(previewPath) ? toRepoRelative(previewPath) : undefined;
  }

  private async resolvePreviewAsset(
    label: string,
    terms: string[],
    spec: AudioPreviewSpec | undefined,
    kind: "music" | "cue",
    allowRemoteFetch: boolean,
    preferredLocalPath?: string
  ): Promise<ResolvedAudioPreview | undefined> {
    const audioFiles = await this.getAudioSourceFiles();
    const resolvedPreferredPath = resolveStoredAudioPath(preferredLocalPath);
    let sourcePath = resolvedPreferredPath && existsSync(resolvedPreferredPath) ? resolvedPreferredPath : findSourcePathForTerms(audioFiles, terms);
    let sourceScore = sourcePath ? Math.max(previewScoreForTerms(sourcePath, terms), resolvedPreferredPath === sourcePath ? 100 : Number.NEGATIVE_INFINITY) : Number.NEGATIVE_INFINITY;
    let sourceKind = sourcePath ? audioChoiceSourceForPath(sourcePath) : undefined;

    if (allowRemoteFetch && spec) {
      try {
        const results = await this.audioProviders.search(spec.query, 6, {
          role: kind === "music" ? "music" : "cue",
          cueLabel: kind === "cue" ? label : undefined
        });
        const filtered = results.filter(
          (candidate) =>
            (!spec.rejectPattern || !spec.rejectPattern.test(candidate.title)) &&
            !previewRejectionReason(label, candidate.title)
        );
        const picked =
          filtered.find((candidate) => (spec.titlePattern ? spec.titlePattern.test(candidate.title) : true)) ?? filtered[0];
        if (picked) {
          const remotePath = await this.downloadRemoteAudio(picked);
          const remoteScore = previewScoreForTerms(remotePath, terms);
          if (!sourcePath || sourceScore < 26 || remoteScore >= sourceScore + 12) {
            sourcePath = remotePath;
            sourceScore = remoteScore;
            sourceKind = picked.provider;
          }
        }
      } catch {
        // Keep the best already resolved local path when remote fetch fails.
      }
    }

    if (!sourcePath || (sourceScore < 14 && sourcePath !== resolvedPreferredPath)) {
      return undefined;
    }

    const previewPath = await this.ensurePreviewClip(
      label,
      sourcePath,
      spec?.startSeconds ?? 0,
      spec?.durationSeconds ?? (kind === "music" ? 16 : 2.4),
      kind === "music" ? 2 : 1
    );
    if (!previewPath) {
      return undefined;
    }

    return {
      localPath: toRepoRelative(sourcePath),
      previewPath,
      source: sourceKind ?? audioChoiceSourceForPath(toRepoRelative(sourcePath))
    };
  }

  private buildReviewSummary(script: ScriptArtifact): string {
    const lead = (script.subtitleBlocks?.length ? script.subtitleBlocks : script.sentenceBlocks).slice(0, 2).join(" ");
    const cleaned = lead.replace(/\s+/g, " ").trim();
    if (cleaned.length <= 210) {
      return cleaned;
    }

    return `${cleaned.slice(0, 207).replace(/\s+\S*$/, "").trim()}...`;
  }

  private buildBeatOutline(story: StoryPacket, script: ScriptArtifact): CandidateBeatPreview[] {
    const lines = script.subtitleBlocks?.length ? script.subtitleBlocks : script.sentenceBlocks;
    return lines.map((line, index) => {
      const beatType = beatTypeFor(index, lines.length);
      const isReveal = beatType === "reveal";
      return {
        id: `candidate-beat-${index + 1}`,
        beatType,
        spokenLine: line,
        subtitleLine: line,
        subject: subjectFor(story, line),
        entityOrObject: detectEntityOrObject(story, line),
        location: story.location,
        mood: story.musicMood,
        visualTarget: visualTargetFor(story, line, index),
        visualMode: visualModeFor(line),
        sfxTarget: detectSfxTarget(line, story),
        holdMs: index === 0 ? 2200 : isReveal ? 2500 : 1900,
        priority: index === 0 || isReveal || index === lines.length - 1 ? 1 : 2,
        isReveal
      };
    });
  }

  private buildScriptPreview(script: Awaited<ReturnType<ScriptGenerator["preview"]>>): CandidateScriptPreview {
    return {
      text: script.text,
      wordCount: script.wordCount,
      introHookTitle: script.introHookTitle,
      introHookBody: script.introHookBody,
      hookStrength: script.quality.hookStrength,
      firstThreeSecondsScore: script.quality.firstThreeSecondsScore,
      pacingScore: script.quality.pacingScore,
      endingStrength: script.quality.endingStrength,
      visualPayoffDensity: script.quality.visualPayoffDensity,
      subtitleReadability: script.quality.subtitleReadability,
      overallScore: script.quality.overallScore,
      bannedFillerCount: script.quality.bannedFillerCount,
      missingContextFlags: script.quality.missingContextFlags,
      weakLineFlags: script.quality.weakLineFlags
    };
  }

  private async buildAudioPlan(
    story: StoryPacket,
    beatOutline: CandidateBeatPreview[],
    selectedMusicLabel?: string,
    selectedMusicKey?: string,
    selectedCueLabels?: string[],
    options?: { allowRemoteFetch?: boolean; buildMusicPreviews?: boolean }
  ): Promise<CandidateAudioPlan> {
    const allowRemoteFetch = options?.allowRemoteFetch ?? false;
    const buildMusicPreviews = options?.buildMusicPreviews ?? true;
    const cueCategories = unique([
      ...beatOutline.map((beat) => beat.sfxTarget),
      ...story.sfxHints,
      ...(story.tags.includes("photo") ? ["camera"] : []),
      ...(story.tags.includes("case") || story.tags.includes("archive") || story.tags.includes("witness") ? ["paper"] : []),
      ...(story.tags.includes("case") || story.tags.includes("archive") || story.tags.includes("witness") ? ["stinger"] : []),
      ...(story.tags.includes("house") || story.tags.includes("graveyard") || story.tags.includes("church") ? ["creak"] : []),
      ...(story.tags.includes("church") ? ["bell"] : []),
      ...(story.tags.includes("military") || story.tags.includes("mask") ? ["static", "chain"] : []),
      ...(story.tags.includes("doll") || story.tags.includes("cursed-object") ? ["doll"] : []),
      ...(story.tags.includes("road") || story.tags.includes("bridge") || story.tags.includes("ghost-town") ? ["wind", "footsteps"] : []),
      ...(story.tags.includes("hospital") ? ["whisper", "creak"] : []),
      ...(story.tags.includes("creature") || story.tags.includes("figure") || story.tags.includes("demon") ? ["stinger"] : [])
    ]).slice(0, 12);
    const localMusicChoices = await this.suggestLocalMusicChoices(story);
    const catalogMusicChoices = (candidateMusicSuggestions[story.musicMood] ?? candidateMusicSuggestions["haunted-ghostly"]).map((choice) => {
      const previewSpec = musicPreviewSpecs[choice.label];
      return withMusicSelectionKey({
        ...choice,
        selectionKey: `catalog::${choice.source}::${choice.label.toLowerCase().replace(/\s+/g, " ").trim()}`,
        query: previewSpec?.query,
        startSeconds: previewSpec?.startSeconds
      });
    });
    const rawMusicChoices = [...localMusicChoices, ...catalogMusicChoices].filter((choice, index, array) => {
      const key = audioSelectionKey(choice);
      return array.findIndex((entry) => audioSelectionKey(entry) === key) === index;
    });
    const suggestedMusic = (
      await Promise.all(
        rawMusicChoices.map(async (choice) => {
          if (!buildMusicPreviews) {
            return withMusicSelectionKey(choice);
          }

          const localTerms =
            choice.source === "local-curated"
              ? [choice.label, ...localMusicMoodTerms[story.musicMood], ...story.tags, ...story.tone]
              : [choice.label];
          const resolvedPreview = await this.resolvePreviewAsset(
            choice.label,
            localTerms,
            musicPreviewSpecs[choice.label],
            "music",
            allowRemoteFetch,
            choice.localPath
          );
          return resolvedPreview
            ? {
                ...choice,
                selectionKey: audioSelectionKey(choice),
                source: resolvedPreview.source,
                localPath: resolvedPreview.localPath,
                previewPath: resolvedPreview.previewPath
              }
            : withMusicSelectionKey(choice);
        })
      )
    ).filter((choice): choice is CandidateMusicSuggestion => Boolean(choice));
    const cueSuggestions = (
      await Promise.all(
        cueCategories.map(async (label) => {
          const resolvedPreview = await this.resolvePreviewAsset(
            label,
            cuePreviewTerms[label] ?? [label],
            cuePreviewSpecs[label],
            "cue",
            allowRemoteFetch
          );
          return resolvedPreview
            ? {
                label,
                source: resolvedPreview.source,
                reason: `Representative real ${label} cue for editorial review.`,
                localPath: resolvedPreview.localPath,
                previewPath: resolvedPreview.previewPath
              }
            : undefined;
        })
      )
    ).filter((choice): choice is CandidateCueSuggestion => Boolean(choice?.previewPath));

    const selectedByKey = selectedMusicKey
      ? suggestedMusic.find((choice) => audioSelectionKey(choice) === selectedMusicKey)
      : undefined;
    const selectedByLabel = selectedMusicLabel
      ? suggestedMusic.find((choice) => choice.label === selectedMusicLabel)
      : undefined;
    const effectiveSelectedMusic = selectedByKey ?? selectedByLabel ?? suggestedMusic[0];
    const effectiveSelectedCueLabels = unique(selectedCueLabels ?? cueCategories).filter((label) =>
      cueSuggestions.some((choice) => choice.label === label)
    );

    return {
      musicMood: story.musicMood,
      selectedMusicKey: effectiveSelectedMusic ? audioSelectionKey(effectiveSelectedMusic) : undefined,
      selectedMusicLabel: effectiveSelectedMusic?.label,
      suggestedMusic,
      selectedCueLabels: effectiveSelectedCueLabels,
      cueCategories,
      cueSuggestions
    };
  }

  private async buildVisualOptions(
    candidateId: string,
    story: StoryPacket,
    beatOutline: CandidateBeatPreview[],
    evidenceBundle?: EvidenceBundle
  ) {
    return await this.assetFetcher.prepareCandidateVisuals(candidateId, story, beatOutline, evidenceBundle);
  }

  buildStoryPacket(storySeed: StorySeed, titleOverride?: string, titleCardSubtitleOverride?: string): StoryPacket {
    const story = this.researchGenerator.buildStoryPacket(storySeed);
    if (titleOverride?.trim()) {
      story.title = titleOverride.trim();
    }
    story.titleCardSubtitle = normalizeTitleCardSubtitle(titleCardSubtitleOverride);
    return story;
  }

  private currentEditorialScript(candidate: StoryCandidate, fallbackText: string): string {
    if (candidate.editorialScriptManual && candidate.editorialScriptText?.trim()) {
      return candidate.editorialScriptText.trim();
    }

    return fallbackText;
  }

  private shouldUseOpenAiPrep(candidate: StoryCandidate): boolean {
    if (appConfig.scriptPrepMode === "openai") {
      return true;
    }

    if (appConfig.scriptPrepMode === "balanced") {
      return candidate.state === "approved";
    }

    return false;
  }

  private normalizeEditorialAiHints(hints?: string[]): string[] {
    return unique((hints ?? []).map((hint) => hint.trim()).filter((hint) => hint.length > 0)).slice(0, 8);
  }

  buildEditorialPreview(story: StoryPacket, text: string, hookTitle?: string, hookBody?: string): CandidateScriptPreview {
    const script = this.scriptGenerator.previewFromText(story, "short", text, {
      hookTitle,
      hookBody
    });
    return this.buildScriptPreview(script);
  }

  buildEditorialBeatOutline(story: StoryPacket, preview: CandidateScriptPreview): CandidateBeatPreview[] {
    const script = this.scriptGenerator.fromPreparedPreview(story, "short", preview);
    return this.buildBeatOutline(story, script);
  }

  async improveEditorialScript(
    candidate: StoryCandidate,
    storySeed: StorySeed,
    updates?: {
      title?: string;
      scriptText?: string;
    }
  ): Promise<{
    title: string;
    scriptPreview: CandidateScriptPreview;
    beatOutline: CandidateBeatPreview[];
  }> {
    const title = updates?.title?.trim() || candidate.title;
    const story = this.buildStoryPacket(storySeed, title, candidate.titleCardSubtitle);
    const risk = this.riskFilter.assess(storySeed);
    const research = this.researchGenerator.buildPreview(story, risk.warnings);
    const currentText =
      updates?.scriptText?.trim() ||
      candidate.editorialScriptText?.trim() ||
      candidate.scriptPreview?.text ||
      candidate.summary;
    const improved = await this.scriptGenerator.improve(story, research, "short", currentText);
    const scriptPreview = this.buildScriptPreview(improved);
    const beatOutline = this.buildBeatOutline(story, improved);

    return {
      title,
      scriptPreview,
      beatOutline
    };
  }

  private applyEvidenceMetrics(candidate: StoryCandidate, evidenceBundle?: EvidenceBundle): StoryCandidate {
    if (!evidenceBundle) {
      return candidate;
    }

    const metrics = evidenceBundle.metrics;
    const evidenceBoost = metrics.evidenceBundleStrength;
    const documentationStrengthScore = clamp(Math.round((candidate.documentationStrengthScore ?? 52) * 0.45 + evidenceBoost * 0.55));
    const realVisualAvailabilityScore = clamp(
      Math.round((candidate.realVisualAvailabilityScore ?? 50) * 0.38 + evidenceBoost * 0.26 + metrics.actualCaseCoverageRatio * 36)
    );
    const sourceRichnessScore = clamp(
      Math.round((candidate.sourceRichnessScore ?? 50) * 0.4 + metrics.sourceDiversityCount * 10 + metrics.documentAssetCount * 2.5)
    );
    const caseSpecificityScore = clamp(
      Math.round((candidate.caseSpecificityScore ?? 50) * 0.48 + metrics.actualCaseImageCount * 10 + metrics.officialReportCount * 8)
    );
    const totalScore = clamp(
      Math.round(
        (candidate.totalScore ?? 50) * 0.5 +
          evidenceBoost * 0.24 +
          documentationStrengthScore * 0.08 +
          realVisualAvailabilityScore * 0.08 +
          sourceRichnessScore * 0.05 +
          caseSpecificityScore * 0.05
      )
    );

    const whySelected = unique([
      metrics.actualCaseImageCount > 0 ? `Provider evidence found ${metrics.actualCaseImageCount} actual-case visual${metrics.actualCaseImageCount === 1 ? "" : "s"} for this story.` : undefined,
      metrics.documentAssetCount > 0 ? `Provider evidence found ${metrics.documentAssetCount} document/report item${metrics.documentAssetCount === 1 ? "" : "s"} to support the case narrative.` : undefined,
      metrics.sourceDiversityCount > 1 ? `Evidence bundle spans ${metrics.sourceDiversityCount} distinct real-source providers.` : undefined,
      metrics.rightsClearedAssetCount > 0 ? `${metrics.rightsClearedAssetCount} evidence asset${metrics.rightsClearedAssetCount === 1 ? "" : "s"} arrived with reusable rights or clear source attribution.` : undefined,
      evidenceBundle.summary,
      ...(candidate.whySelected ?? [])
    ]).slice(0, 5);

    return {
      ...candidate,
      documentationStrengthScore,
      realVisualAvailabilityScore,
      sourceRichnessScore,
      caseSpecificityScore,
      providerMatchCount: metrics.providerMatchCount,
      actualCaseImageCount: metrics.actualCaseImageCount,
      documentAssetCount: metrics.documentAssetCount,
      newspaperAssetCount: metrics.newspaperAssetCount,
      officialReportCount: metrics.officialReportCount,
      sourceDiversityCount: metrics.sourceDiversityCount,
      rightsClearedAssetCount: metrics.rightsClearedAssetCount,
      evidenceBundleStrength: metrics.evidenceBundleStrength,
      actualCaseCoverageRatio: metrics.actualCaseCoverageRatio,
      totalScore,
      whySelected,
      evidenceBundle
    };
  }

  async prepareApprovedCandidate(candidate: StoryCandidate, storySeed: StorySeed): Promise<StoryCandidate> {
    const story = this.buildStoryPacket(storySeed, candidate.title, candidate.titleCardSubtitle);
    const evidenceBundle = await this.evidenceBundles.build(storySeed, story);
    const editorialAiImageCount = clampAiImageCount(candidate.editorialAiImageCount);
    const scriptPreview =
      candidate.editorialScriptManual && candidate.editorialScriptText?.trim()
        ? this.buildEditorialPreview(
            story,
            candidate.editorialScriptText.trim(),
            candidate.scriptPreview?.introHookTitle,
            candidate.scriptPreview?.introHookBody
          )
        : candidate.scriptPreview;
    const beatOutline =
      candidate.editorialScriptManual && candidate.editorialScriptText?.trim() && scriptPreview
        ? this.buildEditorialBeatOutline(story, scriptPreview)
        : candidate.beatOutline;
    if (!scriptPreview || !beatOutline) {
      return candidate;
    }

    const needsVisualRebuild =
      !candidate.visualOptions?.length ||
      candidate.visualOptions.every((visual) => !visual.userProvided && !visual.evidenceClassification);
    const visuals =
      !needsVisualRebuild && candidate.visualOptions && candidate.visualOptions.length > 0
        ? candidate.visualOptions
        : await this.buildVisualOptions(candidate.id, story, beatOutline, evidenceBundle);
    const normalizedVisuals = normalizeEditorialVisuals(visuals);
    const editorialAudioPlan = await this.buildAudioPlan(
      story,
      beatOutline,
      candidate.editorialAudioPlan?.selectedMusicLabel,
      candidate.editorialAudioPlan?.selectedMusicKey,
      candidate.editorialAudioPlan?.selectedCueLabels,
      { allowRemoteFetch: true }
    );
    const editorialAiHints = this.normalizeEditorialAiHints(candidate.editorialAiHints);
    const aiImagePlan = this.assetFetcher.buildApprovedAiImagePlan(
      story,
      beatOutline,
      normalizedVisuals,
      editorialAiHints,
      editorialAiImageCount
    );

    return this.applyEvidenceMetrics({
      ...candidate,
      summary: this.buildReviewSummary(this.scriptGenerator.fromPreparedPreview(story, "short", scriptPreview, beatOutline)),
      scriptPreview,
      beatOutline,
      editorialScriptText: this.currentEditorialScript(candidate, scriptPreview.text),
      visualOptions: normalizedVisuals,
      editorialAudioPlan,
      editorialAiHints,
      editorialAiImageCount,
      aiImagePlan,
      updatedAt: new Date().toISOString()
    }, evidenceBundle);
  }

  async buildManualAudioPlan(storySeed: StorySeed, title: string): Promise<CandidateAudioPlan> {
    const story = this.buildStoryPacket(storySeed, title);
    return await this.buildAudioPlan(
      story,
      [],
      undefined,
      undefined,
      [],
      { allowRemoteFetch: false, buildMusicPreviews: false }
    );
  }

  async applyManualEditorialChanges(
    candidate: StoryCandidate,
    storySeed: StorySeed,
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
    const nextTitle = updates.title?.trim() || candidate.title || "Untitled Manual Project";
    const nextTitleCardSubtitle =
      updates.titleCardSubtitle !== undefined
        ? normalizeTitleCardSubtitle(updates.titleCardSubtitle)
        : normalizeTitleCardSubtitle(candidate.titleCardSubtitle);
    const titleCardSubtitleWasUpdated = updates.titleCardSubtitle !== undefined;
    const nextScriptText = updates.scriptText !== undefined ? updates.scriptText.trim() : candidate.editorialScriptText?.trim() ?? "";
    const summarySentences = nextScriptText
      .split(/(?<=[.!?])\s+/)
      .map((line) => line.trim())
      .filter(Boolean);
    const manualSummary =
      summarySentences.length > 0
        ? this.buildReviewSummary(
            this.scriptGenerator.previewFromText(this.buildStoryPacket(storySeed, nextTitle, nextTitleCardSubtitle), "short", nextScriptText)
          )
        : "Manual project. Add your script and imported visuals, then generate from the Editor Stage.";
    const nextStorySeed: StorySeed = {
      ...storySeed,
      title: nextTitle,
      hook: summarySentences[0] ?? "Manual project built from user-provided script and visuals.",
      overview: nextScriptText ? manualSummary : "Manual project built from user-provided script and visuals.",
      keyFacts: summarySentences.slice(0, 5),
      notableMoments: summarySentences.slice(5, 9),
      visualQueries: unique([nextTitle, ...summarySentences.slice(0, 3), ...(storySeed.visualQueries ?? [])]).slice(0, 8),
      sourceHints: unique([nextTitle, ...(storySeed.sourceHints ?? [])]).slice(0, 8)
    };
    const story = this.buildStoryPacket(nextStorySeed, nextTitle, nextTitleCardSubtitle);
    const preview = nextScriptText
      ? this.buildEditorialPreview(
          story,
          nextScriptText,
          candidate.scriptPreview?.introHookTitle,
          titleCardSubtitleWasUpdated ? nextTitleCardSubtitle : nextTitleCardSubtitle ?? candidate.scriptPreview?.introHookBody
        )
      : undefined;
    const beatOutline = preview ? this.buildEditorialBeatOutline(story, preview) : [];
    const visualOptions = normalizeEditorialVisuals(candidate.visualOptions ?? []);
    const editorialAiHints = this.normalizeEditorialAiHints(updates.editorialAiHints ?? candidate.editorialAiHints);
    const editorialAiImageCount = clampAiImageCount(updates.editorialAiImageCount ?? candidate.editorialAiImageCount);
    const editorialAudioPlan = await this.buildAudioPlan(
      story,
      beatOutline,
      updates.selectedMusicLabel ?? candidate.editorialAudioPlan?.selectedMusicLabel,
      updates.selectedMusicKey ?? candidate.editorialAudioPlan?.selectedMusicKey,
      updates.selectedCueLabels ?? candidate.editorialAudioPlan?.selectedCueLabels,
      { allowRemoteFetch: false, buildMusicPreviews: false }
    );
    const aiImagePlan =
      preview && beatOutline.length > 0
        ? this.assetFetcher.buildApprovedAiImagePlan(story, beatOutline, visualOptions, editorialAiHints, editorialAiImageCount)
        : candidate.aiImagePlan;
    const enabledVisualCount = visualOptions.filter((visual) => visual.enabled !== false).length;
    const readyForGeneration = Boolean(nextTitle.trim() && nextScriptText.trim() && enabledVisualCount > 0);

    return {
      ...candidate,
      storySeed: nextStorySeed,
      title: nextTitle,
      titleCardSubtitle: nextTitleCardSubtitle,
      hook: nextStorySeed.hook,
      summary: preview ? this.buildReviewSummary(this.scriptGenerator.fromPreparedPreview(story, "short", preview, beatOutline)) : manualSummary,
      location: nextStorySeed.location,
      era: nextStorySeed.era,
      tags: story.tags,
      sourceOrigin: "Manual project",
      sourceFamily: "manual",
      storyType: "manual editorial project",
      scriptPreview: preview,
      beatOutline,
      editorialScriptText: nextScriptText,
      editorialScriptManual: true,
      editorialTitleManual: true,
      visualOptions,
      editorialAudioPlan,
      editorialAiHints,
      editorialAiImageCount,
      includeSubscribeOverlay: updates.includeSubscribeOverlay ?? candidate.includeSubscribeOverlay ?? true,
      aiImagePlan,
      readyForGeneration,
      prepStatus: readyForGeneration ? "ready" : "needs-review",
      prepNotes: readyForGeneration
        ? ["Manual project has a script and at least one enabled visual."]
        : ["Manual project needs a script and at least one enabled visual before generation."],
      updatedAt: new Date().toISOString()
    };
  }

  async applyEditorialChanges(
    candidate: StoryCandidate,
    storySeed: StorySeed,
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
    const nextTitle = updates.title?.trim() || candidate.title;
    const nextTitleCardSubtitle =
      updates.titleCardSubtitle !== undefined
        ? normalizeTitleCardSubtitle(updates.titleCardSubtitle)
        : normalizeTitleCardSubtitle(candidate.titleCardSubtitle);
    const titleCardSubtitleWasUpdated = updates.titleCardSubtitle !== undefined;
    const story = this.buildStoryPacket(storySeed, nextTitle, nextTitleCardSubtitle);
    const evidenceBundle = await this.evidenceBundles.build(storySeed, story);
    const nextScriptText = updates.scriptText?.trim() || candidate.editorialScriptText || candidate.scriptPreview?.text || candidate.summary;
    const preview = this.buildEditorialPreview(
      story,
      nextScriptText,
      candidate.scriptPreview?.introHookTitle,
      titleCardSubtitleWasUpdated ? nextTitleCardSubtitle : nextTitleCardSubtitle ?? candidate.scriptPreview?.introHookBody
    );
    const beatOutline = this.buildEditorialBeatOutline(story, preview);
    const previousVisuals = candidate.visualOptions ?? [];
    const previousVisualsByPath = new Map(previousVisuals.map((visual) => [visual.remoteUrl || visual.localPath, visual]));
    const shouldRebuildVisuals =
      previousVisuals.length === 0 ||
      previousVisuals.every((visual) => !visual.userProvided && !visual.evidenceClassification);
    const rebuiltVisuals =
      !shouldRebuildVisuals && previousVisuals.length > 0
        ? previousVisuals
        : await this.buildVisualOptions(candidate.id, story, beatOutline, evidenceBundle);
    const visualOptions = normalizeEditorialVisuals(rebuiltVisuals.map((visual) => {
      const existing = previousVisualsByPath.get(visual.remoteUrl || visual.localPath);
      return existing
        ? {
            ...visual,
            enabled: existing.enabled,
            allowRepeat: existing.allowRepeat ?? false,
            requiredUse: existing.requiredUse ?? existing.enabled,
            selectedByEditor: existing.selectedByEditor ?? existing.enabled,
            sortOrder: existing.sortOrder ?? visual.sortOrder,
            mediaKind: existing.mediaKind ?? visual.mediaKind ?? "image",
            editorialDescription: existing.editorialDescription,
            placementHint: existing.placementHint,
            userProvided: existing.userProvided,
            previewReason: existing.previewReason ?? visual.previewReason
          }
        : visual;
    }));
    const editorialAiHints = this.normalizeEditorialAiHints(updates.editorialAiHints ?? candidate.editorialAiHints);
    const editorialAiImageCount = clampAiImageCount(updates.editorialAiImageCount ?? candidate.editorialAiImageCount);
    const editorialAudioPlan = await this.buildAudioPlan(
      story,
      beatOutline,
      updates.selectedMusicLabel ?? candidate.editorialAudioPlan?.selectedMusicLabel,
      updates.selectedMusicKey ?? candidate.editorialAudioPlan?.selectedMusicKey,
      updates.selectedCueLabels ?? candidate.editorialAudioPlan?.selectedCueLabels,
      { allowRemoteFetch: true }
    );
    const aiImagePlan = this.assetFetcher.buildApprovedAiImagePlan(
      story,
      beatOutline,
      visualOptions,
      editorialAiHints,
      editorialAiImageCount
    );

    return this.applyEvidenceMetrics({
      ...candidate,
      title: nextTitle,
      titleCardSubtitle: nextTitleCardSubtitle,
      editorialTitleManual: updates.title !== undefined ? updates.title.trim() !== storySeed.title.trim() : candidate.editorialTitleManual ?? false,
      summary: this.buildReviewSummary(this.scriptGenerator.fromPreparedPreview(story, "short", preview, beatOutline)),
      scriptPreview: preview,
      beatOutline,
      editorialScriptText: nextScriptText,
      editorialScriptManual: updates.scriptText !== undefined ? true : candidate.editorialScriptManual ?? false,
      visualOptions,
      editorialAudioPlan,
      editorialAiHints,
      editorialAiImageCount,
      includeSubscribeOverlay: updates.includeSubscribeOverlay ?? candidate.includeSubscribeOverlay ?? true,
      aiImagePlan,
      readyForGeneration: preview.overallScore >= 68,
      prepStatus: preview.overallScore >= 68 ? "ready" : "needs-review",
      prepNotes: unique([
        ...(candidate.prepNotes ?? []).filter((note) => !/^Script preview passed|^Prep quality is below/.test(note)),
        ...(preview.weakLineFlags.slice(0, 3) ?? []),
        preview.overallScore >= 68 ? "Script preview passed the prep threshold for manual review." : "Prep quality is below the preferred generation threshold."
      ]),
      updatedAt: new Date().toISOString()
    }, evidenceBundle);
  }

  async refreshApprovedVisualPlan(candidate: StoryCandidate, storySeed: StorySeed): Promise<StoryCandidate> {
    const story = this.buildStoryPacket(storySeed, candidate.title, candidate.titleCardSubtitle);
    const scriptPreview =
      candidate.editorialScriptManual && candidate.editorialScriptText?.trim()
        ? this.buildEditorialPreview(
            story,
            candidate.editorialScriptText.trim(),
            candidate.scriptPreview?.introHookTitle,
            candidate.scriptPreview?.introHookBody
          )
        : candidate.scriptPreview;
    const beatOutline =
      candidate.editorialScriptManual && candidate.editorialScriptText?.trim() && scriptPreview
        ? this.buildEditorialBeatOutline(story, scriptPreview)
        : candidate.beatOutline;
    if (!scriptPreview || !beatOutline) {
      return candidate;
    }

    const visuals = normalizeEditorialVisuals(candidate.visualOptions ?? []);
    const editorialAiHints = this.normalizeEditorialAiHints(candidate.editorialAiHints);
    const editorialAiImageCount = clampAiImageCount(candidate.editorialAiImageCount);
    const aiImagePlan = this.assetFetcher.buildApprovedAiImagePlan(
      story,
      beatOutline,
      visuals,
      editorialAiHints,
      editorialAiImageCount
    );

    return {
      ...candidate,
      summary: this.buildReviewSummary(this.scriptGenerator.fromPreparedPreview(story, "short", scriptPreview, beatOutline)),
      scriptPreview,
      beatOutline,
      visualOptions: visuals,
      editorialAiHints,
      editorialAiImageCount,
      aiImagePlan,
      updatedAt: new Date().toISOString()
    };
  }

  async prepare(
    candidate: StoryCandidate,
    storySeed: StorySeed,
    options?: {
      preparedAt?: string;
      prepBatchId?: string;
      forceEvidenceRefresh?: boolean;
    }
  ): Promise<StoryCandidate> {
    const story = this.buildStoryPacket(storySeed, candidate.title, candidate.titleCardSubtitle);
    const evidenceBundle = await this.evidenceBundles.build(storySeed, story, {
      forceRefresh: options?.forceEvidenceRefresh
    });
    const editorialAiImageCount = clampAiImageCount(candidate.editorialAiImageCount);
    const risk = this.riskFilter.assess(storySeed);
    const research = this.researchGenerator.buildPreview(story, risk.warnings);
    const generatedScript = await this.scriptGenerator.preview(story, research, "short", {
      allowOpenAi: this.shouldUseOpenAiPrep(candidate)
    });
    const profile = deriveStoryProfile(storySeed);
    const script =
      candidate.editorialScriptManual && candidate.editorialScriptText?.trim()
        ? this.buildEditorialPreview(
            story,
            candidate.editorialScriptText.trim(),
            candidate.scriptPreview?.introHookTitle ?? generatedScript.introHookTitle,
            candidate.scriptPreview?.introHookBody ?? generatedScript.introHookBody
          )
        : this.buildScriptPreview(generatedScript);
    const beatOutline =
      candidate.editorialScriptManual && candidate.editorialScriptText?.trim()
        ? this.buildEditorialBeatOutline(story, script)
        : this.buildBeatOutline(story, generatedScript);
    const readyForGeneration = risk.approved && script.overallScore >= 68;
    const sourceOrigin = story.sourceList[0]?.title ?? story.packId ?? "Local curated story pack";
    const sourceFamily = story.sourceList[0]?.publisher ?? story.sourceList[0]?.type ?? "local";
    const prepNotes = unique([
      ...risk.warnings,
      ...script.weakLineFlags.slice(0, 3),
      readyForGeneration ? "Script preview passed the prep threshold for manual review." : "Prep quality is below the preferred generation threshold."
    ]);
    const summarySource =
      candidate.editorialScriptManual && candidate.editorialScriptText?.trim()
        ? this.scriptGenerator.fromPreparedPreview(story, "short", script, beatOutline)
        : generatedScript;
    const normalizedVisualOptions = candidate.visualOptions ? normalizeEditorialVisuals(candidate.visualOptions) : candidate.visualOptions;
    const normalizedEditorialAiHints = this.normalizeEditorialAiHints(candidate.editorialAiHints);

    return this.applyEvidenceMetrics({
      ...candidate,
      summary: this.buildReviewSummary(summarySource),
      packId: profile.packId,
      sourceOrigin,
      sourceFamily,
      storyType: storyTypeFor(story),
      prepMode: "prep",
      prepStatus: readyForGeneration ? "ready" : "needs-review",
      prepVersion: CANDIDATE_PREP_VERSION,
      preparedAt: options?.preparedAt ?? new Date().toISOString(),
      prepBatchId: options?.prepBatchId,
      readyForGeneration,
      scriptPreview: script,
      beatOutline,
      prepNotes,
      editorialScriptText: this.currentEditorialScript(candidate, script.text),
      editorialScriptManual: candidate.editorialScriptManual ?? false,
      editorialTitleManual: candidate.editorialTitleManual ?? false,
      visualOptions: normalizedVisualOptions,
      editorialAiHints: normalizedEditorialAiHints,
      editorialAiImageCount,
      aiImagePlan:
        normalizedVisualOptions && normalizedVisualOptions.length > 0
          ? this.assetFetcher.buildApprovedAiImagePlan(
              story,
              beatOutline,
              normalizedVisualOptions,
              normalizedEditorialAiHints,
              editorialAiImageCount
            )
          : candidate.aiImagePlan,
      editorialAudioPlan: await this.buildAudioPlan(
        story,
        beatOutline,
        candidate.editorialAudioPlan?.selectedMusicLabel,
        candidate.editorialAudioPlan?.selectedMusicKey,
        candidate.editorialAudioPlan?.selectedCueLabels,
        { allowRemoteFetch: candidate.state === "approved" }
      )
    }, evidenceBundle);
  }
}
