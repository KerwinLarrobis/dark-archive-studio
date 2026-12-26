import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { appConfig } from "../config.js";

export const ensureDir = async (directory: string): Promise<void> => {
  await mkdir(directory, { recursive: true });
};

export const readJsonFile = async <T>(filePath: string): Promise<T> => {
  const contents = await readFile(filePath, "utf8");
  return JSON.parse(contents) as T;
};

export const writeJsonFile = async (filePath: string, payload: unknown): Promise<void> => {
  await ensureDir(path.dirname(filePath));
  await writeFile(filePath, JSON.stringify(payload, null, 2), "utf8");
};

export const writeTextFile = async (filePath: string, contents: string): Promise<void> => {
  await ensureDir(path.dirname(filePath));
  await writeFile(filePath, contents, "utf8");
};

const normalizeSlashPath = (value: string): string => value.replace(/\\/g, "/");

const isWithin = (parent: string, child: string): boolean => {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
};

const knownDataPrefixes = new Set([
  "projects",
  "cache",
  "candidate-previews",
  "input"
]);

const normalizeStoredDataPath = (value: string): string => {
  const normalized = normalizeSlashPath(value).replace(/^\.\//, "");
  if (normalized.startsWith("data/")) {
    return normalized.slice("data/".length);
  }

  const externalDataMatch = normalized.match(/(?:\.\.\/)+data\/(.+)/);
  if (externalDataMatch?.[1]) {
    return externalDataMatch[1];
  }

  return normalized;
};

const looksDataRelative = (value: string): boolean => {
  const normalized = normalizeStoredDataPath(value);
  const topLevel = normalized.split("/")[0]?.toLowerCase();
  return Boolean(topLevel && knownDataPrefixes.has(topLevel));
};

export const toRepoRelative = (absolutePath: string): string => {
  const resolved = path.resolve(absolutePath);
  if (resolved === path.resolve(appConfig.dataDir) || isWithin(appConfig.dataDir, resolved)) {
    return normalizeSlashPath(path.relative(appConfig.dataDir, resolved));
  }

  return normalizeSlashPath(path.relative(appConfig.repoRoot, resolved));
};

export const fromRepoRelative = (relativePath: string): string => {
  if (path.isAbsolute(relativePath)) {
    return relativePath;
  }

  const normalized = normalizeStoredDataPath(relativePath);
  const dataResolved = path.resolve(appConfig.dataDir, normalized);
  if (looksDataRelative(normalized) || existsSync(dataResolved)) {
    return dataResolved;
  }

  return path.resolve(appConfig.repoRoot, normalized);
};

export const mediaUrlForPath = (relativePath?: string): string | undefined => {
  if (!relativePath) {
    return undefined;
  }

  const normalized = normalizeStoredDataPath(relativePath);
  return `/media/${normalized}`;
};
