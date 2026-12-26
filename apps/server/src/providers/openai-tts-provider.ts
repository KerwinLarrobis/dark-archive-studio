import { writeFile } from "node:fs/promises";
import { appConfig } from "../config.js";

export class OpenAiTtsProvider {
  isAvailable(): boolean {
    return Boolean(appConfig.openAiApiKey);
  }

  async synthesize(text: string, outputPath: string): Promise<void> {
    if (!appConfig.openAiApiKey) {
      throw new Error("OPENAI_API_KEY is not configured.");
    }

    const response = await fetch("https://api.openai.com/v1/audio/speech", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${appConfig.openAiApiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: appConfig.openAiTtsModel,
        voice: appConfig.openAiTtsVoice,
        input: text,
        instructions: appConfig.openAiTtsInstructions,
        response_format: "wav"
      })
    });

    if (!response.ok) {
      throw new Error(`OpenAI TTS failed with ${response.status}: ${await response.text()}`);
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    await writeFile(outputPath, buffer);
  }
}
