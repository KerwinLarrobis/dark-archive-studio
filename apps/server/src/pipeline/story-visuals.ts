import type { NarrationArtifact, ReferenceBeatManifest, ReferenceVideoManifest, ScriptArtifact, StoryPacket, SubtitleCue } from "@dark-archive/shared";

export interface VisualBeat {
  id: string;
  index: number;
  sentenceIndex: number;
  text: string;
  sentenceText: string;
  startMs: number;
  endMs: number;
  durationSeconds: number;
  terms: string[];
  queries: string[];
}

const mergeReferenceTerms = (story: StoryPacket, beatText: string, referenceBeat?: ReferenceBeatManifest): string[] =>
  unique([
    referenceBeat?.visualQuery,
    ...(referenceBeat?.subjectHints ?? []),
    ...findVisualTerms(story, beatText)
  ]).slice(0, 6);

const mergeReferenceQueries = (story: StoryPacket, beatText: string, index: number, referenceBeat?: ReferenceBeatManifest): string[] =>
  unique([
    referenceBeat?.visualQuery,
    referenceBeat?.assetOverride?.query,
    ...(referenceBeat?.subjectHints ?? []),
    ...buildBeatQueries(story, beatText, index)
  ]).slice(0, 10);

const literalTargetRules: Array<{ pattern: RegExp; targets: string[] }> = [
  { pattern: /\brobert the doll|sailor suit\b/i, targets: ["Robert the Doll closeup", "museum doll case", "antique sailor doll"] },
  { pattern: /\b(old building|building|hotel|inn|mansion|manor|mill|schoolhouse|school)\b/i, targets: ["old building exterior", "historic building", "abandoned building exterior"] },
  { pattern: /\bhouse|home|farmhouse|cabin|residence\b/i, targets: ["old house exterior", "historic house", "dark house"] },
  { pattern: /\broom|bedroom|nursery|parlor|sitting room\b/i, targets: ["dark room interior", "old bedroom", "nursery interior"] },
  { pattern: /\bhall|hallway|corridor|ward|staircase|stairs\b/i, targets: ["dark hallway", "long corridor", "staircase interior"] },
  { pattern: /\bbasement|cellar|tunnel|well\b/i, targets: ["basement stairs", "cellar interior", "dark tunnel"] },
  { pattern: /\bchurch|chapel|cathedral|bell tower|rectory\b/i, targets: ["old church exterior", "church interior", "bell tower"] },
  { pattern: /\bfort|barracks|bunker|base|outpost\b/i, targets: ["historic fort exterior", "military barracks", "military bunker"] },
  { pattern: /\bhospital|sanatorium|asylum|ward\b/i, targets: ["abandoned hospital exterior", "hospital ward", "sanatorium corridor"] },
  { pattern: /\broad|roadside|highway|lane\b/i, targets: ["dark road at night", "empty roadside", "night road"] },
  { pattern: /\bbridge\b/i, targets: ["dark bridge", "bridge at night", "bridge silhouette"] },
  { pattern: /\bwoods|forest|treeline|pines\b/i, targets: ["dark woods", "night forest", "tree line at night"] },
  { pattern: /\bcave|cavern\b/i, targets: ["cave entrance", "dark cave interior"] },
  { pattern: /\bwindow|doorway|door\b/i, targets: ["dark doorway", "lit window at night", "old door"] },
  { pattern: /\bdoll|toy|music box\b/i, targets: ["creepy doll closeup", "antique doll", "haunted toy"] },
  { pattern: /\bphoto|photograph|portrait|camera\b/i, targets: ["grainy archival photograph", "old portrait", "camera flash"] },
  { pattern: /\bmonster|creature|cryptid|beast|ghoul\b/i, targets: ["realistic monster silhouette", "grainy creature sighting", "humanoid creature at night"] },
  { pattern: /\bfigure|shadow|apparition|ghost|watcher|entity\b/i, targets: ["shadow figure", "ghostly figure", "dark silhouette in doorway"] },
  { pattern: /\bdemon|devil|witch|nun|monk|priest|ritual|altar\b/i, targets: ["occult figure", "public domain demon engraving", "ritual altar"] },
  { pattern: /\bsoldier|sentry|uniform\b/i, targets: ["grainy soldier portrait", "military sentry", "ghost soldier"] },
  { pattern: /\bchain|iron|gate|cell\b/i, targets: ["iron gate", "chain closeup", "prison cell"] },
  { pattern: /\bradio|transmission|recording|static\b/i, targets: ["old radio set", "military radio", "recording equipment"] },
  { pattern: /\bmask|hooded|masked\b/i, targets: ["masked figure", "hooded silhouette", "mask closeup"] },
  { pattern: /\bwoman in white|white lady\b/i, targets: ["woman in white figure", "ghostly woman at night", "white dress apparition"] },
  { pattern: /\bblack-eyed child|black eyed child\b/i, targets: ["creepy child in doorway", "black-eyed child illustration", "grainy child figure at night"] },
  { pattern: /\bjersey devil|goatman|flatwoods monster|mothman\b/i, targets: ["named cryptid illustration", "realistic creature silhouette", "grainy monster documentary still"] },
  { pattern: /\bdybbuk box|cursed box\b/i, targets: ["cursed wooden box", "occult object closeup", "archive object photograph"] },
  { pattern: /\bdoll room|music box\b/i, targets: ["creepy doll room", "music box closeup", "antique doll photograph"] },
  { pattern: /\bletter|letters|apolog(?:y|ies)|mail\b/i, targets: ["handwritten apology letter", "stack of letters", "envelope closeup"] },
  { pattern: /\bglass case|display case|museum case\b/i, targets: ["museum display case", "glass case closeup", "museum room interior"] },
  { pattern: /\broadside watcher|strange man in the road|man in the road\b/i, targets: ["night roadside figure", "dark road watcher", "man in road silhouette"] }
];

