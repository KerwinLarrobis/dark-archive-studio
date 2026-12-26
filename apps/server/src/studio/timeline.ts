import {planRequiredSchedules,type RequiredSchedule} from "./required-planning.js";
import {recoverEdit,validateOrRecoverStructure} from "./recovery.js";
import {representativePhotos} from "./photo-identity.js";
import {allocateRequired} from "./required-allocation.js";
import {planHandoffs} from "./transitions.js";
import {claimConflict,develop,promoteSupporting,requiredIssues} from "./opportunities.js";
import { evaluateEdit, refineEdit, type EditReview } from "./self-review.js";
import type { ImageShot, NarrativeBeat, ProductionBrief, Region, StudioAsset, StudioCaption, StudioNarration, StudioShot, StudioTimeline, VisualAnalysis } from "@dark-archive/shared";
import { compileCinematicTimeline, layerBoxAt, viewAt } from "./cinematic.js";
import {contextualViews,sourceWarnings,rankMedia,spokenReveal,planStoryMedia} from "./editorial.js";
import { refineNamedGraphics,captionGroups,captionRole,captionWidth,typeLines,textWidth } from "./typography.js";

const whole: Region = { x: 0, y: 0, width: 1, height: 1 };
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
export const containsRegion = (view: Region, region: Region, tolerance = .001) => region.x >= view.x-tolerance && region.y >= view.y-tolerance && region.x+region.width <= view.x+view.width+tolerance && region.y+region.height <= view.y+view.height+tolerance;
export const sourcePlacement = (analysis: Pick<VisualAnalysis, "width" | "height">, width=1080, height=1920): Region => {
  const scale = Math.min(width*.88/analysis.width, height*.64/analysis.height);
  const w = analysis.width*scale/width, h=analysis.height*scale/height;
  return { x:(1-w)/2,y:(1-h)/2,width:w,height:h };
};
const projectRegion = (region: Region, placement: Region): Region => ({ x:placement.x+region.x*placement.width,y:placement.y+region.y*placement.height,width:region.width*placement.width,height:region.height*placement.height });
export const cameraFor = (beat: NarrativeBeat, analysis: VisualAnalysis): Pick<ImageShot,"motion"|"startView"|"endView"|"protectedRegions"> => {
  const placement=sourcePlacement(analysis);
  // Until localization of named details is verified, preserve the complete foreground.
  const protectedRegions = [placement, ...analysis.faces.map(face=>projectRegion(face,placement)), ...analysis.textRegions.map(region=>projectRegion(region,placement))];
  if (beat.composition==="still" || beat.composition==="preserve" || beat.pacing==="hold" || analysis.document || beat.purpose==="revelation") return { motion:"still",startView:whole,endView:whole,protectedRegions };
  const zoom=Math.min(analysis.safeZoom,1.12);
  const extent=1/zoom;
  const target=projectRegion(analysis.faces.length===1?analysis.faces[0]!:analysis.saliency,placement);
  const x=clamp(target.x+target.width/2-extent/2,0,1-extent);
  const y=clamp(target.y+target.height/2-extent/2,0,Math.min(1-extent,Math.max(0,placement.y-.15*extent)));
  let endView:Region={x,y,width:extent,height:extent};
  if (!protectedRegions.every(region=>containsRegion(endView,region))) endView={x:(1-extent)/2,y:(1-extent)/2,width:extent,height:extent};
  if (!protectedRegions.every(region=>containsRegion(endView,region))) return { motion:"still",startView:whole,endView:whole,protectedRegions };
  if (beat.composition==="pan" && analysis.faces.length===1) {
    const startView={...endView,x:clamp(x-(1-extent)*.4,0,1-extent)};
    if (protectedRegions.every(region=>containsRegion(startView,region))) return {motion:"pan",startView,endView,protectedRegions};
  }
  if (beat.purpose==="context" || beat.purpose==="introduction") return {motion:"pull",startView:endView,endView:whole,protectedRegions};
  return {motion:"push",startView:whole,endView,protectedRegions};
};

