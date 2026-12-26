import { existsSync } from "node:fs";
import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { ProjectRecord, StoryCandidate } from "@dark-archive/shared";
import { appConfig } from "../config.js";
import { fromRepoRelative } from "../utils/fs-utils.js";
import { CandidateRepository } from "./candidate-repository.js";
import { ProjectRepository } from "./project-repository.js";

interface StorageBucketSummary {
  label: string;
  path: string;
  fileCount: number;
  totalBytes: number;
  referencedFileCount?: number;
  referencedBytes?: number;
  unusedFileCount?: number;
  unusedBytes?: number;
  notes?: string;
}

const audioExtensions = new Set([".wav", ".mp3", ".aac", ".m4a", ".flac", ".ogg", ".oga"]);

export interface StorageSummary {
  scannedAt: string;
  generatedProjectCount: number;
  candidateCounts: Record<StoryCandidate["state"], number>;
  projectDirectories: StorageBucketSummary & {
    orphanDirectoryCount: number;
    orphanDirectoryBytes: number;
  };
  candidateUploads: StorageBucketSummary;
  candidatePreviewAssets: StorageBucketSummary;
  cachedAudioPreviews: StorageBucketSummary;
  cachedAudioLibrary: StorageBucketSummary;
  looseTempAudio: StorageBucketSummary;
  narrationCache: StorageBucketSummary;
  aiImageCache: StorageBucketSummary;
}

export interface StorageCleanupResult {
  action:
    | "clear-stale-audio-previews"
    | "clear-unused-audio-library"
    | "clear-unused-candidate-assets"
    | "clear-stale-temp-audio"
    | "clear-ai-image-cache"
    | "remove-orphan-project-dirs"
    | "prune-project-history";
  deletedCount: number;
  deletedBytes: number;
  deletedProjectIds?: string[];
  keptProjectIds?: string[];
  keepLatest?: number;
}

interface ReferenceSets {
  candidateAssetPaths: Set<string>;
  audioPreviewPaths: Set<string>;
  audioLibraryPaths: Set<string>;
}

const isExternalPath = (value: string): boolean => /^https?:\/\//i.test(value) || /^local:\/\//i.test(value);

const normalizePath = (value: string): string => path.normalize(value);

const toAbsolutePath = (value?: string): string | undefined => {
  if (!value?.trim() || isExternalPath(value)) {
    return undefined;
  }

  if (path.isAbsolute(value)) {
    return normalizePath(value);
  }

  return normalizePath(fromRepoRelative(value));
};

const isWithin = (baseDir: string, targetPath: string): boolean => {
  const normalizedBase = `${normalizePath(baseDir)}${path.sep}`;
  const normalizedTarget = normalizePath(targetPath);
  return normalizedTarget === normalizePath(baseDir) || normalizedTarget.startsWith(normalizedBase);
};

const readFilesRecursive = async (directory: string): Promise<string[]> => {
  if (!existsSync(directory)) {
    return [];
  }

  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const absolutePath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        return await readFilesRecursive(absolutePath);
      }

      return [absolutePath];
    })
  );

  return nested.flat();
};

const sumFileStats = async (files: string[]): Promise<{ fileCount: number; totalBytes: number }> => {
  let totalBytes = 0;
  for (const filePath of files) {
    try {
      totalBytes += (await stat(filePath)).size;
    } catch {
      continue;
    }
  }

  return {
    fileCount: files.length,
    totalBytes
  };
};

const splitByReference = async (
  files: string[],
  referencedPaths: Set<string>
): Promise<{
  referencedFiles: string[];
  unusedFiles: string[];
  referencedBytes: number;
  unusedBytes: number;
}> => {
  const referencedFiles: string[] = [];
  const unusedFiles: string[] = [];
  let referencedBytes = 0;
  let unusedBytes = 0;

  for (const filePath of files) {
    const normalized = normalizePath(filePath);
    const isReferenced = referencedPaths.has(normalized);
    try {
      const fileSize = (await stat(filePath)).size;
      if (isReferenced) {
        referencedFiles.push(filePath);
        referencedBytes += fileSize;
      } else {
        unusedFiles.push(filePath);
        unusedBytes += fileSize;
      }
    } catch {
      if (isReferenced) {
        referencedFiles.push(filePath);
      } else {
        unusedFiles.push(filePath);
      }
    }
  }

  return { referencedFiles, unusedFiles, referencedBytes, unusedBytes };
};

