import {sameOriginalPhoto} from "./photo-identity.js";
import type {StudioAsset,StudioTimeline,ProductionBrief,VisualAnalysis,Region} from "@dark-archive/shared";
import {rankMedia,wrongPeriod} from "./editorial.js";
import {containImage} from "./layout.js";
import {readingWindow,viewSeconds,timingReview} from "./timing.js";
import {layerBoxAt} from "./camera-path.js";
import {reviewCoverage} from "./coverage.js";

export function claimConflict(brief:ProductionBrief,r:VisualAnalysis){
  const speech=brief.beats.map(b=>b.narration).join(" ").toLowerCase();
  const text=[...(r.readableLines??[]).map(l=>l.text),...r.inscriptionLines??[]].join(" ").toLowerCase();
  const description=r.understanding?.caption??"";
  const claims=text+" "+(/screenshot|text on|words|headline|says|written/i.test(description)?description.toLowerCase():"");
  if(/unknown cause|cause .*unknown|couldn.t determine|cause .*uncertain|never determined|may have triggered/.test(speech)&&
     /drilling mistake|mathematical error|accidentally punctured|caused by|was responsible for/.test(claims))
    return "Embedded text asserts a cause the narration leaves uncertain.";
  const contextualDate=/\b(?:on|in|dated) (1[5-9]\d{2}|20\d{2})\b/g;
  const years=new Set([...speech.matchAll(contextualDate)].map(m=>m[1]));
  const printed=[...text.matchAll(contextualDate)];
  if(years.size===1&&printed.length===1&&!years.has(printed[0]![1])&&
    /(?:occurred|happened|disaster struck|event took place) in \d{4}/.test(text)&&
    /(?:occurred|happened|disaster struck|event took place) in \d{4}/.test(speech))
    return "Check the event year printed on the source against the narration.";
  for(const m of speech.matchAll(/\b([\d,]+) (people died|deaths|survivors|fatalities|people were killed)\b/g)){
    const count=claims.match(new RegExp("([0-9,]+) "+m[2]+"\\b"))?.[1];
    if(count&&count.replaceAll(",","")!==m[1]!.replaceAll(",",""))return "Check conflicting "+m[2]+" count in source lettering.";
  }
}

// The same measured full-print windows drive both reservation quality and the
// final Must include gate. Separate short flashes never add up to a valid view.
export function* requiredExposure(t:StudioTimeline,assets:StudioAsset[],records:VisualAnalysis[],brief:ProductionBrief,asset:StudioAsset,measureFull=false){
  const r=records.find(r=>r.assetId===asset.id);
  if(!r||claimConflict(brief,r))return;
  const minimum=viewSeconds(r);
  for(const s of t.shots){
    if(s.kind!=="image"||s.sourceCrop||!s.composition)continue;
    const scene=s.composition,b=brief.beats.find(b=>b.id===s.beatId)!;
    for(const [i,l] of scene.layers.entries()){
      if(!l.animation||b.visualSubjects.every((_,j)=>wrongPeriod(brief,b,j,asset)))continue;
      const displayed=assets.find(a=>a.id===l.assetId);
      if(l.assetId!==asset.id&&(!displayed||!sameOriginalPhoto(asset,displayed,records)||
        b.visualSubjects.every((_,j)=>wrongPeriod(brief,b,j,displayed))))continue;
      const w=readingWindow(l,s.endFrame-s.startFrame,scene.transitionIn,t.fps,scene.layers.slice(i+1));
      let run=0,best=0;
      for(let f=w.readable;f<w.end;f++){
        const box=layerBoxAt(l.animation.keys,f);
        run=box.width*box.height>=.085&&box.width>=.24&&box.height>=.14&&box.x>=-.02&&box.y>=-.02&&box.x+box.width<=1.02&&box.y+box.height<=.78?run+1:0;
        best=Math.max(best,run);
        if(!measureFull&&best>=minimum*t.fps)break;
      }
      yield {shot:s.id,beatId:s.beatId,seconds:best/t.fps,minimum,subject:l.visualSubject??(l.role==="context"?scene.editorial?.contextSubject??1:s.visualSubject??0)};
    }
  }
}

