import { spawn } from "node:child_process";
import path from "node:path";
import { appConfig } from "../config.js";

const escapeXml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

export class WindowsOneCoreTtsProvider {
  isAvailable(): boolean {
    return process.platform === "win32";
  }

  async synthesize(text: string, outputPath: string): Promise<void> {
    const ssml = `<speak version="1.0" xml:lang="en-US"><voice name="${escapeXml(
      appConfig.oneCoreVoice
    )}"><prosody rate="${escapeXml(appConfig.oneCoreRate)}" pitch="${escapeXml(
      appConfig.oneCorePitch
    )}" volume="${escapeXml(appConfig.oneCoreVolume)}">${escapeXml(text)}</prosody></voice></speak>`;

    const script = `
      Add-Type -AssemblyName System.Runtime.WindowsRuntime
      $null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]
      $null = [Windows.Media.SpeechSynthesis.SpeechSynthesisStream, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]
      $null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]
      $tts = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
      $voice = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | Where-Object { $_.DisplayName -like '*${appConfig.oneCoreVoice.replace(/'/g, "''")}*' -and $_.Language -eq 'en-US' } | Select-Object -First 1
      if (-not $voice) {
        $voice = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | Where-Object { $_.Gender -eq 'Male' -and $_.Language -eq 'en-US' } | Select-Object -First 1
      }
      if (-not $voice) {
        throw 'No compatible Windows OneCore English voice found.'
      }
      $tts.Voice = $voice
      $ssml = @'
${ssml.replace(/'/g, "''")}
'@
      $op = $tts.SynthesizeSsmlToStreamAsync($ssml)
      $asTask1 = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetGenericArguments().Count -eq 1 -and $_.GetParameters().Count -eq 1 } | Select-Object -First 1
      $task1 = $asTask1.MakeGenericMethod([Windows.Media.SpeechSynthesis.SpeechSynthesisStream]).Invoke($null, @($op))
      $task1.Wait()
      $stream = $task1.Result
      $reader = New-Object Windows.Storage.Streams.DataReader($stream.GetInputStreamAt(0))
      $null = $reader.LoadAsync([uint32]$stream.Size)
      Start-Sleep -Milliseconds 120
      $bytes = New-Object byte[] ([int]$stream.Size)
      $reader.ReadBytes($bytes)
      [System.IO.File]::WriteAllBytes('${outputPath.replace(/'/g, "''")}', $bytes)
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

        reject(new Error(`Windows OneCore TTS failed with code ${code}\n${stderr}`));
      });
    });
  }
}
