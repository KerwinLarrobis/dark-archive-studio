import {assertCinematicTiming} from "./timing.js";
import {checkRenderedCoverage} from "./quality.js";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ImageShot, MediaLayer, Region, StudioAsset, StudioTimeline } from "@dark-archive/shared";
import { runFfmpeg } from "../utils/ffmpeg.js";
import { escapeFfmpegFilterPath } from "../utils/text-utils.js";
import { localWorker, studioCacheDir } from "./local-worker.js";
import { validateTimeline } from "./timeline.js";
import {appConfig} from "../config.js";
import {captureProcess} from "./process.js";

const slateTitle=(title:string)=>{
  const lines:string[]=[];let line="";
  for(const word of title.split(/\s+/)){
    if(line.length+word.length>34&&line){lines.push(line.trim());line="";}
    line+=`${word} `;
  }
  if(line)lines.push(line.trim());return lines.join("\n");
};

export { studioAss } from "./typography.js";
import { studioAss, studioFontsDir, verifyNarrationFonts, verifyOpeningFont,captionPresentedByGraphic } from "./typography.js";

const linear=(from:number,to:number,ease:string)=>`${from.toFixed(8)}+(${(to-from).toFixed(8)})*(${ease})`;
export const cameraFilter=(start:Region,end:Region,frames:number,width:number,height:number,fps:number):string=>{
  const u=`min(on/${Math.max(1,frames-1)},1)`,ease=`((${u})*(${u})*(3-2*(${u})))`;
  const extent=linear(start.width,end.width,ease);
  return `scale=${width*2}:${height*2}:flags=lanczos,zoompan=z='1/(${extent})':x='iw*(${linear(start.x,end.x,ease)})':y='ih*(${linear(start.y,end.y,ease)})':d=${frames}:s=${width}x${height}:fps=${fps},setsar=1,format=yuv420p`;
};

const pathExpression=(keys:NonNullable<ImageShot["composition"]>["camera"],property:keyof Region,variable="on"):string=>{
  let expression=keys.at(-1)!.view[property].toFixed(8);
  for(let i=keys.length-2;i>=0;i--){const a=keys[i]!,b=keys[i+1]!,u=`min(max((${variable}-${a.frame})/${Math.max(1,b.frame-a.frame)},0),1)`,ease=`((${u})*(${u})*(3-2*(${u})))`;expression=`if(lt(${variable},${b.frame}),${linear(a.view[property],b.view[property],ease)},${expression})`;}
  return expression;
};

