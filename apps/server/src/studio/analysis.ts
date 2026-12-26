import {createHash} from "node:crypto";
import {readFile,mkdir,writeFile} from "node:fs/promises";
import path from "node:path";
import type {ProductionBrief,StudioAsset,VisualAnalysis,PhotoIdentityMatch} from "@dark-archive/shared";
import {localWorker,studioCacheDir} from "./local-worker.js";
import {appConfig} from "../config.js";
import {captureProcess} from "./process.js";
import {physicalForm,visualQueries} from "./editorial.js";
import {understandAsset} from "./understanding.js";

// One analysis path for normal Generate and bounded development rehearsals.
// Every expensive process exits before the next family is loaded.
async function analyzeBatch(brief:ProductionBrief,assets:StudioAsset[],onProgress:(message:string,fraction:number,analysis?:VisualAnalysis[])=>Promise<void>=async()=>{}){
  const performanceSeconds:Record<string,number>={};
  const measure=async<T>(name:string,run:()=>Promise<T>)=>{const tick=performance.now();const value=await run();performanceSeconds[name]=(performance.now()-tick)/1000;return value;};
  for(const asset of assets)if(createHash("sha256").update(await readFile(asset.path)).digest("hex")!==asset.sha256)throw new Error(`Stored media changed unexpectedly: ${asset.originalName}. Re-import it to establish a new content identity.`);
  const queries=visualQueries(brief);
  const results=assets.length?await measure("visualAnalysis",()=>localWorker<{analysis:VisualAnalysis[];_performance?:{peakWorkingSetMiB:number}}>({operation:"analyze",assets,queries,verifyCopies:false,cacheDir:path.join(studioCacheDir,"visual")})):{analysis:[]};
  if(results._performance)performanceSeconds.visualWorkerPeakMiB=results._performance.peakWorkingSetMiB;
  const analysis=results.analysis;
  if(assets.length){
    await measure("visualUnderstanding",async()=>{
      for(const [index,asset]of [...assets].sort((a,b)=>a.id.localeCompare(b.id)).entries()){
        await onProgress(`Understanding photograph ${index+1} of ${assets.length} locally`,index/assets.length,analysis);
        const record=analysis.find(record=>record.assetId===asset.id)!;
        record.understanding=await understandAsset(asset);
        performanceSeconds.understandingPeakMiB=Math.max(performanceSeconds.understandingPeakMiB??0,record.understanding.peakWorkingSetMiB);
        await onProgress(`Saved understanding for photograph ${index+1} of ${assets.length}`,(index+1)/assets.length,analysis);
      }
    });
    const regional=await measure("regionalAnalysis",()=>localWorker<{results:{assetId:string;regions:VisualAnalysis["regions"];captionScores:Record<string,number>}[]}>({operation:"regional",assets,analysis,queries:Object.fromEntries(Object.entries(queries).filter(([key])=>key.startsWith("subject:")).map(([key,value])=>[key.slice(8),value])),cacheDir:path.join(studioCacheDir,"regions")}));
    for(const record of analysis){const item=regional.results.find(region=>region.assetId===record.assetId);record.regions=item?.regions;record.captionScores=item?.captionScores;record.captionSemanticVersion="clip-text-observation-v1";record.regionalVersion="semantic-regions-v2";}
    const presentation=await measure("presentationAnalysis",()=>localWorker<{results:{assetId:string;presentation:VisualAnalysis["presentation"]}[]}>({operation:"presentation",assets,cacheDir:path.join(studioCacheDir,"presentation")}));
    for(const record of analysis)record.presentation=presentation.results.find(item=>item.assetId===record.assetId)?.presentation;
  }
  return {analysis,performance:performanceSeconds};
}


// Caption evidence permits a boundary search. Only measured, protected
// panel geometry can produce a child, never the caption alone.
export function mayContainPanels(caption:string){
  if(/newspaper|article|page of/i.test(caption))return false;
  return /collage|montage|(?:series|collection|grid|arrangement) of (?:pictures|photos|images|photographs)|(?:two|three|four|several) .{0,24}(?:images|photos|photographs|pictures)|side by side|above a picture|on the left.{0,150}on the right/i.test(caption);
}

