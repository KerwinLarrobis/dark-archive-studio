import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { appConfig } from "../config.js";

export class WindowsTtsProvider {
  isAvailable(): boolean {
    return process.platform === "win32";
  }

  async synthesize(text: string, outputPath: string): Promise<void> {
    const scriptTextPath = path.join(path.dirname(outputPath), `${path.basename(outputPath, path.extname(outputPath))}.txt`);
    await writeFile(scriptTextPath, text, "utf8");

    const script = `
      Add-Type -AssemblyName System.Speech;
      $voice = New-Object System.Speech.Synthesis.SpeechSynthesizer;
      try {
        $voice.SelectVoiceByHints([System.Speech.Synthesis.VoiceGender]::Male);
      } catch {}
      $voice.Rate = ${appConfig.narrationRate};
      $voice.Volume = 100;
      $text = Get-Content -LiteralPath '${scriptTextPath.replace(/'/g, "''")}' -Raw;
      $voice.SetOutputToWaveFile('${outputPath.replace(/'/g, "''")}');
      $voice.Speak($text);
      $voice.Dispose();
    `;

    await new Promise<void>((resolve, reject) => {
      const child = spawn("powershell", ["-NoProfile", "-Command", script], {
        stdio: ["ignore", "ignore", "pipe"]
      });
      let stderr = "";

      child.stderr.on("data", (chunk) => {
        stderr += chunk.toString();
      });
      child.on("error", reject);
      child.on("close", (code) => {
        if (code === 0) {
          resolve();
          return;
        }

        reject(new Error(`Windows TTS failed with code ${code}\n${stderr}`));
      });
    });
  }
}