const stopWords = new Set([
  "a",
  "about",
  "after",
  "all",
  "also",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "because",
  "been",
  "before",
  "being",
  "between",
  "but",
  "by",
  "for",
  "from",
  "had",
  "has",
  "have",
  "how",
  "into",
  "its",
  "less",
  "like",
  "looks",
  "made",
  "more",
  "most",
  "much",
  "no",
  "not",
  "now",
  "of",
  "off",
  "on",
  "one",
  "or",
  "out",
  "people",
  "place",
  "real",
  "really",
  "rows",
  "said",
  "some",
  "still",
  "than",
  "that",
  "the",
  "their",
  "them",
  "there",
  "they",
  "thing",
  "this",
  "those",
  "through",
  "to",
  "very",
  "visitors",
  "was",
  "were",
  "when",
  "why",
  "with",
  "without"
]);

const conceptRules: Array<{ pattern: RegExp; terms: string[] }> = [
  { pattern: /\brobert the doll|sailor suit|glass case\b/i, terms: ["Robert the Doll", "museum doll case", "creepy doll closeup"] },
  { pattern: /\bghost town|abandoned town|empty town\b/i, terms: ["ghost town", "abandoned town", "historic main street"] },
  { pattern: /\bgold rush|min(e|ing)|boom(ed)?\b/i, terms: ["gold rush town", "mine ruins", "historic mining town"] },
  { pattern: /\bmain street|storefront|storefronts|street|buildings|ruin|ruins\b/i, terms: ["main street", "abandoned buildings", "historic storefront"] },
  { pattern: /\blived-in|paused life|frozen|empty|emptied\b/i, terms: ["abandoned interior", "empty street", "historic house interior"] },
  { pattern: /\bcurse|curses|bad luck|souvenir|souvenirs|artifact|artifacts\b/i, terms: ["warning sign", "historic relic", "old bottle"] },
  { pattern: /\bwatched|noticed|window|watching\b/i, terms: ["empty window", "dark doorway", "abandoned house window"] },
  { pattern: /\bchurch|bell\b/i, terms: ["old church"] },
  { pattern: /\bhospital|sanatorium|asylum|ward\b/i, terms: ["abandoned hospital corridor", "sanatorium exterior", "institution hallway"] },
  { pattern: /\bfort|barracks|military|soldier|uniform|base|bunker\b/i, terms: ["historic fort", "military barracks", "grainy military photo"] },
  { pattern: /\bbuilding|hotel|house|home|room|bedroom|nursery|hallway|corridor|basement|cellar|cave|doorway|window\b/i, terms: ["old building exterior", "dark room interior", "hallway at night"] },
  { pattern: /\bphoto|photograph|picture|camera\b/i, terms: ["grainy archival photograph", "old portrait photograph", "historic photo", "ghost photograph"] },
  { pattern: /\bshadow|figure|lady|sentry|apparition|monk\b/i, terms: ["shadowy figure", "ghostly figure photograph", "dark hallway figure", "grainy figure photo"] },
  { pattern: /\britual|occult|mask|ceremony|altar|shrine\b/i, terms: ["ritual site", "mask illustration", "public domain occult engraving", "dark altar"] },
  { pattern: /\bghoul|demon|devil|nun|priest|witch|creature|monster|cryptid|child|watcher|entity\b/i, terms: ["public domain folklore illustration", "creepy figure illustration", "occult engraving", "grainy documentary figure"] },
  { pattern: /\bdoll|toy|nursery|music box\b/i, terms: ["creepy doll photograph", "old doll portrait", "haunted toy closeup"] },
  { pattern: /\bletter|letters|apolog(?:y|ies)|mail\b/i, terms: ["handwritten apology letter", "stack of letters", "museum letters"] },
  { pattern: /\broad|bridge|man in the road|strange man\b/i, terms: ["dark road figure", "bridge silhouette", "night roadside figure"] },
  { pattern: /\bsoldier ghost|ghost soldier|military ghost\b/i, terms: ["ghost soldier illustration", "grainy soldier portrait", "military apparition"] },
  { pattern: /\bshadow person|shadow man|hat man\b/i, terms: ["shadow person illustration", "dark doorway figure", "hallway silhouette"] },
  { pattern: /\bcreepy doll|haunted doll\b/i, terms: ["creepy doll photograph", "antique doll closeup", "doll room"] },
  { pattern: /\bmasked figure|masked man|hooded figure\b/i, terms: ["masked figure documentary photo", "hooded figure silhouette", "grainy masked portrait"] },
  { pattern: /\bhaunted child|ghost child|creepy child\b/i, terms: ["grainy child portrait", "ghost child illustration", "dark nursery documentary photo"] },
  { pattern: /\btrain|rail|depot\b/i, terms: ["train depot", "railroad"] },
  { pattern: /\bdesert|dust|wind|road|trail\b/i, terms: ["desert town", "empty road", "old trail"] },
  { pattern: /\bwitch|witches|devil|demon\b/i, terms: ["public domain illustration", "folklore engraving", "ritual site"] },
  { pattern: /\bcreature|monster|beast|horn|winged\b/i, terms: ["creature illustration", "folklore engraving", "night woods"] },
  { pattern: /\bwoman in white|white lady\b/i, terms: ["woman in white figure", "graveyard apparition", "night roadside figure"] },
  { pattern: /\bblack-eyed child|black eyed child\b/i, terms: ["creepy child in doorway", "grainy child figure", "dark porch"] },
  { pattern: /\bjersey devil|goatman|flatwoods monster|mothman\b/i, terms: ["named cryptid illustration", "documentary creature still", "woods silhouette"] },
  { pattern: /\bdybbuk box|cursed object|cursed box\b/i, terms: ["cursed wooden box", "occult object photo", "artifact closeup"] },
  { pattern: /\bdoll room|music box\b/i, terms: ["doll room", "music box closeup", "nursery unease"] }
];

