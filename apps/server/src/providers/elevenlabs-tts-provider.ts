import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { appConfig } from "../config.js";
import { runFfmpeg } from "../utils/ffmpeg.js";
import type { TimedWord } from "@dark-archive/shared";

export class SpeechRejected extends Error {
  constructor(readonly status:number,reason:string){
    super("ElevenLabs rejected narration (HTTP "+status+"). "+reason+". No automatic retry.");
  }
}

interface ElevenLabsVoiceSummary {
  sharing?: {status?:string;public_owner_id?:string;original_voice_id?:string;rate?:number|null;fiat_rate?:number|null};
  voice_id: string;
  name: string;
  labels?: Record<string, string>;
  settings?: {
    stability?: number;
    similarity_boost?: number;
    style?: number;
    use_speaker_boost?: boolean;
    speed?: number;
  };
}

interface ElevenLabsVoiceSearchResponse {
  voices?: ElevenLabsVoiceSummary[];
}

export interface CreditEstimate {
  voiceId:string; model:string; voiceFactor:number; characterFactor:number; discount:number; credits:number;
}

async function pricingData(endpoint:string){
  const response=await fetch("https://api.elevenlabs.io/v1/"+endpoint,{
    method:"GET",redirect:"error",headers:{"xi-api-key":appConfig.elevenLabsApiKey},signal:AbortSignal.timeout(15000)
  }).catch(()=>undefined);
  if(!response?.ok)throw Error("Cannot verify ElevenLabs "+endpoint.split("?")[0]+" pricing. Check read access and retry. No speech was requested.");
  return response.json().catch(()=>undefined);
}

const positive=(n:unknown):n is number=>typeof n==="number"&&Number.isFinite(n)&&n>0;

// OpenAPI LibraryVoiceResponseModel.rate is a multiplier. VoiceSharingResponseModel.rate
// has no such contract and fiat_rate is denominated in USD per 1,000 credits.
async function libraryFactor(voice:ElevenLabsVoiceSummary){
  const sharing=voice.sharing;
  if(!sharing||sharing.status!=="copied"&&!sharing.rate&&!sharing.fiat_rate)return 1;
  const owner=sharing.public_owner_id,id=sharing.original_voice_id||voice.voice_id;
  const unavailable="Cannot verify the ElevenLabs Voice Library multiplier. Check the voice listing and retry. No speech was requested.";
  if(!owner)throw Error(unavailable);
  for(let page=0;page<10;page++){
    const query=new URLSearchParams({owner_id:owner,include_custom_rates:"true",page_size:"100",page:String(page)});
    const data=await pricingData("shared-voices?"+query);
    if(!Array.isArray(data?.voices))break;
    const matches=data.voices.filter((v:ElevenLabsVoiceSummary&{public_owner_id:string})=>
      v?.public_owner_id===owner&&v.voice_id===id);
    if(matches.length===1&&positive(matches[0].rate))return matches[0].rate as number;
    if(matches.length||data.has_more!==true)break;
  }
  throw Error(unavailable);
}

async function creditEstimate(voice:ElevenLabsVoiceSummary,model:string,characters:number):Promise<CreditEstimate>{
  const [models,voiceFactor]=await Promise.all([pricingData("models"),libraryFactor(voice)]);
  const rates=Array.isArray(models)&&models.find(m=>m?.model_id===model&&m.can_do_text_to_speech===true)?.model_rates;
  const characterFactor=rates?.character_cost_multiplier,discount=rates?.cost_discount_multiplier;
  if(!positive(characterFactor)||!positive(discount)||!Number.isSafeInteger(characters)||characters<=0)
    throw Error("Cannot verify the ElevenLabs model rate. No speech was requested.");
  // Avoid rounding a whole credit up because of binary noise (100 * 1.1).
  const raw=characters*characterFactor*discount*voiceFactor;
  const credits=Math.ceil(Number(raw.toPrecision(15)));
  if(!Number.isSafeInteger(credits)||credits<=0)throw Error("Invalid ElevenLabs credit estimate. No speech was requested.");
  return {voiceId:voice.voice_id,model,voiceFactor,characterFactor,discount,credits};
}

export interface ElevenLabsNarrationResult {
  estimate?:CreditEstimate;
  provider: "elevenlabs";
  voiceName: string;
  voiceId: string;
  model: string;
  settings: Record<string, string | number | boolean>;
}

