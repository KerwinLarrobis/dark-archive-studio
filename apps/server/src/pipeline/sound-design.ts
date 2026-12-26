import { createHash } from "node:crypto";
import { readdir, rename, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import type {
  AudioAssetSource,
  AudioLevelStats,
  CandidateAudioPlan,
  MusicMoodId,
  NarrationArtifact,
  ReferenceCueChoice,
  ReferenceTrackChoice,
  ReferenceVideoManifest,
  RunMode,
  Scene,
  ScriptArtifact,
  SoundCue,
  SoundDesignArtifact,
  StoryPacket,
  VariantKind
} from "@dark-archive/shared";
import { appConfig } from "../config.js";
import { AudioProviderRegistry } from "../providers/audio-provider-registry.js";
import type { AudioCandidate } from "../providers/audio-provider-types.js";
import { analyzeAudioDifference, analyzeAudioVolume, runFfmpeg } from "../utils/ffmpeg.js";
import { ensureDir, fromRepoRelative, toRepoRelative } from "../utils/fs-utils.js";
import { sanitizeFilename } from "../utils/text-utils.js";

const audioExtensions = new Set([".wav", ".mp3", ".aac", ".m4a", ".flac", ".ogg", ".oga"]);
const weakAudioPlaceholderPattern = /\b(thorsten|tts|synth|sine|tone|demo|test|placeholder|sweep|beep)\b/i;
const semanticCueRejectPattern = /\b(musical training|understanding voiced|whispered speech|speech in noise|speech recording|lecture|tutorial|example sentence|voice test|test tone|tone generator|placeholder|spoken-word|spoken word|podcast)\b/i;
const cueSpecificRejectPatterns: Partial<Record<string, RegExp[]>> = {
  whisper: [/\b(voiced|speech|training|musical|lecture|tutorial|example)\b/i],
  paper: [/\b(camera|shot sound|shutter)\b/i],
  camera: [/\b(paper|letter|archive handling)\b/i],
  static: [/\b(lecture|speech|podcast|voice)\b/i],
  stinger: [/\b(speech|lecture|podcast|whisper)\b/i]
};

const keywordMap: Record<string, string[]> = {
  gunshot: ["shot", "gunshot", "rifle", "pistol", "fired"],
  thunder: ["storm", "thunder", "lightning"],
  bell: ["bell", "church", "tower"],
  creak: ["door", "house", "hallway", "prison", "wood", "rectory", "gate", "ward", "corridor", "stair", "hinge"],
  train: ["train", "rail", "depot"],
  wind: ["wind", "woods", "night", "outdoor", "empty", "ghost town", "pines", "forest"],
  "desert-wind": ["desert", "ghost town", "empty street", "abandoned"],
  paper: ["paper", "newspaper", "archive", "clipping", "letter", "letters", "mail", "envelope", "apology", "file", "document", "report", "evidence"],
  footsteps: ["walk", "walking", "hall", "corridor", "road", "path", "stairs", "followed", "descending", "approached", "crossed"],
  whisper: ["whisper", "voice", "answered", "watched", "heard", "called", "accused", "said"],
  stinger: ["curse", "devil", "demon", "witch", "noticed", "watched", "creature", "warning", "figure", "body", "found dead", "mask", "photograph", "radio room", "distress"],
  howl: ["wolf", "beast", "woods", "night", "creature", "scream"],
  scream: ["scream", "screamed", "shriek", "shrieking"],
  static: ["static", "radio", "transmission", "recording", "bunker", "military", "base", "operator", "distress", "message", "signal"],
  camera: ["photo", "photograph", "camera", "portrait", "image", "snapshot", "film"],
  drip: ["drip", "water", "well", "basement", "cellar", "tunnel"],
  chain: ["chain", "cell", "prison", "fort", "asylum", "iron", "gate", "rattle", "metal", "clasp"],
  doll: ["doll", "music box", "toy", "nursery"]
};

const cueDurations: Record<string, number> = {
  gunshot: 0.65,
  thunder: 1.9,
  bell: 1.8,
  creak: 1.4,
  train: 1.9,
  wind: 1.8,
  "desert-wind": 1.8,
  paper: 0.95,
  footsteps: 1.4,
  whisper: 1.15,
  stinger: 0.85,
  howl: 1.45,
  scream: 1.2,
  static: 0.75,
  camera: 0.35,
  drip: 0.75,
  chain: 1.1,
  doll: 1.75
};

const cuePriorityMap: Record<string, number> = {
  doll: 12,
  whisper: 11,
  stinger: 10,
  thunder: 9,
  gunshot: 9,
  chain: 8,
  creak: 8,
  static: 8,
  footsteps: 7,
  bell: 7,
  camera: 6,
  wind: 5,
  "desert-wind": 5,
  paper: 6,
  drip: 4
};

const cueGainMap: Record<string, number> = {
  gunshot: 1.34,
  thunder: 1.3,
  bell: 1.2,
  creak: 1.32,
  train: 1.05,
  wind: 1.2,
  "desert-wind": 1.22,
  paper: 1.3,
  footsteps: 1.32,
  whisper: 1.28,
  stinger: 1.42,
  howl: 1.08,
  scream: 1.24,
  static: 1.3,
  camera: 1.24,
  drip: 1.08,
  chain: 1.3,
  doll: 1.28
};

const cueMaxUses: Record<string, number> = {
  stinger: 7,
  wind: 5,
  "desert-wind": 5,
  footsteps: 6,
  whisper: 4,
  doll: 1,
  creak: 6,
  chain: 5,
  static: 5,
  thunder: 1,
  bell: 2,
  camera: 5,
  paper: 6,
  gunshot: 1,
  train: 1,
  howl: 1,
  scream: 1,
  drip: 1
};

const musicRoleHints = ["music", "underscore", "score", "bed", "theme", "ambient", "cinematic", "suspense", "horror"];
const ambienceRoleHints = ["ambience", "ambient", "atmo", "room", "drone", "hum", "wind", "forest", "bells", "roomtone"];
const cueRoleHints = ["sfx", "cue", "fx", "hit", "sound"];
const darkMusicTokens = ["dark", "night", "suspense", "tense", "horror", "haunt", "ghost", "fear", "funeral", "macabre", "ritual", "ominous", "dread", "creepy", "mystery"];
const brightMusicPenaltyTokens = ["happy", "joy", "jolly", "upbeat", "playful", "fun", "whimsical", "adventure", "heroic", "uplifting", "summer", "dance", "celebration", "cheerful", "lighthearted", "comic", "ukulele"];
const syntheticPenaltyTokens = ["tts", "voice test", "tone", "sine", "synth", "beep", "demo", "sweep", "computer-generated", "transcribed", "midi"];
const moodMusicTokens: Record<MusicMoodId, string[]> = {
  "haunted-ghostly": ["ghost", "haunt", "macabre", "funeral", "mourning", "apparition"],
  "demonic-ritual": ["ritual", "toccata", "fugue", "obliteration", "bald mountain", "infernal", "demonic"],
  "abandoned-lonely": ["lonely", "funeral", "empty", "hollow", "desolate", "dark walk"],
  "woods-night": ["night", "woods", "dark walk", "shadow", "forest", "bald mountain"],
  "folk-horror": ["ritual", "folk", "night", "funeral", "macabre", "bald mountain"],
  "mystery-investigation": ["dark", "mystery", "investigation", "walk", "suspense", "funeral"],
  "sacred-dread": ["toccata", "fugue", "requiem", "funeral", "bells", "ritual", "choral"],
  "desert-ruin": ["funeral", "desolate", "dark walk", "empty", "hollow", "ruin"]
};

type MixAttemptSettings = SoundDesignArtifact["settings"];
const audioSelectionKey = (choice: { selectionKey?: string; source?: string; localPath?: string; label: string }): string =>
  choice.selectionKey ??
  [choice.source, choice.localPath?.replace(/\\/g, "/").toLowerCase(), choice.label.toLowerCase().replace(/\s+/g, " ").trim()]
    .filter(Boolean)
    .join("::");

interface RemoteSearchSpec {
  query: string;
  titlePattern?: RegExp;
  rejectPattern?: RegExp;
  startSeconds?: number;
}

interface CueSelectionDiagnostic {
  label: string;
  reason: string;
  source?: AudioAssetSource;
  candidatePath?: string;
}

const compilePattern = (value?: string): RegExp | undefined => {
  if (!value?.trim()) {
    return undefined;
  }

  try {
    return new RegExp(value, "i");
  } catch {
    return undefined;
  }
};

const remoteMusicCatalog: Record<MusicMoodId, RemoteSearchSpec[]> = {
  "haunted-ghostly": [
    { query: "dark ambient drone music", rejectPattern: /upbeat|epic trailer|heroic/i, startSeconds: 0 },
    { query: "Danse Macabre audio", titlePattern: /Danse Macabre/i, startSeconds: 18 },
    { query: "Dark Walk ISRC USUAN1100468", titlePattern: /Dark Walk/i, startSeconds: 8 },
    { query: "Music for Funeral Home Part 11", titlePattern: /Funeral Home/i, startSeconds: 4 },
    { query: "Funeral March for Brass", titlePattern: /Funeral March/i, startSeconds: 4 },
    { query: "Funeral March of a Marionette", titlePattern: /Funeral March of a Marionette|Marionette/i, startSeconds: 12 },
    { query: "Gnossienne No. 1", titlePattern: /Gnossienne/i, startSeconds: 10 },
    { query: "Night on Bald Mountain audio", titlePattern: /Bald Mountain|St. John/i, startSeconds: 12 }
  ],
  "demonic-ritual": [
    { query: "ritual dark ambient drone", rejectPattern: /upbeat|epic trailer|heroic/i, startSeconds: 0 },
    { query: "Toccata and Fugue in D Minor", titlePattern: /Toccata and Fugue/i, startSeconds: 6 },
    { query: "Rites ISRC USUAN1100722", titlePattern: /Rites/i, startSeconds: 2 },
    { query: "Obliteration ISRC USUAN1700042", titlePattern: /Obliteration/i, startSeconds: 2 },
    { query: "Funeral March of a Marionette", titlePattern: /Funeral March of a Marionette|Marionette/i, startSeconds: 12 },
    { query: "Night on Bald Mountain audio", titlePattern: /Bald Mountain|St. John/i, startSeconds: 12 }
  ],
  "abandoned-lonely": [
    { query: "empty room dark ambient drone", rejectPattern: /upbeat|heroic|comic/i, startSeconds: 0 },
    { query: "Dark Walk ISRC USUAN1100468", titlePattern: /Dark Walk/i, startSeconds: 8 },
    { query: "Music for Funeral Home Part 11", titlePattern: /Funeral Home/i, startSeconds: 4 },
    { query: "Funeral March for Brass", titlePattern: /Funeral March/i, startSeconds: 2 },
    { query: "Gnossienne No. 1", titlePattern: /Gnossienne/i, startSeconds: 10 },
    { query: "Danse Macabre audio", titlePattern: /Danse Macabre/i, startSeconds: 20 }
  ],
  "woods-night": [
    { query: "dark forest ambient drone", rejectPattern: /upbeat|heroic|trailer/i, startSeconds: 0 },
    { query: "Dark Walk ISRC USUAN1100468", titlePattern: /Dark Walk/i, startSeconds: 8 },
    { query: "Rites ISRC USUAN1100722", titlePattern: /Rites/i, startSeconds: 2 },
    { query: "Funeral March of a Marionette", titlePattern: /Funeral March of a Marionette|Marionette/i, startSeconds: 12 },
    { query: "Danse Macabre audio", titlePattern: /Danse Macabre/i, startSeconds: 22 },
    { query: "Night on Bald Mountain audio", titlePattern: /Bald Mountain|St. John/i, startSeconds: 12 }
  ],
  "folk-horror": [
    { query: "dark ritual folk ambient", rejectPattern: /upbeat|heroic|dance/i, startSeconds: 0 },
    { query: "Rites ISRC USUAN1100722", titlePattern: /Rites/i, startSeconds: 2 },
    { query: "Dark Walk ISRC USUAN1100468", titlePattern: /Dark Walk/i, startSeconds: 8 },
    { query: "Gnossienne No. 1", titlePattern: /Gnossienne/i, startSeconds: 10 },
    { query: "Danse Macabre audio", titlePattern: /Danse Macabre/i, startSeconds: 22 },
    { query: "Funeral March for Brass", titlePattern: /Funeral March/i, startSeconds: 4 }
  ],
  "mystery-investigation": [
    { query: "dark investigation ambient drone", rejectPattern: /upbeat|heroic|comic/i, startSeconds: 0 },
    { query: "Dark Walk ISRC USUAN1100468", titlePattern: /Dark Walk/i, startSeconds: 8 },
    { query: "Music for Funeral Home Part 11", titlePattern: /Funeral Home/i, startSeconds: 4 },
    { query: "Danse Macabre audio", titlePattern: /Danse Macabre/i, startSeconds: 20 },
    { query: "Funeral March for Brass", titlePattern: /Funeral March/i, startSeconds: 3 },
    { query: "Funeral March of a Marionette", titlePattern: /Funeral March of a Marionette|Marionette/i, startSeconds: 12 },
    { query: "Gnossienne No. 1", titlePattern: /Gnossienne/i, startSeconds: 10 }
  ],
  "sacred-dread": [
    { query: "church drone dark ambient", rejectPattern: /upbeat|heroic|epic trailer/i, startSeconds: 0 },
    { query: "Toccata and Fugue in D Minor", titlePattern: /Toccata and Fugue/i, startSeconds: 6 },
    { query: "Rites ISRC USUAN1100722", titlePattern: /Rites/i, startSeconds: 2 },
    { query: "Funeral March for Brass", titlePattern: /Funeral March/i, startSeconds: 2 },
    { query: "Funeral March of a Marionette", titlePattern: /Funeral March of a Marionette|Marionette/i, startSeconds: 12 },
    { query: "Night on Bald Mountain audio", titlePattern: /Bald Mountain|St. John/i, startSeconds: 12 }
  ],
  "desert-ruin": [
    { query: "lonely wind drone ambient", rejectPattern: /upbeat|heroic|comic/i, startSeconds: 0 },
    { query: "Dark Walk ISRC USUAN1100468", titlePattern: /Dark Walk/i, startSeconds: 8 },
    { query: "Music for Funeral Home Part 11", titlePattern: /Funeral Home/i, startSeconds: 4 },
    { query: "Funeral March for Brass", titlePattern: /Funeral March/i, startSeconds: 3 },
    { query: "Gnossienne No. 1", titlePattern: /Gnossienne/i, startSeconds: 10 },
    { query: "Danse Macabre audio", titlePattern: /Danse Macabre/i, startSeconds: 24 }
  ]
};

const remoteAmbienceCatalog: Record<MusicMoodId, RemoteSearchSpec[]> = {
  "haunted-ghostly": [{ query: "Wind sounds 2020-05-10 1625", titlePattern: /Wind sounds/i }],
  "demonic-ritual": [{ query: "church bells leverkusen 2007", titlePattern: /Church bells/i }],
  "abandoned-lonely": [{ query: "Wind sounds 2020-05-10 1625", titlePattern: /Wind sounds/i }],
  "woods-night": [{ query: "Sound of wind through Singing Ringing Tree", titlePattern: /wind/i }],
  "folk-horror": [{ query: "Sound of wind through Singing Ringing Tree", titlePattern: /wind/i }],
  "mystery-investigation": [{ query: "Wind sounds 2020-05-10 1625", titlePattern: /Wind sounds/i }],
  "sacred-dread": [{ query: "church bells leverkusen 2007", titlePattern: /Church bells/i }],
  "desert-ruin": [{ query: "Wind sounds 2020-05-10 1625", titlePattern: /Wind sounds/i }]
};

const remoteCueCatalog: Partial<Record<string, RemoteSearchSpec[]>> = {
  bell: [{ query: "Church bells - Leverkusen, 2007.oga", titlePattern: /Church bells|bell/i }],
  thunder: [{ query: "Nosferatu thunderclap Richard Humphries", titlePattern: /thunder/i }],
  creak: [
    { query: "Door handle creaking.ogg", titlePattern: /Door handle creaking|Door creak/i },
    { query: "LL-Q1860 door creaks wav", titlePattern: /Door creak|Door handle creaking/i }
  ],
  wind: [{ query: "Wind sounds 2020-05-10 1625", titlePattern: /Wind sounds/i }],
  "desert-wind": [{ query: "Wind sounds 2020-05-10 1625", titlePattern: /Wind sounds/i }],
  footsteps: [
    { query: "footsteps wood floor sound", titlePattern: /footsteps|steps/i },
    { query: "walking wooden floor wav", titlePattern: /footsteps|walking/i },
    { query: "walking on wood sound effect", titlePattern: /walk|step|wood/i },
    { query: "boot footsteps corridor sound", titlePattern: /footsteps|steps|corridor|hall/i },
    { query: "boot steps hallway sound", titlePattern: /footsteps|steps|hall|corridor|boot/i }
  ],
  chain: [
    { query: "Rusty metal door clasp.ogg", titlePattern: /rusty metal door clasp|metal clasp|chain|metal/i },
    { query: "Rusty metal door clasp 02.ogg", titlePattern: /rusty metal door clasp|metal clasp|chain|metal/i },
    { query: "chain rattle sound", titlePattern: /chain|rattle|metal/i }
  ],
  static: [
    { query: "Radiostatictstorm.wav", titlePattern: /radiostatictstorm|radio|static/i },
    { query: "radio static sound effect", titlePattern: /static|radio/i },
    { query: "shortwave radio noise", titlePattern: /radio|static/i },
    { query: "military radio burst sound", titlePattern: /radio|burst|static|military/i },
    { query: "Radiostatictstorm wav", titlePattern: /radio|static/i },
    { query: "radio transmission static effect", titlePattern: /radio|transmission|static/i }
  ],
  camera: [
    { query: "Holga shuttersound.ogg", titlePattern: /Holga shutter|shuttersound|shutter/i },
    { query: "D7100 shot sound at Continous High", titlePattern: /shot sound|camera/i },
    { query: "camera shutter sound effect", titlePattern: /camera|shutter/i }
  ],
  paper: [
    { query: "Book paper pages assorted.ogg", titlePattern: /paper|pages|letter/i },
    { query: "paper rustle sound effect", titlePattern: /paper|rustle|letter/i },
    { query: "letter opening sound effect", titlePattern: /letter|paper|envelope/i },
    { query: "page turn sound effect", titlePattern: /page|paper|letter/i },
    { query: "envelope paper rustle archive", titlePattern: /paper|letter|envelope|archive/i },
    { query: "archival paper handling sound", titlePattern: /paper|archive|letter|page/i }
  ],
  doll: [
    { query: "Music box notes 13.ogg", titlePattern: /Music box/i },
    { query: "creepy music box sound effect", titlePattern: /music box/i, rejectPattern: /synth|demo|test/i },
    { query: "music box melody sound", titlePattern: /music box/i, rejectPattern: /synth|demo|test/i }
  ],
    whisper: [
      { query: "stage whisper sound effect", titlePattern: /whisper/i, rejectPattern: /tts|thorsten|synthetic|test/i },
      { query: "quiet whisper recording", titlePattern: /whisper/i, rejectPattern: /tts|thorsten|synthetic|test/i }
    ],
  scream: [
    { query: "Scream-c.wav", titlePattern: /scream-c|scream|shriek/i, rejectPattern: /tts|synthetic|test/i },
    { query: "woman scream sound effect", titlePattern: /scream/i, rejectPattern: /tts|synthetic|test/i },
    { query: "distant scream sound effect", titlePattern: /scream|shriek/i, rejectPattern: /tts|synthetic|test/i },
    { query: "shriek sound effect", titlePattern: /scream|shriek/i, rejectPattern: /tts|synthetic|test/i }
  ],
  gunshot: [
    { query: "9 mm gunshot-mike-koenig-123.wav", titlePattern: /9 mm gunshot|gunshots 8|shot|gun/i },
    { query: "Gunshots 8.ogg", titlePattern: /gunshots 8|shot|gun/i },
    { query: "pistol shot sound effect", titlePattern: /shot|gun/i }
  ],
  drip: [{ query: "water drip sound effect", titlePattern: /drip|water/i }],
  stinger: [
    { query: "Nosferatu thunderclap Richard Humphries", titlePattern: /thunder/i, startSeconds: 0.2 },
    { query: "metal impact sound effect", titlePattern: /impact|metal|slam/i }
  ]
};

const readAudioFiles = async (directory: string): Promise<string[]> => {
  try {
    const entries = await readdir(directory, { withFileTypes: true });
    const files = await Promise.all(
      entries.map(async (entry) => {
        const absolutePath = path.join(directory, entry.name);
        if (entry.isDirectory()) {
          return await readAudioFiles(absolutePath);
        }

        return entry.isFile() && audioExtensions.has(path.extname(entry.name).toLowerCase()) ? [absolutePath] : [];
      })
    );

    return files.flat();
  } catch {
    return [];
  }
};

const normalizeAudioPath = (filePath: string): string => filePath.replace(/\\/g, "/").toLowerCase();
const isLocalCuratedAudio = (filePath: string): boolean => {
  const normalized = normalizeAudioPath(filePath);
  return normalized.startsWith(normalizeAudioPath(appConfig.musicDir)) || normalized.startsWith(normalizeAudioPath(appConfig.sfxDir));
};
const isRemoteCachedAudio = (filePath: string): boolean => normalizeAudioPath(filePath).startsWith(normalizeAudioPath(appConfig.remoteAudioCacheDir));

const pickMatchingFile = (files: string[], labels: string[], roleHints: string[] = []): string | undefined =>
  [...files]
    .map((file) => {
      const title = path.basename(file).toLowerCase();
      const directMatchScore =
        labels.reduce((score, label) => score + (title.includes(label.toLowerCase()) ? 4 : 0), 0) +
        roleHints.reduce((score, label) => score + (title.includes(label.toLowerCase()) ? 5 : 0), 0);
      return {
        file,
        score:
          directMatchScore <= 0
            ? Number.NEGATIVE_INFINITY
            : directMatchScore +
              (isLocalCuratedAudio(file) ? 28 : 0) +
              (isRemoteCachedAudio(file) ? 10 : 0) -
              (weakAudioPlaceholderPattern.test(title) ? 28 : 0)
      };
    })
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score)[0]?.file;

