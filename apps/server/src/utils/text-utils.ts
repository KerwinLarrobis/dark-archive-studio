import { slugify } from "@dark-archive/shared";

export const stripHtml = (value: string): string => value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

export const countWords = (value: string): number => {
  const matches = value.trim().match(/\b[\w'-]+\b/g);
  return matches?.length ?? 0;
};

export const splitIntoSentences = (value: string): string[] =>
  value
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((segment) => segment.trim())
    .filter(Boolean);

export const sanitizeFilename = (value: string): string => slugify(value) || "artifact";

export const sanitizeWindowsFilename = (value: string): string => {
  const cleaned = value
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[-. ]+$/g, "");
  const safe = cleaned || "Untitled Video";
  const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(safe) ? `${safe} video` : safe;
  return reserved.slice(0, 180);
};

export const escapeDrawtext = (value: string): string =>
  value
    .replace(/\\/g, "\\\\")
    .replace(/:/g, "\\:")
    .replace(/'/g, "\\'")
    .replace(/%/g, "\\%")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]")
    .replace(/\n/g, "\\n");

export const drawtextFontPath = (fontPath: string): string => fontPath.replace(/\\/g, "/").replace(":", "\\:");

export const escapeFfmpegFilterPath = (filePath: string): string =>
  filePath.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");

export const limitWords = (value: string, maxWords: number): string => {
  const words = value.trim().split(/\s+/);
  if (words.length <= maxWords) {
    return value.trim();
  }

  return `${words.slice(0, maxWords).join(" ")}...`;
};

export const titleCaps = (value: string): string =>
  value
    .split(/\s+/)
    .map((word) => (word.length <= 3 ? word.toUpperCase() : word[0]?.toUpperCase() + word.slice(1)))
    .join(" ");
