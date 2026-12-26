import {requiredIssues,claimConflict} from "./opportunities.js";
import {closureEvidence} from "./closure.js";
import {timingReview,simplifyArrivals} from "./timing.js";
import {captionBurns} from "./typography.js";
import type {ProductionBrief,StudioAsset,StudioTimeline,VisualAnalysis} from "@dark-archive/shared";
import {continuityWarnings,layerBoxAt} from "./cinematic.js";
import {physicalForm,incompatibleObject,rankMedia,readingSeconds,storyLink,wrongPeriod} from "./editorial.js";

const levels={missing:0,uncertain:1,supporting:2,direct:3};
const jump=": shared image changes framing at boundary.";
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);

export function evaluateEdit(t:StudioTimeline,brief:ProductionBrief,assets:StudioAsset[],records:VisualAnalysis[]){
  const continuity=continuityWarnings(t,records);
  const coverage=t.coverage??[];
  const passages=brief.beats.map((beat,i)=>{
    const time=t.beats[i]!;
    const shots=t.shots.filter(s=>s.startFrame<Math.round(time.end*t.fps)&&s.endFrame>Math.round(time.start*t.fps));
    const lead=shots[0];
    const id=lead?.kind==="image"?lead.assetId:undefined;
    const choice=id?rankMedia(brief,i,0,assets,records,[],assets.some(a=>a.id===id&&a.mustInclude)).find(c=>c.asset.id===id):undefined;
    return {beatId:beat.id,purpose:beat.purpose,link:storyLink(brief,i),callback:beat.callbackTo,
      lead:id,match:choice?.match,subjects:coverage.filter(r=>r.beatId===beat.id),
      protected:!!beat.callbackTo||brief.beats.some(b=>b.callbackTo===beat.id)||beat.pacing==="hold"||
        (beat.composition??"auto")!=="auto"||shots.some(s=>s.kind!=="image"||s.sourceCrop||s.composition?.focus)};
  });
  // Check returns across intervening passages, including duplicate imports.
  const related=(a:string,b:string)=>a===b||records.some(r=>
    (r.assetId===a&&r.nearDuplicates.includes(b))||(r.assetId===b&&r.nearDuplicates.includes(a)));
  const returns=passages.flatMap((p,i)=>{
    const id=p.lead;
    if(i<2||!id||p.protected||p.subjects[0]?.level==="direct"||
       !passages.slice(0,i-1).some(q=>q.lead&&related(id,q.lead))||
       related(id,passages[i-1]?.lead??""))return [];
    const alternatives=rankMedia(brief,i,0,assets,records).filter(c=>
      !c.reservation&&levels[c.coverage.level]>=2&&c.match>=Math.max(.18,(p.match??0)-.015)&&
      !t.shots.some(s=>s.kind==="image"&&(related(c.asset.id,s.assetId)||
        s.composition?.layers.some(l=>related(c.asset.id,l.assetId)))));
    return alternatives.length?[{beat:p.beatId,options:alternatives.map(c=>c.asset.id)}]:[];
  });
  const layers=t.shots.flatMap(s=>{
    if(s.kind!=="image"||!s.composition)return [];
    const scene=s.composition;
    const beat=brief.beats.find(b=>b.id===s.beatId)!;
    return scene.layers.flatMap(l=>{
      const a=l.animation,record=records.find(r=>r.assetId===l.assetId);
      if(!a||!record)return [];
      const asset=assets.find(x=>x.id===l.assetId);
      const subject=l.visualSubject??(l.role==="context"?scene.editorial?.contextSubject??1:s.visualSubject??0);
      const start=Math.max(0,a.enter+a.fadeIn,scene.transitionIn);
      const stop=Math.min(s.endFrame-s.startFrame,a.exit-a.fadeOut);
      const seconds=Math.max(0,stop-start)/t.fps;
      const first=layerBoxAt(a.keys,start);
      const travel=Math.max(...[...a.keys.filter(k=>k.frame>start&&k.frame<stop).map(k=>k.box),
        layerBoxAt(a.keys,Math.max(start,stop-1))].map(b=>Math.max(Math.abs(b.x-first.x),Math.abs(b.y-first.y),Math.abs(b.width-first.width))));
      return [{shot:s.id,beat:s.beatId,asset:l.assetId,role:l.role,seconds,reading:readingSeconds(record),
        start:s.startFrame+start,end:s.startFrame+stop,movement:scene.editorial?.movement,
        conflict:!!asset&&!!beat.visualSubjects[subject]&&wrongPeriod(brief,beat,subject,asset),
        region:s.sourceCrop??scene.focus?.region,travel,first,
        stagnant:seconds>Math.max(6,2*readingSeconds(record))&&travel<.01&&scene.layers.length===1&&
          !scene.focus&&!s.sourceCrop&&scene.editorial?.movement!=="hold"&&beat.pacing!=="hold"&&beat.composition!=="still"}];
    });
  });
  // Measure uninterrupted exposure across changes of role, including a
  // supporting image promoted to lead. A localized detail starts a new view.
  const since=new Map<string,{start:number;end:number}>();
  const longViews:string[]=[];
  for(const l of layers){
    if(l.region||l.seconds<=0){since.delete(l.asset);continue;}
    const prior=since.get(l.asset);
    const start=prior?.end===l.start?prior.start:l.start;
    since.set(l.asset,{start,end:l.end});
    if((l.end-start)/t.fps>Math.max(14,3*l.reading))longViews.push(l.shot);
  }
  const timing=timingReview(t,records);
  const defects=continuity.filter(w=>/missing layer path|interrupted layer entrance|no active photographic layer|shared image changes framing/.test(w));
  defects.push(...timing.unreadable,...requiredIssues(t,assets,records,brief));
  const transcript=(s:string)=>s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
  if(transcript(t.captions.map(c=>c.text).join(" "))!==transcript(brief.beats.map(b=>b.narration).join(" ")))
    defects.push("Caption text does not cover the complete narration.");
  for(const r of records)if(layers.some(l=>l.asset===r.assetId)){
    const conflict=claimConflict(brief,r);
    if(conflict)defects.push(conflict);
  }
  if(timing.shortTitle)defects.push("Opening title needs more settled reading time. Shorten the title or extend its first passage.");
  for(const shot of t.shots){
    if(shot.kind==="slate")defects.push(shot.beatId+" needs media. "+shot.reason);
    if(shot.kind!=="image")continue;
    const beat=brief.beats.find(b=>b.id===shot.beatId)!;
    const request=beat.visualSubjects[shot.visualSubject??0];
    const record=records.find(r=>r.assetId===shot.assetId);
    if(!record)defects.push(beat.id+": reanalyze missing photographic evidence");
    if(record&&request&&!shot.reason.startsWith("Context only")&&incompatibleObject(request.description,record))
      defects.push(beat.id+": "+physicalForm(record)+" cannot establish "+request.description);
  }
  for(const layer of layers){
    const beat=brief.beats.find(b=>b.id===layer.beat)!;
    if(longViews.includes(layer.shot)&&layer.role==="primary"&&beat.pacing!=="hold"&&beat.composition!=="still"&&
       !beat.callbackTo&&!layer.region&&passages.find(p=>p.beatId===layer.beat)?.subjects[0]?.level!=="direct"&&
       !layers.some(other=>other.shot===layer.shot&&other.asset!==layer.asset))
      defects.push(layer.beat+": add another relevant view for prolonged indirect coverage");
    if(layer.conflict)defects.push(layer.beat+": source capture date conflicts with requested period");
    if(layer.stagnant&&layer.seconds>14)defects.push(layer.beat+": prolonged static view without a directed hold");
    if(layer.role==="primary"&&layer.first.width*layer.first.height<.025&&layer.seconds>3)
      defects.push(layer.beat+": primary photograph is too small to read");
  }
  const closing=closureEvidence(brief,assets,records).map(c=>({
    asset:c.asset.id,form:c.form,reason:c.reason,score:c.score,
    closingUse:layers.some(l=>l.beat===brief.beats.at(-1)?.id&&l.asset===c.asset.id),
    usedEarlier:layers.some(l=>l.beat!==brief.beats.at(-1)?.id&&l.asset===c.asset.id)
  }));
  const repairs=t.shots.filter(s=>/Opening reserved|Earlier spoken lead-in|^Context only.*No event depiction/.test(s.reason))
    .map(s=>({shot:s.id,start:s.startFrame,end:s.endFrame,reason:s.reason}));
  return {closing,repairs,timing,returns,passages,layers,longViews,continuity,defects,warnings:t.warnings};
}
type Assessment=ReturnType<typeof evaluateEdit>;
export type EditReview={original:StudioTimeline;baseline:Assessment;attempts:{proposal:string;reason:string;after?:Assessment}[];decision:string};

