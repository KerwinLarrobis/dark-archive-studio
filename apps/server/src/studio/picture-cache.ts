import {createHash} from "node:crypto";
import {readFile,writeFile} from "node:fs/promises";
import path from "node:path";
import type {StudioAsset,StudioTimeline} from "@dark-archive/shared";
import {z} from "zod";
import {appConfig} from "../config.js";
import {sha256File} from "./music-intelligence.js";

const schema=z.object({version:z.literal("1.0"),key:z.string(),sha256:z.string()});
export async function pictureCacheKey(timeline:StudioTimeline,assets:StudioAsset[]){
  const hash=createHash("sha256");
  hash.update(JSON.stringify([timeline,assets.map(asset=>[asset.id,asset.sha256])]));
  for(const name of ["apps/server/src/studio/render.ts","apps/server/src/pipeline/render-service.ts","apps/server/src/studio/typography.ts","apps/server/src/studio/cinematic.ts","apps/server/src/utils/text-utils.ts","assets/studio/fonts/approved-ass-metrics.json","assets/studio/fonts/approved-metrics.json","assets/studio/fonts/approved-provenance.json"]){
    hash.update(await readFile(path.join(appConfig.repoRoot,name)));
  }
  return hash.digest("hex");
}
export async function reuseCompletedPicture(directory:string,key:string,priorTimeline:StudioTimeline|undefined,timeline:StudioTimeline,wasReady:boolean){
  const file=path.join(directory,"renders/studio-visual.mp4"),manifest=path.join(directory,"renders/picture-cache.json");
  try{
    const cache=schema.parse(JSON.parse(await readFile(manifest,"utf8")));
    return cache.key===key&&cache.sha256===await sha256File(file);
  }catch(error){
    if((error as NodeJS.ErrnoException).code!=="ENOENT")return false;
  }
  // Adopt completed pre-cache projects only when the normal planner reproduces
  // their exact saved edit and their previous full-output QA succeeded.
  if(!wasReady||JSON.stringify(priorTimeline)!==JSON.stringify(timeline))return false;
  try{
    const qa=JSON.parse(await readFile(path.join(directory,"quality.json"),"utf8")) as {passed:boolean};
    if(!qa.passed)return false;
    await sha256File(file);return true;
  }catch{return false;}
}
export async function savePictureCache(directory:string,key:string){
  await writeFile(path.join(directory,"renders/picture-cache.json"),JSON.stringify({version:"1.0",key,sha256:await sha256File(path.join(directory,"renders/studio-visual.mp4"))},null,2));
}

// Identifies source files present during planning, independently of the
// renderer cache key. This does not attest to the loaded executable.
export async function plannerSources(){
  const files=["timeline","timing","closure","self-review","recovery","required-planning","required-allocation","photo-identity","opportunities","editorial","cinematic","coverage","opening","layout","typography","captions","transitions"];
  return Object.fromEntries(await Promise.all(files.map(async name=>[
    name,await sha256File(path.join(appConfig.repoRoot,"apps/server/src/studio",name+".ts"))
  ] as const)));
}