const layerPath=(layer:MediaLayer,property:keyof Region,variable="n")=>pathExpression(layer.animation!.keys.map(key=>({frame:key.frame,view:key.box})),property,variable);
const renderLayers=async(shot:ImageShot,frames:number,timeline:StudioTimeline,background:string,layerFiles:Map<string,string>,shade:string,output:string)=>{
  const width=timeline.width*2,height=timeline.height*2,fps=timeline.fps;
  const inputs=["-framerate",String(fps),"-i",background],hold=`loop=loop=-1:size=1:start=0,setpts=N/(${fps}*TB)`;
  const filters=[`[0:v]${hold},zoompan=z='1.012+0.008*min(on/${Math.max(1,frames-1)},1)':x='iw*.004':y='ih*.003':d=1:s=${width}x${height}:fps=${fps},format=rgba[stage0]`];
  for(const [i,layer]of shot.composition!.layers.entries()){
    inputs.push("-framerate",String(fps),"-i",layerFiles.get(`${layer.assetId}:${layer.surface??"paper"}`)!);
    const animation=layer.animation!,fade:string[]=[];
    if(animation.enter>0||animation.fadeIn>0)fade.push(`fade=t=in:st=${animation.enter/fps}:d=${Math.max(1,animation.fadeIn)/fps}:alpha=1`);
    if(animation.exit<frames)fade.push(`fade=t=out:st=${Math.max(animation.enter,animation.exit-animation.fadeOut)/fps}:d=${Math.max(1,animation.fadeOut)/fps}:alpha=1`);
    filters.push(`[${i+1}:v]${hold},format=rgba,scale=w='max(2,round(${width}*(${layerPath(layer,"width")})))':h=-1:eval=frame:flags=lanczos${fade.length?","+fade.join(","):""}[media${i}]`);
    filters.push(`[stage${i}][media${i}]overlay=x='${width}*(${layerPath(layer,"x","n-1")})':y='${height}*(${layerPath(layer,"y","n-1")})':eval=frame:format=auto:shortest=1[stage${i+1}]`);
  }
  let finalStage=`stage${shot.composition!.layers.length}`;
  if(shot===timeline.shots[0]&&timeline.opening?.layout==="side"){
    inputs.push("-framerate",String(fps),"-i",shade);
    filters.push(`[${shot.composition!.layers.length+1}:v]${hold},format=rgba,fade=t=out:st=${Math.max(0,timeline.opening.end-.5)}:d=0.5:alpha=1[shade]`);
    filters.push(`[${finalStage}][shade]overlay=0:0:shortest=1:format=auto[openingContrast]`);finalStage="openingContrast";
  }
  filters.push(`[${finalStage}]scale=${timeline.width}:${timeline.height}:flags=lanczos,setsar=1,format=yuv420p[out]`);
  await runFfmpeg(["-y","-threads","2",...inputs,"-filter_complex_threads","1","-filter_complex",filters.join(";"),"-map","[out]","-frames:v",String(frames),"-an","-c:v","libx264","-threads","4","-preset","fast","-crf","18","-r",String(fps),"-video_track_timescale","15360",output]);
};
const cinematicFilter=(shot:ImageShot,frames:number,width:number,height:number,fps:number)=>{
  const keys=shot.composition!.camera;
  return `zoompan=z='1/(${pathExpression(keys,"width")})':x='iw*(${pathExpression(keys,"x")})':y='ih*(${pathExpression(keys,"y")})':d=${frames}:s=${width}x${height}:fps=${fps},setsar=1,format=yuv420p`;
};