const countTokenHits = (text: string, tokens: string[]): number => tokens.reduce((score, token) => score + (text.includes(token) ? 1 : 0), 0);

const musicSuitabilityScore = (title: string, mood: MusicMoodId): number => {
  const lowered = title.toLowerCase();
  return (
    countTokenHits(lowered, darkMusicTokens) * 6 +
    countTokenHits(lowered, moodMusicTokens[mood]) * 8 -
    countTokenHits(lowered, brightMusicPenaltyTokens) * 18 -
    countTokenHits(lowered, syntheticPenaltyTokens) * 20 +
    (lowered.includes("isrc") ? 8 : 0)
  );
};

const cueSuitabilityScore = (title: string, label: string): number => {
  const lowered = title.toLowerCase();
  return (
    countTokenHits(lowered, [label, ...(keywordMap[label] ?? [])]) * 8 -
    countTokenHits(lowered, syntheticPenaltyTokens) * 20
  );
};

const cueRejectionReason = (
  label: string,
  titleOrPath: string,
  source: AudioAssetSource
): string | undefined => {
  const lowered = titleOrPath.toLowerCase();
  if (source === "generated") {
    return "Synthetic/generated cues are disabled for the normal cue path.";
  }

  if (weakAudioPlaceholderPattern.test(lowered)) {
    return "Placeholder or synthetic-looking cue name.";
  }

  if (semanticCueRejectPattern.test(lowered)) {
    return "The file reads like a study/example/test clip, not a believable production cue.";
  }

  const specificPattern = cueSpecificRejectPatterns[label]?.find((pattern) => pattern.test(lowered));
  if (specificPattern) {
    return `Rejected for ${label} because the file name suggests the wrong kind of sound.`;
  }

  return undefined;
};

