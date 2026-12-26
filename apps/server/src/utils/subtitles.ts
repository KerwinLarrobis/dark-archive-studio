import type { SubtitleCue, SubtitleProfile } from "@dark-archive/shared";
import { appConfig } from "../config.js";

const pad = (value: number, size = 2): string => value.toString().padStart(size, "0");

const formatTime = (ms: number, separator: "," | "." = ","): string => {
  const totalSeconds = Math.floor(ms / 1000);
  const milliseconds = ms % 1000;
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);

  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}${separator}${pad(milliseconds, 3)}`;
};

const formatAssTime = (ms: number): string => {
  const totalCentiseconds = Math.floor(ms / 10);
  const centiseconds = totalCentiseconds % 100;
  const totalSeconds = Math.floor(totalCentiseconds / 100);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);

  return `${hours}:${pad(minutes)}:${pad(seconds)}.${pad(centiseconds)}`;
};

export const cuesToSrt = (cues: SubtitleCue[]): string =>
  cues
    .map(
      (cue, index) =>
        `${index + 1}\n${formatTime(cue.startMs)} --> ${formatTime(cue.endMs)}\n${cue.text.trim()}\n`
    )
    .join("\n");

export const cuesToVtt = (cues: SubtitleCue[]): string =>
  `WEBVTT\n\n${cues
    .map((cue) => `${formatTime(cue.startMs, ".")} --> ${formatTime(cue.endMs, ".")}\n${cue.text.trim()}\n`)
    .join("\n")}`;

const emphasisPattern =
  /\b(wrong|watching|watched|doll|figure|shadow|ghost|door|stairs|hallway|monster|devil|witch|demon|road|photo|apologize|answered|moving|breathing|there)\b/i;

const wrapCueText = (value: string, maxCharsPerLine = appConfig.subtitleMaxCharsPerLine, maxLines = appConfig.subtitleMaxLines): string => {
  const words = value.trim().split(/\s+/);
  const lines: string[] = [];
  let currentWords: string[] = [];

  for (let index = 0; index < words.length; index += 1) {
    const word = words[index]!;
    const next = [...currentWords, word].join(" ");
    if (currentWords.length === 0 || next.length <= maxCharsPerLine) {
      currentWords.push(word);
      continue;
    }

    lines.push(currentWords.join(" "));
    currentWords = [word];
    if (lines.length === maxLines - 1) {
      currentWords = [word, ...words.slice(index + 1)];
      break;
    }
  }

  if (currentWords.length > 0) {
    lines.push(currentWords.join(" "));
  }

  if (lines.length > maxLines) {
    const merged = lines.slice(0, maxLines - 1);
    merged.push(lines.slice(maxLines - 1).join(" "));
    return merged.join("\\N");
  }

  return lines.join("\\N");
};

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);

const lineLengths = (text: string): number[] => text.split("\\N").map((line) => line.replace(/\{[^}]+\}/g, "").trim().length);

const emphasizeText = (text: string): string => {
  const match = text.match(emphasisPattern);
  if (!match?.[0]) {
    return text;
  }

  return text.replace(match[0], `{\\b1\\c&H00DBE9FF&}${match[0]}{\\r}`);
};

const sanitizeAssText = (text: string): string => text.replace(/\{/g, "(").replace(/\}/g, ")");

export const buildSubtitleProfile = (cues: SubtitleCue[]): SubtitleProfile => {
  const wrapped = cues.map((cue) => wrapCueText(cue.text));
  const averageLineLength =
    wrapped.length > 0
      ? wrapped.flatMap((text) => lineLengths(text)).reduce((sum, length) => sum + length, 0) / Math.max(wrapped.flatMap((text) => lineLengths(text)).length, 1)
      : 0;
  const longCuePenalty = wrapped.filter((text) => lineLengths(text).some((length) => length > appConfig.subtitleMaxCharsPerLine)).length * 6;
  const durationPenalty = cues.filter((cue) => cue.endMs - cue.startMs < 900).length * 5;
  const readabilityScore = clamp(Math.round(96 - Math.max(0, averageLineLength - 10) * 2.4 - longCuePenalty - durationPenalty), 48, 99);

  return {
    fontName: appConfig.subtitleFontName,
    fontSize: appConfig.subtitleFontSize,
    maxCharsPerLine: appConfig.subtitleMaxCharsPerLine,
    maxLines: appConfig.subtitleMaxLines,
    marginL: appConfig.subtitleMarginSide,
    marginR: appConfig.subtitleMarginSide,
    marginV: appConfig.subtitleMarginV,
    readabilityScore
  };
};

export const cuesToAss = (cues: SubtitleCue[], profile: SubtitleProfile = buildSubtitleProfile(cues)): string => {
  const header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    "PlayResX: 1080",
    "PlayResY: 1920",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding",
    `Style: Shorts,${profile.fontName},${profile.fontSize},&H00FFF8EE,&H00FFF8EE,&H00000000,&H6A050505,-1,0,0,0,100,100,0.2,0,1,5.6,1.4,2,${profile.marginL},${profile.marginR},${profile.marginV},1`,
    "",
    "[Events]",
    "Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text"
  ];

  const events = cues.map((cue) => {
    const text = emphasizeText(sanitizeAssText(wrapCueText(cue.text, profile.maxCharsPerLine, profile.maxLines))).replace(/\n/g, "\\N");
    return `Dialogue: 0,${formatAssTime(cue.startMs)},${formatAssTime(cue.endMs)},Shorts,,0,0,0,,${text}`;
  });

  return [...header, ...events, ""].join("\n");
};