export class StorageService {
  constructor(
    private readonly candidateRepository: CandidateRepository,
    private readonly projectRepository: ProjectRepository
  ) {}

  private async collectReferences(candidates: StoryCandidate[], projects: ProjectRecord[]): Promise<ReferenceSets> {
    const candidateAssetPaths = new Set<string>();
    const audioPreviewPaths = new Set<string>();
    const audioLibraryPaths = new Set<string>();

    const trackPath = (value: string | undefined, bucket: Set<string>, rootDir: string): void => {
      const absolutePath = toAbsolutePath(value);
      if (!absolutePath || !existsSync(absolutePath) || !isWithin(rootDir, absolutePath)) {
        return;
      }
      bucket.add(absolutePath);
    };

    for (const candidate of candidates) {
      for (const visual of candidate.visualOptions ?? []) {
        const rootDir =
          visual.provider === "local-upload"
            ? visual.mediaKind === "video"
              ? appConfig.uploadedVideosDir
              : appConfig.uploadedImagesDir
            : appConfig.candidatePreviewsDir;
        trackPath(visual.localPath, candidateAssetPaths, rootDir);
        trackPath(visual.preparedPath, candidateAssetPaths, rootDir);
      }

      for (const choice of candidate.editorialAudioPlan?.suggestedMusic ?? []) {
        trackPath(choice.previewPath, audioPreviewPaths, path.join(appConfig.cacheDir, "editorial-audio-previews"));
        trackPath(choice.localPath, audioLibraryPaths, appConfig.remoteAudioCacheDir);
      }

      for (const cue of candidate.editorialAudioPlan?.cueSuggestions ?? []) {
        trackPath(cue.previewPath, audioPreviewPaths, path.join(appConfig.cacheDir, "editorial-audio-previews"));
        trackPath(cue.localPath, audioLibraryPaths, appConfig.remoteAudioCacheDir);
      }
    }

    for (const project of projects) {
      trackPath(project.soundDesign?.short?.musicTrackPath, audioLibraryPaths, appConfig.remoteAudioCacheDir);
      trackPath(project.soundDesign?.short?.ambienceTrackPath, audioLibraryPaths, appConfig.remoteAudioCacheDir);
    }

    return { candidateAssetPaths, audioPreviewPaths, audioLibraryPaths };
  }

