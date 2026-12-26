import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { appConfig } from "../config.js";

interface OpenAiImageResponse {
  data?: Array<{
    b64_json?: string;
    revised_prompt?: string;
    url?: string;
  }>;
}

export class OpenAiImageProvider {
  isAvailable(): boolean {
    return Boolean(appConfig.openAiApiKey);
  }

  private cacheKey(prompt: string, quality: string, size: string): string {
    return createHash("sha1")
      .update(
        JSON.stringify({
          model: appConfig.openAiImageModel,
          quality,
          size,
          prompt
        })
      )
      .digest("hex");
  }

  async generate(
    prompt: string,
    outputPath: string,
    options?: { quality?: string; size?: string }
  ): Promise<{ revisedPrompt?: string; cacheHit: boolean }> {
    if (!this.isAvailable()) {
      throw new Error("OpenAI image generation is not configured.");
    }

    const quality = options?.quality ?? appConfig.openAiImageQuality;
    const size = options?.size ?? appConfig.openAiImageSize;
    const cacheKey = this.cacheKey(prompt, quality, size);
    const cacheImagePath = path.join(appConfig.aiImageCacheDir, `${cacheKey}.png`);
    const cacheMetaPath = path.join(appConfig.aiImageCacheDir, `${cacheKey}.json`);

    if (existsSync(cacheImagePath)) {
      await copyFile(cacheImagePath, outputPath);
      let revisedPrompt: string | undefined;
      try {
        const metadata = JSON.parse(await readFile(cacheMetaPath, "utf8")) as { revisedPrompt?: string };
        revisedPrompt = metadata.revisedPrompt;
      } catch {
        revisedPrompt = undefined;
      }
      return { revisedPrompt, cacheHit: true };
    }

    const preferredModels = [appConfig.openAiImageModel, "gpt-image-1"].filter(Boolean);
    let lastError: Error | undefined;

    for (const model of preferredModels) {
      try {
        const response = await fetch("https://api.openai.com/v1/images/generations", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${appConfig.openAiApiKey}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            model,
            prompt,
            size,
            quality,
            output_format: "png"
          })
        });

        if (!response.ok) {
          throw new Error(`OpenAI image generation failed with ${response.status}: ${await response.text()}`);
        }

        const payload = (await response.json()) as OpenAiImageResponse;
        const image = payload.data?.[0];
        if (image?.b64_json) {
          const buffer = Buffer.from(image.b64_json, "base64");
          await writeFile(outputPath, buffer);
          await writeFile(cacheImagePath, buffer);
          await writeFile(cacheMetaPath, JSON.stringify({ revisedPrompt: image.revised_prompt }, null, 2), "utf8");
          return { revisedPrompt: image.revised_prompt, cacheHit: false };
        }

        if (image?.url) {
          const imageResponse = await fetch(image.url);
          if (!imageResponse.ok) {
            throw new Error(`OpenAI image download failed with ${imageResponse.status}`);
          }

          const buffer = Buffer.from(await imageResponse.arrayBuffer());
          await writeFile(outputPath, buffer);
          await writeFile(cacheImagePath, buffer);
          await writeFile(cacheMetaPath, JSON.stringify({ revisedPrompt: image.revised_prompt }, null, 2), "utf8");
          return { revisedPrompt: image.revised_prompt, cacheHit: false };
        }

        throw new Error("OpenAI image generation returned no image payload.");
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
      }
    }

    throw lastError ?? new Error("OpenAI image generation failed.");
  }
}