const tokenVisualMap: Record<string, string> = {
  abandoned: "abandoned building",
  artifact: "historic relic",
  artifacts: "historic relic",
  building: "abandoned building",
  buildings: "abandoned buildings",
  church: "old church",
  cursed: "warning sign",
  curses: "warning sign",
  doorway: "dark doorway",
  door: "old door",
  empty: "empty street",
  gold: "gold rush town",
  house: "abandoned house",
  home: "historic house",
  room: "dark room interior",
  bedroom: "old bedroom",
  nursery: "nursery interior",
  hallway: "dark hallway",
  corridor: "long corridor",
  basement: "basement stairs",
  cellar: "cellar interior",
  cave: "cave entrance",
  hospital: "abandoned hospital corridor",
  interior: "abandoned interior",
  asylum: "institution hallway",
  sanatorium: "sanatorium exterior",
  livedin: "abandoned interior",
  military: "grainy military photo",
  fort: "historic fort",
  barracks: "military barracks",
  bunker: "military bunker",
  main: "main street",
  mine: "mine ruins",
  mining: "mine ruins",
  monster: "creature illustration",
  noticed: "empty window",
  photo: "grainy archival photograph",
  photograph: "grainy archival photograph",
  portrait: "old portrait photograph",
  ghost: "ghostly figure photograph",
  paused: "abandoned interior",
  relic: "historic relic",
  relics: "historic relic",
  ruin: "mine ruins",
  ruins: "mine ruins",
  shadow: "shadowy figure",
  figure: "shadowy figure",
  apparition: "ghostly figure photograph",
  monk: "public domain monk engraving",
  nun: "public domain nun engraving",
  priest: "public domain priest engraving",
  doll: "creepy doll photograph",
  toy: "haunted toy closeup",
  cryptid: "creature illustration",
  ghoul: "creepy figure illustration",
  child: "old portrait photograph",
  entity: "grainy documentary figure",
  watcher: "shadowy figure",
  masked: "masked figure documentary photo",
  hooded: "hooded figure silhouette",
  mask: "mask closeup",
  roadman: "night roadside figure",
  soldier: "grainy military photo",
  sentry: "historic fort",
  souvenirs: "historic relic",
  storefront: "historic storefront",
  storefronts: "historic storefront",
  street: "main street",
  town: "ghost town",
  witch: "folklore engraving",
  devil: "folklore engraving",
  demon: "folklore engraving",
  beast: "creature illustration",
  creature: "creature illustration",
  watched: "empty window",
  window: "empty window",
  road: "dark road at night",
  bridge: "dark bridge",
  woods: "dark woods",
  forest: "night forest",
  radio: "old radio set",
  chain: "chain closeup",
  stairs: "staircase interior",
  staircase: "staircase interior"
};

