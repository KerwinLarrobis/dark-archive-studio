import {checkTopic,exclusions,topics} from "./topics.js";
import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { publicationCopy, publicationSchema, photoSourceSchema, parseProductionBrief, type StudioAsset, type StudioProject } from "@dark-archive/shared";
import { appConfig } from "../config.js";
import { RenderService } from "../pipeline/render-service.js";
import { analyzeAudioVolume, runFfmpeg } from "../utils/ffmpeg.js";
import { existsSync } from "node:fs";

import {evaluateEdit,sourceAudit} from "./self-review.js";
import {missingPassages,sourceWarnings} from "./editorial.js";
import { studioModelDir, localWorker, studioProjectsDir } from "./local-worker.js";
import { narrationPreflight, obtainNarration, requireNarrationAuthorization } from "./narration.js";
import { captureProcess } from "./process.js";
import { inspectStudioOutput } from "./quality.js";
import { previewEdit, buildStudioTimeline, validateTimeline } from "./timeline.js";
import {recoverRenderedEdit} from "./recovery.js";
import {produceSoundtrack,recordSoundtrackUse} from "./soundtrack.js";
import {sha256File} from "./music-intelligence.js";
import {plannerSources,pictureCacheKey,reuseCompletedPicture,savePictureCache} from "./picture-cache.js";
import {analyzeStudioMedia} from "./analysis.js";
import {captionSidecars} from "./captions.js";

