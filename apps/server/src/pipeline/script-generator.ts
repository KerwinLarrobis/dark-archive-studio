import path from "node:path";
import {
  VARIANT_PRESETS,
  type CandidateBeatPreview,
  type CandidateScriptPreview,
  type ResearchPack,
  type ReferenceVideoManifest,
  type ScriptArtifact,
  type StoryPacket,
  type VariantKind
} from "@dark-archive/shared";
import { appConfig } from "../config.js";
import { countWords, splitIntoSentences } from "../utils/text-utils.js";
import { writeTextFile } from "../utils/fs-utils.js";

interface FactualSkeleton {
  corePremise: string;
  strongestFactualAnchor: string;
  repeatedDisturbingDetail: string;
  contradictionOrUnresolvedPoint: string;
  endingImplication: string;
  requiredContextFacts: string[];
}

interface ParsedScriptPayload {
  hookTitle?: string;
  hookBody?: string;
  lines?: string[];
  skeleton?: Partial<FactualSkeleton>;
}

const metaPattern =
  /\b(ai|visuals?|stock|documentary(?:-style)?|channel|pipeline|narration|scene|caption|production|storytelling|cinematic|shorts?)\b|works perfectly|ideal for|its charm comes from|its power comes from|it works because|is powerful because|the story works|the payoff comes|the strongest image|the strongest reports|the place itself|the setting carries|the story feels strongest|its appeal comes from|somehow makes it|small-town theater|without needing|staying power|survives mainly|print culture|attached to a real location|the story balances|visual anchor|visual identity|lands best|lands immediately|lands quickly|instantly visual|part of the appeal|the mood arrives|documentary enough|archival-photo potential|visual potential|has everything a spooky short wants|works as a dark archive short|works as a .* short|the whole story feel/i;

const eerieKeywords = [
  "ghost",
  "haunted",
  "devil",
  "demon",
  "witch",
  "creature",
  "monster",
  "beast",
  "figure",
  "shadow",
  "scream",
  "whisper",
  "watched",
  "answered",
  "ritual",
  "bell",
  "church",
  "graveyard",
  "road",
  "fort",
  "barracks",
  "hospital",
  "sanatorium",
  "asylum",
  "photograph",
  "photo",
  "mask",
  "curse"
];
const revealPattern = /\b(answered|returned|followed|stood|appeared|vanished|watched|wrong|human|scream|warning|never left)\b/i;
const blandPattern =
  /\b(legend centers|story centers|story works because|story works|people say|it works because|it feels|reputation|famous|generic|sounds wrong|feels wrong|the story gets worse|the story stayed alive|the part people repeat|stopped feeling|starts feeling|what makes it feel|what survives|it survived because|the unsettling part|the case lasts because|what keeps the case alive|the story keeps returning|spooky short wants|archival-photo potential|visual potential|documentary enough)\b/i;
