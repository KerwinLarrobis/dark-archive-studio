import type { MusicMoodId, StoryPacket, StorySeed } from "@dark-archive/shared";

const inferTokens = (value: string): string[] =>
  value
    .toLowerCase()
    .split(/\s+/)
    .map((token) => token.replace(/[^a-z0-9]/g, ""))
    .filter((token) => token.length > 2);

const tagRules: Array<{ pattern: RegExp; tag: string }> = [
  { pattern: /\b(?:ghost town|abandoned town|ghostly town)\b/i, tag: "ghost" },
  { pattern: /\b(?:haunted|haunting|whisper|watched|phantom|specter|apparition)\b/i, tag: "haunted" },
  { pattern: /\b(?:witch|witches)\b/i, tag: "witch" },
  { pattern: /\b(?:devil|demon|hell)\b/i, tag: "demon" },
  { pattern: /\b(?:creature|monster|beast|mothman|jersey devil|shuck)\b/i, tag: "creature" },
  { pattern: /\b(?:figure|shadow|entity|lady|sentry|soldier)\b/i, tag: "figure" },
  { pattern: /\b(?:church|kirkyard|cemetery|graveyard|rectory)\b/i, tag: "church" },
  { pattern: /\b(?:bridge|road|lane|path|ground)\b/i, tag: "road" },
  { pattern: /\b(?:hotel|inn|house|farm)\b/i, tag: "house" },
  { pattern: /\b(?:hospital|sanatorium|asylum|ward|institution)\b/i, tag: "hospital" },
  { pattern: /\b(?:fort|barracks|military|soldier|uniform|base|bunker)\b/i, tag: "military" },
  { pattern: /\b(?:photo|photograph|camera|image|portrait)\b/i, tag: "photo" },
  { pattern: /\b(?:ritual|occult|ceremony|mask)\b/i, tag: "ritual" },
  { pattern: /\b(?:chair|painting|relic|artifact|doll|box|effigy|mirror)\b/i, tag: "cursed-object" },
  { pattern: /\b(?:woods|forest|pines|moor|mountain)\b/i, tag: "woods" },
  { pattern: /\b(?:newspaper|archive|panic|reported)\b/i, tag: "archive" },
  { pattern: /\b(?:abandoned|ruin|ruins|forgotten|empty)\b/i, tag: "abandoned" }
];

const chooseMusicMood = (tags: string[], lane: StorySeed["lane"], text: string): MusicMoodId => {
  const lowered = text.toLowerCase();
  if (tags.includes("demon")) {
    return tags.includes("church") ? "sacred-dread" : "demonic-ritual";
  }

  if (tags.includes("ritual")) {
    return "demonic-ritual";
  }

  if (tags.includes("ghost") || lowered.includes("ghost town")) {
    return lowered.includes("desert") || lowered.includes("mine") ? "desert-ruin" : "abandoned-lonely";
  }

  if (tags.includes("witch")) {
    return "folk-horror";
  }

  if (tags.includes("creature")) {
    return lane === "strange-newspaper-files" ? "mystery-investigation" : "woods-night";
  }

  if (tags.includes("military")) {
    return "mystery-investigation";
  }

  if (tags.includes("hospital")) {
    return "abandoned-lonely";
  }

  if (tags.includes("church")) {
    return "sacred-dread";
  }

  if (lane === "strange-newspaper-files") {
    return "mystery-investigation";
  }

  if (tags.includes("abandoned")) {
    return "abandoned-lonely";
  }

  return "haunted-ghostly";
};

const chooseVisualStyle = (tags: string[], text: string): string => {
  const lowered = text.toLowerCase();
  if (tags.includes("military")) {
    return "grainy fort photos, uniforms, and eerie military corridors";
  }

  if (tags.includes("hospital")) {
    return "institutional corridors, ward rooms, and bleak archival stills";
  }

  if (tags.includes("photo") || tags.includes("figure")) {
    return "grainy archival photographs, shadowy figures, and old-house stills";
  }

  if (tags.includes("cursed-object")) {
    return "object closeups, eerie antique details, and public-domain warning or folklore imagery";
  }

  if (tags.includes("creature")) {
    return "folklore art, grainy sighting-style imagery, newspaper clippings, and location stills";
  }

  if (tags.includes("church")) {
    return "graveyard, church, and old-stone documentary stills";
  }

  if (tags.includes("ritual") || tags.includes("demon")) {
    return "ritual sites, church ruins, public-domain occult engravings, and shadowy figure imagery";
  }

  if (lowered.includes("newspaper") || tags.includes("archive")) {
    return "newspaper clippings, maps, and moody place photography";
  }

  if (tags.includes("ghost") || tags.includes("abandoned")) {
    return "abandoned architecture, empty streets, and preserved ruins";
  }

  return "location stills, maps, and archival atmosphere";
};

export const deriveStoryTags = (story: Pick<StorySeed, "title" | "hook" | "overview" | "location" | "era" | "lane" | "tags">): string[] => {
  const explicitTags = story.tags ?? [];
  const inferred = tagRules
    .filter((rule) => rule.pattern.test(`${story.title} ${story.hook} ${story.overview} ${story.location} ${story.era}`))
    .map((rule) => rule.tag);
  const laneTag =
    story.lane === "dark-archive"
      ? "abandoned"
      : story.lane === "regional-legends"
        ? "legend"
        : story.lane === "strange-newspaper-files"
          ? "archive"
          : "haunted";

  return Array.from(new Set([...explicitTags, laneTag, ...inferred]));
};

export const deriveStoryProfile = (
  story: Pick<StorySeed, "title" | "hook" | "overview" | "location" | "era" | "lane" | "tags" | "musicMood" | "visualStyle" | "packId">
): {
  packId?: string;
  tags: string[];
  musicMood: MusicMoodId;
  visualStyle: string;
} => {
  const tags = deriveStoryTags(story);
  const text = `${story.title} ${story.hook} ${story.overview} ${story.location} ${story.era} ${inferTokens(
    `${story.title} ${story.hook} ${story.overview}`
  ).join(" ")}`;

  return {
    packId: story.packId,
    tags,
    musicMood: story.musicMood ?? chooseMusicMood(tags, story.lane, text),
    visualStyle: story.visualStyle ?? chooseVisualStyle(tags, text)
  };
};

export const derivePacketProfile = (
  story: Pick<StoryPacket, "tags" | "musicMood" | "visualStyle" | "packId">
): {
  packId?: string;
  tags: string[];
  musicMood: MusicMoodId;
  visualStyle: string;
} => ({
  packId: story.packId,
  tags: story.tags,
  musicMood: story.musicMood,
  visualStyle: story.visualStyle
});