const ambienceSuitabilityScore = (title: string, mood: MusicMoodId): number => {
  const lowered = title.toLowerCase();
  return (
    countTokenHits(lowered, [...(moodMusicTokens[mood] ?? []), ...ambienceRoleHints, "wind", "room", "drone", "atmosphere"]) * 4 -
    countTokenHits(lowered, brightMusicPenaltyTokens) * 10 -
    countTokenHits(lowered, syntheticPenaltyTokens) * 18
  );
};

const finiteValue = (value: number, fallback: number): number => (Number.isFinite(value) ? value : fallback);
const hasUsableSignal = (levels: AudioLevelStats): boolean =>
  Number.isFinite(levels.meanVolumeDb) && Number.isFinite(levels.maxVolumeDb) && levels.maxVolumeDb > -42;
const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const matchesKeyword = (text: string, keyword: string): boolean => {
  const normalizedKeyword = keyword.trim().toLowerCase();
  if (!normalizedKeyword) {
    return false;
  }

  const pattern = new RegExp(`\\b${escapeRegex(normalizedKeyword).replace(/\\ /g, "\\s+")}\\b`, "i");
  return pattern.test(text);
};

const pickMusicFile = (files: string[], labels: string[], mood: MusicMoodId): string | undefined =>
  [...files]
    .map((file) => {
      const title = path.basename(file).toLowerCase();
      const curatedBoost = isLocalCuratedAudio(file) ? 26 : 0;
      const remoteBoost = isRemoteCachedAudio(file) ? 10 : 0;
      return {
        file,
        score:
          labels.reduce((score, label) => score + (title.includes(label.toLowerCase()) ? 4 : 0), 0) +
          musicRoleHints.reduce((score, label) => score + (title.includes(label.toLowerCase()) ? 6 : 0), 0) +
          musicSuitabilityScore(title, mood) +
          curatedBoost +
          remoteBoost
      };
    })
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score)[0]?.file;

const pickCueFile = (files: string[], label: string, labels: string[]): string | undefined =>
  [...files]
    .map((file) => {
      const title = path.basename(file).toLowerCase();
      const isCachedLibrary = isRemoteCachedAudio(file);
      const rejectionReason = cueRejectionReason(label, title, sourceForAudioPath(file));
      const directMatchScore =
        labels.reduce((score, entry) => score + (title.includes(entry.toLowerCase()) ? 4 : 0), 0) +
        cueRoleHints.reduce((score, entry) => score + (title.includes(entry.toLowerCase()) ? 5 : 0), 0) +
        cueSuitabilityScore(title, label);
      return {
        file,
        score:
          directMatchScore <= 0 || Boolean(rejectionReason) || (weakAudioPlaceholderPattern.test(title) && !isCachedLibrary)
            ? Number.NEGATIVE_INFINITY
            : directMatchScore +
              (isLocalCuratedAudio(file) ? 24 : 0) +
              (isCachedLibrary ? 16 : 0) -
              (weakAudioPlaceholderPattern.test(title) ? 30 : 0)
      };
    })
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score)[0]?.file;

const sourceForAudioPath = (filePath: string): AudioAssetSource => {
  const normalized = normalizeAudioPath(filePath);
  if (isLocalCuratedAudio(filePath)) {
    return "local-curated";
  }
  if (normalized.startsWith(normalizeAudioPath(appConfig.remoteAudioCacheDir))) {
    const fileName = path.basename(normalized);
    if (fileName.startsWith("freesound-")) {
      return "freesound";
    }
    if (fileName.startsWith("openverse-")) {
      return "openverse";
    }
    if (fileName.startsWith("internet-archive-")) {
      return "internet-archive";
    }
    return "wikimedia-commons";
  }

  return "local";
};

const cueFilter = (label: string, duration: number): string => {
  switch (label) {
    case "gunshot":
      return `anoisesrc=color=white:amplitude=0.92:duration=${duration}`;
    case "bell":
      return `sine=frequency=660:sample_rate=44100:duration=${duration}`;
    case "thunder":
      return `anoisesrc=color=violet:amplitude=0.78:duration=${duration}`;
    case "creak":
      return `sine=frequency=180:sample_rate=44100:duration=${duration}`;
    case "train":
      return `sine=frequency=120:sample_rate=44100:duration=${duration}`;
    case "paper":
      return `anoisesrc=color=white:amplitude=0.26:duration=${duration}`;
    case "footsteps":
      return `sine=frequency=95:sample_rate=44100:duration=${duration}`;
    case "scream":
      return `sine=frequency=640:sample_rate=44100:duration=${duration}`;
    case "whisper":
      return `anoisesrc=color=white:amplitude=0.22:duration=${duration}`;
    case "stinger":
      return `sine=frequency=210:sample_rate=44100:duration=${duration}`;
    case "howl":
      return `sine=frequency=310:sample_rate=44100:duration=${duration}`;
    case "static":
      return `anoisesrc=color=white:amplitude=0.38:duration=${duration}`;
    case "camera":
      return `anoisesrc=color=white:amplitude=0.34:duration=${duration}`;
    case "drip":
      return `anoisesrc=color=white:amplitude=0.22:duration=${duration}`;
    case "chain":
      return `anoisesrc=color=white:amplitude=0.25:duration=${duration}`;
    case "doll":
      return `sine=frequency=860:sample_rate=44100:duration=${duration}`;
    case "desert-wind":
      return `anoisesrc=color=pink:amplitude=0.34:duration=${duration}`;
    case "wind":
    default:
      return `anoisesrc=color=pink:amplitude=0.24:duration=${duration}`;
  }
};

const cueAudioFilter = (label: string): string => {
  switch (label) {
    case "gunshot":
      return "highpass=f=180,lowpass=f=1400,volume=0.82,afade=t=out:st=0.25:d=0.25";
    case "bell":
      return "aecho=0.8:0.6:120:0.25,volume=0.46,afade=t=out:st=1.3:d=0.45";
    case "thunder":
      return "lowpass=f=480,volume=0.78,afade=t=out:st=1.2:d=0.6";
    case "creak":
      return "asetrate=28000,aresample=44100,volume=0.68,lowpass=f=900,afade=t=out:st=1.2:d=0.55";
    case "train":
      return "lowpass=f=320,volume=0.38,aecho=0.5:0.3:60:0.12,afade=t=out:st=1.6:d=0.6";
    case "paper":
      return "highpass=f=900,lowpass=f=4500,volume=0.44,afade=t=out:st=0.9:d=0.3";
    case "footsteps":
      return "lowpass=f=250,volume=0.48,afade=t=out:st=1.2:d=0.45";
    case "scream":
      return "asetrate=32000,aresample=44100,volume=0.40,aecho=0.8:0.5:80:0.16,afade=t=out:st=1.1:d=0.6";
    case "whisper":
      return "highpass=f=1400,lowpass=f=4200,volume=0.42,aecho=0.7:0.4:45:0.14,afade=t=out:st=1.0:d=0.5";
    case "stinger":
      return "lowpass=f=700,volume=0.62,aecho=0.6:0.5:70:0.18,afade=t=out:st=0.7:d=0.55";
    case "howl":
      return "volume=0.30,aecho=0.72:0.52:90:0.18,afade=t=out:st=1.1:d=0.55";
    case "static":
      return "bandpass=f=2100:width_type=h:w=2100,volume=0.42,afade=t=out:st=0.75:d=0.25";
    case "camera":
      return "highpass=f=1400,lowpass=f=5200,volume=0.50,afade=t=in:st=0:d=0.01,afade=t=out:st=0.22:d=0.1";
    case "drip":
      return "volume=0.28,aecho=0.8:0.5:120:0.18,afade=t=out:st=0.6:d=0.3";
    case "chain":
      return "highpass=f=1200,lowpass=f=5200,volume=0.50,aecho=0.7:0.5:65:0.16,afade=t=out:st=0.95:d=0.35";
    case "doll":
      return "volume=0.40,aecho=0.88:0.72:120:0.22,afade=t=out:st=1.2:d=0.5";
    case "desert-wind":
      return "lowpass=f=1200,volume=0.32,afade=t=out:st=1.8:d=0.5";
    case "wind":
    default:
      return "lowpass=f=900,volume=0.30,afade=t=out:st=1.8:d=0.5";
  }
};