const sensoryPattern = /\b(stairs|corridor|ward|bridge|woods|road|bells?|photo|photograph|figure|shadow|mask|doll|horn|wings?|doorway|window|voice|footsteps)\b/i;
const curiosityPattern = /\b(dont|don't|never|what|who|why|wrong|waiting|alone|after dark|inside|watching|there|moved|stood)\b/i;
const dangerousRevealPattern = /\b(apologize|breathing|answered|moving|watching|wrong|stairs|shadow|horn|wings|voice|doorway|empty)\b/i;
const factualAnchorPattern =
  /\b(found dead|was found|were found|body|bodies|photograph|photo|wore|wearing|recovered|note|letters?|testimony|testified|ghost named|accus|killer|killed|broke|neck|exhumed|examination|autopsy|convicted|trial|jury|witnesses described|described|reported|saw|recorded|captured|published|appeared|written instructions|mask|chair|doll)\b/i;
const contradictionPattern =
  /\b(still|same direction|same figure|same man|did not fit|never fully|hard to dismiss|harder to dismiss|survived skepticism|kept the case alive|refused to line up|contradiction|unresolved|never identified|unidentified|never settled|no one matching|nobody remembered seeing|unmanned|missing keepers|missing gear)\b/i;
const accusationPattern =
  /\b(ghost accused|said .*ghost|named the killer|accused .* of killing|testimony said|testified that|witnesses described|said .* had killed|said .* killed her|said .* killed him|said .* killed them)\b/i;
const examinationPattern = /\b(exhumed|examination|autopsy|neck|body was examined|found that .* neck|medical finding)\b/i;
const legalOutcomePattern = /\b(convicted|trial|jury|same direction|same man|legal outcome|pointed at)\b/i;
const discoveryPattern = /\b(found dead|was found|were found|skull was discovered|skull found|body was found|body was discovered|discovered inside|relief vessel reached|unmanned|missing keepers|found in|was recovered|were recovered|found badly injured|badly injured near)\b/i;
const objectEvidencePattern = /\b(mask|masks|note|instructions|letters?|chair|doll|photograph|photo|skull|graffiti|clock|gear|labels removed|coded notes|eye masks|tree)\b/i;
const findingDetailPattern =
  /\b(found that|broken|fracture|injury|poison|neck|eye masks|timed instructions|stopped clock|labels removed|coded notes|graffiti|double exposure|processing error|not a photographic|not a photo(?:graphic)? error|no evidence of (?:double exposure|manipulation))\b/i;
const reflectiveCasePattern =
  /\b((?:the|this|that)?\s*(?:case|file|image|photograph|story)\s+(?:lasted|stayed alive|survives|survived|stayed active)|last(?:ed|s)\s+because|stayed alive because|kept the (?:case|file) alive|public memory|public imagination|forcing the same question|one of those photo cases|evidence outlasted|what makes it hard to dismiss|the case lives in)\b/i;
const unresolvedCasePattern =
  /\b(unidentified|identity .* unresolved|remained unresolved|never identified|never settled|did not line up|never lined up|no one matching|nobody remembered seeing|still missing|unmanned|kept returning|same accusation|same death)\b/i;
const specificCaseDetailPattern =
  /\b(burned belongings|removed labels?|coded notes?|multiple aliases|four men|dying statement|standing there at the time|broken neck|lead eye masks?|capsules|signal|relief vessel|stopped clock|outdoor gear|found badly injured|formal suits|homemade lead eye masks?|ghost accused|accused .* of killing)\b/i;
const genericCaseWrapupPattern =
  /\b(what makes it hard to dismiss|that is why the case still gets repeated|that is the part people still cannot dismiss cleanly|evidence outlasted the explanation|image and the file keep forcing the same question)\b/i;
const bannedFillerFragments = [
  "what makes this scary",
  "what kept the case alive",
  "the detail people could not explain",
  "the thing that still bothers people",
  "this is why the story lasted",
  "this is where the story gets strange",
  "this is where it gets disturbing",
  "the unsettling part",
  "the detail that refused to go away",
  "this is the detail people couldn't explain",
  "this is the detail people could not explain",
  "this is what made the story so scary",
  "the file stayed open because of",
  "what still bothers people is",
  "this is where the file stops",
  "that is what keeps the case alive",
  "that is what keeps the story alive",
  "the part that sticks is",
  "the part that sticks",
  "the part people keep repeating",
  "the case kept returning to",
  "the case survives on",
  "the file persisted because",
  "the case persisted because",
  "people keep returning to",
  "the case survived because",
  "the story survived because",
  "the case lasted because",
  "the file lasted because",
  "the enduring problem is",
  "the contaminating detail is",
  "the case turns on",
  "the file turns on",
  "that is why the case",
  "that is why the file"
];
const stopwordPattern = /\b(the|a|an|and|or|to|of|for|with|into|from|that|this|those|these|was|were|is|are|be|been|being|after|before|during|when|where|while|over|under|around|through|then|than|still|later)\b/gi;

const shortLocation = (story: StoryPacket): string => story.location.split(",")[0]!.trim();
const shortTitleAnchor = (story: StoryPacket): string =>
  story.title
    .replace(/\s+and\s+.*$/i, "")
    .replace(/^whispers at\s+/i, "")
    .replace(/^the\s+/i, "")
    .trim();

const normalizeSentence = (value: string): string => {
  const trimmed = value.replace(/\s+/g, " ").replace(/\.+$/g, "").trim();
  if (!trimmed) {
    return "";
  }

  return `${trimmed[0]!.toUpperCase()}${trimmed.slice(1)}.`;
};

const parseJsonBlock = (value: string): { hookTitle?: string; hookBody?: string; lines?: string[] } | undefined => {
  const trimmed = value.trim();
  const direct = trimmed.match(/\{[\s\S]*\}$/);
  if (direct) {
    try {
      return JSON.parse(direct[0]) as { hookTitle?: string; hookBody?: string; lines?: string[] };
    } catch {
      return undefined;
    }
  }

  const fenced = trimmed.match(/```json\s*([\s\S]*?)```/i);
  if (fenced) {
    try {
      return JSON.parse(fenced[1]!) as { hookTitle?: string; hookBody?: string; lines?: string[] };
    } catch {
      return undefined;
    }
  }

  return undefined;
};

const hasBannedFiller = (value: string): boolean => {
  const lowered = value.toLowerCase();
  return bannedFillerFragments.some((fragment) => lowered.includes(fragment));
};

const signalTokensForLine = (value: string): string[] => {
  const lowered = value.toLowerCase();
  const seeded = new Set<string>();

  if (accusationPattern.test(value)) {
    ["accused", "killing", "killer", "named"].forEach((token) => seeded.add(token));
  }
  if (examinationPattern.test(value)) {
    ["exhumed", "examination", "autopsy", "neck", "broken"].forEach((token) => seeded.add(token));
  }
  if (legalOutcomePattern.test(value)) {
    ["convicted", "trial", "jury", "same man"].forEach((token) => seeded.add(token));
  }
  if (discoveryPattern.test(value)) {
    ["found", "dead", "body", "discovered", "recovered"].forEach((token) => seeded.add(token));
  }
  if (objectEvidencePattern.test(value)) {
    ["photograph", "photo", "note", "letters", "mask", "doll", "chair"].forEach((token) => seeded.add(token));
  }
  if (findingDetailPattern.test(value)) {
    ["found", "broken", "fracture", "neck", "injury", "notes", "labels"].forEach((token) => seeded.add(token));
  }

  lowered
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(stopwordPattern, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 4)
    .slice(0, 8)
    .forEach((token) => seeded.add(token));

  return [...seeded];
};

const uniqueLines = (values: Array<string | undefined>): string[] => {
  const seen = new Set<string>();
  const lines: string[] = [];

  for (const value of values) {
    if (!value) {
      continue;
    }
    const normalized = normalizeSentence(value);
    if (!normalized) {
      continue;
    }

    const key = normalized.toLowerCase();
    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    lines.push(normalized);
  }

  return lines;
};

const danglingHookWords = new Set(["a", "an", "the", "of", "to", "in", "on", "at", "with", "for", "from", "that"]);

const trimHook = (value: string, maxChars: number, maxWords: number, ellipsis = false): string => {
  const cleaned = value.replace(/[“”"']/g, "").replace(/\s+/g, " ").trim();
  const words = cleaned.split(/\s+/).filter(Boolean).slice(0, maxWords);
  let result = words.join(" ").trim();
  let truncated = false;
  if (result.length > maxChars) {
    result = result.slice(0, maxChars).replace(/\s+\S*$/, "").trim();
    truncated = true;
  }

  const trailingWord = result.split(/\s+/).at(-1)?.toLowerCase();
  if (trailingWord && danglingHookWords.has(trailingWord)) {
    result = result.replace(new RegExp(`\\b${trailingWord}$`, "i"), "").trim();
    truncated = true;
  }

  return ellipsis && truncated ? `${result}...` : result;
};

const hookCase = (value: string): string =>
  value
    .split(/\s+/)
    .map((word) => (word.length <= 3 ? word.toUpperCase() : word.toUpperCase()))
    .join(" ");

const sharpenSeedLine = (value: string, story: StoryPacket): string => {
  const replacements: Array<[RegExp, string]> = [
    [/^the legend centers on\s+/i, ""],
    [/^the story centers on\s+/i, ""],
    [/^the legend is tied to\s+/i, ""],
    [/^the story is tied to\s+/i, ""],
    [/^reports included\s+/i, "Witnesses described "],
    [/^later stories focused on\s+/i, "Later reports fixated on "],
    [/^people remembered it because\s+/i, "It stuck because "],
    [/^the strongest version of the legend\s+/i, "The darkest version of the story "],
    [/^[^,.;:]*\bstory works because\s+/i, ""],
    [/^it feels more frightening because\s+/i, ""],
    [/^the location carries most of the dread before the legend even starts\b/i, `${shortLocation(story)} already looked wrong before anyone named what was haunting it`],
    [/^the setting works because\s+/i, ""],
    [/^its power comes from\s+/i, ""],
    [/^its appeal comes from\s+/i, ""],
    [/^the story survives because\s+/i, "It survived because "],
    [/^the case survives because\s+/i, "It survived because "],
    [/^the case lasts because\s+/i, ""],
    [/^the case stayed active because\s+/i, ""],
    [/^the file stayed active because\s+/i, ""],
    [/^what kept the file open was\s+/i, ""],
    [/^what kept the file active was\s+/i, ""],
    [/^the case still turns on\s+/i, ""],
    [/^what keeps the case alive is\s+/i, ""],
    [/^what keeps the story alive is\s+/i, ""],
    [/^the case lives in[:\s]*/i, ""],
    [/^the file lives in[:\s]*/i, ""],
    [/^the story keeps returning to\s+/i, "The case kept returning to "],
    [/^even skeptical retellings have to deal with the fact that\s+/i, ""],
    [/^even skeptical versions have to deal with the fact that\s+/i, ""],
    [/^the unsettling part is not .*?\.\s*it is\s+/i, ""],
    [/^the unsettling part is not\s+/i, ""],
    [/^the masks matter because\s+/i, "The masks "],
    [/^the photograph matters because\s+/i, "The photograph "],
    [/^the figure matters because\s+/i, "The figure "]
  ];

  let line = value.replace(/\s+/g, " ").trim();
  for (const [pattern, replacement] of replacements) {
    line = line.replace(pattern, replacement);
  }

  line = line
    .replace(/^it is the way\s+/i, "")
    .replace(/^that is what keeps it alive[:\s]*/i, "")
    .replace(/^that is what keeps the case alive[:\s]*/i, "")
    .replace(/^that is why the case lasted[:\s]*/i, "")
    .replace(/\bthat the\b/gi, "the")
    .replace(/\bit works because\b/gi, "")
    .replace(/\bits power comes from\b/gi, "")
    .replace(/\bits appeal comes from\b/gi, "")
    .replace(/\s+,/g, ",")
    .replace(/\s{2,}/g, " ")
    .trim();

  return line;
};

export class ScriptGenerator {
  private canUseOpenAi(allowOpenAi = true): boolean {
    if (!allowOpenAi) {
      return false;
    }

    return Boolean(appConfig.openAiApiKey) && appConfig.mode !== "mock";
  }

  private buildRobertGoldenSentences(): string[] {
    return [
      normalizeSentence("People still apologize to Robert the Doll before they leave the room"),
      normalizeSentence("He sits behind glass in Key West in a little sailor suit, with the kind of face that looks different the second time you stare at it"),
      normalizeSentence("The story says the trouble starts when visitors laugh, point, or snap a photo without asking first"),
      normalizeSentence("Then the letters start arriving, with people begging the doll to take the bad luck back"),
      normalizeSentence("That is what makes Robert feel worse than a toy, because the fear around him sounds embarrassed instead of theatrical"),
      normalizeSentence("If it is only a doll, why do so many adults leave the museum talking softly like he might still be listening")
    ];
  }

  private buildReferenceSentences(referenceManifest: ReferenceVideoManifest): string[] {
    return referenceManifest.beats.map((beat) => normalizeSentence(beat.narrationText));
  }

  private buildCategoryTemplateSentences(story: StoryPacket): string[] | undefined {
    const place = shortLocation(story);
    const anchor = shortTitleAnchor(story) || place;

    if (story.tags.includes("doll") || story.tags.includes("cursed-object")) {
      return [
        normalizeSentence(`The detail that kept ${anchor} in circulation was not the object itself. It was what people did after handling it`),
        normalizeSentence("Accounts around it keep returning to apologies, warnings, or requests to undo something"),
        normalizeSentence("That gives the case a trail of behavior instead of a single spooky claim"),
        normalizeSentence("The tone of those accounts matters because they read embarrassed, not theatrical"),
        normalizeSentence("That is the part skeptics still have to account for: why the same kind of reaction keeps showing up around one object"),
        normalizeSentence("If it meant nothing, it should not keep producing the same kind of warning")
      ];
    }

    if (story.tags.includes("military")) {
      return [
        normalizeSentence(`The report that lasts at ${anchor} starts with a post that should have been empty`),
        normalizeSentence("Witnesses described a sentry where no relief had been assigned"),
        normalizeSentence("What keeps the case alive is how ordinary the figure looked at first"),
        normalizeSentence("Men on duty treated it like a real posting until the behavior stopped matching a living guard"),
        normalizeSentence("That is why the account reads less like folklore and more like a routine detail failing in one specific way"),
        normalizeSentence("If the post was empty, somebody still explained it as if a man had been standing there")
      ];
    }

    if (story.tags.includes("hospital")) {
      return [
        normalizeSentence(`The account that lasts from ${anchor} is not about a noise. It is about a figure reported at the same end of the ward`),
        normalizeSentence("Witnesses did not remember a blur. They remembered placement"),
        normalizeSentence("That turns the story into a location problem instead of a mood piece"),
        normalizeSentence("Later retellings still circle the same corridor, room, or stairwell instead of expanding into bigger folklore"),
        normalizeSentence("What keeps it unsettling is the consistency of the setting, not the emotion around it"),
        normalizeSentence("If the building was empty, the same part of it should not keep showing up in the file")
      ];
    }

    if (story.tags.includes("photo") && story.tags.includes("figure")) {
      return [
        normalizeSentence(`The part people still argue over in ${anchor} is the photograph, not the rumor around it`),
        normalizeSentence("The figure in the frame matters because nobody present remembered seeing it when the shutter closed"),
        normalizeSentence("That gives the story a physical point of reference"),
        normalizeSentence("Every retelling returns to the same problem: whether the shape is a defect, a person, or something placed there too neatly"),
        normalizeSentence("The case stayed alive because the image keeps asking the same question no one settles cleanly"),
        normalizeSentence("If the photograph is ordinary, it should not keep dragging attention back to the same figure")
      ];
    }

    if (story.tags.includes("demon") || story.tags.includes("witch") || story.tags.includes("ritual")) {
      return [
        normalizeSentence(`What kept ${anchor} in local memory was not the folklore name. It was the incident attached to it`),
        normalizeSentence("Warnings turned serious when witnesses started repeating one place, one hour, and one specific behavior"),
        normalizeSentence("That detail matters more than the creature description"),
        normalizeSentence("Versions that lasted usually preserve the same ground, the same act, or the same consequence"),
        normalizeSentence("That is why the case sticks: the setting behaves less like scenery and more like evidence"),
        normalizeSentence("If it were only a tale, the instructions around it would not stay so precise")
      ];
    }

    if (story.tags.includes("creature")) {
      return [
        normalizeSentence(`What makes the ${anchor} case hard to file away is how specific the witness descriptions stayed`),
        normalizeSentence("People did not just say monster. They repeated the same posture, height, or movement"),
        normalizeSentence("That is the part that keeps the report from collapsing into folklore immediately"),
        normalizeSentence("Across versions, the setting shifts a little, but the body language usually does not"),
        normalizeSentence("That consistency is what kept the case alive under skepticism"),
        normalizeSentence("If the witnesses invented it, they still converged on the same impossible shape")
      ];
    }

    if (story.tags.includes("road") || story.tags.includes("bridge")) {
      return [
        normalizeSentence(`The story attached to ${anchor} lasts because the location behaves like part of the evidence`),
        normalizeSentence("Drivers and walkers keep returning to the same stretch, the same marker, or the same point where something appears"),
        normalizeSentence("That makes the case more than atmosphere"),
        normalizeSentence("The setting is measurable, which is why the account keeps sounding reportable instead of purely mythical"),
        normalizeSentence("What survives skepticism is how often the story returns to the same physical spot"),
        normalizeSentence("If nothing happened there, the road should not keep producing the same warning")
      ];
    }

    if (story.tags.includes("church") || story.tags.includes("graveyard")) {
      return [
        normalizeSentence(`The part of ${anchor} people keep returning to is not the architecture. It is the repeated claim tied to one section of the grounds`),
        normalizeSentence("The account stays alive because the witness detail stays local: one gate, one grave, one stair, one figure"),
        normalizeSentence("That keeps the story from diffusing into generic folklore"),
        normalizeSentence("Even skeptical versions tend to preserve the same piece of geography"),
        normalizeSentence("That is why the case lingers. The map of it remains specific"),
        normalizeSentence("If it were only atmosphere, the same spot would not keep collecting the same report")
      ];
    }

    if (story.tags.includes("ghost-town") || story.tags.includes("abandoned")) {
      return [
        normalizeSentence(`What makes ${anchor} stick is not that it is abandoned. It is the report attached to the abandonment`),
        normalizeSentence("The case usually turns on one room, one road, one window, or one witness account that refuses to stay background scenery"),
        normalizeSentence("That is the difference between a ruin and a story file"),
        normalizeSentence("The unsettling part is how quickly the empty place becomes secondary to one precise detail"),
        normalizeSentence("That detail is what survived when the rest of the folklore thinned out"),
        normalizeSentence("If the site were only empty, the same missing piece would not keep resurfacing")
      ];
    }

    if (story.tags.includes("archive") || story.tags.includes("mystery") || story.tags.includes("witness")) {
      return [
        normalizeSentence(`The detail that kept ${anchor} in circulation was the part that did not fit the file cleanly`),
        normalizeSentence("Accounts around it return to one fact, one image, or one contradiction more than the surrounding folklore"),
        normalizeSentence("That is what turns the case into something people keep reopening"),
        normalizeSentence("The strongest versions are specific about what was seen, found, or reported"),
        normalizeSentence("That specificity is what makes the story hard to dismiss cleanly even when the explanation changes"),
        normalizeSentence("If the case were ordinary, the same contradiction would not keep surviving every retelling")
      ];
    }

    return undefined;
  }

  private collectEvidenceLines(story: StoryPacket): string[] {
    return uniqueLines(
      [...story.keyFacts, ...story.notableMoments, story.hook, story.overview]
        .flatMap((line) => splitIntoSentences(sharpenSeedLine(line, story)))
        .map((line) => line.replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .filter((line) => !metaPattern.test(line))
    );
  }

  private collectConcreteEvidenceLines(story: StoryPacket): string[] {
    return this.collectEvidenceLines(story).filter(
      (line) => !genericCaseWrapupPattern.test(line) && !reflectiveCasePattern.test(line)
    );
  }

  private collectStoryKeyFactLines(story: StoryPacket): string[] {
    return uniqueLines(
      [...story.keyFacts, story.hook]
        .flatMap((line) => splitIntoSentences(sharpenSeedLine(line, story)))
        .filter(Boolean)
        .filter((line) => !metaPattern.test(line))
        .filter((line) => !hasBannedFiller(line))
    );
  }

  private evidenceScore(line: string, story: StoryPacket): number {
    const lowered = line.toLowerCase();
    let score = this.scoreLine(line, story);
    if (factualAnchorPattern.test(line)) {
      score += 30;
    }
    if (contradictionPattern.test(line)) {
      score += 18;
    }
    if (unresolvedCasePattern.test(line)) {
      score += 16;
    }
    if (specificCaseDetailPattern.test(line)) {
      score += 18;
    }
    if (/\b(found dead|body|bodies|photograph|photo|note|letters?|mask|doll|chair|neck|exhumed|examination|autopsy|convicted|trial|jury|witnesses described|testimony)\b/i.test(line)) {
      score += 18;
    }
    if (/^(it|that|this)\b/i.test(lowered)) {
      score -= 10;
    }
    if (/^(the case|the story)\b/i.test(lowered)) {
      score -= 8;
    }
    if (blandPattern.test(line)) {
      score -= 20;
    }
    if (reflectiveCasePattern.test(line) && !factualAnchorPattern.test(line) && !specificCaseDetailPattern.test(line)) {
      score -= 22;
    }
    if (genericCaseWrapupPattern.test(line)) {
      score -= 24;
    }
    if (line.length > 170) {
      score -= 14;
    } else if (line.length > 140) {
      score -= 8;
    }
    if ((line.match(/,/g)?.length ?? 0) >= 3) {
      score -= 8;
    }
    return score;
  }

  private pickBestUnused(
    lines: string[],
    used: Set<string>,
    scorer: (line: string) => number,
    predicate?: (line: string) => boolean
  ): string | undefined {
    return [...lines]
      .filter((line) => !used.has(line.toLowerCase()))
      .filter((line) => (predicate ? predicate(line) : true))
      .sort((left, right) => scorer(right) - scorer(left))[0];
  }

  private selectRequiredContextFacts(story: StoryPacket, evidenceLines?: string[]): string[] {
    const lines = evidenceLines ?? this.collectConcreteEvidenceLines(story);
    const storyFacts = this.collectStoryKeyFactLines(story);
    const selections = uniqueLines([
      storyFacts.find((line) => discoveryPattern.test(line)),
      storyFacts.find((line) => accusationPattern.test(line)),
      storyFacts.find((line) => examinationPattern.test(line)),
      storyFacts.find((line) => legalOutcomePattern.test(line)),
      storyFacts.find((line) => specificCaseDetailPattern.test(line) || findingDetailPattern.test(line)),
      storyFacts.find((line) => objectEvidencePattern.test(line)),
      storyFacts.find((line) => contradictionPattern.test(line) || unresolvedCasePattern.test(line)),
      lines.find((line) => discoveryPattern.test(line)),
      lines.find((line) => accusationPattern.test(line)),
      lines.find((line) => examinationPattern.test(line)),
      lines.find((line) => legalOutcomePattern.test(line)),
      lines.find((line) => specificCaseDetailPattern.test(line) || findingDetailPattern.test(line)),
      lines.find((line) => objectEvidencePattern.test(line)),
      lines.find((line) => contradictionPattern.test(line) || unresolvedCasePattern.test(line))
    ]);

    if (selections.length >= 3) {
      return selections.slice(0, 6);
    }

    return uniqueLines([
      ...selections,
      ...storyFacts.slice(0, 4),
      ...lines
        .filter((line) => this.evidenceScore(line, story) >= 18)
        .slice(0, 4)
    ]).slice(0, 6);
  }

  private buildFactualSkeleton(story: StoryPacket, research: ResearchPack): FactualSkeleton {
    const storyFacts = this.collectStoryKeyFactLines(story);
    const evidenceLines = uniqueLines([...storyFacts, ...this.collectConcreteEvidenceLines(story)]);
    const strongestFactualAnchor =
      storyFacts.find((line) => discoveryPattern.test(line)) ??
      storyFacts.find((line) => factualAnchorPattern.test(line)) ??
      evidenceLines.find((line) => discoveryPattern.test(line)) ??
      evidenceLines.find((line) => factualAnchorPattern.test(line)) ??
      normalizeSentence(sharpenSeedLine(story.hook, story));
    const repeatedDisturbingDetail =
      storyFacts.find((line) => specificCaseDetailPattern.test(line) || findingDetailPattern.test(line)) ??
      storyFacts.find((line) => objectEvidencePattern.test(line)) ??
      evidenceLines.find((line) => specificCaseDetailPattern.test(line) || findingDetailPattern.test(line)) ??
      evidenceLines.find((line) => objectEvidencePattern.test(line)) ??
      storyFacts.find((line) => contradictionPattern.test(line)) ??
      evidenceLines.find((line) => contradictionPattern.test(line)) ??
      strongestFactualAnchor;
    const contradictionOrUnresolvedPoint =
      storyFacts.find((line) => contradictionPattern.test(line) || unresolvedCasePattern.test(line)) ??
      evidenceLines.find((line) => contradictionPattern.test(line) || unresolvedCasePattern.test(line)) ??
      storyFacts.find((line) => legalOutcomePattern.test(line)) ??
      evidenceLines.find((line) => legalOutcomePattern.test(line)) ??
      repeatedDisturbingDetail;
    const endingImplication =
      this.buildCaseSpecificClosing(story) ??
      storyFacts.find((line) => unresolvedCasePattern.test(line) || contradictionPattern.test(line)) ??
      evidenceLines.find((line) => unresolvedCasePattern.test(line) || contradictionPattern.test(line)) ??
      normalizeSentence(sharpenSeedLine(research.summary, story));

    return {
      corePremise:
        storyFacts.find((line) => this.evidenceScore(line, story) >= 18) ??
        evidenceLines.find((line) => this.evidenceScore(line, story) >= 20) ??
        normalizeSentence(sharpenSeedLine(story.overview, story)),
      strongestFactualAnchor,
      repeatedDisturbingDetail,
      contradictionOrUnresolvedPoint,
      endingImplication,
      requiredContextFacts: this.selectRequiredContextFacts(story, evidenceLines)
    };
  }

  private openingMentionsStoryTitle(story: StoryPacket, lines: string[]): boolean {
    const openingText = lines.slice(0, 2).join(" ").toLowerCase();
    const title = story.title.toLowerCase();
    if (openingText.includes(title)) {
      return true;
    }

    const tokens = title
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .map((token) => token.trim())
      .filter((token) => token.length >= 4);
    if (tokens.length === 0) {
      return false;
    }

    const matched = tokens.filter((token) => openingText.includes(token));
    return matched.length >= Math.min(2, tokens.length);
  }

  private buildNamedOpeningSentence(story: StoryPacket, openingLine: string): string {
    const cleanedOpening = openingLine.replace(/[.!?]+$/g, "").trim() || this.buildOpeningSentence(story).replace(/[.!?]+$/g, "").trim();
    const label =
      story.tags.some((tag) => ["case", "archive", "witness", "court"].includes(tag))
        ? "case"
        : story.tags.some((tag) => ["photo", "figure", "photograph"].includes(tag))
          ? "image"
          : story.tags.some((tag) => ["creature", "legend", "folklore", "demon", "witch"].includes(tag))
            ? "account"
            : "story";

    return normalizeSentence(`The ${label} usually called ${story.title} begins with one report: ${cleanedOpening}`);
  }

  private ensureTitleNearStart(story: StoryPacket, lines: string[]): string[] {
    const normalized = uniqueLines(lines).slice(0, 11);
    if (normalized.length === 0 || this.openingMentionsStoryTitle(story, normalized)) {
      return normalized;
    }

    const updated = [...normalized];
    updated[0] = this.buildNamedOpeningSentence(story, updated[0] ?? this.buildOpeningSentence(story));
    return uniqueLines(updated).slice(0, 11);
  }

  private missingContextFlagsForSkeleton(lines: string[], skeleton: FactualSkeleton): string[] {
    const flags: string[] = [];

    for (const fact of skeleton.requiredContextFacts) {
      if (this.coversFact(lines, fact)) {
        continue;
      }

      flags.push(`Script still skips needed context: ${fact}`);
    }

    return uniqueLines(flags).slice(0, 4);
  }

  private coversFact(linesOrText: string[] | string, fact: string): boolean {
    const text = Array.isArray(linesOrText) ? linesOrText.join(" ").toLowerCase() : linesOrText.toLowerCase();
    const signals = signalTokensForLine(fact).filter((token) => token.length >= 4);
    if (!signals.length) {
      return text.includes(fact.toLowerCase().slice(0, 24));
    }

    const matchedSignals = signals.filter((token) => text.includes(token));
    const threshold = signals.length <= 2 ? signals.length : Math.min(3, Math.max(2, Math.ceil(signals.length / 2)));
    return matchedSignals.length >= threshold;
  }

  private sanitizeScriptLines(lines: string[], story: StoryPacket): string[] {
    return uniqueLines(lines)
      .map((line) => normalizeSentence(line))
      .filter(Boolean)
      .filter((line) => !metaPattern.test(line))
      .filter((line) => !hasBannedFiller(line))
      .filter((line) => !genericCaseWrapupPattern.test(line))
      .filter((line) => !(/^the story\b/i.test(line) && !factualAnchorPattern.test(line)))
      .filter((line) => !(/^the case\b/i.test(line) && !factualAnchorPattern.test(line) && !specificCaseDetailPattern.test(line)))
      .map((line) => {
        const trimmed = line.replace(/\s+/g, " ").trim();
        if (!trimmed) {
          return "";
        }

        if (blandPattern.test(trimmed) && !factualAnchorPattern.test(trimmed) && !specificCaseDetailPattern.test(trimmed)) {
          return "";
        }

        return trimmed;
      })
      .filter(Boolean)
      .filter((line) => {
        const words = line.split(/\s+/).length;
        return words >= 5 || factualAnchorPattern.test(line) || specificCaseDetailPattern.test(line);
      });
  }

  private buildStructuredScriptFromFacts(story: StoryPacket, skeleton: FactualSkeleton, lines: string[]): string[] {
    const isCaseShaped = story.tags.some((tag) => ["case", "archive", "witness", "court"].includes(tag));
    const generatedLines = this.sanitizeScriptLines(lines, story).filter(
      (line) =>
        !reflectiveCasePattern.test(line) &&
        !/\b(read like|reads like|evidence table|people keep arguing|keep arguing|refuse to die quietly|is an [a-z-]+ story anchored to|built around a final transmission)\b/i.test(
          line
        )
    );
    const factPool = this.sanitizeScriptLines(
      uniqueLines([
        skeleton.strongestFactualAnchor,
        ...skeleton.requiredContextFacts,
        skeleton.repeatedDisturbingDetail,
        skeleton.contradictionOrUnresolvedPoint,
        skeleton.endingImplication,
        ...(isCaseShaped
          ? generatedLines.filter(
              (line) =>
                discoveryPattern.test(line) ||
                accusationPattern.test(line) ||
                examinationPattern.test(line) ||
                legalOutcomePattern.test(line) ||
                specificCaseDetailPattern.test(line) ||
                objectEvidencePattern.test(line) ||
                contradictionPattern.test(line) ||
                unresolvedCasePattern.test(line)
            )
          : generatedLines)
      ]),
      story
    );
    const used = new Set<string>();
    const markUsed = (line?: string): string | undefined => {
      if (!line) {
        return undefined;
      }
      used.add(line.toLowerCase());
      return line;
    };
    const scriptLines: string[] = [];
    const pushLine = (line?: string): void => {
      if (!line) {
        return;
      }
      if (scriptLines.some((entry) => entry.toLowerCase() === line.toLowerCase())) {
        return;
      }
      scriptLines.push(line);
    };
    const hook =
      markUsed(
        this.pickBestUnused(
          factPool,
          used,
          (line) =>
            this.evidenceScore(line, story) +
            (this.coversFact(line, skeleton.strongestFactualAnchor) ? 32 : 0) +
            (discoveryPattern.test(line) ? 20 : 0) +
            (factualAnchorPattern.test(line) ? 12 : 0),
          (line) => this.coversFact(line, skeleton.strongestFactualAnchor)
        )
      ) ??
      markUsed(skeleton.strongestFactualAnchor) ??
      this.buildOpeningSentence(story);

    pushLine(hook);

    const coreFacts = uniqueLines([
      ...skeleton.requiredContextFacts,
      skeleton.repeatedDisturbingDetail
    ]);
    for (const fact of coreFacts) {
      if (scriptLines.length >= 7) {
        break;
      }

      if (this.coversFact(scriptLines, fact)) {
        continue;
      }

      const bestMatch =
        markUsed(
          this.pickBestUnused(
            factPool,
            used,
            (line) =>
              this.evidenceScore(line, story) +
              signalTokensForLine(fact).filter((token) => line.toLowerCase().includes(token)).length * 10,
            (line) => signalTokensForLine(fact).some((token) => token.length >= 4 && line.toLowerCase().includes(token))
          )
        ) ?? fact;
      pushLine(bestMatch);
    }

    const supportingFacts = factPool.filter(
      (line) =>
        !used.has(line.toLowerCase()) &&
        !reflectiveCasePattern.test(line) &&
        !/\b(read like|reads like|evidence table|people keep arguing|keep arguing|more than a rumor)\b/i.test(line)
    );
    for (const line of supportingFacts) {
      if (scriptLines.length >= 8) {
        break;
      }

      if (
        contradictionPattern.test(line) ||
        unresolvedCasePattern.test(line) ||
        legalOutcomePattern.test(line) ||
        examinationPattern.test(line) ||
        specificCaseDetailPattern.test(line) ||
        objectEvidencePattern.test(line)
      ) {
        pushLine(markUsed(line));
      }
    }

    const whyItSticks =
      markUsed(
        this.pickBestUnused(
          factPool,
          used,
          (line) =>
            this.evidenceScore(line, story) +
            (contradictionPattern.test(line) ? 20 : 0) +
            (unresolvedCasePattern.test(line) ? 18 : 0) +
            (legalOutcomePattern.test(line) ? 10 : 0),
          (line) => contradictionPattern.test(line) || unresolvedCasePattern.test(line) || legalOutcomePattern.test(line)
        )
      ) ?? skeleton.contradictionOrUnresolvedPoint;

    pushLine(whyItSticks);
    pushLine(markUsed(skeleton.endingImplication) ?? this.buildClosingSentence(story));

    const finalized = this.sanitizeScriptLines(scriptLines, story);

    if (finalized.length >= 6) {
      return finalized.slice(0, 10);
    }

    return this.sanitizeScriptLines(uniqueLines([...finalized, ...factPool]), story).slice(0, 10);
  }

  private buildWhyItSticksSentence(story: StoryPacket, lines: string[], used: Set<string>): string {
    const directWhy = this.pickBestUnused(
      lines,
      used,
      (line) =>
        this.evidenceScore(line, story) +
        (contradictionPattern.test(line) ? 18 : 0) +
        (unresolvedCasePattern.test(line) ? 16 : 0) +
        (specificCaseDetailPattern.test(line) ? 8 : 0),
      (line) =>
        !genericCaseWrapupPattern.test(line) &&
        (
          contradictionPattern.test(line) ||
          unresolvedCasePattern.test(line) ||
          /\b(still|survived|hard to dismiss|same direction|same figure|same man|kept the case alive|kept returning)\b/i.test(line)
        )
    );
    if (directWhy) {
      return directWhy;
    }

    const concreteDetail = this.pickBestUnused(
      lines,
      used,
      (line) =>
        !genericCaseWrapupPattern.test(line) &&
        this.evidenceScore(line, story) +
        (specificCaseDetailPattern.test(line) ? 16 : 0) +
        (findingDetailPattern.test(line) ? 12 : 0) +
        (objectEvidencePattern.test(line) ? 10 : 0),
      (line) =>
        !genericCaseWrapupPattern.test(line) &&
        (specificCaseDetailPattern.test(line) || findingDetailPattern.test(line) || objectEvidencePattern.test(line))
    );
    if (concreteDetail) {
      return concreteDetail;
    }

    return this.buildPayoffFallback(story);
  }

  private buildMissingContextFlags(story: StoryPacket, lines: string[], skeleton?: FactualSkeleton): string[] {
    const text = lines.join(" ").toLowerCase();
    const flags: string[] = [];
    const hasCaseShape = story.tags.some((tag) => ["case", "archive", "witness", "court"].includes(tag));

    if (hasCaseShape && story.keyFacts.some((line) => accusationPattern.test(line)) && !accusationPattern.test(text)) {
      flags.push("Script skips the exact accusation that keeps the case coherent.");
    }

    if (hasCaseShape && story.keyFacts.some((line) => examinationPattern.test(line)) && !examinationPattern.test(text)) {
      flags.push("Script skips the examination or autopsy finding that makes the case land.");
    }

    if (hasCaseShape && story.keyFacts.some((line) => legalOutcomePattern.test(line)) && !legalOutcomePattern.test(text)) {
      flags.push("Script leaves out the legal outcome or why it mattered.");
    }

    if (
      hasCaseShape &&
      story.keyFacts.some((line) => discoveryPattern.test(line) || objectEvidencePattern.test(line) || specificCaseDetailPattern.test(line)) &&
      !discoveryPattern.test(text) &&
      !objectEvidencePattern.test(text) &&
      !specificCaseDetailPattern.test(text)
    ) {
      flags.push("Script hints at the case without clearly stating the discovery or evidence detail.");
    }

    if (/\baccus\w*\b/i.test(text) && !/\b(of killing|killed|killer|named the killer|same man)\b/i.test(text)) {
      flags.push("Script mentions an accusation without saying what it was.");
    }

    if (
      /\b(exhumed|examination|autopsy)\b/i.test(text) &&
      !findingDetailPattern.test(text) &&
      !/\b(no (?:clear )?(?:signs|evidence|finding)|no autopsy|no examination|never examined|before any thorough investigation|before a stable examination|before any stable examination|without any thorough examination|without an autopsy)\b/i.test(
        text
      )
    ) {
      flags.push("Script mentions an examination without saying what it found.");
    }

    if (/\b(convicted|trial|jury)\b/i.test(text) && !/\b(killing|murder|death|same man|same death|because|after)\b/i.test(text)) {
      flags.push("Script states the court outcome without grounding why it mattered.");
    }

    if (hasCaseShape && story.keyFacts.some((line) => specificCaseDetailPattern.test(line)) && !specificCaseDetailPattern.test(text)) {
      flags.push("Script leaves out the physical detail that makes the case memorable.");
    }

    if (lines.some((line) => hasBannedFiller(line))) {
      flags.push("Script uses abstract filler framing instead of stating the disturbing detail directly.");
    }

    if (skeleton) {
      flags.push(...this.missingContextFlagsForSkeleton(lines, skeleton));
    }

    return uniqueLines(flags).slice(0, 6);
  }

  private buildCaseSpecificPayoff(story: StoryPacket): string | undefined {
    const concreteLines = this.collectConcreteEvidenceLines(story);

    if (
      concreteLines.some((line) => accusationPattern.test(line)) &&
      concreteLines.some((line) => examinationPattern.test(line)) &&
      concreteLines.some((line) => legalOutcomePattern.test(line))
    ) {
      return normalizeSentence(
        "The accusation named a killer, the exhumation found a broken neck, and the conviction followed the same death"
      );
    }

    if (story.tags.includes("mask")) {
      return normalizeSentence(
        "The note about capsules and the lead eye masks still look like parts of a plan the investigation never rebuilt"
      );
    }

    if (concreteLines.some((line) => /\b(tamam shud|rubaiyat|coded writing|phone number)\b/i.test(line))) {
      return normalizeSentence(
        "The hidden Tamam Shud scrap and the coded book made the death look arranged, not random"
      );
    }

    if (concreteLines.some((line) => /\b(yogtze|four men|dying)\b/i.test(line))) {
      return normalizeSentence(
        "The note, the crash, and the dying claim about four men still refuse to settle into one account"
      );
    }

    if (concreteLines.some((line) => /\b(i die|distress call|officers and crew lying dead)\b/i.test(line))) {
      return normalizeSentence(
        "The quoted distress message is still the one piece people can repeat word for word, because the ship never stayed available as evidence"
      );
    }

    if (story.tags.includes("photo") && story.tags.includes("figure")) {
      return normalizeSentence(
        "The developed photograph shows a person-sized figure the witness said had not been there"
      );
    }

    if (concreteLines.some((line) => /\b(unmanned|no crew|no crew left inside|radio.*worked|crew .* did not)\b/i.test(line))) {
      return normalizeSentence(
        "The aircraft came back with working equipment, but the crew attached to it did not"
      );
    }

    if (concreteLines.some((line) => /\b(over walls|across rooftops|through enclosed spaces|hoof-like marks)\b/i.test(line))) {
      return normalizeSentence(
        "The route over walls and rooftops is what kept the track report from shrinking back into rumor"
      );
    }

    if (concreteLines.some((line) => /\b(burned belongings|removed labels|coded notes|multiple aliases)\b/i.test(line))) {
      return normalizeSentence(
        "The burned belongings, stripped labels, and coded notes still look deliberate without resolving into one identity"
      );
    }

    if (story.tags.includes("cursed-object") && concreteLines.some((line) => /\b(object|heads|chair|doll|box)\b/i.test(line))) {
      return normalizeSentence(
        "The object stayed at the center because every later report kept circling back to the same thing on the table"
      );
    }

    return undefined;
  }

  private buildCaseSpecificClosing(story: StoryPacket): string | undefined {
    const concreteLines = this.collectConcreteEvidenceLines(story);

    if (
      concreteLines.some((line) => accusationPattern.test(line)) &&
      concreteLines.some((line) => examinationPattern.test(line))
    ) {
      return normalizeSentence(
        "The accusation named a killer, and the exhumation found a broken neck"
      );
    }

    if (story.tags.includes("mask")) {
      return normalizeSentence(
        "The dead men, the note, and the lead masks still look like steps in instructions nobody finished reading"
      );
    }

    if (concreteLines.some((line) => /\b(tamam shud|rubaiyat)\b/i.test(line))) {
      return normalizeSentence(
        "The body on Somerton Beach and the hidden Tamam Shud scrap still feel like the start of an explanation that never arrived"
      );
    }

    if (concreteLines.some((line) => /\b(i die|distress call|officers and crew lying dead)\b/i.test(line))) {
      return normalizeSentence(
        "The radio message survived. The ship that might have confirmed it did not"
      );
    }

    if (concreteLines.some((line) => /\b(yogtze|four men)\b/i.test(line))) {
      return normalizeSentence(
        "Whatever happened on that road, the note and the dying claim about four men still do not fit together cleanly"
      );
    }

    if (story.tags.includes("photo") && story.tags.includes("figure")) {
      return normalizeSentence(
        "The developed image still shows a person-sized figure standing where Templeton said no one had been"
      );
    }

    if (concreteLines.some((line) => /\b(unmanned|no crew|crew .* did not)\b/i.test(line))) {
      return normalizeSentence("The aircraft came back. The men assigned to it did not");
    }

    if (concreteLines.some((line) => /\b(over walls|across rooftops|through enclosed spaces)\b/i.test(line))) {
      return normalizeSentence(
        "The explanation keeps changing, but the route over walls and rooftops is the part people still recite"
      );
    }

    if (concreteLines.some((line) => /\b(burned belongings|removed labels|coded notes|multiple aliases)\b/i.test(line))) {
      return normalizeSentence(
        "The Isdal file still turns on the same problem: the clues looked deliberate long before they looked explainable"
      );
    }

    return undefined;
  }

  private buildEvidenceDrivenShortSentences(story: StoryPacket): string[] {
    const isCaseShaped = story.tags.includes("case") || story.tags.includes("archive") || story.tags.includes("witness") || story.tags.includes("court");
    const evidenceLines = isCaseShaped ? this.collectConcreteEvidenceLines(story) : this.collectEvidenceLines(story);
    const directEvidence = evidenceLines
      .filter((line) => this.evidenceScore(line, story) >= 18)
      .sort((left, right) => this.evidenceScore(right, story) - this.evidenceScore(left, story));
    const used = new Set<string>();
    const markUsed = (line?: string): string | undefined => {
      if (!line) {
        return undefined;
      }
      used.add(line.toLowerCase());
      return line;
    };

    if (story.tags.includes("case") || story.tags.includes("archive") || story.tags.includes("witness") || story.tags.includes("court")) {
      const caseEvidence = uniqueLines(
        [...story.keyFacts, ...story.notableMoments, story.hook, story.overview]
          .flatMap((line) => splitIntoSentences(sharpenSeedLine(line, story)))
          .filter((line) => !metaPattern.test(line))
      );
      const concreteCaseEvidence = caseEvidence.filter((line) => !reflectiveCasePattern.test(line));
      const preferredCaseEvidence = concreteCaseEvidence.length ? concreteCaseEvidence : caseEvidence;
      const objectDetail =
        preferredCaseEvidence.find(
          (line) =>
            !used.has(line.toLowerCase()) &&
            (specificCaseDetailPattern.test(line) || findingDetailPattern.test(line))
        ) ??
        preferredCaseEvidence.find(
          (line) =>
            !used.has(line.toLowerCase()) &&
            /\b(mask|masks|note|instructions|photograph|photo|letters?|chair|doll|body|neck|recorded|recovered)\b/i.test(line)
        ) ??
        this.pickBestUnused(
          preferredCaseEvidence,
          used,
          (line) =>
            this.evidenceScore(line, story) +
            (specificCaseDetailPattern.test(line) ? 18 : 0) +
            (/\b(mask|masks|note|instructions|photograph|photo|letters?|chair|doll|body|neck)\b/i.test(line) ? 22 : 0),
          (line) => /\b(mask|masks|note|instructions|photograph|photo|letters?|chair|doll|body|neck)\b/i.test(line)
        );
      const opener =
        markUsed(
          preferredCaseEvidence.find((line) => discoveryPattern.test(line))
        ) ??
        markUsed(
          this.pickBestUnused(
            preferredCaseEvidence,
            used,
            (line) =>
              this.evidenceScore(line, story) +
              (discoveryPattern.test(line) ? 22 : 0),
            (line) => discoveryPattern.test(line)
          )
        ) ??
        this.buildOpeningSentence(story);
      const accusation =
        markUsed(preferredCaseEvidence.find((line) => accusationPattern.test(line))) ??
        markUsed(
          this.pickBestUnused(
            preferredCaseEvidence,
            used,
            (line) => this.evidenceScore(line, story) + (accusationPattern.test(line) ? 26 : 0),
            (line) => accusationPattern.test(line)
          )
        );
      const coreDetail = accusation ?? markUsed(objectDetail);
      const secondaryCore =
        accusation && objectDetail && !used.has(objectDetail.toLowerCase())
          ? markUsed(objectDetail)
          : undefined;
      const supportingDetailA =
        markUsed(preferredCaseEvidence.find((line) => examinationPattern.test(line))) ??
        markUsed(
          this.pickBestUnused(
            preferredCaseEvidence,
            used,
            (line) => this.evidenceScore(line, story) + (examinationPattern.test(line) ? 24 : 0),
            (line) => examinationPattern.test(line)
          )
        ) ??
        markUsed(
          this.pickBestUnused(
            preferredCaseEvidence,
            used,
            (line) =>
              this.evidenceScore(line, story) +
              (specificCaseDetailPattern.test(line) ? 20 : 0) +
              (objectEvidencePattern.test(line) ? 18 : 0),
            (line) => objectEvidencePattern.test(line) || specificCaseDetailPattern.test(line)
          )
        ) ??
        markUsed(
          this.pickBestUnused(preferredCaseEvidence, used, (line) => this.evidenceScore(line, story))
        ) ??
        this.buildEscalationFallback(story);
      const supportingDetailB =
        markUsed(
          preferredCaseEvidence.find(
            (line) => !used.has(line.toLowerCase()) && (specificCaseDetailPattern.test(line) || unresolvedCasePattern.test(line))
          )
        ) ??
        markUsed(preferredCaseEvidence.find((line) => /\b(convicted|trial|jury)\b/i.test(line))) ??
        markUsed(preferredCaseEvidence.find((line) => legalOutcomePattern.test(line))) ??
        markUsed(
          this.pickBestUnused(
            preferredCaseEvidence,
            used,
            (line) => this.evidenceScore(line, story) + (legalOutcomePattern.test(line) ? 18 : 0),
            (line) => legalOutcomePattern.test(line)
          )
        ) ??
        markUsed(
          this.pickBestUnused(
            preferredCaseEvidence,
            used,
            (line) =>
              this.evidenceScore(line, story) +
              (specificCaseDetailPattern.test(line) ? 18 : 0) +
              (objectEvidencePattern.test(line) ? 14 : 0) +
              (unresolvedCasePattern.test(line) ? 10 : 0),
            (line) => objectEvidencePattern.test(line) || contradictionPattern.test(line) || unresolvedCasePattern.test(line)
          )
        ) ??
        markUsed(
          this.pickBestUnused(
            preferredCaseEvidence,
            used,
            (line) =>
              this.evidenceScore(line, story) +
              (contradictionPattern.test(line) ? 12 : 0) +
              (unresolvedCasePattern.test(line) ? 12 : 0)
          )
        ) ??
        this.buildTurnSentence(story, this.buildEscalationFallback(story));
      const whyItSticks =
        markUsed(
          caseEvidence.find((line) =>
            /\b(same direction|same man|same figure|same death|kept repeating|kept returning|hard to dismiss|cannot separate)\b/i.test(line)
          )
        ) ??
        markUsed(
          this.pickBestUnused(
            preferredCaseEvidence,
            used,
            (line) =>
              this.evidenceScore(line, story) +
              (contradictionPattern.test(line) ? 14 : 0) +
              (unresolvedCasePattern.test(line) ? 16 : 0) +
              (specificCaseDetailPattern.test(line) ? 8 : 0),
            (line) =>
              contradictionPattern.test(line) ||
              unresolvedCasePattern.test(line) ||
              /\b(hard to dismiss|same direction|same man|same figure|kept repeating|kept returning)\b/i.test(line)
          )
        ) ??
        this.buildWhyItSticksSentence(story, preferredCaseEvidence, used);
      const ending =
        markUsed(
          this.pickBestUnused(
            preferredCaseEvidence,
            used,
            (line) =>
              this.evidenceScore(line, story) +
              (unresolvedCasePattern.test(line) ? 18 : 0) +
              (contradictionPattern.test(line) ? 14 : 0) +
              (legalOutcomePattern.test(line) ? 10 : 0),
            (line) => unresolvedCasePattern.test(line) || contradictionPattern.test(line) || legalOutcomePattern.test(line)
          )
        ) ?? this.buildClosingSentence(story);
      const caseSentences = uniqueLines([opener, coreDetail ?? "", secondaryCore ?? "", supportingDetailA, supportingDetailB, whyItSticks, ending]).slice(0, 11);
      if (caseSentences.length >= 5) {
        return caseSentences;
      }
    }

    const opener =
      markUsed(
        this.pickBestUnused(
          directEvidence,
          used,
          (line) =>
            this.evidenceScore(line, story) +
            (/\b(found dead|photograph|photo|mask|letters?|note|doll|chair|body|ghost named|killer|exhumed|convicted)\b/i.test(line) ? 24 : 0),
          (line) => factualAnchorPattern.test(line)
        )
      ) ?? this.buildOpeningSentence(story);

    const coreDetail =
      markUsed(
        this.pickBestUnused(
          directEvidence,
          used,
          (line) =>
            this.evidenceScore(line, story) +
            (/\b(wearing|note|mask|photograph|photo|letters?|doll|chair|neck|body|grave|figure)\b/i.test(line) ? 20 : 0),
          (line) => /\b(wearing|note|mask|photograph|photo|letters?|doll|chair|neck|body|grave|figure|window|doorway|ward|stairs)\b/i.test(line)
        )
      ) ??
      markUsed(this.pickBestUnused(directEvidence, used, (line) => this.evidenceScore(line, story))) ??
      this.buildAnchorSentence(story, evidenceLines[0] ?? this.buildEscalationFallback(story));

    const escalationA =
      markUsed(
        this.pickBestUnused(
          directEvidence,
          used,
          (line) => this.evidenceScore(line, story) + (/\b(exhumed|examination|autopsy|testimony|witnesses described|recovered|reported)\b/i.test(line) ? 14 : 0)
        )
      ) ?? this.buildEscalationFallback(story);

    const escalationB =
      markUsed(
        this.pickBestUnused(
          directEvidence,
          used,
          (line) => this.evidenceScore(line, story) + (contradictionPattern.test(line) ? 10 : 0)
        )
      ) ?? this.buildTurnSentence(story, this.buildEscalationFallback(story));

    const whyItSticks = markUsed(this.buildWhyItSticksSentence(story, evidenceLines, used)) ?? this.buildPayoffFallback(story);

    const ending =
      markUsed(
        this.pickBestUnused(
          evidenceLines,
          used,
          (line) =>
            this.evidenceScore(line, story) +
            (contradictionPattern.test(line) ? 22 : 0) +
            (/\b(if|still|same|hard to dismiss|kept)\b/i.test(line) ? 8 : 0),
          (line) =>
            !genericCaseWrapupPattern.test(line) &&
            !reflectiveCasePattern.test(line) &&
            (contradictionPattern.test(line) || /\b(if|still|same|hard to dismiss|kept)\b/i.test(line))
        )
      ) ?? this.buildClosingSentence(story);

    const sentences = uniqueLines([opener, coreDetail, escalationA, escalationB, whyItSticks, ending]);
    return sentences.length >= 5 ? sentences.slice(0, 11) : this.buildCategoryTemplateSentences(story) ?? sentences;
  }

  private scoreLine(line: string, story: StoryPacket): number {
    const lowered = line.toLowerCase();
    return (
      eerieKeywords.reduce((score, keyword) => score + (lowered.includes(keyword) ? 5 : 0), 0) +
      (revealPattern.test(line) ? 12 : 0) +
      (sensoryPattern.test(line) ? 8 : 0) +
      (lowered.includes(story.location.split(",")[0]!.toLowerCase()) ? 6 : 0) +
      (line.length >= 55 && line.length <= 150 ? 4 : 0)
    );
  }

  private buildEscalationFallback(story: StoryPacket): string {
    if (story.tags.includes("doll") || story.tags.includes("cursed-object")) {
      return normalizeSentence("Later reports do not just describe the object. They describe letters, warnings, and people trying to undo contact with it");
    }

    if (story.tags.includes("photo") && story.tags.includes("figure")) {
      return normalizeSentence("The photograph keeps returning because the frame shows a figure the witness said was not there when the picture was taken");
    }

    if (story.tags.includes("creature")) {
      return normalizeSentence("The report lasts when separate witnesses keep describing the same posture, movement, or height instead of drifting into different creature stories");
    }

    if (story.tags.includes("demon") || story.tags.includes("witch") || story.tags.includes("ritual")) {
      return normalizeSentence("The lasting versions usually preserve one place, one act, and one consequence, which makes the warning read more like instructions than folklore");
    }

    if (story.tags.includes("hospital")) {
      return normalizeSentence("The witness accounts keep fixing the same figure in the same end of the ward instead of turning the whole building into a vague haunting");
    }

    if (story.tags.includes("military")) {
      return normalizeSentence("The military detail that survives retelling is usually procedural: a post, a signal, or a routine check that should have produced a normal answer");
    }

    if (story.tags.includes("ghost-town") || story.tags.includes("abandoned")) {
      return normalizeSentence("The place stays in the file because one room, road, or window keeps carrying the report instead of the whole ruin doing the work");
    }

    if (story.tags.includes("church") || story.tags.includes("graveyard")) {
      return normalizeSentence("Most versions narrow down to one gate, one grave, one stair, or one section of the grounds instead of treating the whole site as haunted");
    }

    if (story.tags.includes("house")) {
      return normalizeSentence("The account sharpens once the house becomes a mapped location in the report instead of a generic haunted backdrop");
    }

    if (story.tags.includes("hospital") || story.tags.includes("military")) {
      return normalizeSentence("The file usually survives because one detail belongs to an occupied place even though the place was supposed to be empty");
    }

    return normalizeSentence("The report only lasts when one physical or factual detail keeps refusing the simple explanation around it");
  }

  private buildPayoffFallback(story: StoryPacket): string {
    if (story.tags.includes("case") || story.tags.includes("archive") || story.tags.includes("witness") || story.tags.includes("court")) {
      return this.buildCaseSpecificPayoff(story) ?? normalizeSentence(
        "The file only stays active when one concrete fact survives every cleaner explanation that comes after it"
      );
    }

    if (story.tags.includes("doll") || story.tags.includes("cursed-object")) {
      return normalizeSentence("The object remains central because later reports keep describing the same reaction pattern around it");
    }

    if (story.tags.includes("photo") && story.tags.includes("figure")) {
      return normalizeSentence("Once the story has a photograph, the argument stops being abstract and turns into whatever the frame actually shows");
    }

    if (story.tags.includes("creature")) {
      return normalizeSentence("The report survives when separate people keep describing the same shape instead of converging only on fear");
    }

    if (story.tags.includes("demon") || story.tags.includes("witch") || story.tags.includes("ritual")) {
      return normalizeSentence("The case persists when the warning preserves exact instructions, a location, and a consequence instead of just a supernatural name");
    }

    if (story.tags.includes("hospital")) {
      return normalizeSentence("The location persists because the same ward, corridor, or room carries the report every time the story is retold");
    }

    if (story.tags.includes("military")) {
      return normalizeSentence("The military report lasts when a procedural detail should have been checked, logged, and closed but never was");
    }

    if (story.tags.includes("ghost-town") || story.tags.includes("abandoned")) {
      return normalizeSentence("The empty place matters only because one report turned the setting into evidence instead of atmosphere");
    }

    if (story.tags.includes("church") || story.tags.includes("graveyard")) {
      return normalizeSentence("The geography stays specific even when the explanation changes, which is why the account keeps coming back");
    }

    if (story.tags.includes("hospital") || story.tags.includes("military")) {
      return normalizeSentence("That contradiction is specific enough to survive local skepticism instead of dissolving into atmosphere");
    }
    return normalizeSentence("One detail continues to survive the explanation that was supposed to settle it");
  }

  private buildTurnSentence(story: StoryPacket, fallback: string): string {
    if (story.tags.includes("case") || story.tags.includes("archive") || story.tags.includes("witness") || story.tags.includes("court")) {
      return normalizeSentence("At that point the file turns on the record itself: what was found, what was said, or what the second look changed");
    }

    if (story.tags.includes("doll") || story.tags.includes("cursed-object")) {
      return normalizeSentence("That is when the story stops depending on folklore and starts depending on the repeated behavior around one object");
    }

    if (story.tags.includes("photo") && story.tags.includes("figure")) {
      return normalizeSentence("The case stops being about the setting and becomes about the person-sized figure the camera should not have found");
    }

    if (story.tags.includes("creature")) {
      return normalizeSentence("That is where the case stops being a creature description and becomes a witness-consistency problem");
    }

    if (story.tags.includes("demon") || story.tags.includes("ritual")) {
      return normalizeSentence("That is where the account starts reading like a procedure someone was not supposed to ignore");
    }

    if (story.tags.includes("hospital")) {
      return normalizeSentence("That is when the ward stops functioning as atmosphere and becomes the contradiction that keeps the report intact");
    }

    if (story.tags.includes("military")) {
      return normalizeSentence("That is when the report stops sounding ornamental and starts sounding like a failed count, watch, or signal check");
    }

    if (story.tags.includes("house")) {
      return normalizeSentence("That is when the house stops being background and becomes the place where the report can actually be mapped");
    }

    return fallback;
  }

  private buildOpeningSentence(story: StoryPacket): string {
    const place = shortLocation(story);
    const anchor = shortTitleAnchor(story);
    if (story.tags.includes("doll") || story.tags.includes("cursed-object")) {
      return normalizeSentence(`The part of ${anchor || place} people still document is what happened after someone treated it casually`);
    }

    if (story.tags.includes("photo") && story.tags.includes("figure")) {
      return normalizeSentence(`The photograph tied to ${anchor || place} matters because it caught a figure nobody remembered seeing when the shutter closed`);
    }

    if (story.tags.includes("creature")) {
      return normalizeSentence(`What put ${anchor || place} into the file was not a monster description by itself. It was how specific the witnesses stayed`);
    }

    if (story.tags.includes("demon") || story.tags.includes("witch") || story.tags.includes("ritual")) {
      return normalizeSentence(`In ${place}, the part that lasted was the incident attached to the warning, not the warning alone`);
    }

    if (story.tags.includes("hospital") || story.tags.includes("military")) {
      return normalizeSentence(`The report that kept ${anchor || place} active starts with an empty building and one detail that should not have been there`);
    }

    return normalizeSentence(sharpenSeedLine(story.hook, story));
  }

  private buildAnchorSentence(story: StoryPacket, fallback: string): string {
    const place = shortLocation(story);
    const anchor = shortTitleAnchor(story);
    if (story.tags.includes("doll") || story.tags.includes("cursed-object")) {
      return normalizeSentence(`At ${place}, the important detail is not the object alone. It is the pattern of behavior reported around it`);
    }

    if (story.tags.includes("photo") && story.tags.includes("figure")) {
      return normalizeSentence(`${anchor || place} stayed active because the evidence people argue over is a photograph, not just another rumor`);
    }

    if (story.tags.includes("house") || story.tags.includes("church")) {
      return normalizeSentence(`${place} matters because the account keeps returning to one exact part of the property`);
    }

    if (story.tags.includes("hospital")) {
      return normalizeSentence(`Empty wards and long corridors matter only because the reports keep placing the same figure in the same section`);
    }

    if (story.tags.includes("military")) {
      return normalizeSentence(`Old walls and watch posts matter here because the witnesses described something that seemed to belong on duty`);
    }

    return fallback;
  }

  private buildClosingSentence(story: StoryPacket): string {
    if (story.tags.includes("case") || story.tags.includes("archive") || story.tags.includes("witness") || story.tags.includes("court")) {
      return this.buildCaseSpecificClosing(story) ?? normalizeSentence(
        "The record still lasts because one concrete detail refused to line up with the explanation around it"
      );
    }

    if (story.tags.includes("doll") || story.tags.includes("cursed-object")) {
      return normalizeSentence("If it is only an object, it should not keep producing the same careful, embarrassed reaction");
    }

    if (story.tags.includes("photo") && story.tags.includes("figure")) {
      return normalizeSentence("If the photograph is ordinary, it should not keep forcing the same argument every time the image is shown");
    }

    if (story.tags.includes("creature")) {
      return normalizeSentence("If the witnesses were wrong, they still described the same impossible shape with unusual consistency");
    }

    if (story.tags.includes("demon") || story.tags.includes("witch")) {
      return normalizeSentence("If it is only folklore, the rules around it should not remain so exact");
    }

    if (story.tags.includes("ghost-town") || story.tags.includes("abandoned")) {
      return normalizeSentence("If the site were only empty, the same missing detail would not keep returning with it");
    }

    if (story.tags.includes("hospital")) {
      return normalizeSentence("If that ward was empty, the same end of the building should not keep carrying the entire account");
    }

    if (story.tags.includes("military")) {
      return normalizeSentence("If the post was clear, the witnesses still explained it as if someone had remained on duty");
    }

    return normalizeSentence("Whatever the explanation is, one detail still remains harder to file away than the rest");
  }

  private buildSentences(story: StoryPacket, _research: ResearchPack, variant: VariantKind): string[] {
    if (story.storyId === "robert-the-doll" && variant === "short") {
      return this.buildRobertGoldenSentences();
    }

    if (variant === "short") {
      return this.buildEvidenceDrivenShortSentences(story);
    }

    const beats = uniqueLines(
      [...story.keyFacts, ...story.notableMoments]
        .flatMap((line) => splitIntoSentences(sharpenSeedLine(line, story)))
        .map((line) => normalizeSentence(line))
    )
      .filter((line) => !metaPattern.test(line) && !/^the story\b/i.test(line) && !blandPattern.test(line))
      .sort((left, right) => this.scoreLine(right, story) - this.scoreLine(left, story));
    const factualBeats = uniqueLines(
      story.keyFacts
        .flatMap((line) => splitIntoSentences(sharpenSeedLine(line, story)))
        .map((line) => normalizeSentence(line))
    )
      .filter((line) => !metaPattern.test(line) && !blandPattern.test(line))
      .sort((left, right) => this.scoreLine(right, story) - this.scoreLine(left, story));
    const notableBeats = uniqueLines(
      story.notableMoments
        .flatMap((line) => splitIntoSentences(sharpenSeedLine(line, story)))
        .map((line) => normalizeSentence(line))
    )
      .filter((line) => !metaPattern.test(line) && !blandPattern.test(line))
      .sort((left, right) => this.scoreLine(right, story) - this.scoreLine(left, story));
    const opener = this.buildOpeningSentence(story);
    const contextSeed =
      factualBeats[0] ?? beats[0] ?? normalizeSentence(`In ${story.era}, ${shortLocation(story)} picked up a reputation that only got darker each time it was retold`);
    const context = this.buildAnchorSentence(story, contextSeed);
    const escalation =
      notableBeats.find((line) => line !== context && !/^people/i.test(line)) ??
      beats.find((line) => line !== context && !/^people/i.test(line)) ??
      this.buildEscalationFallback(story);
    const revealSeed =
      notableBeats.find((line) => line !== context && line !== escalation && revealPattern.test(line)) ??
      beats.find((line) => line !== context && line !== escalation && revealPattern.test(line)) ??
      normalizeSentence(`Then one detail pushed the story past folklore and into something much harder to laugh off`);
    const reveal = this.buildTurnSentence(story, revealSeed);
    const payoff =
      beats.find((line) => line !== context && line !== escalation && line !== revealSeed) ??
      notableBeats.at(-1) ??
      this.buildPayoffFallback(story);
    const sting = this.buildClosingSentence(story);

    const shortSentences = [opener, context, escalation, reveal, payoff, sting].filter(Boolean);
    if (variant === "short") {
      return shortSentences;
    }

    return shortSentences;
  }

  private buildIntroHookTitle(story: StoryPacket, lines: string[]): string {
    const opener = lines[0]?.toLowerCase() ?? story.hook.toLowerCase();

    if (story.storyId === "robert-the-doll") {
      return hookCase(trimHook("DON'T LAUGH AT ROBERT", appConfig.introMaxTitleChars, 4));
    }

    if (story.tags.includes("doll") || story.tags.includes("cursed-object")) {
      return hookCase(trimHook("DON'T MOCK THE DOLL", appConfig.introMaxTitleChars, 5));
    }

    if (story.tags.includes("photo") && story.tags.includes("figure")) {
      return hookCase(trimHook("WHO WAS ON THE STAIRS", appConfig.introMaxTitleChars, 6));
    }

    if (story.tags.includes("creature")) {
      if (story.title.toLowerCase().includes("flatwoods")) {
        return hookCase(trimHook("THE THING IN FLATWOODS", appConfig.introMaxTitleChars, 5));
      }
      return hookCase(trimHook("SOMETHING WAS WAITING", appConfig.introMaxTitleChars, 4));
    }

    if (story.tags.includes("demon") || story.tags.includes("witch") || story.tags.includes("ritual")) {
      return hookCase(trimHook("WHO WALKS THERE AT NIGHT", appConfig.introMaxTitleChars, 5));
    }

    if (story.tags.includes("hospital") || story.tags.includes("military")) {
      return hookCase(trimHook("THE BUILDING WASN'T EMPTY", appConfig.introMaxTitleChars, 4));
    }

    if (/\broad|bridge|woods|forest\b/.test(opener)) {
      return hookCase(trimHook("DON'T TAKE THAT ROAD", appConfig.introMaxTitleChars, 4));
    }

    return hookCase(trimHook(story.title.replace(/\band\b.*$/i, "").replace(/^the\s+/i, ""), appConfig.introMaxTitleChars, 6));
  }

  private buildIntroHookBody(story: StoryPacket, lines: string[]): string | undefined {
    if (story.storyId === "robert-the-doll") {
      return trimHook("Some visitors still apologize", appConfig.introMaxBodyChars, 4, true);
    }

    const candidate =
      lines[0]?.replace(/[.!?]+$/g, "") ??
      story.hook.replace(/[.!?]+$/g, "");
    const trimmed = trimHook(candidate, appConfig.introMaxBodyChars, 8, true);
    return trimmed ? trimmed : undefined;
  }

  private buildQuality(story: StoryPacket, lines: string[], skeleton?: FactualSkeleton): ScriptArtifact["quality"] {
    const opener = lines[0] ?? "";
    const ending = lines.at(-1) ?? "";
    const averageLength =
      lines.reduce((sum, line) => sum + line.split(/\s+/).filter(Boolean).length, 0) / Math.max(lines.length, 1);
    const hookStrength = Math.min(
      100,
      52 +
        (opener.split(/\s+/).length <= 13 ? 16 : 8) +
        (curiosityPattern.test(opener.toLowerCase()) ? 18 : 6) +
        (dangerousRevealPattern.test(opener.toLowerCase()) ? 10 : 0)
    );
    const firstThreeSecondsScore = Math.min(
      100,
      50 +
        (opener.length <= 74 ? 18 : 8) +
        (sensoryPattern.test(opener) ? 14 : 4) +
        (curiosityPattern.test(opener.toLowerCase()) ? 12 : 6)
    );
    const pacingScore = Math.min(
      100,
      52 +
        (lines.length >= 5 && lines.length <= 11 ? 16 : 8) +
        (averageLength >= 8 && averageLength <= 24 ? 14 : 6) +
        lines.reduce((score, line) => score + (dangerousRevealPattern.test(line.toLowerCase()) ? 2 : 0), 0)
    );
    const endingStrength = Math.min(
      100,
      48 +
        (ending.length <= 100 ? 14 : 6) +
        (dangerousRevealPattern.test(ending.toLowerCase()) ? 20 : 8) +
        (sensoryPattern.test(ending) ? 12 : 6)
    );
    const visualPayoffDensity = Math.min(
      100,
      40 + lines.reduce((score, line) => score + (sensoryPattern.test(line) ? 8 : 0) + (dangerousRevealPattern.test(line.toLowerCase()) ? 5 : 0), 0)
    );
    const subtitleReadability = Math.min(
      100,
      54 +
        (averageLength <= 17 ? 18 : 6) +
        lines.reduce((score, line) => score + (line.length <= 120 ? 3 : 0), 0)
    );
    const missingContextFlags = this.buildMissingContextFlags(story, lines, skeleton);
    const bannedFillerCount = lines.filter((line) => hasBannedFiller(line)).length;
    const weakLineFlags = lines
      .map((line, index) => ({ line, index }))
      .filter(
        ({ line }) =>
          hasBannedFiller(line) ||
          blandPattern.test(line) ||
          genericCaseWrapupPattern.test(line) ||
          /\b(feels|sounds|legend|folklore|story)\b/i.test(line) ||
          (line.split(/\s+/).length > 24 && !factualAnchorPattern.test(line) && !specificCaseDetailPattern.test(line)) ||
          (!sensoryPattern.test(line) &&
            !dangerousRevealPattern.test(line.toLowerCase()) &&
            !factualAnchorPattern.test(line) &&
            !specificCaseDetailPattern.test(line) &&
            line.length > 96)
      )
      .map(({ line, index }) => `Line ${index + 1} may drag: ${line}`)
      .concat(missingContextFlags);

    const overallScore = Math.max(
      0,
      Math.round(
      (hookStrength * 0.2 +
        firstThreeSecondsScore * 0.2 +
        pacingScore * 0.2 +
        endingStrength * 0.18 +
        visualPayoffDensity * 0.12 +
        subtitleReadability * 0.1) -
        missingContextFlags.length * 6
      )
    );

    return {
      hookStrength,
      firstThreeSecondsScore,
      pacingScore,
      endingStrength,
      visualPayoffDensity,
      subtitleReadability,
      overallScore,
      bannedFillerCount,
      missingContextFlags,
      weakLineFlags
    };
  }

  private mergeSkeleton(base: FactualSkeleton, override?: Partial<FactualSkeleton>): FactualSkeleton {
    return {
      corePremise: normalizeSentence(override?.corePremise ?? base.corePremise),
      strongestFactualAnchor: normalizeSentence(override?.strongestFactualAnchor ?? base.strongestFactualAnchor),
      repeatedDisturbingDetail: normalizeSentence(override?.repeatedDisturbingDetail ?? base.repeatedDisturbingDetail),
      contradictionOrUnresolvedPoint: normalizeSentence(
        override?.contradictionOrUnresolvedPoint ?? base.contradictionOrUnresolvedPoint
      ),
      endingImplication: normalizeSentence(override?.endingImplication ?? base.endingImplication),
      requiredContextFacts: uniqueLines(override?.requiredContextFacts?.length ? override.requiredContextFacts : base.requiredContextFacts).slice(0, 6)
    };
  }

  private async requestOpenAiScriptPayload(
    systemPrompt: string,
    userPrompt: string,
    modelCandidates: string[]
  ): Promise<ParsedScriptPayload | undefined> {
    for (const model of modelCandidates) {
      try {
        const response = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${appConfig.openAiApiKey}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            model,
            temperature: 0.45,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: userPrompt }
            ]
          })
        });

        if (!response.ok) {
          continue;
        }

        const payload = (await response.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const content = payload.choices?.[0]?.message?.content;
        if (!content) {
          continue;
        }

        const parsed = parseJsonBlock(content) as ParsedScriptPayload | undefined;
        if (parsed) {
          return parsed;
        }
      } catch {
        continue;
      }
    }

    return undefined;
  }

  private async repairScriptWithOpenAi(
    story: StoryPacket,
    research: ResearchPack,
    skeleton: FactualSkeleton,
    currentLines: string[],
    issues: string[]
  ): Promise<ParsedScriptPayload | undefined> {
    const modelCandidates = Array.from(new Set([appConfig.openAiScriptModel, "gpt-4.1-mini"]));
    const systemPrompt = [
      "You repair short documentary-horror scripts.",
      "Your job is to remove filler framing, restore missing case context, and keep the tone calm, precise, ominous, and evidence-driven.",
      "Do not invent scenes, dialogue, emotional reactions, or unsupported facts.",
      "Return strict JSON only."
    ].join(" ");
    const userPrompt = [
      'Return JSON in this shape: {"hookTitle":"...","hookBody":"...","lines":["..."],"skeleton":{"corePremise":"...","strongestFactualAnchor":"...","repeatedDisturbingDetail":"...","contradictionOrUnresolvedPoint":"...","endingImplication":"...","requiredContextFacts":["..."]}}.',
      "Revise the script so it directly states the disturbing facts instead of commenting on them.",
      "Use 7 to 10 lines when needed for clarity.",
      "Every line must add evidence, tension, or a disturbing implication.",
      "Never use filler transitions such as 'what kept the case alive' or 'this is where it gets strange'.",
      `Story title: ${story.title}`,
      `Location: ${story.location}`,
      `Era: ${story.era}`,
      `Research summary: ${research.summary}`,
      `Required context facts: ${skeleton.requiredContextFacts.join(" ")}`,
      `Detected issues: ${issues.join(" ")}`,
      `Current script lines: ${currentLines.join(" ")}`
    ].join("\n");

    return await this.requestOpenAiScriptPayload(systemPrompt, userPrompt, modelCandidates);
  }

  private async generateWithOpenAi(
    story: StoryPacket,
    research: ResearchPack,
    allowOpenAi = true,
    currentDraftText?: string
  ): Promise<{ lines: string[]; hookTitle?: string; hookBody?: string; skeleton?: FactualSkeleton } | undefined> {
    if (!this.canUseOpenAi(allowOpenAi)) {
      return undefined;
    }

    const skeleton = this.buildFactualSkeleton(story, research);
    const rewriteMode = Boolean(currentDraftText?.trim());
    const prompt = [
      'Return only JSON in this shape: {"hookTitle":"...","hookBody":"...","lines":["..."],"skeleton":{"corePremise":"...","strongestFactualAnchor":"...","repeatedDisturbingDetail":"...","contradictionOrUnresolvedPoint":"...","endingImplication":"...","requiredContextFacts":["..."]}}.',
      rewriteMode
        ? "Rewrite the current script into a stronger documentary-horror YouTube Shorts narration based on the same reported facts, witness claims, folklore details, and unresolved contradictions."
        : "Write a documentary-horror YouTube Shorts script based on reported facts, witness claims, folklore details, and unresolved contradictions.",
      "Tone: calm, precise, ominous, investigative, serious, and unsettling without sounding theatrical.",
      "Do not write fictional creepypasta. Do not invent scenes, dialogue, witness reactions, or unsupported emotional color.",
      "Do not use filler framing such as 'what kept the case alive', 'what still bothers people', 'this is where it gets strange', or 'this is what made it scary'.",
      "If the case hinges on an accusation, a death, an exhumation, an examination, a photograph, a witness contradiction, a conviction, or a physical finding, say that fact directly and clearly.",
      "Use 7 to 10 lines when needed for clarity. Shorter is fine only if the factual skeleton is still complete.",
      "Every line must add evidence, tension, or a disturbing implication.",
      "Start with the single strongest specific fact or credibility anchor immediately.",
      "End on the contradiction, image, or implication that keeps the case alive without using meta phrasing about why it lasted.",
      rewriteMode
        ? "Improve weak openings, tighten vague lines, remove metadata-sounding narration, and end on the strongest unresolved physical detail."
        : "Prefer the strongest physical sequence, disturbing evidence detail, or unresolved contradiction over general summary language.",
      "Hook title must be 3 to 6 words and phone-safe.",
      "Hook body must be 4 to 8 words and support the title without spoiling the ending.",
      `Story title: ${story.title}`,
      `Location: ${story.location}`,
      `Era: ${story.era}`,
      `Hook: ${story.hook}`,
      `Overview: ${story.overview}`,
      `Key facts: ${story.keyFacts.join(" ")}`,
      `Notable moments: ${story.notableMoments.join(" ")}`,
      `Research summary: ${research.summary}`,
      `Core case premise: ${skeleton.corePremise}`,
      `Strongest factual anchor: ${skeleton.strongestFactualAnchor}`,
      `Most repeated disturbing detail: ${skeleton.repeatedDisturbingDetail}`,
      `Contradiction or unresolved point: ${skeleton.contradictionOrUnresolvedPoint}`,
      `Ending implication: ${skeleton.endingImplication}`,
      `Required context facts that cannot be omitted: ${skeleton.requiredContextFacts.join(" ")}`,
      rewriteMode ? `Current draft to improve: ${currentDraftText?.trim()}` : undefined
    ].join("\n");

    const modelCandidates = Array.from(new Set([appConfig.openAiScriptModel, "gpt-4.1-mini"]));
    const parsed = await this.requestOpenAiScriptPayload(
      [
        "You write short documentary-horror narration for scary YouTube Shorts.",
        "You focus on disturbing evidence, witness consistency, physical findings, and contradictions that survived skepticism.",
        "You do not write spooky commentary about the story. You state the actual detail directly.",
        "Return strict JSON only."
      ].join(" "),
      prompt,
      modelCandidates
    );
    if (!parsed?.lines?.length) {
      return undefined;
    }

    const mergedSkeleton = this.mergeSkeleton(skeleton, parsed.skeleton);
    const sanitizedLines = this.buildStructuredScriptFromFacts(story, mergedSkeleton, parsed.lines);
    if (sanitizedLines.length < 6) {
      return undefined;
    }

    const issues = this.buildMissingContextFlags(story, sanitizedLines, mergedSkeleton);
    if (issues.length > 0) {
      const repaired = await this.repairScriptWithOpenAi(story, research, mergedSkeleton, sanitizedLines, issues);
      const repairedSkeleton = repaired ? this.mergeSkeleton(mergedSkeleton, repaired.skeleton) : mergedSkeleton;
      const repairedLines = repaired?.lines ? this.buildStructuredScriptFromFacts(story, repairedSkeleton, repaired.lines) : [];
      if (repairedLines.length >= 6 && this.buildMissingContextFlags(story, repairedLines, repairedSkeleton).length < issues.length) {
        return {
          lines: repairedLines.slice(0, 10),
          hookTitle: repaired?.hookTitle ?? parsed.hookTitle,
          hookBody: repaired?.hookBody ?? parsed.hookBody,
          skeleton: repairedSkeleton
        };
      }
    }

    return {
      lines: sanitizedLines.slice(0, 10),
      hookTitle: parsed.hookTitle,
      hookBody: parsed.hookBody,
      skeleton: mergedSkeleton
    };
  }

  private buildArtifact(
    story: StoryPacket,
    variant: VariantKind,
    sentences: string[],
    subtitleBlocks?: string[],
    referenceManifest?: ReferenceVideoManifest,
    aiHooks?: { hookTitle?: string; hookBody?: string },
    skeleton?: FactualSkeleton
  ): ScriptArtifact {
    const introHookTitle = hookCase(
      trimHook(referenceManifest?.introHookTitle ?? aiHooks?.hookTitle ?? this.buildIntroHookTitle(story, sentences), appConfig.introMaxTitleChars, 6)
    );
    const introHookBody =
      trimHook(referenceManifest?.introHookBody ?? aiHooks?.hookBody ?? this.buildIntroHookBody(story, sentences) ?? "", appConfig.introMaxBodyChars, 8, true) || undefined;
    const paragraphs = [
      sentences.slice(0, 2).join(" "),
      sentences.slice(2, 5).join(" "),
      sentences.slice(5).join(" ")
    ].filter(Boolean);
    const text = paragraphs.join("\n\n");

    return {
      variant,
      text,
      paragraphs,
      sentenceBlocks: splitIntoSentences(text),
      subtitleBlocks,
      wordCount: countWords(text),
      introHookTitle,
      introHookBody,
      referenceManifestId: referenceManifest?.id,
      quality: this.buildQuality(story, sentences, skeleton)
    };
  }

  fromPreparedPreview(
    story: StoryPacket,
    variant: VariantKind,
    preview: CandidateScriptPreview,
    beatOutline?: CandidateBeatPreview[]
  ): ScriptArtifact {
    const paragraphs = preview.text
      .split(/\n\s*\n/)
      .map((paragraph) => paragraph.trim())
      .filter(Boolean);
    const sentenceBlocks =
      beatOutline?.map((beat) => normalizeSentence(beat.spokenLine || beat.subtitleLine)).filter(Boolean) ??
      splitIntoSentences(preview.text);
    const subtitleBlocks =
      beatOutline?.map((beat) => normalizeSentence(beat.subtitleLine || beat.spokenLine)).filter(Boolean) ?? sentenceBlocks;

    return this.buildArtifact(story, variant, sentenceBlocks, subtitleBlocks, undefined, {
      hookTitle: preview.introHookTitle,
      hookBody: preview.introHookBody
    }, this.buildFactualSkeleton(story, {
      summary: preview.text,
      whyItWorks: [],
      keyFacts: [],
      visualBrief: [],
      sourceList: [],
      warnings: []
    }));
  }

  previewFromText(
    story: StoryPacket,
    variant: VariantKind,
    text: string,
    options?: {
      hookTitle?: string;
      hookBody?: string;
    }
  ): ScriptArtifact {
    const cleanedText = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .join(" ");
    const sentenceBlocks = splitIntoSentences(cleanedText)
      .map((line) => normalizeSentence(line))
      .filter(Boolean);
    const safeSentences = sentenceBlocks.length > 0 ? sentenceBlocks : [normalizeSentence(cleanedText || story.hook)];

    return this.buildArtifact(story, variant, safeSentences, safeSentences, undefined, {
      hookTitle: options?.hookTitle,
      hookBody: options?.hookBody
    });
  }

  async preview(
    story: StoryPacket,
    research: ResearchPack,
    variant: VariantKind,
    options?: {
      referenceManifest?: ReferenceVideoManifest;
      allowOpenAi?: boolean;
    }
  ): Promise<ScriptArtifact> {
    const referenceManifest = options?.referenceManifest;
    const fallbackSkeleton = this.buildFactualSkeleton(story, research);
    const aiResult = referenceManifest ? undefined : await this.generateWithOpenAi(story, research, options?.allowOpenAi ?? false);
    const generatedSentences = referenceManifest
      ? this.buildReferenceSentences(referenceManifest)
      : aiResult?.lines ?? this.buildStructuredScriptFromFacts(story, fallbackSkeleton, this.buildSentences(story, research, variant));
    const sentences = referenceManifest ? generatedSentences : this.ensureTitleNearStart(story, generatedSentences);
    const subtitleBlocks = referenceManifest
      ? referenceManifest.beats.map((beat) => normalizeSentence(beat.subtitleText ?? beat.narrationText))
      : undefined;

    return this.buildArtifact(
      story,
      variant,
      sentences,
      subtitleBlocks,
      referenceManifest,
      aiResult,
      aiResult?.skeleton ?? fallbackSkeleton
    );
  }

  async generate(
    projectDir: string,
    story: StoryPacket,
    research: ResearchPack,
    variant: VariantKind,
    referenceManifest?: ReferenceVideoManifest,
    options?: {
      preparedPreview?: CandidateScriptPreview;
      preparedBeatOutline?: CandidateBeatPreview[];
    }
  ): Promise<ScriptArtifact> {
    const artifact = options?.preparedPreview
      ? this.fromPreparedPreview(story, variant, options.preparedPreview, options.preparedBeatOutline)
      : await this.preview(story, research, variant, {
          referenceManifest,
          allowOpenAi: true
        });
    const text = artifact.text;

    await writeTextFile(path.join(projectDir, "scripts", `${variant}-script.txt`), text);
    await writeTextFile(
      path.join(projectDir, "scripts", `${variant}-script.meta.txt`),
      [
        `Variant: ${VARIANT_PRESETS[variant].label}`,
        `Word count: ${artifact.wordCount}`,
        `Intro hook: ${artifact.introHookTitle}`,
        `Intro teaser: ${artifact.introHookBody ?? "n/a"}`,
        `Shorts quality: ${artifact.quality.overallScore}`,
        "",
        ...artifact.sentenceBlocks.map((line, index) => `${index + 1}. ${line}`)
      ].join("\n")
    );

    return artifact;
  }

  async improve(
    story: StoryPacket,
    research: ResearchPack,
    variant: VariantKind,
    currentDraftText: string
  ): Promise<ScriptArtifact> {
    const improved = await this.generateWithOpenAi(story, research, true, currentDraftText);
    if (!improved?.lines?.length) {
      return this.previewFromText(story, variant, currentDraftText);
    }

    const sentences = this.ensureTitleNearStart(story, improved.lines);
    return this.buildArtifact(story, variant, sentences, undefined, undefined, improved, improved.skeleton);
  }
}
