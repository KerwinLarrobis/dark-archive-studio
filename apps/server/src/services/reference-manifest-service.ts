import path from "node:path";
import type { ReferenceVideoManifest } from "@dark-archive/shared";
import { appConfig } from "../config.js";
import { readJsonFile } from "../utils/fs-utils.js";

const normalizeId = (value: string): string => value.trim().toLowerCase();

export class ReferenceManifestService {
  getManifestPath(referenceId: string): string {
    return path.join(appConfig.referenceVideosDir, `${normalizeId(referenceId)}.json`);
  }

  async readManifest(referenceId: string): Promise<ReferenceVideoManifest> {
    const manifest = await readJsonFile<ReferenceVideoManifest>(this.getManifestPath(referenceId));
    if (!manifest?.id || !manifest.storyId || !Array.isArray(manifest.beats) || manifest.beats.length === 0) {
      throw new Error(`Reference manifest '${referenceId}' is missing required fields.`);
    }

    return manifest;
  }
}
