import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { open, copyFile, cp, mkdir, readFile, readdir, writeFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { canonicalNarration, normalizedNarration, type ProductionBrief, type StudioNarration, type TimedWord } from "@dark-archive/shared";
import { appConfig } from "../config.js";
import { type CreditEstimate, ElevenLabsTtsProvider, SpeechRejected } from "../providers/elevenlabs-tts-provider.js";
import { fromRepoRelative } from "../utils/fs-utils.js";
import { getMediaDurationSeconds, runFfmpeg } from "../utils/ffmpeg.js";
import { localWorker, studioCacheDir, studioNarrationCacheDir } from "./local-worker.js";

export const configuredVoice = () => ({
  name: appConfig.elevenLabsVoiceName, id: appConfig.elevenLabsVoiceId, model: appConfig.elevenLabsModel,
  settings: { stability: appConfig.elevenLabsStability, similarity_boost: appConfig.elevenLabsSimilarityBoost, style: appConfig.elevenLabsStyle, use_speaker_boost: appConfig.elevenLabsSpeakerBoost, speed: appConfig.elevenLabsSpeed }
});
interface LegacyMatch { projectId: string; audioPath: string; mixedPath?: string; musicPath?:string; baselinePath?: string; audioManifestPath?:string; voice: StudioNarration["voice"] }
export const voiceMatches = (value: StudioNarration["voice"]): boolean => {
  if(!value.settings || typeof value.name!=="string" || typeof value.id!=="string")return false;
  const configured = configuredVoice();
  return ((value.settings.outputFormat??"mp3_44100_128")===appConfig.elevenLabsOutputFormat) && value.model === configured.model && (configured.id ? value.id === configured.id : value.name.toLowerCase() === configured.name.toLowerCase()) &&
    Object.entries(configured.settings).every(([key, setting]) => value.settings[key] === setting);
};
// Only join a comma inside a place explicitly identified by the brief.
export function prepareSpokenScript(brief:ProductionBrief){
  let text=canonicalNarration(brief);
  for(const place of brief.story.entities.filter(e=>e.kind==="place")){
    if(!/^[\p{L} .'-]+, [\p{L} .'-]+$/u.test(place.name))continue;
    // A single comma separating a named place and its geographic qualifier.
    text=text.split(place.name).join(place.name.replace(", "," "));
  }
  return text;
}
export function canonicalTimedWords(script:string,words:TimedWord[]|undefined){
  if(!words)return;
  const tokens=script.match(/\S+/g)??[];
  const normalize=(token:string)=>token.replace(/[^\p{L}\p{N}]/gu,"").toLowerCase();
  if(tokens.length!==words.length||tokens.some((token,i)=>normalize(token)!==normalize(words[i]!.text)))return;
  return words.map((word,i)=>({...word,text:tokens[i]!}));
}
export const narrationKey = (script: string) => createHash("sha256").update(JSON.stringify([normalizedNarration(script), configuredVoice(), ...(appConfig.elevenLabsOutputFormat==="mp3_44100_128"?[]:[appConfig.elevenLabsOutputFormat])])).digest("hex");
const cacheFor = async (script:string) => {
  const key=narrationKey(script),cache=path.join(studioNarrationCacheDir,key),previous=path.join(studioCacheDir,"narration",key);
  if(!existsSync(cache)&&existsSync(previous))await cp(previous,cache,{recursive:true});
  return cache;
};
export const findReusableNarration = async (script: string): Promise<LegacyMatch | undefined> => {
  const directories = await readdir(appConfig.projectsDir, { withFileTypes: true }).catch(() => []);
  for (const directory of directories.filter(item => item.isDirectory()).sort((a,b) => a.name.localeCompare(b.name))) {
    let project;
    try { project = JSON.parse(await readFile(path.join(appConfig.projectsDir, directory.name, "project.json"), "utf8")); } catch { continue; }
    for (const variant of ["short", "extended"]) {
      const narration = project.narration?.[variant];
      const scriptText = project.scripts?.[variant]?.text;
      if (!narration || typeof scriptText!=="string" || typeof narration.audioPath!=="string" || narration.provider!=="elevenlabs" || normalizedNarration(scriptText) !== normalizedNarration(script)) continue;
      const voice = { name: narration.voiceName, id: narration.voiceId, model: narration.model, settings: narration.settings };
      const audioPath = fromRepoRelative(narration.audioPath);
      if (narration.provider !== "elevenlabs" || !voiceMatches(voice) || !existsSync(audioPath)) continue;
      const mix = project.soundDesign?.[variant]?.mixedPath;
      const baseline = path.join(appConfig.projectsDir, directory.name, "renders", `${variant}.mp4`);
      const manifest=project.soundDesign?.[variant]?.audioManifestPath;
      const music=project.soundDesign?.[variant]?.musicPath;
      return { projectId: directory.name, audioPath, voice,musicPath:music&&existsSync(fromRepoRelative(music))?fromRepoRelative(music):undefined, mixedPath: mix && existsSync(fromRepoRelative(mix)) ? fromRepoRelative(mix) : undefined, baselinePath: existsSync(baseline) ? baseline : undefined,audioManifestPath:manifest&&existsSync(fromRepoRelative(manifest))?fromRepoRelative(manifest):undefined };
    }
  }
  return undefined;
};
const unresolved="A previous ElevenLabs request is active or its billing is unresolved. No new request was sent. Check ElevenLabs Request Log, generation history and usage before recovery. Keep request.pending until reconciled.";

export async function requestNarration(cache:string,script:string,provider=new ElevenLabsTtsProvider(),cancelled=()=>false,expected?:CreditEstimate){
  const marker=path.join(cache,"request.pending"),audio=path.join(cache,"narration.wav");
  let owned=false;
  try{
    return await provider.synthesizeWithTimestamps(script,audio,async()=>{
      if(cancelled())throw Error("Cancelled before narration.");
      const file=await open(marker,"wx").catch((error:NodeJS.ErrnoException)=>{
        if(error.code==="EEXIST")throw Error(unresolved);
        throw Error("Local narration reservation failed ("+error.code+"). Check cache permissions and free disk space. No speech was requested.");
      });
      owned=true;
      try{
        try{
          await file.writeFile(JSON.stringify({started:new Date().toISOString(),pid:process.pid,characters:script.length}));
          await file.sync();
        }finally{await file.close()}
      }catch{
        await rm(marker,{force:true});
        throw Error("Could not save the local reservation. Check disk space and permissions. No speech was requested.");
      }
      if(cancelled()||existsSync(path.join(cache,"source.json"))&&existsSync(audio)){
        await rm(marker,{force:true});
        if(cancelled())throw Error("Cancelled before narration.");
        throw Error("Narration just completed. Reload to reuse it.");
      }
    },expected);
  }catch(error){
    if(owned&&error instanceof SpeechRejected){
      const archive=path.join(cache,"request.rejected-"+error.status+"-"+randomUUID()+".json");
      await rename(marker,archive).catch(()=>{throw Error(error.message+" Local reservation could not be archived. Check permissions.")});
      console.warn("Studio narration:",error.message);
    }else if(owned&&existsSync(marker)){
      console.warn("Studio narration: unresolved request. Reservation retained.");
      throw Error((error instanceof Error?error.message:"Speech failed.")+" Billing unresolved. Reservation retained. Check ElevenLabs history and usage.");
    }
    throw error;
  }
}

export const narrationPreflight = async (brief: ProductionBrief) => {
  const script = canonicalNarration(brief);
  const cache=await cacheFor(script);
  const cached = existsSync(path.join(cache,"source.json")) && existsSync(path.join(cache,"narration.wav"));
  const existing = cached ? undefined : await findReusableNarration(script);
  const reusable=cached||Boolean(existing),characters=Array.from(reusable?script:prepareSpokenScript(brief)).length;
  const reservationIssue=!reusable&&existsSync(path.join(cache,"request.pending"))?unresolved:undefined;
  const pricing=reusable||reservationIssue?undefined:await new ElevenLabsTtsProvider().preflight(undefined,true,characters);
  const estimate=pricing?.estimate;
  if(!reusable&&!reservationIssue&&!estimate)throw Error("Cannot verify ElevenLabs pricing. No speech was requested.");
  const credits=estimate?.credits??0;
  const quote=createHash("sha256").update(JSON.stringify([brief,narrationKey(script),credits,prepareSpokenScript(brief),...(estimate?[estimate]:[])])).digest("hex");
  return {quote,credits,estimate,reservationIssue,reusable,characters,voice:pricing?.voiceName??configuredVoice().name,requiresCredits:!reusable};
};
export const requireNarrationAuthorization = (reusable: boolean, allowCharge: boolean) => {
  if (!reusable && !allowCharge) throw new Error("This narration is not cached. Confirm the displayed estimate to authorize ElevenLabs credits before generating.");
};

export const obtainNarration = async (brief: ProductionBrief, projectDir: string, allowCharge: boolean,cancelled=()=>false,expected?:CreditEstimate): Promise<{ narration: StudioNarration; reuse?: LegacyMatch }> => {
  const script = canonicalNarration(brief);
  const cache = await cacheFor(script);
  await mkdir(cache, { recursive: true });
  const sourceFile = path.join(cache, "source.json");
  const audioPath = path.join(cache, "narration.wav");
  const reuse = await findReusableNarration(script);
  let voice: StudioNarration["voice"]; let source: "reused" | "generated"; let words: TimedWord[] | undefined;
  if (existsSync(sourceFile) && existsSync(audioPath)) {
    ({ voice, words } = JSON.parse(await readFile(sourceFile, "utf8")));
    if(!voice || !voiceMatches(voice)) throw Error("Cached narration settings differ. Inspect the narration cache before regenerating.");
    source = "reused";
  } else if (reuse) {
    await copyFile(reuse.audioPath, audioPath);
    voice = reuse.voice; source = "reused";
    await writeFile(sourceFile, JSON.stringify({ voice, sourceProjectId: reuse.projectId }));
  } else {
    requireNarrationAuthorization(false, allowCharge);
    const marker=path.join(cache,"request.pending");
    const spoken=prepareSpokenScript(brief);
    const result = await requestNarration(cache,spoken,undefined,cancelled,expected);
    voice = { name: result.voiceName, id: result.voiceId, model: result.model, settings: result.settings };
    words = canonicalTimedWords(script,result.words); source = "generated";
    // Save immediately after the paid call so alignment or rendering failures never charge twice.
    try{
      await writeFile(sourceFile+".tmp", JSON.stringify({ voice, words, spokenScript:spoken }),{flush:true});
      await rename(sourceFile+".tmp",sourceFile);
    }catch{throw Error("ElevenLabs returned speech but local metadata could not be saved. Keep the audio and reservation. Check disk space and recover the cached recording before retrying.")}
    await rm(marker,{force:true});
  }
  const duration = await getMediaDurationSeconds(audioPath);
  let alignment: StudioNarration["alignment"] = { method: "elevenlabs-character-timestamps", coverage: 1, warnings: [] };
  const alignedFile = path.join(cache, "alignment-v1.json");
  if (!words) {
    if (existsSync(alignedFile)) ({ words, alignment } = JSON.parse(await readFile(alignedFile, "utf8")));
    else {
      const monoPath = path.join(cache, "alignment-16k.wav");
      await runFfmpeg(["-y", "-i", audioPath, "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", monoPath]);
      const result = await localWorker<{ words: TimedWord[]; alignment: StudioNarration["alignment"] }>({ operation: "align", audioPath: monoPath, script });
      ({ words, alignment } = result);
      await writeFile(alignedFile, JSON.stringify(result, null, 2));
    }
  }
  if (!Number.isFinite(duration)||duration<=0||!words || !words.length || words.some((word,i) => !Number.isFinite(word.start) || !Number.isFinite(word.end) || word.start<0 || word.end < word.start || word.end > duration+.1 || (i>0 && word.start < words![i-1]!.start))) throw new Error("Narration timestamps failed integrity checks.");
  await mkdir(path.join(projectDir, "audio"), { recursive: true });
  const projectAudio = path.join(projectDir, "audio", "narration.wav");
  await copyFile(audioPath, projectAudio);
  return { narration: { path: projectAudio, duration, script, words, alignment, voice, source, sourceProjectId: reuse?.projectId }, reuse };
};