const generatedMusicFallback: Record<MusicMoodId, string[]> = {
  "haunted-ghostly": [
    "anoisesrc=color=brown:amplitude=0.08:duration={d}",
    "sine=frequency=55:sample_rate=44100:duration={d}",
    "sine=frequency=110:sample_rate=44100:duration={d}"
  ],
  "demonic-ritual": [
    "anoisesrc=color=brown:amplitude=0.05:duration={d}",
    "sine=frequency=46:sample_rate=44100:duration={d}",
    "sine=frequency=92:sample_rate=44100:duration={d}"
  ],
  "abandoned-lonely": [
    "anoisesrc=color=pink:amplitude=0.06:duration={d}",
    "sine=frequency=52:sample_rate=44100:duration={d}",
    "sine=frequency=104:sample_rate=44100:duration={d}"
  ],
  "woods-night": [
    "anoisesrc=color=pink:amplitude=0.07:duration={d}",
    "sine=frequency=58:sample_rate=44100:duration={d}",
    "sine=frequency=116:sample_rate=44100:duration={d}"
  ],
  "folk-horror": [
    "anoisesrc=color=brown:amplitude=0.06:duration={d}",
    "sine=frequency=63:sample_rate=44100:duration={d}",
    "sine=frequency=126:sample_rate=44100:duration={d}"
  ],
  "mystery-investigation": [
    "anoisesrc=color=white:amplitude=0.05:duration={d}",
    "sine=frequency=74:sample_rate=44100:duration={d}",
    "sine=frequency=148:sample_rate=44100:duration={d}"
  ],
  "sacred-dread": [
    "anoisesrc=color=white:amplitude=0.05:duration={d}",
    "sine=frequency=65:sample_rate=44100:duration={d}",
    "sine=frequency=130:sample_rate=44100:duration={d}"
  ],
  "desert-ruin": [
    "anoisesrc=color=pink:amplitude=0.06:duration={d}",
    "sine=frequency=52:sample_rate=44100:duration={d}",
    "sine=frequency=96:sample_rate=44100:duration={d}"
  ]
};

export class SoundDesigner {
  private readonly audioProviders = new AudioProviderRegistry();

  private resolveReferenceLocalPath(localPath?: string): string | undefined {
    if (!localPath?.trim()) {
      return undefined;
    }

    return path.isAbsolute(localPath) ? localPath : fromRepoRelative(localPath);
  }

  private cachePathFor(candidate: AudioCandidate): string {
    const extension = path.extname(new URL(candidate.remoteUrl).pathname) || ".ogg";
    const hash = createHash("sha1").update(candidate.remoteUrl).digest("hex").slice(0, 10);
    return path.join(appConfig.remoteAudioCacheDir, `${candidate.provider}-${sanitizeFilename(candidate.title)}-${hash}${extension}`);
  }

  private async searchRemoteAudio(
    specs: RemoteSearchSpec[],
    context?: { role: "music" | "ambience" | "cue"; mood?: MusicMoodId; cueLabel?: string }
  ): Promise<{ candidate: AudioCandidate; startSeconds: number; reason: string } | undefined> {
    for (const spec of specs) {
      try {
        const results = await this.audioProviders.search(spec.query, 6, context);
        const filtered = results
          .filter((candidate) => !spec.rejectPattern || !spec.rejectPattern.test(candidate.title))
          .map((candidate) => {
            const title = candidate.title.toLowerCase();
            const patternBonus = spec.titlePattern?.test(candidate.title) ? 28 : 0;
            const roleScore =
              context?.role === "music" && context.mood
                ? musicSuitabilityScore(title, context.mood)
                : context?.role === "ambience" && context.mood
                  ? ambienceSuitabilityScore(title, context.mood)
                  : context?.role === "cue" && context.cueLabel
                    ? cueSuitabilityScore(title, context.cueLabel)
                    : 0;
            return {
              candidate,
              score: patternBonus + roleScore,
              reason:
                patternBonus > 0
                  ? `matched requested title pattern and ${context?.role ?? "audio"} mood via ${candidate.provider}`
                  : `best ${context?.role ?? "audio"} fit for ${context?.mood ?? context?.cueLabel ?? spec.query} via ${candidate.provider}`
            };
          })
          .sort((left, right) => right.score - left.score);
        const match =
          filtered.find((entry) => entry.score > -4) ??
          filtered[0];
        if (match) {
          return { candidate: match.candidate, startSeconds: spec.startSeconds ?? 0, reason: match.reason };
        }
      } catch {
        continue;
      }
    }

    return undefined;
  }

  private specFromReference(choice?: ReferenceTrackChoice): RemoteSearchSpec[] {
    if (!choice?.query) {
      return [];
    }

    return [
      {
        query: choice.query,
        titlePattern: compilePattern(choice.titlePattern),
        startSeconds: choice.startSeconds
      }
    ];
  }

  private async downloadRemoteAudio(candidate: AudioCandidate): Promise<string> {
    const cachePath = this.cachePathFor(candidate);
    if (existsSync(cachePath)) {
      return cachePath;
    }
    await ensureDir(path.dirname(cachePath));
    const retryDelays = [0, 1200, 2600, 5000];
    for (const delay of retryDelays) {
      if (delay > 0) {
        await new Promise((resolve) => setTimeout(resolve, delay));
      }

      const response = await fetch(candidate.remoteUrl, {
        headers:
          candidate.provider === "wikimedia-commons"
            ? {
                "User-Agent": "DarkArchiveAutomator/0.1",
                Referer: "https://commons.wikimedia.org/"
              }
            : {
                "User-Agent": "DarkArchiveAutomator/0.1"
              }
      });
      if (response.ok) {
        await writeFile(cachePath, Buffer.from(await response.arrayBuffer()));
        return cachePath;
      }

      if (response.status !== 429 && response.status !== 503) {
        throw new Error(`Remote audio download failed with ${response.status}`);
      }
    }

    throw new Error("Remote audio download failed with 429");
  }

  private findCueTime(label: string, scenes: Scene[], durationSeconds: number): number | undefined {
    const midpoint = durationSeconds * 0.5;

    if (label === "stinger") {
      const revealScene =
        scenes.find((scene) => /\b(found dead|broken neck|same man|not there|unmanned|missing|wrong|figure|photo|photograph|mask|ghost said)\b/i.test(scene.narrationText)) ??
        scenes[Math.max(0, Math.floor(scenes.length * 0.66))];
      return revealScene?.startMs !== undefined ? revealScene.startMs / 1000 : durationSeconds * 0.66;
    }

    if (label === "whisper") {
      const lateScene = scenes[Math.max(0, scenes.length - 2)];
      return lateScene?.startMs !== undefined ? lateScene.startMs / 1000 : durationSeconds * 0.72;
    }

    if (label === "doll") {
      const scene = scenes.find((entry) => matchesKeyword(entry.narrationText.toLowerCase(), "doll"));
      return scene?.startMs !== undefined ? scene.startMs / 1000 : 0;
    }

    if (label === "paper") {
      const scene =
        scenes.find((entry) => /\b(letter|letters|note|testimony|affidavit|deposition|autopsy|exhumed|examined|clipping|report)\b/i.test(entry.narrationText)) ??
        scenes[Math.max(0, Math.floor(scenes.length * 0.45))];
      return scene?.startMs !== undefined ? scene.startMs / 1000 : durationSeconds * 0.46;
    }

    if (label === "static") {
      const scene =
        scenes.find((entry) => /\b(radio|signal|transmission|operator|dispatch|military|airship|blimp|bunker)\b/i.test(entry.narrationText)) ??
        scenes[Math.max(0, Math.floor(scenes.length * 0.4))];
      return scene?.startMs !== undefined ? scene.startMs / 1000 : durationSeconds * 0.42;
    }

    const labels = keywordMap[label] ?? [label];
    const scene = scenes.find((entry) => labels.some((keyword) => matchesKeyword(entry.narrationText.toLowerCase(), keyword)));
    if (scene?.startMs !== undefined) {
      return scene.startMs / 1000;
    }

    switch (label) {
      case "camera":
        return durationSeconds * 0.3;
      case "paper":
        return durationSeconds * 0.46;
      case "footsteps":
        return durationSeconds * 0.34;
      case "creak":
        return durationSeconds * 0.24;
      case "static":
        return durationSeconds * 0.42;
      case "bell":
        return durationSeconds * 0.18;
      case "chain":
        return durationSeconds * 0.56;
      case "wind":
      case "desert-wind":
        return durationSeconds * 0.14;
      case "scream":
      case "gunshot":
      case "thunder":
        return durationSeconds * 0.64;
      default:
        return midpoint;
    }
  }

  private cueContextText(story: StoryPacket, scriptText: string): string {
    return [
      story.title,
      story.hook,
      story.overview,
      story.location,
      story.era,
      ...story.tags,
      ...story.tone,
      scriptText
    ]
      .join(" ")
      .toLowerCase();
  }