const normalizeToken = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]/g, "");

export const keywordTokens = (value: string): string[] =>
  value
    .split(/\s+/)
    .map(normalizeToken)
    .filter((token) => token.length > 2 && !stopWords.has(token));

const hasTerminalPunctuation = (value: string): boolean => /[.!?]["']?$/.test(value.trim());
const hasSoftBreak = (value: string): boolean => /[,;:]["']?$/.test(value.trim());

const unique = (values: Array<string | undefined>): string[] =>
  Array.from(
    new Set(
      values
        .map((value) => value?.trim())
        .filter((value): value is string => Boolean(value))
    )
  );

const buildLocationQueries = (story: StoryPacket): string[] => {
  const [place, region] = story.location.split(",").map((part) => part.trim());
  return unique([story.location, place, region]);
};

const buildStoryEntityQueries = (story: StoryPacket): string[] => {
  const title = story.title.replace(/^the\s+/i, "").trim();
  const simplified = title.replace(/\band\b.*$/i, "").trim();
  return unique([
    story.storyId === "robert-the-doll" ? "Robert the Doll" : undefined,
    story.storyId === "robert-the-doll" ? "Robert the Doll Key West" : undefined,
    story.storyId === "robert-the-doll" ? "Fort East Martello Museum" : undefined,
    title,
    simplified,
    /\b(jersey devil|goatman|flatwoods monster|mothman|brown lady|black monk|bell witch|dybbuk box|robert the doll)\b/i.test(title)
      ? title
      : undefined
  ]);
};

export const literalVisualTargets = (text: string): string[] =>
  unique(literalTargetRules.flatMap((rule) => (rule.pattern.test(text) ? rule.targets : []))).slice(0, 6);

const findVisualTerms = (story: StoryPacket, text: string): string[] => {
  const lowered = text.toLowerCase();
  const terms = [
    ...buildStoryEntityQueries(story).filter((query) => keywordTokens(query).some((token) => lowered.includes(token))),
    ...story.visualQueries.filter((query) => keywordTokens(query).some((token) => lowered.includes(token))),
    ...literalVisualTargets(text),
    ...conceptRules.flatMap((rule) => (rule.pattern.test(lowered) ? rule.terms : [])),
    ...keywordTokens(text).map((token) => tokenVisualMap[token]).filter(Boolean),
    ...buildStoryEntityQueries(story),
    ...story.visualQueries
  ];

  const exactPhrases = [
    /\bghost town\b/i.test(text) ? "ghost town" : undefined,
    /\bgold rush\b/i.test(text) ? "gold rush town" : undefined,
    /\bmain street\b/i.test(text) ? "main street" : undefined,
    /\babandoned buildings?\b/i.test(text) ? "abandoned buildings" : undefined,
    /\bwindow\b/i.test(text) ? "empty window" : undefined,
    /\bhospital|sanatorium|asylum\b/i.test(text) ? "abandoned hospital corridor" : undefined,
    /\bfort|barracks|military|bunker\b/i.test(text) ? "grainy military photo" : undefined,
    /\bphoto|photograph|figure|shadow|apparition|monk\b/i.test(text) ? "grainy archival photograph" : undefined
  ];

  return unique([...exactPhrases, ...terms]).slice(0, 5);
};

const buildBeatQueries = (story: StoryPacket, beatText: string, index: number): string[] => {
  const [fullLocation, shortLocation, region] = buildLocationQueries(story);
  const storyEntityQueries = buildStoryEntityQueries(story);
  const terms = findVisualTerms(story, beatText);
  const literalTargets = literalVisualTargets(beatText);
  const primary = terms[0] ?? story.visualQueries[0] ?? "historic place";
  const secondary = terms[1] ?? primary;
  const tertiary = terms[2] ?? secondary;
  const broadRegion = region ? `${region} ${primary}` : undefined;
  const exactLocationOnly = index === 0 ? fullLocation : undefined;
  const entityHeavyBeat = /\b(ghoul|demon|devil|witch|creature|monster|cryptid|figure|shadow|ghost|doll|nun|priest|monk|child|masked|mask|soldier|apparition)\b/i.test(
    beatText
  );
  const entityPrimary = storyEntityQueries[0] ?? primary;
  const folkloreArt =
    story.tags.some((tag) => ["creature", "demon", "witch", "legend", "cursed-object"].includes(tag)) &&
    terms.some((term) => /\billustration|engraving|folklore\b/i.test(term))
      ? `${shortLocation} ${primary}`
      : undefined;
  const publicDomainFolklore =
    folkloreArt && !/public domain/i.test(folkloreArt) ? `${folkloreArt} public domain illustration` : undefined;
  const archivalFigure =
    story.tags.some((tag) => ["figure", "photo", "military", "hospital"].includes(tag)) &&
    terms.some((term) => /\b(photo|photograph|figure|military|hospital|fort)\b/i.test(term))
      ? `${shortLocation} ${primary} archive photo`
      : undefined;
  const ghostPhoto =
    story.tags.some((tag) => ["ghost", "figure", "photo"].includes(tag)) &&
    terms.some((term) => /\b(photo|photograph|figure|ghost)\b/i.test(term))
      ? `${shortLocation} ghost photograph`
      : undefined;
  const entityIllustration =
    story.tags.some((tag) => ["creature", "demon", "witch", "figure", "ghost"].includes(tag)) &&
    terms.some((term) => /\b(illustration|engraving|figure|doll|creature|occult|monk|nun)\b/i.test(term))
      ? `${shortLocation} ${primary} public domain illustration`
      : undefined;
  const scaryStock =
    terms.some((term) => /\b(doll|figure|shadow|road|bridge|corridor|hospital|mask)\b/i.test(term))
      ? `${shortLocation} ${primary} eerie photo`
      : undefined;
  const entityIllustrationAlt = entityHeavyBeat ? `${primary} public domain engraving` : undefined;
  const grainyFigurePhoto = entityHeavyBeat ? `${shortLocation} ${primary} grainy archive photo` : undefined;
  const documentaryEntity = entityHeavyBeat ? `${shortLocation} ${primary} eerie documentary photo` : undefined;
  const realisticEntityStill = entityHeavyBeat ? `${shortLocation} ${primary} realistic eerie photo` : undefined;
  const foundFootageEntity = entityHeavyBeat ? `${shortLocation} ${primary} grainy found footage still` : undefined;
  const namedEntityArchive = entityHeavyBeat ? `${entityPrimary} archive photo` : undefined;
  const namedEntityIllustration = entityHeavyBeat ? `${entityPrimary} public domain illustration` : undefined;
  const namedEntityRealistic = entityHeavyBeat ? `${entityPrimary} realistic eerie photo` : undefined;
  const literalNoLocationQueries = literalTargets.flatMap((target) => [`${entityPrimary} ${target}`, `${target} at night`, `${target} documentary still`]);
  const literalExactQueries = literalTargets.flatMap((target) => [
    `${fullLocation} ${target}`,
    `${shortLocation} ${target}`,
    `${target} eerie photo`
  ]);
  const robertSpecificQueries =
    story.storyId === "robert-the-doll"
      ? unique([
          /\bdoll|face|stare|eyes|listening\b/i.test(beatText) ? "Robert the Doll closeup" : undefined,
          /\bdoll|face|stare|eyes|listening\b/i.test(beatText) ? "Robert the Doll museum case" : undefined,
          /\bphoto|photograph|camera|picture\b/i.test(beatText) ? "Robert the Doll photograph" : undefined,
          /\bletter|letters|apolog(?:y|ies)|mail\b/i.test(beatText) ? "Robert the Doll letters" : undefined,
          /\bletter|letters|apolog(?:y|ies)|mail\b/i.test(beatText) ? "handwritten apology letter" : undefined,
          /\bglass case|room|museum|display\b/i.test(beatText) ? "Fort East Martello museum room" : undefined
        ])
      : [];

  return unique([
    exactLocationOnly,
    ...storyEntityQueries,
    `${fullLocation} ${primary}`,
    `${shortLocation} ${secondary}`,
    broadRegion,
    `${fullLocation} historic ${tertiary}`,
    namedEntityArchive,
    namedEntityIllustration,
    namedEntityRealistic,
    publicDomainFolklore,
    archivalFigure,
    ghostPhoto,
    entityIllustration,
    entityIllustrationAlt,
    grainyFigurePhoto,
    documentaryEntity,
    realisticEntityStill,
    foundFootageEntity,
    scaryStock,
    ...robertSpecificQueries,
    ...literalNoLocationQueries,
    ...literalExactQueries,
    `historic ${primary}`
  ]).slice(0, 9);
};

const splitSentenceCues = (sentenceCues: SubtitleCue[], sentenceIndex: number): SubtitleCue[][] => {
  if (sentenceCues.length <= 1) {
    return sentenceCues.length ? [sentenceCues] : [];
  }

  const sentenceDuration = sentenceCues.at(-1)!.endMs - sentenceCues[0]!.startMs;
  if (sentenceIndex === 0 || sentenceDuration <= 5200) {
    return [sentenceCues];
  }

  const chunks: SubtitleCue[][] = [];
  let current: SubtitleCue[] = [];
  const targetDurationMs = sentenceIndex === 1 ? 3600 : 4100;
  const maxDurationMs = sentenceIndex === 1 ? 4700 : 5600;
  const minRemainingMs = 2200;

  for (const [index, cue] of sentenceCues.entries()) {
    current.push(cue);
    const duration = current.at(-1)!.endMs - current[0].startMs;
    const remainingDuration = sentenceCues.at(-1)!.endMs - cue.endMs;
    const nextCue = sentenceCues[index + 1];
    const readyForBreak =
      remainingDuration >= minRemainingMs &&
      (duration >= maxDurationMs ||
        (duration >= targetDurationMs &&
          (hasSoftBreak(cue.text) || hasTerminalPunctuation(cue.text) || (nextCue ? /^[A-Z"']/.test(nextCue.text.trim()) : false))));

    if (readyForBreak) {
      chunks.push(current);
      current = [];
    }
  }

  if (current.length > 0) {
    chunks.push(current);
  }

  if (chunks.length > 1) {
    const merged: SubtitleCue[][] = [];
    for (const chunk of chunks) {
      const duration = chunk.at(-1)!.endMs - chunk[0].startMs;
      if (duration < 2100 && merged.length > 0) {
        merged.at(-1)!.push(...chunk);
        continue;
      }

      merged.push(chunk);
    }
    return merged;
  }

  return chunks;
};

const matchSentenceCues = (script: ScriptArtifact, cues: SubtitleCue[]): Array<{ sentenceText: string; cues: SubtitleCue[] }> => {
  const sentences = script.sentenceBlocks.filter(Boolean);
  const groups: Array<{ sentenceText: string; cues: SubtitleCue[] }> = [];
  let cursor = 0;

  for (const sentenceText of sentences) {
    const sentenceCues: SubtitleCue[] = [];
    const sentenceTokenCount = Math.max(keywordTokens(sentenceText).length, 1);
    let tokenCount = 0;

    while (cursor < cues.length) {
      const cue = cues[cursor];
      sentenceCues.push(cue);
      tokenCount += Math.max(keywordTokens(cue.text).length, 1);
      cursor += 1;

      if (hasTerminalPunctuation(cue.text) || tokenCount >= sentenceTokenCount) {
        break;
      }
    }

    groups.push({
      sentenceText,
      cues: sentenceCues.length > 0 ? sentenceCues : cues[cursor] ? [cues[cursor++]] : []
    });
  }

  if (cursor < cues.length) {
    const remainder = cues.slice(cursor);
    if (groups.length > 0) {
      groups.at(-1)!.cues.push(...remainder);
    } else {
      groups.push({ sentenceText: script.text, cues: remainder });
    }
  }

  return groups.filter((group) => group.cues.length > 0);
};

export const buildVisualBeats = (
  story: StoryPacket,
  script: ScriptArtifact,
  narration: NarrationArtifact,
  referenceManifest?: ReferenceVideoManifest
): VisualBeat[] => {
  if (referenceManifest) {
    const groupedCues = narration.cueGroups ?? [];
    const referenceBeats = referenceManifest.beats;
    const beats = referenceBeats.map((referenceBeat, index) => {
      const cueGroup = groupedCues[index];
      const text = (referenceBeat.subtitleText ?? referenceBeat.narrationText).replace(/\s+/g, " ").trim();
      const startMs = cueGroup?.startMs ?? 0;
      const endMs =
        cueGroup?.endMs ??
        (index === referenceBeats.length - 1 ? Math.round(narration.durationSeconds * 1000) : startMs + 2200);

      return {
        id: referenceBeat.id,
        index,
        sentenceIndex: index,
        text,
        sentenceText: referenceBeat.narrationText,
        startMs,
        endMs,
        durationSeconds: Math.max((endMs - startMs) / 1000, 1.8),
        terms: mergeReferenceTerms(story, text, referenceBeat),
        queries: mergeReferenceQueries(story, text, index, referenceBeat)
      } satisfies VisualBeat;
    });

    if (beats.length > 0) {
      const finalEndMs = Math.max(...beats.map((beat) => beat.endMs), Math.round(narration.durationSeconds * 1000));
      beats[beats.length - 1] = {
        ...beats[beats.length - 1]!,
        endMs: finalEndMs,
        durationSeconds: Math.max((finalEndMs - beats[beats.length - 1]!.startMs) / 1000, 1.8)
      };
    }

    return beats;
  }

  const sentenceGroups = matchSentenceCues(script, narration.cues);
  const beats: VisualBeat[] = [];
  let beatIndex = 0;

  for (const [sentenceIndex, group] of sentenceGroups.entries()) {
    const referenceBeat = referenceManifest?.beats[sentenceIndex];
    const chunks = splitSentenceCues(group.cues, sentenceIndex);
    for (const cues of chunks) {
      const text = (referenceBeat?.subtitleText ?? cues.map((cue) => cue.text.trim()).join(" ")).replace(/\s+/g, " ").trim();
      const startMs = cues[0].startMs;
      const endMs = cues.at(-1)!.endMs;
      beats.push({
        id: referenceBeat?.id ?? `beat-${beatIndex + 1}`,
        index: beatIndex,
        sentenceIndex,
        text,
        sentenceText: group.sentenceText,
        startMs,
        endMs,
        durationSeconds: Math.max((endMs - startMs) / 1000, 1.6),
        terms: mergeReferenceTerms(story, text, referenceBeat),
        queries: mergeReferenceQueries(story, text, beatIndex, referenceBeat)
      });
      beatIndex += 1;
    }
  }

  if (beats.length === 0) {
    const fallbackText = script.sentenceBlocks[0] ?? story.hook;
    return [
      {
        id: "beat-1",
        index: 0,
        sentenceIndex: 0,
        text: fallbackText,
        sentenceText: fallbackText,
        startMs: 0,
        endMs: Math.round(narration.durationSeconds * 1000),
        durationSeconds: narration.durationSeconds,
        terms: mergeReferenceTerms(story, fallbackText, referenceManifest?.beats[0]),
        queries: mergeReferenceQueries(story, fallbackText, 0, referenceManifest?.beats[0])
      }
    ];
  }

  return beats;
};