// Only the compiler may propose edits. Preserve speech anchors and authored copy.
export function presentationRegression(a:StudioTimeline,b:StudioTimeline,allowShorterAnimation=false){
  if(a.totalFrames!==b.totalFrames||a.fps!==b.fps||!same(a.beats,b.beats)||
    !same(a.captions.map(({position,...cue})=>cue),b.captions.map(({position,...cue})=>cue)))
    return "Spoken caption or beat timing changed";
  if(!same(a.captions.map(c=>captionBurns(c,a).map(b=>[b.start,b.end])),
    b.captions.map(c=>captionBurns(c,b).map(x=>[x.start,x.end]))))
    return "Graphic obscures a spoken cue";
  const old=a.editorialGraphics??[],next=b.editorialGraphics??[];
  if(old.length!==next.length)return "Graphic added or lost";
  for(const [i,g] of old.entries()){
    const n=next[i]!;
    if(same(g,n))continue;
    if(allowShorterAnimation&&(g.kind==="title"||g.kind==="emphasis")&&!g.accent){
      const {entrance,exitMs,...identity}=g,{entrance:nextEntrance,exitMs:nextExit,...candidate}=n;
      if(same(identity,candidate)&&(nextEntrance??.3)<=(entrance??.3)&&(nextExit??300)<=(exitMs??300))continue;
    }
    const {end,...identity}=g,{end:stop,...candidate}=n;
    if(!same(identity,candidate)||stop<Math.min(end,g.start+2.5)||
      stop>b.narrationDuration+1/b.fps||Math.abs(stop-end)>.25||
      g.kind==="emphasis"||b.shots.some(s=>s.startFrame/b.fps>=Math.min(stop,end)&&s.startFrame/b.fps<Math.max(stop,end))||
      next.some(x=>x.start>=end&&x.start<stop))return "Graphic copy, speech anchor or reading time changed";
  }
}

