import type { RiskAssessment, StoryPacket, StorySeed } from "@dark-archive/shared";

const hardBlockPatterns = [
  /\b(?:graphic gore)\b/i,
  /\b(?:active investigation)\b/i,
  /\b(?:active missing persons?)\b/i,
  /\b(?:missing child)\b/i,
  /\b(?:mass shooting)\b/i,
  /\b(?:terror(?:ist|ism| attack)?)\b/i,
  /\b(?:current tragedy)\b/i,
  /\b(?:real[- ]time tragedy)\b/i
];

const warningPatterns: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\b(?:murder|killing|violent death|execution)\b/i, label: "older violence or death is present; keep the tone restrained" },
  { pattern: /\b(?:war|battle|military loss)\b/i, label: "military loss or violence is present; keep focus on atmosphere" },
  { pattern: /\b(?:current|ongoing)\b|20(?:2[3-9]|3\d)\b/i, label: "more recent material; avoid sounding exploitative" }
];

export class RiskFilter {
  assess(story: StorySeed | StoryPacket): RiskAssessment {
    const haystack = [
      story.title,
      story.overview,
      ...story.keyFacts,
      ...story.notableMoments
    ]
      .join(" ")
      .toLowerCase();

    const reasons = hardBlockPatterns.filter((pattern) => pattern.test(haystack)).map((pattern) => pattern.source);
    const warnings = Array.from(
      new Set([
        ...warningPatterns.filter((entry) => entry.pattern.test(haystack)).map((entry) => entry.label),
        ...story.keyFacts
          .filter((fact) => /\bdeath|killer|murder|violence|execution|battle\b/i.test(fact))
          .map((fact) => `Review tone around: ${fact}`)
      ])
    );

    return {
      approved: reasons.length === 0,
      reasons,
      warnings
    };
  }
}