  private storySupportsCue(label: string, story: StoryPacket, scriptText: string): boolean {
    const context = this.cueContextText(story, scriptText);
    if ((keywordMap[label] ?? [label]).some((keyword) => matchesKeyword(context, keyword))) {
      return true;
    }

    switch (label) {
      case "creak":
        return /\b(house|hospital|ward|room|hall|hallway|corridor|cellar|rectory|church|fort|asylum|tower|hotel|hinge|stair|door)\b/i.test(context);
      case "footsteps":
        return /\b(corridor|hall|stairs|followed|approached|walked|path|road|entered|crossed|came closer|moved down|tracked|approached the room)\b/i.test(context);
      case "paper":
        return /\b(letter|letters|note|archive|report|testimony|exam|autopsy|headline|clipping|document|affidavit|deposition|inquest|coroner|file|evidence|transcript|newspaper|docket|statement|case file)\b/i.test(context);
      case "static":
        return /\b(radio|recording|signal|transmission|mask|note|operator|dispatch|military|patrol|airship|blimp|bunker|distress|message|radio room|wireless|broadcast)\b/i.test(context);
      case "camera":
        return /\b(photo|photograph|portrait|camera|image|picture|snapshot|film)\b/i.test(context);
      case "bell":
        return /\b(church|rectory|chapel|cathedral|bell|funeral)\b/i.test(context);
      case "chain":
        return /\b(chain|cell|fort|prison|iron|metal|gate|clasp|rattle)\b/i.test(context);
      case "doll":
        return /\b(doll|toy|music box|nursery)\b/i.test(context);
      case "whisper":
        return /\b(voice|whisper|heard|answered|called|said|accused|name was called|voice on the air|kept saying)\b/i.test(context);
      case "wind":
      case "desert-wind":
        return /\b(woods|forest|road|night|outside|desert|ghost town|empty street|field|deck|ship|open water)\b/i.test(context);
      case "stinger":
        return /\b(body|found dead|photograph|mask|broken neck|convicted|figure|shadow|creature|demon|witch|warning|unmanned|missing|distress|dead in their bunks|radio room|exhumed|crime scene|blood|impact|discovered)\b/i.test(context);
      default:
        return false;
    }
  }

  private cueLabelsForScene(scene: Scene, story: StoryPacket): string[] {
    const text = scene.narrationText.toLowerCase();
    const labels: string[] = [];

    if (/\bdoll|toy|music box\b/.test(text)) {
      labels.push("doll");
    }
    if (/\bscream|shriek|cried out\b/.test(text)) {
      labels.push("scream");
    }
    if (/\bshot|gunshot|fired|bullet\b/.test(text)) {
      labels.push("gunshot");
    }
    if (/\bdoor|doorway|hallway|corridor|ward|stairs|staircase|house|room|gate\b/.test(text)) {
      labels.push("creak");
    }
    if (/\barchive|file|document|evidence|report|transcript|statement|newspaper|headline|docket\b/.test(text)) {
      labels.push("paper");
    }
    if (/\bwalk|walking|followed|follow|steps|footsteps|approached|descending|came closer\b/.test(text)) {
      labels.push("footsteps");
    }
    if (/\bwhisper|voice|answered|answering|heard|breathing|name was called|watching\b/.test(text)) {
      labels.push("whisper");
    }
    if (/\baccused|said .*killed|ghost said|named the killer\b/.test(text)) {
      labels.push("whisper");
      labels.push("stinger");
    }
    if (/\bstorm|lightning|thunder\b/.test(text)) {
      labels.push("thunder");
    }
    if (/\bchurch|bell|tower|chapel|cathedral|funeral\b/.test(text)) {
      labels.push("bell");
    }
    if (/\bphoto|photograph|camera|portrait|picture\b/.test(text)) {
      labels.push("camera");
    }
    if (/\bgunshot|shot|fired|rifle|pistol\b/.test(text)) {
      labels.push("gunshot");
    }
    if (/\bradio|static|transmission|recording|signal|operator|dispatch|blimp|airship|bunker|wireless|broadcast\b/.test(text)) {
      labels.push("static");
    }
    if (/\bdistress|wireless|message|radio room|operator\b/.test(text)) {
      labels.push("static");
      labels.push("stinger");
    }
    if (/\bchain|iron|cell|prison|fort|rattle|metal\b/.test(text)) {
      labels.push("chain");
    }
    if (/\bpaper|newspaper|clipping|article|headline|letter|letters|mail|envelope|apolog(?:y|ies)|testimony|affidavit|deposition|coroner|autopsy|exhumed|examined|docket|statement|archive box\b/.test(text)) {
      labels.push("paper");
    }
    if (/\bwell|cellar|basement|tunnel|drip|water\b/.test(text)) {
      labels.push("drip");
    }
    if (/\bwoods|forest|pines|night wind|wind|empty street|road|bridge|desert|outside\b/.test(text)) {
      labels.push(story.musicMood === "desert-ruin" ? "desert-wind" : "wind");
    }
    if (/\bdead|body|bodies|burned|found in the room|radio room|deck|captain|crew|convicted|exhumed|broken neck|impact|crime scene|blood|discovered\b/.test(text)) {
      labels.push("stinger");
    }
    if (/\bcreature|monster|figure|shadow|ghost|apparition|demon|devil|witch|nun|monk|mask|not human|wrong|found dead|broken neck|unmanned|missing crew|missing keepers\b/.test(text)) {
      labels.push("stinger");
    }

    return Array.from(new Set(labels));
  }

  private cueOffsetMs(label: string): number {
    switch (label) {
      case "camera":
        return 30;
      case "gunshot":
      case "thunder":
        return 40;
      case "scream":
        return 30;
      case "stinger":
        return 90;
      case "whisper":
        return 90;
      case "doll":
        return 70;
      case "footsteps":
        return 110;
      case "paper":
        return 70;
      default:
        return 90;
    }
  }

  private buildCuePlan(
    story: StoryPacket,
    scriptText: string,
    scenes: Scene[],
    durationSeconds: number,
    allowedLabels?: string[],
    cueOverrides?: Map<string, ReferenceCueChoice>
  ): Array<{ label: string; startMs: number; gain: number; cueOverride?: ReferenceCueChoice }> {
    const planned: Array<{ label: string; startMs: number; gain: number; priority: number }> = [];
    const labelCounts = new Map<string, number>();
    const allowed = allowedLabels ? new Set(allowedLabels) : undefined;
    const tryPlanCue = (label: string, startMs: number, gain?: number): boolean => {
      if (allowed && !allowed.has(label)) {
        return false;
      }
      if ((labelCounts.get(label) ?? 0) >= (cueMaxUses[label] ?? 1)) {
        return false;
      }

      const tooClose = planned.some(
        (entry) =>
          Math.abs(entry.startMs - startMs) <
            (entry.label === label ? 320 : 460) &&
          entry.priority >= (cuePriorityMap[label] ?? 1)
      );
      if (tooClose) {
        return false;
      }

      planned.push({
        label,
        startMs,
        gain: gain ?? cueGainMap[label] ?? 1,
        priority: cuePriorityMap[label] ?? 1
      });
      labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
      return true;
    };

    for (const scene of scenes) {
      const labels = this.cueLabelsForScene(scene, story);
      for (const label of labels) {
        const startMs = Math.min(
          Math.max((scene.startMs ?? 0) + this.cueOffsetMs(label), 0),
          Math.max(Math.round(durationSeconds * 1000) - 300, 0)
        );
        tryPlanCue(label, startMs);
      }
    }

    if (allowed) {
      for (const label of allowed) {
        if (!this.storySupportsCue(label, story, scriptText)) {
          continue;
        }

        const candidateTimes = Array.from(
          new Set(
            scenes
              .filter((scene) => this.cueLabelsForScene(scene, story).includes(label))
              .map((scene) => Math.round((scene.startMs ?? 0) + this.cueOffsetMs(label)))
              .concat(
                this.findCueTime(label, scenes, durationSeconds) !== undefined
                  ? [Math.round((this.findCueTime(label, scenes, durationSeconds) ?? 0) * 1000)]
                  : []
              )
          )
        )
          .map((value) => Math.min(Math.max(value, 0), Math.max(Math.round(durationSeconds * 1000) - 300, 0)))
          .sort((left, right) => left - right);

        for (const startMs of candidateTimes) {
          if ((labelCounts.get(label) ?? 0) >= (cueMaxUses[label] ?? 1)) {
            break;
          }
          tryPlanCue(label, startMs);
        }
      }
    }

    if ((!allowed || allowed.has("stinger")) && !planned.some((entry) => entry.label === "stinger")) {
      const stingerTime = this.findCueTime("stinger", scenes, durationSeconds);
      if (stingerTime !== undefined) {
        tryPlanCue("stinger", Math.round(stingerTime * 1000), cueGainMap.stinger ?? 1);
      }
    }

    return planned
      .sort((left, right) => left.startMs - right.startMs || right.priority - left.priority)
      .slice(0, 20)
      .map(({ label, startMs, gain }) => ({ label, startMs, gain, cueOverride: cueOverrides?.get(label) }));
  }

  private buildReferenceCuePlan(
    referenceManifest: ReferenceVideoManifest,
    scenes: Scene[],
    durationSeconds: number
  ): Array<{ label: string; startMs: number; gain: number; cueOverride?: ReferenceCueChoice }> {
    const sceneById = new Map(scenes.map((scene) => [scene.id, scene]));
    const plan: Array<{ label: string; startMs: number; gain: number; cueOverride?: ReferenceCueChoice }> = [];

    for (const beat of referenceManifest.beats) {
      const cue = beat.sfxCue;
      if (!cue) {
        continue;
      }

      const scene = sceneById.get(beat.id);
      const startMs = Math.min(
        Math.max((scene?.startMs ?? 0) + (cue.offsetMs ?? this.cueOffsetMs(cue.label)), 0),
        Math.max(Math.round(durationSeconds * 1000) - 300, 0)
      );
      plan.push({
        label: cue.label,
        startMs,
        gain: cue.gain ?? cueGainMap[cue.label] ?? 1,
        cueOverride: cue
      });
    }

    return plan.slice(0, 8);
  }

  private async normalizeTrack(filePath: string, targetMeanDb: number, targetMaxDb: number): Promise<AudioLevelStats> {
    const levels = await analyzeAudioVolume(filePath);
    if (!Number.isFinite(levels.meanVolumeDb) || !Number.isFinite(levels.maxVolumeDb)) {
      return levels;
    }

    let gainDb = targetMeanDb - levels.meanVolumeDb;
    if (levels.maxVolumeDb + gainDb > targetMaxDb) {
      gainDb = targetMaxDb - levels.maxVolumeDb;
    }

    if (Math.abs(gainDb) < 0.75) {
      return levels;
    }

    const normalizedPath = filePath.replace(/(\.[^.]+)$/i, ".normalized$1");
    await runFfmpeg([
      "-y",
      "-i",
      filePath,
      "-filter:a",
      `volume=${gainDb.toFixed(2)}dB,alimiter=limit=0.92`,
      normalizedPath
    ]);

    await rm(filePath, { force: true });
    await rename(normalizedPath, filePath);
    return await analyzeAudioVolume(filePath);
  }