export function regression(before:Assessment,after:Assessment,split?:string){
  if(after.timing.exceptions.length+after.timing.advisories.length>before.timing.exceptions.length+before.timing.advisories.length)return "Less settled reading time";
  if(before.closing.some(c=>c.closingUse&&!after.closing.some(n=>n.asset===c.asset&&n.closingUse)))return "Lost closing context";
  if(after.continuity.some(w=>!before.continuity.includes(w)))return "New continuity warning";
  if(after.returns.some(r=>!before.returns.some(b=>b.beat===r.beat)))return "New avoidable return";
  if(after.defects.length)return "Unresolved visual coverage defect: "+after.defects[0];
  if(after.warnings.some(w=>!before.warnings.includes(w)))return "New production warning";
  if(after.longViews.some(id=>!before.longViews.includes(id)))return "New prolonged view";
  if(after.layers.some(l=>l.conflict))return "Capture period conflict";
  for(const [i,p] of before.passages.entries()){
    const q=after.passages[i]!;
    if(p.protected&&p.lead!==q.lead)return "Directed passage or callback changed";
    if(p.lead!==q.lead&&(q.match===undefined||q.match<Math.max(.18,(p.match??0)-.015)))return "Lost semantic support";
    if(p.subjects.some((r,j)=>{
      const next=q.subjects[j];
      return !next||levels[next.level]<levels[r.level]||(!r.need&&next.need)||(!r.repeatedSeconds&&next.repeatedSeconds);
    }))return "Lost subject coverage or new repetition";
  }
  if(split){
    const added=after.layers.filter(l=>l.beat===split);
    if(added.length!==1||added[0]!.role!=="primary"||added[0]!.seconds<Math.max(2,added[0]!.reading)||
       added[0]!.travel<.01||added[0]!.region)return "New shot lacks settled moving coverage";
    if(before.layers.some(l=>l.asset===added[0]!.asset)&&after.passages.find(p=>p.beatId===split)?.subjects[0]?.level!=="direct")
      return "New cut recycles an indirect view";
    const extra=added[0]!;
    const retained=after.layers.filter(l=>l!==extra);
    if(retained.length!==before.layers.length)return "Unrelated layer count changed";
    for(const [i,l] of before.layers.entries()){
      const n=retained[i]!;
      if(n.beat!==l.beat||n.asset!==l.asset||n.role!==l.role||n.start!==l.start||
         (n.end!==l.end&&(n.end>extra.start||n.end>=l.end||l.end!==extra.end))||
         !same(n.region,l.region)||n.movement!==l.movement||n.travel+.001<l.travel||
         n.seconds<Math.min(l.seconds,l.reading)||n.stagnant&&!l.stagnant)return "Existing composition degraded";
    }
    return;
  }
  if(before.layers.length!==after.layers.length)return "Layer count changed";
  for(const [i,l] of before.layers.entries()){
    const n=after.layers[i];
    if(!n||n.shot!==l.shot||n.role!==l.role||n.start!==l.start||n.end!==l.end)return "Layer timing changed";
    if(!same(l.region,n.region))return "Lost layer or changed localized detail";
    if(l.role!=="primary"&&l.asset!==n.asset)return "Supporting image changed";
    if(n.stagnant&&!l.stagnant)return "New stagnant composition";
    if(Math.max(0,n.reading-n.seconds)>Math.max(0,l.reading-l.seconds)+.001)return "Less settled reading time";
  }
}

