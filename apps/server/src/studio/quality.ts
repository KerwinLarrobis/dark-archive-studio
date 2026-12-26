import {readingWindow,assertCinematicTiming} from "./timing.js";
import {localWorker} from "./local-worker.js";
import {layerBoxAt} from "./cinematic.js";
import type { StudioAsset, StudioTimeline } from "@dark-archive/shared";
import { appConfig } from "../config.js";
import { captureProcess } from "./process.js";
import { validateTimeline } from "./timeline.js";
import {measureLoudness} from "./adaptive-audio.js";

export async function checkRenderedCoverage(output:string,timeline:StudioTimeline,assets:StudioAsset[]){
  type Sample={shot:string;frame:number;path:string;asset:string;sourceTime?:number;
    box?:{x:number;y:number;width:number;height:number}};
  const samples=timeline.shots.flatMap<Sample>(s=>{
    if(s.kind==="slate")throw Error("Unresolved media slot: "+s.beatId);
    if(!assets.length)return []; // Older standalone QA callers have no media inventory.
    if(s.kind==="video"){
      const source=assets.find(x=>x.id===s.assetId);
      if(!source)throw Error("Missing clip for "+s.id);
      const duration=s.endFrame-s.startFrame;
      const count=Math.ceil(duration/(2*timeline.fps));
      return Array.from({length:count},(_,i)=>{
        const local=Math.floor((i+.5)*duration/count);
        return {shot:s.id,frame:s.startFrame+local,path:source.path,asset:s.assetId,sourceTime:s.sourceStart+local/timeline.fps};
      });
    }
    if(!s.composition?.layers.length)throw Error("Missing photographic composition for "+s.id);
    const scene=s.composition;
    return scene.layers.flatMap((l,index)=>{
      const a=l.animation,source=assets.find(item=>item.id===l.assetId);
      if(!a||!source)throw Error("Missing photographic layer for "+s.id);
      if(l.role==="context"&&a.enter===0&&a.exit===a.fadeOut)return [];
      const {start,stop,arrival,readable,end}=readingWindow(l,s.endFrame-s.startFrame,scene.transitionIn,timeline.fps,scene.layers.slice(index+1));
      if(stop<=start)throw Error("No settled exposure for "+s.id);
      const n=Math.max(1,Math.ceil((stop-start)/(timeline.fps*2)));
      const frames=new Set(Array.from({length:n},(_,i)=>Math.floor(start+(i+.5)*(stop-start)/n)));
      if((arrival!==undefined||s.startFrame===0)&&end>readable){
        frames.add(readable);
        frames.add(end-1);
      }
      const sample=(f:number)=>{if(f>=start&&f<stop)frames.add(f);};
      sample(start+1);
      sample(stop-1);
      for(const k of a.keys)sample(k.frame);
      for(const g of timeline.editorialGraphics??[]){
        if(g.kind!=="title"&&g.kind!=="emphasis")continue;
        const exit=Math.ceil(g.end*timeline.fps)-s.startFrame;
        sample(exit-1);sample(exit+1);
      }
      return [...frames].map(local=>{
        return {shot:s.id,frame:s.startFrame+local,box:layerBoxAt(a.keys,local),path:source.path,asset:l.assetId};
      });
    });
  }).sort((a,b)=>a.frame-b.frame);
  if(!samples.length)return [];
  const titles=(timeline.editorialGraphics??[]).flatMap((g,i)=>{
    if(!["title","emphasis"].includes(g.kind)||!g.text.trim())return [];
    const start=g.start+Math.max(.1,g.entrance??.45)+.05,end=g.end-(g.kind==="title"?.2:(g.exitMs??300)/1000)-.05;
    if(end<=start)return [];
    const line={line:i,x:g.x,y:g.y,width:g.width,size:g.size};
    const frames=[start,(start+end)/2,end].map(time=>({...line,frame:Math.round(time*timeline.fps),exit:false}));
    const exit=Math.ceil(g.end*timeline.fps)+1;
    if(exit<timeline.totalFrames)frames.push({...line,frame:exit,exit:true});
    return frames;
  });
  const blends=timeline.shots.flatMap(s=>{
    if(s.kind!=="image"||s.handoff?.kind!=="dissolve"||!s.composition?.transitionIn)return [];
    const n=s.composition.transitionIn;
    return [0,Math.floor(n/2),n].map((offset,phase)=>({blend:s.id,frame:s.startFrame+offset,phase}));
  });
  return (await localWorker<{checks:unknown[]}>({operation:"verify-coverage",output,samples,titles,blends})).checks;
}