  private async prepareLoopedTrack(
    inputPath: string,
    outputPath: string,
    durationSeconds: number,
    targetMeanDb: number,
    targetMaxDb: number,
    startSeconds = 0,
    extraFilter = ""
  ): Promise<AudioLevelStats> {
    const fadeOutStart = Math.max(durationSeconds - 1.6, 0).toFixed(2);
    const baseFilter = [
      extraFilter,
      `atrim=duration=${durationSeconds.toFixed(2)}`,
      "asetpts=PTS-STARTPTS",
      `afade=t=out:st=${fadeOutStart}:d=1.6`
    ]
      .filter(Boolean)
      .join(",");

    await runFfmpeg([
      "-y",
      "-ss",
      startSeconds.toFixed(2),
      "-stream_loop",
      "-1",
      "-i",
      inputPath,
      "-t",
      durationSeconds.toFixed(2),
      "-af",
      baseFilter,
      outputPath
    ]);

    return await this.normalizeTrack(outputPath, targetMeanDb, targetMaxDb);
  }

  private async prepareGeneratedMusic(mood: MusicMoodId, outputPath: string, durationSeconds: number): Promise<AudioLevelStats> {
    const inputs = generatedMusicFallback[mood].map((input) => input.replaceAll("{d}", durationSeconds.toFixed(2)));
    const inputArgs = inputs.flatMap((input) => ["-f", "lavfi", "-i", input]);
    await runFfmpeg([
      "-y",
      ...inputArgs,
      "-filter_complex",
      "[0:a]lowpass=f=1200,volume=0.18,chorus=0.4:0.7:22:0.2:0.32:0.25[a0];" +
        "[1:a]lowpass=f=800,volume=0.12,vibrato=f=3.2:d=0.32[a1];" +
        "[2:a]lowpass=f=1800,volume=0.08,aecho=0.8:0.6:70:0.22[a2];" +
        "[a0][a1][a2]amix=inputs=3:duration=first:normalize=0,highpass=f=48,alimiter=limit=0.92[aout]",
      "-map",
      "[aout]",
      outputPath
    ]);
    return await this.normalizeTrack(outputPath, appConfig.musicTargetMeanDb, appConfig.musicTargetMaxDb);
  }

  private async prepareGeneratedAmbience(mood: MusicMoodId, outputPath: string, durationSeconds: number): Promise<AudioLevelStats> {
    const source =
      mood === "sacred-dread"
        ? `anoisesrc=color=white:amplitude=0.05:duration=${durationSeconds.toFixed(2)}`
        : mood === "woods-night" || mood === "folk-horror"
          ? `anoisesrc=color=pink:amplitude=0.07:duration=${durationSeconds.toFixed(2)}`
          : `anoisesrc=color=brown:amplitude=0.05:duration=${durationSeconds.toFixed(2)}`;
    const filter =
      mood === "sacred-dread"
        ? "highpass=f=320,lowpass=f=2100,volume=0.18,aecho=0.8:0.6:120:0.18"
        : mood === "woods-night" || mood === "folk-horror"
          ? "bandpass=f=780:width_type=h:w=1200,volume=0.18,aecho=0.7:0.4:50:0.14"
          : "lowpass=f=1100,volume=0.16,aecho=0.6:0.4:80:0.08";
    await runFfmpeg(["-y", "-f", "lavfi", "-i", source, "-filter:a", filter, outputPath]);
    return await this.normalizeTrack(outputPath, appConfig.ambientTargetMeanDb, appConfig.ambientTargetMaxDb);
  }

  private async prepareMusic(
    sourcePath: string | undefined,
    outputPath: string,
    durationSeconds: number,
    mood: MusicMoodId,
    referenceTrack?: ReferenceTrackChoice,
    allowGeneratedFallback = true
  ): Promise<{ source: AudioAssetSource; label: string; trackPath?: string; levels: AudioLevelStats; reason: string }> {
    const resolvedReferencePath = this.resolveReferenceLocalPath(referenceTrack?.localPath);
    if (resolvedReferencePath && existsSync(resolvedReferencePath)) {
      const levels = await this.prepareLoopedTrack(
        resolvedReferencePath,
        outputPath,
        durationSeconds,
        appConfig.musicTargetMeanDb,
        appConfig.musicTargetMaxDb,
        referenceTrack.startSeconds ?? 0,
        "silenceremove=start_periods=1:start_duration=0.04:start_threshold=-50dB,lowpass=f=3200"
      );
      if (hasUsableSignal(levels)) {
        return {
          source: sourceForAudioPath(resolvedReferencePath),
          label: referenceTrack.label,
          trackPath: toRepoRelative(resolvedReferencePath),
          levels,
          reason: "Pinned local music track from the reference or curated library."
        };
      }
    }

    if (referenceTrack?.query) {
      const remoteMatch = await this.searchRemoteAudio(this.specFromReference(referenceTrack), { role: "music", mood });
      if (remoteMatch) {
        try {
          const downloaded = await this.downloadRemoteAudio(remoteMatch.candidate);
          const levels = await this.prepareLoopedTrack(
            downloaded,
            outputPath,
            durationSeconds,
            appConfig.musicTargetMeanDb,
            appConfig.musicTargetMaxDb,
            remoteMatch.startSeconds,
            "silenceremove=start_periods=1:start_duration=0.04:start_threshold=-50dB,lowpass=f=3200"
          );
          if (hasUsableSignal(levels)) {
            return {
              source: remoteMatch.candidate.provider,
              label: referenceTrack.label,
              trackPath: remoteMatch.candidate.sourcePageUrl,
              levels,
              reason: remoteMatch.reason
            };
          }
        } catch {
          // Fall through to non-reference fallback handling.
        }
      }
    }

    if (sourcePath) {
      const levels = await this.prepareLoopedTrack(
        sourcePath,
        outputPath,
        durationSeconds,
        appConfig.musicTargetMeanDb,
        appConfig.musicTargetMaxDb,
        0,
        "silenceremove=start_periods=1:start_duration=0.04:start_threshold=-50dB,lowpass=f=3200"
      );
      if (hasUsableSignal(levels)) {
          return {
            source: sourceForAudioPath(sourcePath),
            label: path.basename(sourcePath),
          trackPath: toRepoRelative(sourcePath),
          levels,
          reason: "Matched a local curated music file with dark/eerie filename hints."
        };
      }
    }

    const remoteMatch = await this.searchRemoteAudio(remoteMusicCatalog[mood], { role: "music", mood });
    if (remoteMatch) {
      try {
        const downloaded = await this.downloadRemoteAudio(remoteMatch.candidate);
        const levels = await this.prepareLoopedTrack(
          downloaded,
          outputPath,
          durationSeconds,
          appConfig.musicTargetMeanDb,
          appConfig.musicTargetMaxDb,
          remoteMatch.startSeconds,
          "silenceremove=start_periods=1:start_duration=0.04:start_threshold=-50dB,lowpass=f=3200"
        );
        if (hasUsableSignal(levels)) {
          return {
            source: remoteMatch.candidate.provider,
            label: remoteMatch.candidate.title,
            trackPath: remoteMatch.candidate.sourcePageUrl,
            levels,
            reason: remoteMatch.reason
          };
        }
      } catch {
        // Fall through to generated fallback when remote audio is rate-limited.
      }
    }

    if (!allowGeneratedFallback) {
      throw new Error(`Reference music track '${referenceTrack?.label ?? mood}' was unavailable without generated fallback.`);
    }

    const levels = await this.prepareGeneratedMusic(mood, outputPath, durationSeconds);
    return {
      source: "generated",
      label: `Last-resort generated ${mood} music bed`,
      levels,
      reason: "No usable real eerie music was available, so generated fallback was used as a last resort."
    };
  }

  private async prepareAmbience(
    sourcePath: string | undefined,
    outputPath: string,
    durationSeconds: number,
    mood: MusicMoodId,
    referenceTrack?: ReferenceTrackChoice,
    allowGeneratedFallback = true
  ): Promise<{ source: AudioAssetSource; label: string; trackPath?: string; levels: AudioLevelStats; reason: string }> {
    const resolvedReferencePath = this.resolveReferenceLocalPath(referenceTrack?.localPath);
    if (resolvedReferencePath && existsSync(resolvedReferencePath)) {
      const levels = await this.prepareLoopedTrack(
        resolvedReferencePath,
        outputPath,
        durationSeconds,
        appConfig.ambientTargetMeanDb,
        appConfig.ambientTargetMaxDb,
        referenceTrack.startSeconds ?? 0,
        "lowpass=f=1800"
      );
      if (hasUsableSignal(levels)) {
        return {
          source: sourceForAudioPath(resolvedReferencePath),
          label: referenceTrack.label,
          trackPath: toRepoRelative(resolvedReferencePath),
          levels,
          reason: "Pinned local ambience track from the reference or curated library."
        };
      }
    }

    if (referenceTrack?.query) {
      const remoteMatch = await this.searchRemoteAudio(this.specFromReference(referenceTrack), { role: "ambience", mood });
      if (remoteMatch) {
        try {
          const downloaded = await this.downloadRemoteAudio(remoteMatch.candidate);
          const levels = await this.prepareLoopedTrack(
            downloaded,
            outputPath,
            durationSeconds,
            appConfig.ambientTargetMeanDb,
            appConfig.ambientTargetMaxDb,
            remoteMatch.startSeconds,
            "lowpass=f=1700"
          );
          if (hasUsableSignal(levels)) {
            return {
              source: remoteMatch.candidate.provider,
              label: referenceTrack.label,
              trackPath: remoteMatch.candidate.sourcePageUrl,
              levels,
              reason: remoteMatch.reason
            };
          }
        } catch {
          // Fall through to non-reference fallback handling.
        }
      }
    }

    if (sourcePath) {
      const levels = await this.prepareLoopedTrack(
        sourcePath,
        outputPath,
        durationSeconds,
        appConfig.ambientTargetMeanDb,
        appConfig.ambientTargetMaxDb,
        0,
        "lowpass=f=1800"
      );
      if (hasUsableSignal(levels)) {
          return {
            source: sourceForAudioPath(sourcePath),
            label: path.basename(sourcePath),
          trackPath: toRepoRelative(sourcePath),
          levels,
          reason: "Matched a local ambience file with mood or atmosphere hints."
        };
      }
    }

    const remoteMatch = await this.searchRemoteAudio(remoteAmbienceCatalog[mood], { role: "ambience", mood });
    if (remoteMatch) {
      try {
        const downloaded = await this.downloadRemoteAudio(remoteMatch.candidate);
        const levels = await this.prepareLoopedTrack(
          downloaded,
          outputPath,
          durationSeconds,
          appConfig.ambientTargetMeanDb,
          appConfig.ambientTargetMaxDb,
          remoteMatch.startSeconds,
          "lowpass=f=1700"
        );
        if (hasUsableSignal(levels)) {
          return {
            source: remoteMatch.candidate.provider,
            label: remoteMatch.candidate.title,
            trackPath: remoteMatch.candidate.sourcePageUrl,
            levels,
            reason: remoteMatch.reason
          };
        }
      } catch {
        // Fall through to generated fallback when remote ambience is unavailable.
      }
    }

    if (!allowGeneratedFallback) {
      throw new Error(`Reference ambience track '${referenceTrack?.label ?? mood}' was unavailable without generated fallback.`);
    }

    const levels = await this.prepareGeneratedAmbience(mood, outputPath, durationSeconds);
    return {
      source: "generated",
      label: `Last-resort generated ${mood} ambience`,
      levels,
      reason: "No usable real ambience was available, so generated ambience fallback was used."
    };
  }