export function refineEdit(original:StudioTimeline,brief:ProductionBrief,assets:StudioAsset[],records:VisualAnalysis[],
  compile:(exclude:{beatId:string;assetId:string})=>StudioTimeline,validate:(t:StudioTimeline)=>void){
  const baseline=evaluateEdit(original,brief,assets,records);
  const review:EditReview={original,baseline,attempts:[],decision:"Retain original. No eligible correction demonstrated."};
  const attempt=(proposal:string,make:()=>StudioTimeline,gain:(after:Assessment)=>boolean,scope?:(candidate:StudioTimeline)=>string|undefined,target?:string)=>{
    try{
      const candidate=make();
      validate(candidate);
      const presentation=presentationRegression(original,candidate);
      if(presentation)throw Error(presentation);
      const after=evaluateEdit(candidate,brief,assets,records);
      const reason=scope?.(candidate)||regression(baseline,after,candidate.shots.length===original.shots.length?undefined:target)||(!gain(after)?"Target weakness remains":undefined);
      review.attempts.push({proposal,after,reason:reason??"Target improved with no measured regression"});
      if(!reason){review.decision=proposal;return candidate;}
    }catch(error){
      review.attempts.push({proposal,reason:String(error)});
    }
  };
  if(baseline.timing.rushed.length){
    const candidate=attempt("Preserve reading time after major movement",
      ()=>simplifyArrivals(original,baseline.timing.rushed),
      a=>!a.timing.rushed.length&&a.layers.every((l,i)=>l.asset===baseline.layers[i]?.asset));
    if(candidate)return {timeline:candidate,review};
  }
  // Recover a lost fitted pull only when both the shot and ranked intent
  // request it. A directed hold or a continuous shared layer always wins.
  for(const [i,s] of original.shots.entries()){
    if(review.attempts.length>=1)break;
    if(s.kind!=="image"||s.motion!=="pull"||s.sourceCrop||s.composition?.focus||
       s.composition?.layers.length!==1||s.composition.editorial?.alternatives?.[0]?.movement!=="release")continue;
    const layer=s.composition.layers[0]!,keys=layer.animation?.keys;
    const measured=baseline.layers.find(l=>l.shot===s.id);
    if(!keys||keys.length!==2||!same(keys[0]!.box,keys[1]!.box)||layer.rotation||
       layer.surface!=="photograph"||!measured||measured.seconds<6||
       baseline.passages.find(p=>p.beatId===s.beatId)?.protected||
       [original.shots[i-1],original.shots[i+1]].some(n=>n?.kind==="image"&&
         n.composition?.layers.some(l=>l.assetId===s.assetId)))continue;
    const restored=attempt("Restore planned pull in "+s.id,()=>{
      const t=structuredClone(original),shot=t.shots[i]!;
      if(shot.kind!=="image")throw Error("Expected photograph");
      const scene=shot.composition!,end=scene.layers[0]!.animation!.keys[1]!.box;
      const scale=Math.min(.08,measured.seconds*.012);
      scene.layers[0]!.animation!.keys[1]!.box={x:end.x+end.width*scale/2,y:end.y+end.height*scale/2,
        width:end.width*(1-scale),height:end.height*(1-scale)};
      scene.editorial!.movement="release";
      return t;
    },a=>a.layers.some(l=>l.shot===s.id&&l.travel>.025)&&
      !a.continuity.some(w=>!baseline.continuity.includes(w)));
    if(restored)return {timeline:restored,review};
  }
  for(const p of baseline.passages){
    if(review.attempts.length>=2)break;
    const assetId=p.lead;
    const extended=baseline.layers.some(l=>l.beat===p.beatId&&l.role==="primary"&&(baseline.longViews.includes(l.shot)||l.stagnant));
    const index=brief.beats.findIndex(b=>b.id===p.beatId);
    const overlooked=assetId&&!p.protected&&p.subjects[0]?.level!=="direct"&&
      rankMedia(brief,index,0,assets,records).some(c=>c.coverage.level==="direct"&&
        c.match>=(p.match??0)-.015&&!c.reservation&&!baseline.layers.some(l=>l.asset===c.asset.id));
    const revisit=baseline.returns.find(r=>r.beat===p.beatId);
    if(!assetId||p.protected||(!p.subjects[0]?.repeatedSeconds&&!extended&&!overlooked&&!revisit)||
       !original.editorialPlan?.decisions.some(d=>d.beatId===p.beatId&&d.assetId===assetId))continue;
    const candidate=attempt("Seek distinct evidence for "+p.beatId,()=>compile({beatId:p.beatId,assetId}),a=>{
      const q=a.passages.find(x=>x.beatId===p.beatId)!;
      const record=records.find(r=>r.assetId===q.lead);
      const prior=records.find(r=>r.assetId===assetId);
      return (!revisit||!!q.lead&&revisit.options.includes(q.lead))&&(!overlooked||q.subjects[0]?.level==="direct")&&!!record&&!!prior&&q.lead!==assetId&&!record.nearDuplicates.includes(assetId)&&
        !prior.nearDuplicates.includes(record.assetId)&&!prior.sharedPhotos?.some(m=>m.ids.includes(record.assetId))&&
        !a.layers.some(l=>l.beat===p.beatId&&a.longViews.includes(l.shot))&&
        !record.sharedPhotos?.some(m=>m.ids.includes(assetId))&&!q.subjects[0]?.repeatedSeconds&&
        levels[q.subjects[0]!.level]>=2;
    },t=>{
      if(t.shots.length!==original.shots.length){
        const time=t.beats[index]!;
        const start=Math.round(time.start*t.fps),end=Math.round(time.end*t.fps);
        const pos=original.shots.findIndex(s=>s.startFrame<start&&s.endFrame===end);
        const old=original.shots[pos],left=t.shots[pos],right=t.shots[pos+1];
        if(t.shots.length!==original.shots.length+1||old?.kind!=="image"||left?.kind!=="image"||
          right?.kind!=="image"||right.beatId!==p.beatId||right.startFrame!==start||right.endFrame!==end||
          left.startFrame!==old.startFrame||left.endFrame!==start||left.assetId!==old.assetId||
          old.sourceCrop||old.composition?.focus||old.composition?.layers.length!==1)
          return "Cut is not a single speech-aligned split";
        for(const [i,s] of original.shots.entries()){
          if(i===pos)continue;
          const next=t.shots[i>pos?i+1:i];
          if(!next||!same({...next,id:s.id},s))return "Another passage changed";
        }
        return;
      }
      for(const [i,s] of original.shots.entries()){
        const next=t.shots[i];
        if(!next||next.id!==s.id||next.startFrame!==s.startFrame||next.endFrame!==s.endFrame)
          return "Shot structure changed";
        if(s.beatId!==p.beatId&&!same(s,next))return "Another passage changed";
      }
    },p.beatId);
    if(candidate)return {timeline:candidate,review};
  }
  // The outgoing frame is known. Never guess a crop or retime a reveal.
  for(const [i,s] of original.shots.entries()){
    if(!baseline.continuity.includes(s.id+jump)||s.kind!=="image"||s.composition?.layers.length!==1||
       s.sourceCrop||s.composition.focus)continue;
    const prior=original.shots[i-1];
    if(prior?.kind!=="image"||prior.sourceCrop||prior.composition?.focus)continue;
    const layer=s.composition.layers[0]!;
    const from=prior.composition?.layers.find(l=>l.assetId===layer.assetId);
    if(!from?.animation||from.rotation!==layer.rotation||layer.animation?.keys.length!==2)continue;
    const seed=layerBoxAt(from.animation.keys,prior.endFrame-prior.startFrame-1);
    const candidate=attempt("Continue reached framing into "+s.id,()=>{
      const t=structuredClone(original);
      const shot=t.shots[i]!;
      if(shot.kind!=="image")throw Error("Expected image");
      const scene=shot.composition!,keys=scene.layers[0]!.animation!.keys;
      keys[0]!.box=seed;
      if(scene.editorial?.movement==="hold"||same(layer.animation!.keys[0]!.box,keys[1]!.box))keys[1]!.box=seed;
      const remaining=t.warnings.filter(w=>!baseline.continuity.includes(w));
      t.warnings=[...remaining,...continuityWarnings(t,records)];
      return t;
    },a=>!a.continuity.includes(s.id+jump));
    if(candidate)return {timeline:candidate,review};
    if(review.attempts.length>=3)break;
  }
  return {timeline:original,review};
}