const tokens = (s:string) => s.split(/\s+/).filter(Boolean);
const key = (s:string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
const phraseIndex = (words: string[], phrase: string): number => {
  const target=tokens(phrase).map(key), source=words.map(key);
  return source.findIndex((_,i)=>target.every((word,j)=>source[i+j]===word));
};
type PictureEvent = {required?:boolean;preferred?:string;frame:number;subject:number;reason:string} & (
  | {kind:"beat"}
  | {kind:"document-detail";phrase:string}
  | {kind:"subject"}
);

export const readableDetail=(beat:NarrativeBeat,analysis:VisualAnalysis,emphasis?:string):{crop:Region;evidence:string}|undefined=>{
  if(!analysis.document)return;
  const subjectWords=new Set(tokens(beat.visualSubjects.map(subject=>subject.description).join(" ")+" "+beat.narration).map(key).filter(word=>word.length>=4));
  const exact=emphasis?analysis.readableLines?.filter(line=>key(line.text).includes(key(emphasis))):undefined;
  const matching=exact?.length?exact:beat.purpose==="hook"?analysis.readableLines?.filter(line=>line.region.y<.3&&tokens(line.text).some(word=>subjectWords.has(key(word)))):undefined;
  if(!matching?.length)return;
  const lineHeight=Math.max(...matching.map(line=>line.region.height));
  const padY=Math.max(1/analysis.height,lineHeight*.12),padX=Math.max(2/analysis.width,lineHeight*analysis.height*.2/analysis.width);
  let top=Math.max(0,Math.min(...matching.map(line=>line.region.y))-padY);
  let bottom=Math.min(1,Math.max(...matching.map(line=>line.region.y+line.region.height))+padY);
  let left=Math.max(0,Math.min(...matching.map(line=>line.region.x))-padX);
  let right=Math.min(1,Math.max(...matching.map(line=>line.region.x+line.region.width))+padX);
  // Padding must not slice through adjacent typography. Expand to complete
  // intersected lines, even when their small-print transcription is unreliable.
  for(let pass=0;pass<8;pass++){
    const before=[top,bottom];
    for(const region of analysis.lineRegions??[])if(region.y<bottom&&region.y+region.height>top){top=Math.max(0,Math.min(top,region.y-.002));bottom=Math.min(1,Math.max(bottom,region.y+region.height+.002));left=Math.max(0,Math.min(left,region.x-padX));right=Math.min(1,Math.max(right,region.x+region.width+padX));}
    if(top===before[0]&&bottom===before[1])break;
  }
  if(bottom-top>.45||bottom-top<.08)return;
  return {crop:{x:left,y:top,width:right-left,height:bottom-top},evidence:`Large OCR lines localized by Windows English OCR: ${matching.map(line=>line.text).join(" / ")}. Context is established by the preceding full-page shot; this is an excerpt, not a new factual quotation.`};
};

type Timing=Pick<StudioNarration,"script"|"duration"|"words"|"alignment">;
export function previewEdit(brief:ProductionBrief,assets:StudioAsset[],records:VisualAnalysis[],report?:(review:EditReview)=>void){
  const pace=134/60; // Measured narration baseline, matching the preflight display.
  const words=brief.beats.flatMap(b=>tokens(b.narration)).map((text,i)=>({
    text,start:i/pace,end:(i+1)/pace,confidence:0,timing:"between-acoustic-anchors" as const
  }));
  return buildStudioTimeline(brief,{words,script:brief.beats.map(b=>b.narration).join(" "),duration:words.length/pace,
    alignment:{method:"estimate",coverage:0,warnings:[]}},assets,records,1080,1920,report);
}

export const buildStudioTimeline = (brief: ProductionBrief, narration:Timing, assets: StudioAsset[], analysis: VisualAnalysis[], width=1080,height=1920,report?:(review:EditReview)=>void): StudioTimeline => {
  // A supplied reconstruction with no readable text should develop as an
  // illustration even when its white paper background triggered print detection.
  const illustrations=new Set(assets.filter(a=>a.source?.kind==="illustration").map(a=>a.id));
  analysis=analysis.map(r=>illustrations.has(r.assetId)&&!r.readableLines?.length?{...r,document:false}:r);
  const fps=30, totalFrames=Math.ceil(narration.duration*fps);
  const lookup=new Map(analysis.map(record=>[record.assetId,record]));
  const excluded=analysis.filter(r=>claimConflict(brief,r));
  const usable=assets.filter(a=>!excluded.some(r=>r.assetId===a.id||r.assetId===a.derivation?.parentId));
  const available=representativePhotos(usable.filter(asset=>lookup.has(asset.id)),analysis).sort((a,b)=>a.id.localeCompare(b.id));
  if(excluded.length&&!available.length)throw Error("No usable evidence remains. "+excluded.map(r=>{
    const a=assets.find(a=>a.id===r.assetId);
    return (a?.mustInclude?"Must include ":"")+(a?.originalName??"Source")+" — "+claimConflict(brief,r);
  }).join(" "));
  const {schedules,scoreComposition}=planRequiredSchedules(brief,narration,available,analysis,fps,totalFrames);
  let selectedSchedule:RequiredSchedule|undefined;
  const allocationLog:{reason:string;events?:RequiredSchedule["events"];remaining?:number;score?:number}[]=[];
  let wordOffset=0;
  const durations=brief.beats.map((b,i)=>{const start=i?narration.words[wordOffset]!.start:0;wordOffset+=tokens(b.narration).length;return (narration.words[wordOffset]?.start??narration.duration)-start;});
  const ordinaryPlan=planStoryMedia(brief,available,analysis,durations);
  const compile=(exclude?:{beatId:string;assetId:string})=>
    compilePlan(brief,narration,available,analysis,available,width,height,fps,totalFrames,exclude,selectedSchedule,ordinaryPlan);
  let initial:StudioTimeline|undefined,initialError:unknown;
  try{initial=compile();}catch(error){initialError=error;if(!schedules.length)throw error;}
  let outstanding=initial?requiredIssues(initial,assets,analysis,brief).length:assets.filter(a=>a.mustInclude).length+1;
  let placementScore=initial?scoreComposition(initial):0;
  const attainable=Math.max(0,...schedules.map(s=>s.events.reduce((sum,e)=>sum+e.score,0)));
  if(outstanding||attainable>placementScore+.08){
    const before=initial?evaluateEdit(initial,brief,assets,analysis):undefined;
    for(const schedule of schedules){
      try{
        const candidate=compilePlan(brief,narration,available,analysis,available,width,height,fps,totalFrames,undefined,schedule,ordinaryPlan);
        const assessment=evaluateEdit(candidate,brief,assets,analysis),remaining=requiredIssues(candidate,assets,analysis,brief).length;
        const score=scoreComposition(candidate);
        const regressions=assessment.defects.filter(d=>!d.startsWith("Must include ")&&!before?.defects.includes(d));
        const lost=before?.passages.some((p,i)=>p.subjects.some((row,j)=>row.level==="direct"&&assessment.passages[i]?.subjects[j]?.level!=="direct")||!!brief.beats[i]?.callbackTo&&p.lead!==assessment.passages[i]?.lead);
        if(regressions.length||lost||(remaining>outstanding||remaining===outstanding&&score<placementScore+.08)){allocationLog.push({events:schedule.events,remaining,score,reason:regressions[0]??(lost?"Lost directly supported evidence":"No improvement in required exposure or narrative allocation")});continue;}
        initial=candidate;selectedSchedule=schedule;outstanding=remaining;placementScore=score;
        allocationLog.push({events:schedule.events,remaining,score,reason:"Accepted whole-story reserved composition"});
        if(!outstanding)break;
      }catch(error){allocationLog.push({events:schedule.events,reason:String(error)});}
    }
  }
  if(!initial)throw initialError??Error("No valid required-photo composition could be compiled.");
  const result=refineEdit(initial,brief,available,analysis,compile,validateTimeline);
  const recovered=allocateRequired(result.timeline,brief,available,analysis,validateTimeline,candidate=>evaluateEdit(candidate,brief,assets,analysis).defects);
  const development=develop(recovered.timeline,brief,available,analysis,validateTimeline,
    candidate=>{
      const assessment=evaluateEdit(candidate,brief,assets,analysis);
      return [...assessment.defects,...assessment.continuity,...assessment.timing.advisories];
    });
  const promoted=promoteSupporting(development.timeline,brief,available,analysis,validateTimeline,candidate=>evaluateEdit(candidate,brief,assets,analysis).defects);
  let timeline=promoted.timeline; const log=[...development.log,...promoted.log];
  // Repairs can change the outgoing geometry and the time left for a fade.
  // Re-budget from the actual final layers before handing off to delivery.
  refineNamedGraphics(timeline,narration);
  planHandoffs(timeline,analysis,narration);
  timeline=validateOrRecoverStructure(timeline,validateTimeline);
  const recovery=recoverEdit(timeline,brief,assets,analysis,narration,validateTimeline,exclude=>{
    const alternate=compile(exclude);
    return allocateRequired(alternate,brief,available,analysis,validateTimeline,candidate=>evaluateEdit(candidate,brief,assets,analysis).defects).timeline;
  });
  timeline=recovery.timeline;
  validateTimeline(timeline);
  for(const r of excluded)timeline.warnings.push((assets.find(a=>a.id===r.assetId)?.originalName??"Source")+" ("+r.sha256.slice(0,7)+") excluded. "+claimConflict(brief,r));
  if(log.length&&log[0]?.shot!=="sequence"&&!log.some(x=>x.reason.startsWith("Accepted")))timeline.warnings.push("No additional comparison passed evidence and reading checks. See editorial review.");
  report?.(Object.assign(result.review,{requiredReservations:allocationLog,requiredAllocation:recovered.log,recovery:recovery.attempts,opportunities:log,creativeDecision:log.filter(x=>x.reason.startsWith("Accepted"))}));
  return timeline;
};

function compilePlan(brief:ProductionBrief,narration:Timing,assets:StudioAsset[],analysis:VisualAnalysis[],
  available:StudioAsset[],width:number,height:number,fps:number,totalFrames:number,exclude?:{beatId:string;assetId:string},schedule?:RequiredSchedule,ordinaryPlan?:ReturnType<typeof planStoryMedia>){
  const beats: StudioTimeline["beats"]=[];
  const shots: StudioShot[]=[];
  const warnings=[...narration.alignment.warnings,...sourceWarnings(brief,assets.filter(a=>!a.derivation))];
  let wordOffset=0;
  let offset=0;
  const durations=brief.beats.map((beat,i)=>{const start=i===0?0:narration.words[offset]!.start;offset+=tokens(beat.narration).length;return (narration.words[offset]?.start??narration.duration)-start;});
  const editorialPlan=ordinaryPlan&&!exclude?structuredClone(ordinaryPlan):planStoryMedia(brief,available,analysis,durations,exclude);
  const reserved=new Set(schedule?.events.map(e=>e.assetId));
  brief.beats.forEach((beat,beatIndex)=>{
    const count=tokens(beat.narration).length;
    const words=narration.words.slice(wordOffset,wordOffset+count);
    if (words.length!==count || words.map(word=>key(word.text)).join(" ")!==tokens(beat.narration).map(key).join(" ")) throw new Error(`Narration words do not match beat ${beat.id}`);
    const startFrame=beatIndex===0?0:Math.round(words[0]!.start*fps);
    const next=narration.words[wordOffset+count];
    const endFrame=next?Math.round(next.start*fps):totalFrames;
    beats.push({id:beat.id,start:startFrame/fps,end:endFrame/fps});
    const events:PictureEvent[]=[{kind:"beat",frame:startFrame,subject:0,reason:`${beat.purpose}: ${beat.emotion}`}];
    // Ordinary emphasis belongs to captions. It motivates a picture event only
    // when an actual readable document region can be explored at that word.
    const initialCandidates=rankMedia(brief,beatIndex,0,available,analysis),initial=initialCandidates[0];
    // Secondary document cues must not evict a supported narrative contribution.
    const decision=editorialPlan?.decisions[beatIndex];
    const detailPool=decision?.role?initialCandidates.filter(c=>c.asset.id===decision.assetId):initialCandidates;
    if (beat.pacing!=="hold") for (const phrase of beat.emphasis) {
      const i=phraseIndex(words.map(word=>word.text),phrase);
      if (i>=3 && words.length-i>=3 && initial && detailPool.some(candidate=>candidate.match>=initial.match-.035&&readableDetail(beat,candidate.record,phrase))) {
        const frame=Math.round(words[i]!.start*fps);
        if (frame-startFrame>=fps*1.2 && endFrame-frame>=fps*1.2) events.push({kind:"document-detail",phrase,frame,subject:0,reason:`Localized document detail arrives in the spoken audio: “${phrase}”`});
      }
    }
    // Two related subjects can share the existing cinematic reveal. Larger
    // subject sequences use actual spoken anchors, never an equal-time slideshow.
    if(beat.visualSubjects.length>2)for(let subject=1;subject<beat.visualSubjects.length;subject++){
      const after=(events.at(-1)?.frame??startFrame)/fps;
      const anchor=spokenReveal(beat,subject,words,after,endFrame/fps);
      const candidate=rankMedia(brief,beatIndex,subject,available,analysis)[0];
      if(anchor!==undefined&&candidate&&candidate.match>=.20&&candidate.scene>=0&&(!candidate.record.sharedPhotos||candidate.scene>0||candidate.coverage.level==="direct"||candidate.match>=.245)&&candidate.asset.id!==(decision?.assetId??initial?.asset.id))events.push({kind:"subject",frame:Math.round(anchor*fps),subject,reason:"Distinct visual subject at its spoken noun or clause"});
    }
    // A long, quiet passage may contain a second piece of evidence. Respect
    // explicit stills, and leave both images enough time to be read.
    if(beat.visualSubjects.length===2&&beat.composition!=="still"&&events.length===1&&
       endFrame-startFrame>=fps*9&&analysis.some(a=>a.sharedPhotos!==undefined)){
      const choices=rankMedia(brief,beatIndex,1,available,analysis,shots.flatMap(s=>s.kind==="slate"?[]:[s.assetId]));
      const lead=decision?.assetId??initial?.asset.id;
      const other=choices[0];
      const literal=spokenReveal(beat,1,words,startFrame/fps,endFrame/fps);
      const anchors=words.filter((w,i)=>w.start*fps>startFrame+3.5*fps&&w.start*fps<endFrame-3.5*fps&&
        (w.start===literal||/[.!?]$/.test(words[i-1]?.text??"")));
      const anchor=anchors.find(w=>w.start===literal)??anchors[0];
      if(anchor&&other&&other.scene>=0&&other.match>=.225&&other.asset.id!==lead&&
        !other.record.sharedPhotos?.some(m=>m.ids.includes(lead??""))&&
        !other.record.nearDuplicates.includes(lead??"")&&
        !shots.some(s=>s.kind!=="slate"&&s.assetId===other.asset.id)){
        events.push({kind:"subject",frame:Math.round(anchor.start*fps),subject:1,reason:"Second evidence view on a spoken clause with independent reading time"});
      }
    }
    // Revisit long unbroken passages at real sentence boundaries. Consider
    // every requested view, including evidence that lost the lead search.
    if(beat.pacing!=="hold"&&(beat.composition??"auto")==="auto"&&
       endFrame-startFrame>=fps*9&&analysis.some(a=>a.sharedPhotos!==undefined)){
      const used=shots.flatMap(s=>s.kind==="slate"?[]:[s.assetId]);
      const reserved=new Set(editorialPlan?.decisions.slice(beatIndex+1).map(s=>s.assetId));
      const lead=decision?.assetId||initial?.asset.id;
      const picked=new Set([lead,...used]);
      for(const e of events.slice(1))picked.add(rankMedia(brief,beatIndex,e.subject,available,analysis,used)[0]?.asset.id);
      for(const [i,w] of words.entries()){
        if(!i||!/[.!?]$/.test(words[i-1]!.text))continue;
        const frame=Math.round(w.start*fps);
        const left=Math.max(...events.filter(e=>e.frame<=frame).map(e=>e.frame));
        const right=Math.min(endFrame,...events.filter(e=>e.frame>frame).map(e=>e.frame));
        const current=events.find(e=>e.frame===left)!;
        if(current.subject>0&&right-left<10*fps)continue;
        if(frame-left<3.6*fps||right-frame<3.6*fps||right-left<9*fps)continue;
        const choices=beat.visualSubjects.flatMap((_,j)=>rankMedia(brief,beatIndex,j,available,analysis,used)
          .filter(c=>(!current.subject||j===current.subject)&&c.match>=.225&&c.scene>=0&&!c.record.panelCount&&!reserved.has(c.asset.id)&&
            c.asset.mediaKind==="image"&&!picked.has(c.asset.id)&&!c.record.nearDuplicates.some(id=>picked.has(id))&&
            !c.record.sharedPhotos?.some(m=>m.ids.some(id=>picked.has(id)))&&!c.reservation)
          .map(c=>({c,j,value:c.score+(j>0?.035:0)+(c.coverage.level==="direct"?.02:0)})));
        const choice=choices.sort((a,b)=>b.value-a.value)[0];
        if(!choice)continue;
        picked.add(choice.c.asset.id);
        events.push({kind:"subject",subject:choice.j,frame,preferred:choice.c.asset.id,reason:"Develop related evidence at a spoken sentence boundary"});
      }
    }
    const reservedEvents=schedule?.events.filter(e=>e.beatId===beat.id)??[];
    if(reservedEvents.length){
      events.splice(1);
      for(const planned of reservedEvents){
        const event:PictureEvent={kind:planned.frame===startFrame?"beat":"subject",frame:planned.frame,subject:planned.subject,preferred:planned.assetId,required:true,reason:"Required original reserved with whole-story reading budget."};
        if(planned.frame===startFrame)events[0]=event;else events.push(event);
      }
    }
    events.sort((a,b)=>a.frame-b.frame);
    const unique=events.reduce<typeof events>((accepted,event)=>{if(!accepted.length||event.frame-accepted.at(-1)!.frame>=fps*1.2)accepted.push(event);return accepted;},[]);
    unique.forEach((event,eventIndex)=>{
      const end=unique[eventIndex+1]?.frame??endFrame;
      const subject=beat.visualSubjects[event.subject]!;
      const preceding=shots.at(-1);
      const candidates=rankMedia(brief,beatIndex,event.subject,available,analysis,shots.flatMap(shot=>shot.kind==="slate"?[]:[shot.assetId]),!!event.required)
        .filter(candidate=>candidate.asset.mediaKind!=="video"||(candidate.asset.durationSeconds??0)>=(end-event.frame)/fps)
        .map(candidate=>({...candidate,subjectScore:candidate.match}));
      let selected=candidates[0];
      const planned=event.kind==="beat"?editorialPlan?.decisions.find(step=>step.beatId===beat.id):undefined;
      if(planned?.assetId)selected=candidates.find(candidate=>candidate.asset.id===planned.assetId)??selected;
      if(schedule&&!event.required&&selected&&reserved.has(selected.asset.id))selected=candidates.find(c=>!reserved.has(c.asset.id)&&c.match>=.18)??selected;
      // Secondary reveals are scheduled after beam search. Reconcile its
      // reservations with the photographs that actually made the cut.
      if(selected?.record.sharedPhotos&&!beat.callbackTo&&event.kind==="beat"&&
         !planned?.role&&shots.some(s=>s.kind!=="slate"&&s.assetId===selected?.asset.id)&&
         !(beat.pacing==="hold"&&preceding?.kind==="image"&&preceding.assetId===selected.asset.id)){
        const prior=selected;
        const fresh=candidates.find(c=>c.match>=Math.max(.22,prior.match-.035)&&c.scene>=0&&
          !c.record.panelCount&&!c.reservation&&c.score>=prior.score-.055&&
          !shots.some(s=>s.kind!=="slate"&&(s.assetId===c.asset.id||c.record.nearDuplicates.includes(s.assetId)))&&
          (prior.coverage.level!=="direct"||c.coverage.level==="direct"));
        if(fresh)selected=fresh;
      }
      if(event.preferred)selected=candidates.find(c=>c.asset.id===event.preferred)??selected;
      if(schedule&&!event.required&&selected&&reserved.has(selected.asset.id))selected=candidates.find(c=>!reserved.has(c.asset.id)&&c.match>=.18)??selected;
      const previousCandidate=candidates.find(candidate=>preceding?.kind!=="slate"&&candidate.asset.id===preceding?.assetId);
      const spokenEmphasis=event.kind==="document-detail"?event.phrase:undefined;
      const detail=spokenEmphasis&&previousCandidate?readableDetail(beat,previousCandidate.record,spokenEmphasis):undefined;
      // Maintain eye trace and stillness when the brief calls for a hold, or when
      // an emphasis has no new visual subject. Variety alone does not justify a cut.
      if(!event.preferred&&previousCandidate&&selected&&eventIndex>0&&beat.visualSubjects.length===1&&previousCandidate.subjectScore>=selected.subjectScore-.025)selected=previousCandidate;
      if(detail&&previousCandidate)selected=previousCandidate;
      // Prefer a comparable full view for an outstanding requirement. Preserve
      // directed callbacks, evidence class, reservations and protected details.
      if(!schedule&&!detail&&!beat.callbackTo&&!planned?.role&&!selected?.asset.mustInclude&&event.kind!=="document-detail"){
        const pin=candidates.find(c=>c.asset.mustInclude&&c.scene>=0&&!c.reservation&&
          c.match>=Math.max(.2,(selected?.match??0)-.025)&&["direct","supporting"].includes(c.coverage.level)&&
          (selected?.coverage.level!=="direct"||c.coverage.level==="direct")&&
          !shots.some(s=>s.kind==="image"&&(s.assetId===c.asset.id||c.record.nearDuplicates.includes(s.assetId))));
        if(pin)selected=pin;
      }
      const base={id:`shot-${shots.length+1}`,beatId:beat.id,startFrame:event.frame,endFrame:end,purpose:beat.purpose,captionPosition:"bottom" as const,reason:event.reason};
      if(!selected || selected.subjectScore<.18) {
        // Context must be relevant to the passage itself. Never promote a
        // location, person or artefact from metadata to literal evidence.
        const support=contextualViews(brief,beatIndex,event.subject,available,analysis,
          shots.flatMap(s=>s.kind==="slate"?[]:[s.assetId]))[0];
        if(support){
          shots.push({...base,kind:"image",assetId:support.asset.id,visualSubject:event.subject,
            reason:"Context only. Requested evidence unavailable: "+subject.description,
            motion:"still",startView:whole,endView:whole,protectedRegions:[]});
        }else{
          // An unresolved planning slot is reportable but never renderable.
          shots.push({...base,kind:"slate",text:"",reason:"Needs media: "+subject.description});
          warnings.push("Needs media for "+beat.id+": "+subject.description);
        }
        return;
      }
      if(schedule&&eventIndex===0&&editorialPlan?.decisions[beatIndex]&&editorialPlan.decisions[beatIndex]!.assetId!==selected.asset.id){
        editorialPlan.decisions[beatIndex]={beatId:beat.id,assetId:selected.asset.id,score:Number(selected.score.toFixed(6)),reason:event.required?"Required original reserved across the narrated story.":"Complement the reserved photographic sequence."};
      }
      const reason=`${selected.contextualRequired?"Context only. User-selected archive photograph; identity remains unconfirmed. ":""}${base.reason}. Visible-content similarity ${selected.subjectScore.toFixed(3)} (uncalibrated); future reservation ${selected.reservation.toFixed(3)}. Requested “${subject.description}”. ${selected.evidence.map(evidence=>evidence.detail).join(" ")}`;
      if(selected.asset.mediaKind==="video") shots.push({...base,reason,kind:"video",assetId:selected.asset.id,sourceStart:Math.max(0,((selected.asset.durationSeconds??0)-(end-event.frame)/fps)/2)});
      else {
        const inherited=beat.pacing==="hold"&&preceding?.kind==="image"&&preceding.assetId===selected.asset.id?preceding.sourceCrop:undefined;
        const sourceCrop=detail?.crop??inherited;
        // The cinematic planner owns framing. The legacy cameraFor helper remains
        // available to old timelines, but no longer adds an overwritten plan here.
        shots.push({...base,reason,kind:"image",visualSubject:event.subject,captionPosition:"bottom",assetId:selected.asset.id,motion:"still",startView:whole,endView:whole,protectedRegions:[],sourceCrop,detailEvidence:detail?.evidence??(inherited&&preceding?.kind==="image"?preceding.detailEvidence:undefined)});
      }
    });
    wordOffset+=count;
  });
  const captions:StudioCaption[]=[];
  let captionOffset=0;
  for(const beat of brief.beats){
    const count=tokens(beat.narration).length;
    const words=narration.words.slice(captionOffset,captionOffset+count);captionOffset+=count;
    for(const group of captionGroups(words,beat.emphasis,beat.purpose==="unresolved"||beat.purpose==="resolution")){
      const start=group[0]!.start,end=Math.min(narration.duration,group.at(-1)!.end+.07);
      captions.push({start,end,text:group.map(word=>word.text).join(" "),position:"bottom"});
    }
  }
  for(let i=0;i<captions.length-1;i++)captions[i]!.end=Math.min(captions[i]!.end,captions[i+1]!.start);
  const timeline:StudioTimeline={version:"1.0",fps,width,height,totalFrames,narrationDuration:narration.duration,beats,shots,captions,warnings:[...new Set(warnings)],...(editorialPlan?{editorialPlan}:{})};
  const cinematic=compileCinematicTimeline(timeline,brief,narration,assets,analysis,schedule?new Map(schedule.events.map(e=>[e.assetId,e.beatId])):undefined);
  return validateOrRecoverStructure(cinematic,validateTimeline);
}

export const validateTimeline=(timeline:StudioTimeline):void=>{
  let frame=0;
  for(const [index,shot] of timeline.shots.entries()){
    if(shot.startFrame!==frame || shot.endFrame<=shot.startFrame)throw new Error(`Timeline gap, overlap or empty shot at ${shot.id}`);
    if(shot.kind==="image"&&shot.composition){
      const count=shot.endFrame-shot.startFrame;
      const transition=shot.composition.transitionIn;
      if(!Number.isInteger(transition)||transition<0||transition>=count||(!index&&transition))
        throw new Error("Transition exceeds shot duration at "+shot.id);
      if(transition&&shot.handoff){
        const entrance=shot.composition.layers.find(l=>l.role==="primary")?.animation;
        if(transition!==shot.handoff.frames||!entrance||entrance.enter||entrance.fadeIn||
           transition>=entrance.exit-entrance.fadeOut)
          throw new Error("Interrupted or stacked transition at "+shot.id);
      }
      if(shot.composition.camera[0]?.frame!==0||shot.composition.camera.at(-1)?.frame!==count-1)throw new Error(`Incomplete continuous camera path at ${shot.id}`);
      // A lost composition assignment used to silently render static placements.
      if(!shot.composition.layers.some(layer=>layer.role==="primary"))throw new Error("Missing primary at "+shot.id);
      for(const layer of shot.composition.layers){
        const a=layer.animation;
        if(!a)throw new Error("Missing independent media path at "+shot.id);
        const prior=timeline.shots[index-1];
        const tail=a.enter===0&&a.fadeIn===0&&a.exit===a.fadeOut&&a.exit>0&&layer.role==="context"&&
          prior?.kind==="image"&&prior.composition?.layers.some(l=>l.assetId===layer.assetId&&l.animation&&
            l.animation.exit-l.animation.fadeOut>=prior.endFrame-prior.startFrame);
        if(![a.enter,a.exit,a.fadeIn,a.fadeOut].every(Number.isInteger)||a.fadeIn<0||a.fadeOut<0||
          !tail&&Math.max(0,a.enter+a.fadeIn)>=Math.min(count,a.exit-a.fadeOut))
          throw new Error("No settled layer exposure at "+shot.id+" ("+layer.role+")");
        if(a.fadeOut>0&&a.exit>count&&a.exit-a.fadeOut<count)
          throw new Error("Interrupted layer exit at "+shot.id);
        if(a.keys[0]?.frame!==0||a.keys.at(-1)?.frame!==count-1||
          a.keys.some((key,j)=>!Number.isInteger(key.frame)||j>0&&key.frame<=a.keys[j-1]!.frame))
          throw new Error("Incomplete independent media path at "+shot.id);
      }
      for(let i=0;i<count;i++){
        const view=viewAt(shot.composition.camera,i),focus=shot.composition.focus;
        if(view.x<0||view.y<0||view.x+view.width>1.001||view.y+view.height>1.001)throw new Error(`Unsafe camera crop at ${shot.id}`);
        if(focus&&i>=focus.fromFrame&&i<=focus.untilFrame&&!containsRegion(view,focus.region,.004))throw new Error(`Localized detail leaves the camera at ${shot.id}, frame ${i}`);
        if(!shot.protectedRegions.every(region=>containsRegion(view,region,.004)))throw new Error(`Important photographic subject leaves the camera at ${shot.id}, frame ${i}`);
        for(const layer of shot.composition.layers)if(layer.animation){
          const path=layer.animation.keys,box=layerBoxAt(path,i);
          if(!Object.values(box).every(Number.isFinite)||box.width<=0||box.height<=0)throw new Error(`Invalid independent media geometry at ${shot.id}`);
          const visible=i>=layer.animation.enter+layer.animation.fadeIn&&i<layer.animation.exit-layer.animation.fadeOut;
          if(visible)for(const region of layer.protectedRegions??[]){
            const placed={x:box.x+region.x*box.width,y:box.y+region.y*box.height,width:region.width*box.width,height:region.height*box.height};
            if(!containsRegion(whole,placed,.015))throw new Error(`Independent layer clips a protected subject at ${shot.id}, frame ${i}`);
            if(placed.y+placed.height>(shot.composition.captionClearance??.78)+.025)throw new Error(`Independent layer subject intersects the caption area at ${shot.id}, frame ${i}`);
          }
          if(visible&&layer.role==="primary"&&focus&&i>=focus.fromFrame&&i<=focus.untilFrame){
            const source={x:(focus.region.x-layer.placement.x)/layer.placement.width,y:(focus.region.y-layer.placement.y)/layer.placement.height,width:focus.region.width/layer.placement.width,height:focus.region.height/layer.placement.height};
            const placed={x:box.x+source.x*box.width,y:box.y+source.y*box.height,width:source.width*box.width,height:source.height*box.height};
            if(!containsRegion(whole,placed,.008))throw new Error(`Independent media path loses the localized detail at ${shot.id}, frame ${i}`);
          }
        }
      }
    }else if(shot.kind==="image")for(let i=0;i<=20;i++){
      const u=i/20, t=u*u*(3-2*u);
      const view=Object.fromEntries(Object.keys(shot.startView).map(k=>[k,shot.startView[k as keyof Region]+(shot.endView[k as keyof Region]-shot.startView[k as keyof Region])*t])) as unknown as Region;
      if(view.x<0||view.y<0||view.x+view.width>1.001||view.y+view.height>1.001||!shot.protectedRegions.every(region=>containsRegion(view,region)))throw new Error(`Unsafe camera crop at ${shot.id}`);
    }
    frame=shot.endFrame;
  }
  if(frame!==timeline.totalFrames)throw new Error("Visual coverage does not reach the end of narration");
  if(Math.abs(timeline.totalFrames/timeline.fps-timeline.narrationDuration)>1/timeline.fps+.001)throw new Error("Timeline duration is not tied to actual narration");
  for(const caption of timeline.captions){
    if(caption.start<0||caption.end<caption.start||caption.end>timeline.narrationDuration+.001)throw new Error("Caption falls outside narration");
    const role=captionRole(caption),lines=typeLines(caption.text,role,captionWidth);
    if(lines.length>2||lines.some(line=>textWidth(line,role)>captionWidth+.01))throw new Error("Caption cannot fit the Shorts-safe area at its fixed role size. Add a natural word break to the unusually long token.");
  }
};