export const inspectStudioOutput=async(output:string,timeline:StudioTimeline,assets:StudioAsset[]=[])=>{
  validateTimeline(timeline);
  assertCinematicTiming(timeline);
  const probe=JSON.parse((await captureProcess(appConfig.ffprobePath,["-v","error","-show_streams","-show_format","-of","json",output])).stdout);
  const video=probe.streams.find((stream:{codec_type:string})=>stream.codec_type==="video");
  const audio=probe.streams.find((stream:{codec_type:string})=>stream.codec_type==="audio");
  if(!video||!audio)throw new Error("Export is missing video or audio");
  if(video.width!==timeline.width||video.height!==timeline.height)throw new Error("Export dimensions do not match the timeline");
  if(Math.abs(Number(video.duration)-timeline.totalFrames/timeline.fps)>.05||Math.abs(Number(audio.duration)-timeline.narrationDuration)>.08)throw new Error("Export duration does not preserve the complete narration");
  const decoded=await captureProcess(appConfig.ffmpegPath,["-hide_banner","-threads","2","-i",output,"-filter_threads","1","-vf","blackdetect=d=0.1:pix_th=0.08:pic_th=0.98","-af","volumedetect,silencedetect=noise=-55dB:d=1","-f","null","-"]);
  const peak=Number(decoded.stderr.match(/max_volume:\s*([\d.-]+)/)?.[1]);
  const mean=Number(decoded.stderr.match(/mean_volume:\s*([\d.-]+)/)?.[1]);
  const black=decoded.stderr.match(/black_start:[^\r\n]+/g)??[];
  const silence=decoded.stderr.match(/silence_(?:start|end):[^\r\n]+/g)??[];
  if(!Number.isFinite(peak)||peak>=0||mean<-55)throw new Error(`Export audio integrity failed (mean ${mean} dB, peak ${peak} dB)`);
  if(black.length)throw new Error(`Unexpected black frames: ${black.join("; ")}`);
  if(/Error while|corrupt|Invalid data/i.test(decoded.stderr))throw new Error("Export has decoding errors");
  const loudness=await measureLoudness(output);
  if(loudness.truePeakDb>-.5)throw new Error(`Encoded soundtrack exceeds true-peak headroom (${loudness.truePeakDb} dBTP)`);
  const cameraFramesChecked=timeline.shots.reduce((sum,shot)=>sum+(shot.kind==="image"&&shot.composition?shot.endFrame-shot.startFrame:0),0);
  const layerFramesChecked=timeline.shots.reduce((sum,shot)=>sum+(shot.kind==="image"&&shot.composition?(shot.endFrame-shot.startFrame)*shot.composition.layers.filter(layer=>layer.animation).length:0),0);
  const renderedCoverage=await checkRenderedCoverage(output,timeline,assets);
  return {passed:true,renderedCoverage,dimensions:[video.width,video.height],videoDuration:Number(video.duration),audioDuration:Number(audio.duration),frames:Number(video.nb_frames),peakDb:peak,meanDb:mean,loudness,blackIntervals:black,silenceIntervals:silence,cameraFramesChecked,layerFramesChecked,notes:["Full export decoded. Document camera paths and independent media trajectories are checked at every frame against their explicitly localized focal regions and protected photographic subjects.","Visible protected subjects must stay in frame and outside the caption band. Font advances bound line wrapping; title/subject relationships still require visual review.","Secondary material can leave after its narrative purpose ends. Technical checks do not establish creative quality or historical identity."]};
};
