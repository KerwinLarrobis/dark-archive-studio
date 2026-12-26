import path from "node:path";
import { type MetadataArtifact, type ResearchPack, type ScriptArtifact, type StoryPacket } from "@dark-archive/shared";
import { laneLabel } from "../services/project-repository.js";
import { writeJsonFile, writeTextFile } from "../utils/fs-utils.js";

const shortLocation = (story: StoryPacket): string => story.location.split(",")[0]!.trim();

const buildTitleOptions = (story: StoryPacket): string[] => {
  const place = shortLocation(story);
  if (story.tags.includes("doll") || story.tags.includes("cursed-object")) {
    return [
      `Why Robert The Doll Still Makes People Apologize`,
      `The Doll In Key West People Still Try Not To Offend`,
      `Why This Doll In ${place} Still Feels Wrong`,
      `People Still Leave Robert The Doll Nervous`
    ];
  }

  if (story.tags.includes("photo") && story.tags.includes("figure")) {
    return [
      `The Photograph That Still Haunts ${place}`,
      `Why That Staircase Photo Still Feels Wrong`,
      `The Figure In The Photo Nobody Can Explain`,
      `${place}'s Most Unsettling Photograph`
    ];
  }

  if (story.tags.includes("creature")) {
    return [
      `What People Said Was Waiting In ${place}`,
      `The Creature Story That Made ${place} Feel Wrong`,
      `Why Witnesses In ${place} Described The Same Thing`,
      `The Thing In ${place} That Never Sounded Human`
    ];
  }

  if (story.tags.includes("demon") || story.tags.includes("witch") || story.tags.includes("ritual")) {
    return [
      `The Story People In ${place} Still Lower Their Voice To Tell`,
      `What Was Supposed To Show Up After Dark In ${place}`,
      `${place}'s Darkest Folklore Still Sounds Wrong`,
      `Why This Story In ${place} Never Sounds Safe`
    ];
  }

  if (story.tags.includes("hospital") || story.tags.includes("military")) {
    return [
      `Why ${place} Still Feels Occupied After Dark`,
      `The Figure Story That Made ${place} Worse At Night`,
      `What Kept Moving Inside ${place}`,
      `The Night Story That Never Left ${place}`
    ];
  }

  return [
    `Why ${place} Still Feels Wrong After Dark`,
    `The Story That Still Clings To ${place}`,
    `What People In ${place} Never Quite Explained`,
    `${place}: The Story That Won't Stay Buried`
  ];
};

const buildThumbnailIdeas = (story: StoryPacket): string[] => {
  if (story.tags.includes("doll") || story.tags.includes("cursed-object")) {
    return ["PEOPLE STILL APOLOGIZE TO IT", "WHY DOES THIS DOLL FEEL WRONG?", "THE CURSED DOLL IN KEY WEST"];
  }

  if (story.tags.includes("photo") && story.tags.includes("figure")) {
    return ["WHO IS ON THE STAIRS?", "THAT FIGURE WASN'T ALONE", "THE PHOTO STILL LOOKS WRONG"];
  }

  if (story.tags.includes("creature")) {
    return ["THEY ALL SAW THE SAME THING", "SOMETHING WAITED IN THE DARK", "THE LEGEND GOT TOO SPECIFIC"];
  }

  if (story.tags.includes("demon") || story.tags.includes("witch")) {
    return ["DON'T SAY ITS NAME TWICE", "THIS STORY GETS WORSE AT NIGHT", "SOMETHING ANSWERED THERE"];
  }

  if (story.tags.includes("hospital") || story.tags.includes("military")) {
    return ["THE BUILDING STILL FELT OCCUPIED", "SOMETHING WAS STILL ON DUTY", "THAT CORRIDOR WASN'T EMPTY"];
  }

  return ["THE PLACE STILL FEELS WRONG", "ONE DETAIL MAKES IT WORSE", "THE STORY NEVER LET GO"];
};

export class MetadataGenerator {
  async generate(
    projectDir: string,
    story: StoryPacket,
    research: ResearchPack,
    script: ScriptArtifact
  ): Promise<MetadataArtifact> {
    const titleOptions = buildTitleOptions(story);

    const metadata: MetadataArtifact = {
      title: titleOptions[0]!,
      titleOptions,
      description: [
        research.summary,
        "",
        script.referenceManifestId ? `Reference manifest: ${script.referenceManifestId}` : undefined,
        `Story lane: ${laneLabel(story.lane)}`,
        `Location: ${story.location}`,
        "",
        "Sources:",
        ...story.sourceList.map((source) => `- ${source.title} (${source.publisher}) ${source.url}`),
        "",
        `Short script words: ${script.wordCount}`
      ]
        .filter(Boolean)
        .join("\n"),
      thumbnailTextIdeas: buildThumbnailIdeas(story),
      summary: research.summary,
      introHookTitle: script.introHookTitle,
      introHookBody: script.introHookBody,
      engagement: {
        hookStrength: script.quality.hookStrength,
        firstThreeSecondsScore: script.quality.firstThreeSecondsScore,
        pacingScore: script.quality.pacingScore,
        endingStrength: script.quality.endingStrength,
        visualPayoffDensity: script.quality.visualPayoffDensity,
        subtitleReadability: script.quality.subtitleReadability,
        overallScore: script.quality.overallScore
      }
    };

    await writeJsonFile(path.join(projectDir, "metadata", "metadata.json"), metadata);
    await writeTextFile(
      path.join(projectDir, "metadata", "metadata.txt"),
      [
        `Primary Title: ${metadata.title}`,
        "",
        "Title Options:",
        ...metadata.titleOptions.map((title) => `- ${title}`),
        "",
        "Thumbnail Text Ideas:",
        ...metadata.thumbnailTextIdeas.map((idea) => `- ${idea}`),
        "",
        "Description:",
        metadata.description,
        "",
        `Intro hook: ${metadata.introHookTitle ?? "n/a"}`,
        `Intro teaser: ${metadata.introHookBody ?? "n/a"}`,
        `Engagement score: ${metadata.engagement.overallScore}`
      ].join("\n")
    );

    return metadata;
  }
}