export function requiredIssues(t:StudioTimeline,assets:StudioAsset[],records:VisualAnalysis[],brief:ProductionBrief,onlyId?:string){
  return assets.filter(a=>a.mustInclude&&(!onlyId||a.id===onlyId)).flatMap(asset=>{
    const r=records.find(r=>r.assetId===asset.id),conflict=r&&claimConflict(brief,r);
    const dateConflict=brief.beats.every(b=>b.visualSubjects.every((_,j)=>wrongPeriod(brief,b,j,asset)));
    let exposure=0,placement=false;
    for(const view of requiredExposure(t,assets,records,brief,asset)){
      placement=true;exposure=Math.max(exposure,view.seconds);
      if(view.seconds>=view.minimum)return [];
    }
    return ["Must include "+asset.originalName+" ("+asset.sha256.slice(0,7)+"). "+(conflict??(dateConflict?"Documented capture dates conflict with every requested passage. Correct source metadata if it is inaccurate.":!r?"Analysis missing. Re-import this photograph.":
      placement?"Only "+exposure.toFixed(2)+" seconds of recognizable full-image exposure; needs "+viewSeconds(r).toFixed(2)+". The tested compositions did not meet the full-image reading budget. See the recorded allocation decisions.":
      "No validated whole-story allocation delivered the required "+viewSeconds(r).toFixed(2)+" seconds of full-image exposure. See the recorded candidate conflicts."))];
  });
}
// These cues can raise an eligible view. They never establish identity or provenance.
const role=(text:string)=>{
 const tests=[/smoke|eruption|cloud|volcanic/,/rubble|ruins|destroyed|destruction|shattered|debris|collapse/,/city|harbor|waterfront|valley|mountain|aerial|island|landscape/,/water|lake|flood|river|canal/,/snow|\bice\b|frozen|arctic/,/balloon|airship/,/prison|cell|stone|masonry/,/\b(?:men|people|person|man|explorer|portrait)\b/];
 return tests.flatMap((pattern,i)=>pattern.test(text.toLowerCase())?[i]:[]);
};
export function develop(t:StudioTimeline,brief:ProductionBrief,assets:StudioAsset[],records:VisualAnalysis[],
 validate:(t:StudioTimeline)=>void,check:(t:StudioTimeline)=>string[]){
 const log:{shot:string;asset?:string;score:number;reason:string}[]=[];
 const used=new Set(t.shots.flatMap(s=>s.kind==="image"?s.composition?.layers.map(l=>l.assetId)??[]:[]));
 const pinned=assets.some(a=>a.mustInclude);
 if(!pinned&&!records.some(r=>r.sharedPhotos))return {timeline:t,log};
 const existing=t.shots.flatMap((s,i)=>s.kind==="image"&&s.composition?.treatment==="archive-pair"?[i]:[]);
 if(!pinned&&existing.length>=2){
   log.push({shot:"sequence",score:0,reason:"Multiple comparisons already staged. Preserve independent views."});
   return {timeline:t,log};
 }
 let current=t;
 let baseline=check(current);
 let attempts=0;
 const candidates=[];
 for(const [i,s] of t.shots.entries()){
   if(s.kind!=="image"||!s.composition)continue;
   const scene=s.composition,n=s.endFrame-s.startFrame,index=brief.beats.findIndex(b=>b.id===s.beatId),beat=brief.beats[index]!;
   const primary=records.find(r=>r.assetId===s.assetId)!;
   const skip=scene.layers.length!==1||scene.focus||s.sourceCrop||beat.composition==="still"||beat.callbackTo||n/t.fps<5.6||
    scene.layers[0]!.animation!.exit<n||t.editorialGraphics?.some(g=>g.kind==="emphasis"&&g.start*t.fps<s.endFrame&&g.end*t.fps>s.startFrame);
   if(skip){log.push({shot:s.id,score:0,reason:"Preserve focus, short exposure, directed hold, callback or graphic."});continue;}
   const first=readingWindow(scene.layers[0]!,n,scene.transitionIn,t.fps);
   const start=s.startFrame/t.fps,earliest=Math.max(start+first.readable/t.fps+viewSeconds(primary),!i?(t.opening?.end??0)+1.2:0);
   const cues=t.captions.filter(c=>c.start>=earliest&&c.start<s.endFrame/t.fps);
   const previousCount=candidates.length;
   for(const [j,v] of beat.visualSubjects.entries()){
     const wanted=role(v.description+" "+beat.narration);
     const choices=rankMedia(brief,index,j,assets,records);
     for(const x of choices){
       const {record:r,asset:a}=x;
       if(used.has(a.id)||a.mediaKind!=="image"||a.derivation||r.nearDuplicates.some(id=>used.has(id))||
          r.sharedPhotos?.some(m=>m.ids.some(id=>used.has(id)))||x.scene<0||x.reservation||x.match<.20||
          !["direct","supporting"].includes(x.coverage.level)||wrongPeriod(brief,beat,j,a))continue;
       const observed=role(r.understanding?.caption??"");
       if(/solitary|alone|single person/i.test(v.description)&&/people|men |group/i.test(r.understanding?.caption??""))continue;
       if(observed.includes(5)&&!wanted.includes(5))continue;
       if(!a.mustInclude&&beat.pacing==="hold"&&wanted.includes(4)&&!observed.includes(4))continue;
       const common=observed.filter(k=>wanted.includes(k));
       const fresh=common.filter(k=>!role(primary.understanding?.caption??"").includes(k));
       const walking=/walking|on foot/i.test(beat.narration)&&/walking|trekking/i.test(r.understanding?.caption??"");
       const cue=cues.filter(c=>s.endFrame/t.fps-c.start>=.9+1/t.fps+Math.max(viewSeconds(r,true),viewSeconds(primary,true)))
         .sort((a,b)=>beat.pacing==="hold"?a.start-b.start:
           Number(walking)*Number(b.start-a.start)||Number(role(b.text).some(k=>common.includes(k)))-Number(role(a.text).some(k=>common.includes(k)))||Math.abs(a.start-start-n/t.fps*.48)-Math.abs(b.start-start-n/t.fps*.48))[0];
       if(!cue||!a.mustInclude&&(!common.length||!fresh.length&&x.coverage.level!=="direct"&&!walking||beat.pacing==="hold"&&j>0))continue;
       const place=common.includes(2)&&/city|harbor|waterfront|landscape/i.test(v.description);
       const specificity=Number(place)*3+Number(walking)*4;
       const regionSupport=r.regions?.some(region=>(region.subjectScores?.[beat.id+":"+j]??0)>=.25&&(region.repeatability??0)>=.8);
       const score=Number(regionSupport)*.1+specificity+Number(!!a.mustInclude)*100+fresh.length*2+common.length+Number(x.coverage.level==="direct")+
        Number(role(cue.text).some(k=>common.includes(k)))+Number(beat.purpose==="revelation"||beat.emphasis.length>0)+
        Math.abs(primary.width/primary.height-r.width/r.height)*.3+x.match*5+Math.min(1,r.width/700)+Number(j!==s.visualSubject)*.4;
       candidates.push({i,id:s.id,r,a,score,primary,frame:Math.round(cue.start*t.fps)-s.startFrame,cue:cue.text,j});
     }
   }
   if(candidates.length===previousCount)log.push({shot:s.id,score:0,reason:cues.length?
     "No distinct corroborated source with sufficient post-cue reading time.":"No spoken cue after the primary reading window."});
 }
 const taken=new Set<number>();
 for(const c of candidates.sort((a,b)=>b.score-a.score)){
   const {i,id,r,a,score,primary,frame}=c;
   const entry={shot:id,asset:a.id,score,reason:""};
   log.push(entry);
   if(taken.has(i)||used.has(a.id)||r.nearDuplicates.some(k=>used.has(k))||r.sharedPhotos?.some(m=>m.ids.some(k=>used.has(k)))||
     !a.mustInclude&&(existing.some(k=>Math.abs(k-i)<=1)||taken.has(i-1)||taken.has(i+1)||score<5||taken.size>=3)){
      entry.reason="Prefer stronger evidence, retain a single view between developments or avoid duplicate.";continue;
   }
   if(attempts>=8+assets.filter(a=>a.mustInclude).length*3){entry.reason="Alternative search budget reached.";continue;}
   attempts++;
   const trial=structuredClone(current),s=trial.shots[i]!;
   if(s.kind!=="image")continue;
   const scene=s.composition!,n=s.endFrame-s.startFrame,lead=scene.layers[0]!,path=lead.animation!;
   const land=frame+Math.round(.9*t.fps),from=layerBoxAt(path.keys,frame);
   const upper=containImage(primary,{x:.04,y:.075,width:.78,height:.30},t.width/t.height);
   const lower=containImage(r,{x:.16,y:.394,width:Math.min(.80,Math.max(.46,r.width*1.8/t.width)),height:.335},t.width/t.height);
   const drift=(box:Region,dir:number)=>({...box,x:box.x+.012*dir});
   path.keys=[...path.keys.filter(k=>k.frame<frame),{frame,box:from},{frame:land,box:upper},{frame:n-1,box:drift(upper,1)}];
   const entryBox={...lower,x:lower.x+.04,y:lower.y+.015};
   scene.layers.push({assetId:a.id,role:"context",placement:lower,rotation:0,protectedRegions:r.faces,animation:{
     enter:frame,fadeIn:Math.round(.4*t.fps),exit:n,fadeOut:0,keys:[{frame:0,box:entryBox},{frame,box:entryBox},{frame:land,box:lower},{frame:n-1,box:drift(lower,-1)}]}});
   scene.treatment="archive-pair";
   if(scene.editorial)Object.assign(scene.editorial,{contextAssetId:a.id,contextSubject:c.j,revealFrame:frame,revealTreatment:"layer"});
   s.reason+=" Compare complementary evidence on “"+c.cue+"”.";
   try{
     validate(trial);
     const timing=timingReview(trial,records);
     if(timing.windows.some(w=>w.shot===id&&w.seconds<w.minimum)||lower.width*lower.height<.085)throw Error("Reading budget or size");
     trial.coverage=reviewCoverage(brief,assets,records,trial);
     const assessment=check(trial);
     const defect=assessment.find(x=>!baseline.includes(x));
     if(defect)throw Error(defect);
     baseline=assessment;current=trial;taken.add(i);used.add(a.id);entry.reason="Accepted on "+c.cue;
   }catch(e){entry.reason="Rejected "+String(e);}
 }
 return {timeline:current,log};
}