  private async prepareCue(
    projectDir: string,
    label: string,
    variant: VariantKind,
    localSourcePath: string | undefined,
    cueOverride?: ReferenceCueChoice,
    allowGeneratedFallback = true
  ): Promise<{
    cue?: { path: string; source: AudioAssetSource; levels: AudioLevelStats; durationMs: number };
    rejectedDiagnostics: CueSelectionDiagnostic[];
  }> {
    const outputPath = path.join(projectDir, "audio", `${variant}-${sanitizeFilename(label)}-cue.wav`);
    const cueDurationSeconds = cueDurations[label] ?? 1.2;
    const rejectedDiagnostics: CueSelectionDiagnostic[] = [];

    if (localSourcePath) {
      const localSource = sourceForAudioPath(localSourcePath);
      const localRejectionReason = cueRejectionReason(label, path.basename(localSourcePath), localSource);
      if (localRejectionReason) {
        rejectedDiagnostics.push({
          label,
          reason: localRejectionReason,
          source: localSource,
          candidatePath: toRepoRelative(localSourcePath)
        });
      } else {
      await runFfmpeg(["-y", "-i", localSourcePath, "-t", cueDurationSeconds.toFixed(2), outputPath]);
      const levels = await this.normalizeTrack(outputPath, appConfig.sfxTargetMeanDb, appConfig.sfxTargetMaxDb);
      if (hasUsableSignal(levels)) {
        return {
          cue: { path: outputPath, source: localSource, levels, durationMs: Math.round(cueDurationSeconds * 1000) },
          rejectedDiagnostics
        };
      }
      await rm(outputPath, { force: true });
        rejectedDiagnostics.push({
          label,
          reason: "Local cue normalized to a weak or unusable signal.",
          source: localSource,
          candidatePath: toRepoRelative(localSourcePath)
        });
      }
    }

    const remoteSpecs = cueOverride?.query ? this.specFromReference(cueOverride) : remoteCueCatalog[label];
    if (remoteSpecs?.length) {
      let remoteMatch:
        | {
            candidate: AudioCandidate;
            startSeconds: number;
            reason: string;
          }
        | undefined;

      for (const spec of remoteSpecs) {
        try {
          const results = await this.audioProviders.search(spec.query, 6, { role: "cue", cueLabel: label });
          const ranked = results
            .map((candidate) => {
              const blockedByQuery = spec.rejectPattern?.test(candidate.title);
              const rejectionReason =
                blockedByQuery
                  ? "Rejected by cue query filter."
                  : cueRejectionReason(label, candidate.title, candidate.provider);
              if (rejectionReason) {
                rejectedDiagnostics.push({
                  label,
                  reason: rejectionReason,
                  source: candidate.provider,
                  candidatePath: candidate.sourcePageUrl
                });
                return undefined;
              }

              return {
                candidate,
                score: (spec.titlePattern?.test(candidate.title) ? 28 : 0) + cueSuitabilityScore(candidate.title.toLowerCase(), label),
                startSeconds: spec.startSeconds ?? 0,
                reason: spec.titlePattern?.test(candidate.title)
                  ? "Matched curated cue title pattern."
                  : `Best believable ${label} cue from the free library.`
              };
            })
            .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry))
            .sort((left, right) => right.score - left.score);

          if (ranked[0]) {
            remoteMatch = ranked[0];
            break;
          }
        } catch {
          continue;
        }
      }

