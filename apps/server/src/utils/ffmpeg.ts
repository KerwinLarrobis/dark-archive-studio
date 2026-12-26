import { spawn } from "node:child_process";
import { appConfig } from "../config.js";
import type { AudioLevelStats } from "@dark-archive/shared";

const runProcess = (bin: string, args: string[]): Promise<void> =>
  new Promise((resolve, reject) => {
    const child = spawn(bin, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const timer = setTimeout(() => { child.kill(); reject(new Error("FFmpeg processing exceeded its 20 minute timeout.")); }, 1_200_000);
    let stderr = "";

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    child.on("error", (error) => { clearTimeout(timer); reject(error); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve();
        return;
      }

      reject(new Error(`${bin} exited with code ${code}\n${stderr}`));
    });
  });

const runProcessCapture = (bin: string, args: string[]): Promise<{ stdout: string; stderr: string }> =>
  new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }

      reject(new Error(`${bin} exited with code ${code}\n${stderr}`));
    });
  });

export const runFfmpeg = async (args: string[]): Promise<void> => {
  await runProcess(appConfig.ffmpegPath, ["-hide_banner", "-loglevel", "error", ...args]);
};

const parseVolumeStats = (stderr: string): AudioLevelStats => {
  const meanMatch = stderr.match(/mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/i);
  const maxMatch = stderr.match(/max_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/i);

  return {
    meanVolumeDb: meanMatch ? Number.parseFloat(meanMatch[1]!) : Number.NaN,
    maxVolumeDb: maxMatch ? Number.parseFloat(maxMatch[1]!) : Number.NaN
  };
};

export const analyzeAudioVolume = async (filePath: string): Promise<AudioLevelStats> => {
  const { stderr } = await runProcessCapture(appConfig.ffmpegPath, [
    "-hide_banner",
    "-loglevel",
    "info",
    "-i",
    filePath,
    "-af",
    "volumedetect",
    "-f",
    "null",
    "-"
  ]);

  return parseVolumeStats(stderr);
};

export const analyzeAudioDifference = async (filePath: string, subtractFilePath: string): Promise<AudioLevelStats> => {
  const { stderr } = await runProcessCapture(appConfig.ffmpegPath, [
    "-hide_banner",
    "-loglevel",
    "info",
    "-i",
    filePath,
    "-i",
    subtractFilePath,
    "-filter_complex",
    "[0:a]aresample=24000[a0];[1:a]aresample=24000,volume=-1.0[a1];[a0][a1]amix=inputs=2:normalize=0,volumedetect[aout]",
    "-map",
    "[aout]",
    "-f",
    "null",
    "-"
  ]);

  return parseVolumeStats(stderr);
};

export const getMediaDurationSeconds = async (filePath: string): Promise<number> => {
  return await new Promise((resolve, reject) => {
    const child = spawn(appConfig.ffprobePath, [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      filePath
    ]);

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`ffprobe exited with code ${code}\n${stderr}`));
        return;
      }

      resolve(Number.parseFloat(stdout.trim()));
    });
  });
};
