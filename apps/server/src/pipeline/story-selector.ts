import type { GenerationRequest, StorySeed } from "@dark-archive/shared";
import { appConfig } from "../config.js";

export class StorySelector {
  listStories(): StorySeed[] {
    return appConfig.seedStories;
  }

  getStory(storyId: string): StorySeed {
    const exact = appConfig.seedStories.find((story) => story.id === storyId);
    if (!exact) {
      throw new Error(`Unknown story seed: ${storyId}`);
    }

    return exact;
  }

  selectStory(request: GenerationRequest): StorySeed {
    if (request.storyId) {
      return this.getStory(request.storyId);
    }

    const pool = request.lane
      ? appConfig.seedStories.filter((story) => story.lane === request.lane)
      : appConfig.seedStories;

    if (pool.length === 0) {
      throw new Error(`No story seeds available for lane ${request.lane}`);
    }

    const index = Math.floor(Math.random() * pool.length);
    return pool[index] as StorySeed;
  }
}
