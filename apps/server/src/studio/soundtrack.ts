import {candidates,decisionFor,productionTrim} from "./reviews.js";
import {copyFile,mkdir,readFile,rename,rm,writeFile} from "node:fs/promises";
import path from "node:path";
import {randomUUID} from "node:crypto";
import {z} from "zod";
import type {ProductionBrief,StudioNarration,StudioTimeline} from "@dark-archive/shared";
import {appConfig} from "../config.js";
import {analyzeMusic,rankSoundtracks,sha256File,type MusicTrack} from "./music-intelligence.js";
import {renderSoundtrackAudio} from "./adaptive-audio.js";

const licenseSchema=z.object({title:z.string().min(1),artist:z.string().min(1),sourceUrl:z.url(),license:z.string().min(1),licenseUrl:z.url(),attribution:z.string().min(1),description:z.string(),verifiedAt:z.string(),notes:z.string().optional()});
export const catalogSchema=z.object({version:z.literal("1.0"),tracks:z.array(z.object({id:z.string().regex(/^[a-z0-9-]+$/),sha256:z.string().regex(/^[a-f0-9]{64}$/),source:z.object({root:z.enum(["remoteAudioCacheDir","cacheDir"]),relativePath:z.string()}),license:licenseSchema,approval:z.string().min(1)}))});
const historySchema=z.array(z.object({projectId:z.string(),trackSha256:z.string(),at:z.string()}));
export type SoundtrackHistory=z.infer<typeof historySchema>;
export const readSoundtrackHistory=async(file:string):Promise<SoundtrackHistory>=>{
  try{return historySchema.parse(JSON.parse(await readFile(file,"utf8")));}catch{return [];}
};
export async function recordSoundtrackUse(file:string,projectId:string,trackSha256:string){
  const recent=(await readSoundtrackHistory(file)).filter(item=>item.projectId!==projectId);
  recent.push({projectId,trackSha256,at:new Date().toISOString()});
  await mkdir(path.dirname(file),{recursive:true});const temporary=`${file}.${randomUUID()}.tmp`;
  await writeFile(temporary,JSON.stringify(recent.slice(-20),null,2));await rename(temporary,file);
}
export async function approvedSoundtracks(options:{musicDir?:string;catalogFile?:string;roots?:{cacheDir:string;remoteAudioCacheDir:string}}={}){
  const directory=path.join(options.musicDir??appConfig.musicDir,"studio-approved");
  const catalog=catalogSchema.parse(JSON.parse(await readFile(options.catalogFile??path.join(appConfig.repoRoot,"assets/studio/music/approved.json"),"utf8")));
  const tracks:MusicTrack[]=[],warnings:string[]=[],cacheHits:Record<string,boolean>={};
  const roots=options.roots??appConfig;
  await mkdir(directory,{recursive:true});
  const production=!options.catalogFile&&!options.roots&&!options.musicDir;
  for(const entry of catalog.tracks){
    try{
      const decision=production?await decisionFor(entry.sha256):undefined;
      if(decision && decision.status!=="approved")continue;
      const file=path.join(directory,`${entry.id}.mp3`),root=path.resolve(roots[entry.source.root]),source=path.resolve(root,entry.source.relativePath),relative=path.relative(root,source);
      if(relative.startsWith("..")||path.isAbsolute(relative))throw new Error("Approved source escaped its configured root");
      let installed=false;try{installed=await sha256File(file)===entry.sha256;}catch{/* Not installed yet. */}
      if(!installed){
        if(await sha256File(source)!==entry.sha256)throw new Error("Cached bytes do not match the approved recording");
        const temporary=`${file}.${randomUUID()}.tmp`;await copyFile(source,temporary);await rename(temporary,file);
      }
      await writeFile(`${file}.license.json`,JSON.stringify({...entry.license,sha256:entry.sha256,studioApproved:true,approval:entry.approval},null,2));
      const {analysis,cached}=await analyzeMusic(file);cacheHits[entry.id]=cached;
      tracks.push({path:file,license:entry.license,analysis,category:decision?.category});
    }catch(error){warnings.push(`${entry.license.title} unavailable: ${error instanceof Error?error.message:String(error)}`);}
  }
  if(production){
    try{
      for(const item of await candidates()){
        if(item.status!=="approved")continue;
        try{
          if(await sha256File(item.path)!==item.sha256)throw Error("Recording changed");
          const {analysis,cached}=await analyzeMusic(item.path);
          cacheHits[item.id]=cached;
          tracks.push({path:item.path,license:item.license,analysis,category:item.category});
        }catch{warnings.push(item.id+" unavailable. Restore the reviewed recording.");}
      }
    }catch{warnings.push("Cannot load private reviews. Check audition metadata.");}
  }
  return {tracks,warnings,cacheHits};
}
export const automaticMusicHash="9844d103a492b51e02cb89daeabb6da02d0d15f2568f887913690a051a3fdec6";
export const automaticTrimDb=productionTrim(automaticMusicHash)-1;
export async function produceSoundtrack(directory:string,brief:ProductionBrief,timeline:StudioTimeline,narration:StudioNarration,historyFile:string){
  const library=await approvedSoundtracks(),history=await readSoundtrackHistory(historyFile);
  const ranking=rankSoundtracks(library.tracks.filter(t=>t.analysis.sourceSha256===automaticMusicHash),brief,timeline,narration,history.map(item=>item.trackSha256));
  const choice=ranking.find(item=>item.plan),output=path.join(directory,"audio/mix.wav");
  await mkdir(path.dirname(output),{recursive:true});
  if(!choice?.plan){
    await copyFile(narration.path,output);
    await rm(path.join(directory,"soundtrack-attribution.txt"),{force:true});
    const warning="Dark Walk is unavailable. Exported narration only.";
    await writeFile(path.join(directory,"soundtrack.json"),JSON.stringify({mode:"narration-only",warnings:[...library.warnings,warning],sfxAdded:false},null,2));
    return {trackSha256:undefined,warnings:[...library.warnings,warning]};
  }
  const mix=await renderSoundtrackAudio(path.join(directory,"audio"),narration,choice.track.path,choice.plan,automaticTrimDb);
  await writeFile(path.join(directory,"soundtrack.json"),JSON.stringify({version:"1.0",mode:"intelligent-local",selected:{path:choice.track.path,sha256:choice.track.analysis.sourceSha256,...choice.track.license},analysisCacheHits:library.cacheHits,
    ranking:ranking.map(item=>({title:item.track.license.title,sha256:item.track.analysis.sourceSha256,score:item.plan?.score,reasons:item.plan?.reasons,sourceStart:item.plan?.sourceStart,loop:item.plan?.loop,error:item.error})),
    plan:choice.plan,mixReport:"audio/adaptive-soundtrack.json",musicGainDb:mix.musicGainDb,postDuckMusicGainDb:mix.settings.postDuckMusicGainDb,sfxAdded:false,warnings:library.warnings},null,2));
  await writeFile(path.join(directory,"soundtrack-attribution.txt"),choice.track.license.attribution+"\n");
  return {trackSha256:choice.track.analysis.sourceSha256,warnings:library.warnings};
}






