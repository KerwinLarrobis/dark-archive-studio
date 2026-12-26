import {requiredEvidence} from "./required-planning.js";
import type {StudioAsset,StudioTimeline,ProductionBrief,VisualAnalysis,ImageShot,MediaLayer,Region} from "@dark-archive/shared";
import {rankMedia,wrongPeriod,incompatibleObject} from "./editorial.js";
import {claimConflict,requiredIssues} from "./opportunities.js";
import {containImage} from "./layout.js";
import {viewSeconds} from "./timing.js";
import {reviewCoverage} from "./coverage.js";
import {layerBoxAt} from "./camera-path.js";

type Candidate = {timeline:StudioTimeline; score:number; action:string};

function sized(record:VisualAnalysis,area:Region,t:StudioTimeline){return containImage(record,area,t.width/t.height);}
function layer(record:VisualAnalysis,box:Region,n:number,enter=0):MediaLayer {
  return {assetId:record.assetId,placement:box,role:"context",rotation:0,protectedRegions:record.faces,
    animation:{enter,fadeIn:enter?12:0,exit:n,fadeOut:0,keys:[{frame:0,box},{frame:n-1,box:{...box,x:box.x+.008}}]}};
}
function identify(t:StudioTimeline,s:ImageShot,primary:MediaLayer,subject:number){
  s.assetId=primary.assetId;s.visualSubject=subject;
  primary.role="primary";
  if(!s.startFrame&&t.opening)t.opening.heroAssetId=primary.assetId;
}
function supported(brief:ProductionBrief,i:number,j:number,asset:StudioAsset,r:VisualAnalysis,rankedCandidates:ReturnType<typeof rankMedia>){
  if(claimConflict(brief,r)||wrongPeriod(brief,brief.beats[i]!,j,asset)||incompatibleObject(brief.beats[i]!.visualSubjects[j]!.description,r))return;
  const contribution=requiredEvidence(brief,i,j,asset,r,rankedCandidates);
  if(contribution!==undefined)return contribution;
  const ranked=rankedCandidates.find(x=>x.asset.id===asset.id);
  if(!ranked||ranked.coverage.level==="missing"||ranked.match<.22)return;
  if(ranked.scene>=0&&ranked.coverage.level!=="uncertain")return ranked.match+ranked.scene;
  // Independent relevance and a visible contextual feature can overcome a
  // fallible object description. It cannot establish identity or event detail.
  const beat=brief.beats[i]!,caption=r.understanding?.caption??"";
  if(ranked.match>=.27&&(r.beatScores[beat.id]??0)>=.28&&
    /fire|smoke|burning/i.test(beat.narration)&&/smoke|fire|flames/i.test(caption))return ranked.match-.04;
}
export function allocateRequired(original:StudioTimeline,brief:ProductionBrief,assets:StudioAsset[],records:VisualAnalysis[],
 validate:(t:StudioTimeline)=>void,check:(t:StudioTimeline)=>string[]){
  const pins=assets.filter(a=>a.mustInclude),byId=new Map(records.map(r=>[r.assetId,r]));
  const missing=(t:StudioTimeline)=>pins.filter(a=>requiredIssues(t,assets,records,brief,a.id).length);
  const eligibility=new Map<string,number|undefined>();
  const ranks=new Map<string,ReturnType<typeof rankMedia>>();
  const suitable=(i:number,j:number,a:StudioAsset,r:VisualAnalysis)=>{
    const key=i+":"+j+":"+a.id;
    const subject=i+":"+j;
    if(!ranks.has(subject))ranks.set(subject,rankMedia(brief,i,j,assets,records,[],true));
    if(!eligibility.has(key))eligibility.set(key,supported(brief,i,j,a,r,ranks.get(subject)!));
    return eligibility.get(key);
  };
  const log:{asset?:string;shot:string;score:number;reason:string}[]=[];
  const scarcity=new Map<string,number>();
  const placementPriority=(asset:StudioAsset,r:VisualAnalysis)=>{
    if(!scarcity.has(asset.id)){
      const passages=brief.beats.filter((beat,i)=>beat.visualSubjects.some((_,j)=>suitable(i,j,asset,r)!==undefined)).length;
      scarcity.set(asset.id,.20/Math.max(1,passages));
    }
    return scarcity.get(asset.id)!;
  };
  if(!missing(original).length)return {timeline:original,log};
  const initial=check(original).filter(x=>!x.startsWith("Must include "));
  const valid=(candidate:Candidate)=>{
    try{
      validate(candidate.timeline);
      candidate.timeline.coverage=reviewCoverage(brief,assets,records,candidate.timeline);
      if(original.coverage?.some(row=>row.level==="direct"&&!candidate.timeline.coverage?.some(after=>after.beatId===row.beatId&&after.subject===row.subject&&after.level==="direct")))
        throw Error("A directly supported historical view would be lost.");
      const defect=check(candidate.timeline).find(x=>!x.startsWith("Must include ")&&!initial.includes(x));
      if(defect)throw Error(defect);
      return true;
    }catch(e){log.push({shot:"allocation",score:candidate.score,reason:candidate.action+" rejected: "+String(e)});return false;}
  };
  let best={timeline:original,score:0,action:"Original"};
  let beam=[best];
  for(let round=0;round<pins.length&&missing(best.timeline).length;round++){
    const pool:Candidate[]=[];
    for(const state of beam){
      const absent=missing(state.timeline);
      for(const asset of absent){
        const r=byId.get(asset.id);if(!r||claimConflict(brief,r))continue;
        for(const [i,s] of state.timeline.shots.entries()){
          if(s.kind!=="image"||!s.composition||s.sourceCrop||s.composition.focus)continue;
          const shot=s,scene=s.composition,n=s.endFrame-s.startFrame;
          const beatIndex=brief.beats.findIndex(b=>b.id===s.beatId),beat=brief.beats[beatIndex]!;
          const subjects=beat.visualSubjects.map((_,j)=>({j,score:suitable(beatIndex,j,asset,r)})).filter(x=>x.score!==undefined).sort((a,b)=>b.score!-a.score!);
          const already=scene.layers.find(l=>l.assetId===asset.id);
          if(!subjects.length&&!already)continue;
          const j=subjects[0]?.j??shot.visualSubject??0,score=(subjects[0]?.score??.25)+placementPriority(asset,r);
          const graphic=state.timeline.editorialGraphics?.some(g=>g.kind==="emphasis"&&g.start*state.timeline.fps<s.endFrame&&g.end*state.timeline.fps>s.startFrame);
          const title=!i?Math.ceil((state.timeline.opening?.end??0)*state.timeline.fps):0;
          if(graphic||beat.callbackTo||n<viewSeconds(r)*state.timeline.fps)continue;
          const requiredIds=new Set(pins.map(a=>a.id));
          for(const [k,l] of scene.layers.entries()){
            if(l.assetId!==asset.id&&requiredIds.has(l.assetId))continue;
            if(already&&l.assetId!==asset.id)continue;
            const t=structuredClone(state.timeline),target=t.shots[i] as ImageShot,composition=target.composition!;
            const prev=composition.layers[k]!,a=prev.animation!;
            if(prev.role==="context"&&a.enter>n-viewSeconds(r)*t.fps)continue;
            const box=sized(r,title&&prev.role!=="context"?{x:.06,y:.405,width:.88,height:.33}:{x:.05,y:.075,width:.90,height:.65},t);
            const replacement=layer(r,box,n,a.enter);
            replacement.role=prev.role;replacement.visualSubject=j;
            if(composition.layers.length>1){
              const original=layerBoxAt(a.keys,Math.max(0,a.enter+a.fadeIn));
              const newBox=sized(r,{x:original.x,y:original.y,width:original.width,height:original.height},t);
              replacement.animation={...a,keys:a.keys.map(key=>{
                const area={...key.box,x:.055,width:.89};
                return {frame:key.frame,box:sized(r,area,t)};
              })};
              replacement.placement=newBox;
            }
            composition.layers[k]=replacement;
            if(prev.role!=="context")identify(t,target,replacement,j);
            else if(composition.editorial)Object.assign(composition.editorial,{contextAssetId:asset.id,contextSubject:j});
            target.reason+=" Required full photograph allocated after story-wide comparison. Contextual similarity remains unconfirmed.";
            if(composition.editorial&&composition.layers.length===1)Object.assign(composition.editorial,{movement:"approach",focalRegion:undefined});
            pool.push({timeline:t,score:state.score+score+(already?.12:0),action:"Fit or replace "+asset.sha256.slice(0,7)+" in "+s.id});
          }
          // A long single-view passage can give two originals independent
          // readable clauses. Keep the first asset and split at a spoken cue.
          if(!already&&i>0&&scene.layers.length===1&&n>=state.timeline.fps*(viewSeconds(r)+viewSeconds(byId.get(s.assetId)!)+.7)){
            const fps=state.timeline.fps,lead=scene.layers[0]!,minimum=viewSeconds(byId.get(s.assetId)!);
            const split=state.timeline.captions.map(c=>Math.round(c.start*fps)).find(f=>f>=s.startFrame+(minimum+.35)*fps&&f<=s.endFrame-(viewSeconds(r)+.35)*fps);
            if(split!==undefined&&lead.animation!.enter===0&&lead.animation!.exit>=n){
              const t=structuredClone(state.timeline),left=t.shots[i] as ImageShot,right=structuredClone(left);
              const firstCount=split-left.startFrame,secondCount=left.endFrame-split;
              left.endFrame=split;right.startFrame=split;right.id=left.id+"-required-"+asset.sha256.slice(0,7);
              const a=left.composition!.layers[0]!.animation!;
              const reached=layerBoxAt(a.keys,firstCount-1);
              a.keys=[...a.keys.filter(k=>k.frame<firstCount-1),{frame:firstCount-1,box:reached}];a.exit=firstCount;a.fadeOut=0;
              left.composition!.camera=[{frame:0,view:{x:0,y:0,width:1,height:1}},{frame:firstCount-1,view:{x:0,y:0,width:1,height:1}}];
              const box=sized(r,{x:.05,y:.08,width:.9,height:.64},t),incoming=layer(r,box,secondCount);
              identify(t,right,incoming,j);right.composition!.layers=[incoming];right.composition!.transitionIn=0;right.handoff={kind:"cut",frames:0,reason:"Required contextual view on a later spoken clause."};
              right.composition!.camera=[{frame:0,view:{x:0,y:0,width:1,height:1}},{frame:secondCount-1,view:{x:0,y:0,width:1,height:1}}];
              right.composition!.editorial=undefined;right.reason="Context only. Required photograph with a compatible spoken clause.";
              t.shots.splice(i,1,left,right);
              pool.push({timeline:t,score:state.score+score-.03,action:"Allocate a spoken clause to "+asset.sha256.slice(0,7)+" in "+s.id});
            }
          }
          // Distinct photographs of related evidence can share a full comparison
          // when neither has time for a separate entrance. This keeps both original
          // requirements independent and spends the complete clause on their detail.
          if(!already&&i>0&&scene.layers.length===1&&scene.layers[0]!.animation!.enter===0&&
             scene.layers[0]!.animation!.exit>=n){
            const lead=byId.get(s.assetId),fps=state.timeline.fps;
            if(lead&&n>=fps*Math.max(viewSeconds(lead,true),viewSeconds(r,true))+.4*fps){
              const t=structuredClone(state.timeline),target=t.shots[i] as ImageShot,composition=target.composition!;
              const upper=sized(lead,{x:.045,y:.08,width:.91,height:.31},t);
              const lower=sized(r,{x:.06,y:.405,width:.88,height:.325},t);
              if(upper.width*upper.height>=.085&&lower.width*lower.height>=.085){
                const primary=layer(lead,upper,n),context=layer(r,lower,n);
                primary.role="primary";primary.visualSubject=s.visualSubject??0;
                context.visualSubject=j;
                composition.layers=[primary,context];composition.treatment="archive-pair";
                composition.transitionIn=0;
                target.handoff={kind:"cut",frames:0,reason:"Readable complementary photographs share the spoken passage."};
                if(composition.editorial)Object.assign(composition.editorial,{contextAssetId:asset.id,contextSubject:j,revealFrame:0,revealTreatment:"layer"});
                target.reason+=" Compare two distinct, required-compatible photographic views.";
                pool.push({timeline:t,score:state.score+score+.01,action:"Compare "+asset.sha256.slice(0,7)+" in "+s.id});
              }
            }
          }
          if(already||scene.layers.length>=3||n<6*state.timeline.fps)continue;
          const t=structuredClone(state.timeline),target=t.shots[i] as ImageShot,composition=target.composition!,fps=t.fps;
          const existing=composition.layers.filter(l=>l.animation!.exit-l.animation!.fadeOut>=n&&l.animation!.enter<n);
          if(!existing.length||existing.length!==composition.layers.length||existing.some(l=>!byId.has(l.assetId)))continue;
          const lead=existing[0]!,m=existing.length+1;
          const cells=Array.from({length:m},(_,idx)=>({x:.055+(idx%2)*.035,y:.045+idx*(.70/m),width:.89-(idx%2)*.07,height:.68/m}));
          const boxes=[...existing.map(l=>byId.get(l.assetId)!),r].map((rec,idx)=>sized(rec,cells[idx]!,t));
          if(boxes.some(b=>b.width*b.height<.085))continue;
          const reading=Math.max(...[...existing.map(l=>byId.get(l.assetId)!),r].map(rec=>viewSeconds(rec,true)));
          const earliest=Math.max(title+Math.round(1.5*fps),Math.round(viewSeconds(byId.get(lead.assetId)!)*fps));
          const cues=t.captions.map(c=>Math.round(c.start*fps)-s.startFrame).filter(f=>f>=earliest&&f+Math.round((m===2?.8:.95)*fps)+reading*fps<=n);
          const enter=cues[0];if(enter===undefined)continue;
          const land=enter+Math.round(.8*fps);
          for(const [idx,l] of existing.entries()){
            const a=l.animation!,b=boxes[idx]!;
            l.visualSubject??=l.role==="context"?scene.editorial?.contextSubject??1:s.visualSubject??0;
            if(idx===0){
              const from=layerBoxAt(a.keys,enter);
              a.keys=[...a.keys.filter(k=>k.frame<enter),{frame:enter,box:from},{frame:land,box:b},{frame:n-1,box:{...b,x:b.x+.008}}];
            }else{
              const onset=Math.min(land-1,enter+Math.round(idx*.3*fps));
              a.enter=onset;a.fadeIn=Math.round(.33*fps);a.keys=[{frame:0,box:b},{frame:n-1,box:{...b,x:b.x+.008}}];
            }
          }
          const incoming=layer(r,boxes[m-1]!,n,m===2?enter:land);incoming.visualSubject=j;
          if(m===2){
            const box=boxes[1]!,entry={...box,x:box.x+.025,y:box.y+.012};
            incoming.animation!.keys=[{frame:0,box:entry},{frame:enter,box:entry},{frame:land,box},{frame:n-1,box:{...box,x:box.x+.008}}];
          }
          composition.layers.push(incoming);composition.treatment="archive-pair";
          if(composition.editorial)Object.assign(composition.editorial,{contextAssetId:asset.id,contextSubject:j,revealFrame:land,revealTreatment:"layer"});
          target.reason+=" Build a progressive comparison of required evidence.";
          pool.push({timeline:t,score:state.score+score+.02,action:"Assemble "+asset.sha256.slice(0,7)+" in "+s.id});
        }
      }
    }
    const outstanding=missing(best.timeline).length;
    const improved=pool.map(candidate=>{
      const rest=missing(candidate.timeline);
      return {candidate,remaining:rest.length,signature:rest.map(a=>a.id).sort().join("|")};
    }).filter(c=>c.remaining<outstanding).sort((a,b)=>a.remaining-b.remaining||b.candidate.score-a.candidate.score);
    const next:Candidate[]=[],signatures=new Set<string>();
    const checked=new Set<Candidate>();
    for(const option of improved.slice(0,40)){
      if(signatures.has(option.signature))continue;
      checked.add(option.candidate);
      if(valid(option.candidate)){next.push(option.candidate);signatures.add(option.signature);}
      if(next.length===4)break;
    }
    if(next.length<4)for(const option of improved.slice(0,30)){
      if(checked.has(option.candidate))continue;
      if(valid(option.candidate))next.push(option.candidate);
      if(next.length===4)break;
    }
    if(!next.length)break;
    best=next[0]!;beam=next;
    log.push({shot:"allocation",score:best.score,reason:"Accepted "+best.action+"; "+missing(best.timeline).length+" outstanding."});
  }
  return {timeline:best.timeline,log};
}



