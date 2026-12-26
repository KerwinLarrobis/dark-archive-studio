import { runFfmpeg } from "../utils/ffmpeg.js";

export class MockTtsProvider {
  async synthesize(text: string, outputPath: string): Promise<void> {
    const duration = Math.max(6, Math.round(text.split(/\s+/).length / 2.3));
    await runFfmpeg([
      "-y",
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=180:sample_rate=44100:duration=${duration}`,
      "-filter:a",
      "volume=0.08,afade=t=in:st=0:d=0.5,afade=t=out:st=5:d=1.5",
      outputPath
    ]);
  }
}
