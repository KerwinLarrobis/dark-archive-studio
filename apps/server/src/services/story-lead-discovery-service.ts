import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import type {
  CandidateState,
  DiscoveryProviderHealthStatus,
  DiscoveryLaneId,
  EvidenceAssetClassification,
  EvidenceAssetType,
  EvidenceBundleAsset,
  EvidenceProviderId,
  SourceReference,
  StoryCandidate,
  StoryLaneId,
  StoryLead,
  StoryLeadBankState,
  StoryLeadDiscoveryStatus,
  StoryLeadRecord,
  StoryLeadResearchDepth,
  StoryLeadStatus,
  StoryLeadSourceType,
  StorySeed
} from "@dark-archive/shared";
import { appConfig } from "../config.js";
import { ProviderRegistry, type ProviderProbeResult } from "../providers/provider-registry.js";
import type { AssetCandidate, LeadSourceCandidate } from "../providers/provider-types.js";
import { ensureDir, readJsonFile, writeJsonFile } from "../utils/fs-utils.js";
import { sanitizeFilename } from "../utils/text-utils.js";
import { CandidateRepository } from "./candidate-repository.js";
import { ProjectRepository } from "./project-repository.js";
import { StoryLeadRepository, type StoryLeadQueueMeta } from "./story-lead-repository.js";

const STORY_LEAD_DISCOVERY_VERSION = "2026-04-09-lead-bank-redesign-v1";
const DISCOVERY_PROVIDER_HEALTH_TTL_MS = 10 * 60 * 1000;
const PRIMARY_SURFACED_DISCOVERY_PROVIDERS = new Set<EvidenceProviderId>([
  "you",
  "gdelt",
  "library-of-congress",
  "chronicling-america",
  "trove"
]);
const BROAD_DISCOVERY_PRIMARY_PROVIDERS = new Set<AssetCandidate["provider"]>([
  "you",
  "library-of-congress",
  "trove"
]);
const RECENT_LANE_PRIMARY_PROVIDERS = new Set<AssetCandidate["provider"]>(["you", "gdelt"]);
const genericLeadPattern =
  /\b(view|scene|record group|general correspondence|index card|cover page|map|poster|print|collection|album|service documents|correspondence|scope and content|original caption)\b/i;
const compilationPattern =
  /\b(history of|guide to|catalog|catalogue|reader|anthology|collection of|stories of|true stories of|true stories from|terrifyingly true stories|summary statistics|report of|annual report|record books?|volume \d+|log book|recovery strategy|biological opinion|policy plan|draft strategy)\b/i;
const noisyLeadPattern =
  /\b(official military personnel file|young man|young woman|friendly blow up|town fair|army nurse|laundress|efficiency report|medical records?|disciplinary|cia reading room|approved for release|memo:|record books?|dragon|fantasy|\bmps\b|national register|historic district|search reference|government publishing office|scope and content|original caption|salmon recovery|power system)\b/i;
const fictionalLeadPattern =
  /\b(is\s+(?:an?|the)\s+(?:[a-z-]+\s+){0,6}(play|television series|documentary series|series|video game|company|proverb|novel|film|song|album|show\/documentary)|reality legal show|cable channel|anime television series|casual game developer|popular culture)\b/i;
const genericConceptPattern =
  /\b(urban legend|ghost story|industrial fire|chemical accident|haunted vehicle|cryptid|occult object|haunted attraction|massacre$|disappearance$|expedition$|premature burial|mass hysteria)\b/i;
const multiCaseOverviewPattern =
  /\b(cases? of|stories of|examples of|throughout history|newspapers have reported cases|according to a popular legend recorded|one of the most popular legends)\b/i;
const listicleTitlePattern =
  /^(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+\b/i;
const roundupTitlePattern =
  /\b(cold cases|unsolved mysteries|mysterious disappearances|true stories|hauntings|ghost stories|abandoned asylums|abandoned resorts|abandoned hotels|creepy places|haunted places|haunted hospitals|haunted hotels|haunted prisons|urban legends|disturbing incidents|strange deaths)\b/i;
const technicalDocumentPattern =
  /\b(pdf|journal|study|review|research|case study|systematic review|methodology|conference|white paper|technical report|abstract|challenges and solutions|challenge(?:s)?|solution(?:s)?|doi)\b/i;
const metaCommentaryPattern =
  /\b(what makes|why it sticks|why this lead is strong|it is worth reviewing|worth a video|works as a|strong short material|stronger [a-z- ]+ candidate|gives the queue|the unsettling part|the disturbing part|story is unsettling because|staying power comes from|its staying power comes from|its charm comes from|its appeal comes from|what makes it last is|what makes it memorable is|story works because|case works because|case sticks because|story stays alive because|lasted because|surfaced through|visual support|documentary short|source reference(?:s)?|visual lead(?:s)?|curated seed entry|use for|free-use|source trail starts|primary source trail|areas of significance include|this resource is located|architectural classifications include|photograph-centered cases work best|maritime disasters often|industrial disasters tend to|official crash records|archive-style visuals|grounds and exterior imagery|visual query hints available)\b/i;
const evidenceMetricPattern =
  /\b(\d+\s+source reference(?:s)?|\d+\s+visual lead(?:s)?|provider match(?:es)?|source diversity|rights-cleared|worth a video|documentary short)\b/i;
const summaryNoisePattern = /\b(register reference number|original caption|persistent url|repository:|access restrictions?|use restrictions?|created by:|production date:|from: photographic prints|thumbnail preview only)\b/i;
const filenameLikePattern = /\.(jpg|jpeg|png|webp|tif|tiff|gif)$/i;
const narrativeVerbPattern =
  /\b(is|was|were|became|said|found|killed|died|sank|burned|burnt|disappeared|struck|reported|accused|left|occurred|took|trapped|attacked|saw|heard|discovered|exhumed|centered|unfolded|collapsed|survived|rescued|haunted|claimed|destroyed|exploded|murdered|vanished)\b/i;
const visualCaptionPattern =
  /\b(photo taken|photograph taken|photograph of|portrait of|engraving|print(?:ed)?\b|depicts?|portrayal|illustration|glass negatives?|in the foreground|in the background|on the right|on the left|at left|at right|flickr commons project)\b/i;
const nonStoryLeadPattern =
  /\b(lodge|museum|building|house|site|hall|fort|portrait|demonstration|photograph|view|inspection|inspecting|interior|exterior|resource|historic place)\b/i;
const routineIncidentPattern =
  /\b(workplace accident|industrial accident|employee\b|worker\b|maintenance\b|osha\b|construction accident|police say|sheriff|deputies|officers|arrested|charged|suspect|traffic crash|vehicle crash|crash on|breaking news|officials said|according to police|routine investigation|community mourns)\b/i;
const recentNewsPattern =
  /\b(this week|today|yesterday|monday|tuesday|wednesday|thursday|friday|saturday|sunday|2025|2026)\b/i;
const promotionalWrapperPattern =
  /\b(official blog|our blog|have you searched|ghosts and goblins|read more here|family tree|take turns one week|when it isn['’]t your turn|on the internet|online message forums|subscribe|newsletter|click here|hotspot for paranormal enthusiasts|one of hundreds of|stories found within the pages of|paranormal enthusiasts|plenty of stories on the internet)\b/i;
const blogVoicePattern = /\b(i found|i guess|we found|we heard|i searched|searching old online message forums)\b/i;
const weakQuestionPattern = /\?/;
const lowSignalDomainPattern = /(?:^|\.)blog\.|blog\.newspapers\.com$|medium\.com$|substack\.com$|wordpress\.com$/i;
const currentNewsWrapperPattern = /\b(watch the video above|video above|watch the report|reporting team|our team|news team|latest headlines)\b/i;
const channelLegendPattern = /\b(legend|folklore|urban legend|ghost|haunted|witch|devil|phantom|apparition|curse|cursed|creature|cryptid)\b/i;
const channelMysteryPattern = /\b(unexplained|mysterious|mystery|missing|disappearance|vanished|strange death|found dead|inquest|witness|unresolved)\b/i;
const channelHistoryPattern = /\b(historical|archive|newspaper|old newspaper|inquest|coroner|mass hysteria|panic|buried alive|riot|massacre|fire|asylum|hospital|prison)\b/i;
const channelSecrecyPattern = /\b(secret|secrecy|classified|experiment|hearing|inquiry|state hospital|institutional|cover-up|abuse|testimony|official file|government)\b/i;
const channelExpeditionPattern = /\b(expedition|survival|lost party|mountain pass|recovery|camp|wilderness|explorer|trail|avalanche|frozen)\b/i;
const channelEeriePlacePattern = /\b(local history|photograph|object|artifact|house|hotel|road|bridge|cemetery|lighthouse|manor|museum)\b/i;
const monthNames = new Set([
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december"
]);
const stopWords = new Set([
  "a",
  "an",
  "and",
  "at",
  "case",
  "file",
  "incident",
  "message",
  "of",
  "on",
  "report",
  "story",
  "the",
  "to"
]);

type DiscoveryAction = "bootstrap" | "find" | "top-up" | "refresh-surfaced" | "migrate";
type LeadCollectionMode = "manual" | "background";
type DiscoveryTopicFamily =
  | "crime"
  | "folklore"
  | "eerie-photograph"
  | "institution-place"
  | "artifact-object"
  | "war-military"
  | "government-archive"
  | "industrial-disaster"
  | "expedition-survival"
  | "transport-disaster";
type DiscoveryLaneFilter = DiscoveryLaneId | StoryLaneId;

interface DiscoveryRecipe {
  id: string;
  discoveryLane?: DiscoveryLaneId;
  topicFamily: DiscoveryTopicFamily;
  lane: StoryLaneId;
  category: string;
  whyDisturbing: string;
  whySelected: string[];
  queries: string[];
  requiredTokens: string[];
  incidentTokens: string[];
  tags: string[];
  musicMood: StorySeed["musicMood"];
  sourceHints: string[];
}

interface DiscoveryCollector {
  id: string;
  label: string;
  providerIds: AssetCandidate["provider"][];
  recipes: DiscoveryRecipe[];
  lane?: DiscoveryLaneId;
  implemented?: boolean;
  note?: string;
}

interface CachedDiscoveryQuery {
  createdAt: string;
  query: string;
  providerIds: AssetCandidate["provider"][];
  records?: LeadSourceCandidate[];
  assets?: AssetCandidate[];
}

interface CachedNarrativePage {
  createdAt: string;
  url: string;
  title: string;
  sentences: string[];
}

interface LocCollectionSearchRecord {
  title?: string;
  description?: string[];
  date?: string;
  id?: string;
  url?: string;
  image_url?: string[];
  location?: string[];
  subject?: string[];
  partof?: string[];
}

interface LocCollectionSearchResponse {
  results?: LocCollectionSearchRecord[];
}

interface GdeltArticleRecord {
  url?: string;
  url_mobile?: string;
  title?: string;
  seendate?: string;
  socialimage?: string;
  domain?: string;
  language?: string;
}

interface GdeltArticleResponse {
  articles?: GdeltArticleRecord[];
}

interface DiscoveryQueryResult {
  sources: LeadSourceCandidate[];
  cacheHit: boolean;
  providerIds: AssetCandidate["provider"][];
  remoteSearchCallCount: number;
  youSearchCallCount: number;
  cachePolicy: "allow-cache" | "force-fresh";
  usedCacheOnly: boolean;
}

interface DiscoveryActionReport {
  executionMode: LeadCollectionMode;
  queryCount: number;
  cacheHitCount: number;
  remoteSearchCallCount: number;
  youSearchCallCount: number;
  deepFetchCount: number;
  estimatedSearchCostUsd: number;
  cachePolicy: "allow-cache" | "force-fresh";
  usedCacheOnly: boolean;
  rawSourceCount: number;
  rawLeadCount: number;
  resultsInspectedCount: number;
  narrativeCandidateCount: number;
  acceptedProviderNativeCount: number;
  duplicateRejectedCount: number;
  weakRejectedCount: number;
  triageRejectedCount: number;
  deepVerificationRejectedCount: number;
  mediaOnlyRejectedCount: number;
  thinSummaryRejectedCount: number;
  nonStoryRejectedCount: number;
  offThemeRejectedCount: number;
  tooRecentRejectedCount: number;
  tooRoutineRejectedCount: number;
  hiddenWeakCount: number;
  surfacedAddedCount: number;
  surfacedReplacedCount: number;
  refreshedChangedCount: number;
  providersSearched: EvidenceProviderId[];
  collectorsSearched: string[];
  lanesSearched: DiscoveryLaneId[];
  queryPackLabels: string[];
  acceptedByLane: Record<string, number>;
  stopReason?: string;
  stoppedEarly: boolean;
  budgetExhausted: boolean;
  maxSearchCalls: number;
  maxResultsPerSearch: number;
  strongCandidateTarget: number;
  details: string[];
}

interface DiscoveryUsageTotals {
  sessionStartedAt: string;
  sessionRemoteSearchCallCount: number;
  sessionYouSearchCallCount: number;
  sessionDeepFetchCount: number;
  sessionEstimatedSearchCostUsd: number;
  recordedRemoteSearchCallCount: number;
  recordedYouSearchCallCount: number;
  recordedDeepFetchCount: number;
  recordedEstimatedSearchCostUsd: number;
  recordedManualRemoteSearchCallCount: number;
  recordedBackgroundRemoteSearchCallCount: number;
  recordedManualEstimatedSearchCostUsd: number;
  recordedBackgroundEstimatedSearchCostUsd: number;
  estimatedRemainingSearchCreditsUsd?: number;
  searchCostEstimateNote: string;
  exactYouCreditBalanceAvailable: false;
}

export interface StoryLeadDiscoveryCycleReport {
  executionMode: LeadCollectionMode;
  startedAt: string;
  finishedAt: string;
  queryCount: number;
  cacheHitCount: number;
  remoteSearchCallCount: number;
  youSearchCallCount: number;
  deepFetchCount: number;
  estimatedSearchCostUsd: number;
  cachePolicy: "allow-cache" | "force-fresh";
  usedCacheOnly: boolean;
  rawSourceCount: number;
  rawLeadCount: number;
  resultsInspectedCount: number;
  narrativeCandidateCount: number;
  acceptedProviderNativeCount: number;
  duplicateRejectedCount: number;
  weakRejectedCount: number;
  triageRejectedCount: number;
  deepVerificationRejectedCount: number;
  mediaOnlyRejectedCount: number;
  thinSummaryRejectedCount: number;
  nonStoryRejectedCount: number;
  offThemeRejectedCount: number;
  tooRecentRejectedCount: number;
  tooRoutineRejectedCount: number;
  hiddenWeakCount: number;
  surfacedAddedCount: number;
  surfacedReplacedCount: number;
  surfacedChangedCount: number;
  surfacedCount: number;
  unseenCount: number;
  hiddenCount: number;
  totalCount: number;
  providersSearched: EvidenceProviderId[];
  collectorsSearched: string[];
  lanesSearched: DiscoveryLaneId[];
  queryPackLabels: string[];
  acceptedByLane: Record<string, number>;
  acceptedLeadIds: string[];
  stopReason?: string;
  stoppedEarly: boolean;
  budgetExhausted: boolean;
  maxSearchCalls: number;
  maxResultsPerSearch: number;
  strongCandidateTarget: number;
  summary: string;
  details: string[];
}

export interface StoryLeadDiscoveryCycleResult {
  status: StoryLeadDiscoveryStatus;
  report: StoryLeadDiscoveryCycleReport;
}

interface DiscoveryProviderHealthCacheEntry {
  checkedAtMs: number;
  status: DiscoveryProviderHealthStatus;
}

interface SurfaceQueueResult {
  surfacedLeads: StoryLeadRecord[];
  addedCount: number;
  replacedCount: number;
  changedCount: number;
}

interface LeadNarrativeResult {
  leadSummary: string;
  coreIncident: string;
  scaryHook: string;
  whyItSticks: string;
  summaryQualityScore: number;
  narrativeSentenceCount: number;
  evidenceSnippets: string[];
}

interface ChannelFitEvaluation {
  passed: boolean;
  score: number;
  signals: string[];
  passReasons: string[];
  rejectedReason?: "off-theme" | "too-recent" | "too-routine";
}

interface DiscoveryDraftResult {
  draft?: DiscoveryLeadDraft;
  rejectionReason?: "missing-title" | "caption-only" | "non-story" | "thin-summary" | "off-theme" | "too-recent" | "too-routine";
}

interface DiscoveryLeadDraft {
  id: string;
  collectorId: string;
  collectorName: string;
  discoveryLane?: DiscoveryLaneId;
  topicFamily: DiscoveryTopicFamily;
  title: string;
  lane: StoryLaneId;
  category: string;
  year?: string;
  location?: string;
  canonicalStoryKey: string;
  sourceFingerprint: string;
  leadFamilyId: string;
  canonicalEventKey?: string;
  leadSourceType: StoryLeadSourceType;
  bankState: StoryLeadBankState;
  researchDepth: StoryLeadResearchDepth;
  summary: string;
  leadSummary: string;
  coreIncident: string;
  scaryHook: string;
  whyItSticks: string;
  incidentDate?: string;
  sourcePublicationDate?: string;
  publicationYear?: string;
  sourceDomain?: string;
  normalizedLocationKey?: string;
  entityFingerprints: string[];
  summaryQualityScore: number;
  narrativeSentenceCount: number;
  summaryBuiltFrom: string[];
  mediaOnly: boolean;
  storyQualityGatePassed: boolean;
  researchedAt?: string;
  deepVerificationFetchedAt?: string;
  deepVerificationSourceUrl?: string;
  deepVerificationSnippetCount?: number;
  deepVerificationScore?: number;
  confidenceScore: number;
  evidenceSnippets: string[];
  channelFitScore: number;
  channelFitSignals: string[];
  passReasons: string[];
  rejectedReason?: string;
  whyDisturbing: string;
  whySelected: string[];
  providerIds: Set<EvidenceProviderId>;
  sourceReferences: SourceReference[];
  sampleAssets: EvidenceBundleAsset[];
  documentationStrengthScore: number;
  realVisualAvailabilityScore: number;
  sourceRichnessScore: number;
  caseSpecificityScore: number;
  evidenceBundleStrength: number;
  actualCaseImageCount: number;
  documentAssetCount: number;
  newspaperAssetCount: number;
  officialReportCount: number;
  rightsClearedAssetCount: number;
  actualCaseCoverageRatio: number;
  dedupeKeys: Set<string>;
  sourceQueryTerms: Set<string>;
  lead: StoryLead;
  storySeed: StorySeed;
}

interface CandidateTriageResult {
  accepted: boolean;
  reason?: "caption-only" | "non-story" | "thin-summary" | "off-theme" | "too-recent" | "too-routine";
}

interface DeepVerificationResult {
  source: LeadSourceCandidate;
  fetched: boolean;
  cacheHit: boolean;
}

const coreDiscoveryCollectors: DiscoveryCollector[] = [
  {
    id: "folklore-and-urban-legends",
    label: "Legends / folklore collector",
    lane: "legends-folklore",
    implemented: true,
    providerIds: ["you", "library-of-congress"],
    recipes: [
      {
        id: "place-bound-legends",
        discoveryLane: "legends-folklore",
        topicFamily: "folklore",
        lane: "regional-legends",
        category: "legend or folklore case",
        whyDisturbing: "The strongest folklore leads are tied to a real road, bridge, town, family, or witness trail instead of floating free as generic spooky trivia.",
        whySelected: ["Channel-fit folklore lane", "Prefers real places and witnesses", "Avoids routine incident drift"],
        queries: [
          "\"witch curse\" cemetery local history deaths",
          "\"haunted bridge\" local legend witness death",
          "\"ghost road\" town history newspaper",
          "\"devil's bridge\" local history tragedy"
        ],
        requiredTokens: ["legend", "haunted", "ghost", "witch", "devil", "phantom", "curse", "road", "bridge", "town"],
        incidentTokens: ["witness", "reported", "saw", "terror", "appearance", "attack", "panic", "history"],
        tags: ["legend", "folklore", "place"],
        musicMood: "folk-horror",
        sourceHints: ["local history", "newspaper archive", "witnesses", "named place"]
      }
    ]
  },
  {
    id: "haunted-institutions-and-places",
    label: "Haunted institutions collector",
    lane: "haunted-institutions",
    implemented: true,
    providerIds: ["you"],
    recipes: [
      {
        id: "dark-institutions",
        discoveryLane: "haunted-institutions",
        topicFamily: "institution-place",
        lane: "real-haunted-history",
        category: "haunted institution or place",
        whyDisturbing: "These leads work when the institution has real deaths, incidents, witnesses, or a documented dark history that can be retold cleanly.",
        whySelected: ["Institutional horror lane", "Better fit than routine recent facilities news", "Good manual image-hunt potential after approval"],
        queries: [
          "\"asylum fire\" haunting history deaths",
          "\"orphanage\" dark history haunting",
          "\"sanatorium\" deaths haunting history",
          "\"haunted prison\" riot deaths history"
        ],
        requiredTokens: ["asylum", "hospital", "prison", "orphanage", "sanatorium", "institution", "haunted", "ghost"],
        incidentTokens: ["death", "deaths", "witness", "apparition", "history", "reported", "fire", "abuse"],
        tags: ["institution", "haunting", "history"],
        musicMood: "haunted-ghostly",
        sourceHints: ["local history", "institution", "witnesses", "dark history"]
      }
    ]
  },
  {
    id: "unexplained-disappearances-and-deaths",
    label: "Unexplained case collector",
    lane: "unexplained-cases",
    implemented: true,
    providerIds: ["you", "library-of-congress"],
    recipes: [
      {
        id: "mystery-deaths-and-vanishings",
        discoveryLane: "unexplained-cases",
        topicFamily: "crime",
        lane: "strange-newspaper-files",
        category: "unexplained disappearance or strange death",
        whyDisturbing: "These stories only survive when the available reporting explains the actual case timeline instead of stopping at a headline or body-count fragment.",
        whySelected: ["Mystery-heavy documentary fit", "Prefers understandable case narratives", "Avoids routine police blotter tone"],
        queries: [
          "\"mysterious disappearance\" inquest newspaper",
          "\"found dead\" unexplained historical case",
          "\"vanished from camp\" newspaper archive",
          "\"coroner inquest\" strange death mystery"
        ],
        requiredTokens: ["disappearance", "missing", "vanished", "unexplained", "strange death", "inquest", "body", "found dead"],
        incidentTokens: ["search", "witness", "found", "dead", "disappeared", "inquest", "recovered", "identified"],
        tags: ["mystery", "disappearance", "history"],
        musicMood: "mystery-investigation",
        sourceHints: ["newspaper archive", "inquest", "witnesses", "case reporting"]
      }
    ]
  },
  {
    id: "disturbing-historical-incidents",
    label: "Disturbing historical incident collector",
    lane: "disturbing-history",
    implemented: true,
    providerIds: ["you", "library-of-congress"],
    recipes: [
      {
        id: "newspaper-nightmares",
        discoveryLane: "disturbing-history",
        topicFamily: "industrial-disaster",
        lane: "dark-archive",
        category: "disturbing historical incident",
        whyDisturbing: "The best historical incidents have named victims, a concrete scene, and enough old reporting to feel like a real case file rather than a vague tragedy label.",
        whySelected: ["Archive-horror lane", "Historical darkness over routine news", "Better match for the channel than current incidents"],
        queries: [
          "\"buried alive\" true story newspaper",
          "\"mass hysteria\" case newspaper",
          "\"poisoning\" coroner inquest old newspaper",
          "\"hospital fire\" victims newspaper archive"
        ],
        requiredTokens: ["mass hysteria", "buried alive", "poisoning", "fire", "riot", "panic", "deaths", "massacre", "inquest"],
        incidentTokens: ["reported", "killed", "dead", "witness", "inquest", "panic", "victims", "burned"],
        tags: ["historical", "incident", "newspaper"],
        musicMood: "sacred-dread",
        sourceHints: ["historical newspaper", "inquest", "dark history", "named victims"]
      }
    ]
  },
  {
    id: "government-secrecy-and-institutional-darkness",
    label: "Government secrecy collector",
    lane: "government-secrecy",
    implemented: true,
    providerIds: ["you", "library-of-congress"],
    recipes: [
      {
        id: "institutional-horror-files",
        discoveryLane: "government-secrecy",
        topicFamily: "government-archive",
        lane: "dark-archive",
        category: "government secrecy or institutional horror",
        whyDisturbing: "This lane is for inquiries, experiments, institutional abuses, and secrecy-heavy cases that already read like a dark file, not a bland policy story.",
        whySelected: ["Institutional darkness lane", "Story-first secrecy angle", "Good fit for archive-horror framing"],
        queries: [
          "\"secret experiment\" testimony victims",
          "\"state hospital\" abuse deaths inquiry",
          "\"institutional scandal\" hearing deaths",
          "\"classified experiment\" archive testimony"
        ],
        requiredTokens: ["government", "secret", "experiment", "hearing", "inquiry", "investigation", "state hospital", "institution", "abuse", "classified"],
        incidentTokens: ["deaths", "victims", "files", "testimony", "investigated", "fatal", "abuse", "witness"],
        tags: ["government", "secrecy", "institution"],
        musicMood: "mystery-investigation",
        sourceHints: ["hearing", "testimony", "institution", "official file"]
      }
    ]
  },
  {
    id: "expedition-and-survival-mysteries",
    label: "Expedition mystery collector",
    lane: "expedition-mysteries",
    implemented: true,
    providerIds: ["you", "library-of-congress"],
    recipes: [
      {
        id: "lost-expeditions",
        discoveryLane: "expedition-mysteries",
        topicFamily: "expedition-survival",
        lane: "dark-archive",
        category: "expedition or survival mystery",
        whyDisturbing: "These leads work when the route, failure point, recovery, and unanswered detail can already be reconstructed from the discovery text.",
        whySelected: ["Expedition / survival lane", "Good documentary-horror structure", "Avoids transport-heavy drift"],
        queries: [
          "\"lost expedition\" bodies found mystery",
          "\"mountain pass\" vanished expedition",
          "\"survival mystery\" explorer account",
          "\"recovery party\" expedition deaths"
        ],
        requiredTokens: ["expedition", "survival", "mountain", "pass", "explorer", "camp", "wilderness", "recovery"],
        incidentTokens: ["missing", "survived", "dead", "recovery", "search", "frozen", "vanished", "bodies"],
        tags: ["expedition", "survival", "mystery"],
        musicMood: "desert-ruin",
        sourceHints: ["expedition", "recovery", "wilderness", "survivor account"]
      }
    ]
  },
  {
    id: "eerie-local-history-and-objects",
    label: "Eerie local-history collector",
    lane: "eerie-local-history",
    implemented: true,
    providerIds: ["you"],
    recipes: [
      {
        id: "objects-photographs-and-places",
        discoveryLane: "eerie-local-history",
        topicFamily: "artifact-object",
        lane: "real-haunted-history",
        category: "eerie local history case",
        whyDisturbing: "This lane is for place-bound oddities, eerie photographs, and object cases that already have a concrete story attached to them.",
        whySelected: ["Channel-fit local-history lane", "Good visual/manual image-hunt potential", "Avoids bland place labels without a case"],
        queries: [
          "\"cursed photograph\" local history case",
          "\"haunted house\" deaths local history",
          "\"cemetery curse\" local history witness",
          "\"abandoned hotel\" dark history haunting"
        ],
        requiredTokens: ["cursed", "object", "photograph", "house", "hotel", "bridge", "road", "cemetery", "lighthouse", "local history"],
        incidentTokens: ["history", "case", "witness", "death", "photograph", "legend", "haunted", "mysterious"],
        tags: ["local history", "object", "photograph"],
        musicMood: "haunted-ghostly",
        sourceHints: ["local history", "case narrative", "photograph", "object"]
      }
    ]
  },
  {
    id: "recent-cases-advanced",
    label: "Recent cases collector",
    lane: "recent-cases",
    implemented: true,
    providerIds: ["you", "gdelt"],
    recipes: [
      {
        id: "recent-mystery-cases",
        discoveryLane: "recent-cases",
        topicFamily: "crime",
        lane: "strange-newspaper-files",
        category: "recent eerie case",
        whyDisturbing: "Recent mode is opt-in and only promotes genuinely eerie unexplained cases, not ordinary current events.",
        whySelected: ["Optional advanced recent lane", "Still story-first", "Keeps GDELT away from default discovery"],
        queries: [
          "\"mysterious disappearance\" recent investigation",
          "\"strange death\" unexplained investigation",
          "\"unexplained deaths\" facility investigation"
        ],
        requiredTokens: ["mysterious", "disappearance", "strange death", "unexplained", "investigation", "witness"],
        incidentTokens: ["missing", "dead", "investigation", "found", "witness", "searched", "mystery"],
        tags: ["recent", "advanced", "mystery"],
        musicMood: "mystery-investigation",
        sourceHints: ["recent narrative reporting", "mystery", "investigation"]
      }
    ]
  }
];

const activeDiscoveryCollectors: DiscoveryCollector[] = [
  ...coreDiscoveryCollectors,
  {
    id: "trove-historical-newspapers",
    label: "Trove historical newspaper collector",
    lane: "disturbing-history",
    implemented: true,
    providerIds: ["trove"],
    recipes: [
      {
        id: "trove-dark-case-files",
        discoveryLane: "disturbing-history",
        topicFamily: "crime",
        lane: "strange-newspaper-files",
        category: "historical newspaper mystery or disturbing incident",
        whyDisturbing: "Trove should only surface article-backed cases when the article text reconstructs the case, not when it just labels a clipping or isolated event fragment.",
        whySelected: ["Historical newspaper support lane", "Narrative article text only", "Australian and regional archive volume without paid tools"],
        queries: [
          "\"coroner\" mystery death newspaper",
          "\"missing person\" witness account newspaper",
          "\"witch\" panic newspaper",
          "\"haunted house\" family terror newspaper"
        ],
        requiredTokens: ["death", "missing", "inquest", "coroner", "investigation", "witness", "witch", "haunted"],
        incidentTokens: ["found", "dead", "searched", "reported", "killed", "witness", "terror", "panic"],
        tags: ["newspaper", "trove", "historical"],
        musicMood: "mystery-investigation",
        sourceHints: ["newspaper article", "trove", "witness account", "historical reporting"]
      }
    ]
  }
];

const normalizeText = (value: string): string =>
  value
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const tokenize = (value: string): string[] =>
  normalizeText(value)
    .split(/\s+/)
    .filter((token) => token.length > 2 && !stopWords.has(token));

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const hasNormalizedPhrase = (haystack: string, phrase: string): boolean => {
  const normalizedHaystack = ` ${normalizeText(haystack)} `;
  const normalizedPhrase = normalizeText(phrase);
  return normalizedPhrase.length > 0 ? normalizedHaystack.includes(` ${normalizedPhrase} `) : false;
};
const countPhraseMatches = (haystack: string, phrases: string[]): number => phrases.filter((phrase) => hasNormalizedPhrase(haystack, phrase)).length;

const titleFingerprint = (value: string): string => tokenize(value).slice(0, 8).join("-");

const extractYearCandidates = (...values: Array<string | undefined>): string[] =>
  Array.from(
    new Set(
      values
        .filter((value): value is string => Boolean(value?.trim()))
        .flatMap((value) => [...value.matchAll(/\b(18|19|20)\d{2}\b/g)].map((match) => match[0]))
    )
  );

const extractYear = (...values: Array<string | undefined>): string | undefined => extractYearCandidates(...values)[0];

const extractEventEntities = (...values: Array<string | undefined>): string[] => {
  const combined = values.filter(Boolean).join(" ");
  const matches = [
    ...combined.matchAll(/\b(?:Flight|FLT)\s*\d{2,4}[A-Z]?\b/gi),
    ...combined.matchAll(/\b(?:RMS|SS|USS|HMS|MV|USCGC)\s+[A-Z][A-Za-z0-9'-]+(?:\s+[A-Z][A-Za-z0-9'-]+){0,3}\b/g),
    ...combined.matchAll(/\bOperation\s+[A-Z][A-Za-z0-9'-]+(?:\s+[A-Z][A-Za-z0-9'-]+){0,3}\b/g),
    ...combined.matchAll(/\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,3}\b/g)
  ]
    .map((match) => match[0]?.trim())
    .filter((value): value is string => Boolean(value))
    .filter((value) => value.length >= 5)
    .filter((value) => !monthNames.has(value.toLowerCase()));

  return Array.from(new Set(matches)).slice(0, 8);
};

