import path from "node:path";
import type { ResearchPack, StoryPacket, StorySeed } from "@dark-archive/shared";
import { laneLabel } from "../services/project-repository.js";
import { writeJsonFile, writeTextFile } from "../utils/fs-utils.js";
import { deriveStoryProfile } from "./story-profile.js";

export class ResearchPackGenerator {
  buildStoryPacket(story: StorySeed): StoryPacket {
    const profile = deriveStoryProfile(story);
    return {
      storyId: story.id,
      lane: story.lane,
      packId: profile.packId,
      title: story.title,
      location: story.location,
      era: story.era,
      hook: story.hook,
      overview: story.overview,
      tone: story.tone,
      keyFacts: story.keyFacts,
      notableMoments: story.notableMoments,
      sourceList: story.sourceList,
      visualQueries: story.visualQueries,
      sfxHints: story.sfxHints,
      tags: profile.tags,
      musicMood: profile.musicMood,
      visualStyle: profile.visualStyle
    };
  }

  buildPreview(story: StoryPacket, warnings: string[]): ResearchPack {
    return {
      summary: `${story.title} is a ${laneLabel(story.lane).toLowerCase()} story anchored to ${story.location}. ${story.overview}`,
      whyItWorks: [
        `It belongs to the ${laneLabel(story.lane)} lane and is tied to ${story.location}.`,
        "The setup is compact enough to review before spending on narration or video render.",
        "Its beats support literal still-image choices instead of relying on vague mood alone.",
        "The story has enough documentary texture to feel eerie without drifting into meta commentary."
      ],
      keyFacts: [...story.keyFacts, ...story.notableMoments],
      visualBrief: [
        `Lead with literal visuals for ${story.location} and the main entity/object/place in the script.`,
        `Use ${story.era} as a tone anchor instead of padding the script with explanation.`,
        "Keep the beat plan tight enough that each line suggests a visible still or archival detail."
      ],
      sourceList: story.sourceList,
      warnings
    };
  }

  async generate(projectDir: string, story: StoryPacket, warnings: string[]): Promise<ResearchPack> {
    const researchPack = this.buildPreview(story, warnings);

    const researchDir = path.join(projectDir, "research");
    const markdown = [
      `# ${story.title}`,
      "",
      `Lane: ${laneLabel(story.lane)}`,
      `Location: ${story.location}`,
      `Era: ${story.era}`,
      "",
      "## Summary",
      researchPack.summary,
      "",
      "## Why It Works",
      ...researchPack.whyItWorks.map((line) => `- ${line}`),
      "",
      "## Key Facts",
      ...researchPack.keyFacts.map((line) => `- ${line}`),
      "",
      "## Visual Brief",
      ...researchPack.visualBrief.map((line) => `- ${line}`),
      "",
      "## Sources",
      ...researchPack.sourceList.map((source) => `- ${source.title} (${source.publisher}) ${source.url}`),
      "",
      "## Warnings",
      ...(researchPack.warnings.length > 0 ? researchPack.warnings.map((line) => `- ${line}`) : ["- None"])
    ].join("\n");

    await writeJsonFile(path.join(researchDir, "research-pack.json"), researchPack);
    await writeTextFile(path.join(researchDir, "research-pack.md"), markdown);

    return researchPack;
  }
}
