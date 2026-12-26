import express from "express";
import path from "node:path";
import {readFile,writeFile,mkdir,rename} from "node:fs/promises";
import {existsSync} from "node:fs";
import {catalogSchema} from "./soundtrack.js";
import {candidates,categories,decisionFor,productionTrim,review,saveReview,shelf} from "./reviews.js";
import {studioProjectsDir} from "./local-worker.js";
import {analyzeMusic,planSoundtrack,sha256File} from "./music-intelligence.js";
import {measureLoudness,renderSoundtrackAudio} from "./adaptive-audio.js";
import {appConfig} from "../config.js";
import type {StudioNarration,StudioTimeline,ProductionBrief} from "@dark-archive/shared";


export const voices=(process.env.STUDIO_PREVIEW_PROJECTS??"").split(",").map(id=>id.trim()).filter(id=>/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)).slice(0,2);
const previewDir=(voice:string,hash:string)=>path.join(shelf,productionTrim(hash)===0?"v1":"v2",voice,hash);
export async function library(){
 const catalog=catalogSchema.parse(JSON.parse(await readFile(path.join(appConfig.repoRoot,"assets/studio/music/approved.json"),"utf8")));
 const refs=await Promise.all(catalog.tracks.map(async t=>({
   sha256:t.sha256,license:t.license,path:path.join(appConfig.musicDir,"studio-approved",t.id+".mp3"),
   ...await decisionFor(t.sha256,t.id==="intervention-no-melody"?"mystery":"reflection")
 })));
 return [...refs,...await candidates()];
}
export async function preview(item:{sha256:string;path:string},voice:string){
  const dir=path.join(studioProjectsDir,voice);
  const json=async(name:string)=>JSON.parse(await readFile(path.join(dir,name+".json"),"utf8"));
  const narration:StudioNarration=await json("narration");
  narration.path=path.join(dir,"audio/narration.wav");
  const out=previewDir(voice,item.sha256),done=path.join(out,"ready.json");
  if(existsSync(done)&&existsSync(path.join(out,"mix.wav"))&&existsSync(path.join(out,"music-ducked.wav")))return;
  if(await sha256File(item.path)!==item.sha256)throw Error("Recording changed");
  const {analysis}=await analyzeMusic(item.path);
  const plan=planSoundtrack(analysis,(await json("project")).brief as ProductionBrief,await json("timeline") as StudioTimeline,narration);
  await mkdir(out,{recursive:true});
  const mix=await renderSoundtrackAudio(out,narration,item.path,plan,productionTrim(item.sha256));
  const stats={start:plan.sourceStart,bed:await measureLoudness(mix.bed),speech:await measureLoudness(narration.path),mix:mix.loudness};
  await writeFile(done+".tmp",JSON.stringify(stats));await rename(done+".tmp",done);
 }

export const musicRouter=express.Router();
musicRouter.use((_req,res,next)=>{res.set("Cache-Control","private, no-store");next()});
musicRouter.get("/",async(_req,res)=>{
 const tracks=(await library()).map(({sha256,license,status,category,notes})=>({
  sha256,title:license.title,artist:license.artist,source:license.sourceUrl,status,category,notes
 }));
 res.json({tracks,categories});
});
musicRouter.put("/:hash",async(req,res)=>{
 const item=(await library()).find(t=>t.sha256===req.params.hash);
 const input=review.safeParse(req.body);
 if(!item||!input.success)return res.sendStatus(400);
 if(input.data.status==="approved"&&await sha256File(item.path).catch(()=>"")!==item.sha256)
   return res.status(409).send("Restore the verified recording before activating it.");
 await saveReview(item.sha256,input.data);
 res.sendStatus(204);
});
let queue=Promise.resolve();
musicRouter.get("/:hash/:voice/:part",async(req,res)=>{
 const {hash,voice,part}=req.params;
 const item=(await library()).find(t=>t.sha256===hash),id=voices[Number(voice)];
 if(!item||!id||!["mix","solo","original"].includes(part))return res.sendStatus(404);
 const old=path.join(shelf,"v1",id,hash);
 const dir=part==="original"||item.status!=="approved"&&existsSync(path.join(old,"ready.json"))?old:previewDir(id,hash);
 const file=path.join(dir,part==="solo"?"music-ducked.wav":"mix.wav");
 if(!existsSync(file)||!existsSync(path.join(dir,"ready.json"))){
  if(part==="original")return res.sendStatus(404);
  const task=queue.then(()=>preview(item,id));
  queue=task.catch(()=>{});
  try{await task}catch{return res.sendStatus(503)}
 }
 res.sendFile(file);
});
