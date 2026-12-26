export const STORY_LANES = [
  {
    id: "real-haunted-history",
    label: "Real Haunted History",
    description: "Historic sites, institutions, and events with documented eerie reputations."
  },
  {
    id: "strange-newspaper-files",
    label: "Strange Newspaper Files",
    description: "Old news oddities, local rumors, and unexplained archive stories."
  },
  {
    id: "regional-legends",
    label: "Regional Legends",
    description: "Folklore tied to real places, roads, towns, and landmarks."
  },
  {
    id: "dark-archive",
    label: "Dark Archive",
    description: "Abandoned towns, dark history, lost settlements, and forgotten places."
  }
] as const;

export const DISCOVERY_LANES = [
  {
    id: "legends-folklore",
    label: "Legends / Folklore",
    description: "Real-place legends, hauntings, local panic stories, and folklore-backed documentary leads."
  },
  {
    id: "haunted-institutions",
    label: "Haunted Places / Institutions",
    description: "Asylums, hospitals, prisons, hotels, orphanages, and other eerie institutions with grounded history."
  },
  {
    id: "unexplained-cases",
    label: "Unexplained Cases",
    description: "Disappearances, strange deaths, witness-heavy mysteries, and unexplained events with real narrative material."
  },
  {
    id: "disturbing-history",
    label: "Disturbing Historical Incidents",
    description: "Dark historical case files, inquests, fires, panics, and unsettling newspaper-backed incidents."
  },
  {
    id: "government-secrecy",
    label: "Government Secrecy / Institutional Horror",
    description: "Institutional darkness, official inquiries, secrecy, experiments, and file-heavy horror-adjacent cases."
  },
  {
    id: "expedition-mysteries",
    label: "Expeditions / Survival Mysteries",
    description: "Lost expeditions, survival mysteries, recovery stories, and wilderness disappearances."
  },
  {
    id: "eerie-local-history",
    label: "Eerie Local History",
    description: "Strange buildings, objects, photographs, local-history cases, and documentary-ready place stories."
  },
  {
    id: "recent-cases",
    label: "Recent Cases (Advanced)",
    description: "Optional recent-case discovery for strong eerie fits only; not part of the default broad discovery mix."
  }
] as const;

export const VARIANT_PRESETS = {
  short: {
    id: "short",
    label: "Shorts",
    width: 1080,
    height: 1920,
    fps: 30,
    targetWords: 125
  }
} as const;

export const MUSIC_MOODS = [
  "haunted-ghostly",
  "demonic-ritual",
  "abandoned-lonely",
  "woods-night",
  "folk-horror",
  "mystery-investigation",
  "sacred-dread",
  "desert-ruin"
] as const;

export const CANDIDATE_STATES = ["ungenerated", "approved", "generating", "generated", "rejected", "archived"] as const;

export const PIPELINE_STEP_ORDER = [
  "story",
  "risk",
  "research",
  "scripts",
  "narration",
  "assets",
  "scenes",
  "sound",
  "render",
  "metadata",
  "package"
] as const;