// Promote a reached supporting view only when the narration has moved to that
// subject and the original view has already received its own reading window.
export function promoteSupporting(t:StudioTimeline,brief:ProductionBrief,assets:StudioAsset[],records:VisualAnalysis[],
 validate:(t:StudioTimeline)=>void,check:(t:StudioTimeline)=>string[]){
  let current=t;
  const log:{shot:string;score:number;reason:string}[]=[];
  for(const [i,shot] of t.shots.entries()){
    if(shot.kind!=="image"||!shot.composition||shot.composition.layers.length!==2||shot.composition.focus||shot.sourceCrop)continue;
    const scene=shot.composition,lead=scene.layers.find(l=>l.role==="primary"),support=scene.layers.find(l=>l.role==="context");
    if(!lead?.animation||!support?.animation||!support.animation.enter||!i)continue;
    const n=shot.endFrame-shot.startFrame,fps=t.fps,beat=brief.beats.find(b=>b.id===shot.beatId)!;
    const r=records.find(r=>r.assetId===support.assetId),first=records.find(r=>r.assetId===lead.assetId);
    if(!r||!first||beat.composition==="still"||beat.callbackTo||support.animation.exit<n||lead.animation.exit<n)continue;
    if(t.editorialGraphics?.some(g=>g.kind==="emphasis"&&g.start*fps<shot.endFrame&&g.end*fps>shot.startFrame))continue;
    const w=readingWindow(support,n,scene.transitionIn,fps);
    const subject=beat.visualSubjects[scene.editorial?.contextSubject??1]?.description??"";
    const relevant=role(subject+" "+r.understanding?.caption);
    const candidates=t.captions.filter(c=>c.start*fps-shot.startFrame>=w.readable+Math.ceil(viewSeconds(r,true)*fps)&&
      c.start*fps+Math.ceil((1+viewSeconds(r))*fps)<shot.endFrame&&role(c.text).some(k=>relevant.includes(k)));
    if(!candidates.length){log.push({shot:shot.id,score:0,reason:"Promotion deferred: no later related spoken cue with settled reading budget."});continue;}
    const cue=candidates[0]!,frame=Math.round(cue.start*fps)-shot.startFrame,land=frame+Math.round(.85*fps);
    const proposed=structuredClone(current),s=proposed.shots[i] as typeof shot;
    const a=s.composition!.layers.find(l=>l.assetId===lead.assetId)!.animation!;
    const b=s.composition!.layers.find(l=>l.assetId===support.assetId)!.animation!;
    const from=layerBoxAt(b.keys,frame),to=containImage(r,{x:.055,y:.12,width:.89,height:.60},t.width/t.height);
    const old=layerBoxAt(a.keys,frame);
    a.keys=[...a.keys.filter(k=>k.frame<frame),{frame,box:old},{frame:n-1,box:old}];
    a.exit=frame+Math.round(.4*fps);a.fadeOut=Math.round(.4*fps);
    b.keys=[...b.keys.filter(k=>k.frame<frame),{frame,box:from},{frame:land,box:to},{frame:n-1,box:{...to,x:to.x+.01}}];
    try{
      validate(proposed);
      const previous=check(current),after=check(proposed);
      const defect=after.find(x=>!previous.includes(x));
      if(defect)throw Error(defect);
      if(requiredIssues(proposed,assets,records,brief).length>requiredIssues(current,assets,records,brief).length)throw Error("Required exposure reduced.");
      current=proposed;
      s.reason+=" Promote the supporting photograph on “"+cue.text+"”.";
      log.push({shot:s.id,score:1,reason:"Accepted secondary promotion on "+cue.text});
    }catch(e){log.push({shot:shot.id,score:0,reason:"Promotion rejected: "+String(e)});}
  }
  // A well-supported adjacent view can be introduced on the preceding
  // clause, then promoted at the existing cut. Use the two original asset
  // decisions and preserve the spoken boundary and all graphic timing.
  for(const [i,next] of current.shots.entries()){
    const prior=current.shots[i-1];
    if(prior?.kind!=="image"||next.kind!=="image"||!prior.composition||!next.composition||
      prior.beatId!==next.beatId||prior.assetId===next.assetId||prior.composition.layers.length!==1||
      next.composition.layers.length!==1||prior.composition.focus||next.composition.focus||prior.sourceCrop||next.sourceCrop||i<2)continue;
    const beat=brief.beats.find(b=>b.id===next.beatId)!;
    if(beat.pacing==="urgent"||beat.callbackTo||beat.purpose==="revelation"||beat.composition==="still")continue;
    const a=records.find(r=>r.assetId===prior.assetId),b=records.find(r=>r.assetId===next.assetId);
    if(!a||!b||a.nearDuplicates.includes(b.assetId)||b.nearDuplicates.includes(a.assetId))continue;
    const fps=current.fps,n=prior.endFrame-prior.startFrame,m=next.endFrame-next.startFrame;
    if(n<fps*(viewSeconds(a)+3)||m<fps*(viewSeconds(b)+1.3)||current.editorialGraphics?.some(g=>g.kind==="emphasis"&&g.start*fps<next.endFrame&&g.end*fps>prior.startFrame))continue;
    const lead=prior.composition.layers[0]!.animation!,incoming=next.composition.layers[0]!.animation!;
    if(lead.exit<n||incoming.enter||incoming.fadeIn||incoming.exit<m)continue;
    const cue=current.captions.find(c=>c.start*fps>=prior.startFrame+viewSeconds(a)*fps&&c.start*fps<=prior.endFrame-2.5*fps&&c.start*fps>prior.endFrame-4*fps);
    if(!cue)continue;
    const frame=Math.round(cue.start*fps)-prior.startFrame,land=frame+Math.round(.75*fps);
    const upper=containImage(a,{x:.05,y:.10,width:.8,height:.28},current.width/current.height);
    const lower=containImage(b,{x:.18,y:.40,width:.76,height:.32},current.width/current.height);
    if(upper.width*upper.height<.085||lower.width*lower.height<.085)continue;
    const candidate=structuredClone(current),left=candidate.shots[i-1] as typeof prior,right=candidate.shots[i] as typeof next;
    const l=left.composition!.layers[0]!,r=right.composition!.layers[0]!,path=l.animation!,nextPath=r.animation!;
    const from=layerBoxAt(path.keys,frame),target=nextPath.keys[0]!.box;
    const endBox={...lower,x:lower.x-.008};
    path.keys=[...path.keys.filter(k=>k.frame<frame),{frame,box:from},{frame:land,box:upper},{frame:n-1,box:upper}];
    left.composition!.layers.push({assetId:b.assetId,role:"context",placement:lower,rotation:0,protectedRegions:b.faces,
      animation:{enter:frame,fadeIn:Math.round(.4*fps),exit:n,fadeOut:0,keys:[{frame:0,box:{...lower,x:lower.x+.04}},
      {frame:frame,box:{...lower,x:lower.x+.04}},{frame:land,box:lower},{frame:n-1,box:endBox}]}});
    left.composition!.treatment="archive-pair";
    if(left.composition!.editorial)Object.assign(left.composition!.editorial,{contextAssetId:b.assetId,contextSubject:next.visualSubject??0,revealFrame:frame,revealTreatment:"layer"});
    const arrival=Math.round(1.1*fps);
    nextPath.keys=[{frame:0,box:endBox},{frame:arrival,box:target},...nextPath.keys.filter(k=>k.frame>arrival)];
    right.composition!.transitionIn=0;right.handoff={kind:"continue",frames:0,reason:"Promote the already visible supporting photograph."};
    right.composition!.layers.unshift({...l,role:"context",placement:upper,animation:{enter:0,fadeIn:0,exit:Math.round(.6*fps),fadeOut:Math.round(.6*fps),
      keys:[{frame:0,box:upper},{frame:m-1,box:upper}]}});
    try{
      validate(candidate);
      candidate.coverage=reviewCoverage(brief,assets,records,candidate);
      const baseline=check(current),defect=check(candidate).find(x=>!baseline.includes(x));
      if(defect)throw Error(defect);
      left.reason+=" Introduce the next related view on "+cue.text+".";
      right.reason+=" Promote the reached supporting view on the next spoken composition.";
      current=candidate;log.push({shot:right.id,score:1,reason:"Accepted staggered introduction and continuous promotion."});
      break;
    }catch(e){log.push({shot:next.id,score:0,reason:"Staggered promotion rejected: "+String(e)});}
  }
  // Across a spoken boundary, a support photograph may already be the
  // incoming lead. Preserve its reached position and coordinate the departure
  // of the old lead with a measured, longer promotion.
  for(const [i,shot] of current.shots.entries()){
    const prior=current.shots[i-1];
    if(shot.kind!=="image"||prior?.kind!=="image"||!shot.composition||!prior.composition||shot.composition.focus)continue;
    const supporting=prior.composition.layers.find(l=>l.role==="context"&&l.assetId===shot.assetId&&l.animation!.enter>0);
    const outgoing=shot.composition.layers.find(l=>l.role==="context"&&l.animation!.enter===0&&l.animation!.exit===l.animation!.fadeOut);
    const incoming=shot.composition.layers.find(l=>l.role==="primary"&&l.assetId===shot.assetId);
    if(!supporting?.animation||!outgoing?.animation||!incoming?.animation||shot.composition.transitionIn)continue;
    const n=shot.endFrame-shot.startFrame,fps=current.fps,r=records.find(r=>r.assetId===shot.assetId);
    if(!r||n<fps*(1.3+viewSeconds(r))||incoming.animation.keys.length<3)continue;
    const source=layerBoxAt(supporting.animation.keys,prior.endFrame-prior.startFrame-1),target=incoming.animation.keys[1]!.box;
    if(Math.abs(source.width-target.width)<.08&&Math.abs(source.y-target.y)<.08)continue;
    const candidate=structuredClone(current),s=candidate.shots[i] as typeof shot;
    const tail=s.composition!.layers.find(l=>l.assetId===outgoing.assetId)!.animation!;
    const path=s.composition!.layers.find(l=>l.assetId===incoming.assetId)!.animation!;
    const land=Math.round(1.2*fps);
    path.keys=[{frame:0,box:source},{frame:land,box:target},...path.keys.filter(k=>k.frame>land+1)];
    tail.exit=tail.fadeOut=Math.round(.65*fps);
    try{
      validate(candidate);
      const defect=check(candidate).find(x=>!check(current).includes(x));
      if(defect)throw Error(defect);
      current=candidate;s.reason+=" Coordinate the fading comparison with promotion from its reached framing.";
      log.push({shot:s.id,score:1,reason:"Accepted continuous promotion at the next narrated composition."});
    }catch(e){log.push({shot:shot.id,score:0,reason:"Boundary promotion rejected: "+String(e)});}
  }
  return {timeline:current,log};
}