export interface ElevenLabsDiagnosticsResult {
  keyLoaded: boolean;
  voiceIdConfigured?: string;
  voiceIdFoundForAccount: boolean;
  resolvedVoiceDisplayName?: string;
  error?: string;
}

interface ElevenLabsOverrideSettings {
  voiceName?: string;
  voiceId?: string;
  model?: string;
  settings?: Record<string, string | number | boolean>;
}

export class ElevenLabsTtsProvider {
  private resolvedVoice: Promise<ElevenLabsVoiceSummary> | undefined;

  isAvailable(): boolean {
    return Boolean(appConfig.elevenLabsApiKey);
  }

  async synthesizeWithTimestamps(text: string, outputPath: string, beforeSend?:()=>Promise<void>,expected?:CreditEstimate): Promise<ElevenLabsNarrationResult & { words?: TimedWord[] }> {
    if(!/^mp3_\d+_\d+$/.test(appConfig.elevenLabsOutputFormat))throw Error("Studio timestamped narration needs MP3. Use mp3_44100_128 before generating.");
    const preflight = await this.preflight(undefined,true,Array.from(text).length);
    if(expected&&JSON.stringify(expected)!==JSON.stringify(preflight.estimate))
      throw Error("Narration pricing changed. Refresh the estimate. No speech was requested.");
    await beforeSend?.();
    const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(preflight.voiceId)}/with-timestamps?output_format=${encodeURIComponent(appConfig.elevenLabsOutputFormat)}`, {
      method: "POST", redirect:"error", signal: AbortSignal.timeout(180_000),
      headers: { "xi-api-key": appConfig.elevenLabsApiKey, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ text, model_id: preflight.model, apply_text_normalization: "auto", voice_settings: {
        stability: Number(preflight.settings.stability), similarity_boost: Number(preflight.settings.similarity_boost),
        style: Number(preflight.settings.style), use_speaker_boost: Boolean(preflight.settings.use_speaker_boost), speed: Number(preflight.settings.speed)
      } })
    }).catch(()=>{throw Error("ElevenLabs connection interrupted. Check usage before retrying.");});
    if (!response.ok) {
      const detail=await response.json().then(body=>body?.detail).catch(()=>undefined);
      const status=detail?.status??detail?.code;
      const code=response.status;
      // Only a definitive denial is safe to release. A transport or server failure may follow a charge.
      if([400,401,402,403,422,429].includes(code)&&typeof status==="string"){
        if(status==="quota_exceeded")throw new SpeechRejected(code,"Allowance exhausted. Check available credits");
        if(/library voices?.*(?:paid|free)|(?:paid|free).*library voices?/i.test(String(detail?.message))||/^(paid_plan_required|subscription_required|subscription_not_active|voice_not_available_for_tier|tier_restriction|free_tier_not_allowed)$/.test(status))
          throw new SpeechRejected(code,"Your plan does not permit this voice. Check subscription and voice access");
        if(code===401)throw new SpeechRejected(code,"Check credentials and API key permissions");
        if(code===403)throw new SpeechRejected(code,"Check key permissions and plan eligibility");
        if(code===429)throw new SpeechRejected(code,"Request limit reached. Wait before trying again");
        if(["voice_not_found","model_not_found","invalid_api_key","missing_permissions","invalid_voice_settings"].includes(status))
          throw new SpeechRejected(code,"Check voice, settings, credentials and model availability");
      }
      const hint=code===401?"credentials":code===403?"plan and key permissions":code===429?"request limit":"service availability";
      throw Error("ElevenLabs returned HTTP "+code+". Check "+hint+". Billing unresolved. Verify request history before retrying.");
    }
    const payload = await response.json().catch(()=>{throw Error("Invalid narration response. Check provider usage before retrying.");}) as { audio_base64: string; alignment?: { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] } };
    const temporary = `${outputPath}.mp3`;
    if(typeof payload?.audio_base64!=="string"||!payload.audio_base64.length) throw Error("Missing narration audio. Check usage before retrying.");
    try {
    await writeFile(temporary, Buffer.from(payload.audio_base64, "base64"));
    await runFfmpeg(["-y", "-i", temporary, "-ac", "1", "-ar", "44100", outputPath]);
    } catch {
      throw Error("Could not save or decode narration. Check disk space and provider usage before retrying.");
    } finally { await rm(temporary, { force: true }); }
    const alignment = payload.alignment;
    let words: TimedWord[] | undefined;
    if (Array.isArray(alignment?.characters) && alignment.characters.join("") === text && alignment.characters.length===text.length &&
      [alignment.character_start_times_seconds,alignment.character_end_times_seconds].every(times=>Array.isArray(times)&&times.length===text.length&&times.every((t,i)=>Number.isFinite(t)&&t>=0&&(!i||t>=times[i-1]!))) &&
      alignment.character_end_times_seconds.every((end,i)=>end>=alignment.character_start_times_seconds[i]!)) {
      words = [...text.matchAll(/\S+/g)].map(match => ({ text: match[0], start: alignment.character_start_times_seconds[match.index]!, end: alignment.character_end_times_seconds[match.index+match[0].length-1]!, confidence: 1, timing: "provider" }));
    }
    return { ...preflight, words };
  }

  private async fetchVoices(): Promise<ElevenLabsVoiceSummary[]> {
    if (!appConfig.elevenLabsApiKey) {
      throw new Error("ELEVENLABS_API_KEY is not configured.");
    }

    const response = await fetch("https://api.elevenlabs.io/v2/voices?page_size=100", {
      signal: AbortSignal.timeout(30_000),
      headers: {
        "xi-api-key": appConfig.elevenLabsApiKey,
        Accept: "application/json"
      }
    });

    if (!response.ok) {
      throw new Error(`ElevenLabs voice lookup failed with ${response.status}`);
    }

    const payload = (await response.json()) as ElevenLabsVoiceSearchResponse;
    return payload.voices ?? [];
  }

  private async resolveVoice(overrides?: ElevenLabsOverrideSettings): Promise<ElevenLabsVoiceSummary> {
    const envVoiceId = appConfig.elevenLabsVoiceId.trim();
    const overrideVoiceId = overrides?.voiceId?.trim();
    const requestedVoiceId = envVoiceId || overrideVoiceId;
    const envVoiceName = appConfig.elevenLabsVoiceName.trim();
    const overrideVoiceName = overrides?.voiceName?.trim() || envVoiceName || "Configured ElevenLabs voice";

    if (this.resolvedVoice && !overrides?.voiceName && !overrides?.voiceId && Boolean(requestedVoiceId)) {
      return await this.resolvedVoice;
    }

    this.resolvedVoice = (async () => {
      if (!appConfig.elevenLabsApiKey) {
        throw new Error("ELEVENLABS_API_KEY is not configured.");
      }

      if (requestedVoiceId) {
        const response = await fetch("https://api.elevenlabs.io/v1/voices/"+encodeURIComponent(requestedVoiceId), {
          signal: AbortSignal.timeout(30000), redirect:"error",
          headers: {"xi-api-key": appConfig.elevenLabsApiKey}
        });
        if(!response.ok) throw new Error("Voice lookup failed ("+response.status+"). Check voice access and key read scope.");
        const voice = await response.json() as ElevenLabsVoiceSummary;
        if(voice?.voice_id!==requestedVoiceId || typeof voice.name!=="string") throw new Error("Unexpected ElevenLabs voice identity.");
        return voice;
      }
      const voices = await this.fetchVoices();
      const desiredName = overrideVoiceName.trim().toLowerCase();
      const exactMatch =
        voices.find((voice) => voice.name.trim().toLowerCase() === desiredName) ??
        voices.find((voice) => voice.name.trim().toLowerCase().includes(desiredName));

      if (!exactMatch) {
        throw new Error(`ElevenLabs voice '${overrideVoiceName}' was not found for this account.`);
      }

      return exactMatch;
    })();

    return await this.resolvedVoice;
  }

  async preflight(overrides?: ElevenLabsOverrideSettings,checkPlan=false,characters?:number): Promise<ElevenLabsNarrationResult> {
    if (!this.isAvailable()) {
      throw new Error("ELEVENLABS_API_KEY is not configured.");
    }

    const voice = await this.resolveVoice(overrides).catch((error:unknown)=>{
      if(error instanceof Error&&/^(Voice lookup|ElevenLabs|ELEVENLABS|Unexpected ElevenLabs)/.test(error.message))throw error;
      throw Error("Cannot verify ElevenLabs voice access. Check the connection. No speech was requested.");
    });
    let estimate:CreditEstimate|undefined;
    if(checkPlan&&(characters!==undefined||voice.sharing?.status==="copied")){
      const response=await fetch("https://api.elevenlabs.io/v1/user/subscription",{
        method:"GET",redirect:"error",headers:{"xi-api-key":appConfig.elevenLabsApiKey},signal:AbortSignal.timeout(15000)
      }).catch(()=>{throw Error("Cannot reach ElevenLabs to check the plan. No speech was requested.")});
      const account=await response.json().catch(()=>undefined);
      // Keys with no subscription-read permission may still have speech permission.
      if(!(account?.detail?.status==="missing_permissions"&&[401,403].includes(response.status))){
        if(!response.ok||typeof account?.tier!=="string")
          throw Error("ElevenLabs plan lookup failed (HTTP "+response.status+"). Check credentials and subscription access. No speech was requested.");
        if(account.tier==="free"&&voice.sharing?.status==="copied")
          throw Error("ElevenLabs Free does not allow API use of "+voice.name+" from the Voice Library, even with credits available. Reactivate a paid plan and review production again. No speech was requested.");
      }
      if(characters!==undefined){
        if(!response.ok||!Number.isSafeInteger(account?.character_limit)||!Number.isSafeInteger(account?.character_count)||
           account.character_count<0||account.character_limit<0)
          throw Error("Cannot verify the narration allowance. Check subscription access. No speech was requested.");
        estimate=await creditEstimate(voice,overrides?.model??appConfig.elevenLabsModel,characters);
        if(account.character_limit-account.character_count<estimate.credits)
          throw Error("Insufficient ElevenLabs credits for this film. No speech was requested.");
      }
    }
    const settings = {
      stability: Number(overrides?.settings?.stability ?? appConfig.elevenLabsStability),
      similarity_boost: Number(overrides?.settings?.similarity_boost ?? appConfig.elevenLabsSimilarityBoost),
      style: Number(overrides?.settings?.style ?? appConfig.elevenLabsStyle),
      use_speaker_boost: Boolean(overrides?.settings?.use_speaker_boost ?? appConfig.elevenLabsSpeakerBoost),
      speed: Number(overrides?.settings?.speed ?? appConfig.elevenLabsSpeed)
    };
    const model = overrides?.model ?? appConfig.elevenLabsModel;

    return {
      provider: "elevenlabs",
      estimate,
      voiceName: voice.name,
      voiceId: voice.voice_id,
      model,
      settings: {
        outputFormat: appConfig.elevenLabsOutputFormat,
        ...settings
      }
    };
  }

  async diagnoseConfiguredVoice(): Promise<ElevenLabsDiagnosticsResult> {
    const voiceIdConfigured = appConfig.elevenLabsVoiceId.trim() || undefined;
    if (!appConfig.elevenLabsApiKey) {
      return {
        keyLoaded: false,
        voiceIdConfigured,
        voiceIdFoundForAccount: false,
        error: "ELEVENLABS_API_KEY is not configured."
      };
    }

    try {
      const voice = await this.resolveVoice();
      return {
        keyLoaded: true,
        voiceIdConfigured,
        voiceIdFoundForAccount: true,
        resolvedVoiceDisplayName: voice.name
      };
    } catch (error) {
      return {
        keyLoaded: true,
        voiceIdConfigured,
        voiceIdFoundForAccount: false,
        error: error instanceof Error ? error.message : String(error)
      };
    }
  }

  async synthesize(text: string, outputPath: string, overrides?: ElevenLabsOverrideSettings): Promise<ElevenLabsNarrationResult> {
    const preflight = await this.preflight(overrides);
    const tempPath = path.join(path.dirname(outputPath), `${path.basename(outputPath, path.extname(outputPath))}.elevenlabs.mp3`);

    const response = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(preflight.voiceId)}?output_format=${encodeURIComponent(
        appConfig.elevenLabsOutputFormat
      )}`,
      {
        method: "POST",
        headers: {
          "xi-api-key": appConfig.elevenLabsApiKey,
          Accept: "audio/mpeg",
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          text,
          model_id: preflight.model,
          apply_text_normalization: "auto",
          voice_settings: {
            stability: Number(preflight.settings.stability),
            similarity_boost: Number(preflight.settings.similarity_boost),
            style: Number(preflight.settings.style),
            use_speaker_boost: Boolean(preflight.settings.use_speaker_boost),
            speed: Number(preflight.settings.speed)
          }
        })
      }
    );

    if (!response.ok) {
      throw new Error(`ElevenLabs TTS failed with ${response.status}`);
    }

    await writeFile(tempPath, Buffer.from(await response.arrayBuffer()));
    await runFfmpeg(["-y", "-i", tempPath, "-ac", "1", "-ar", "44100", outputPath]);
    await rm(tempPath, { force: true });

    return preflight;
  }
}