export const renderStudioTimeline=async(projectDir:string,timeline:StudioTimeline,assets:StudioAsset[],audioPath:string,onProgress:(n:number)=>Promise<void>=async()=>{}):Promise<string>=>{
  for(const [file,family]of [["segoeuisl.ttf","Segoe UI Semilight"],["BASKVILL.TTF","Baskerville Old Face"],["FRADMCN.TTF","Franklin Gothic Demi Cond"]]){
    if(!existsSync(path.join(process.env.WINDIR||"C:/Windows","Fonts",file!)))throw new Error(`The approved Dark Archive style requires the installed ${family} font. Restore it before rendering; silent font substitution is disabled.`);
  }
  validateTimeline(timeline);
  assertCinematicTiming(timeline);
  const outputDir=path.join(projectDir,"renders");
  const segmentDir=path.join(studioCacheDir,"segments");
  const preparedDir=path.join(studioCacheDir,"prepared");
  await Promise.all([mkdir(outputDir,{recursive:true}),mkdir(segmentDir,{recursive:true}),mkdir(preparedDir,{recursive:true})]);
  const assetMap=new Map(assets.map(asset=>[asset.id,asset]));
  const animatedShots=timeline.shots.filter((shot):shot is ImageShot=>shot.kind==="image"&&Boolean(shot.composition?.layers.every(layer=>layer.animation)));
  const layerFiles=new Map<string,string>(),backgrounds=new Map<string,string>();
  const shade=path.join(preparedDir,`opening-type-shade-recovered-v1-${timeline.opening?.layout}-${timeline.width}x${timeline.height}.png`);
  for(const shot of animatedShots){
    const asset=assetMap.get(shot.assetId)!;
    backgrounds.set(shot.id,path.join(preparedDir,`scene-background-recovered-v1-${asset.sha256}-${timeline.width}x${timeline.height}.jpg`));
    for(const layer of shot.composition!.layers){const source=assetMap.get(layer.assetId)!;layerFiles.set(`${layer.assetId}:${layer.surface??"paper"}`,path.join(preparedDir,`independent-recovered-v1-${source.sha256}-${layer.surface??"paper"}-${timeline.width}x${timeline.height}.png`));}
  }
  if(animatedShots.length)await localWorker({operation:"layer-assets",shadeOutput:shade,shadeLayout:timeline.opening?.layout,width:timeline.width,height:timeline.height,backgrounds:animatedShots.map(shot=>({path:assetMap.get(shot.assetId)!.path,output:backgrounds.get(shot.id)})),layers:[...layerFiles].map(([key,output])=>{const [id,surface]=key.split(":");return {path:assetMap.get(id!)!.path,surface,output};})});
  const items=timeline.shots.filter((shot):shot is ImageShot=>shot.kind==="image"&&!shot.composition).map(shot=>{
    const asset=assetMap.get(shot.assetId)!;
    const cropKey=createHash("sha256").update(JSON.stringify(shot.sourceCrop??null)).digest("hex").slice(0,12);
    return {shotId:shot.id,path:asset.path,sourceCrop:shot.sourceCrop,output:path.join(preparedDir,`${asset.sha256}-${timeline.width}x${timeline.height}-${cropKey}-v3.jpg`)};
  });
  if(items.length)await localWorker({operation:"prepare",items,width:timeline.width,height:timeline.height});
  const compositions=timeline.shots.filter((shot):shot is ImageShot=>shot.kind==="image"&&Boolean(shot.composition)&&!animatedShots.includes(shot)).map(shot=>({shotId:shot.id,output:path.join(preparedDir,`${createHash("sha256").update(JSON.stringify(["archive-layout-v1",shot.composition!.layers.map(layer=>({...layer,sha:assetMap.get(layer.assetId)!.sha256})),timeline.width,timeline.height])).digest("hex")}.jpg`),layers:shot.composition!.layers.map(layer=>({...layer,path:assetMap.get(layer.assetId)!.path}))}));
  if(compositions.length)await localWorker({operation:"compose",items:compositions,width:timeline.width,height:timeline.height});
  const segments:string[]=[];
  for(const [i,shot] of timeline.shots.entries()){
    const asset=shot.kind==="slate"?undefined:assetMap.get(shot.assetId);
    const next=timeline.shots[i+1],extra=next?.kind==="image"&&next.handoff?.kind!=="type-reveal"?next.composition?.transitionIn??0:0;
    const frames=shot.endFrame-shot.startFrame+extra;
    const picture=shot.kind==="image"?{kind:shot.kind,startView:shot.startView,endView:shot.endView,sourceCrop:shot.sourceCrop,composition:shot.composition}:shot.kind==="video"?{kind:shot.kind,sourceStart:shot.sourceStart}:{kind:shot.kind,text:shot.text};
    const fingerprint=createHash("sha256").update(JSON.stringify(["independent-render-recovered-v1",picture,frames,asset?.sha256,timeline.width,timeline.height,timeline.fps,i===0?timeline.opening:null])).digest("hex");
    const segment=path.join(segmentDir,`${fingerprint}.mp4`);
    if(!existsSync(segment)){
      const temporary=`${segment}.partial.mp4`;
      if(shot.kind==="image"&&animatedShots.includes(shot))await renderLayers(shot,frames,timeline,backgrounds.get(shot.id)!,layerFiles,shade,temporary);
      else{
      let inputs:string[],filter:string;
      if(shot.kind==="image"){
        const image=items.find(item=>item.shotId===shot.id)!;
        inputs=["-i",compositions.find(item=>item.shotId===shot.id)?.output??image.output];
        filter=shot.composition?cinematicFilter(shot,frames,timeline.width,timeline.height,timeline.fps):cameraFilter(shot.startView,shot.endView,frames,timeline.width,timeline.height,timeline.fps);
      }else if(shot.kind==="video"){
        inputs=["-ss",String(shot.sourceStart),"-i",asset!.path];
        filter=`split=2[bg][fg];[bg]scale=${timeline.width}:${timeline.height}:force_original_aspect_ratio=increase,crop=${timeline.width}:${timeline.height},boxblur=24:2,eq=brightness=-0.16[back];[fg]scale=${timeline.width}:${timeline.height}:force_original_aspect_ratio=decrease[front];[back][front]overlay=(W-w)/2:(H-h)/2,fps=${timeline.fps},setsar=1,format=yuv420p`;
      }else{
        inputs=["-f","lavfi","-i",`color=c=0x17191b:s=${timeline.width}x${timeline.height}:r=${timeline.fps}`];
        const titleFile=path.join(outputDir,`${shot.id}.txt`);
        await writeFile(titleFile,slateTitle(shot.text),"utf8");
        const font=path.join(process.env.WINDIR||"C:/Windows","Fonts","georgia.ttf");
        const fontOption=existsSync(font)?`fontfile='${escapeFfmpegFilterPath(font)}':`:"";
        filter=i===0&&timeline.opening?"format=yuv420p":`drawtext=${fontOption}textfile='${escapeFfmpegFilterPath(titleFile)}':expansion=none:fontcolor=0xe6e0d6:fontsize=${Math.round(timeline.width*.045)}:line_spacing=16:x=(w-tw)/2:y=(h-th)/2,format=yuv420p`;
      }
      await runFfmpeg(["-y","-threads","2",...inputs,"-filter_threads","1","-vf",filter,"-frames:v",String(frames),"-an","-c:v","libx264","-threads","4","-preset","fast","-crf","18","-r",String(timeline.fps),"-video_track_timescale","15360",temporary]);
      }
      await rename(temporary,segment);
    }
    segments.push(segment);
    await onProgress((i+1)/timeline.shots.length);
  }
  const groups:string[]=[];
  for(let begin=0;begin<segments.length;){
    let end=begin+1;while(end<segments.length&&timeline.shots[end]?.kind==="image"&&((timeline.shots[end] as ImageShot).composition?.transitionIn??0)>0)end++;
    if(end-begin===1)groups.push(segments[begin]!);
    else{
      const group=path.join(outputDir,`transition-${begin}.mp4`),inputs=segments.slice(begin,end).flatMap(segment=>["-i",segment]);
      const filters=segments.slice(begin,end).map((_,j)=>{
        const following=timeline.shots[begin+j+1];
        const pad=following?.kind==="image"&&following.handoff?.kind==="type-reveal"
          ?`,tpad=stop_mode=clone:stop=${following.handoff.frames}`:"";
        return `[${j}:v]settb=AVTB,setpts=PTS-STARTPTS${pad}[v${j}]`;
      });
      let previous="v0";
      for(let j=1;j<end-begin;j++){
        const shot=timeline.shots[begin+j] as ImageShot;
        const name=`mix${j}`;
        const transition=shot.handoff?.kind==="type-reveal"
          ?"custom:expr='A*P*P*(3-2*P)+B*(1-P*P*(3-2*P))'":"fade";
        filters.push(`[${previous}][v${j}]xfade=transition=${transition}:duration=${shot.composition!.transitionIn/timeline.fps}:offset=${(shot.startFrame-timeline.shots[begin]!.startFrame)/timeline.fps}[${name}]`);
        previous=name;
      }
      await runFfmpeg(["-y",...inputs,"-filter_complex_threads","1","-filter_complex",filters.join(";"),"-map",`[${previous}]`,"-an","-c:v","libx264","-threads","4","-preset","fast","-crf","18","-r",String(timeline.fps),"-video_track_timescale","15360",group]);groups.push(group);
    }
    begin=end;
  }
  const listPath=path.join(outputDir,"segments.txt");
  await writeFile(listPath,groups.map(segment=>`file '${segment.replace(/\\/g,"/").replace(/'/g,"'\\''")}'`).join("\n"));
  const base=path.join(outputDir,"picture.mp4");
  await runFfmpeg(["-y","-f","concat","-safe","0","-i",listPath,"-c","copy",base]);
  const captions=path.join(outputDir,"captions.ass");
  await writeFile(captions,studioAss(timeline));
  if(timeline.opening){
    const clean=path.join(outputDir,"cover.ass");await writeFile(clean,studioAss(timeline,false));
    const photograph=path.join(outputDir,"cover-picture.png");
    await runFfmpeg(["-y","-i",base,"-ss",String(timeline.opening.coverTime),"-frames:v","1",photograph]);
    await runFfmpeg(["-y","-i",photograph,"-vf",`setpts=PTS+${timeline.opening.coverTime}/TB,subtitles='${escapeFfmpegFilterPath(clean)}':fontsdir='${escapeFfmpegFilterPath(studioFontsDir)}'`,"-frames:v","1",path.join(outputDir,"cover.png")]);
  }
  const final=path.join(outputDir,"studio.mp4"),temporary=path.join(outputDir,"studio.partial.mp4");
  const matte=path.join(preparedDir,`caption-matte-recovered-v1-${timeline.width}x${timeline.height}.png`);
  if(!existsSync(matte))await localWorker({operation:"matte",output:matte,width:timeline.width,height:timeline.height});
  // Shade evidence that reaches the text, not empty atmospheric surroundings.
  // The approved export retained the unmasked surface outside reading views.
  const shadeIntervals=timeline.shots.filter(shot=>shot.kind==="image"&&shot.composition?.layers.some(layer=>layer.animation?.keys.some(key=>key.box.y+key.box.height>.78)));
  const shadeEnable=shadeIntervals.map(shot=>`between(t,${shot.startFrame/timeline.fps},${(shot.endFrame-1)/timeline.fps})`).join("+")||"0";
  const fontRender=await captureProcess(appConfig.ffmpegPath,["-hide_banner","-loglevel","info","-nostats","-y","-threads","2","-i",base,"-i",audioPath,"-framerate",String(timeline.fps),"-i",matte,"-filter_complex_threads","1","-filter_complex",`[2:v]loop=loop=-1:size=1:start=0,setpts=N/(${timeline.fps}*TB)[matte];[0:v][matte]overlay=0:0:eof_action=repeat:repeatlast=1:enable='${shadeEnable}',subtitles='${escapeFfmpegFilterPath(captions)}':fontsdir='${escapeFfmpegFilterPath(studioFontsDir)}'[v]`,"-af",`atrim=end=${timeline.narrationDuration},asetpts=PTS-STARTPTS`,"-map","[v]","-map","1:a:0","-c:v","libx264","-threads","4","-preset","fast","-crf","18","-c:a","aac","-b:a","192k","-frames:v",String(timeline.totalFrames),"-movflags","+faststart",temporary],1_200_000);
  await writeFile(path.join(outputDir,"font-resolution.log"),fontRender.stderr);
  await writeFile(path.join(outputDir,"font-resolution.json"),JSON.stringify({...(timeline.captions.some(c=>!captionPresentedByGraphic(c,timeline))?verifyNarrationFonts(fontRender.stderr):{passed:true,selections:[],note:"No ordinary narration cue is burned in this interval; title evidence is not used as narration evidence."}),opening:timeline.opening?verifyOpeningFont(fontRender.stderr):undefined},null,2));
  // Verify standalone previews as well as production pictures before promotion.
  const coverage=await checkRenderedCoverage(temporary,timeline,assets);
  await writeFile(path.join(outputDir,"picture-coverage.json"),JSON.stringify(coverage));
  await rename(temporary,final);
  return final;
};
