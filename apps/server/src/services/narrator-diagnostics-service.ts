import type { NarratorDiagnostics } from "@dark-archive/shared";
import { appConfig } from "../config.js";
import { ElevenLabsTtsProvider } from "../providers/elevenlabs-tts-provider.js";

const cacheTtlMs = 60_000;

export class NarratorDiagnosticsService {
  private readonly elevenLabs = new ElevenLabsTtsProvider();
  private cached?: {
    expiresAt: number;
    value: NarratorDiagnostics;
  };

  async getDiagnostics(forceRefresh = false): Promise<NarratorDiagnostics> {
    if (!forceRefresh && this.cached && this.cached.expiresAt > Date.now()) {
      return this.cached.value;
    }

    const elevenLabs = await this.elevenLabs.diagnoseConfiguredVoice();
    const diagnostics: NarratorDiagnostics = {
      intendedProvider: appConfig.configuredNarrationProvider,
      configuredProvider: appConfig.configuredNarrationProvider,
      effectiveProvider: appConfig.narrationProvider,
      narrationCostMode: appConfig.narrationCostMode,
      productionReady:
        appConfig.configuredNarrationProvider === "elevenlabs" ? elevenLabs.keyLoaded && elevenLabs.voiceIdFoundForAccount : true,
      elevenLabsKeyLoaded: elevenLabs.keyLoaded,
      elevenLabsVoiceIdConfigured: elevenLabs.voiceIdConfigured,
      elevenLabsVoiceIdFoundForAccount: elevenLabs.voiceIdFoundForAccount,
      resolvedVoiceDisplayName: elevenLabs.resolvedVoiceDisplayName,
      checkedAt: new Date().toISOString(),
      error: elevenLabs.error
    };

    this.cached = {
      expiresAt: Date.now() + cacheTtlMs,
      value: diagnostics
    };

    return diagnostics;
  }
}