// Record competition for every original, including sources used through a
// child crop. Report ranks separately from what reached the final screen.
export function sourceAudit(t:StudioTimeline,brief:ProductionBrief,assets:StudioAsset[],records:VisualAnalysis[]){
  const visible=new Set(t.shots.flatMap(s=>s.kind==="slate"?[]:s.kind==="image"&&s.composition?s.composition.layers.map(l=>l.assetId):[s.assetId]));
  const searches=brief.beats.flatMap((beat,i)=>beat.visualSubjects.map((_,j)=>({
    beat:beat.id,subject:j,choices:rankMedia(brief,i,j,assets,records)
  })));
  return assets.filter(a=>!a.derivation).map(a=>{
    const family=assets.filter(c=>c.id===a.id||c.derivation?.parentId===a.id);
    const used=family.filter(c=>visible.has(c.id)).map(c=>c.id);
    const record=records.find(r=>r.assetId===a.id)!;
    const options=searches.flatMap(({beat,subject,choices})=>{
      const rank=choices.findIndex(c=>family.some(f=>f.id===c.asset.id));
      const c=choices[rank];
      return c?[{beat,subject,rank:rank+1,match:c.match,level:c.coverage.level,winner:choices[0]!.asset.id}]:[];
    }).sort((x,y)=>x.rank-y.rank||y.match-x.match);
    const best=options[0];
    const related=record.nearDuplicates.some(id=>visible.has(id))||record.sharedPhotos?.some(m=>m.ids.some(id=>id!==a.id&&visible.has(id)));
    const reason=used.length?"Shown":related?"Overlaps a displayed view":!best?"No eligible subject after form, setting and source checks":
      best.match<.18?"Below relevance threshold":best.rank===1?"Leading candidate displaced by sequence or reading time":
      "Alternative for "+best.beat+" ranked "+best.rank+" in the subject search";
    return {id:a.id,name:a.originalName,form:physicalForm(record),used,panels:family.length-1,best,reason,
      review:!used.length&&!related&&best?.level==="direct"&&best.rank<=2};
  });
}