export async function analyzeStudioMedia(brief:ProductionBrief,assets:StudioAsset[],onProgress?:(message:string,fraction:number,analysis?:VisualAnalysis[])=>Promise<void>){
  const base=await analyzeBatch(brief,assets,async(m,f,a)=>onProgress?.(m,f*.5,a));
  const composites=base.analysis.filter(a=>mayContainPanels(a.understanding?.caption??"")).map(a=>a.assetId);
  const protectedRegions=Object.fromEntries(base.analysis.map(a=>[a.assetId,[
    ...(a.readableLines??[]).map(line=>line.region),
    ...(a.understanding?.objects??[]).filter(o=>/\bface\b/i.test(o.label)&&o.repeatability>=.85).map(o=>o.region)
  ]]));
  const {children,matches}=assets.length?await localWorker<{children:StudioAsset[];matches:PhotoIdentityMatch[]}>({
    operation:"decompose",assets,composites,protected:protectedRegions,cacheDir:path.join(studioCacheDir,"panels-v1")
  }):{children:[],matches:[]};
  for(const child of children){
    const parent=assets.find(a=>a.id===child.derivation!.parentId)!;
    child.context=parent.context;
    if(parent.source)child.source={...parent.source,subject:undefined,caption:undefined};
  }
  if(children.length){
    const extra=await analyzeBatch(brief,children,async(m,f,a)=>onProgress?.("Panel analysis · "+m,.5+f*.5,[...base.analysis,...(a??[])]));
    base.analysis.push(...extra.analysis);
    for(const [k,v] of Object.entries(extra.performance))base.performance["panel_"+k]=v;
  }
  for(const a of base.analysis){
    a.panelCount=children.filter(c=>c.derivation?.parentId===a.assetId).length;
    a.photoIdentity=matches.filter(m=>m.version==="photo-identity-v1"&&m.ids.includes(a.assetId));
    a.nearDuplicates=a.photoIdentity.flatMap(m=>m.ids.filter(id=>id!==a.assetId));
    a.sharedPhotos=a.photoIdentity;
  }
  await retryInscriptions(brief,[...assets,...children],base.analysis);
  await onProgress?.("Saved photographic relationships",1,base.analysis);
  return {...base,media:[...assets,...children]};
}





export async function retryInscriptions(brief:ProductionBrief,assets:StudioAsset[],analysis:VisualAnalysis[]){

  const people=brief.story.entities.filter(e=>e.kind==="person");
  for(const r of analysis){
    const asset=assets.find(a=>a.id===r.assetId);
    const full=/screenshot|text on|words on|infographic|newspaper|poster|headline/i.test(r.understanding?.caption??"")||(r.lineRegions?.length??0)>5;
    const folder=path.join(studioCacheDir,full?"source-text-v1":"inscriptions-v1");
    if(!asset||r.inscriptionLines||!full&&(!people.length||!["memorial","marker","newspaper","document"].includes(physicalForm(r))||
       Math.max(r.width,r.height)>1200||(r.readableLines?.length??0)>4))continue;
    const file=path.join(folder,asset.sha256+".json");
    try{
      await mkdir(folder,{recursive:true});
      const cached=await readFile(file,"utf8").catch(()=>undefined);
      const raw=cached??(await captureProcess(process.env.STUDIO_PYTHON||path.join(appConfig.repoRoot,".studio-venv","Scripts","python.exe"),
        [path.join(appConfig.repoRoot,"tools","studio","inscription.py"),asset.path,folder,...(full?["--full"]:[])],30000)).stdout;
      const lines=JSON.parse(raw);
      if(Array.isArray(lines)&&lines.every(s=>typeof s==="string")){
        r.inscriptionLines=lines;
        if(!cached)await writeFile(file,raw);
      }
    }catch{r.warnings.push("Regional inscription OCR unavailable. No identity inferred from this pass.");}
  }
}