const clamp = (value: number, min = 0, max = 100): number => Math.max(min, Math.min(max, value));
const sha1 = (value: string): string => createHash("sha1").update(value).digest("hex");

const dedupeKeyForLead = (title: string, year?: string, location?: string): string =>
  [titleFingerprint(title), year ?? "", titleFingerprint(location ?? "")].join("|");

const unique = (values: Array<string | undefined>): string[] =>
  Array.from(
    new Set(
      values
        .map((value) => value?.trim())
        .filter((value): value is string => Boolean(value))
    )
  );

const normalizeDiscoveryQueryVariant = (value: string): string =>
  value
    .replace(/[()"]/g, " ")
    .replace(/\b(?:OR|AND)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

const discoveryQueryVariants = (query: string): string[] => {
  const variants = new Set<string>();
  const cleaned = normalizeDiscoveryQueryVariant(query);
  if (cleaned.length >= 3) {
    variants.add(cleaned);
  }

  const tokens = cleaned
    .split(/\s+/)
    .filter((token) => token.length >= 3 && !["or", "and"].includes(token.toLowerCase()));
  if (tokens.length >= 3) {
    variants.add(tokens.slice(0, 3).join(" "));
  }

  return [...variants].slice(0, 2);
};

const discoveryLaneIds = new Set<DiscoveryLaneId>([
  "legends-folklore",
  "haunted-institutions",
  "unexplained-cases",
  "disturbing-history",
  "government-secrecy",
  "expedition-mysteries",
  "eerie-local-history",
  "recent-cases"
]);
const legacyDiscoveryLaneIds = new Set(["recent-incidents", "historical-newspapers", "government-records", "transport-investigations"]);

const isDiscoveryLaneId = (value: string | undefined): value is DiscoveryLaneId => Boolean(value && discoveryLaneIds.has(value as DiscoveryLaneId));
const matchesLaneFilter = (lead: Pick<StoryLeadRecord, "lane" | "discoveryLane">, lane?: DiscoveryLaneFilter): boolean => {
  if (!lane) {
    return true;
  }
  return lead.discoveryLane === lane || lead.lane === lane;
};

const uniqueSentences = (values: string[]): string[] =>
  values.filter((sentence, index, array) => sentence.length > 0 && array.indexOf(sentence) === index);

const leadStatusFromCandidateState = (state: CandidateState): StoryLeadStatus => {
  switch (state) {
    case "approved":
    case "generating":
      return "approved";
    case "generated":
      return "generated";
    case "rejected":
      return "rejected";
    case "archived":
      return "archived";
    case "ungenerated":
    default:
      return "surfaced";
  }
};

const leadPlaceholder = (query: string, category: string): StoryLead => ({
  canonicalTitle: query,
  aliases: [query],
  category,
  peopleEntities: [],
  initialEvidenceIndicators: [query]
});

export class StoryLeadDiscoveryService {
  private readonly providers = new ProviderRegistry();
  private readonly discoveryProviderHealthCache = new Map<string, DiscoveryProviderHealthCacheEntry>();
  private readonly sessionStartedAt = new Date().toISOString();
  private sessionRemoteSearchCallCount = 0;
  private sessionYouSearchCallCount = 0;
  private sessionDeepFetchCount = 0;
  private sessionEstimatedSearchCostUsd = 0;

  constructor(
    private readonly leadRepository: StoryLeadRepository,
    private readonly candidateRepository: CandidateRepository,
    private readonly projectRepository: ProjectRepository
  ) {}

  private youSearchCostPerCallUsd(): number {
    return Math.max(0, appConfig.discoveryYouSearchCostPerCallUsd);
  }

  private estimateSearchCostUsd(youSearchCallCount: number): number {
    return Number((Math.max(0, youSearchCallCount) * this.youSearchCostPerCallUsd()).toFixed(4));
  }

  private searchCostEstimateNote(recordedEstimatedSearchCostUsd: number): string {
    const costPerCall = this.youSearchCostPerCallUsd();
    const startingCredits = Math.max(0, appConfig.discoveryYouStartingCreditsUsd);
    if (costPerCall <= 0) {
      return "App-estimated You.com spend is disabled until DISCOVERY_YOU_SEARCH_COST_PER_CALL_USD is set. Exact balance should be confirmed in the You.com dashboard.";
    }
    if (startingCredits <= 0) {
      return "App-estimated You.com spend is tracked from counted search calls and the configured per-call price. Set DISCOVERY_YOU_STARTING_CREDITS_USD if you want an app-estimated remaining balance. Exact balance should be confirmed in the You.com dashboard.";
    }
    return `App-estimated You.com spend is tracked from counted search calls at $${costPerCall.toFixed(4)} each. Remaining balance is estimated from the configured $${startingCredits.toFixed(2)} starting credits minus app-tracked spend. Exact balance should be confirmed in the You.com dashboard.`;
  }

  private estimateRemainingSearchCreditsUsd(recordedEstimatedSearchCostUsd: number): number | undefined {
    const startingCredits = Math.max(0, appConfig.discoveryYouStartingCreditsUsd);
    if (startingCredits <= 0) {
      return undefined;
    }
    return Number(Math.max(0, startingCredits - recordedEstimatedSearchCostUsd).toFixed(4));
  }

  private buildUsageTotals(meta: StoryLeadQueueMeta): DiscoveryUsageTotals {
    const recordedEstimatedSearchCostUsd = Number((meta.recordedEstimatedSearchCostUsd ?? 0).toFixed(4));
    return {
      sessionStartedAt: this.sessionStartedAt,
      sessionRemoteSearchCallCount: this.sessionRemoteSearchCallCount,
      sessionYouSearchCallCount: this.sessionYouSearchCallCount,
      sessionDeepFetchCount: this.sessionDeepFetchCount,
      sessionEstimatedSearchCostUsd: Number(this.sessionEstimatedSearchCostUsd.toFixed(4)),
      recordedRemoteSearchCallCount: meta.recordedRemoteSearchCallCount ?? 0,
      recordedYouSearchCallCount: meta.recordedYouSearchCallCount ?? 0,
      recordedDeepFetchCount: meta.recordedDeepFetchCount ?? 0,
      recordedEstimatedSearchCostUsd,
      recordedManualRemoteSearchCallCount: meta.recordedManualRemoteSearchCallCount ?? 0,
      recordedBackgroundRemoteSearchCallCount: meta.recordedBackgroundRemoteSearchCallCount ?? 0,
      recordedManualEstimatedSearchCostUsd: Number(((meta.recordedManualEstimatedSearchCostUsd ?? 0)).toFixed(4)),
      recordedBackgroundEstimatedSearchCostUsd: Number(((meta.recordedBackgroundEstimatedSearchCostUsd ?? 0)).toFixed(4)),
      estimatedRemainingSearchCreditsUsd: this.estimateRemainingSearchCreditsUsd(recordedEstimatedSearchCostUsd),
      searchCostEstimateNote: this.searchCostEstimateNote(recordedEstimatedSearchCostUsd),
      exactYouCreditBalanceAvailable: false
    };
  }

  async listSurfacedLeads(lane?: DiscoveryLaneFilter): Promise<StoryLeadRecord[]> {
    await this.migrateLegacyCandidates();
    await this.reconcileLeadStatuses();
    await this.normalizeStoredLeads();
    await this.retireWeakStoredLeads();
    const leads = await this.leadRepository.listSurfacedLeads();
    if (!lane) {
      return leads;
    }
    return leads.filter((lead) => lead.discoveryLane === lane || lead.lane === lane);
  }

  async readLead(leadId: string): Promise<StoryLeadRecord> {
    await this.migrateLegacyCandidates();
    await this.reconcileLeadStatuses();
    await this.normalizeStoredLeads();
    return await this.leadRepository.readLead(leadId);
  }

  async getStatus(): Promise<StoryLeadDiscoveryStatus> {
    await this.migrateLegacyCandidates();
    await this.reconcileLeadStatuses();
    await this.normalizeStoredLeads();
    await this.retireWeakStoredLeads();
    const leads = await this.leadRepository.listLeads();
    const meta = await this.leadRepository.getQueueMeta();
    return this.buildStatus(leads, meta);
  }

  async getProviderHealth(): Promise<Record<string, DiscoveryProviderHealthStatus>> {
    const specs: Array<{
      id: EvidenceProviderId;
      role: DiscoveryProviderHealthStatus["role"];
      probeQuery: string;
      category: string;
    }> = [
      { id: "you", role: "collector-grade", probeQuery: "\"haunted asylum\" history deaths", category: "haunted institution or place" },
      { id: "gdelt", role: "collector-grade", probeQuery: "\"mysterious disappearance\" recent investigation", category: "recent eerie case" },
      { id: "library-of-congress", role: "collector-grade", probeQuery: "\"buried alive\" newspaper archive", category: "disturbing historical incident" },
      { id: "trove", role: "collector-grade", probeQuery: "\"coroner\" mystery death newspaper", category: "historical newspaper mystery or disturbing incident" },
      { id: "nara", role: "enrichment-only", probeQuery: "\"state hospital\" fire investigation", category: "government archive case" },
      { id: "ntsb", role: "collector-support", probeQuery: "\"flight 191\" crash investigation", category: "transport or formal investigation case" },
      { id: "faa", role: "collector-support", probeQuery: "\"flight 191\" crash investigation", category: "transport or formal investigation case" },
      { id: "dvids", role: "enrichment-only", probeQuery: "\"operation red wings\" incident", category: "military operation or battlefield incident" },
      { id: "europeana", role: "enrichment-only", probeQuery: "\"asylum fire\" hospital investigation", category: "institutional inquiry or government case" }
    ];

    const statuses = await Promise.all(specs.map(async (spec) => [spec.id, await this.readProviderHealth(spec)] as const));
    return Object.fromEntries(statuses);
  }

  async setLeadStatus(leadId: string, status: Exclude<StoryLeadStatus, "unseen">): Promise<StoryLeadRecord> {
    const now = new Date().toISOString();
    return await this.leadRepository.updateLead(leadId, (lead) => ({
      ...lead,
      status,
      bankState:
        status === "surfaced"
          ? "surfaced"
          : status === "rejected"
            ? "rejected"
            : status === "archived"
              ? "archived"
              : status === "hidden"
                ? lead.bankState === "weak" || lead.bankState === "stale" || lead.bankState === "superseded"
                  ? lead.bankState
                  : "reviewed"
                : lead.bankState,
      updatedAt: now,
      reviewedAt: status === "rejected" || status === "archived" || status === "hidden" ? now : lead.reviewedAt,
      rejectedAt: status === "rejected" ? now : lead.rejectedAt,
      archivedAt: status === "archived" ? now : lead.archivedAt,
      hiddenAt: status === "hidden" ? now : lead.hiddenAt
    }));
  }

  async markLeadApproved(leadId: string, candidateId: string): Promise<StoryLeadRecord> {
    const now = new Date().toISOString();
    return await this.leadRepository.updateLead(leadId, (lead) => ({
      ...lead,
      status: "approved",
      bankState: "approved",
      reviewedAt: lead.reviewedAt ?? now,
      approvedAt: lead.approvedAt ?? now,
      approvedCandidateId: candidateId,
      updatedAt: now
    }));
  }

  async markLeadGenerated(leadId: string, projectId: string): Promise<StoryLeadRecord> {
    const now = new Date().toISOString();
    return await this.leadRepository.updateLead(leadId, (lead) => ({
      ...lead,
      status: "generated",
      bankState: "generated",
      generatedAt: now,
      generatedProjectId: projectId,
      updatedAt: now
    }));
  }

  async returnLeadToSurfaced(leadId: string): Promise<StoryLeadRecord> {
    const now = new Date().toISOString();
    return await this.leadRepository.updateLead(leadId, (lead) => ({
      ...lead,
      status: "surfaced",
      bankState: "surfaced",
      surfacedAt: now,
      surfacedCount: (lead.surfacedCount ?? 0) + 1,
      updatedAt: now
    }));
  }

  async findNewLeads(options?: {
    lane?: DiscoveryLaneFilter;
    surfacedTargetCount?: number;
    rawLeadTarget?: number;
    forceFresh?: boolean;
  }): Promise<StoryLeadDiscoveryStatus> {
    const result = await this.runDiscoveryCycle({
      ...options,
      forceFresh: options?.forceFresh ?? true,
      executionMode: "manual"
    });
    return result.status;
  }

  async runDiscoveryCycle(options?: {
    lane?: DiscoveryLaneFilter;
    surfacedTargetCount?: number;
    rawLeadTarget?: number;
    forceFresh?: boolean;
    executionMode?: LeadCollectionMode;
  }): Promise<StoryLeadDiscoveryCycleResult> {
    await this.migrateLegacyCandidates();
    await this.reconcileLeadStatuses();
    await this.normalizeStoredLeads();
    const startedAt = new Date().toISOString();
    const executionMode = options?.executionMode ?? "manual";
    const forceFresh = options?.forceFresh ?? executionMode === "manual";
    const rawLeadTarget = Math.max(
      appConfig.discoveryMaxStrongCandidatesPerRun,
      Math.min(options?.rawLeadTarget ?? appConfig.storyLeadRawFetchCount, appConfig.discoveryMaxSearchCallsPerRun)
    );
    const surfacedTarget = Math.max(8, Math.min(options?.surfacedTargetCount ?? appConfig.storyLeadSurfacedTargetCount, 15));
    const queueMeta = await this.leadRepository.getQueueMeta();
    const hiddenWeakCount = await this.retireWeakStoredLeads();
    const existingLeads = await this.leadRepository.listLeads();
    const discoveryResult = await this.discoverProviderNativeLeads(
      existingLeads,
      options?.lane,
      rawLeadTarget,
      queueMeta.discoveryCursor ?? 0,
      forceFresh,
      executionMode
    );
    const discovered = discoveryResult.leads;
    await this.leadRepository.upsertLeads(discovered);
    const surfaceResult = await this.surfaceBestLeads({
      lane: options?.lane,
      targetCount: surfacedTarget,
      action: "find",
      actionAt: startedAt,
      actionSummary:
        discovered.length > 0
          ? `Discovered ${discovered.length} provider-native lead${discovered.length === 1 ? "" : "s"} and refreshed the surfaced queue.`
          : "No new provider-native leads were found. Surfaced queue was refreshed from the existing ledger."
    });
    this.sessionRemoteSearchCallCount += discoveryResult.report.remoteSearchCallCount;
    this.sessionYouSearchCallCount += discoveryResult.report.youSearchCallCount;
    this.sessionDeepFetchCount += discoveryResult.report.deepFetchCount;
    this.sessionEstimatedSearchCostUsd = Number(
      (this.sessionEstimatedSearchCostUsd + discoveryResult.report.estimatedSearchCostUsd).toFixed(4)
    );
    const actionDetails = [
      `This was a real backend discovery run${options?.lane ? ` scoped to ${options.lane}` : " across the default story-first lanes"}.`,
      options?.forceFresh
        ? "Search cache was bypassed for this run, so every checked provider request was forced fresh."
        : discoveryResult.report.usedCacheOnly
          ? "This run reused cached discovery results only, so it consumed no new remote search calls."
          : discoveryResult.report.cacheHitCount > 0
            ? "This run mixed fresh remote search with cached discovery reuse."
            : "This run used fresh remote search without cache reuse.",
      `Lane focus: ${options?.lane ?? "all lanes"} via ${discoveryResult.report.collectorsSearched.join(", ") || "no collectors"}.`,
      `Providers checked: ${discoveryResult.report.providersSearched.join(", ") || "none"} using query packs ${discoveryResult.report.queryPackLabels.join(", ") || "none"}.`,
      `Search cache reuse: ${discoveryResult.report.cacheHitCount} of ${discoveryResult.report.queryCount} search step${discoveryResult.report.queryCount === 1 ? "" : "s"} were satisfied from cache.`,
      `Used ${discoveryResult.report.remoteSearchCallCount} remote search call${discoveryResult.report.remoteSearchCallCount === 1 ? "" : "s"} this run (${discoveryResult.report.youSearchCallCount} counted You.com search call${discoveryResult.report.youSearchCallCount === 1 ? "" : "s"}) against a budget of ${discoveryResult.report.maxSearchCalls}.`,
      `Deep verification fetched ${discoveryResult.report.deepFetchCount} full page${discoveryResult.report.deepFetchCount === 1 ? "" : "s"} for the strongest shortlisted candidates after cheap triage.`,
      `Inspected ${discoveryResult.report.resultsInspectedCount} of at most ${discoveryResult.report.maxSearchCalls * discoveryResult.report.maxResultsPerSearch} result slots and extracted ${discoveryResult.report.narrativeCandidateCount} narrative page candidate${discoveryResult.report.narrativeCandidateCount === 1 ? "" : "s"}.`,
      `Estimated remote search cost this run: $${discoveryResult.report.estimatedSearchCostUsd.toFixed(4)}${this.youSearchCostPerCallUsd() > 0 ? " based on configured You.com pricing assumptions." : " because pricing assumptions are not configured yet."}`,
      `Built ${discoveryResult.report.rawLeadCount} internal story draft${discoveryResult.report.rawLeadCount === 1 ? "" : "s"} from ${discoveryResult.report.rawSourceCount} raw narrative-capable source record${discoveryResult.report.rawSourceCount === 1 ? "" : "s"}.`,
      `Accepted ${discoveryResult.report.acceptedProviderNativeCount} provider-native lead${discoveryResult.report.acceptedProviderNativeCount === 1 ? "" : "s"}, skipped ${discoveryResult.report.duplicateRejectedCount} duplicate${discoveryResult.report.duplicateRejectedCount === 1 ? "" : "s"}, and rejected ${discoveryResult.report.mediaOnlyRejectedCount} media-only/caption-heavy result${discoveryResult.report.mediaOnlyRejectedCount === 1 ? "" : "s"}, ${discoveryResult.report.nonStoryRejectedCount} non-story result${discoveryResult.report.nonStoryRejectedCount === 1 ? "" : "s"}, ${discoveryResult.report.thinSummaryRejectedCount} too-weak summary${discoveryResult.report.thinSummaryRejectedCount === 1 ? "" : "ies"}, ${discoveryResult.report.tooRecentRejectedCount} too-recent result${discoveryResult.report.tooRecentRejectedCount === 1 ? "" : "s"}, ${discoveryResult.report.tooRoutineRejectedCount} too-routine result${discoveryResult.report.tooRoutineRejectedCount === 1 ? "" : "s"}, and ${discoveryResult.report.offThemeRejectedCount} off-theme result${discoveryResult.report.offThemeRejectedCount === 1 ? "" : "s"}.`,
      hiddenWeakCount
        ? `Retired ${hiddenWeakCount} stale weak lead${hiddenWeakCount === 1 ? "" : "s"} from the stored ledger before surfacing.`
        : `No stale weak leads needed to be retired from the stored ledger.`,
      discoveryResult.report.stoppedEarly
        ? `Stopped early after finding ${discoveryResult.report.acceptedProviderNativeCount} strong candidate lead${discoveryResult.report.acceptedProviderNativeCount === 1 ? "" : "s"} within the request budget.`
        : discoveryResult.report.budgetExhausted
          ? `Stopped because the per-run discovery request budget was exhausted.`
          : `Finished the available focused query packs without finding additional strong leads.`,
      `Local reserve packs were not used for surfaced discovery in this run.`,
      surfaceResult.surfacedLeads.length < surfacedTarget
        ? `Unapproved is holding ${surfaceResult.surfacedLeads.length} surfaced lead${surfaceResult.surfacedLeads.length === 1 ? "" : "s"} because only source-backed provider-native leads may surface and this run did not find enough strong stories.`
        : `Unapproved reached the current surfaced target of ${surfacedTarget} lead${surfacedTarget === 1 ? "" : "s"}.`,
      surfaceResult.addedCount || surfaceResult.replacedCount
        ? `Surfaced ${surfaceResult.addedCount} new lead${surfaceResult.addedCount === 1 ? "" : "s"} and replaced ${surfaceResult.replacedCount} older surfaced lead${surfaceResult.replacedCount === 1 ? "" : "s"} in Unapproved.`
        : `The visible Unapproved queue did not change because no stronger new leads passed the quality gate.`,
      discoveryResult.report.stopReason ? `Run stop reason: ${discoveryResult.report.stopReason}.` : undefined
    ]
      .filter((detail): detail is string => Boolean(detail))
      .concat(discoveryResult.report.details.slice(0, 4));

    await this.leadRepository.updateQueueMeta((meta) => ({
      ...meta,
      lastAction: "find",
      lastActionType: "remote-search",
      lastActionAt: startedAt,
      lastActionSummary:
        discoveryResult.report.acceptedProviderNativeCount > 0
          ? `Found ${discoveryResult.report.acceptedProviderNativeCount} provider-native lead${discoveryResult.report.acceptedProviderNativeCount === 1 ? "" : "s"} and refreshed Unapproved.`
          : "No strong new provider-native leads were accepted. Existing unseen, used, and dismissed lead history stayed intact.",
      lastActionDetails: actionDetails,
      lastFindAt: startedAt,
      lastFindRawCount: discoveryResult.report.rawSourceCount,
      lastFindNewCount: discovered.length,
      lastFindQueryCount: discoveryResult.report.queryCount,
      lastFindAcceptedProviderNativeCount: discoveryResult.report.acceptedProviderNativeCount,
      lastFindWeakRejectedCount: discoveryResult.report.weakRejectedCount,
      lastFindDuplicateRejectedCount: discoveryResult.report.duplicateRejectedCount,
      lastFindCacheHitCount: discoveryResult.report.cacheHitCount,
      lastFindTriageRejectedCount: discoveryResult.report.triageRejectedCount,
      lastFindDeepVerificationRejectedCount: discoveryResult.report.deepVerificationRejectedCount,
      lastFindResultsInspectedCount: discoveryResult.report.resultsInspectedCount,
      lastFindNarrativeCandidateCount: discoveryResult.report.narrativeCandidateCount,
      lastFindOffThemeRejectedCount: discoveryResult.report.offThemeRejectedCount,
      lastFindTooRecentRejectedCount: discoveryResult.report.tooRecentRejectedCount,
      lastFindTooRoutineRejectedCount: discoveryResult.report.tooRoutineRejectedCount,
      lastFindStopReason: discoveryResult.report.stopReason,
      lastFindQueryPacks: discoveryResult.report.queryPackLabels,
      lastFindSearchCallBudget: discoveryResult.report.maxSearchCalls,
      lastFindResultsPerSearch: discoveryResult.report.maxResultsPerSearch,
      lastFindStrongCandidateTarget: discoveryResult.report.strongCandidateTarget,
      lastFindCachePolicy: discoveryResult.report.cachePolicy,
      lastFindRemoteSearchCallCount: discoveryResult.report.remoteSearchCallCount,
      lastFindYouSearchCallCount: discoveryResult.report.youSearchCallCount,
      lastFindDeepFetchCount: discoveryResult.report.deepFetchCount,
      lastFindEstimatedSearchCostUsd: discoveryResult.report.estimatedSearchCostUsd,
      lastFindUsedCacheOnly: discoveryResult.report.usedCacheOnly,
      lastFindExecutionMode: executionMode,
      lastTopUpAddedCount: surfaceResult.addedCount,
      lastTopUpReplacedCount: surfaceResult.replacedCount,
      lastTopUpSkippedReason: undefined,
      lastRefreshChangedCount: surfaceResult.changedCount,
      lastHiddenWeakCount: hiddenWeakCount,
      searchUsageSessionStartedAt: meta.searchUsageSessionStartedAt ?? this.sessionStartedAt,
      recordedRemoteSearchCallCount: (meta.recordedRemoteSearchCallCount ?? 0) + discoveryResult.report.remoteSearchCallCount,
      recordedYouSearchCallCount: (meta.recordedYouSearchCallCount ?? 0) + discoveryResult.report.youSearchCallCount,
      recordedDeepFetchCount: (meta.recordedDeepFetchCount ?? 0) + discoveryResult.report.deepFetchCount,
      recordedEstimatedSearchCostUsd: Number(
        ((meta.recordedEstimatedSearchCostUsd ?? 0) + discoveryResult.report.estimatedSearchCostUsd).toFixed(4)
      ),
      recordedManualRemoteSearchCallCount:
        (meta.recordedManualRemoteSearchCallCount ?? 0) +
        (executionMode === "manual" ? discoveryResult.report.remoteSearchCallCount : 0),
      recordedBackgroundRemoteSearchCallCount:
        (meta.recordedBackgroundRemoteSearchCallCount ?? 0) +
        (executionMode === "background" ? discoveryResult.report.remoteSearchCallCount : 0),
      recordedManualEstimatedSearchCostUsd: Number(
        ((meta.recordedManualEstimatedSearchCostUsd ?? 0) +
          (executionMode === "manual" ? discoveryResult.report.estimatedSearchCostUsd : 0)).toFixed(4)
      ),
      recordedBackgroundEstimatedSearchCostUsd: Number(
        ((meta.recordedBackgroundEstimatedSearchCostUsd ?? 0) +
          (executionMode === "background" ? discoveryResult.report.estimatedSearchCostUsd : 0)).toFixed(4)
      ),
      backgroundCollectionDay:
        executionMode === "background" ? startedAt.slice(0, 10) : meta.backgroundCollectionDay,
      backgroundCollectionDayRemoteSearchCallCount:
        executionMode === "background"
          ? meta.backgroundCollectionDay === startedAt.slice(0, 10)
            ? (meta.backgroundCollectionDayRemoteSearchCallCount ?? 0) + discoveryResult.report.remoteSearchCallCount
            : discoveryResult.report.remoteSearchCallCount
          : meta.backgroundCollectionDayRemoteSearchCallCount,
      backgroundCollectionDayEstimatedSearchCostUsd:
        executionMode === "background"
          ? Number(
              (
                meta.backgroundCollectionDay === startedAt.slice(0, 10)
                  ? (meta.backgroundCollectionDayEstimatedSearchCostUsd ?? 0) + discoveryResult.report.estimatedSearchCostUsd
                  : discoveryResult.report.estimatedSearchCostUsd
              ).toFixed(4)
            )
          : meta.backgroundCollectionDayEstimatedSearchCostUsd,
      discoveryCursor: (meta.discoveryCursor ?? 0) + 1
    }));

    const leads = await this.leadRepository.listLeads();
    const status = this.buildStatus(leads, await this.leadRepository.getQueueMeta());
    const finishedAt = new Date().toISOString();

    return {
      status,
      report: {
        executionMode,
        startedAt,
        finishedAt,
        queryCount: discoveryResult.report.queryCount,
        cacheHitCount: discoveryResult.report.cacheHitCount,
        remoteSearchCallCount: discoveryResult.report.remoteSearchCallCount,
        youSearchCallCount: discoveryResult.report.youSearchCallCount,
        deepFetchCount: discoveryResult.report.deepFetchCount,
        estimatedSearchCostUsd: discoveryResult.report.estimatedSearchCostUsd,
        cachePolicy: discoveryResult.report.cachePolicy,
        usedCacheOnly: discoveryResult.report.usedCacheOnly,
        rawSourceCount: discoveryResult.report.rawSourceCount,
        rawLeadCount: discoveryResult.report.rawLeadCount,
        resultsInspectedCount: discoveryResult.report.resultsInspectedCount,
        narrativeCandidateCount: discoveryResult.report.narrativeCandidateCount,
        acceptedProviderNativeCount: discoveryResult.report.acceptedProviderNativeCount,
        duplicateRejectedCount: discoveryResult.report.duplicateRejectedCount,
        weakRejectedCount: discoveryResult.report.weakRejectedCount,
        triageRejectedCount: discoveryResult.report.triageRejectedCount,
        deepVerificationRejectedCount: discoveryResult.report.deepVerificationRejectedCount,
        mediaOnlyRejectedCount: discoveryResult.report.mediaOnlyRejectedCount,
        thinSummaryRejectedCount: discoveryResult.report.thinSummaryRejectedCount,
        nonStoryRejectedCount: discoveryResult.report.nonStoryRejectedCount,
        offThemeRejectedCount: discoveryResult.report.offThemeRejectedCount,
        tooRecentRejectedCount: discoveryResult.report.tooRecentRejectedCount,
        tooRoutineRejectedCount: discoveryResult.report.tooRoutineRejectedCount,
        hiddenWeakCount,
        surfacedAddedCount: surfaceResult.addedCount,
        surfacedReplacedCount: surfaceResult.replacedCount,
        surfacedChangedCount: surfaceResult.changedCount,
        surfacedCount: status.surfacedCount,
        unseenCount: status.unseenCount,
        hiddenCount: status.hiddenCount,
        totalCount: status.totalCount,
        providersSearched: discoveryResult.report.providersSearched,
        collectorsSearched: discoveryResult.report.collectorsSearched,
        lanesSearched: discoveryResult.report.lanesSearched,
        queryPackLabels: discoveryResult.report.queryPackLabels,
        acceptedByLane: discoveryResult.report.acceptedByLane,
        acceptedLeadIds: discovered.map((lead) => lead.id),
        stopReason: discoveryResult.report.stopReason,
        stoppedEarly: discoveryResult.report.stoppedEarly,
        budgetExhausted: discoveryResult.report.budgetExhausted,
        maxSearchCalls: discoveryResult.report.maxSearchCalls,
        maxResultsPerSearch: discoveryResult.report.maxResultsPerSearch,
        strongCandidateTarget: discoveryResult.report.strongCandidateTarget,
        summary:
          discoveryResult.report.acceptedProviderNativeCount > 0 || surfaceResult.addedCount || surfaceResult.replacedCount
            ? `Discovery cycle accepted ${discoveryResult.report.acceptedProviderNativeCount} provider-native lead${discoveryResult.report.acceptedProviderNativeCount === 1 ? "" : "s"} and changed ${surfaceResult.changedCount} surfaced slot${surfaceResult.changedCount === 1 ? "" : "s"}.`
            : `Discovery cycle found no stronger new provider-native leads to change the current surfaced queue.`,
        details: actionDetails
      }
    };
  }

  async topUpSurfacedLeads(options?: { lane?: DiscoveryLaneFilter; surfacedTargetCount?: number }): Promise<StoryLeadDiscoveryStatus> {
    await this.migrateLegacyCandidates();
    await this.reconcileLeadStatuses();
    await this.normalizeStoredLeads();
    const now = new Date().toISOString();
    const surfacedTarget = Math.max(8, Math.min(options?.surfacedTargetCount ?? appConfig.storyLeadSurfacedTargetCount, 15));
    const hiddenWeakCount = await this.retireWeakStoredLeads();
    const leads = await this.leadRepository.listLeads();
    const previousSurfacedCount = leads.filter((lead) => lead.status === "surfaced" && matchesLaneFilter(lead, options?.lane)).length;
    const surfaceResult = await this.surfaceBestLeads({
      lane: options?.lane,
      targetCount: surfacedTarget,
      action: "top-up",
      actionAt: now,
      actionSummary: "Topped up the surfaced queue from existing unseen leads without running new provider discovery."
    });
    const addedCount = surfaceResult.addedCount;
    const replacedCount = surfaceResult.replacedCount;
    const actionSummary =
      addedCount || replacedCount
        ? `Surfaced ${addedCount} stored lead${addedCount === 1 ? "" : "s"}${replacedCount ? ` and replaced ${replacedCount} weaker surfaced lead${replacedCount === 1 ? "" : "s"}` : ""}.`
        : previousSurfacedCount >= surfacedTarget
          ? `Top-up found no stronger stored leads to replace the current ${previousSurfacedCount} surfaced lead${previousSurfacedCount === 1 ? "" : "s"}.`
          : "No unseen stored leads were available to top up the queue.";
    const actionDetails = [
      `Top Up used only the stored lead ledger and did not run new provider discovery.`,
      `This was a full-queue resurfacing pass${options?.lane ? ` limited to ${options.lane}` : ""}.`,
      hiddenWeakCount
        ? `Retired ${hiddenWeakCount} weak stored lead${hiddenWeakCount === 1 ? "" : "s"} before evaluating the queue.`
        : "No weak stored leads had to be retired before top-up.",
      surfaceResult.surfacedLeads.length < surfacedTarget
        ? `Queue remains intentionally under the target at ${surfaceResult.surfacedLeads.length} surfaced lead${surfaceResult.surfacedLeads.length === 1 ? "" : "s"} because only allowed story-first sources may surface and no stronger unseen leads were waiting in the ledger.`
        : `Queue reached the current surfaced target of ${surfacedTarget} lead${surfacedTarget === 1 ? "" : "s"}.`,
      addedCount || replacedCount
        ? `The Unapproved queue gained ${addedCount} new stored lead${addedCount === 1 ? "" : "s"} and swapped out ${replacedCount} weaker surfaced lead${replacedCount === 1 ? "" : "s"}.`
        : actionSummary
    ];

    await this.leadRepository.updateQueueMeta((meta) => ({
      ...meta,
      lastAction: "top-up",
      lastActionType: "ledger-only",
      lastActionAt: now,
      lastActionSummary: actionSummary,
      lastActionDetails: actionDetails,
      lastTopUpAt: now,
      lastTopUpAddedCount: addedCount,
      lastTopUpReplacedCount: replacedCount,
      lastTopUpSkippedReason: addedCount || replacedCount ? undefined : previousSurfacedCount >= surfacedTarget ? "Queue already full with current strong leads" : "No unseen stored leads available",
      lastHiddenWeakCount: hiddenWeakCount
    }));

    return this.buildStatus(await this.leadRepository.listLeads(), await this.leadRepository.getQueueMeta());
  }

  async refreshSurfacedQueue(options?: { lane?: DiscoveryLaneFilter; surfacedTargetCount?: number }): Promise<StoryLeadDiscoveryStatus> {
    await this.migrateLegacyCandidates();
    await this.reconcileLeadStatuses();
    await this.normalizeStoredLeads();
    const now = new Date().toISOString();
    const surfacedTarget = Math.max(8, Math.min(options?.surfacedTargetCount ?? appConfig.storyLeadSurfacedTargetCount, 15));
    const hiddenWeakCount = await this.retireWeakStoredLeads();
    const surfaceResult = await this.surfaceBestLeads({
      lane: options?.lane,
      targetCount: surfacedTarget,
      action: "refresh-surfaced",
      actionAt: now,
      actionSummary: "Refreshed the visible Unapproved queue from stored leads without running new provider searches."
    });
    const actionSummary =
      surfaceResult.changedCount || hiddenWeakCount
        ? `Refreshed Unapproved and changed ${surfaceResult.changedCount} queue position${surfaceResult.changedCount === 1 ? "" : "s"} while retiring ${hiddenWeakCount} weak lead${hiddenWeakCount === 1 ? "" : "s"}.`
        : "Refreshed the visible queue, but no stronger stored leads were available to change it.";
    const actionDetails = [
      `Refresh rescored only stored leads and did not run new provider discovery.`,
      `This was a full-queue rebuild${options?.lane ? ` limited to ${options.lane}` : ""}.`,
      hiddenWeakCount
        ? `Retired ${hiddenWeakCount} weak caption-style or non-story lead${hiddenWeakCount === 1 ? "" : "s"} from the ledger before rebuilding the queue.`
        : "No weak caption-style or non-story leads needed to be retired.",
      surfaceResult.surfacedLeads.length < surfacedTarget
        ? `The refreshed queue is intentionally sitting at ${surfaceResult.surfacedLeads.length} surfaced lead${surfaceResult.surfacedLeads.length === 1 ? "" : "s"} because only allowed story-first sources may surface and the ledger did not hold enough stronger story-backed leads.`
        : `The refreshed queue reached the current surfaced target of ${surfacedTarget} lead${surfacedTarget === 1 ? "" : "s"}.`,
      surfaceResult.changedCount
        ? `The rebuilt Unapproved queue changed ${surfaceResult.changedCount} slot${surfaceResult.changedCount === 1 ? "" : "s"}, including ${surfaceResult.replacedCount} replacement${surfaceResult.replacedCount === 1 ? "" : "s"}.`
        : "The rebuilt queue matched the current strongest stored leads, so nothing visible changed."
    ];

    await this.leadRepository.updateQueueMeta((meta) => ({
      ...meta,
      lastAction: "refresh-surfaced",
      lastActionType: "ledger-only",
      lastActionAt: now,
      lastActionSummary: actionSummary,
      lastActionDetails: actionDetails,
      lastRefreshAt: now,
      lastRefreshChangedCount: surfaceResult.changedCount,
      lastHiddenWeakCount: hiddenWeakCount
    }));

    return this.buildStatus(await this.leadRepository.listLeads(), await this.leadRepository.getQueueMeta());
  }

  private async migrateLegacyCandidates(): Promise<void> {
    const leads = await this.leadRepository.listLeads();
    const leadsById = new Map(leads.map((lead) => [lead.id, lead]));
    const candidates = await this.candidateRepository.listCandidates();
    const migrations: StoryLeadRecord[] = [];

    for (const candidate of candidates) {
      const leadId = candidate.storyLeadId ?? `lead-${candidate.storyId}`;
      if (leadsById.has(leadId)) {
        if (!candidate.storyLeadId) {
          await this.candidateRepository.updateCandidate(candidate.id, (current) => ({
            ...current,
            storyLeadId: leadId
          }));
        }
        continue;
      }

      const storySeed = this.resolveStorySeedFromCandidate(candidate);
      if (!storySeed) {
        continue;
      }

      const migrated = this.buildLeadFromExistingCandidate(candidate, storySeed, leadId);
      migrations.push(migrated);
      leadsById.set(migrated.id, migrated);
      if (!candidate.storyLeadId) {
        await this.candidateRepository.updateCandidate(candidate.id, (current) => ({
          ...current,
          storyLeadId: leadId,
          storySeed: current.storySeed ?? storySeed
        }));
      }
    }

    if (!migrations.length) {
      return;
    }

    await this.leadRepository.upsertLeads(migrations);
    await this.leadRepository.updateQueueMeta((meta) => ({
      ...meta,
      lastAction: "migrate",
      lastActionType: "maintenance",
      lastActionAt: new Date().toISOString(),
      lastActionSummary: `Migrated ${migrations.length} existing candidate${migrations.length === 1 ? "" : "s"} into the story-lead ledger.`
    }));
  }

  private buildLeadFromExistingCandidate(candidate: StoryCandidate, storySeed: StorySeed, leadId: string): StoryLeadRecord {
    const now = new Date().toISOString();
    const year = extractYear(candidate.era, candidate.summary, candidate.hook);
    const normalizedLocationKey = candidate.location ? titleFingerprint(candidate.location) : undefined;
    const canonicalEventKey = [titleFingerprint(candidate.title), year, normalizedLocationKey].filter(Boolean).join("|");
    const leadFamilyId = `family-${sha1([titleFingerprint(candidate.title), year ?? "", normalizedLocationKey ?? ""].join("|")).slice(0, 16)}`;
    const sourceReferences = storySeed.sourceList.length
      ? storySeed.sourceList
      : [
          {
            id: `${leadId}-legacy`,
            type: "local",
            title: candidate.title,
            url: `local://candidate/${candidate.id}`,
            publisher: "Legacy candidate",
            notes: "Migrated from the previous candidate queue."
          }
        ];
    const lead: StoryLead = {
      canonicalTitle: candidate.title,
      aliases: Array.from(new Set([candidate.title, candidate.title.replace(/^The\s+/i, ""), ...storySeed.sourceHints])).slice(0, 10),
      year,
      location: candidate.location,
      peopleEntities: [],
      category: candidate.storyType,
      sourceProvider: sourceReferences[0]?.type,
      sourceReference: sourceReferences[0]?.url,
      initialEvidenceIndicators: [...storySeed.sourceHints, ...storySeed.visualQueries].slice(0, 8)
    };
    const leadDetail = this.buildSeedBackedLeadNarrative({
      title: candidate.title,
      year,
      location: candidate.location,
      category: candidate.storyType,
      overview: candidate.summary,
      hook: candidate.hook,
      keyFacts: candidate.beatOutline?.map((beat) => beat.spokenLine).filter(Boolean) ?? [],
      notableMoments: [],
      sourceCount: candidate.sourceCount,
      visualCount: candidate.actualCaseImageCount ?? 0
    });

    return {
      id: leadId,
      canonicalStoryKey: candidate.canonicalStoryKey ?? dedupeKeyForLead(candidate.title, year, candidate.location),
      canonicalEventKey,
      leadFamilyId,
      sourceFingerprint: candidate.sourceFingerprint ?? sha1(sourceReferences.map((source) => `${source.type}:${source.url}`).join("|")),
      status: leadStatusFromCandidateState(candidate.state),
      bankState:
        candidate.state === "approved"
          ? "approved"
          : candidate.state === "generated"
            ? "generated"
            : candidate.state === "rejected"
              ? "rejected"
              : candidate.state === "archived"
                ? "archived"
                : "reviewed",
      discoveryOrigin: "migrated-candidate",
      collectorId: "migrated-candidate",
      collectorName: "Migrated candidate",
      collectorSource: "Migrated candidate",
      leadSourceType: "migrated-candidate",
      topicFamily: this.topicFamilyForCategory(candidate.storyType),
      discoveredAt: candidate.discoveredAt,
      updatedAt: candidate.updatedAt ?? now,
      researchedAt: candidate.preparedAt ?? candidate.updatedAt ?? now,
      reviewedAt: candidate.state !== "ungenerated" ? candidate.updatedAt ?? now : undefined,
      surfacedAt: candidate.state === "ungenerated" ? candidate.updatedAt ?? now : undefined,
      surfacedCount: candidate.state === "ungenerated" ? 1 : 0,
      approvedAt: candidate.approvedAt,
      generatedAt: candidate.state === "generated" ? candidate.updatedAt ?? now : undefined,
      rejectedAt: candidate.state === "rejected" ? candidate.updatedAt ?? now : undefined,
      archivedAt: candidate.state === "archived" ? candidate.updatedAt ?? now : undefined,
      lane: candidate.lane,
      category: candidate.storyType,
      title: candidate.title,
      summary: leadDetail.leadSummary,
      leadSummary: leadDetail.leadSummary,
      coreIncident: leadDetail.coreIncident,
      scaryHook: leadDetail.scaryHook,
      whyItSticks: leadDetail.whyItSticks,
      incidentDate: year,
      sourcePublicationDate: sourceReferences[0]?.year,
      publicationYear: sourceReferences[0]?.year,
      sourceDomain: this.sourceDomainFromUrl(sourceReferences[0]?.url),
      normalizedLocationKey,
      entityFingerprints: [],
      summaryQualityScore: leadDetail.summaryQualityScore,
      narrativeSentenceCount: leadDetail.narrativeSentenceCount,
      summaryBuiltFrom: ["legacy-candidate-summary", "candidate-hook", "candidate-beat-outline"],
      mediaOnly: false,
      storyQualityGatePassed: true,
      confidenceScore: leadDetail.summaryQualityScore,
      evidenceSnippets: leadDetail.evidenceSnippets,
      channelFitScore: leadDetail.summaryQualityScore,
      channelFitSignals: [],
      passReasons: ["Migrated from the previous candidate queue after it had already been turned into a readable story."],
      rejectedReason: undefined,
      whyDisturbing: leadDetail.scaryHook,
      whySelected: candidate.whySelected,
      documentationSummary: candidate.evidenceBundle?.summary ?? `Legacy candidate with ${candidate.sourceCount} source reference${candidate.sourceCount === 1 ? "" : "s"}.`,
      realAssetSummary:
        typeof candidate.actualCaseImageCount === "number"
          ? `${candidate.actualCaseImageCount} actual-case visual${candidate.actualCaseImageCount === 1 ? "" : "s"} and ${candidate.documentAssetCount ?? 0} document/report asset${candidate.documentAssetCount === 1 ? "" : "s"} cached.`
          : "Legacy candidate migrated before the lighter lead-review pipeline.",
      providerMatchCount: candidate.providerMatchCount ?? candidate.sourceCount,
      actualCaseImageCount: candidate.actualCaseImageCount ?? 0,
      documentAssetCount: candidate.documentAssetCount ?? 0,
      newspaperAssetCount: candidate.newspaperAssetCount ?? 0,
      officialReportCount: candidate.officialReportCount ?? 0,
      sourceDiversityCount: candidate.sourceDiversityCount ?? candidate.sourceCount,
      rightsClearedAssetCount: candidate.rightsClearedAssetCount ?? 0,
      evidenceBundleStrength: candidate.evidenceBundleStrength ?? candidate.totalScore,
      actualCaseCoverageRatio: candidate.actualCaseCoverageRatio ?? 0,
      documentationStrengthScore: candidate.documentationStrengthScore ?? candidate.sourceConfidenceScore,
      realVisualAvailabilityScore: candidate.realVisualAvailabilityScore ?? candidate.visualCoverageScore,
      sourceRichnessScore: candidate.sourceRichnessScore ?? candidate.sourceConfidenceScore,
      caseSpecificityScore: candidate.caseSpecificityScore ?? candidate.hookScore,
      providerIds: Array.from(new Set(sourceReferences.map((source) => source.type))),
      sourceReferences,
      sampleAssets: (candidate.evidenceBundle?.assets ?? []).slice(0, 4),
      dedupeKeys: [candidate.canonicalStoryKey ?? dedupeKeyForLead(candidate.title, year, candidate.location), candidate.sourceFingerprint ?? ""].filter(Boolean),
      sourceQueryTerms: [...storySeed.sourceHints, ...storySeed.visualQueries].slice(0, 8),
      lead,
      storySeed,
      approvedCandidateId: candidate.id,
      generatedProjectId: candidate.generatedProjectId
    };
  }

  private resolveStorySeedFromCandidate(candidate: StoryCandidate): StorySeed | undefined {
    return candidate.storySeed;
  }

  private async reconcileLeadStatuses(): Promise<void> {
    const leads = await this.leadRepository.listLeads();
    const candidates = await this.candidateRepository.listCandidates();
    let changed = false;

    const updatedLeads = leads.map((lead) => {
      const candidate =
        (lead.approvedCandidateId ? candidates.find((entry) => entry.id === lead.approvedCandidateId) : undefined) ??
        candidates.find((entry) => entry.storyLeadId === lead.id);
      if (!candidate) {
        return lead;
      }

      const nextStatus = leadStatusFromCandidateState(candidate.state);
      const nextGeneratedProjectId = candidate.generatedProjectId ?? lead.generatedProjectId;
      if (nextStatus === lead.status && nextGeneratedProjectId === lead.generatedProjectId) {
        return lead;
      }

      changed = true;
      return {
        ...lead,
        status: nextStatus,
        bankState:
          nextStatus === "approved"
            ? "approved"
            : nextStatus === "generated"
              ? "generated"
              : nextStatus === "rejected"
                ? "rejected"
                : nextStatus === "archived"
                  ? "archived"
                  : nextStatus === "surfaced"
                    ? "surfaced"
                    : lead.bankState,
        approvedCandidateId: candidate.id,
        generatedProjectId: nextGeneratedProjectId,
        updatedAt: new Date().toISOString()
      };
    });

    if (changed) {
      await this.leadRepository.upsertLeads(updatedLeads);
    }
  }

  private async normalizeStoredLeads(): Promise<void> {
    const leads = await this.leadRepository.listLeads();
    let changed = false;
    const normalized = leads.map((lead) => {
      const normalizedTitle =
        lead.discoveryOrigin === "provider-native"
          ? this.cleanDiscoveryTitle(
              lead.title,
              [lead.summary, lead.leadSummary, ...lead.sourceReferences.map((source) => source.notes)].filter(Boolean).join(" ")
            )
          : lead.title;
      const derivedTopicFamily = this.topicFamilyForCategory(lead.category);
      const topicFamily =
        !lead.topicFamily || (lead.topicFamily === "expedition-survival" && derivedTopicFamily !== "expedition-survival")
          ? derivedTopicFamily
          : lead.topicFamily;
      const collectorId = lead.collectorId ?? lead.discoveryOrigin;
      const normalizedDiscoveryLane =
        this.normalizeDiscoveryLaneValue(lead.discoveryLane) ?? this.inferDiscoveryLaneForLead(lead);
      const storedSource = this.toStoredLeadSourceCandidate(lead);
      const derivedIncidentDate =
        lead.discoveryOrigin === "provider-native" ? this.deriveStoredLeadIncidentDate(lead) : lead.incidentDate ?? lead.lead.year;
      const weakStoredEvidence =
        lead.discoveryOrigin === "provider-native" &&
        !this.hasGroundedStoryEvidence(lead.evidenceSnippets ?? [], lead.lead.location, derivedIncidentDate);
      const shouldRefreshNarrative =
        !lead.leadSummary ||
        !lead.coreIncident ||
        !lead.scaryHook ||
        !lead.whyItSticks ||
        normalizedTitle !== lead.title ||
        typeof lead.summaryQualityScore !== "number" ||
        typeof lead.narrativeSentenceCount !== "number" ||
        lead.summaryQualityScore < appConfig.storyLeadMinSummaryQuality ||
        lead.narrativeSentenceCount < appConfig.storyLeadMinNarrativeSentences ||
        /(?:\.\.\.|…)/.test(lead.title) ||
        /\.\s+[a-z]/.test(lead.leadSummary ?? "") ||
        (lead.discoveryOrigin === "provider-native" &&
          (filenameLikePattern.test(lead.leadSummary ?? "") ||
            filenameLikePattern.test(lead.coreIncident ?? "") ||
            summaryNoisePattern.test(lead.leadSummary ?? "") ||
            Boolean(lead.sourceReferences[0]?.title && (lead.leadSummary ?? "").includes(lead.sourceReferences[0].title)))) ||
        metaCommentaryPattern.test(lead.leadSummary) ||
        metaCommentaryPattern.test(lead.coreIncident) ||
        metaCommentaryPattern.test(lead.scaryHook) ||
        (lead.discoveryOrigin === "provider-native" &&
          (weakStoredEvidence ||
            this.looksLikePromotionalWrapperSource(
              storedSource,
              normalizedTitle,
              lead.sourceDomain ?? this.sourceDomainFromUrl(lead.sourceReferences[0]?.url)
            ) ||
            !lead.channelFitSignals?.length ||
            !lead.passReasons?.length ||
            Boolean(derivedIncidentDate && derivedIncidentDate !== (lead.incidentDate ?? lead.lead.year))));

      if (
        !shouldRefreshNarrative &&
        lead.topicFamily === topicFamily &&
        lead.collectorId === collectorId &&
        lead.discoveryLane === normalizedDiscoveryLane
      ) {
        return lead;
      }

      changed = true;
      const fallbackNarrative = this.buildStoredLeadNarrative(lead);
      const refreshedIncidentDate = derivedIncidentDate;
      const refreshedChannelFit =
        lead.discoveryOrigin === "provider-native"
          ? this.evaluateChannelFit(
              {
                id: lead.collectorId ?? "stored-provider-native",
                discoveryLane: normalizedDiscoveryLane,
                topicFamily,
                lane: lead.lane,
                category: lead.category,
                whyDisturbing: lead.whyDisturbing,
                whySelected: lead.whySelected,
                queries: [],
                requiredTokens: [],
                incidentTokens: [],
                tags: [],
                musicMood: lead.storySeed.musicMood,
                sourceHints: []
              },
              storedSource,
              fallbackNarrative,
              refreshedIncidentDate,
              normalizedTitle,
              lead.lead.location
            )
          : undefined;
      const normalizedLocationKey = lead.normalizedLocationKey ?? (lead.lead.location ? titleFingerprint(lead.lead.location) : undefined);
      const entityFingerprints =
        lead.entityFingerprints ?? Array.from(new Set((lead.lead.peopleEntities ?? []).map((entity) => titleFingerprint(entity)).filter(Boolean)));
      const canonicalEventKey =
        lead.canonicalEventKey ??
        [titleFingerprint(normalizedTitle), refreshedIncidentDate ?? lead.sourcePublicationDate, normalizedLocationKey ?? entityFingerprints[0]]
          .filter(Boolean)
          .join("|");
      const leadFamilyId =
        lead.leadFamilyId ??
        `family-${sha1([titleFingerprint(normalizedTitle), refreshedIncidentDate ?? "", normalizedLocationKey ?? "", entityFingerprints.slice(0, 3).join("|")].join("|")).slice(0, 16)}`;
      return {
        ...lead,
        discoveryLane: normalizedDiscoveryLane,
        collectorId,
        topicFamily,
        title: normalizedTitle,
        collectorName: lead.collectorName ?? collectorId,
        collectorSource: lead.collectorSource ?? lead.collectorName ?? collectorId,
        leadSourceType:
          lead.leadSourceType ??
          (lead.discoveryOrigin === "provider-native"
            ? "archival-record"
            : lead.discoveryOrigin === "local-pack-fallback"
              ? "fallback-seed"
              : "migrated-candidate"),
        summary: fallbackNarrative.leadSummary,
        leadSummary: fallbackNarrative.leadSummary,
        coreIncident: fallbackNarrative.coreIncident,
        scaryHook: fallbackNarrative.scaryHook,
        whyItSticks: fallbackNarrative.whyItSticks,
        incidentDate: refreshedIncidentDate,
        sourcePublicationDate: lead.sourcePublicationDate ?? lead.sourceReferences[0]?.year,
        publicationYear: lead.publicationYear ?? lead.sourcePublicationDate ?? lead.sourceReferences[0]?.year,
        sourceDomain: lead.sourceDomain ?? this.sourceDomainFromUrl(lead.sourceReferences[0]?.url),
        normalizedLocationKey,
        entityFingerprints,
        canonicalEventKey,
        leadFamilyId,
        summaryQualityScore: fallbackNarrative.summaryQualityScore,
        narrativeSentenceCount: fallbackNarrative.narrativeSentenceCount,
        summaryBuiltFrom:
          lead.summaryBuiltFrom ??
          (lead.discoveryOrigin === "provider-native"
            ? ["provider-search-text", "source-notes", "source-title"]
            : lead.discoveryOrigin === "local-pack-fallback"
              ? ["local-pack-overview", "local-pack-key-facts", "local-pack-source-notes"]
              : ["legacy-candidate-summary", "candidate-hook", "candidate-beat-outline"]),
        mediaOnly: false,
        storyQualityGatePassed:
          fallbackNarrative.summaryQualityScore >= appConfig.storyLeadMinSummaryQuality &&
          fallbackNarrative.narrativeSentenceCount >= appConfig.storyLeadMinNarrativeSentences &&
          (refreshedChannelFit?.passed ?? true),
        bankState:
          lead.status === "approved"
            ? "approved"
            : lead.status === "generated"
              ? "generated"
              : lead.status === "rejected"
                ? "rejected"
                : lead.status === "archived"
                  ? "archived"
                  : lead.status === "surfaced"
                    ? "surfaced"
                    : (lead.storyQualityGatePassed === false ? "weak" : lead.bankState ?? "researched"),
        researchDepth:
          lead.researchDepth ??
          (lead.discoveryOrigin === "provider-native"
            ? "verified-page"
            : lead.discoveryOrigin === "migrated-candidate"
              ? "verified-record"
              : "snippet-only"),
        researchedAt: lead.researchedAt ?? lead.discoveredAt,
        confidenceScore:
          refreshedChannelFit?.score ??
          lead.confidenceScore ??
          fallbackNarrative.summaryQualityScore,
        evidenceSnippets: fallbackNarrative.evidenceSnippets,
        channelFitScore: refreshedChannelFit?.score ?? lead.channelFitScore ?? fallbackNarrative.summaryQualityScore,
        channelFitSignals: refreshedChannelFit?.signals ?? lead.channelFitSignals ?? [],
        passReasons: refreshedChannelFit?.passReasons ?? lead.passReasons ?? [],
        rejectedReason: undefined,
        whyDisturbing: fallbackNarrative.scaryHook,
        lead: {
          ...lead.lead,
          canonicalTitle: normalizedTitle,
          year: refreshedIncidentDate,
          aliases: Array.from(new Set([normalizedTitle, ...lead.lead.aliases])).slice(0, 10)
        },
        storySeed: {
          ...lead.storySeed,
          title: normalizedTitle,
          era: refreshedIncidentDate ?? lead.storySeed.era
        }
      };
    });

    if (changed) {
      await this.leadRepository.upsertLeads(normalized);
    }
  }

  private async discoverProviderNativeLeads(
    existingLeads: StoryLeadRecord[],
    lane: DiscoveryLaneFilter | undefined,
    rawLeadTarget: number,
    discoveryCursor: number,
    forceFresh: boolean,
    executionMode: LeadCollectionMode
  ): Promise<{ leads: StoryLeadRecord[]; report: DiscoveryActionReport }> {
    const drafts = new Map<string, DiscoveryLeadDraft>();
    const maxSearchCalls = Math.max(1, Math.min(appConfig.discoveryMaxSearchCallsPerRun, 12));
    const maxResultsPerSearch = Math.max(1, Math.min(appConfig.discoveryMaxResultsPerSearch, 8));
    const strongCandidateTarget = Math.max(1, Math.min(appConfig.discoveryMaxStrongCandidatesPerRun, 4));
    const report: DiscoveryActionReport = {
      executionMode,
      queryCount: 0,
      cacheHitCount: 0,
      remoteSearchCallCount: 0,
      youSearchCallCount: 0,
      deepFetchCount: 0,
      estimatedSearchCostUsd: 0,
      cachePolicy: forceFresh ? "force-fresh" : "allow-cache",
      usedCacheOnly: false,
      rawSourceCount: 0,
      rawLeadCount: 0,
      resultsInspectedCount: 0,
      narrativeCandidateCount: 0,
      acceptedProviderNativeCount: 0,
      duplicateRejectedCount: 0,
      weakRejectedCount: 0,
      triageRejectedCount: 0,
      deepVerificationRejectedCount: 0,
      mediaOnlyRejectedCount: 0,
      thinSummaryRejectedCount: 0,
      nonStoryRejectedCount: 0,
      offThemeRejectedCount: 0,
      tooRecentRejectedCount: 0,
      tooRoutineRejectedCount: 0,
      hiddenWeakCount: 0,
      surfacedAddedCount: 0,
      surfacedReplacedCount: 0,
      refreshedChangedCount: 0,
      providersSearched: [],
      collectorsSearched: [],
      lanesSearched: [],
      queryPackLabels: [],
      acceptedByLane: {},
      stoppedEarly: false,
      budgetExhausted: false,
      maxSearchCalls,
      maxResultsPerSearch,
      strongCandidateTarget,
      details: []
    };
    const queryAttemptLimit = Math.max(1, Math.min(appConfig.discoveryMaxQueryAttemptsPerFamily, 2));
    const providerAvailability = this.providers.getAvailability();
    const domainBiasByHost = new Map<string, number>();
    const bankedLeadCountsByLane = existingLeads.reduce<Map<string, number>>((counts, lead) => {
      const leadLane = lead.discoveryLane ?? this.inferDiscoveryLaneForLead(lead);
      if (
        this.isDiscoveryOriginAllowedForSurfacing(lead) &&
        !this.isWeakLeadForSurfacing(lead) &&
        (lead.status === "unseen" || lead.status === "surfaced")
      ) {
        counts.set(leadLane, (counts.get(leadLane) ?? 0) + 1);
      }
      return counts;
    }, new Map<string, number>());
    const collectors = activeDiscoveryCollectors
      .map((collector) => ({
        ...collector,
        recipes: collector.recipes.filter((recipe) => {
          if (!lane) {
            return (recipe.discoveryLane ?? collector.lane) !== "recent-cases";
          }
          if (isDiscoveryLaneId(lane)) {
            return recipe.discoveryLane === lane || collector.lane === lane;
          }
          return recipe.lane === lane;
        })
      }))
      .filter((collector) => collector.recipes.length > 0)
      .filter((collector) => collector.providerIds.some((providerId) => providerAvailability[providerId]?.ready))
      .filter((collector) =>
        collector.providerIds.every(
          (providerId) => BROAD_DISCOVERY_PRIMARY_PROVIDERS.has(providerId) || (collector.lane === "recent-cases" && RECENT_LANE_PRIMARY_PROVIDERS.has(providerId))
        )
      )
      .sort((left, right) => {
        const leftLane = left.lane ?? left.recipes[0]?.discoveryLane ?? "unexplained-cases";
        const rightLane = right.lane ?? right.recipes[0]?.discoveryLane ?? "unexplained-cases";
        const leftGap = (appConfig.storyLeadBackgroundTargetUnsurfacedCount - (bankedLeadCountsByLane.get(leftLane) ?? 0));
        const rightGap = (appConfig.storyLeadBackgroundTargetUnsurfacedCount - (bankedLeadCountsByLane.get(rightLane) ?? 0));
        if (leftGap !== rightGap) {
          return rightGap - leftGap;
        }
        return this.collectorPriority(left) - this.collectorPriority(right);
      });
    if (!collectors.length) {
      report.details.push(`No implemented discovery collectors match the requested lane filter "${lane}".`);
    }
    const collectorTarget = Math.max(
      1,
      Math.min(Math.max(1, rawLeadTarget), strongCandidateTarget)
    );

    let attemptedQueryFamilies = 0;
    let exhaustedAvailableQueries = false;
    for (const collector of collectors) {
      if (report.queryCount >= maxSearchCalls || drafts.size >= strongCandidateTarget) {
        break;
      }
      if (!report.collectorsSearched.includes(collector.label)) {
        report.collectorsSearched.push(collector.label);
      }
      for (const providerId of collector.providerIds) {
        if (!report.providersSearched.includes(providerId)) {
          report.providersSearched.push(providerId);
        }
      }
      for (const laneId of new Set(collector.recipes.map((recipe) => recipe.discoveryLane ?? collector.lane).filter(Boolean) as DiscoveryLaneId[])) {
        if (!report.lanesSearched.includes(laneId)) {
          report.lanesSearched.push(laneId);
        }
      }

      let collectorDraftCount = 0;
      let collectorWeakQueryStreak = 0;
      let skipRemainingCollectorQueries = false;
      for (const recipe of collector.recipes) {
        if (report.queryCount >= maxSearchCalls || drafts.size >= strongCandidateTarget || skipRemainingCollectorQueries) {
          break;
        }
        report.queryPackLabels.push(`${collector.lane ?? recipe.discoveryLane ?? "mixed"}:${recipe.id}`);
        attemptedQueryFamilies += 1;
        const selectedQueries = this
          .selectDiscoveryQueriesForRecipe(recipe, discoveryCursor + collectorDraftCount + report.queryCount)
          .slice(0, queryAttemptLimit);
        for (let queryIndex = 0; queryIndex < selectedQueries.length; queryIndex += 1) {
          const query = selectedQueries[queryIndex]!;
          if (report.queryCount >= maxSearchCalls) {
            report.budgetExhausted = true;
            exhaustedAvailableQueries = true;
            break;
          }
          if (drafts.size >= strongCandidateTarget || collectorDraftCount >= collectorTarget) {
            break;
          }

          const rawLeadCountBeforeQuery = report.rawLeadCount;
          report.queryCount += 1;
          const searchResult = await this.searchPhaseOneCollectorQuery(collector, recipe, query, forceFresh);
          const inspectedSources = [...searchResult.sources]
            .sort(
              (left, right) =>
                this.sourceInspectionPriority(right, recipe, domainBiasByHost) -
                this.sourceInspectionPriority(left, recipe, domainBiasByHost)
            )
            .slice(0, maxResultsPerSearch);
          report.rawSourceCount += searchResult.sources.length;
          report.resultsInspectedCount += inspectedSources.length;
          report.narrativeCandidateCount += inspectedSources.length;
          if (searchResult.cacheHit) {
            report.cacheHitCount += 1;
          }
          report.remoteSearchCallCount += searchResult.remoteSearchCallCount;
          report.youSearchCallCount += searchResult.youSearchCallCount;
          report.details.push(
            `${collector.label} searched ${searchResult.providerIds.join(", ")} for "${query}" and inspected ${inspectedSources.length} of ${searchResult.sources.length} narrative candidate${searchResult.sources.length === 1 ? "" : "s"}.`
          );
          if (!inspectedSources.length) {
            report.details.push(
              `${collector.label} found no collector-grade story records for "${query}".`
            );
          }
          let queryAcceptedCount = 0;
          let queryTooBroadCount = 0;
          let queryTooThinCount = inspectedSources.length <= 1 ? 1 : 0;
          const shortlistedSources: LeadSourceCandidate[] = [];
          for (const source of inspectedSources) {
            const triage = this.triageSourceCandidate(source, recipe, query);
            if (!triage.accepted) {
              report.weakRejectedCount += 1;
              report.triageRejectedCount += 1;
              if (triage.reason === "caption-only") {
                report.mediaOnlyRejectedCount += 1;
                this.bumpDomainBias(domainBiasByHost, this.sourceDomainFromUrl(source.sourcePageUrl), -1);
              } else if (triage.reason === "non-story") {
                report.nonStoryRejectedCount += 1;
                this.bumpDomainBias(domainBiasByHost, this.sourceDomainFromUrl(source.sourcePageUrl), -1);
              } else if (triage.reason === "thin-summary") {
                report.thinSummaryRejectedCount += 1;
                this.bumpDomainBias(domainBiasByHost, this.sourceDomainFromUrl(source.sourcePageUrl), -1);
              } else if (triage.reason === "off-theme") {
                report.offThemeRejectedCount += 1;
                queryTooBroadCount += 1;
                this.bumpDomainBias(domainBiasByHost, this.sourceDomainFromUrl(source.sourcePageUrl), -2);
              } else if (triage.reason === "too-recent") {
                report.tooRecentRejectedCount += 1;
                queryTooBroadCount += 1;
                this.bumpDomainBias(domainBiasByHost, this.sourceDomainFromUrl(source.sourcePageUrl), -2);
              } else if (triage.reason === "too-routine") {
                report.tooRoutineRejectedCount += 1;
                queryTooBroadCount += 1;
                this.bumpDomainBias(domainBiasByHost, this.sourceDomainFromUrl(source.sourcePageUrl), -2);
              }
              continue;
            }

            shortlistedSources.push(source);
            if (shortlistedSources.length >= appConfig.storyLeadShortlistPerQuery) {
              break;
            }
          }

          for (const source of shortlistedSources) {
            let verifiedSource = source;
            const canDeepVerify =
              report.deepFetchCount < appConfig.storyLeadDeepVerificationLimitPerRun &&
              this.shouldDeepVerifySource(source, recipe);
            if (canDeepVerify) {
              const verification = await this.deepVerifySourceCandidate(source, recipe, query, forceFresh);
              verifiedSource = verification.source;
              if (verification.fetched) {
                report.deepFetchCount += 1;
              }
            }

            const draftResult = this.buildDiscoveryLeadDraft(collector, recipe, query, verifiedSource);
            if (!draftResult.draft) {
              if (
                draftResult.rejectionReason === "caption-only" ||
                draftResult.rejectionReason === "non-story" ||
                draftResult.rejectionReason === "thin-summary" ||
                draftResult.rejectionReason === "off-theme" ||
                draftResult.rejectionReason === "too-recent" ||
                draftResult.rejectionReason === "too-routine"
              ) {
                report.weakRejectedCount += 1;
                report.deepVerificationRejectedCount += 1;
              }
              if (draftResult.rejectionReason === "caption-only") {
                report.mediaOnlyRejectedCount += 1;
                this.bumpDomainBias(domainBiasByHost, this.sourceDomainFromUrl(verifiedSource.sourcePageUrl), -1);
              } else if (draftResult.rejectionReason === "non-story") {
                report.nonStoryRejectedCount += 1;
                this.bumpDomainBias(domainBiasByHost, this.sourceDomainFromUrl(verifiedSource.sourcePageUrl), -1);
              } else if (draftResult.rejectionReason === "thin-summary") {
                report.thinSummaryRejectedCount += 1;
                this.bumpDomainBias(domainBiasByHost, this.sourceDomainFromUrl(verifiedSource.sourcePageUrl), -1);
              } else if (draftResult.rejectionReason === "off-theme") {
                report.offThemeRejectedCount += 1;
                queryTooBroadCount += 1;
                this.bumpDomainBias(domainBiasByHost, this.sourceDomainFromUrl(verifiedSource.sourcePageUrl), -2);
              } else if (draftResult.rejectionReason === "too-recent") {
                report.tooRecentRejectedCount += 1;
                queryTooBroadCount += 1;
                this.bumpDomainBias(domainBiasByHost, this.sourceDomainFromUrl(verifiedSource.sourcePageUrl), -2);
              } else if (draftResult.rejectionReason === "too-routine") {
                report.tooRoutineRejectedCount += 1;
                queryTooBroadCount += 1;
                this.bumpDomainBias(domainBiasByHost, this.sourceDomainFromUrl(verifiedSource.sourcePageUrl), -2);
              }
              continue;
            }

            report.rawLeadCount += 1;
            queryAcceptedCount += 1;
            let draft = draftResult.draft;
            if ((recipe.discoveryLane ?? collector.lane) === "recent-cases") {
              draft.discoveryLane = "recent-cases";
            }

            const existing = this.findMatchingDraft(drafts, draft);
            if (existing) {
              if (existing.category === draft.category && existing.lane === draft.lane) {
                this.mergeDraft(existing, draft);
                report.duplicateRejectedCount += 1;
              } else if (this.draftScore(draft) > this.draftScore(existing)) {
                drafts.delete(existing.id);
                drafts.set(draft.id, draft);
                report.duplicateRejectedCount += 1;
              }
            } else {
              drafts.set(draft.id, draft);
              collectorDraftCount += 1;
            }
            this.bumpDomainBias(domainBiasByHost, draft.sourceDomain, 3);

            if (drafts.size >= strongCandidateTarget) {
              break;
            }
          }

          const queryProducedStoryDrafts = report.rawLeadCount > rawLeadCountBeforeQuery;
          if (queryProducedStoryDrafts) {
            collectorWeakQueryStreak = 0;
          } else {
            collectorWeakQueryStreak += 1;
            report.details.push(
              `${collector.label} did not get a usable story lead from "${query}" and has ${collectorWeakQueryStreak} weak query ${collectorWeakQueryStreak === 1 ? "attempt" : "attempts"} in a row.`
            );
            const shouldTryTightenedQuery =
              queryIndex < selectedQueries.length - 1 &&
              queryAcceptedCount === 0 &&
              (
                queryTooThinCount > 0 ||
                queryTooBroadCount >= Math.max(1, Math.floor(inspectedSources.length / 2))
              );
            if (shouldTryTightenedQuery) {
              report.details.push(
                queryTooThinCount > 0
                  ? `${collector.label} is trying one alternate query because "${query}" was too thin.`
                  : `${collector.label} is trying one tightened query because "${query}" skewed too routine or off-theme.`
              );
              continue;
            }
            if (collectorWeakQueryStreak >= 2) {
              skipRemainingCollectorQueries = true;
              report.details.push(
                `${collector.label} stopped spending requests for this run after repeated weak or non-narrative results.`
              );
              break;
            }
          }

          if (queryAcceptedCount > 0 || queryIndex >= selectedQueries.length - 1) {
            break;
          }
        }

        if (
          report.queryCount >= maxSearchCalls ||
          drafts.size >= strongCandidateTarget ||
          collectorDraftCount >= collectorTarget ||
          skipRemainingCollectorQueries
        ) {
          break;
        }
      }
    }

    const projectHistory = await this.projectRepository.listProjects();
    const projectKeys = new Set(
      projectHistory.flatMap((project) => {
        const title = project.storyPacket?.title ?? project.title;
        const year = extractYear(project.storyPacket?.era, project.summary);
        const location = project.storyPacket?.location;
        return [dedupeKeyForLead(title, year, location), titleFingerprint(title)];
      })
    );

    const finalized: StoryLeadRecord[] = [];
    const refreshedExistingLeadIds = new Set<string>();
    for (const lead of [...drafts.values()]
      .map((draft) => this.finalizeDraft(draft))
      .sort((left, right) => this.leadRank(right) - this.leadRank(left))) {
      if (finalized.length >= strongCandidateTarget) {
        break;
      }

      if (projectKeys.has(lead.canonicalStoryKey) || projectKeys.has(titleFingerprint(lead.title))) {
        report.duplicateRejectedCount += 1;
        continue;
      }

      const existingMatch = this.findExistingDiscoveryLeadMatch(existingLeads, lead);
      if (existingMatch) {
        if (["approved", "generated", "rejected", "archived"].includes(existingMatch.status) || refreshedExistingLeadIds.has(existingMatch.id)) {
          report.duplicateRejectedCount += 1;
          continue;
        }
        finalized.push(this.refreshExistingLeadFromDiscovery(existingMatch, lead));
        refreshedExistingLeadIds.add(existingMatch.id);
        continue;
      }

      finalized.push(lead);
    }
    report.acceptedProviderNativeCount = finalized.length;
    report.estimatedSearchCostUsd = this.estimateSearchCostUsd(report.youSearchCallCount);
    report.usedCacheOnly = report.queryCount > 0 && report.remoteSearchCallCount === 0 && report.cacheHitCount > 0;
    report.acceptedByLane = finalized.reduce<Record<string, number>>((accumulator, lead) => {
      const key = lead.discoveryLane ?? lead.lane;
      accumulator[key] = (accumulator[key] ?? 0) + 1;
      return accumulator;
    }, {});
    report.stoppedEarly = finalized.length >= strongCandidateTarget && report.queryCount < maxSearchCalls;
    report.budgetExhausted = report.budgetExhausted || (report.queryCount >= maxSearchCalls && finalized.length < strongCandidateTarget);
    report.stopReason = report.stoppedEarly
      ? `stopped early after ${finalized.length} strong candidate${finalized.length === 1 ? "" : "s"} cleared the gate`
      : report.budgetExhausted
        ? `request budget exhausted after ${report.queryCount} search call${report.queryCount === 1 ? "" : "s"}`
        : finalized.length === 0
          ? attemptedQueryFamilies === 0
            ? "no eligible query packs were available for the requested lane"
            : "no strong leads found"
          : exhaustedAvailableQueries
            ? "focused query packs stopped because the request budget was exhausted"
            : "focused query packs completed";
    return { leads: finalized, report };
  }

  private selectDiscoveryQueries(queries: string[], cursor: number): string[] {
    const uniqueQueries = Array.from(new Set(queries.map((query) => query.trim()).filter(Boolean)));
    if (uniqueQueries.length <= appConfig.storyLeadQueryWindow) {
      return uniqueQueries;
    }

    const selected: string[] = [];
    const start = Math.abs(cursor) % uniqueQueries.length;
    for (let offset = 0; offset < Math.min(appConfig.storyLeadQueryWindow, uniqueQueries.length); offset += 1) {
      selected.push(uniqueQueries[(start + offset) % uniqueQueries.length]!);
    }
    return selected;
  }

  private selectDiscoveryQueriesForRecipe(recipe: DiscoveryRecipe, cursor: number): string[] {
    const baseQueries = this.selectDiscoveryQueries(recipe.queries, cursor);
    const primary = baseQueries[0];
    if (!primary) {
      return [];
    }

    const tightened = this.tightenDiscoveryQuery(primary, recipe);
    const alternate = recipe.queries.find((entry) => entry.trim() && entry.trim() !== primary);
    return Array.from(new Set([primary, tightened, alternate].filter((value): value is string => Boolean(value)))).slice(
      0,
      Math.max(1, Math.min(appConfig.discoveryMaxQueryAttemptsPerFamily, 2))
    );
  }

  private tightenDiscoveryQuery(query: string, recipe: DiscoveryRecipe): string | undefined {
    const normalized = query.toLowerCase();
    const suffix =
      recipe.discoveryLane === "legends-folklore"
        ? " local history case"
        : recipe.discoveryLane === "haunted-institutions"
          ? " deaths history"
          : recipe.discoveryLane === "unexplained-cases"
            ? " inquest case"
            : recipe.discoveryLane === "disturbing-history"
              ? " newspaper archive"
              : recipe.discoveryLane === "government-secrecy"
                ? " testimony archive"
                : recipe.discoveryLane === "expedition-mysteries"
                  ? " disappearance mystery"
                  : recipe.discoveryLane === "eerie-local-history"
                    ? " local history case"
                    : recipe.discoveryLane === "recent-cases"
                      ? " investigation"
                      : "";
    if (!suffix || normalized.includes(suffix.trim())) {
      return undefined;
    }
    return `${query} ${suffix}`.replace(/\s+/g, " ").trim();
  }

  private sourceDomainFromUrl(value?: string): string | undefined {
    if (!value?.trim()) {
      return undefined;
    }
    try {
      return new URL(value).hostname.replace(/^www\./i, "");
    } catch {
      return undefined;
    }
  }

  private bumpDomainBias(store: Map<string, number>, domain: string | undefined, delta: number): void {
    if (!domain) {
      return;
    }
    store.set(domain, (store.get(domain) ?? 0) + delta);
  }

  private collectorPriority(collector: DiscoveryCollector): number {
    const lane = collector.lane ?? collector.recipes[0]?.discoveryLane;
    switch (lane) {
      case "haunted-institutions":
        return 0;
      case "disturbing-history":
        return 1;
      case "government-secrecy":
        return 2;
      case "unexplained-cases":
        return 3;
      case "expedition-mysteries":
        return 4;
      case "legends-folklore":
        return 5;
      case "eerie-local-history":
        return 6;
      case "recent-cases":
        return 7;
      default:
        return 99;
    }
  }

  private deriveIncidentDateFromValues(
    publicationYear: string | undefined,
    discoveryLane: DiscoveryLaneId | undefined,
    ...values: Array<string | undefined>
  ): string | undefined {
    const narrativeYears = extractYearCandidates(...values)
      .map((value) => Number.parseInt(value, 10))
      .filter((value) => Number.isFinite(value));
    const uniqueNarrativeYears = Array.from(new Set(narrativeYears)).sort((left, right) => left - right);

    if ((discoveryLane ?? "") === "recent-cases") {
      const newestNarrativeYear = uniqueNarrativeYears.at(-1);
      return publicationYear ?? (Number.isFinite(newestNarrativeYear) ? `${newestNarrativeYear}` : undefined);
    }

    const historicalYears = uniqueNarrativeYears.filter((value) => value <= appConfig.discoverySoftRecentIncidentYear);
    if (historicalYears.length >= 2) {
      const earliest = historicalYears[0]!;
      const latest = historicalYears[historicalYears.length - 1]!;
      if (latest - earliest <= 30) {
        return earliest === latest ? `${earliest}` : `${earliest}-${latest}`;
      }
      return `${earliest}`;
    }
    if (historicalYears.length === 1) {
      return `${historicalYears[0]!}`;
    }

    const parsedPublicationYear = publicationYear ? Number.parseInt(publicationYear, 10) : Number.NaN;
    if (Number.isFinite(parsedPublicationYear) && parsedPublicationYear <= appConfig.discoverySoftRecentIncidentYear) {
      return publicationYear;
    }

    const oldestNarrativeYear = uniqueNarrativeYears[0];
    return Number.isFinite(oldestNarrativeYear) ? `${oldestNarrativeYear}` : publicationYear;
  }

  private deriveIncidentDate(
    source: LeadSourceCandidate,
    query: string,
    discoveryLane?: DiscoveryLaneId
  ): string | undefined {
    return this.deriveIncidentDateFromValues(
      extractYear(source.year),
      discoveryLane,
      source.title,
      source.narrativeText,
      source.searchText,
      query
    );
  }

  private deriveStoredLeadIncidentDate(lead: StoryLeadRecord): string | undefined {
    return this.deriveIncidentDateFromValues(
      extractYear(lead.sourcePublicationDate, lead.sourceReferences[0]?.year),
      lead.discoveryLane,
      lead.title,
      lead.summary,
      lead.leadSummary,
      lead.coreIncident,
      lead.scaryHook,
      ...lead.sourceReferences.map((source) => source.notes),
      ...lead.sampleAssets.map((asset) => asset.searchText ?? asset.caption ?? asset.title)
    );
  }

  private toStoredLeadSourceCandidate(lead: StoryLeadRecord): LeadSourceCandidate {
    const searchText = [lead.summary, lead.leadSummary, lead.coreIncident, lead.scaryHook, lead.sourceReferences[0]?.notes]
      .filter(Boolean)
      .join(" ");
    return {
      provider: lead.providerIds[0] ?? lead.lead.sourceProvider ?? "you",
      providerRecordId: lead.sourceFingerprint,
      title: lead.title,
      sourcePageUrl: lead.sourceReferences[0]?.url ?? "",
      searchText,
      narrativeText: searchText,
      narrativeSentenceCount: lead.narrativeSentenceCount ?? 0,
      assetType: "document",
      evidenceClassification: "generic-context",
      providerPriority: 0,
      usableAsVisual: false,
      rightsCleared: false,
      leadSourceType: lead.leadSourceType,
      mediaOnly: lead.mediaOnly ?? false,
      summaryBuiltFrom: lead.summaryBuiltFrom ?? [],
      year: lead.sourcePublicationDate ?? lead.sourceReferences[0]?.year
    };
  }

  private looksLikePromotionalWrapperSource(source: LeadSourceCandidate, title: string, domain?: string): boolean {
    const combined = [title, source.narrativeText, source.searchText, domain].filter(Boolean).join(" ");
    return (
      /\bofficial blog\b/i.test(title) ||
      lowSignalDomainPattern.test(domain ?? "") ||
      promotionalWrapperPattern.test(combined) ||
      blogVoicePattern.test(combined)
    );
  }

  private isGenericOverviewLead(title: string, text: string, location?: string, entityCount = 0): boolean {
    const genericTitle =
      genericConceptPattern.test(title) ||
      (tokenize(title).length <= 4 &&
        !location &&
        entityCount === 0 &&
        !/\b(county|cemetery|asylum|hospital|prison|hotel|bridge|road|lighthouse|house|manor|penitentiary)\b/i.test(title));
    const noCaseAnchors = !location && entityCount === 0 && !extractYear(title, text);
    return genericTitle && (multiCaseOverviewPattern.test(text) || (/wikipedia$/i.test(title) && noCaseAnchors));
  }

  private isMultiCaseRoundupLead(title: string, text: string, location?: string, entityCount = 0): boolean {
    const combined = [title, text].filter(Boolean).join(" ");
    const noSingleCaseAnchors = !location && entityCount < 2 && !extractYear(title, text);
    const obviousListicle =
      listicleTitlePattern.test(title) &&
      /\b(cases?|stories?|mysteries|disappearances|hauntings|murders|deaths|asylums|legends|resorts|hotels|places|hospitals|prisons|houses|graves|cemeteries)\b/i.test(title);
    const genericRoundupTitle =
      roundupTitlePattern.test(title) &&
      !/\b(of|at|in|near)\s+[A-Z][a-z]+/i.test(title);
    const rankingStyleTitle =
      /\b(world(?:'s|s)? most|most astounding|most haunted|creepiest|strangest|spookiest|top \d+)\b/i.test(title) &&
      /\b(resorts|hotels|places|asylums|hospitals|prisons|houses|cemeteries|graves|roads)\b/i.test(title);
    return (
      obviousListicle ||
      rankingStyleTitle ||
      (noSingleCaseAnchors &&
        (genericRoundupTitle || multiCaseOverviewPattern.test(combined) || compilationPattern.test(combined)))
    );
  }

  private isTechnicalDocumentLead(title: string, text: string, sourcePageUrl?: string): boolean {
    const combined = [title, text, sourcePageUrl].filter(Boolean).join(" ");
    const sluggyTitle = title.includes("-") && (title.match(/-/g)?.length ?? 0) >= 4;
    return (
      /^\(pdf\)/i.test(title) ||
      /\.pdf(?:$|[?#])/i.test(sourcePageUrl ?? "") ||
      (technicalDocumentPattern.test(combined) && (sluggyTitle || !channelLegendPattern.test(combined)))
    );
  }

  private isRecentNewsWrapperLead(
    text: string,
    sourcePublicationDate: string | undefined,
    discoveryLane?: DiscoveryLaneId
  ): boolean {
    const publicationYear = sourcePublicationDate ? Number.parseInt(sourcePublicationDate.slice(0, 4), 10) : Number.NaN;
    return (
      (discoveryLane ?? "") !== "recent-cases" &&
      Number.isFinite(publicationYear) &&
      publicationYear >= 2024 &&
      currentNewsWrapperPattern.test(text)
    );
  }

  private hasGroundedStoryEvidence(snippets: string[], location?: string, incidentDate?: string): boolean {
    if (snippets.length < 2) {
      return false;
    }

    const combined = snippets.join(" ");
    const hasConcreteEvent =
      /\b(died|death|deaths|killed|victim|victims|buried|hung|hanged|murdered|disappeared|missing|vanished|witness|panic|fire|abuse|curse|haunted|apparition|investigation|survived|rescued|recovery)\b/i.test(
        combined
      );
    const hasPlaceCue =
      Boolean(location && snippets.some((sentence) => hasNormalizedPhrase(sentence, location))) ||
      /\b(?:in|at|near|outside|aboard|off the coast of)\s+[A-Z][A-Za-z]+/.test(combined);
    const hasTimeCue =
      /\b(18|19|20)\d{2}\b/.test(combined) ||
      Boolean(incidentDate && snippets.some((sentence) => hasNormalizedPhrase(sentence, incidentDate.slice(0, 4))));
    return hasConcreteEvent && (hasPlaceCue || hasTimeCue);
  }

  private storyEvidenceSentenceScore(sentence: string, title: string, location?: string, incidentDate?: string): number {
    let score = tokenize(sentence).length;
    if (/\b(18|19|20)\d{2}\b/.test(sentence)) {
      score += 18;
    }
    if (
      /\b(died|death|deaths|killed|victim|victims|buried|hung|hanged|murdered|disappeared|missing|vanished|witness|panic|fire|abuse|curse|haunted|apparition|investigation|survived|rescued|recovery)\b/i.test(
        sentence
      )
    ) {
      score += 14;
    }
    if (location && hasNormalizedPhrase(sentence, location)) {
      score += 10;
    }
    if (incidentDate && hasNormalizedPhrase(sentence, incidentDate.slice(0, 4))) {
      score += 8;
    }
    if (new RegExp(`\\b${escapeRegExp(title.split(/\s+/).slice(0, 3).join(" "))}\\b`, "i").test(sentence)) {
      score += 6;
    }
    if (promotionalWrapperPattern.test(sentence) || blogVoicePattern.test(sentence) || weakQuestionPattern.test(sentence)) {
      score -= 22;
    }
    return score;
  }

  private sourceInspectionPriority(
    source: LeadSourceCandidate,
    recipe: DiscoveryRecipe,
    domainBiasByHost: Map<string, number>
  ): number {
    const domain = this.sourceDomainFromUrl(source.sourcePageUrl);
    const combinedText = `${source.title} ${source.narrativeText ?? source.searchText ?? ""}`;
    let priority =
      (source.providerPriority ?? 40) +
      (source.narrativeSentenceCount ?? 0) * 8 +
      (domainBiasByHost.get(domain ?? "") ?? 0) * 6;

    if (source.provider === "you") {
      priority += 10;
    }
    if (source.provider === "library-of-congress" || source.provider === "trove") {
      priority += 8;
    }
    if (domain && /(history|historical|museum|archive|society|loc\.gov|trove)/i.test(domain)) {
      priority += 12;
    }
    if (domain && /blog\.newspapers\.com$/i.test(domain)) {
      priority -= 24;
    } else if (domain && lowSignalDomainPattern.test(domain)) {
      priority -= 14;
    }
    if (this.looksLikePromotionalWrapperSource(source, source.title, domain)) {
      priority -= 18;
    }
    if (
      (recipe.discoveryLane ?? "") !== "recent-cases" &&
      extractYearCandidates(source.title, source.narrativeText, source.searchText)
        .map((value) => Number.parseInt(value, 10))
        .some((value) => Number.isFinite(value) && value <= appConfig.discoveryDefaultMaxIncidentYear)
    ) {
      priority += 10;
    }
    if (recentNewsPattern.test(combinedText) && (recipe.discoveryLane ?? "") !== "recent-cases") {
      priority -= 14;
    }
    if (routineIncidentPattern.test(combinedText)) {
      priority -= 18;
    }
    return priority;
  }

  private triageSourceCandidate(
    source: LeadSourceCandidate,
    recipe: DiscoveryRecipe,
    query: string
  ): CandidateTriageResult {
    const title = this.cleanDiscoveryTitle(source.title, source.narrativeText ?? source.searchText);
    const metadata = this.discoveryMetadataText(source);
    const text = [title, source.narrativeText, source.searchText, metadata, query].filter(Boolean).join(" ");
    const discoveryLane = recipe.discoveryLane ?? recipe.lane;
    const sourceNarrativeFloor = this.minimumNarrativeSentenceThreshold(source);
    const sourceDomain = this.sourceDomainFromUrl(source.sourcePageUrl);

    if (
      source.mediaOnly ||
      (source.narrativeSentenceCount ?? 0) < Math.max(1, sourceNarrativeFloor - 1) ||
      this.isCaptionStyleLeadTitle(title, metadata, recipe) ||
      this.isTechnicalDocumentLead(title, text, source.sourcePageUrl)
    ) {
      return { accepted: false, reason: "caption-only" };
    }

    if (
      !title ||
      title.length < 8 ||
      /^list of /i.test(title) ||
      /^index of /i.test(title) ||
      fictionalLeadPattern.test(text) ||
      noisyLeadPattern.test(text) ||
      genericLeadPattern.test(title) ||
      compilationPattern.test(title) ||
      this.isMultiCaseRoundupLead(title, text, this.extractLocation(title, metadata), extractEventEntities(title, text).length) ||
      this.isGenericOverviewLead(title, text, this.extractLocation(title, metadata), extractEventEntities(title, text).length)
    ) {
      return { accepted: false, reason: "non-story" };
    }

    if (this.isRecentNewsWrapperLead(text, source.year, discoveryLane)) {
      return { accepted: false, reason: "too-recent" };
    }

    if ((discoveryLane ?? "") !== "recent-cases" && routineIncidentPattern.test(text) && !channelLegendPattern.test(text) && !channelMysteryPattern.test(text)) {
      return { accepted: false, reason: "too-routine" };
    }

    if (
      this.looksLikePromotionalWrapperSource(source, title, sourceDomain) &&
      !this.hasGroundedStoryEvidence(this.extractNarrativeSentences(source.narrativeText ?? source.searchText, title, 3), this.extractLocation(title, metadata), extractYear(text))
    ) {
      return { accepted: false, reason: "off-theme" };
    }

    return { accepted: true };
  }

  private shouldDeepVerifySource(source: LeadSourceCandidate, recipe: DiscoveryRecipe): boolean {
    const sourceDomain = this.sourceDomainFromUrl(source.sourcePageUrl);
    if (!source.sourcePageUrl) {
      return false;
    }
    if (source.provider === "you") {
      return true;
    }
    if ((source.narrativeSentenceCount ?? 0) < 4) {
      return true;
    }
    if (this.looksLikePromotionalWrapperSource(source, source.title, sourceDomain)) {
      return true;
    }
    if (recipe.discoveryLane === "disturbing-history" || recipe.discoveryLane === "government-secrecy") {
      return (source.narrativeSentenceCount ?? 0) < 5;
    }
    return false;
  }

  private async fetchNarrativePageSnapshot(
    url: string,
    title: string,
    forceFresh: boolean
  ): Promise<{ sentences: string[]; cacheHit: boolean; fetched: boolean }> {
    const cacheKey = sha1(`${STORY_LEAD_DISCOVERY_VERSION}|page|${url}`);
    const cachePath = path.join(appConfig.storyLeadDiscoveryCacheDir, `${sanitizeFilename(cacheKey)}-page.json`);
    const maxAgeMs = appConfig.storyLeadDiscoveryCacheHours * 60 * 60 * 1000;

    if (!forceFresh && existsSync(cachePath)) {
      try {
        const cached = await readJsonFile<CachedNarrativePage>(cachePath);
        if (Date.now() - new Date(cached.createdAt).getTime() <= maxAgeMs) {
          return {
            sentences: cached.sentences,
            cacheHit: true,
            fetched: false
          };
        }
      } catch {
        // Ignore stale cache parse errors and refetch.
      }
    }

    const html = await this.fetchTextWithTimeout(url);
    const sentences = this.extractHtmlNarrativeSentences(html, title).slice(0, 6);
    await ensureDir(appConfig.storyLeadDiscoveryCacheDir);
    await writeJsonFile(cachePath, {
      createdAt: new Date().toISOString(),
      url,
      title,
      sentences
    } satisfies CachedNarrativePage);
    return {
      sentences,
      cacheHit: false,
      fetched: true
    };
  }

  private async deepVerifySourceCandidate(
    source: LeadSourceCandidate,
    recipe: DiscoveryRecipe,
    query: string,
    forceFresh: boolean
  ): Promise<DeepVerificationResult> {
    if (!this.shouldDeepVerifySource(source, recipe)) {
      return {
        source,
        fetched: false,
        cacheHit: false
      };
    }

    try {
      const pageSnapshot = await this.fetchNarrativePageSnapshot(source.sourcePageUrl, source.title, forceFresh);
      if (!pageSnapshot.sentences.length) {
        return {
          source,
          fetched: pageSnapshot.fetched,
          cacheHit: pageSnapshot.cacheHit
        };
      }

      const mergedNarrativeText = uniqueSentences([
        ...(pageSnapshot.sentences ?? []),
        ...this.extractNarrativeSentences(source.narrativeText ?? source.searchText, source.title, 4)
      ]).join(" ");
      const upgradedSource: LeadSourceCandidate = {
        ...source,
        query,
        narrativeText: mergedNarrativeText,
        searchText: [source.title, mergedNarrativeText].filter(Boolean).join(" "),
        narrativeSentenceCount: this.extractNarrativeSentences(mergedNarrativeText, source.title, 6).length,
        summaryBuiltFrom: unique([
          ...(source.summaryBuiltFrom ?? []),
          pageSnapshot.cacheHit ? "deep-page-cache" : "deep-page-fetch"
        ])
      };

      return {
        source: upgradedSource,
        fetched: pageSnapshot.fetched,
        cacheHit: pageSnapshot.cacheHit
      };
    } catch {
      return {
        source,
        fetched: false,
        cacheHit: false
      };
    }
  }

  private async searchPhaseOneCollectorQuery(
    collector: DiscoveryCollector,
    recipe: DiscoveryRecipe,
    query: string,
    forceFresh: boolean
  ): Promise<DiscoveryQueryResult> {
    const results: DiscoveryQueryResult[] = [];
    const providerSet = new Set(collector.providerIds);
    const historicalHeavyLane = new Set<DiscoveryLaneId>([
      "legends-folklore",
      "unexplained-cases",
      "disturbing-history",
      "government-secrecy",
      "expedition-mysteries",
      "eerie-local-history"
    ]);

    if (providerSet.has("you")) {
      results.push(await this.searchDiscoveryQuery(query, recipe.category, ["you"], forceFresh));
    }
    const currentNarrativeCount = results.reduce((total, result) => total + result.sources.length, 0);
    const needsHistoricalFallback =
      currentNarrativeCount < Math.max(2, appConfig.storyLeadMinNarrativeSentences) &&
      ["disturbing-history", "legends-folklore", "unexplained-cases", "government-secrecy"].includes(
        recipe.discoveryLane ?? collector.lane ?? ""
      );
    const shouldSearchHistoricalAlongsideWeb = historicalHeavyLane.has((recipe.discoveryLane ?? collector.lane ?? "disturbing-history") as DiscoveryLaneId);
    if (providerSet.has("gdelt") && (collector.lane === "recent-cases" || recipe.discoveryLane === "recent-cases")) {
      results.push(await this.searchGdeltNarrativeQuery(query, recipe.category, forceFresh));
    }
    if (providerSet.has("library-of-congress") && (results.length === 0 || needsHistoricalFallback || shouldSearchHistoricalAlongsideWeb)) {
      results.push(await this.searchLocNarrativeQuery(query, recipe.category, forceFresh));
    }
    if (providerSet.has("trove") && (results.length === 0 || needsHistoricalFallback || shouldSearchHistoricalAlongsideWeb)) {
      results.push(await this.searchDiscoveryQuery(query, recipe.category, ["trove"], forceFresh));
    }

    if (!results.length) {
      return {
        sources: [],
        cacheHit: false,
        providerIds: [],
        remoteSearchCallCount: 0,
        youSearchCallCount: 0,
        cachePolicy: forceFresh ? "force-fresh" : "allow-cache",
        usedCacheOnly: false
      };
    }

    return this.mergeDiscoveryQueryResults(...results);
  }

  private mergeDiscoveryQueryResults(...results: DiscoveryQueryResult[]): DiscoveryQueryResult {
    const seen = new Set<string>();
    return {
      sources: results
        .flatMap((result) => result.sources)
        .filter((source) => {
          const key = `${source.provider}:${source.providerRecordId ?? source.sourcePageUrl}:${source.title}`;
          if (seen.has(key)) {
            return false;
          }
          seen.add(key);
          return true;
        })
        .slice(0, appConfig.storyLeadRemoteNarrativeFetchLimit),
      cacheHit: results.every((result) => result.cacheHit),
      providerIds: Array.from(new Set(results.flatMap((result) => result.providerIds))),
      remoteSearchCallCount: results.reduce((total, result) => total + result.remoteSearchCallCount, 0),
      youSearchCallCount: results.reduce((total, result) => total + result.youSearchCallCount, 0),
      cachePolicy: results.some((result) => result.cachePolicy === "force-fresh") ? "force-fresh" : "allow-cache",
      usedCacheOnly:
        results.some((result) => result.usedCacheOnly) &&
        results.reduce((total, result) => total + result.remoteSearchCallCount, 0) === 0
    };
  }

  private async fetchTextWithTimeout(url: string): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), appConfig.providerSearchTimeoutMs);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: {
          "User-Agent": "DarkArchiveAutomator/0.1",
          Accept: "text/html,application/xhtml+xml,application/json;q=0.8,*/*;q=0.5"
        }
      });
      if (!response.ok) {
        throw new Error(`Narrative fetch failed: ${response.status}`);
      }
      return await response.text();
    } finally {
      clearTimeout(timer);
    }
  }

  private extractHtmlNarrativeSentences(html: string, title: string): string[] {
    const metaMatches = [
      ...html.matchAll(/<meta[^>]+(?:name|property)=["'](?:description|og:description|twitter:description)["'][^>]+content=["']([^"']+)["']/gi)
    ]
      .map((match) => match[1]?.trim())
      .filter((value): value is string => Boolean(value));
    const paragraphMatches = [
      ...html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)
    ]
      .map((match) => match[1]?.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim())
      .filter((value): value is string => Boolean(value))
      .slice(0, 10);
    const rawText = uniqueSentences([...metaMatches, ...paragraphMatches])
      .join(" ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&#39;/gi, "'")
      .replace(/&quot;/gi, "\"");
    return this.extractNarrativeSentences(rawText, title, 6);
  }

  private async searchGdeltNarrativeQuery(query: string, category: string, forceFresh: boolean): Promise<DiscoveryQueryResult> {
    const providerIds: AssetCandidate["provider"][] = ["gdelt"];
    const cacheKey = sha1(`${STORY_LEAD_DISCOVERY_VERSION}|gdelt|${category}|${query}`);
    const cachePath = path.join(appConfig.storyLeadDiscoveryCacheDir, `${sanitizeFilename(cacheKey)}.json`);
    const maxAgeMs = appConfig.storyLeadDiscoveryCacheHours * 60 * 60 * 1000;

    if (!forceFresh && existsSync(cachePath)) {
      try {
        const cached = await readJsonFile<CachedDiscoveryQuery>(cachePath);
        if (Date.now() - new Date(cached.createdAt).getTime() <= maxAgeMs) {
          return {
            sources: cached.records ?? [],
            cacheHit: true,
            providerIds,
            remoteSearchCallCount: 0,
            youSearchCallCount: 0,
            cachePolicy: "allow-cache",
            usedCacheOnly: true
          };
        }
      } catch {
        // Ignore stale cache records.
      }
    }

    let records: LeadSourceCandidate[] = [];
    try {
      const maxResultsPerSearch = Math.max(1, Math.min(appConfig.discoveryMaxResultsPerSearch, 5));
      const recordsByKey = new Map<string, LeadSourceCandidate>();
      for (const queryVariant of discoveryQueryVariants(query)) {
        const url = `https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(queryVariant)}&mode=ArtList&maxrecords=${maxResultsPerSearch}&format=json&sort=DateDesc`;
        const payload = await this.fetchJsonWithTimeout<GdeltArticleResponse>(url);
        const articles = (payload.articles ?? []).slice(0, Math.min(2, maxResultsPerSearch));
        const nextRecords = (
          await Promise.all(
            articles.map(async (article) => {
              const sourcePageUrl = article.url ?? article.url_mobile;
              const rawTitle = article.title?.trim();
              if (!sourcePageUrl || !rawTitle) {
                return undefined;
              }

              try {
                const html = await this.fetchTextWithTimeout(sourcePageUrl);
                const narrativeSentences = this.extractHtmlNarrativeSentences(html, rawTitle);
                if (narrativeSentences.length < Math.max(2, appConfig.storyLeadMinNarrativeSentences)) {
                  return undefined;
                }

                const year = extractYear(article.seendate, rawTitle, narrativeSentences.join(" "));
                return {
                  provider: "gdelt",
                  providerRecordId: sourcePageUrl,
                  title: this.cleanDiscoveryTitle(rawTitle, narrativeSentences.join(" ")),
                  remoteUrl: article.socialimage,
                  thumbnailUrl: article.socialimage,
                  sourcePageUrl,
                  license: "Public web reporting discovered through GDELT",
                  rightsSummary: "Public reporting source. Review the linked article for reuse rights.",
                  attribution: article.domain,
                  query: queryVariant,
                  searchText: `${rawTitle}. ${narrativeSentences.join(" ")}`.trim(),
                  narrativeText: narrativeSentences.join(" "),
                  narrativeSentenceCount: narrativeSentences.length,
                  assetType: "document" as const,
                  evidenceClassification: "actual-case" as const,
                  providerPriority: 94,
                  year,
                  usableAsVisual: Boolean(article.socialimage),
                  rightsCleared: false,
                  leadSourceType: "news-article" as const,
                  mediaOnly: false,
                  summaryBuiltFrom: ["gdelt-article-title", "gdelt-linked-article", year ? "source-date" : undefined].filter(
                    (value): value is string => Boolean(value)
                  )
                } satisfies LeadSourceCandidate;
              } catch {
                return undefined;
              }
            })
          )
        ).filter((candidate): candidate is LeadSourceCandidate => Boolean(candidate));

        for (const record of nextRecords) {
          recordsByKey.set(`${record.sourcePageUrl}|${record.title}`, record);
        }
        if (recordsByKey.size >= maxResultsPerSearch) {
          break;
        }
      }
      records = [...recordsByKey.values()].slice(0, maxResultsPerSearch);
    } catch {
      records = [];
    }

    await ensureDir(appConfig.storyLeadDiscoveryCacheDir);
    await writeJsonFile(cachePath, {
      createdAt: new Date().toISOString(),
      query,
      providerIds,
      records
    } satisfies CachedDiscoveryQuery);

    return {
      sources: records,
      cacheHit: false,
      providerIds,
      remoteSearchCallCount: 0,
      youSearchCallCount: 0,
      cachePolicy: forceFresh ? "force-fresh" : "allow-cache",
      usedCacheOnly: false
    };
  }

  private async searchLocNarrativeQuery(query: string, category: string, forceFresh: boolean): Promise<DiscoveryQueryResult> {
    const providerIds: AssetCandidate["provider"][] = ["library-of-congress"];
    const cacheKey = sha1(`${STORY_LEAD_DISCOVERY_VERSION}|loc-chronicling|${category}|${query}`);
    const cachePath = path.join(appConfig.storyLeadDiscoveryCacheDir, `${sanitizeFilename(cacheKey)}.json`);
    const maxAgeMs = appConfig.storyLeadDiscoveryCacheHours * 60 * 60 * 1000;

    if (!forceFresh && existsSync(cachePath)) {
      try {
        const cached = await readJsonFile<CachedDiscoveryQuery>(cachePath);
        if (Date.now() - new Date(cached.createdAt).getTime() <= maxAgeMs) {
          return {
            sources: cached.records ?? [],
            cacheHit: true,
            providerIds,
            remoteSearchCallCount: 0,
            youSearchCallCount: 0,
            cachePolicy: "allow-cache",
            usedCacheOnly: true
          };
        }
      } catch {
        // Ignore stale or invalid cache files.
      }
    }

    let records: LeadSourceCandidate[] = [];
    try {
      const maxResultsPerSearch = Math.max(1, Math.min(appConfig.discoveryMaxResultsPerSearch, 6));
      const recordsByKey = new Map<string, LeadSourceCandidate>();
      for (const queryVariant of discoveryQueryVariants(query)) {
        const url = `https://www.loc.gov/collections/chronicling-america/?fo=json&c=${maxResultsPerSearch}&q=${encodeURIComponent(queryVariant)}`;
        const payload = await this.fetchJsonWithTimeout<LocCollectionSearchResponse>(url);
        const nextRecords = (payload.results ?? [])
          .map((result) => this.toLocLeadSourceCandidate(queryVariant, result))
          .filter((candidate): candidate is LeadSourceCandidate => Boolean(candidate));

        for (const record of nextRecords) {
          recordsByKey.set(`${record.sourcePageUrl}|${record.title}`, record);
        }
        if (recordsByKey.size >= maxResultsPerSearch) {
          break;
        }
      }
      records = [...recordsByKey.values()].slice(0, maxResultsPerSearch);
    } catch {
      records = await this.providers.searchLeadSources(
        discoveryQueryVariants(query),
        {
          lead: leadPlaceholder(query, category),
          storyTitle: query,
          tags: [category],
          sourceHints: [query]
        },
        {
          limitPerProvider: Math.max(1, Math.min(appConfig.discoveryMaxResultsPerSearch, 5)),
          providerIds
        }
      );
    }

    await ensureDir(appConfig.storyLeadDiscoveryCacheDir);
    await writeJsonFile(cachePath, {
      createdAt: new Date().toISOString(),
      query,
      providerIds,
      records
    } satisfies CachedDiscoveryQuery);

    return {
      sources: records,
      cacheHit: false,
      providerIds,
      remoteSearchCallCount: 0,
      youSearchCallCount: 0,
      cachePolicy: forceFresh ? "force-fresh" : "allow-cache",
      usedCacheOnly: false
    };
  }

  private async fetchJsonWithTimeout<T>(url: string): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), appConfig.providerSearchTimeoutMs);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: {
          "User-Agent": "DarkArchiveAutomator/0.1",
          Accept: "application/json"
        }
      });
      const contentType = response.headers.get("content-type") ?? "";
      if (!response.ok || !contentType.toLowerCase().includes("json")) {
        throw new Error(`Discovery fetch failed: ${response.status}`);
      }
      return (await response.json()) as T;
    } finally {
      clearTimeout(timer);
    }
  }

  private toLocLeadSourceCandidate(query: string, result: LocCollectionSearchRecord): LeadSourceCandidate | undefined {
    const rawTitle = result.title?.trim();
    const description = unique([...(result.description ?? []), ...(result.subject ?? []), ...(result.location ?? [])]).join(" ");
    const title = this.cleanDiscoveryTitle(rawTitle ?? query, description);
    const narrativeSentences = this.extractNarrativeSentences(description, title || rawTitle || query, 6);
    if (!rawTitle || !title || narrativeSentences.length < 1) {
      return undefined;
    }

    const searchText = unique([rawTitle, description, ...(result.partof ?? [])]).join(" ");
    const sourcePageUrl = result.url ?? result.id;
    if (!sourcePageUrl) {
      return undefined;
    }

    const imageUrl = result.image_url?.find((value) => /\.(jpe?g|png|jp2)/i.test(value)) ?? result.image_url?.[0];
    const year = extractYear(result.date, searchText);
    return {
      provider: "library-of-congress",
      providerRecordId: sourcePageUrl,
      title,
      remoteUrl: imageUrl,
      thumbnailUrl: imageUrl,
      sourcePageUrl,
      license: "Library of Congress chronicling search result",
      rightsSummary: "See Library of Congress item rights.",
      query,
      searchText,
      narrativeText: narrativeSentences.join(" "),
      narrativeSentenceCount: narrativeSentences.length,
      assetType: "newspaper",
      evidenceClassification: "actual-case",
      providerPriority: 98,
      year,
      usableAsVisual: Boolean(imageUrl),
      rightsCleared: true,
      leadSourceType: "newspaper-report",
      mediaOnly: false,
      summaryBuiltFrom: ["loc-chronicling-description", "source-title", year ? "source-date" : undefined].filter(
        (value): value is string => Boolean(value)
      )
    };
  }

  private async searchDiscoveryQuery(
    query: string,
    category: string,
    providerIds: AssetCandidate["provider"][],
    forceFresh: boolean
  ): Promise<DiscoveryQueryResult> {
    const normalizedProviderIds = [...providerIds].sort();
    const cacheKey = sha1(`${STORY_LEAD_DISCOVERY_VERSION}|${category}|${normalizedProviderIds.join(",")}|${query}`);
    const cachePath = path.join(appConfig.storyLeadDiscoveryCacheDir, `${sanitizeFilename(cacheKey)}.json`);
    const maxAgeMs = appConfig.storyLeadDiscoveryCacheHours * 60 * 60 * 1000;
    if (!forceFresh && existsSync(cachePath)) {
      try {
        const cached = await readJsonFile<CachedDiscoveryQuery>(cachePath);
        if (Date.now() - new Date(cached.createdAt).getTime() <= maxAgeMs) {
          return {
            sources: cached.records ?? (cached.assets ?? []).map((asset) => ({
              ...asset,
              leadSourceType: asset.assetType === "newspaper" ? "newspaper-report" : "archival-record",
              narrativeText: asset.searchText,
              narrativeSentenceCount: 0,
              mediaOnly: false,
              summaryBuiltFrom: asset.searchText ? ["provider-search-text", "source-title"] : ["source-title"]
            })),
            cacheHit: true,
            providerIds: normalizedProviderIds,
            remoteSearchCallCount: 0,
            youSearchCallCount: 0,
            cachePolicy: "allow-cache",
            usedCacheOnly: true
          };
        }
      } catch {
        // Ignore cache parse errors.
      }
    }

    const recordsByKey = new Map<string, LeadSourceCandidate>();
    let remoteSearchCallCount = 0;
    let youSearchCallCount = 0;
    for (const queryVariant of discoveryQueryVariants(query)) {
      remoteSearchCallCount += 1;
      if (normalizedProviderIds.includes("you")) {
        youSearchCallCount += 1;
      }
      const nextRecords = await this.providers.searchLeadSources(
        [queryVariant],
        {
          lead: leadPlaceholder(queryVariant, category),
          storyTitle: queryVariant,
          tags: [category],
          sourceHints: [queryVariant]
        },
        {
          limitPerProvider: Math.max(1, Math.min(appConfig.discoveryMaxResultsPerSearch, 5)),
          providerIds
        }
      );
      for (const record of nextRecords) {
        recordsByKey.set(`${record.provider}:${record.providerRecordId ?? record.sourcePageUrl}:${record.title}`, record);
      }
      if (recordsByKey.size >= appConfig.discoveryMaxResultsPerSearch) {
        break;
      }
    }
    const records = [...recordsByKey.values()].slice(0, appConfig.discoveryMaxResultsPerSearch);
    await ensureDir(appConfig.storyLeadDiscoveryCacheDir);
    await writeJsonFile(cachePath, {
      createdAt: new Date().toISOString(),
      query,
      providerIds: normalizedProviderIds,
      records
    } satisfies CachedDiscoveryQuery);
    return {
      sources: records,
      cacheHit: false,
      providerIds: normalizedProviderIds,
      remoteSearchCallCount,
      youSearchCallCount,
      cachePolicy: forceFresh ? "force-fresh" : "allow-cache",
      usedCacheOnly: false
    };
  }

  private minimumNarrativeSentenceThreshold(source: LeadSourceCandidate): number {
    switch (source.provider) {
      case "you":
      case "gdelt":
      case "library-of-congress":
      case "trove":
        return 2;
      case "nara":
      case "dvids":
      case "europeana":
        return 3;
      default:
        return Math.max(2, appConfig.storyLeadMinNarrativeSentences);
    }
  }

  private sourceAwareDedupeKeys(
    title: string,
    year: string | undefined,
    location: string | undefined,
    source: LeadSourceCandidate,
    entities: string[]
  ): Set<string> {
    const keys = new Set<string>([
      dedupeKeyForLead(title, year, location),
      titleFingerprint(title),
      year ? `${titleFingerprint(title)}|${year}` : undefined,
      year && location ? `${titleFingerprint(location)}|${year}` : undefined,
      source.providerRecordId ? `${source.provider}:${source.providerRecordId}` : undefined,
      source.sourcePageUrl ? `${source.provider}:${titleFingerprint(source.sourcePageUrl)}` : undefined
    ].filter((value): value is string => Boolean(value)));

    for (const entity of entities) {
      keys.add(`entity:${titleFingerprint(entity)}|${year ?? ""}`);
    }

    return keys;
  }

  private findMatchingDraft(
    drafts: Map<string, DiscoveryLeadDraft>,
    draft: DiscoveryLeadDraft
  ): DiscoveryLeadDraft | undefined {
    const direct = drafts.get(draft.id);
    if (direct) {
      return direct;
    }

    for (const existing of drafts.values()) {
      if ([...existing.dedupeKeys].some((key) => draft.dedupeKeys.has(key))) {
        return existing;
      }
    }

    return undefined;
  }

  private async attachSupportingOfficialTransportReferences(
    draft: DiscoveryLeadDraft,
    query: string,
    category: string
  ): Promise<DiscoveryLeadDraft> {
    const supportProviders: EvidenceProviderId[] = ["ntsb", "faa"];
    for (const providerId of supportProviders) {
      const probe = await this.providers.probeProvider(providerId, query, {
        lead: leadPlaceholder(query, category),
        storyTitle: draft.title,
        location: draft.location,
        era: draft.year,
        tags: [category, draft.category],
        sourceHints: [...draft.sourceQueryTerms]
      });
      if (probe.assets.length > 0) {
        this.appendSupportProbeToDraft(draft, probe, query);
      }
    }

    return draft;
  }

  private appendSupportProbeToDraft(draft: DiscoveryLeadDraft, probe: ProviderProbeResult, query: string): void {
    for (const asset of probe.assets.slice(0, 2)) {
      draft.providerIds.add(asset.provider);
      const supportSourceReference: SourceReference = {
        id: `${asset.provider}-${asset.providerRecordId ?? sha1(asset.sourcePageUrl)}`,
        type: asset.provider,
        title: asset.title,
        url: asset.sourcePageUrl,
        publisher: asset.provider,
        year: asset.year,
        notes: asset.searchText ?? query
      };
      if (!draft.sourceReferences.some((reference) => reference.id === supportSourceReference.id)) {
        draft.sourceReferences.push(supportSourceReference);
      }
      const supportAsset = this.toSampleAsset(
        {
          ...asset,
          leadSourceType: "official-record",
          narrativeText: "",
          narrativeSentenceCount: 0,
          mediaOnly: true,
          summaryBuiltFrom: ["provider-search-text", "source-title"]
        },
        {
          id: "transport-support",
          discoveryLane: "recent-cases",
          topicFamily: "transport-disaster",
          lane: draft.lane,
          category: draft.category,
          whyDisturbing: draft.whyDisturbing,
          whySelected: draft.whySelected,
          queries: [query],
          requiredTokens: [],
          incidentTokens: [],
          tags: [],
          musicMood: "mystery-investigation",
          sourceHints: []
        },
        draft.title,
        asset.year
      );
      if (!draft.sampleAssets.some((entry) => entry.sourceUrl === supportAsset.sourceUrl)) {
        draft.sampleAssets.push(supportAsset);
      }
    }

    draft.officialReportCount += probe.assets.filter((asset) => asset.assetType === "official-report").length;
    draft.documentAssetCount += probe.assets.filter((asset) => ["official-report", "document", "report-page"].includes(asset.assetType)).length;
    draft.documentationStrengthScore = clamp(draft.documentationStrengthScore + probe.assets.length * 6);
    draft.sourceRichnessScore = clamp(draft.sourceRichnessScore + probe.assets.length * 4);
    draft.evidenceBundleStrength = clamp(draft.evidenceBundleStrength + probe.assets.length * 5);
  }

  private buildDiscoveryLeadDraft(
    collector: DiscoveryCollector,
    recipe: DiscoveryRecipe,
    query: string,
    source: LeadSourceCandidate
  ): DiscoveryDraftResult {
    const title = this.cleanDiscoveryTitle(source.title, source.narrativeText ?? source.searchText);
    const titleText = normalizeText(title);
    const metadata = this.discoveryMetadataText(source);
    const metadataText = normalizeText(metadata);
    const sourceNarrativeFloor = this.minimumNarrativeSentenceThreshold(source);
    const requiredMatches = countPhraseMatches(metadataText, recipe.requiredTokens);
    const titleRequiredMatches = countPhraseMatches(titleText, recipe.requiredTokens);
    const incidentMatches = countPhraseMatches(metadataText, recipe.incidentTokens);
    const titleIncidentMatches = countPhraseMatches(titleText, recipe.incidentTokens);
    const queryTokenMatches = tokenize(query).filter((token) => hasNormalizedPhrase(metadataText, token)).length;
    const longCaptionLikeTitle = title.length > 160 || (title.match(/,/g)?.length ?? 0) >= 4;
    const titleLooksFileLike = filenameLikePattern.test(source.title) || /\b\d{4,}\b/.test(title) || /[_-]/.test(source.title);
    const listLikeTitle = /^list of /i.test(title) || /^index of /i.test(title);
    const narrativeCollector =
      source.leadSourceType === "newspaper-report" ||
      source.leadSourceType === "news-article" ||
      source.provider === "you" ||
      source.provider === "gdelt" ||
      source.provider === "library-of-congress" ||
      source.provider === "trove";
    const selfPromotionalSource =
      /\b(email:|podcast|youtube|my books|my bio|mini-bio|hotline|halo paranormal|jazmaonline|lulu\.com|spotlight\/)\b/i.test(
        source.narrativeText ?? source.searchText ?? ""
      );
    const fictionalSource = fictionalLeadPattern.test(source.narrativeText ?? source.searchText ?? "") || fictionalLeadPattern.test(title);
    const extractedLocation = this.extractLocation(title, metadata, query);
    const peopleEntities = extractEventEntities(title, source.narrativeText, source.searchText);
    const genericConceptTitle =
      this.isGenericOverviewLead(title, source.narrativeText ?? source.searchText ?? "", extractedLocation, peopleEntities.length) &&
      !extractYear(title, source.narrativeText, source.searchText) &&
      !extractedLocation;
    const genericHauntedPlaceTitle = /^(haunted|ghostly|mysterious|strange)\s+[a-z][a-z\s'-]+$/i.test(title);
    const strongSignal =
      (requiredMatches >= 2 && incidentMatches >= 1) ||
      (titleRequiredMatches >= 1 && titleIncidentMatches >= 1) ||
      (incidentMatches >= 2 && (requiredMatches >= 1 || titleRequiredMatches >= 1)) ||
      (queryTokenMatches >= 3 && incidentMatches >= 1) ||
      (narrativeCollector && (source.narrativeSentenceCount ?? 0) >= Math.max(3, sourceNarrativeFloor) && requiredMatches >= 1 && incidentMatches >= 1) ||
      (narrativeCollector && (source.narrativeSentenceCount ?? 0) >= sourceNarrativeFloor && titleRequiredMatches >= 1) ||
      (narrativeCollector && (source.narrativeSentenceCount ?? 0) >= 4 && queryTokenMatches >= 1);
    if (
      !title ||
      title.length < 8 ||
      listLikeTitle ||
      fictionalSource ||
      genericConceptTitle ||
      selfPromotionalSource ||
      noisyLeadPattern.test(title) ||
      genericLeadPattern.test(title) ||
      compilationPattern.test(title) ||
      this.isTechnicalDocumentLead(title, source.narrativeText ?? source.searchText ?? "", source.sourcePageUrl) ||
      this.isMultiCaseRoundupLead(title, source.narrativeText ?? source.searchText ?? "", extractedLocation, peopleEntities.length)
    ) {
      return { rejectionReason: !title || title.length < 8 ? "missing-title" : "non-story" };
    }

    if (genericHauntedPlaceTitle && !(source.narrativeSentenceCount && source.narrativeSentenceCount >= 4 && incidentMatches >= 2)) {
      return { rejectionReason: "non-story" };
    }

    if (longCaptionLikeTitle || (!strongSignal && !(titleLooksFileLike && incidentMatches >= 1 && queryTokenMatches >= 2))) {
      return { rejectionReason: "caption-only" };
    }

    if (source.mediaOnly || (source.narrativeSentenceCount ?? 0) < sourceNarrativeFloor) {
      return { rejectionReason: "caption-only" };
    }

    const year = this.deriveIncidentDate(source, query, recipe.discoveryLane ?? collector.lane);
    const location = extractedLocation;
    const sourceDomain = this.sourceDomainFromUrl(source.sourcePageUrl);
    const sourcePublicationDate = extractYear(source.year, source.title);
    const sourceReference: SourceReference = {
      id: `${source.provider}-${source.providerRecordId ?? sha1(source.sourcePageUrl)}`,
      type: source.provider,
      title: source.title,
      url: source.sourcePageUrl,
      publisher: source.provider,
      year: sourcePublicationDate ?? year,
      notes: source.narrativeText ?? source.searchText ?? query
    };
    const sampleAsset = this.toSampleAsset(source, recipe, title, year);
    const lead: StoryLead = {
      canonicalTitle: title,
      aliases: Array.from(new Set([title, source.title, query, ...peopleEntities])).slice(0, 8),
      year,
      location,
      peopleEntities,
      category: recipe.category,
      sourceProvider: source.provider,
      sourceReference: source.sourcePageUrl,
      initialEvidenceIndicators: Array.from(
        new Set([query, source.assetType, source.narrativeText, source.searchText].filter(Boolean) as string[])
      ).slice(0, 6)
    };
    const storySeed = this.buildSyntheticStorySeed(recipe, title, year, location, lead, sourceReference, sampleAsset);
    const sourceFingerprint = sha1(`${source.provider}:${source.providerRecordId ?? source.sourcePageUrl}:${titleFingerprint(title)}`);
    const documentationStrengthScore = clamp(
      34 +
        (source.provider === "nara" || source.provider === "library-of-congress" || source.provider === "ntsb" || source.provider === "faa" ? 18 : 0) +
        (sampleAsset.assetType === "official-report" ? 16 : 0) +
        (sampleAsset.assetType === "newspaper" ? 12 : 0) +
        (sampleAsset.rightsCleared ? 6 : 0)
    );
    const realVisualAvailabilityScore = clamp(
      30 +
        (sampleAsset.usableAsVisual ? 18 : 0) +
        (sampleAsset.classification === "actual-case" ? 16 : 0) +
        (sampleAsset.classification === "actual-location" ? 10 : 0) +
        ((sampleAsset.thumbnailUrl || sampleAsset.remoteUrl) ? 8 : 0)
    );
    const sourceRichnessScore = clamp(28 + (sampleAsset.rightsCleared ? 10 : 0) + (source.narrativeText ? 8 : 0) + (year ? 6 : 0));
    const caseSpecificityScore = clamp(34 + tokenize(title).length * 5 + (year ? 6 : 0) + (location ? 6 : 0));
    const actualCaseImageCount = sampleAsset.usableAsVisual && sampleAsset.classification === "actual-case" ? 1 : 0;
    const documentAssetCount = ["document", "official-report", "report-page", "archival-scan"].includes(sampleAsset.assetType) ? 1 : 0;
    const newspaperAssetCount = sampleAsset.assetType === "newspaper" ? 1 : 0;
    const officialReportCount = sampleAsset.assetType === "official-report" ? 1 : 0;
    const rightsClearedAssetCount = sampleAsset.rightsCleared ? 1 : 0;
    const leadNarrative = this.buildLeadNarrative(recipe, title, year, location, sampleAsset, source);
    const channelFit = this.evaluateChannelFit(recipe, source, leadNarrative, year, title, location);
    if (
      leadNarrative.evidenceSnippets.length < 2 ||
      leadNarrative.summaryQualityScore < appConfig.storyLeadMinSummaryQuality ||
      leadNarrative.narrativeSentenceCount < sourceNarrativeFloor ||
      this.isCaptionStyleLeadTitle(title, metadata, recipe)
    ) {
      return {
        rejectionReason:
          leadNarrative.evidenceSnippets.length < 2 ||
          leadNarrative.narrativeSentenceCount < sourceNarrativeFloor ||
          this.isCaptionStyleLeadTitle(title, metadata, recipe)
            ? "caption-only"
            : "thin-summary"
      };
    }
    if (
      this.looksLikePromotionalWrapperSource(source, title, sourceDomain) &&
      !this.hasGroundedStoryEvidence(leadNarrative.evidenceSnippets, location, year)
    ) {
      return { rejectionReason: "off-theme" };
    }
    if (this.isRecentNewsWrapperLead(source.narrativeText ?? source.searchText ?? "", sourcePublicationDate, recipe.discoveryLane ?? collector.lane)) {
      return { rejectionReason: "too-recent" };
    }
    if (!channelFit.passed) {
      return { rejectionReason: channelFit.rejectedReason ?? "off-theme" };
    }

    const dedupeKeys = this.sourceAwareDedupeKeys(title, year, location, source, peopleEntities);
    const confidenceScore = clamp(Math.round(leadNarrative.summaryQualityScore * 0.55 + channelFit.score * 0.45));
    const normalizedLocationKey = location ? titleFingerprint(location) : undefined;
    const entityFingerprints = Array.from(new Set(peopleEntities.map((entity) => titleFingerprint(entity)).filter(Boolean)));
    const canonicalEventKey = [titleFingerprint(title), year ?? sourcePublicationDate, normalizedLocationKey ?? entityFingerprints[0]]
      .filter(Boolean)
      .join("|");
    const leadFamilyId = `family-${sha1(
      [titleFingerprint(title), year ?? "", normalizedLocationKey ?? "", entityFingerprints.slice(0, 3).join("|")].join("|")
    ).slice(0, 16)}`;
    const researchDepth: StoryLeadResearchDepth =
      source.summaryBuiltFrom?.some((value) => value.includes("deep-page"))
        ? "verified-page"
        : source.provider === "trove" || source.provider === "library-of-congress"
          ? "verified-record"
          : "snippet-only";
    const researchedAt = new Date().toISOString();

    return {
      draft: {
        id: `lead-${sha1(dedupeKeyForLead(title, year, location)).slice(0, 16)}`,
        collectorId: collector.id,
        collectorName: collector.label,
        discoveryLane: recipe.discoveryLane ?? collector.lane,
        topicFamily: recipe.topicFamily,
        title,
        lane: recipe.lane,
        category: recipe.category,
        year,
        location,
        incidentDate: year,
        sourcePublicationDate: sourcePublicationDate ?? source.year,
        publicationYear: sourcePublicationDate ?? source.year,
        sourceDomain,
        normalizedLocationKey,
        entityFingerprints,
        canonicalStoryKey: dedupeKeyForLead(title, year, location),
        canonicalEventKey,
        leadFamilyId,
        sourceFingerprint,
        leadSourceType: source.leadSourceType,
        bankState: "researched",
        researchDepth,
        summary: leadNarrative.leadSummary,
        leadSummary: leadNarrative.leadSummary,
        coreIncident: leadNarrative.coreIncident,
        scaryHook: leadNarrative.scaryHook,
        whyItSticks: leadNarrative.whyItSticks,
        summaryQualityScore: leadNarrative.summaryQualityScore,
        narrativeSentenceCount: leadNarrative.narrativeSentenceCount,
        summaryBuiltFrom: source.summaryBuiltFrom ?? ["provider-search-text", "source-title"],
        mediaOnly: Boolean(source.mediaOnly),
        storyQualityGatePassed: true,
        researchedAt,
        deepVerificationFetchedAt: researchDepth === "verified-page" ? researchedAt : undefined,
        deepVerificationSourceUrl: researchDepth === "verified-page" ? source.sourcePageUrl : undefined,
        deepVerificationSnippetCount: researchDepth === "verified-page" ? leadNarrative.evidenceSnippets.length : undefined,
        deepVerificationScore: researchDepth === "verified-page" ? leadNarrative.summaryQualityScore : undefined,
        confidenceScore,
        evidenceSnippets: leadNarrative.evidenceSnippets,
        channelFitScore: channelFit.score,
        channelFitSignals: channelFit.signals,
        passReasons: channelFit.passReasons,
        whyDisturbing: leadNarrative.scaryHook,
        whySelected: recipe.whySelected,
        providerIds: new Set([source.provider]),
        sourceReferences: [sourceReference],
        sampleAssets: [sampleAsset],
        documentationStrengthScore,
        realVisualAvailabilityScore,
        sourceRichnessScore,
        caseSpecificityScore,
        evidenceBundleStrength: clamp(
          documentationStrengthScore * 0.3 +
            realVisualAvailabilityScore * 0.3 +
            sourceRichnessScore * 0.18 +
            caseSpecificityScore * 0.18 +
            actualCaseImageCount * 8 +
            leadNarrative.summaryQualityScore * 0.16 +
            channelFit.score * 0.12
        ),
        actualCaseImageCount,
        documentAssetCount,
        newspaperAssetCount,
        officialReportCount,
        rightsClearedAssetCount,
        actualCaseCoverageRatio: actualCaseImageCount ? 1 : 0,
        dedupeKeys,
        sourceQueryTerms: new Set([query]),
        lead,
        storySeed,
        rejectedReason: undefined
      }
    };
  }

  private mergeDraft(target: DiscoveryLeadDraft, incoming: DiscoveryLeadDraft): void {
    incoming.providerIds.forEach((provider) => target.providerIds.add(provider));
    incoming.dedupeKeys.forEach((key) => target.dedupeKeys.add(key));
    incoming.sourceReferences.forEach((reference) => {
      if (!target.sourceReferences.some((entry) => entry.url === reference.url)) {
        target.sourceReferences.push(reference);
      }
    });
    incoming.sampleAssets.forEach((asset) => {
      if (!target.sampleAssets.some((entry) => entry.sourceUrl === asset.sourceUrl)) {
        target.sampleAssets.push(asset);
      }
    });
    incoming.sourceQueryTerms.forEach((term) => target.sourceQueryTerms.add(term));
    target.documentationStrengthScore = clamp(Math.max(target.documentationStrengthScore, incoming.documentationStrengthScore) + 4);
    target.realVisualAvailabilityScore = clamp(Math.max(target.realVisualAvailabilityScore, incoming.realVisualAvailabilityScore) + 3);
    target.sourceRichnessScore = clamp(target.sourceRichnessScore + 6);
    target.caseSpecificityScore = clamp(Math.max(target.caseSpecificityScore, incoming.caseSpecificityScore));
    target.actualCaseImageCount += incoming.actualCaseImageCount;
    target.documentAssetCount += incoming.documentAssetCount;
    target.newspaperAssetCount += incoming.newspaperAssetCount;
    target.officialReportCount += incoming.officialReportCount;
    target.rightsClearedAssetCount += incoming.rightsClearedAssetCount;
    target.actualCaseCoverageRatio = Number(
      (target.actualCaseImageCount / Math.max(1, target.sampleAssets.filter((asset) => asset.usableAsVisual).length)).toFixed(2)
    );
    target.evidenceBundleStrength = clamp(
      target.documentationStrengthScore * 0.28 +
        target.realVisualAvailabilityScore * 0.28 +
        target.sourceRichnessScore * 0.18 +
        target.caseSpecificityScore * 0.18 +
        target.actualCaseImageCount * 8 +
        target.sourceReferences.length * 2
    );
    target.summary = target.summary.length >= incoming.summary.length ? target.summary : incoming.summary;
    target.leadSummary = target.leadSummary.length >= incoming.leadSummary.length ? target.leadSummary : incoming.leadSummary;
    target.coreIncident = target.coreIncident.length >= incoming.coreIncident.length ? target.coreIncident : incoming.coreIncident;
    target.scaryHook = target.scaryHook.length >= incoming.scaryHook.length ? target.scaryHook : incoming.scaryHook;
    target.whyItSticks = target.whyItSticks.length >= incoming.whyItSticks.length ? target.whyItSticks : incoming.whyItSticks;
    target.summaryQualityScore = Math.max(target.summaryQualityScore, incoming.summaryQualityScore);
    target.narrativeSentenceCount = Math.max(target.narrativeSentenceCount, incoming.narrativeSentenceCount);
    target.confidenceScore = Math.max(target.confidenceScore, incoming.confidenceScore);
    target.evidenceSnippets = uniqueSentences([...(target.evidenceSnippets ?? []), ...(incoming.evidenceSnippets ?? [])]).slice(0, 3);
    target.channelFitScore = Math.max(target.channelFitScore, incoming.channelFitScore);
    target.channelFitSignals = Array.from(new Set([...(target.channelFitSignals ?? []), ...(incoming.channelFitSignals ?? [])]));
    target.passReasons = Array.from(new Set([...(target.passReasons ?? []), ...(incoming.passReasons ?? [])]));
    if (incoming.year && (!target.year || this.recencyBiasForLead(incoming.year, incoming.discoveryLane) < this.recencyBiasForLead(target.year, target.discoveryLane))) {
      target.year = incoming.year;
      target.incidentDate = incoming.incidentDate;
      target.lead.year = incoming.year;
      target.storySeed.era = incoming.storySeed.era;
    }
    target.sourcePublicationDate = target.sourcePublicationDate ?? incoming.sourcePublicationDate;
    target.sourceDomain = target.sourceDomain ?? incoming.sourceDomain;
    target.summaryBuiltFrom = Array.from(new Set([...(target.summaryBuiltFrom ?? []), ...(incoming.summaryBuiltFrom ?? [])]));
    target.mediaOnly = target.mediaOnly && incoming.mediaOnly;
    target.storyQualityGatePassed = target.storyQualityGatePassed || incoming.storyQualityGatePassed;
    target.rejectedReason = undefined;
  }

  private draftScore(draft: DiscoveryLeadDraft): number {
    return draft.evidenceBundleStrength + draft.documentationStrengthScore + draft.realVisualAvailabilityScore + draft.caseSpecificityScore;
  }

  private finalizeDraft(draft: DiscoveryLeadDraft): StoryLeadRecord {
    const now = new Date().toISOString();
    const sampleAssets = [...draft.sampleAssets]
      .sort((left, right) => right.relevanceScore - left.relevanceScore || right.providerPriority - left.providerPriority)
      .slice(0, appConfig.storyLeadPreviewAssetCount);

    return {
      id: draft.id,
      canonicalStoryKey: draft.canonicalStoryKey,
      canonicalEventKey: draft.canonicalEventKey,
      leadFamilyId: draft.leadFamilyId,
      sourceFingerprint: draft.sourceFingerprint,
      status: "unseen",
      bankState: draft.bankState,
      discoveryOrigin: "provider-native",
      discoveryLane: draft.discoveryLane,
      collectorId: draft.collectorId,
      collectorName: draft.collectorName,
      collectorSource: draft.collectorName,
      leadSourceType: draft.leadSourceType,
      topicFamily: draft.topicFamily,
      discoveredAt: now,
      updatedAt: now,
      researchedAt: draft.researchedAt ?? now,
      surfacedCount: 0,
      researchDepth: draft.researchDepth,
      deepVerificationFetchedAt: draft.deepVerificationFetchedAt,
      deepVerificationSourceUrl: draft.deepVerificationSourceUrl,
      deepVerificationSnippetCount: draft.deepVerificationSnippetCount,
      deepVerificationScore: draft.deepVerificationScore,
      lane: draft.lane,
      category: draft.category,
      title: draft.title,
      summary: draft.summary,
      leadSummary: draft.leadSummary,
      coreIncident: draft.coreIncident,
      scaryHook: draft.scaryHook,
      whyItSticks: draft.whyItSticks,
      incidentDate: draft.incidentDate,
      sourcePublicationDate: draft.sourcePublicationDate,
      publicationYear: draft.publicationYear,
      sourceDomain: draft.sourceDomain,
      normalizedLocationKey: draft.normalizedLocationKey,
      entityFingerprints: draft.entityFingerprints,
      summaryQualityScore: draft.summaryQualityScore,
      narrativeSentenceCount: draft.narrativeSentenceCount,
      summaryBuiltFrom: draft.summaryBuiltFrom,
      mediaOnly: draft.mediaOnly,
      storyQualityGatePassed: draft.storyQualityGatePassed,
      confidenceScore: draft.confidenceScore,
      evidenceSnippets: draft.evidenceSnippets,
      channelFitScore: draft.channelFitScore,
      channelFitSignals: draft.channelFitSignals,
      passReasons: draft.passReasons,
      rejectedReason: draft.rejectedReason,
      whyDisturbing: draft.whyDisturbing,
      whySelected: Array.from(new Set([...draft.whySelected, `Found ${draft.sourceReferences.length} provider-backed source reference${draft.sourceReferences.length === 1 ? "" : "s"}.`])).slice(0, 5),
      documentationSummary: `${draft.sourceReferences.length} provider-backed source reference${draft.sourceReferences.length === 1 ? "" : "s"} across ${draft.providerIds.size} provider${draft.providerIds.size === 1 ? "" : "s"}.`,
      realAssetSummary: `${draft.actualCaseImageCount} actual-case visual${draft.actualCaseImageCount === 1 ? "" : "s"}, ${draft.documentAssetCount} document/report asset${draft.documentAssetCount === 1 ? "" : "s"}, ${sampleAssets.length} sample asset${sampleAssets.length === 1 ? "" : "s"} ready for quick review.`,
      providerMatchCount: draft.sourceReferences.length,
      actualCaseImageCount: draft.actualCaseImageCount,
      documentAssetCount: draft.documentAssetCount,
      newspaperAssetCount: draft.newspaperAssetCount,
      officialReportCount: draft.officialReportCount,
      sourceDiversityCount: draft.providerIds.size,
      rightsClearedAssetCount: draft.rightsClearedAssetCount,
      evidenceBundleStrength: draft.evidenceBundleStrength,
      actualCaseCoverageRatio: draft.actualCaseCoverageRatio,
      documentationStrengthScore: draft.documentationStrengthScore,
      realVisualAvailabilityScore: draft.realVisualAvailabilityScore,
      sourceRichnessScore: draft.sourceRichnessScore,
      caseSpecificityScore: draft.caseSpecificityScore,
      providerIds: [...draft.providerIds],
      sourceReferences: draft.sourceReferences.slice(0, 8),
      sampleAssets,
      dedupeKeys: Array.from(new Set([draft.canonicalStoryKey, draft.sourceFingerprint, titleFingerprint(draft.title), ...draft.dedupeKeys])),
      sourceQueryTerms: [...draft.sourceQueryTerms].slice(0, 8),
      lead: draft.lead,
      storySeed: {
        ...draft.storySeed,
        sourceList: draft.sourceReferences.slice(0, 8)
      }
    };
  }

  private findExistingDiscoveryLeadMatch(existingLeads: StoryLeadRecord[], incoming: StoryLeadRecord): StoryLeadRecord | undefined {
    return existingLeads.find(
      (lead) =>
        (lead.leadFamilyId && incoming.leadFamilyId && lead.leadFamilyId === incoming.leadFamilyId) ||
        (lead.canonicalEventKey && incoming.canonicalEventKey && lead.canonicalEventKey === incoming.canonicalEventKey) ||
        lead.canonicalStoryKey === incoming.canonicalStoryKey ||
        lead.sourceFingerprint === incoming.sourceFingerprint ||
        Boolean(
          lead.normalizedLocationKey &&
            incoming.normalizedLocationKey &&
            lead.normalizedLocationKey === incoming.normalizedLocationKey &&
            lead.incidentDate &&
            incoming.incidentDate &&
            lead.incidentDate.slice(0, 4) === incoming.incidentDate.slice(0, 4) &&
            lead.entityFingerprints?.some((fingerprint) => incoming.entityFingerprints?.includes(fingerprint))
        ) ||
        incoming.dedupeKeys.some(
          (key) => lead.dedupeKeys.includes(key) || lead.canonicalStoryKey === key || lead.sourceFingerprint === key
        )
    );
  }

  private refreshExistingLeadFromDiscovery(existing: StoryLeadRecord, incoming: StoryLeadRecord): StoryLeadRecord {
    const now = new Date().toISOString();
    const restoredStatus = existing.status === "hidden" ? "unseen" : existing.status;
    return {
      ...existing,
      ...incoming,
      id: existing.id,
      status: restoredStatus,
      bankState:
        restoredStatus === "surfaced"
          ? "surfaced"
          : restoredStatus === "approved"
            ? "approved"
            : restoredStatus === "generated"
              ? "generated"
              : restoredStatus === "rejected"
                ? "rejected"
                : restoredStatus === "archived"
                  ? "archived"
                  : "researched",
      discoveredAt: existing.discoveredAt ?? incoming.discoveredAt,
      updatedAt: now,
      researchedAt: incoming.researchedAt ?? existing.researchedAt ?? now,
      surfacedAt: restoredStatus === "surfaced" ? existing.surfacedAt ?? incoming.surfacedAt : existing.surfacedAt,
      surfacedRank: restoredStatus === "surfaced" ? existing.surfacedRank : undefined,
      surfacedCount: existing.surfacedCount,
      hiddenAt: restoredStatus === "hidden" ? existing.hiddenAt : undefined,
      rejectedReason: restoredStatus === "hidden" ? existing.rejectedReason : undefined,
      upgradedFromLeadId: existing.upgradedFromLeadId,
      supersededByLeadId: undefined
    };
  }

  private async readProviderHealth(spec: {
    id: EvidenceProviderId;
    role: DiscoveryProviderHealthStatus["role"];
    probeQuery: string;
    category: string;
  }): Promise<DiscoveryProviderHealthStatus> {
    const now = Date.now();
    const cached = this.discoveryProviderHealthCache.get(spec.id);
    if (cached && now - cached.checkedAtMs <= DISCOVERY_PROVIDER_HEALTH_TTL_MS) {
      return cached.status;
    }

    const checkedAt = new Date().toISOString();

    if (spec.id === "gdelt") {
      try {
        const result = await this.searchGdeltNarrativeQuery(spec.probeQuery, spec.category);
        const status: DiscoveryProviderHealthStatus = {
          enabled: true,
          ready: true,
          configured: true,
          authConfigured: false,
          authMode: "none",
          role: spec.role,
          reachable: true,
          usableForStoryDiscovery: result.sources.length > 0,
          probeQuery: spec.probeQuery,
          resultCount: result.sources.length,
          usableResultCount: result.sources.length,
          narrativeResultCount: result.sources.filter((source) => (source.narrativeSentenceCount ?? 0) > 0).length,
          lastCheckedAt: checkedAt,
          note:
            result.sources.length > 0
              ? "Public recent-incident feed returned narrative-capable articles in the last probe."
              : "Public feed was reachable, but the last probe did not return strong recent incident articles."
        };
        this.discoveryProviderHealthCache.set(spec.id, { checkedAtMs: now, status });
        return status;
      } catch (error) {
        const status: DiscoveryProviderHealthStatus = {
          enabled: true,
          ready: true,
          configured: true,
          authConfigured: false,
          authMode: "none",
          role: spec.role,
          reachable: false,
          usableForStoryDiscovery: false,
          probeQuery: spec.probeQuery,
          resultCount: 0,
          usableResultCount: 0,
          narrativeResultCount: 0,
          lastCheckedAt: checkedAt,
          lastError: error instanceof Error ? error.message : "Unknown GDELT probe error.",
          note: "Public recent-incident feed probe failed."
        };
        this.discoveryProviderHealthCache.set(spec.id, { checkedAtMs: now, status });
        return status;
      }
    }

    const probe = await this.providers.probeProvider(spec.id, spec.probeQuery, {
      lead: leadPlaceholder(spec.probeQuery, spec.category),
      storyTitle: spec.probeQuery,
      tags: [spec.category],
      sourceHints: [spec.probeQuery]
    });
    const narrativeResultCount = probe.leadSources.filter((source) => (source.narrativeSentenceCount ?? 0) > 0).length;
    const collectorUsable = spec.role === "collector-grade" && probe.availability.ready && probe.leadSources.length > 0;
    const disabled = !probe.availability.enabled;
    const missingConfig = probe.availability.enabled && !probe.availability.configured;
    const notReady = probe.availability.enabled && probe.availability.configured && !probe.availability.ready;
    const note =
      disabled
        ? "Disabled in the current config profile."
        : missingConfig
          ? "Enabled in config, but the required key or auth details are missing."
          : notReady
            ? "Configured, but not ready for live probing in this environment."
            : probe.error
        ? `Probe failed: ${probe.error}`
        : spec.role === "collector-grade"
          ? probe.leadSources.length > 0
            ? "Collector-grade probe returned narrative-capable records."
            : "Configured and reachable, but the last probe did not return collector-grade story records."
          : spec.role === "collector-support"
            ? probe.assets.length > 0
              ? "Reachable as an official support/reference source, but not strong enough to drive surfaced story leads by itself."
              : "Configured support source did not return a useful official reference for the last probe."
            : probe.assets.length > 0
              ? "Reachable as enrichment, but not trusted as a primary surfaced lead source."
              : "Configured, but the last probe returned no useful enrichment records.";
    const status: DiscoveryProviderHealthStatus = {
      ...probe.availability,
      role: spec.role,
      reachable: disabled || missingConfig || notReady || probe.error ? false : probe.availability.ready,
      usableForStoryDiscovery: collectorUsable,
      probeQuery: spec.probeQuery,
      resultCount: probe.assets.length,
      usableResultCount: probe.leadSources.length,
      narrativeResultCount,
      lastCheckedAt: checkedAt,
      lastError: probe.error,
      note
    };
    this.discoveryProviderHealthCache.set(spec.id, { checkedAtMs: now, status });
    return status;
  }

  private buildStatus(leads: StoryLeadRecord[], meta: StoryLeadQueueMeta): StoryLeadDiscoveryStatus {
    const latestDiscoveredAt =
      [...leads]
        .sort((left, right) => right.discoveredAt.localeCompare(left.discoveredAt))[0]
        ?.discoveredAt;
    const latestSurfacedAt =
      [...leads]
        .filter((lead) => lead.surfacedAt)
        .sort((left, right) => (right.surfacedAt ?? "").localeCompare(left.surfacedAt ?? ""))[0]
        ?.surfacedAt;

    const usageTotals = this.buildUsageTotals(meta);

    return {
      discoveryVersion: STORY_LEAD_DISCOVERY_VERSION,
      latestDiscoveredAt,
      latestSurfacedAt,
      lastRawLeadCount: meta.lastFindRawCount ?? 0,
      surfacedCount: leads.filter((lead) => lead.status === "surfaced").length,
      approvedCount: leads.filter((lead) => lead.status === "approved").length,
      generatedCount: leads.filter((lead) => lead.status === "generated").length,
      rejectedCount: leads.filter((lead) => lead.status === "rejected").length,
      archivedCount: leads.filter((lead) => lead.status === "archived").length,
      hiddenCount: leads.filter((lead) => lead.status === "hidden").length,
      totalCount: leads.length,
      unseenCount: leads.filter((lead) => lead.status === "unseen").length,
      discoveredCount: leads.filter((lead) => lead.bankState === "discovered").length,
      researchedCount: leads.filter((lead) => lead.bankState === "researched").length,
      reviewedCount: leads.filter((lead) => lead.bankState === "reviewed").length,
      duplicateCount: leads.filter((lead) => lead.bankState === "duplicate").length,
      staleCount: leads.filter((lead) => lead.bankState === "stale").length,
      weakCount: leads.filter((lead) => lead.bankState === "weak").length,
      supersededCount: leads.filter((lead) => lead.bankState === "superseded").length,
      bankedStrongUnsurfacedCount: leads.filter(
        (lead) =>
          lead.status === "unseen" &&
          this.isDiscoveryOriginAllowedForSurfacing(lead) &&
          !this.isWeakLeadForSurfacing(lead)
      ).length,
      surfacedTargetCount: appConfig.storyLeadSurfacedTargetCount,
      lastAction: meta.lastAction,
      lastActionType: meta.lastActionType,
      lastActionAt: meta.lastActionAt,
      lastActionSummary: meta.lastActionSummary,
      lastActionDetails: meta.lastActionDetails,
      lastFindAt: meta.lastFindAt,
      lastFindRawCount: meta.lastFindRawCount,
      lastFindNewCount: meta.lastFindNewCount,
      lastFindQueryCount: meta.lastFindQueryCount,
      lastFindAcceptedProviderNativeCount: meta.lastFindAcceptedProviderNativeCount,
      lastFindWeakRejectedCount: meta.lastFindWeakRejectedCount,
      lastFindDuplicateRejectedCount: meta.lastFindDuplicateRejectedCount,
      lastFindCacheHitCount: meta.lastFindCacheHitCount,
      lastFindTriageRejectedCount: meta.lastFindTriageRejectedCount,
      lastFindDeepVerificationRejectedCount: meta.lastFindDeepVerificationRejectedCount,
      lastFindResultsInspectedCount: meta.lastFindResultsInspectedCount,
      lastFindNarrativeCandidateCount: meta.lastFindNarrativeCandidateCount,
      lastFindOffThemeRejectedCount: meta.lastFindOffThemeRejectedCount,
      lastFindTooRecentRejectedCount: meta.lastFindTooRecentRejectedCount,
      lastFindTooRoutineRejectedCount: meta.lastFindTooRoutineRejectedCount,
      lastFindStopReason: meta.lastFindStopReason,
      lastFindQueryPacks: meta.lastFindQueryPacks,
      lastFindSearchCallBudget: meta.lastFindSearchCallBudget,
      lastFindResultsPerSearch: meta.lastFindResultsPerSearch,
      lastFindStrongCandidateTarget: meta.lastFindStrongCandidateTarget,
      lastFindCachePolicy: meta.lastFindCachePolicy,
      lastFindRemoteSearchCallCount: meta.lastFindRemoteSearchCallCount,
      lastFindYouSearchCallCount: meta.lastFindYouSearchCallCount,
      lastFindDeepFetchCount: meta.lastFindDeepFetchCount,
      lastFindEstimatedSearchCostUsd: meta.lastFindEstimatedSearchCostUsd,
      lastFindUsedCacheOnly: meta.lastFindUsedCacheOnly,
      lastFindExecutionMode: meta.lastFindExecutionMode,
      lastTopUpAt: meta.lastTopUpAt,
      lastTopUpAddedCount: meta.lastTopUpAddedCount,
      lastTopUpReplacedCount: meta.lastTopUpReplacedCount,
      lastTopUpSkippedReason: meta.lastTopUpSkippedReason,
      lastRefreshAt: meta.lastRefreshAt,
      lastRefreshChangedCount: meta.lastRefreshChangedCount,
      lastHiddenWeakCount: meta.lastHiddenWeakCount,
      searchUsageSessionStartedAt: usageTotals.sessionStartedAt,
      sessionRemoteSearchCallCount: usageTotals.sessionRemoteSearchCallCount,
      sessionYouSearchCallCount: usageTotals.sessionYouSearchCallCount,
      sessionDeepFetchCount: usageTotals.sessionDeepFetchCount,
      sessionEstimatedSearchCostUsd: usageTotals.sessionEstimatedSearchCostUsd,
      recordedRemoteSearchCallCount: usageTotals.recordedRemoteSearchCallCount,
      recordedYouSearchCallCount: usageTotals.recordedYouSearchCallCount,
      recordedDeepFetchCount: usageTotals.recordedDeepFetchCount,
      recordedEstimatedSearchCostUsd: usageTotals.recordedEstimatedSearchCostUsd,
      recordedManualRemoteSearchCallCount: usageTotals.recordedManualRemoteSearchCallCount,
      recordedBackgroundRemoteSearchCallCount: usageTotals.recordedBackgroundRemoteSearchCallCount,
      recordedManualEstimatedSearchCostUsd: usageTotals.recordedManualEstimatedSearchCostUsd,
      recordedBackgroundEstimatedSearchCostUsd: usageTotals.recordedBackgroundEstimatedSearchCostUsd,
      backgroundCollectionDay: meta.backgroundCollectionDay,
      backgroundCollectionDayRemoteSearchCallCount: meta.backgroundCollectionDayRemoteSearchCallCount,
      backgroundCollectionDayEstimatedSearchCostUsd: meta.backgroundCollectionDayEstimatedSearchCostUsd,
      estimatedRemainingSearchCreditsUsd: usageTotals.estimatedRemainingSearchCreditsUsd,
      searchCostEstimateNote: usageTotals.searchCostEstimateNote,
      exactYouCreditBalanceAvailable: usageTotals.exactYouCreditBalanceAvailable
    };
  }

  private isLeadSourceAllowedForSurfacing(lead: StoryLeadRecord): boolean {
    const providers = new Set<EvidenceProviderId>(
      [lead.lead.sourceProvider, ...lead.providerIds].filter(Boolean) as EvidenceProviderId[]
    );
    if (!providers.size) {
      return false;
    }
    if (providers.has("gdelt") && lead.discoveryLane !== "recent-cases") {
      return false;
    }

    return Array.from(providers).some((providerId) => PRIMARY_SURFACED_DISCOVERY_PROVIDERS.has(providerId));
  }

  private isDiscoveryOriginAllowedForSurfacing(lead: StoryLeadRecord): boolean {
    return lead.discoveryOrigin === "provider-native" && this.isLeadSourceAllowedForSurfacing(lead);
  }

  private surfacedRejectionReason(lead: StoryLeadRecord): string {
    const rejectionText = [lead.title, lead.leadSummary, lead.summary, lead.coreIncident, lead.scaryHook].filter(Boolean).join(" ");
    const storedSource = this.toStoredLeadSourceCandidate(lead);
    const wrapperSource = this.looksLikePromotionalWrapperSource(storedSource, lead.title, lead.sourceDomain);
    const genericOverview = this.isGenericOverviewLead(
      lead.title,
      rejectionText,
      lead.lead.location,
      lead.lead.peopleEntities?.length ?? 0
    );
    const multiCaseRoundup = this.isMultiCaseRoundupLead(
      lead.title,
      rejectionText,
      lead.lead.location,
      lead.lead.peopleEntities?.length ?? 0
    );
    const recentNewsWrapper = this.isRecentNewsWrapperLead(rejectionText, lead.sourcePublicationDate, lead.discoveryLane);
    const quoteHeavySummary =
      (lead.evidenceSnippets?.length ?? 0) > 0 &&
      (lead.evidenceSnippets ?? []).filter((sentence) => /^[\"'“]/.test(sentence.trim()) || /\bsaid\b/i.test(sentence)).length >=
        Math.max(2, Math.ceil((lead.evidenceSnippets?.length ?? 0) / 2));
    if (lead.discoveryOrigin === "local-pack-fallback") {
      return "fallback-reserve-disabled";
    }
    if (lead.discoveryOrigin === "migrated-candidate") {
      return "legacy-migrated-lead-hidden";
    }
    if (!this.isLeadSourceAllowedForSurfacing(lead)) {
      return "unsupported-surfaced-source";
    }
    if (this.isTooRecentForDefaultDiscovery(lead.incidentDate ?? lead.lead.year, lead.discoveryLane)) {
      return "too-recent-for-default-discovery";
    }
    if (routineIncidentPattern.test(rejectionText)) {
      return "too-routine-for-channel";
    }
    if ((lead.channelFitScore ?? 0) < appConfig.storyLeadMinChannelFitScore) {
      return "off-theme-for-channel";
    }
    if (genericOverview) {
      return "generic-overview-page";
    }
    if (multiCaseRoundup) {
      return "multi-case-roundup-page";
    }
    if (recentNewsWrapper) {
      return "recent-news-wrapper";
    }
    if (this.isTechnicalDocumentLead(lead.title, rejectionText, lead.sourceReferences[0]?.url)) {
      return "technical-document-not-story";
    }
    if (quoteHeavySummary) {
      return "quote-heavy-fragmentary-summary";
    }
    if (wrapperSource && !this.hasGroundedStoryEvidence(lead.evidenceSnippets ?? [], lead.lead.location, lead.incidentDate ?? lead.lead.year)) {
      return "low-signal-wrapper-source";
    }
    return lead.rejectedReason ?? "failed-story-quality-gate";
  }

  private async retireWeakStoredLeads(): Promise<number> {
    const leads = await this.leadRepository.listLeads();
    const now = new Date().toISOString();
    let retiredCount = 0;
    const updated = leads.map((lead) => {
      if (
        !["unseen", "surfaced"].includes(lead.status) ||
        (this.isDiscoveryOriginAllowedForSurfacing(lead) && !this.isWeakLeadForSurfacing(lead))
      ) {
        return lead;
      }

      retiredCount += 1;
      return {
        ...lead,
        status: "hidden" as const,
        bankState:
          lead.status === "surfaced" || lead.status === "unseen"
            ? this.isDiscoveryOriginAllowedForSurfacing(lead)
              ? "weak"
              : "stale"
            : lead.bankState,
        hiddenAt: lead.hiddenAt ?? now,
        staleAt: !this.isDiscoveryOriginAllowedForSurfacing(lead) ? lead.staleAt ?? now : lead.staleAt,
        weakAt: this.isDiscoveryOriginAllowedForSurfacing(lead) ? lead.weakAt ?? now : lead.weakAt,
        surfacedRank: undefined,
        rejectedReason: this.surfacedRejectionReason(lead),
        storyQualityGatePassed:
          !this.isDiscoveryOriginAllowedForSurfacing(lead) ? false : lead.storyQualityGatePassed,
        updatedAt: now
      };
    });

    if (retiredCount > 0) {
      await this.leadRepository.upsertLeads(updated);
    }

    return retiredCount;
  }

  private async surfaceBestLeads(input: {
    lane?: DiscoveryLaneFilter;
    targetCount: number;
    action: DiscoveryAction;
    actionAt: string;
    actionSummary: string;
  }): Promise<SurfaceQueueResult> {
    const leads = await this.leadRepository.listLeads();
    const previousSurfacedIds = leads
      .filter((lead) => lead.status === "surfaced" && matchesLaneFilter(lead, input.lane))
      .sort((left, right) => (left.surfacedRank ?? Number.MAX_SAFE_INTEGER) - (right.surfacedRank ?? Number.MAX_SAFE_INTEGER))
      .map((lead) => lead.id);
    const relevantLeads = leads.filter(
      (lead) =>
        matchesLaneFilter(lead, input.lane) &&
        ["unseen", "surfaced"].includes(lead.status) &&
        this.isDiscoveryOriginAllowedForSurfacing(lead) &&
        !this.isWeakLeadForSurfacing(lead)
    );
    const rankedLeads = [...relevantLeads].sort((left, right) => this.leadRank(right) - this.leadRank(left));
    const rankedIds = this.selectBalancedSurfacedLeadIds(rankedLeads, input.targetCount);
    const selectedIds = new Set(rankedIds);

    const updated = leads.map((lead) => {
      if (!matchesLaneFilter(lead, input.lane)) {
        return lead;
      }
      if (!["unseen", "surfaced"].includes(lead.status)) {
        return lead;
      }

      const shouldSurface = selectedIds.has(lead.id);
      if (!this.isDiscoveryOriginAllowedForSurfacing(lead) || this.isWeakLeadForSurfacing(lead)) {
        return {
          ...lead,
          status: "unseen",
          surfacedRank: undefined,
          updatedAt: input.actionAt
        };
      }
      return {
        ...lead,
        status: shouldSurface ? "surfaced" : "unseen",
        bankState: shouldSurface ? "surfaced" : lead.bankState === "surfaced" ? "researched" : (lead.bankState ?? "researched"),
        surfacedAt: shouldSurface ? input.actionAt : lead.surfacedAt,
        surfacedCount: shouldSurface && lead.status !== "surfaced" ? lead.surfacedCount + 1 : lead.surfacedCount,
        surfacedRank: shouldSurface ? rankedIds.indexOf(lead.id) + 1 : undefined,
        updatedAt: input.actionAt
      };
    });

    await this.leadRepository.upsertLeads(updated);
    await this.leadRepository.updateQueueMeta((meta) => ({
      ...meta,
      lastAction: input.action,
      lastActionAt: input.actionAt,
      lastActionSummary: input.actionSummary
    }));
    const surfacedLeads = updated
      .filter((lead) => lead.status === "surfaced" && matchesLaneFilter(lead, input.lane))
      .sort((left, right) => (left.surfacedRank ?? Number.MAX_SAFE_INTEGER) - (right.surfacedRank ?? Number.MAX_SAFE_INTEGER));
    const previousSurfacedSet = new Set(previousSurfacedIds);
    const surfacedLeadIds = surfacedLeads.map((lead) => lead.id);
    const selectedIdSet = new Set(surfacedLeadIds);
    const addedCount = surfacedLeadIds.filter((leadId) => !previousSurfacedSet.has(leadId)).length;
    const replacedCount = previousSurfacedIds.filter((leadId) => !selectedIdSet.has(leadId)).length;
    const changedCount = Math.max(previousSurfacedIds.length, surfacedLeadIds.length)
      ? Array.from({ length: Math.max(previousSurfacedIds.length, surfacedLeadIds.length) }).filter(
          (_value, index) => previousSurfacedIds[index] !== surfacedLeadIds[index]
        ).length
      : 0;

    return {
      surfacedLeads,
      addedCount,
      replacedCount,
      changedCount
    };
  }

  private selectBalancedSurfacedLeadIds(leads: StoryLeadRecord[], targetCount: number): string[] {
    const selected: string[] = [];
    const laneCounts = new Map<string, number>();
    const discoveryLaneCounts = new Map<string, number>();
    const categoryCounts = new Map<string, number>();
    const topicFamilyCounts = new Map<string, number>();
    const categoryCap = Math.max(1, Math.min(appConfig.storyLeadMaxPerCategory, Math.ceil(targetCount / 4)));
    const topicFamilyCap = Math.max(1, Math.min(appConfig.storyLeadMaxPerTopicFamily, Math.ceil(targetCount / 3)));
    const transportCap = Math.max(1, Math.min(appConfig.storyLeadMaxTransportSurfaced, Math.ceil(targetCount / 4)));

    const trySelect = (lead: StoryLeadRecord, relaxed = false): boolean => {
      if (selected.length >= targetCount || selected.includes(lead.id)) {
        return false;
      }

      const categoryKey = lead.category.toLowerCase();
      const topicFamily = this.topicFamilyForLead(lead);
      const nextCategoryCount = (categoryCounts.get(categoryKey) ?? 0) + 1;
      const nextTopicFamilyCount = (topicFamilyCounts.get(topicFamily) ?? 0) + 1;
      const nextLaneCount = (laneCounts.get(lead.lane) ?? 0) + 1;
      const discoveryLaneKey = lead.discoveryLane ?? "legacy";
      const nextDiscoveryLaneCount = (discoveryLaneCounts.get(discoveryLaneKey) ?? 0) + 1;
      const laneCap = Math.max(2, Math.ceil(targetCount / 2));
      const discoveryLaneCap = Math.max(1, Math.min(appConfig.storyLeadMaxPerDiscoveryLane, Math.ceil(targetCount / 2)));

      if (!relaxed) {
        if (nextCategoryCount > categoryCap) {
          return false;
        }
        if (nextTopicFamilyCount > topicFamilyCap) {
          return false;
        }
        if (topicFamily === "transport-disaster" && nextTopicFamilyCount > transportCap) {
          return false;
        }
        if (nextLaneCount > laneCap) {
          return false;
        }
        if (nextDiscoveryLaneCount > discoveryLaneCap) {
          return false;
        }
      }

      selected.push(lead.id);
      categoryCounts.set(categoryKey, nextCategoryCount);
      topicFamilyCounts.set(topicFamily, nextTopicFamilyCount);
      laneCounts.set(lead.lane, nextLaneCount);
      discoveryLaneCounts.set(discoveryLaneKey, nextDiscoveryLaneCount);
      return true;
    };

    for (const lead of leads) {
      trySelect(lead, false);
    }
    for (const lead of leads) {
      trySelect(lead, true);
    }

    return selected.slice(0, targetCount);
  }

  private topicFamilyForLead(lead: Pick<StoryLeadRecord, "category" | "topicFamily">): DiscoveryTopicFamily {
    return (lead.topicFamily as DiscoveryTopicFamily | undefined) ?? this.topicFamilyForCategory(lead.category);
  }

  private inferDiscoveryLaneForLead(lead: Pick<StoryLeadRecord, "category" | "lane" | "topicFamily">): DiscoveryLaneId {
    const topicFamily = this.topicFamilyForLead(lead);
    if (topicFamily === "folklore") {
      return "legends-folklore";
    }
    if (topicFamily === "institution-place") {
      return "haunted-institutions";
    }
    if (topicFamily === "government-archive" || topicFamily === "war-military") {
      return "government-secrecy";
    }
    if (topicFamily === "expedition-survival") {
      return "expedition-mysteries";
    }
    if (topicFamily === "artifact-object" || topicFamily === "eerie-photograph") {
      return "eerie-local-history";
    }
    if (topicFamily === "industrial-disaster") {
      return "disturbing-history";
    }
    if (topicFamily === "transport-disaster") {
      return "recent-cases";
    }
    return "unexplained-cases";
  }

  private normalizeDiscoveryLaneValue(value?: string): DiscoveryLaneId | undefined {
    if (!value) {
      return undefined;
    }
    if (isDiscoveryLaneId(value)) {
      return value;
    }
    if (!legacyDiscoveryLaneIds.has(value)) {
      return undefined;
    }
    switch (value) {
      case "recent-incidents":
      case "transport-investigations":
        return "recent-cases";
      case "historical-newspapers":
        return "disturbing-history";
      case "government-records":
        return "government-secrecy";
      default:
        return undefined;
    }
  }

  private isTooRecentForDefaultDiscovery(year: string | undefined, discoveryLane?: string): boolean {
    if (!year || discoveryLane === "recent-cases") {
      return false;
    }
    const parsedYear = Number.parseInt(year.slice(0, 4), 10);
    if (!Number.isFinite(parsedYear)) {
      return false;
    }
    return parsedYear > appConfig.discoveryDefaultMaxIncidentYear;
  }

  private recencyBiasForLead(year: string | undefined, discoveryLane?: string): number {
    if (!year || discoveryLane === "recent-cases") {
      return 0;
    }
    const parsedYear = Number.parseInt(year.slice(0, 4), 10);
    if (!Number.isFinite(parsedYear)) {
      return 0;
    }
    if (parsedYear >= appConfig.discoveryDefaultMaxIncidentYear + 2) {
      return 18;
    }
    if (parsedYear === appConfig.discoverySoftRecentIncidentYear) {
      return 8;
    }
    return parsedYear <= appConfig.discoveryDefaultMaxIncidentYear ? -6 : 0;
  }

  private evaluateChannelFit(
    recipe: DiscoveryRecipe,
    source: LeadSourceCandidate,
    narrative: LeadNarrativeResult,
    year: string | undefined,
    title: string,
    location?: string
  ): ChannelFitEvaluation {
    const discoveryLane = recipe.discoveryLane ?? recipe.lane;
    const text = [title, source.narrativeText, source.searchText, narrative.leadSummary, location, year].filter(Boolean).join(" ");
    const normalized = normalizeText(text);
    const signals: string[] = [];
    const passReasons: string[] = [
      `${source.leadSourceType.replace(/-/g, " ")} source with ${narrative.evidenceSnippets.length} evidence snippet${narrative.evidenceSnippets.length === 1 ? "" : "s"}.`
    ];
    let score = narrative.summaryQualityScore * 0.42 + (source.narrativeSentenceCount ?? 0) * 7;

    if (channelLegendPattern.test(normalized)) {
      signals.push("legend / folklore");
      score += 16;
    }
    if (/(haunted|asylum|hospital|prison|sanatorium|orphanage|institution)/i.test(normalized)) {
      signals.push("haunted institution / place");
      score += 14;
    }
    if (channelMysteryPattern.test(normalized)) {
      signals.push("unexplained disappearance / strange death");
      score += 14;
    }
    if (channelHistoryPattern.test(normalized)) {
      signals.push("historical / archival darkness");
      score += 12;
    }
    if (channelSecrecyPattern.test(normalized)) {
      signals.push("government secrecy / institutional horror");
      score += 14;
    }
    if (channelExpeditionPattern.test(normalized)) {
      signals.push("expedition / survival mystery");
      score += 13;
    }
    if (channelEeriePlacePattern.test(normalized)) {
      signals.push("eerie place / object / photograph");
      score += 10;
    }

    if (year && Number.parseInt(year.slice(0, 4), 10) <= appConfig.discoveryDefaultMaxIncidentYear) {
      signals.push("historical incident date");
      score += 10;
      passReasons.push(`Incident year ${year} stays on the historical side of the default discovery window.`);
    }

    const routineSignals = [
      /\b(police say|sheriff|deputies|officers|arrested|charged|suspect|custody)\b/i.test(text),
      /\b(workplace accident|industrial accident|employee\b|worker\b|maintenance\b|osha\b|construction accident)\b/i.test(text),
      /\b(traffic crash|vehicle crash|single-vehicle|commuter|breaking news|officials said|according to police)\b/i.test(text)
    ].filter(Boolean).length;
    const wrapperSignals = [
      promotionalWrapperPattern.test(text),
      blogVoicePattern.test(text),
      weakQuestionPattern.test(text)
    ].filter(Boolean).length;
    const offThemeSignals = [
      /\b(stock market|earnings|sports|concert|box office|company update|real estate)\b/i.test(text),
      /\b(latest news|breaking update|press release|community meeting|school board)\b/i.test(text)
    ].filter(Boolean).length;

    if (discoveryLane !== "recent-cases") {
      const parsedYear = year ? Number.parseInt(year.slice(0, 4), 10) : Number.NaN;
      if (Number.isFinite(parsedYear)) {
        if (parsedYear >= appConfig.discoveryDefaultMaxIncidentYear + 2) {
          return {
            passed: false,
            score: clamp(score),
            signals,
            passReasons,
            rejectedReason: "too-recent"
          };
        }
        if (parsedYear === appConfig.discoverySoftRecentIncidentYear && score < appConfig.storyLeadStrongChannelFitScore) {
          return {
            passed: false,
            score: clamp(score),
            signals,
            passReasons,
            rejectedReason: "too-recent"
          };
        }
      }
    }

    if (routineSignals >= 1 && signals.length < 2) {
      return {
        passed: false,
        score: clamp(score - 18),
        signals,
        passReasons,
        rejectedReason: "too-routine"
      };
    }

    if (wrapperSignals >= 1 && !this.hasGroundedStoryEvidence(narrative.evidenceSnippets, location, year)) {
      return {
        passed: false,
        score: clamp(score - 20),
        signals,
        passReasons,
        rejectedReason: "off-theme"
      };
    }

    if (offThemeSignals >= 1 || signals.length === 0) {
      return {
        passed: false,
        score: clamp(score - 14),
        signals,
        passReasons,
        rejectedReason: "off-theme"
      };
    }

    if (score < appConfig.storyLeadMinChannelFitScore) {
      return {
        passed: false,
        score: clamp(score),
        signals,
        passReasons,
        rejectedReason: routineSignals > 0 ? "too-routine" : "off-theme"
      };
    }

    passReasons.push(`Channel-fit signals: ${signals.slice(0, 3).join(", ")}.`);
    return {
      passed: true,
      score: clamp(score),
      signals: signals.slice(0, 4),
      passReasons: passReasons.slice(0, 4)
    };
  }

  private topicFamilyForCategory(category: string): DiscoveryTopicFamily {
    const normalized = normalizeText(category);
    if (/\b(aviation|air|plane|marine|ship|shipwreck|transport)\b/.test(normalized)) {
      return "transport-disaster";
    }
    if (/\b(crime|death|disappearance|murder|trial|inquest)\b/.test(normalized)) {
      return "crime";
    }
    if (/\b(folklore|legend|witch|devil|demon|ghost|creature|cryptid)\b/.test(normalized)) {
      return "folklore";
    }
    if (/\b(photo|photograph|image)\b/.test(normalized)) {
      return "eerie-photograph";
    }
    if (/\b(object|artifact|relic|doll|mask)\b/.test(normalized)) {
      return "artifact-object";
    }
    if (/\b(institution|building|place|hospital|prison|asylum|haunted)\b/.test(normalized)) {
      return "institution-place";
    }
    if (/\b(war|military|battle|operation)\b/.test(normalized)) {
      return "war-military";
    }
    if (/\b(government|archive|investigation|hearing|federal)\b/.test(normalized)) {
      return "government-archive";
    }
    if (/\b(industrial|factory|mine|collapse|fire)\b/.test(normalized)) {
      return "industrial-disaster";
    }
    return "expedition-survival";
  }

  private topicFamilyLeadBias(topicFamily: DiscoveryTopicFamily): number {
    switch (topicFamily) {
      case "folklore":
        return 12;
      case "institution-place":
        return 10;
      case "expedition-survival":
        return 10;
      case "artifact-object":
        return 8;
      case "eerie-photograph":
        return 8;
      case "crime":
        return 7;
      case "government-archive":
        return 7;
      case "industrial-disaster":
        return 5;
      case "war-military":
        return 2;
      case "transport-disaster":
      default:
        return -12;
    }
  }

  private isWeakLeadForSurfacing(lead: StoryLeadRecord): boolean {
    const summary = lead.leadSummary ?? lead.summary ?? "";
    const sourceText = lead.sourceReferences.map((source) => [source.title, source.notes].filter(Boolean).join(" ")).join(" ");
    const text = [lead.title, summary, lead.documentationSummary, lead.realAssetSummary, sourceText].filter(Boolean).join(" ");
    const narrativeSentenceCount = lead.narrativeSentenceCount ?? 0;
    const summaryQualityScore = lead.summaryQualityScore ?? 0;
    const storyQualityGatePassed = lead.storyQualityGatePassed !== false;
    const selfPromotionalText =
      /\b(email:|podcast|youtube|my books|my bio|mini-bio|hotline|halo paranormal|jazmaonline|lulu\.com|spotlight\/)\b/i.test(text);
    const genericHauntedPlaceTitle = /^(haunted|ghostly|mysterious|strange)\s+[a-z][a-z\s'-]+$/i.test(lead.title);
    const laneSpecificText = [lead.title, lead.coreIncident, sourceText].filter(Boolean).join(" ");
    const laneMismatch =
      /\bphotograph\b/i.test(lead.category) &&
      !/\b(photo|photograph|image|camera|negative|figure|apparition|spirit photograph|ghost photograph)\b/i.test(laneSpecificText);
    const weakTitle =
      this.isCaptionStyleLeadTitle(lead.title, text) ||
      /^list of /i.test(lead.title) ||
      (nonStoryLeadPattern.test(lead.title) && narrativeSentenceCount < 2) ||
      (genericHauntedPlaceTitle && narrativeSentenceCount < 4);
    const tooThinSummary =
      summary.length < 120 ||
      !narrativeVerbPattern.test(summary) ||
      narrativeSentenceCount < appConfig.storyLeadMinNarrativeSentences ||
      summaryQualityScore < appConfig.storyLeadMinSummaryQuality;
    const weakChannelFit = (lead.channelFitScore ?? 0) < appConfig.storyLeadMinChannelFitScore;
    const tooRecentByDefault = this.isTooRecentForDefaultDiscovery(lead.incidentDate ?? lead.lead.year, lead.discoveryLane);
    const routineTone = routineIncidentPattern.test(text);
    const storedSource = this.toStoredLeadSourceCandidate(lead);
    const wrapperSource = this.looksLikePromotionalWrapperSource(storedSource, lead.title, lead.sourceDomain);
    const weakGrounding = !this.hasGroundedStoryEvidence(lead.evidenceSnippets ?? [], lead.lead.location, lead.incidentDate ?? lead.lead.year);
    const genericOverview = this.isGenericOverviewLead(
      lead.title,
      text,
      lead.lead.location,
      lead.lead.peopleEntities?.length ?? 0
    );
    const multiCaseRoundup = this.isMultiCaseRoundupLead(
      lead.title,
      text,
      lead.lead.location,
      lead.lead.peopleEntities?.length ?? 0
    );
    const recentNewsWrapper = this.isRecentNewsWrapperLead(text, lead.sourcePublicationDate, lead.discoveryLane);
    const technicalDocument = this.isTechnicalDocumentLead(lead.title, text, lead.sourceReferences[0]?.url);
    const quoteHeavySummary =
      (lead.evidenceSnippets?.length ?? 0) > 0 &&
      (lead.evidenceSnippets ?? []).filter((sentence) => /^[\"'“]/.test(sentence.trim()) || /\bsaid\b/i.test(sentence)).length >=
        Math.max(2, Math.ceil((lead.evidenceSnippets?.length ?? 0) / 2));
    const weakOverallScore =
      lead.evidenceBundleStrength < appConfig.storyLeadWeakSurfacedScoreFloor &&
      (lead.summaryQualityScore ?? 0) < appConfig.storyLeadWeakSurfacedScoreFloor;
    return (
      lead.mediaOnly === true ||
      !storyQualityGatePassed ||
      weakChannelFit ||
      tooRecentByDefault ||
      routineTone ||
      weakTitle ||
      genericOverview ||
      multiCaseRoundup ||
      recentNewsWrapper ||
      technicalDocument ||
      quoteHeavySummary ||
      tooThinSummary ||
      weakOverallScore ||
      laneMismatch ||
      selfPromotionalText ||
      (wrapperSource && weakGrounding) ||
      fictionalLeadPattern.test(text) ||
      noisyLeadPattern.test(text) ||
      compilationPattern.test(text) ||
      visualCaptionPattern.test(summary) ||
      metaCommentaryPattern.test(summary) ||
      evidenceMetricPattern.test(summary) ||
      summaryNoisePattern.test(summary) ||
      filenameLikePattern.test(lead.title)
    );
  }

  private leadRank(lead: StoryLeadRecord): number {
    const resurfacedPenalty = lead.surfacedCount > 0 ? Math.min(lead.surfacedCount * 2, 12) : 0;
    const fallbackPenalty = lead.discoveryOrigin === "local-pack-fallback" ? 36 : 0;
    const topicFamilyBias = this.topicFamilyLeadBias(this.topicFamilyForLead(lead));
    const recencyBias = this.recencyBiasForLead(lead.incidentDate ?? lead.lead.year, lead.discoveryLane);
    const researchDepthBias =
      lead.researchDepth === "verified-page" ? 12 : lead.researchDepth === "verified-record" ? 8 : 0;
    return (
      lead.evidenceBundleStrength * 0.28 +
      lead.documentationStrengthScore * 0.18 +
      lead.realVisualAvailabilityScore * 0.2 +
      lead.sourceRichnessScore * 0.12 +
      lead.caseSpecificityScore * 0.12 +
      (lead.summaryQualityScore ?? 0) * 0.2 +
      (lead.channelFitScore ?? 0) * 0.24 +
      (lead.deepVerificationScore ?? 0) * 0.16 +
      (lead.narrativeSentenceCount ?? 0) * 4 +
      lead.providerMatchCount * 3 +
      lead.actualCaseImageCount * 3 +
      (lead.confidenceScore ?? 0) * 0.16 +
      researchDepthBias +
      topicFamilyBias -
      recencyBias -
      resurfacedPenalty -
      fallbackPenalty
    );
  }

  private buildSyntheticStorySeed(
    recipe: DiscoveryRecipe,
    title: string,
    year: string | undefined,
    location: string | undefined,
    lead: StoryLead,
    primarySource: SourceReference,
    sampleAsset: EvidenceBundleAsset
  ): StorySeed {
    const leadNarrative = this.buildLeadNarrative(recipe, title, year, location, sampleAsset);
    const overview = leadNarrative.leadSummary;
    const sourceNarrativeFacts = this.extractNarrativeSentences(primarySource.notes, title, 3)
      .map((sentence) => this.cleanStorySentence(sentence, title))
      .filter(Boolean)
      .slice(0, 2);
    const notableMoment = sampleAsset.classification === "actual-case"
      ? `Archival material tied directly to ${title} still survives.`
      : `Archival material tied to the case setting or object survives.`;
    return {
      id: titleFingerprint(`${title}-${year ?? ""}-${location ?? ""}`) || randomUUID(),
      lane: recipe.lane,
      title,
      hook: leadNarrative.scaryHook,
      location: location ?? "Documented historical case",
      era: year ?? "historical",
      tone: ["documentary", "evidence-first", "case-file"],
      overview,
      keyFacts: [
        leadNarrative.coreIncident,
        ...sourceNarrativeFacts,
        `Primary source trail starts with ${primarySource.publisher}.`
      ],
      notableMoments: [notableMoment],
      visualQueries: unique([
        title,
        year ? `${title} ${year}` : undefined,
        location ? `${title} ${location}` : undefined,
        ...lead.aliases.slice(0, 4),
        ...lead.aliases.slice(0, 3).map((alias) => (location ? `${alias} ${location}` : alias)),
        primarySource.title,
        sampleAsset.title
      ]).slice(0, 10),
      sourceHints: unique([
        ...recipe.sourceHints,
        ...(lead.aliases ?? []),
        primarySource.title,
        location,
        year
      ]).slice(0, 12),
      sfxHints: [],
      disallowedTopics: [],
      tags: recipe.tags,
      musicMood: recipe.musicMood,
      visualStyle: sampleAsset.classification === "actual-case" ? "archival photograph with case-file polish" : "archival context with restrained case-file framing",
      sourceList: [primarySource]
    };
  }

  private cleanDiscoveryTitle(value: string, searchText?: string): string {
    const original = value.trim();
    let cleaned = original
      .replace(/^(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday),?\s+\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+\s+\d{4}\s+/i, "")
      .replace(/^\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+\s+\d{4}\s+/i, "")
      .replace(/^Image\s+\d+\s+of\s+/i, "")
      .replace(/^Page\s+\d+\s+of\s+/i, "")
      .replace(/^File:/i, "")
      .replace(/^Scope and content:\s*/i, "")
      .replace(/^Original caption:\s*/i, "")
      .replace(/\[([^\]]+)\]/g, "$1")
      .replace(/_/g, " ")
      .replace(filenameLikePattern, "")
      .replace(/^\[([^\]]+)\]$/g, "$1")
      .replace(/\s+-\s+DPLA\s+-\s+[a-f0-9]{12,}$/i, "")
      .replace(/\s+-\s+(?:the\s+official\s+blog|official\s+blog)\s*$/i, "")
      .replace(/\s+RMG\s+[A-Z0-9-]+$/i, "")
      .replace(/\(\?\)/g, "")
      .replace(/\s+\[[^\]]+\]$/g, "")
      .replace(/\s+\([^)]+\)$/g, "")
      .replace(/\s*(?:\.\.\.|…)\s*$/g, "")
      .replace(/\s{2,}/g, " ")
      .replace(/^['"`]+|['"`]+$/g, "")
      .trim();

    if (
      searchText &&
      (
        filenameLikePattern.test(original) ||
        /^Image\s+\d+\s+of\b/i.test(original) ||
        /^Page\s+\d+\s+of\b/i.test(original) ||
        /^[A-Za-z]{3,}\w*(?:\s+\d+){1,3}\s+/.test(cleaned) ||
        /^[^,]+\([^)]+\),\s*[A-Za-z]+\s+\d{1,2},\s+\d{4}$/i.test(cleaned)
      )
    ) {
      const cleanedSearch = searchText
        .replace(new RegExp(`^${escapeRegExp(original)}\\s*`, "i"), "")
        .split(/(?<=[.!?])\s+/)[0]
        ?.trim()
        .replace(/\.$/, "");
      if (cleanedSearch && cleanedSearch.length >= 12 && cleanedSearch.length <= 140 && !genericLeadPattern.test(cleanedSearch)) {
        cleaned = cleanedSearch;
      }
    }

    return cleaned;
  }

  private discoveryMetadataText(asset: Pick<AssetCandidate, "title" | "searchText"> & { narrativeText?: string }): string {
    const searchText = asset.narrativeText?.trim() || asset.searchText?.trim();
    if (!searchText) {
      return asset.title;
    }

    const withoutTitle = searchText.replace(new RegExp(`^${escapeRegExp(asset.title)}\\s*`, "i"), "").trim();
    const excerpt = withoutTitle
      .split(/(?<=[.!?])\s+/)
      .slice(0, 2)
      .join(" ")
      .slice(0, 260)
      .trim();

    return [asset.title, excerpt].filter(Boolean).join(" ");
  }

  private extractLocation(title?: string, ...values: Array<string | undefined>): string | undefined {
    const candidates = [title, ...values].filter((value): value is string => Boolean(value?.trim()));
    for (const value of candidates) {
      const commaMatch = value.match(/,\s*([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+){0,3})(?=,\s*(?:[A-Z][a-z]+|\d{4}|$))/);
      if (commaMatch?.[1] && !monthNames.has(commaMatch[1].toLowerCase())) {
        return commaMatch[1];
      }

      const prepositionMatch = value.match(/\b(?:in|at|near|outside|aboard|off the coast of|west of|east of|north of|south of)\s+([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+){0,3})/);
      if (prepositionMatch?.[1] && !monthNames.has(prepositionMatch[1].toLowerCase())) {
        return prepositionMatch[1];
      }
    }

    return undefined;
  }

  private classifyDiscoveryAsset(asset: AssetCandidate, recipe: DiscoveryRecipe): EvidenceAssetClassification {
    const text = this.discoveryMetadataText(asset);
    const requiredMatches = countPhraseMatches(text, recipe.requiredTokens);
    const incidentMatches = countPhraseMatches(text, recipe.incidentTokens);
    if (asset.provider === "ntsb" || asset.provider === "faa" || asset.assetType === "official-report") {
      return "actual-case";
    }
    if ((asset.assetType === "newspaper" || asset.assetType === "report-page") && requiredMatches >= 1 && incidentMatches >= 1) {
      return "actual-case";
    }
    if (asset.usableAsVisual && requiredMatches >= 1 && incidentMatches >= 1) {
      return "actual-case";
    }
    if (/\b(building|hospital|bridge|fort|barracks|ship|aircraft|mountain|pass|room|ward|cell|site)\b/i.test(text)) {
      return "actual-location";
    }
    return ["library-of-congress", "wikimedia-commons", "europeana", "internet-archive", "dvids", "nara"].includes(asset.provider)
      ? "archival-context"
      : "generic-context";
  }

  private toSampleAsset(asset: AssetCandidate, recipe: DiscoveryRecipe, title: string, year?: string): EvidenceBundleAsset {
    const assetType: EvidenceAssetType =
      asset.assetType ??
      ((asset.remoteUrl || asset.thumbnailUrl) ? "photo" : "document");
    const classification = this.classifyDiscoveryAsset(asset, recipe);
    const usableAsVisual =
      asset.usableAsVisual ??
      (Boolean(asset.remoteUrl || asset.thumbnailUrl) && ["photo", "archival-scan", "illustration", "artifact-photo", "stock-photo"].includes(assetType));
    const rightsCleared = asset.rightsCleared ?? !/restricted|rights reserved|copyright/i.test(asset.rightsSummary ?? asset.license ?? "");
    const actualCaseScore = clamp(
      (classification === "actual-case" ? 58 : 0) +
        (usableAsVisual ? 18 : 0) +
        (assetType === "official-report" ? 14 : 0) +
        (assetType === "newspaper" ? 10 : 0)
    );
    return {
      id: `${asset.provider}-${sha1(asset.sourcePageUrl).slice(0, 12)}`,
      provider: asset.provider,
      providerRecordId: asset.providerRecordId,
      title,
      caption: asset.searchText,
      assetType,
      classification,
      sourceUrl: asset.sourcePageUrl,
      thumbnailUrl: asset.thumbnailUrl,
      remoteUrl: asset.remoteUrl,
      query: recipe.queries[0] ?? recipe.category,
      searchText: asset.searchText,
      license: asset.license,
      rightsSummary: asset.rightsSummary ?? asset.license,
      attribution: asset.attribution,
      year,
      usableAsVisual,
      rightsCleared,
      actualCaseScore,
      relevanceScore: clamp((asset.providerPriority ?? 40) + actualCaseScore),
      providerPriority: asset.providerPriority ?? 40,
      notes: asset.notes
    };
  }

  private buildLeadNarrative(
    recipe: DiscoveryRecipe,
    title: string,
    year: string | undefined,
    location: string | undefined,
    asset: EvidenceBundleAsset,
    source?: LeadSourceCandidate
  ): LeadNarrativeResult {
    const narrativeSentences = uniqueSentences([
      ...this.extractNarrativeSentences(source?.narrativeText ?? asset.searchText, title, 6),
      ...(asset.notes ?? []).flatMap((note) => this.extractNarrativeSentences(note, title, 2))
    ]).map((sentence) => this.rewriteMetaSentenceAsStory(sentence, title));

    return this.buildNarrativeResult({
      title,
      year,
      location,
      category: recipe.category,
      candidateSentences: narrativeSentences,
      fallbackSentence: this.composeLeadContextSentence(title, year, location, recipe.category),
      contextMode: "fallback-only"
    });
  }

  private buildSeedBackedLeadNarrative(input: {
    title: string;
    year?: string;
    location?: string;
    category?: string;
    overview?: string;
    hook?: string;
    keyFacts?: string[];
    notableMoments?: string[];
    sourceNotes?: string[];
    sourceCount: number;
    visualCount: number;
  }): LeadNarrativeResult {
    const keyFacts = [...(input.keyFacts ?? [])]
      .map((fact) => this.rewriteMetaSentenceAsStory(fact, input.title))
      .filter((fact, index, array) => fact.length >= 18 && array.indexOf(fact) === index);
    const notableMoments = [...(input.notableMoments ?? [])]
      .map((fact) => this.rewriteMetaSentenceAsStory(fact, input.title))
      .filter((fact, index, array) => fact.length >= 18 && array.indexOf(fact) === index);
    const sourceNarrativeSnippets = (input.sourceNotes ?? [])
      .flatMap((note) => this.extractNarrativeSentences(note, input.title, 2))
      .map((sentence) => this.rewriteMetaSentenceAsStory(sentence, input.title))
      .filter((sentence, index, array) => sentence.length >= 18 && array.indexOf(sentence) === index);
    const overview = this.rewriteMetaSentenceAsStory(input.overview, input.title);
    const hook = this.rewriteMetaSentenceAsStory(input.hook, input.title);
    const storySentences = [...sourceNarrativeSnippets, ...keyFacts, overview, hook, ...notableMoments]
      .map((sentence) => sentence?.trim() ?? "")
      .filter((sentence) => sentence.length >= 18)
      .filter((sentence, index, array) => array.indexOf(sentence) === index);

    return this.buildNarrativeResult({
      title: input.title,
      year: input.year,
      location: input.location,
      category: input.category,
      candidateSentences: storySentences,
      fallbackSentence: this.composeLeadContextSentence(input.title, input.year, input.location, input.category)
    });
  }

  private buildStoredLeadNarrative(lead: StoryLeadRecord): LeadNarrativeResult {
    if (lead.discoveryOrigin === "provider-native") {
      return this.buildSeedBackedLeadNarrative({
        title: lead.title,
        year: lead.lead.year,
        location: lead.lead.location,
        category: lead.category,
        overview: undefined,
        hook: undefined,
        keyFacts: [],
        notableMoments: [],
        sourceNotes: [
          ...lead.sourceReferences.map((source) => source.notes),
          ...lead.sampleAssets.map((asset) => asset.searchText ?? asset.caption ?? asset.title)
        ],
        sourceCount: lead.providerMatchCount,
        visualCount: Math.max(lead.actualCaseImageCount, lead.sampleAssets.length)
      });
    }

    if (lead.storySeed) {
      return this.buildSeedBackedLeadNarrative({
        title: lead.title,
        year: lead.lead.year,
        location: lead.lead.location,
        category: lead.category,
        overview: lead.storySeed.overview,
        hook: lead.storySeed.hook,
        keyFacts: lead.storySeed.keyFacts,
        notableMoments: lead.storySeed.notableMoments,
        sourceNotes: lead.storySeed.sourceList.map((source) => source.notes),
        sourceCount: lead.providerMatchCount,
        visualCount: Math.max(lead.actualCaseImageCount, lead.sampleAssets.length)
      });
    }

    return this.buildSeedBackedLeadNarrative({
      title: lead.title,
      year: lead.lead.year,
      location: lead.lead.location,
      category: lead.category,
      overview: lead.summary,
      hook: lead.whyDisturbing,
      keyFacts: [],
      notableMoments: [],
      sourceNotes: lead.sourceReferences.map((source) => source.notes),
      sourceCount: lead.providerMatchCount,
      visualCount: Math.max(lead.actualCaseImageCount, lead.sampleAssets.length)
    });
  }

  private buildNarrativeResult(input: {
    title: string;
    year?: string;
    location?: string;
    category?: string;
    candidateSentences: string[];
    fallbackSentence?: string;
    contextMode?: "prepend" | "fallback-only";
  }): LeadNarrativeResult {
    const cleanedSentences = uniqueSentences(
      input.candidateSentences
        .map((sentence) => this.cleanStorySentence(sentence, input.title))
        .filter((sentence) => sentence.length > 0)
    );
    const usableSentences = cleanedSentences.filter((sentence) => this.storySentenceLooksNarrative(sentence));
    const rankedUsableSentences = usableSentences
      .map((sentence, index) => ({
        sentence,
        index,
        score: this.storyEvidenceSentenceScore(sentence, input.title, input.location, input.year)
      }))
      .sort((left, right) => right.score - left.score || left.index - right.index)
      .map((entry) => entry.sentence);
    const contextSentence = this.cleanStorySentence(
      input.fallbackSentence ?? this.composeLeadContextSentence(input.title, input.year, input.location, input.category),
      input.title
    );
    const summarySeedSentences = [
      ...rankedUsableSentences,
      ...cleanedSentences.filter((sentence) => !rankedUsableSentences.includes(sentence))
    ]
      .filter((sentence): sentence is string => Boolean(sentence))
      .map((sentence, index) => ({
        sentence,
        index,
        score: this.storyEvidenceSentenceScore(sentence, input.title, input.location, input.year)
      }))
      .sort((left, right) => right.score - left.score || left.index - right.index)
      .map((entry) => entry.sentence);
    const combinedSentences =
      input.contextMode === "prepend"
        ? [
            ...(contextSentence ? [contextSentence] : []),
            ...summarySeedSentences
          ]
        : [
            ...summarySeedSentences,
            ...(summarySeedSentences.length === 0 && contextSentence ? [contextSentence] : [])
          ];
    const summarySentences = uniqueSentences(combinedSentences).slice(0, 8);

    const leadSummary = this.buildCompactStorySummary(summarySentences);
    const summaryLines = leadSummary
      .split(/(?<=[.!?])\s+/)
      .map((sentence) => this.cleanStorySentence(sentence, input.title))
      .filter((sentence) => sentence.length > 0)
      .slice(0, 8);
    const fallbackCore = contextSentence;
    const evidenceNarrativeCount = summaryLines.filter((sentence) => usableSentences.includes(sentence)).length;
    const narrativeSentenceCount = evidenceNarrativeCount;
    const summaryQualityScore = this.scoreLeadSummary(summaryLines, input.title, input.year, input.location, evidenceNarrativeCount);

    return {
      leadSummary: leadSummary || fallbackCore,
      coreIncident: summaryLines[0] ?? fallbackCore,
      scaryHook: summaryLines[1] ?? summaryLines[0] ?? fallbackCore,
      whyItSticks: summaryLines[2] ?? summaryLines[1] ?? summaryLines[0] ?? fallbackCore,
      summaryQualityScore,
      narrativeSentenceCount,
      evidenceSnippets: rankedUsableSentences.slice(0, 3)
    };
  }

  private extractNarrativeSentences(searchText: string | undefined, title: string, maxCount: number): string[] {
    if (!searchText?.trim()) {
      return [];
    }

    const stripped = searchText
      .replace(new RegExp(`^${escapeRegExp(title)}\\s*`, "i"), "")
      .replace(/\s+/g, " ")
      .replace(/^[^.?!]{0,220}\.(jpg|jpeg|png|webp|tif|tiff|gif)\s+/i, "")
      .replace(/Read\s+&gt;&gt;&gt;our blog&lt;&lt;&lt;[^.]*\./gi, "")
      .replace(/Head to the\s+&gt;&gt;&gt;blog&lt;&lt;&lt;[^.]*\./gi, "")
      .replace(/If you can identify[^.]*\./gi, "")
      .replace(/Thank you for helping[^.]*\./gi, "")
      .replace(/Object number [A-Z0-9[\]() -]+\.?/gi, "")
      .trim();

    const sentences = stripped
      .split(/(?<=[.!?])\s+/)
      .map((sentence) => sentence.trim())
      .filter(
        (sentence) =>
          sentence.length >= 24 &&
          sentence.length <= 280 &&
          !/(?:\.\.\.|…)/.test(sentence) &&
          !genericLeadPattern.test(sentence) &&
          !compilationPattern.test(sentence) &&
          !noisyLeadPattern.test(sentence) &&
          !metaCommentaryPattern.test(sentence) &&
          !summaryNoisePattern.test(sentence) &&
          !visualCaptionPattern.test(sentence) &&
          !promotionalWrapperPattern.test(sentence) &&
          !blogVoicePattern.test(sentence) &&
          !weakQuestionPattern.test(sentence) &&
          !filenameLikePattern.test(sentence) &&
          this.storySentenceLooksNarrative(sentence)
      )
      .map((sentence) => sentence.replace(/\.$/, ""))
      .slice(0, maxCount);

    if (sentences.length > 0) {
      return sentences;
    }

    const fallback = stripped
      .replace(/\s+/g, " ")
      .replace(/\s*[:;]\s*/g, ". ")
      .trim();
    if (
      fallback.length >= 48 &&
      fallback.length <= 260 &&
      !/(?:\.\.\.|…)/.test(fallback) &&
      !genericLeadPattern.test(fallback) &&
      !compilationPattern.test(fallback) &&
      !noisyLeadPattern.test(fallback) &&
      !metaCommentaryPattern.test(fallback) &&
      !summaryNoisePattern.test(fallback) &&
      !visualCaptionPattern.test(fallback) &&
      !promotionalWrapperPattern.test(fallback) &&
      !blogVoicePattern.test(fallback) &&
      !weakQuestionPattern.test(fallback) &&
      !filenameLikePattern.test(fallback) &&
      this.storySentenceLooksNarrative(fallback)
    ) {
      return [fallback.replace(/\.$/, "")];
    }

    return [];
  }

  private extractNarrativeSnippet(searchText: string | undefined, title: string): string | undefined {
    return this.extractNarrativeSentences(searchText, title, 1)[0];
  }

  private ensureSentence(value: string): string {
    const trimmed = value.replace(/\s+/g, " ").trim();
    if (!trimmed) {
      return "";
    }
    return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
  }

  private rewriteMetaSentenceAsStory(value: string | undefined, title: string): string {
    const trimmed = value?.replace(/\s+/g, " ").trim() ?? "";
    if (!trimmed) {
      return "";
    }

    if (
      /^The story is unsettling because\s+/i.test(trimmed) ||
      /^Its staying power comes from\s+/i.test(trimmed) ||
      /^Its charm comes from\s+/i.test(trimmed) ||
      /^Its appeal comes from\s+/i.test(trimmed) ||
      /^What makes it last is\s+/i.test(trimmed) ||
      /^What makes it memorable is\s+/i.test(trimmed) ||
      /^Why this lead is strong[:\s-]*/i.test(trimmed) ||
      /^The story works because\s+/i.test(trimmed) ||
      /^The case sticks because\s+/i.test(trimmed) ||
      /^The story stayed memorable because\s+/i.test(trimmed) ||
      /^The case lasted because\s+/i.test(trimmed)
    ) {
      return "";
    }

    const rewritten = trimmed
      .replace(new RegExp(`^${escapeRegExp(title)}\\s+is\\s+a\\s+stronger\\s+[^.]+?because\\s+`, "i"), "")
      .replace(new RegExp(`^${escapeRegExp(title)}\\s+works\\s+as\\s+[^.]+?because\\s+`, "i"), "")
      .replace(new RegExp(`^${escapeRegExp(title)}\\s+gives\\s+the\\s+queue\\s+a\\s+stronger\\s+[^:]+:\\s*`, "i"), "")
      .replace(new RegExp(`^${escapeRegExp(title)}\\s+is\\s+strong\\s+short\\s+material\\s+because\\s+`, "i"), "")
      .replace(new RegExp(`^${escapeRegExp(title)}\\s+lasts\\s+because\\s+`, "i"), "")
      .replace(/^The story is unsettling because\s+/i, "")
      .replace(/^Its staying power comes from\s+/i, "")
      .replace(/^Its charm comes from\s+/i, "")
      .replace(/^Its appeal comes from\s+/i, "")
      .replace(/^What makes it last is\s+/i, "")
      .replace(/^What makes it memorable is\s+/i, "")
      .replace(/^It is worth reviewing because\s+/i, "")
      .replace(/^What makes[^.]+?\s+is\s+/i, "")
      .replace(/^Why this lead is strong[:\s-]*/i, "")
      .replace(/^The unsettling part is(?: that)?\s+/i, "")
      .replace(/^The disturbing part is(?: that)?\s+/i, "")
      .replace(/^The story works because\s+/i, "")
      .replace(/^The case sticks because\s+/i, "")
      .replace(/^The story stayed memorable because\s+/i, "")
      .replace(/^The case lasted because\s+/i, "")
      .trim();

    return this.ensureSentence(rewritten).replace(/[.!?]$/, "");
  }

  private cleanStorySentence(value: string | undefined, title: string): string {
    const rewritten = this.rewriteMetaSentenceAsStory(value, title);
    if (!rewritten) {
      return "";
    }

    const cleaned = this.ensureSentence(
      rewritten
        .replace(/^[^.?!]{0,220}\.(jpg|jpeg|png|webp|tif|tiff|gif)\s+/i, "")
        .replace(/Read\s+&gt;&gt;&gt;our blog&lt;&lt;&lt;[^.]*\./gi, "")
        .replace(/Head to the\s+&gt;&gt;&gt;blog&lt;&lt;&lt;[^.]*\./gi, "")
        .replace(/If you can identify[^.]*\./gi, "")
        .replace(/Thank you for helping[^.]*\./gi, "")
        .replace(/Object number [A-Z0-9[\]() -]+\.?/gi, "")
    );
    if (
      cleaned.length < 18 ||
      cleaned.length > 300 ||
      /^[a-z]/.test(cleaned) ||
      /(?:\.\.\.|…)/.test(cleaned) ||
      metaCommentaryPattern.test(cleaned) ||
      evidenceMetricPattern.test(cleaned) ||
      summaryNoisePattern.test(cleaned) ||
      promotionalWrapperPattern.test(cleaned) ||
      blogVoicePattern.test(cleaned) ||
      weakQuestionPattern.test(cleaned) ||
      filenameLikePattern.test(cleaned) ||
      noisyLeadPattern.test(cleaned)
    ) {
      return "";
    }

    return cleaned;
  }

  private buildCompactStorySummary(sentences: string[]): string {
    const cleaned = sentences
      .map((sentence) => this.ensureSentence(sentence))
      .map((sentence) => sentence.trim())
      .filter((sentence) => sentence.length > 0)
      .filter((sentence, index, array) => array.indexOf(sentence) === index)
      .filter((sentence) => !metaCommentaryPattern.test(sentence))
      .filter((sentence) => !evidenceMetricPattern.test(sentence))
      .filter((sentence) => !summaryNoisePattern.test(sentence))
      .filter((sentence) => !filenameLikePattern.test(sentence))
      .slice(0, 8);

    return cleaned.join(" ");
  }

  private composeLeadContextSentence(title: string, year?: string, location?: string, category?: string): string {
    const categoryPhrase = this.categoryLeadPhrase(category ?? "historical case");
    return this.ensureSentence(
      `${year ? `In ${year}, ` : ""}${title}${location ? ` in ${location}` : ""} became the center of ${categoryPhrase}`
    );
  }

  private scoreLeadSummary(
    sentences: string[],
    title: string,
    year?: string,
    location?: string,
    evidenceNarrativeCount?: number
  ): number {
    const joined = sentences.join(" ");
    const narrativeCount = evidenceNarrativeCount ?? sentences.filter((sentence) => this.storySentenceLooksNarrative(sentence)).length;
    const mentionsTitle = sentences.some((sentence) => hasNormalizedPhrase(sentence, title));
    const mentionsLocation = Boolean(location && sentences.some((sentence) => hasNormalizedPhrase(sentence, location)));
    const quoteHeavyCount = sentences.filter((sentence) => /^[\"'“]/.test(sentence.trim()) || /\bsaid\b/i.test(sentence)).length;
    let score =
      12 +
      sentences.length * 10 +
      narrativeCount * 14 +
      Math.min(14, tokenize(joined).length) +
      (joined.length >= 180 ? 8 : 0) +
      (joined.length >= 260 ? 6 : 0) +
      (mentionsTitle ? 8 : 0) +
      (mentionsLocation ? 6 : 0) +
      (year ? 6 : 0);

    if (joined.length < 120) {
      score -= 18;
    }
    if (narrativeCount < appConfig.storyLeadMinNarrativeSentences) {
      score -= 24;
    }
    if (metaCommentaryPattern.test(joined) || evidenceMetricPattern.test(joined) || summaryNoisePattern.test(joined)) {
      score -= 28;
    }
    if (this.isCaptionStyleLeadTitle(title, joined)) {
      score -= 24;
    }
    if (narrativeCount === 0) {
      score -= 36;
    }
    if (quoteHeavyCount >= Math.max(2, Math.ceil(sentences.length / 2))) {
      score -= 24;
    }

    return clamp(score);
  }

  private storySentenceLooksNarrative(value: string): boolean {
    const normalized = normalizeText(value);
    const tokenCount = tokenize(value).length;
    return (
      tokenCount >= 6 &&
      !/^[a-z]/.test(value.trim()) &&
      narrativeVerbPattern.test(normalized) &&
      !visualCaptionPattern.test(value) &&
      !promotionalWrapperPattern.test(value) &&
      !blogVoicePattern.test(value) &&
      !weakQuestionPattern.test(value) &&
      !filenameLikePattern.test(value) &&
      !summaryNoisePattern.test(value)
    );
  }

  private isCaptionStyleLeadTitle(title: string, metadata: string, recipe?: DiscoveryRecipe): boolean {
    const normalizedTitle = normalizeText(title);
    const normalizedMetadata = normalizeText(metadata);
    const narrativeCount = this.extractNarrativeSentences(metadata, title, 3).length;
    const requiredMatches = recipe ? countPhraseMatches(normalizedMetadata, recipe.requiredTokens) + countPhraseMatches(normalizedTitle, recipe.requiredTokens) : 0;
    const incidentMatches = recipe ? countPhraseMatches(normalizedMetadata, recipe.incidentTokens) + countPhraseMatches(normalizedTitle, recipe.incidentTokens) : 0;
    const captionPrefix =
      /^(view of|photograph of|portrait of|interior of|exterior of|inspection of|inspecting|demonstration|scene of|arrival of|departure of|wreckage of)\b/i.test(
        title
      );
    const captionPhrase = /\b(rescue of survivors|photograph depicting|view of wreckage|interior view|exterior view|men inspecting|inspecting wreckage)\b/i.test(title);
    const awkwardQuotedCaption = /^['"`]/.test(title) || /'\s*-\s*/.test(title);
    const visualArtifactTitle =
      /\?--|--|\b(survivors|orphans|regt\.|glass negatives?|engraving|print)\b/i.test(title) &&
      incidentMatches < 2;
    const visualDescriptionMetadata = visualCaptionPattern.test(metadata);
    const publicationTitle =
      /\b(journal|gazette|herald|times|tribune|chronicle|register|bulletin)\b/i.test(title) &&
      incidentMatches < 1 &&
      narrativeCount < appConfig.storyLeadMinNarrativeSentences;
    const objectOrPlaceLabel =
      nonStoryLeadPattern.test(title) &&
      incidentMatches < 1 &&
      narrativeCount < appConfig.storyLeadMinNarrativeSentences;
    const thinShortTitle =
      tokenize(title).length <= 4 &&
      requiredMatches < 1 &&
      incidentMatches < 1 &&
      narrativeCount < appConfig.storyLeadMinNarrativeSentences;

    return (
      captionPrefix ||
      captionPhrase ||
      awkwardQuotedCaption ||
      visualArtifactTitle ||
      visualDescriptionMetadata ||
      publicationTitle ||
      objectOrPlaceLabel ||
      thinShortTitle
    );
  }

  private categoryLeadPhrase(category: string): string {
    const normalized = normalizeText(category);
    if (normalized.includes("crime")) {
      return "a documented crime case";
    }
    if (normalized.includes("disappearance") || normalized.includes("death")) {
      return "a documented disappearance or strange death case";
    }
    if (normalized.includes("folklore") || normalized.includes("legend")) {
      return "a legend tied to real witnesses, places, or reporting";
    }
    if (/\b(witch|devil|demon|ghost|creature|cryptid)\b/.test(normalized)) {
      return "a named folklore or haunting case tied to a real place or witness tradition";
    }
    if (normalized.includes("photograph")) {
      return "a case built around a surviving eerie image";
    }
    if (normalized.includes("artifact") || normalized.includes("object")) {
      return "an object-centered case with a real physical item behind it";
    }
    if (normalized.includes("institution") || normalized.includes("building") || normalized.includes("place")) {
      return "a named institution or place with a documented unsettling history";
    }
    if (normalized.includes("war") || normalized.includes("military")) {
      return "a documented war or military incident";
    }
    if (normalized.includes("government")) {
      return "an official-file case built around records, hearings, or investigations";
    }
    if (normalized.includes("industrial")) {
      return "a documented industrial catastrophe";
    }
    if (normalized.includes("aviation")) {
      return "a documented aviation disaster";
    }
    if (normalized.includes("marine")) {
      return "a documented sinking, wreck, or maritime disaster";
    }
    return "a documented expedition or survival incident";
  }

  private categoryScarySentence(recipe: DiscoveryRecipe, title: string, asset: EvidenceBundleAsset): string {
    const evidencePhrase =
      asset.assetType === "official-report"
        ? "official reports and aftermath material still survive"
        : asset.assetType === "newspaper"
          ? "newspaper reporting still pins the case to a real date, place, and physical scene"
          : asset.classification === "actual-case"
            ? "real archival material still points directly at the case itself"
            : "the surviving place or object can still be shown";
    switch (recipe.topicFamily) {
      case "crime":
        return `What makes ${title} hard to shake is that ${evidencePhrase}, so the violence or disappearance never feels abstract`;
      case "folklore":
        return `What makes ${title} worth a closer look is that the legend is tied to a real place, witness trail, or old reporting instead of a loose retelling`;
      case "eerie-photograph":
        return `The unsettling part is that the image itself still exists, giving the case a real visual object to keep returning to`;
      case "artifact-object":
        return `The disturbing detail is the object itself: something tangible survives, which keeps the story grounded in a real item instead of pure rumor`;
      case "institution-place":
        return `The story works because the location is concrete, and the building or grounds can still carry the weight of what happened there`;
      case "war-military":
        return `The disturbing part is the mix of official records and aftermath imagery, which keeps the incident from drifting into anonymous history`;
      case "government-archive":
        return `What makes it memorable is the paper trail itself, because the records suggest a real event serious enough to leave an official file behind`;
      case "industrial-disaster":
        return `The physical aftermath is the hook here: fire, collapse, wreckage, or trapped victims leave behind a concrete scene to narrate`;
      case "transport-disaster":
        return `The strongest angle is the physical aftermath, because the surviving crash or wreck material gives the story a visible end point`;
      case "expedition-survival":
      default:
        return `The case sticks because the terrain, recovery, and final sequence of events can still be walked through step by step`;
    }
  }

  private evidenceValueSentence(recipe: DiscoveryRecipe, asset: EvidenceBundleAsset): string {
    const assetPhrase =
      asset.assetType === "official-report"
        ? "reports or investigative pages"
        : asset.assetType === "newspaper"
          ? "newspaper coverage"
          : asset.classification === "actual-case"
            ? "case-linked photographs or scans"
            : asset.classification === "actual-location"
              ? "real place imagery"
              : "archival material";
    switch (recipe.topicFamily) {
      case "transport-disaster":
        return `It is still worth a video, but only as one lane in the mix, because ${assetPhrase} gives it solid documentary support without letting wrecks dominate the queue`;
      case "folklore":
        return `It is worth a video because there is enough real archival support to treat it as a documented place-bound legend instead of vague spooky filler`;
      default:
        return `It is worth a video because ${assetPhrase} already suggest a real evidence trail and stronger documentary visuals than a thin mystery lead`;
    }
  }
}