export class StudioService {
  constructor(private readonly root=studioProjectsDir){}
  private queue:Promise<void>=Promise.resolve();
  private waiting=new Map<string,symbol>();
  private stopping=new Set<string>();
  async cancel(id:string){
    const p=await this.get(id);
    if(!this.active.has(id)||p.status!=="running"||p.runPid!==process.pid||p.progress>=98)throw Error("Production has finished or cannot be stopped here.");
    if(this.waiting.delete(id)){
      p.status="failed";p.stage="Cancelled";p.error="Cancelled before production. Your inputs are saved.";
      try{await this.save(p)}finally{this.active.delete(id)}
      return;
    }
    this.stopping.add(id);
  }
  private active=new Set<string>();
  get busy(){return this.active.size>0;}
  directory(id:string):string{if(!/^[a-f0-9-]{36}$/.test(id))throw new Error("Invalid Studio project identifier");return path.join(this.root,id);}
  async get(id:string):Promise<StudioProject>{
    const project:StudioProject=JSON.parse(await readFile(path.join(this.directory(id),"project.json"),"utf8"));
    if(project.id!==id)throw new Error("Studio project identifier mismatch");
    if(project.status==="running"&&!this.active.has(id)){
      let alive=false;if(project.runPid)try{process.kill(project.runPid,0);alive=true;}catch{/* Previous worker exited. */}
      if(!alive){project.status="failed";project.stage="Interrupted production";project.error="The previous processor stopped. Resume generation to reuse saved narration and analysis.";await this.save(project);}
    }
    if(project.status==="ready"&&!project.musicCredit){
      try{
        const record=JSON.parse(await readFile(path.join(this.directory(id),"soundtrack.json"),"utf8"));
        if(record.mode==="intelligent-local")project.musicCredit=record.selected.attribution;
      }catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")project.warnings.push("Unable to read music credit. Verify before publishing.");}
    }
    return project;
  }
  private async save(project:StudioProject){const file=path.join(this.directory(project.id),"project.json");await writeFile(`${file}.tmp`,JSON.stringify(project,null,2),{flush:true});await rename(`${file}.tmp`,file);}
  async publish(id:string,input:unknown){
    if(this.active.has(id))throw Error("Production busy");
    this.active.add(id);
    try{
      const p=await this.get(id);
      if(p.status!=="ready")throw Error("Finish rendering first");
      const meta=publicationSchema.parse(input);
      if(p.publication?.published&&!meta.published)throw Error("Already published. Reload this film.");
      if(publicationCopy(meta,p.musicCredit).length>5000)throw Error("Complete description exceeds 5,000 characters");
      p.publication=meta;
      await this.save(p);
      return p;
    }finally{this.active.delete(id);}
  }
  async list(){
    await mkdir(this.root,{recursive:true});
    const items=[];
    for(const entry of await readdir(this.root,{withFileTypes:true}))if(entry.isDirectory())try{const project=await this.get(entry.name);const image=project.assets.find(a=>a.mediaKind==="image")??project.assets.find(a=>a.previewPath);
    items.push({stage:project.stage,progress:project.progress,queuedAt:project.submission?.queuedAt,published:project.status==="ready"&&project.publication?.published,duration:project.narration?.duration,
      thumbnail:project.coverUrl??(image?"/api/studio/projects/"+project.id+"/media/"+image.id:undefined),id:project.id,title:project.title,status:project.status,createdAt:project.createdAt,outputUrl:project.outputUrl});}catch{/* Ignore unrelated directories. */}
    return items.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  }
  async checkImport(input:unknown,id?:string){await checkTopic(this.root,parseProductionBrief(input),id)}
  async topicList(){return exclusions(await topics(this.root))}
  private imports=Promise.resolve();
  private importBrief(input:unknown,id:string|undefined,confirmation?:unknown){
    const result=this.imports.then(async()=>{
      const brief=parseProductionBrief(input);
      await checkTopic(this.root,brief,id,confirmation);
      return id===undefined?this.createDraft(brief):this.replaceBrief(id,brief);
    });
    this.imports=result.then(()=>{},()=>{});
    return result;
  }
  create(input:unknown,confirmation?:unknown){return this.importBrief(input,undefined,confirmation)}
  updateBrief(id:string,input:unknown,confirmation?:unknown){return this.importBrief(input,id,confirmation)}
  private async createDraft(brief:StudioProject["brief"]):Promise<StudioProject>{
    const id=randomUUID();
    await mkdir(path.join(this.directory(id),"media"),{recursive:true});
    const project:StudioProject={id,title:brief.story.title,createdAt:new Date().toISOString(),brief,assets:[],status:"draft",stage:"Ready for media",progress:0,warnings:[]};
    await this.save(project);return project;
  }
  private assertEditable(p:StudioProject){
    if(p.status==="running"||this.active.has(p.id))throw Error("Production in progress");
    if(p.publication?.published)throw Error("Create a new film to revise a published production.");
  }
  private async replaceBrief(id:string,brief:StudioProject["brief"]):Promise<StudioProject>{
    if(this.active.has(id))throw new Error("The brief cannot change while this project is generating");
    const project=await this.get(id);
    this.assertEditable(project);
    project.brief=brief;project.title=brief.story.title;project.publication=undefined;project.musicCredit=undefined;project.status="draft";project.stage="Brief updated";project.progress=0;project.error=undefined;project.outputUrl=undefined;
    project.coverUrl=undefined;project.visualOutputUrl=undefined;project.narration=undefined;project.analysis=undefined;project.timeline=undefined;project.performance=undefined;project.warnings=[];
    await this.save(project);return project;
  }
  async requirePhoto(id:string,assetId:string,value:unknown){
    const project=await this.get(id);
    this.assertEditable(project);
    const asset=project.assets.find(a=>a.id===assetId);
    if(typeof value!=="boolean"||asset?.mediaKind!=="image"||project.status==="ready")
      throw Error("Choose an uploaded photograph in an inactive draft.");
    asset.mustInclude=value;
    project.timeline=undefined;
    await this.save(project);
    return project;
  }
  async addAsset(id:string,bytes:Buffer,originalName:string,context?:string):Promise<StudioAsset>{
    if(context!==undefined&&(!context.trim()||context.length>1000||/[\x00-\x1f]/.test(context)))throw new Error("Invalid media source context");
    if(this.active.has(id))throw new Error("Media cannot change while this project is generating");
    if(!bytes.length||bytes.length>300*1024*1024||!originalName.trim()||originalName.length>255||/[\\/:\x00-\x1f]/.test(originalName)||originalName==="."||originalName==="..")
      throw new Error("Invalid media name or size");
    const project=await this.get(id),sha256=createHash("sha256").update(bytes).digest("hex"),assetId=`asset-${sha256}`;
    this.assertEditable(project);
    const existing=project.assets.find(asset=>asset.id===assetId);if(existing)return existing;
    let target=path.join(this.directory(id),"media",sha256);const temporary=`${target}.upload`;
    await writeFile(temporary,bytes);
    try{
      let probe;
      const avif=bytes.length>=16&&bytes.toString("ascii",4,8)==="ftyp"&&
        (bytes.toString("ascii",8,12)==="avif"||bytes.toString("ascii",8,12)==="avis"||
         /(?:avif|avis)/.test(bytes.toString("ascii",16,Math.min(bytes.length,bytes.readUInt32BE(0),128))));
      try{
        if(avif){
          const image=await localWorker<{width:number;height:number}>({operation:"inspect-image",path:temporary},30_000);
          probe={streams:[{codec_type:"video",width:image.width,height:image.height}],format:{format_name:"image2"}};
        }else probe=JSON.parse((await captureProcess(appConfig.ffprobePath,["-v","error","-protocol_whitelist","file","-show_streams","-show_format","-of","json",temporary],60_000)).stdout);}
      catch{
        // Some existing uploads are AVIF with .jpg names. Preserve their original
        // bytes and let the actual image decoder establish their media kind.
        const image=await localWorker<{width:number;height:number}>({operation:"inspect-image",path:temporary},30_000);
        probe={streams:[{codec_type:"video",width:image.width,height:image.height}],format:{format_name:"image2"}};
      }
      const video=probe.streams.find((stream:{codec_type:string})=>stream.codec_type==="video");
      if(!video||!Number.isSafeInteger(video.width)||!Number.isSafeInteger(video.height)||video.width<1||video.height<1||video.width*video.height>100_000_000)throw new Error("No decodable visual stream found");
      const mediaKind=/^(image2|png_pipe|jpeg_pipe|webp_pipe|bmp_pipe|tiff_pipe|gif)$/.test(probe.format.format_name)?"image":"video";
      const uploadDir=path.join(mediaKind==="image"?appConfig.uploadedImagesDir:appConfig.uploadedVideosDir,"studio",id);
      await mkdir(uploadDir,{recursive:true});target=path.join(uploadDir,sha256);
      const asset:StudioAsset={id:assetId,sha256,originalName:path.basename(originalName),path:target,mediaKind,...(context?{context:context.trim()}:{})};
      if(mediaKind==="video"){
        if(!/^(mov,mp4,m4a,3gp,3g2,mj2|matroska,webm|avi|mpeg|mpegts|asf|flv|webm)$/.test(probe.format.format_name))throw new Error("Unsupported video container");
        const duration=Number(probe.format.duration);if(!Number.isFinite(duration)||duration<=0)throw new Error("Video duration is unavailable");
        asset.durationSeconds=duration;asset.previewPath=`${target}.preview.jpg`;
        await runFfmpeg(["-y","-ss",String(duration/2),"-i",temporary,"-frames:v","1",asset.previewPath]);
      }
      try{await rename(temporary,target);}catch(error){if((error as NodeJS.ErrnoException).code!=="EXDEV")throw error;await copyFile(temporary,target);await rm(temporary,{force:true});}
      project.assets.push(asset);project.publication=undefined;project.musicCredit=undefined;project.status="draft";project.stage="Media saved";project.outputUrl=undefined;project.visualOutputUrl=undefined;project.coverUrl=undefined;project.timeline=undefined;project.analysis=undefined;project.performance=undefined;project.progress=0;project.warnings=[];await this.save(project);return asset;
    }catch(error){await rm(temporary,{force:true});throw new Error(`Cannot import ${path.basename(originalName)}: ${error instanceof Error?error.message:String(error)}`);}
  }
  async detachAsset(id:string,assetId:string){
    const p=await this.get(id);
    if(this.active.has(id)||p.status==="running"||p.status==="ready")throw Error("Only inactive drafts can be edited");
    this.assertEditable(p);
    if(!p.assets.some(a=>a.id===assetId))throw Error("Unknown project media");
    this.active.add(id);
    try{
      p.assets=p.assets.filter(a=>a.id!==assetId);
      p.analysis=undefined;p.timeline=undefined;p.performance=undefined;
      p.outputUrl=undefined;p.visualOutputUrl=undefined;p.coverUrl=undefined;
      p.status="draft";p.progress=0;p.stage="Media updated";p.error=undefined;
      p.warnings=sourceWarnings(p.brief,p.assets);
      await this.save(p);
      return p;
    }finally{this.active.delete(id)}
  }
  async updateSource(id:string,assetId:string,input:unknown){
    const source=photoSourceSchema.parse(input);
    const project=await this.get(id);
    if(this.active.has(id)||project.status==="running")throw new Error("Wait for production to finish before editing sources");
    this.assertEditable(project);
    const asset=project.assets.find(a=>a.id===assetId);
    if(!asset)throw new Error("Unknown project media");
    asset.source=Object.keys(source).length?source:undefined;
    project.publication=undefined;project.musicCredit=undefined;project.status="draft";project.stage="Sources updated";project.progress=0;
    project.timeline=undefined;project.outputUrl=undefined;project.visualOutputUrl=undefined;project.coverUrl=undefined;
    project.error=undefined;project.warnings=sourceWarnings(project.brief,project.assets);
    await this.save(project);
    return asset;
  }
  private requirements(project:StudioProject){
    const blockers:string[]=[];
    if(!project.assets.length)blockers.push("Add at least one photograph or video clip.");
    for(const file of ["florence-2-base-ft/manifest.json","clip-vit-b32/vision_model_quantized.onnx","clip-vit-b32/text_model_quantized.onnx"]){
      if(!existsSync(path.join(studioModelDir,file)))blockers.push("Missing local model file "+file+". Run npm run studio:setup.");
    }
    return blockers;
  }
  async preflight(id:string,checkVoice=false){
    const project=await this.get(id);
    const cost=await narrationPreflight(project.brief),blockers=this.requirements(project);
    if(cost.reservationIssue)blockers.push(cost.reservationIssue);
    return {...cost,blockers,notes:sourceWarnings(project.brief,project.assets)};
  }
  // Serialize model work with Generate. Reuse one validated analysis in this
  // process only. Never cache a source decision or a rendered timeline here.
  private reviewed?:{key:string;results:Awaited<ReturnType<typeof analyzeStudioMedia>>};
  private async analysisKey(project:StudioProject){
    const hash=createHash("sha256").update(JSON.stringify([{...project.brief,publishing:undefined},project.assets.map(({id,path,context,source,mustInclude})=>({id,path,context,source,mustInclude}))]));
    for(const asset of project.assets){
      if(createHash("sha256").update(await readFile(asset.path)).digest("hex")!==asset.sha256)
        throw new Error("Stored media changed. Re-import "+asset.originalName);
      hash.update(asset.sha256);
    }
    return hash.digest("hex");
  }
  async review(id:string,checkVoice=false){
    if(this.active.has(id))throw new Error("This project is already being processed.");
    this.active.add(id);
    const work=this.queue.then(async()=>{
      const project=await this.get(id);
      if(project.status==="running")throw new Error("Production is already running.");
      const check=await this.preflight(id,checkVoice);
      if(check.blockers.length)return check;
      const key=await this.analysisKey(project);
      const results=this.reviewed?.key===key?this.reviewed.results:await analyzeStudioMedia(project.brief,project.assets);
      this.reviewed={key,results};
      const reviewed=(timeline:ReturnType<typeof previewEdit>,estimated:boolean)=>{
        const assessment=evaluateEdit(timeline,project.brief,results.media,results.analysis);
        return {...check,blockers:[...check.blockers,...assessment.defects],coverage:timeline.coverage,estimated};
      };
      if(!check.reusable)return reviewed(previewEdit(project.brief,results.media,results.analysis),true);
      const {narration}=await obtainNarration(project.brief,path.join(this.directory(id),"review"),false);
      const timeline=buildStudioTimeline(project.brief,narration,results.media,results.analysis);
      return reviewed(timeline,false);
    }).finally(()=>this.active.delete(id));
    this.queue=work.then(()=>undefined,()=>undefined);
    return work;
  }
  private lastQueued=0;
  private admissions=Promise.resolve();
  start(id:string,quote?:string|false,credits?:number){
    const task=this.admissions.then(()=>this.admit(id,quote,credits));
    this.admissions=task.then(()=>{},()=>{});
    return task;
  }
  private async admit(id:string,quote?:string|false,credits?:number):Promise<StudioProject>{
    if(this.active.has(id))throw Error("Already processing this film");
    const project=await this.get(id);
    this.assertEditable(project);
    const blockers=this.requirements(project);
    if(blockers.length)throw new Error(blockers.join(" "));
    const wasReady=project.status==="ready";
    const snapshot=JSON.stringify(project);
    // Revalidate saved data and costs before any production stage.
    project.brief=parseProductionBrief(project.brief);
    const preflight=await narrationPreflight(project.brief);
    if(preflight.reservationIssue)throw Error(preflight.reservationIssue);
    const paid=preflight.requiresCredits;
    if(wasReady&&quote!==undefined&&quote!==false)throw Error("This film is already complete. Open it in the Library.");
    if((paid||typeof quote==="string")&&(quote!==preflight.quote||credits!==preflight.credits))
      throw Error("Narration estimate changed. Check the updated estimate before generating.");
    const latest=await this.get(id);
    if(JSON.stringify(latest)!==snapshot)throw Error("Film changed. Reopen it before generating.");
    this.lastQueued=Math.max(Date.now(),this.lastQueued+1);
    project.submission={queuedAt:this.lastQueued,quote:preflight.quote,credits:preflight.credits,wasReady};
    if(this.active.has(id)||project.status==="running")throw Error("Production already in progress");
    this.active.add(id);project.outputUrl=undefined;project.visualOutputUrl=undefined;project.coverUrl=undefined;project.musicCredit=undefined;project.status="running";project.runPid=process.pid;project.stage="Waiting for local processor";project.progress=0;project.error=undefined;
    try{await this.save(project);}catch(error){this.active.delete(id);throw error;}
    this.enqueue(id);
    return project;
  }
  // Only untouched waiting entries may restart automatically. In-flight work
  // follows the existing interrupted-project path, including billing holds.
  async restoreQueue(){
    await mkdir(this.root,{recursive:true});
    const waiting:StudioProject[]=[];
    for(const name of await readdir(this.root)){
      if(!/^[a-f0-9-]{36}$/.test(name)||!existsSync(path.join(this.directory(name),"project.json")))continue;
      let p:StudioProject;
      try{p=JSON.parse(await readFile(path.join(this.directory(name),"project.json"),"utf8"))}
      catch(error){console.error("Cannot read saved Studio project",name,error);continue}
      if(p.id!==name||p.status!=="running"||p.progress!==0||!p.submission||this.active.has(name))continue;
      if(p.runPid&&p.runPid!==process.pid){
        try{process.kill(p.runPid,0);continue}catch{/* worker exited */}
      }
      waiting.push(p);
    }
    for(const p of waiting.sort((a,b)=>a.submission!.queuedAt-b.submission!.queuedAt)){
      this.lastQueued=Math.max(this.lastQueued,p.submission!.queuedAt);
      this.active.add(p.id);
      p.runPid=process.pid;
      try{await this.save(p);this.enqueue(p.id)}
      catch(error){this.active.delete(p.id);console.error("Cannot restore Studio project",p.id,error)}
    }
  }
  private enqueue(id:string){
    const token=Symbol();
    this.waiting.set(id,token);
    this.queue=this.queue.then(async()=>{
      if(this.waiting.get(id)!==token)return;
      this.waiting.delete(id);
      try{await this.produce(id)}
      catch(error){
        const current=await this.get(id);
        current.status="failed";
        current.error=error instanceof Error?error.message:String(error);
        current.stage=this.stopping.has(id)?"Cancelled":current.error.startsWith("Needs media")?"Needs media":"Generation stopped";
        await this.save(current);
      }finally{this.stopping.delete(id);this.active.delete(id)}
    }).catch(error=>console.error("Failed to save production state",id,error));
  }
  async waitForIdle(){await this.queue;}
  private async produce(id:string){
    const project=await this.get(id),dir=this.directory(id),started=performance.now();
    const {wasReady,credits,quote}=project.submission!;
    const priorTimeline=project.timeline;
    const performanceSeconds:Record<string,number>={};
    const stage=async(name:string,progress:number)=>{if(this.stopping.has(id))throw Error("Cancelled. Review the saved inputs to resume.");
      project.stage=name;project.progress=progress;await this.save(project);};
    const measure=async<T>(name:string,fn:()=>Promise<T>)=>{const tick=performance.now();const value=await fn();performanceSeconds[name]=(performance.now()-tick)/1000;return value;};
    await stage("Analyzing imported images locally",8);
    const cached=this.reviewed;
    const results=cached&&cached.key===await this.analysisKey(project)?cached.results:await analyzeStudioMedia(project.brief,project.assets,async(message,fraction,analysis)=>{
      project.analysis=analysis;await stage(message,10+fraction*12);
      if(analysis)await writeFile(path.join(dir,"visual-analysis.json"),JSON.stringify({analysis},null,2));
    });
    await writeFile(path.join(dir,"derived-media.json"),JSON.stringify(results.media.filter(a=>a.derivation),null,2));
    project.analysis=results.analysis;Object.assign(performanceSeconds,results.performance);
    await writeFile(path.join(dir,"visual-analysis.json"),JSON.stringify(results,null,2));
    await stage("Checking visual coverage",23);
    const history=path.join(dir,"editorial-history",Date.now()+"-"+randomUUID());
    await mkdir(history,{recursive:true});
    const recordReview=async(name:string,value:object)=>writeFile(path.join(history,name+".json"),
      JSON.stringify(value),{flag:"wx"});
    await recordReview("inputs",{id,brief:project.brief,media:results.media.map(a=>[a.id,a.sha256,!!a.mustInclude]),
      evidence:createHash("sha256").update(JSON.stringify(project.analysis)).digest("hex")});
    const gaps=missingPassages(project.brief,results.media,project.analysis);
    if(gaps.length){
      await recordReview("blocked",{gaps});
      await writeFile(path.join(dir,"editorial-review.json"),JSON.stringify({decision:"Needs media before narration",gaps},null,2));
      throw Error("Needs media. Add a relevant photograph or documented view for "+gaps.join(", ")+". No new narration was requested.");
    }
    await stage("Preparing narration and acoustic timing",25);
    const cost=await narrationPreflight(project.brief);
    if(cost.reservationIssue)throw Error(cost.reservationIssue);
    if(!cost.reusable){
      let audit:object={};
      const preview=previewEdit(project.brief,results.media,project.analysis,value=>{audit=value;});
      const assessment=evaluateEdit(preview,project.brief,results.media,project.analysis);
      await recordReview("estimate",{preview,assessment,audit});
      await writeFile(path.join(dir,"estimated-edit.json"),JSON.stringify({preview,assessment,audit},null,2));
      if(assessment.defects.length)throw Error("Editorial recovery could not produce a valid estimated edit. "+assessment.defects.join(" "));
    }
    const allowCharge=credits>0&&credits===cost.credits&&quote===cost.quote;
    requireNarrationAuthorization(cost.reusable,allowCharge);
    if(this.stopping.has(id))throw Error("Cancelled before narration.");
    const {narration,reuse}=await measure("narrationAndAlignment",()=>obtainNarration(project.brief,dir,allowCharge,()=>this.stopping.has(id),cost.estimate));project.narration=narration;
    await writeFile(path.join(dir,"narration.json"),JSON.stringify(narration,null,2));
    await stage("Matching story beats and planning the edit",38);
    const sources=await plannerSources();
    let review:object={};
    project.timeline=buildStudioTimeline(project.brief,narration,results.media,project.analysis,1080,1920,value=>{review=value;});
    const final=evaluateEdit(project.timeline,project.brief,results.media,project.analysis);
    const sourcesUsed=sourceAudit(project.timeline,project.brief,results.media,project.analysis);
    await recordReview("aligned",{sources,...review,final,timeline:project.timeline,sourcesUsed,
      verdict:final.defects.length?"needs attention":"passed planning"});
    await writeFile(path.join(dir,"editorial-review.json"),JSON.stringify({...review,final,sourcesUsed},null,2));
    await writeFile(path.join(dir,"timeline.json"),JSON.stringify(project.timeline,null,2));
    if(final.defects.length)throw Error("Editorial recovery could not resolve: "+final.defects.join(" ")+" Saved narration will be reused.");
    for(const [extension,text]of Object.entries(captionSidecars(project.timeline.captions)))await writeFile(path.join(dir,`captions.${extension}`),text);
    project.warnings=[...project.timeline.warnings,...final.timing.advisories];
    if(project.brief.direction.soundEffects!=="off")project.warnings.push("No new SFX are added; the adaptive treatment uses music intensity and deliberate reductions.");
    if(project.analysis.some(record=>record.width<400||record.height<400))project.warnings.push("Some source images are small. The export preserves their composition, but cannot recover missing detail.");
    await stage("Analyzing approved music and planning the soundtrack",42);
    const mixPath=path.join(dir,"audio","mix.wav");
    const originalMix=path.join(dir,"audio","original-mix.wav");
    if(reuse?.mixedPath){
      await copyFile(reuse.mixedPath,originalMix);
      if(reuse.audioManifestPath)await copyFile(reuse.audioManifestPath,path.join(dir,"audio","original-soundtrack-manifest.json"));
    }else{
      await copyFile(narration.path,originalMix);
    }
    const historyFile=path.join(this.root,"soundtrack-usage.json");
    const soundtrack=await measure("adaptiveSoundtrack",()=>produceSoundtrack(dir,project.brief,project.timeline!,narration,historyFile));
    project.warnings.push(...soundtrack.warnings);
    const mixLevels=await analyzeAudioVolume(mixPath);
    if(!Number.isFinite(mixLevels.maxVolumeDb)||mixLevels.maxVolumeDb>=0)throw new Error("Soundtrack is silent, unreadable or clipping");
    let pictureKey=await pictureCacheKey(project.timeline,results.media);
    const visualOutput=path.join(dir,"renders","studio-visual.mp4"),output=path.join(dir,"renders","studio.mp4");
    if(await reuseCompletedPicture(dir,pictureKey,priorTimeline,project.timeline,wasReady)){
      await stage("Reusing the verified completed picture",88);performanceSeconds.pictureReused=1;performanceSeconds.render=0;
    }else{
      await stage("Rendering story-aware shots",46);
      const rendered=await measure("render",()=>new RenderService().renderTimeline(dir,project.timeline!,results.media,originalMix,async fraction=>stage(fraction===1?"Composing transitions, titles and captions":`Rendering shots · ${Math.round(fraction*100)}%`,46+fraction*31)));
      await rename(rendered,visualOutput);
      performanceSeconds.pictureReused=0;
    }
    await stage("Combining picture and soundtrack",88);
    const pendingOutput=path.join(dir,"renders","soundtrack.partial.mp4");
    try{
    const verify=async()=>{
      await runFfmpeg(["-y","-i",visualOutput,"-i",mixPath,"-map","0:v:0","-map","1:a:0","-c:v","copy","-c:a","aac","-b:a","192k","-movflags","+faststart",pendingOutput]);
      await stage("Checking the complete export",92);
      return measure("qualityChecks",()=>inspectStudioOutput(pendingOutput,project.timeline!,results.media));
    };
    let qa;
    try{qa=await verify();}
    catch(error){
      const alternative=!wasReady&&!this.stopping.has(id)&&recoverRenderedEdit(project.timeline!,error,project.brief,results.media,project.analysis!,validateTimeline);
      if(!alternative)throw error;
      await recordReview("render-recovery",{failure:String(error),...alternative});
      project.timeline=alternative.timeline;
      await writeFile(path.join(dir,"timeline.json"),JSON.stringify(project.timeline,null,2));
      pictureKey=await pictureCacheKey(project.timeline,results.media);
      await stage("Recovering failed decoded verification",46);
      const rendered=await measure("recoveryRender",()=>new RenderService().renderTimeline(dir,project.timeline!,results.media,originalMix,async fraction=>stage("Rendering corrected edit · "+Math.round(fraction*100)+"%",46+fraction*31)));
      await rename(rendered,visualOutput);
      performanceSeconds.pictureReused=0;
      qa=await verify();
    }
    await writeFile(path.join(dir,"quality.json"),JSON.stringify(qa,null,2));
    const provenance={schema:1,sources,pictureKey,
      timeline:createHash("sha256").update(JSON.stringify(project.timeline)).digest("hex"),
      film:await sha256File(pendingOutput)};
    await recordReview("verified",{provenance,qa});
    await stage("Finalizing verified export",98);
    await rename(pendingOutput,output);
    await writeFile(path.join(dir,"production-engine.json"),JSON.stringify(provenance,null,2));
    }finally{await rm(pendingOutput,{force:true})}
    await savePictureCache(dir,pictureKey);
    if(this.stopping.has(id))throw Error("Cancelled after validation. Resume to reuse saved work.");
    project.outputUrl=`/api/studio/projects/${id}/video`;
    project.visualOutputUrl=`/api/studio/projects/${id}/visual-video`;
    project.coverUrl=project.timeline.opening?`/api/studio/projects/${id}/cover`:undefined;
    performanceSeconds.total=(performance.now()-started)/1000;
    project.performance=performanceSeconds;project.status="ready";project.stage="Video ready";project.progress=100;
    await this.save(project);
    if(soundtrack.trackSha256){
      try{await recordSoundtrackUse(historyFile,id,soundtrack.trackSha256);}
      catch(error){console.warn("Verified export saved. Could not update soundtrack history.",error);}
    }
  }
}