      if (remoteMatch) {
        try {
          const downloaded = await this.downloadRemoteAudio(remoteMatch.candidate);
          await runFfmpeg([
            "-y",
            "-ss",
            remoteMatch.startSeconds.toFixed(2),
            "-i",
            downloaded,
            "-t",
            cueDurationSeconds.toFixed(2),
            "-af",
            "alimiter=limit=0.92",
            outputPath
          ]);
          const levels = await this.normalizeTrack(outputPath, appConfig.sfxTargetMeanDb, appConfig.sfxTargetMaxDb);
          if (hasUsableSignal(levels)) {
            return {
              cue: { path: outputPath, source: remoteMatch.candidate.provider, levels, durationMs: Math.round(cueDurationSeconds * 1000) },
              rejectedDiagnostics
            };
          }
          await rm(outputPath, { force: true });
          rejectedDiagnostics.push({
            label,
            reason: "Remote cue normalized to a weak or unusable signal.",
            source: remoteMatch.candidate.provider,
            candidatePath: remoteMatch.candidate.sourcePageUrl
          });
        } catch {
          rejectedDiagnostics.push({
            label,
            reason: "Remote cue download or trim failed.",
            source: remoteMatch.candidate.provider,
            candidatePath: remoteMatch.candidate.sourcePageUrl
          });
        }
      } else {
        rejectedDiagnostics.push({
          label,
          reason: "No acceptable real cue matched the requested category."
        });
      }
    }

    if (!allowGeneratedFallback) {
      if (cueOverride?.required) {
        throw new Error(`Reference cue '${label}' was unavailable without generated fallback.`);
      }
      return { rejectedDiagnostics };
    }

    await runFfmpeg([
      "-y",
      "-f",
      "lavfi",
      "-i",
      cueFilter(label, cueDurationSeconds),
      "-filter:a",
      cueAudioFilter(label),
      outputPath
    ]);
    const levels = await this.normalizeTrack(outputPath, appConfig.sfxTargetMeanDb, appConfig.sfxTargetMaxDb);
    rejectedDiagnostics.push({
      label,
      reason: "Generated cue fallback was used because no acceptable real cue survived.",
      source: "generated",
      candidatePath: toRepoRelative(outputPath)
    });
    return {
      cue: { path: outputPath, source: "generated", levels, durationMs: Math.round(cueDurationSeconds * 1000) },
      rejectedDiagnostics
    };
  }

  private async mixAudio(
    narrationPath: string,
    musicPath: string,
    ambiencePath: string,
    cues: SoundCue[],
    outputPath: string,
    settings: MixAttemptSettings
  ): Promise<void> {
    const inputArgs = ["-y", "-i", narrationPath, "-i", musicPath, "-i", ambiencePath];
    const filterParts = [
      `[0:a]volume=${settings.narrationGain.toFixed(2)},highpass=f=65,alimiter=limit=0.97,asplit=2[narration][narrationSidechain]`,
      `[1:a]volume=${settings.musicGain.toFixed(2)},lowpass=f=3200[music]`,
      `[2:a]volume=${settings.ambienceGain.toFixed(2)},lowpass=f=1800[ambience]`,
      `[music][ambience]amix=inputs=2:duration=longest:normalize=0[bedRaw]`,
      `[bedRaw][narrationSidechain]sidechaincompress=threshold=${settings.duckingThreshold}:ratio=${settings.duckingRatio}:attack=${settings.duckingAttackMs}:release=${settings.duckingReleaseMs}:makeup=1.6[duckedBed]`
    ];
    const mixRefs = ["[narration]", "[duckedBed]"];

    cues.forEach((cue, index) => {
      const cueInputIndex = index + 3;
      inputArgs.push("-i", fromRepoRelative(cue.filePath));
      filterParts.push(
        `[${cueInputIndex}:a]adelay=${cue.startMs}|${cue.startMs},volume=${(cue.gain * settings.sfxGain).toFixed(2)},alimiter=limit=0.94[cue${index}]`
      );
      mixRefs.push(`[cue${index}]`);
    });

    filterParts.push(`${mixRefs.join("")}amix=inputs=${mixRefs.length}:duration=longest:normalize=0,highpass=f=50,alimiter=limit=0.95[aout]`);

    await runFfmpeg([
      ...inputArgs,
      "-filter_complex",
      filterParts.join(";"),
      "-map",
      "[aout]",
      outputPath
    ]);
  }

  async build(
    projectDir: string,
    variant: VariantKind,
    story: StoryPacket,
    script: ScriptArtifact,
    narration: NarrationArtifact,
    scenes: Scene[],
    referenceManifest?: ReferenceVideoManifest,
    runMode: RunMode = "cheap",
    editorialAudioPlan?: CandidateAudioPlan
  ): Promise<SoundDesignArtifact> {
    const localMusicFiles = await readAudioFiles(appConfig.musicDir);
    const localSfxFiles = await readAudioFiles(appConfig.sfxDir);
    const cachedLibraryFiles = await readAudioFiles(appConfig.remoteAudioCacheDir);
    const musicFiles = [...localMusicFiles, ...cachedLibraryFiles];
    const ambienceFiles = [...localMusicFiles, ...localSfxFiles, ...cachedLibraryFiles];
    const sfxFiles = [...localSfxFiles, ...cachedLibraryFiles];
    const musicPath = path.join(projectDir, "audio", `music-${variant}.wav`);
    const ambiencePath = path.join(projectDir, "audio", `ambience-${variant}.wav`);
    const allowGeneratedMusicFallback = referenceManifest ? referenceManifest.audio.allowGeneratedMusicFallback ?? false : runMode === "production";
    const allowGeneratedAmbienceFallback = referenceManifest ? referenceManifest.audio.allowGeneratedAmbienceFallback ?? false : runMode === "production";
    const allowGeneratedCueFallback = referenceManifest ? referenceManifest.audio.allowGeneratedCueFallback ?? false : false;
    const editorialMusicChoice =
      editorialAudioPlan?.suggestedMusic.find((choice) =>
        editorialAudioPlan.selectedMusicKey ? audioSelectionKey(choice) === editorialAudioPlan.selectedMusicKey : false
      ) ??
      editorialAudioPlan?.suggestedMusic.find((choice) => choice.label === editorialAudioPlan.selectedMusicLabel);
    const editorialMusicTrack = editorialMusicChoice
      ? {
          label: editorialMusicChoice.label,
          source: editorialMusicChoice.source,
          localPath: editorialMusicChoice.localPath,
          query: editorialMusicChoice.query,
          startSeconds: editorialMusicChoice.startSeconds
        }
      : undefined;
    const editorialCueOverrides = new Map(
      (editorialAudioPlan?.cueSuggestions ?? [])
        .filter((choice) => editorialAudioPlan?.selectedCueLabels.includes(choice.label) && choice.previewPath)
        .map((choice) => [
          choice.label,
          {
            label: choice.label,
            localPath: choice.localPath
          } satisfies ReferenceCueChoice
        ])
    );

    const localMusicMatch = pickMusicFile(musicFiles, [...story.tone, ...story.tags, ...story.visualQueries, script.text, story.location], story.musicMood);
    const localAmbienceMatch = pickMatchingFile(ambienceFiles, [...story.tone, ...story.tags, story.location], ambienceRoleHints);
    const music = await this.prepareMusic(
      localMusicMatch,
      musicPath,
      narration.durationSeconds,
      story.musicMood,
      referenceManifest?.audio.musicTrack ?? editorialMusicTrack,
      allowGeneratedMusicFallback
    );
    const ambience = await this.prepareAmbience(
      localAmbienceMatch,
      ambiencePath,
      narration.durationSeconds,
      story.musicMood,
      referenceManifest?.audio.ambienceTrack,
      allowGeneratedAmbienceFallback
    );

    const requestedCueLabels = Array.from(
      new Set(
        referenceManifest
          ? referenceManifest.beats.flatMap((beat) => (beat.sfxCue?.label ? [beat.sfxCue.label] : []))
          : editorialAudioPlan?.selectedCueLabels ?? []
      )
    );
    const sfxEnabled = appConfig.sfxEnabled && (referenceManifest?.audio.allowAutoCues ?? true);
    const sfxDisabledReason = sfxEnabled
      ? undefined
      : appConfig.sfxEnabled
        ? "Cue planning was skipped because the current reference/audio settings disabled automatic SFX."
        : "Sound effects are disabled by config for this pass. Music and narration only are used in the normal pipeline.";
    const cuePlanningSkipped = !sfxEnabled;
    const cues: SoundCue[] = [];
    const cueAnalyses: SoundDesignArtifact["analysis"]["cues"] = [];
    const rejectedCueDiagnostics: CueSelectionDiagnostic[] = [];

    if (sfxEnabled) {
      const cuePlan = referenceManifest
        ? this.buildReferenceCuePlan(referenceManifest, scenes, narration.durationSeconds)
        : this.buildCuePlan(
            story,
            script.text,
            scenes,
            narration.durationSeconds,
            editorialAudioPlan?.selectedCueLabels,
            editorialCueOverrides
          );
      for (const cueSpec of cuePlan) {
        const localMatch =
          cueSpec.cueOverride?.localPath && this.resolveReferenceLocalPath(cueSpec.cueOverride.localPath) && existsSync(this.resolveReferenceLocalPath(cueSpec.cueOverride.localPath)!)
            ? this.resolveReferenceLocalPath(cueSpec.cueOverride.localPath)
            : cueSpec.cueOverride
              ? undefined
              : pickCueFile(sfxFiles, cueSpec.label, [cueSpec.label, ...(keywordMap[cueSpec.label] ?? []), ...story.tags, ...story.tone]);
        const preparedCueResult = await this.prepareCue(projectDir, cueSpec.label, variant, localMatch, cueSpec.cueOverride, allowGeneratedCueFallback);
        rejectedCueDiagnostics.push(...preparedCueResult.rejectedDiagnostics);
        const preparedCue = preparedCueResult.cue;
        if (!preparedCue) {
          continue;
        }
        cues.push({
          id: `${variant}-${cueSpec.label}-${cues.length + 1}`,
          label: cueSpec.label,
          startMs: cueSpec.startMs,
          durationMs: preparedCue.durationMs,
          filePath: toRepoRelative(preparedCue.path),
          source: preparedCue.source,
          gain: cueSpec.gain
        });
        cueAnalyses.push({
          label: cueSpec.label,
          source: preparedCue.source,
          levels: preparedCue.levels
        });
      }
    }

    const narrationLevels = await analyzeAudioVolume(fromRepoRelative(narration.audioPath));
    const mixedPath = path.join(projectDir, "audio", `mix-${variant}.wav`);
    let mixSettings: MixAttemptSettings = {
      narrationGain: finiteValue(appConfig.narrationGain, 1),
      musicGain: finiteValue(referenceManifest?.audio.musicGain ?? appConfig.musicGain, 0.68),
      ambienceGain: finiteValue(referenceManifest?.audio.ambienceGain ?? appConfig.ambientGain, 0.12),
      sfxGain: finiteValue(referenceManifest?.audio.sfxGain ?? appConfig.sfxGain, 1.42),
      duckingThreshold: appConfig.duckingThreshold,
      duckingRatio: finiteValue(referenceManifest?.audio.duckingRatio ?? appConfig.duckingRatio, appConfig.duckingRatio),
      duckingAttackMs: appConfig.duckingAttackMs,
      duckingReleaseMs: appConfig.duckingReleaseMs,
      musicTargetMeanDb: appConfig.musicTargetMeanDb,
      musicTargetMaxDb: appConfig.musicTargetMaxDb,
      ambienceTargetMeanDb: appConfig.ambientTargetMeanDb,
      ambienceTargetMaxDb: appConfig.ambientTargetMaxDb,
      sfxTargetMeanDb: appConfig.sfxTargetMeanDb,
      sfxTargetMaxDb: appConfig.sfxTargetMaxDb
    };

    let mixedLevels: AudioLevelStats = { meanVolumeDb: Number.NaN, maxVolumeDb: Number.NaN };
    let residualLevels: AudioLevelStats = { meanVolumeDb: Number.NaN, maxVolumeDb: Number.NaN };
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await this.mixAudio(fromRepoRelative(narration.audioPath), musicPath, ambiencePath, cues, mixedPath, mixSettings);
      mixedLevels = await analyzeAudioVolume(mixedPath);
      residualLevels = await analyzeAudioDifference(mixedPath, fromRepoRelative(narration.audioPath));

      if (residualLevels.meanVolumeDb > -17.5 || residualLevels.maxVolumeDb > -3.2) {
        mixSettings = {
          ...mixSettings,
          musicGain: Math.max(referenceManifest ? 0.5 : 0.5, mixSettings.musicGain * 0.95),
          ambienceGain: Math.max(referenceManifest ? 0.08 : 0.08, mixSettings.ambienceGain * 0.86),
          sfxGain: Math.max(1.16, mixSettings.sfxGain * 0.99),
          duckingRatio: Math.min(6.9, mixSettings.duckingRatio + 0.35)
        };
        continue;
      }

      if (residualLevels.meanVolumeDb < -22.5 || residualLevels.maxVolumeDb < -10.2) {
        mixSettings = {
          ...mixSettings,
          musicGain: Math.min(referenceManifest ? 0.82 : 0.84, mixSettings.musicGain * 1.08),
          ambienceGain: Math.min(0.14, mixSettings.ambienceGain * 1.05),
          sfxGain: Math.min(1.58, mixSettings.sfxGain * 1.12),
          duckingRatio: Math.max(4.8, mixSettings.duckingRatio - 0.18)
        };
        continue;
      }

      break;
    }

    const unmatchedCueLabels = sfxEnabled ? requestedCueLabels.filter((label) => !cues.some((cue) => cue.label === label)) : [];
    const cueFallbackUsed = cues.some((cue) => cue.source === "generated");
    const audioManifestPath = path.join(projectDir, "audio", `${variant}-audio-manifest.json`);
    await writeFile(
      audioManifestPath,
      JSON.stringify(
        {
          variant,
          music: {
            label: music.label,
            source: music.source,
            selectedPath: music.trackPath,
            renderedPath: toRepoRelative(musicPath),
            reason: music.reason
          },
          ambience: {
            label: ambience.label,
            source: ambience.source,
            selectedPath: ambience.trackPath,
            renderedPath: toRepoRelative(ambiencePath),
            reason: ambience.reason
          },
          requestedCueLabels,
          unmatchedCueLabels,
          sfxEnabled,
          sfxDisabledReason,
          cuePlanningSkipped,
          cueFallbackUsed,
          cues: cues.map((cue) => ({
            label: cue.label,
            startMs: cue.startMs,
            durationMs: cue.durationMs,
            source: cue.source,
            filePath: cue.filePath,
            gain: cue.gain
          })),
          rejectedCues: rejectedCueDiagnostics,
          settings: mixSettings,
          analysis: {
            narration: narrationLevels,
            music: music.levels,
            ambience: ambience.levels,
            mixed: mixedLevels,
            residualBed: residualLevels,
            cues: cueAnalyses
          }
        },
        null,
        2
      ),
      "utf8"
    );

    return {
      musicPath: toRepoRelative(musicPath),
      ambiencePath: toRepoRelative(ambiencePath),
      mixedPath: toRepoRelative(mixedPath),
      audioManifestPath: toRepoRelative(audioManifestPath),
      sfxEnabled,
      sfxDisabledReason,
      cuePlanningSkipped,
      musicSource: music.source,
      musicTrackLabel: music.label,
      musicTrackPath: music.trackPath,
      musicSelectionReason: music.reason,
      ambienceSource: ambience.source,
      ambienceTrackLabel: ambience.label,
      ambienceTrackPath: ambience.trackPath,
      ambienceSelectionReason: ambience.reason,
      settings: mixSettings,
      analysis: {
        narration: narrationLevels,
        music: music.levels,
        ambience: ambience.levels,
        mixed: mixedLevels,
        residualBed: residualLevels,
        cues: cueAnalyses
      },
      requestedCueLabels,
      unmatchedCueLabels,
      rejectedCueDiagnostics,
      cueFallbackUsed,
      cues
    };
  }
}
