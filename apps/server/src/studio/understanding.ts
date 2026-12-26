import {mkdir,readFile,writeFile,rm} from "node:fs/promises";
import path from "node:path";
import {z} from "zod";
import type {StudioAsset,VisualAnalysis} from "@dark-archive/shared";
import {appConfig} from "../config.js";
import {studioModelDir,studioCacheDir} from "./local-worker.js";
import {captureProcess} from "./process.js";

const region=z.object({x:z.number().min(0).max(1),y:z.number().min(0).max(1),width:z.number().positive().max(1),height:z.number().positive().max(1)}).refine(r=>r.x+r.width<=1.001&&r.y+r.height<=1.001);
const schema=z.object({version:z.literal("florence-observations-v1"),model:z.string(),revision:z.string(),modelSha256:z.string(),implementationSha256:z.string(),runtime:z.object({transformers:z.string(),sharp:z.record(z.string(),z.string())}).optional(),device:z.literal("cpu"),caption:z.string(),objects:z.array(z.object({label:z.string(),region,repeatability:z.number().min(0).max(1)})),warnings:z.array(z.string()),cached:z.boolean(),elapsedSeconds:z.number(),peakWorkingSetMiB:z.number()});

export async function understandAsset(asset:StudioAsset):Promise<NonNullable<VisualAnalysis["understanding"]>>{
  const model=path.join(studioModelDir,"florence-2-base-ft");
  try{await readFile(path.join(model,"manifest.json"));}catch{throw new Error("Florence visual understanding is not installed. Run npm run studio:setup; production does not download models.");}
  const requests=path.join(studioCacheDir,"understanding/requests");await mkdir(requests,{recursive:true});
  const request=path.join(requests,`${asset.sha256}-${process.pid}.json`);
  await writeFile(request,JSON.stringify({asset,model,cacheDir:path.join(studioCacheDir,"understanding")}));
  try{
    const result=await captureProcess(process.execPath,[path.join(appConfig.repoRoot,"tools/studio/vision.mjs"),request],300_000);
    return schema.parse(JSON.parse(result.stdout));
  }finally{await rm(request,{force:true});}
}