  async getSummary(): Promise<StorageSummary> {
    const [candidates, projects] = await Promise.all([
      this.candidateRepository.listCandidates(),
      this.projectRepository.listProjects()
    ]);

    const references = await this.collectReferences(candidates, projects);
    const projectDirs = (await readdir(appConfig.projectsDir, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(appConfig.projectsDir, entry.name));
    const orphanProjectDirs: string[] = [];
    let orphanProjectDirBytes = 0;

    for (const directory of projectDirs) {
      const manifestPath = path.join(directory, "project.json");
      if (existsSync(manifestPath)) {
        continue;
      }

      orphanProjectDirs.push(directory);
      orphanProjectDirBytes += (await sumFileStats(await readFilesRecursive(directory))).totalBytes;
    }

    const previewAssetsDir = appConfig.candidatePreviewsDir;
    const uploadedImagesDir = appConfig.uploadedImagesDir;
    const uploadedVideosDir = appConfig.uploadedVideosDir;
    const previewFiles = await readFilesRecursive(path.join(appConfig.cacheDir, "editorial-audio-previews"));
    const audioLibraryFiles = await readFilesRecursive(appConfig.remoteAudioCacheDir);
    const candidatePreviewFiles = await readFilesRecursive(previewAssetsDir);
    const uploadedImageFiles = await readFilesRecursive(uploadedImagesDir);
    const uploadedVideoFiles = await readFilesRecursive(uploadedVideosDir);
    const looseTempAudioFiles = (await readdir(appConfig.cacheDir, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && audioExtensions.has(path.extname(entry.name).toLowerCase()))
      .map((entry) => path.join(appConfig.cacheDir, entry.name));
    const uploadFiles = [...uploadedImageFiles, ...uploadedVideoFiles];
    const candidateAssetFiles = candidatePreviewFiles;
    const narrationCacheFiles = await readFilesRecursive(appConfig.narrationCacheDir);
    const aiImageCacheFiles = await readFilesRecursive(appConfig.aiImageCacheDir);

    const [previewRefSplit, audioLibrarySplit, uploadSplit, candidateAssetSplit] = await Promise.all([
      splitByReference(previewFiles, references.audioPreviewPaths),
      splitByReference(audioLibraryFiles, references.audioLibraryPaths),
      splitByReference(uploadFiles, references.candidateAssetPaths),
      splitByReference(candidateAssetFiles, references.candidateAssetPaths),
    ]);

    const [projectOutputStats, uploadStats, candidateAssetStats, previewStats, audioLibraryStats, looseTempAudioStats, narrationStats, aiImageStats] = await Promise.all([
      sumFileStats((await Promise.all(projectDirs.map((directory) => readFilesRecursive(directory)))).flat()),
      sumFileStats(uploadFiles),
      sumFileStats(candidateAssetFiles),
      sumFileStats(previewFiles),
      sumFileStats(audioLibraryFiles),
      sumFileStats(looseTempAudioFiles),
      sumFileStats(narrationCacheFiles),
      sumFileStats(aiImageCacheFiles)
    ]);

    const candidateCounts: Record<StoryCandidate["state"], number> = {
      ungenerated: 0,
      approved: 0,
      generating: 0,
      generated: 0,
      rejected: 0,
      archived: 0
    };
    candidates.forEach((candidate) => {
      candidateCounts[candidate.state] += 1;
    });

    return {
      scannedAt: new Date().toISOString(),
      generatedProjectCount: projects.length,
      candidateCounts,
      projectDirectories: {
        label: "Project outputs",
        path: appConfig.projectsDir,
        fileCount: projectDirs.length,
        totalBytes: projectOutputStats.totalBytes,
        orphanDirectoryCount: orphanProjectDirs.length,
        orphanDirectoryBytes: orphanProjectDirBytes,
        notes: "Per-project deletes remove these directories immediately. Orphan count should stay near zero."
      },
      candidateUploads: {
        label: "Candidate uploads",
        path: `${appConfig.uploadedImagesDir} ; ${appConfig.uploadedVideosDir}`,
        fileCount: uploadStats.fileCount,
        totalBytes: uploadStats.totalBytes,
        referencedFileCount: uploadSplit.referencedFiles.length,
        unusedFileCount: uploadSplit.unusedFiles.length,
        referencedBytes: uploadSplit.referencedBytes,
        unusedBytes: uploadSplit.unusedBytes,
        notes: "Editorial uploads live under the configured uploaded image and uploaded video directories."
      },
      candidatePreviewAssets: {
        label: "Candidate preview visuals",
        path: previewAssetsDir,
        fileCount: candidateAssetStats.fileCount,
        totalBytes: candidateAssetStats.totalBytes,
        referencedFileCount: candidateAssetSplit.referencedFiles.length,
        referencedBytes: candidateAssetSplit.referencedBytes,
        unusedFileCount: candidateAssetSplit.unusedFiles.length,
        unusedBytes: candidateAssetSplit.unusedBytes
      },
      cachedAudioPreviews: {
        label: "Cached editorial audio previews",
        path: path.join(appConfig.cacheDir, "editorial-audio-previews"),
        fileCount: previewStats.fileCount,
        totalBytes: previewStats.totalBytes,
        referencedFileCount: previewRefSplit.referencedFiles.length,
        referencedBytes: previewRefSplit.referencedBytes,
        unusedFileCount: previewRefSplit.unusedFiles.length,
        unusedBytes: previewRefSplit.unusedBytes
      },
      cachedAudioLibrary: {
        label: "Cached audio library",
        path: appConfig.remoteAudioCacheDir,
        fileCount: audioLibraryStats.fileCount,
        totalBytes: audioLibraryStats.totalBytes,
        referencedFileCount: audioLibrarySplit.referencedFiles.length,
        referencedBytes: audioLibrarySplit.referencedBytes,
        unusedFileCount: audioLibrarySplit.unusedFiles.length,
        unusedBytes: audioLibrarySplit.unusedBytes,
        notes: "These are downloaded once from free-source libraries and reused in editorial previews and final renders."
      },
      looseTempAudio: {
        label: "Loose temp audio",
        path: appConfig.cacheDir,
        fileCount: looseTempAudioStats.fileCount,
        totalBytes: looseTempAudioStats.totalBytes,
        notes: "Short-lived probe/test audio files in the cache root. These are safe to clear between passes."
      },
      narrationCache: {
        label: "Narration cache",
        path: appConfig.narrationCacheDir,
        fileCount: narrationStats.fileCount,
        totalBytes: narrationStats.totalBytes,
        notes: "Local no-cost narration files and subtitle sidecars."
      },
      aiImageCache: {
        label: "AI image cache",
        path: appConfig.aiImageCacheDir,
        fileCount: aiImageStats.fileCount,
        totalBytes: aiImageStats.totalBytes,
        notes: "AI visuals are disabled for this phase, so this should stay near zero."
      }
    };
  }

  async cleanup(
    action: StorageCleanupResult["action"],
    keepLatest?: number
  ): Promise<StorageCleanupResult> {
    const [candidates, projects] = await Promise.all([
      this.candidateRepository.listCandidates(),
      this.projectRepository.listProjects()
    ]);
    const references = await this.collectReferences(candidates, projects);

    const deleteFiles = async (files: string[]): Promise<{ deletedCount: number; deletedBytes: number }> => {
      let deletedBytes = 0;
      for (const filePath of files) {
        try {
          deletedBytes += (await stat(filePath)).size;
        } catch {
          // Ignore missing size details and still try deletion.
        }
        await rm(filePath, { force: true });
      }

      return {
        deletedCount: files.length,
        deletedBytes
      };
    };

    if (action === "clear-stale-audio-previews") {
      const previewFiles = await readFilesRecursive(path.join(appConfig.cacheDir, "editorial-audio-previews"));
      const split = await splitByReference(previewFiles, references.audioPreviewPaths);
      const deleted = await deleteFiles(split.unusedFiles);
      return { action, ...deleted };
    }

    if (action === "clear-unused-audio-library") {
      const audioLibraryFiles = await readFilesRecursive(appConfig.remoteAudioCacheDir);
      const split = await splitByReference(audioLibraryFiles, references.audioLibraryPaths);
      const deleted = await deleteFiles(split.unusedFiles);
      return { action, ...deleted };
    }

    if (action === "clear-unused-candidate-assets") {
      const candidateFiles = await readFilesRecursive(appConfig.candidatePreviewsDir);
      const split = await splitByReference(candidateFiles, references.candidateAssetPaths);
      const deleted = await deleteFiles(split.unusedFiles);
      return { action, ...deleted };
    }

    if (action === "clear-stale-temp-audio") {
      const looseTempAudioFiles = (await readdir(appConfig.cacheDir, { withFileTypes: true }))
        .filter((entry) => entry.isFile() && audioExtensions.has(path.extname(entry.name).toLowerCase()))
        .map((entry) => path.join(appConfig.cacheDir, entry.name));
      const deleted = await deleteFiles(looseTempAudioFiles);
      return { action, ...deleted };
    }

    if (action === "clear-ai-image-cache") {
      const aiImageCacheFiles = await readFilesRecursive(appConfig.aiImageCacheDir);
      const deleted = await deleteFiles(aiImageCacheFiles);
      return { action, ...deleted };
    }

    if (action === "remove-orphan-project-dirs") {
      const projectDirs = (await readdir(appConfig.projectsDir, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory())
        .map((entry) => path.join(appConfig.projectsDir, entry.name));
      const orphanDirs = projectDirs.filter((directory) => !existsSync(path.join(directory, "project.json")));
      let deletedBytes = 0;
      for (const directory of orphanDirs) {
        deletedBytes += (await sumFileStats(await readFilesRecursive(directory))).totalBytes;
        await rm(directory, { recursive: true, force: true });
      }
      return {
        action,
        deletedCount: orphanDirs.length,
        deletedBytes
      };
    }

    const result = await this.projectRepository.cleanupProjects(keepLatest);
    return {
      action,
      deletedCount: result.deletedProjectIds.length,
      deletedBytes: 0,
      deletedProjectIds: result.deletedProjectIds,
      keptProjectIds: result.keptProjectIds,
      keepLatest: result.keepLatest
    };
  }
}
