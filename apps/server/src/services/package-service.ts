import { createWriteStream, existsSync } from "node:fs";
import path from "node:path";
import { ZipArchive } from "archiver";
import type { OutputPackage } from "@dark-archive/shared";
import { ensureDir, toRepoRelative } from "../utils/fs-utils.js";
import { sanitizeWindowsFilename } from "../utils/text-utils.js";

export class PackageService {
  async build(projectDir: string, projectId: string, title?: string): Promise<OutputPackage> {
    const downloadsDir = path.join(projectDir, "downloads");
    await ensureDir(downloadsDir);
    const safeTitle = sanitizeWindowsFilename(title?.trim() || projectId);
    const downloadFileName = `${safeTitle}-package.zip`;
    const videoFileName = `${safeTitle}.mp4`;
    const zipPath = path.join(downloadsDir, downloadFileName);

    await new Promise<void>((resolve, reject) => {
      const output = createWriteStream(zipPath);
      const archive = new ZipArchive({ zlib: { level: 9 } });

      output.on("close", () => resolve());
      output.on("error", reject);
      archive.on("error", reject);
      archive.pipe(output);

      archive.file(path.join(projectDir, "project.json"), { name: "project.json" });
      const renderedShort = path.join(projectDir, "renders", "short.mp4");
      if (existsSync(renderedShort)) {
        archive.file(renderedShort, { name: videoFileName });
      }

      for (const entry of ["research", "scripts", "audio", "assets", "renders", "metadata"]) {
        const fullPath = path.join(projectDir, entry);
        archive.directory(fullPath, entry);
      }

      void archive.finalize();
    });

    return {
      zipPath: toRepoRelative(zipPath),
      createdAt: new Date().toISOString(),
      downloadFileName,
      videoFileName
    };
  }
}

