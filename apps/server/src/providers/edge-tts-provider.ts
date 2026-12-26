import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { EdgeTTS } from "@seepine/edge-tts";
import { appConfig } from "../config.js";
import { runFfmpeg } from "../utils/ffmpeg.js";

export interface EdgeNarrationResult {
  provider: "edge";
  voiceName: string;
  model: string;
  settings: Record<string, string | number | boolean>;
}

export class EdgeTtsProvider {
  isAvailable(): boolean {
    return appConfig.mode !== "mock";
  }

  async synthesize(text: string, outputPath: string): Promise<EdgeNarrationResult> {
    const tts = new EdgeTTS({
      voice: appConfig.edgeTtsVoice,
      lang: "en-US",
      outputFormat: appConfig.edgeTtsOutputFormat,
      pitch: appConfig.edgeTtsPitch,
      rate: appConfig.edgeTtsRate,
      volume: appConfig.edgeTtsVolume,
      timeout: appConfig.edgeTtsTimeoutMs
    });

    const result = await tts.call(text);
    const tempPath = path.join(path.dirname(outputPath), `${path.basename(outputPath, path.extname(outputPath))}.edge.mp3`);
    await writeFile(tempPath, result.data);
    await runFfmpeg(["-y", "-i", tempPath, "-ac", "1", "-ar", "44100", outputPath]);
    await rm(tempPath, { force: true });

    return {
      provider: "edge",
      voiceName: appConfig.edgeTtsVoice,
      model: "microsoft-edge-tts",
      settings: {
        outputFormat: appConfig.edgeTtsOutputFormat,
        pitch: appConfig.edgeTtsPitch,
        rate: appConfig.edgeTtsRate,
        volume: appConfig.edgeTtsVolume
      }
    };
  }
}
