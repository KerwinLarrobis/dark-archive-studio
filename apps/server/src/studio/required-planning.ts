import type {ProductionBrief,StudioAsset,StudioNarration,StudioTimeline,VisualAnalysis} from "@dark-archive/shared";
import {isPrinted,physicalForm,rankMedia,spokenReveal,wrongPeriod,incompatibleObject} from "./editorial.js";
import {claimConflict,requiredExposure} from "./opportunities.js";
import {continuityPolicy,titleSeconds,viewSeconds} from "./timing.js";

type Timing=Pick<StudioNarration,"words"|"duration">;
export type RequiredChoice={assetId:string;beatId:string;subject:number;score:number;seconds:number};
export type RequiredEvent=RequiredChoice&{frame:number};
export type RequiredSchedule={events:RequiredEvent[];score:number};

// A mandatory selection carries editorial intent, never historical identity.
// Give matching physical carriers and foreground subjects credit independent
// of a fallible scene prior, while retaining all ordinary eligibility guards.
export function requiredEvidence(brief:ProductionBrief,i:number,j:number,asset:StudioAsset,record:VisualAnalysis,ranks:ReturnType<typeof rankMedia>){
  const beat=brief.beats[i]!,description=beat.visualSubjects[j]!.description;
  if(!asset.mustInclude||asset.mediaKind!=="image"||claimConflict(brief,record)||wrongPeriod(brief,beat,j,asset)||incompatibleObject(description,record))return;
  const candidate=ranks.find(c=>c.asset.id===asset.id);
  if(!candidate||candidate.coverage.level==="missing")return;
  const caption=record.understanding?.caption??"",foreground=caption.split(/[.!?]/)[0]??"",form=physicalForm(record);
  const wantedNote=/\b(?:handwritten(?:\s+\w+){0,3}\s+note|letter|correspondence|manuscript)\b/i.test(description);
  const note=wantedNote&&(form==="letter"||form==="document"&&(/\b(?:handwriting|handwritten|cursive|ink|page|letter)\b/i.test(caption)||record.readableLines?.length));
  const newspaper=/\b(?:newspaper|clipping|headline)\b/i.test(description)&&form==="newspaper";
  const memorial=/\b(?:gravestone|headstone|memorial|monument|grave marker)\b/i.test(description)&&form==="memorial";
  const portrait=/\b(?:portrait|family photograph|family photo|family picture)\b/i.test(description)&&!isPrinted(record)&&
    (/\b(?:man|woman|person|people|child|children|face|portrait)\b/i.test(foreground)||record.faces.length>0);
  const formSupport=!!(note||newspaper||memorial||portrait);
  // A foreground, supplied, or sufficiently strong visual match may explain
  // why a generic scene classifier penalized a valid contextual photograph.
  const bestMatch=Math.max(...ranks.map(c=>c.match));
  const strongest=candidate.match>=.24&&candidate.match>=bestMatch-.01&&!isPrinted(record)&&!wantedNote;
  const supplied=candidate.evidence.some(e=>e.kind==="source-context"||e.kind==="pixel-localization");
  if(candidate.match<(formSupport?.18:.22)||candidate.coverage.level==="uncertain"&&!formSupport&&!supplied)return;
  if(candidate.scene<0&&!formSupport&&!strongest&&!supplied)return;
  const carrierCredit=note||newspaper||memorial?.22:portrait?.08:0;
  const direct=candidate.coverage.level==="direct"?.06:0;
  return candidate.match+Math.max(0,candidate.scene)*.35+carrierCredit+direct+(supplied?.025:0);
}

// Reserve each original over the story before optional views or camera paths
// are compiled. Every state has actual spoken boundaries and exposure budgets.
export function planRequiredSchedules(brief:ProductionBrief,narration:Timing,assets:StudioAsset[],records:VisualAnalysis[],fps:number,totalFrames:number){
  const pins=assets.filter(a=>a.mustInclude&&a.mediaKind==="image");
  if(!pins.length)return {schedules:[] as RequiredSchedule[],scoreComposition:(_t:StudioTimeline)=>0};
  const byId=new Map(records.map(r=>[r.assetId,r]));
  let offset=0;
  const timings=brief.beats.map((beat,i)=>{
    const words=narration.words.slice(offset,offset+beat.narration.split(/\s+/).length);
    const start=i?Math.round(words[0]!.start*fps):0;
    offset+=words.length;
    const end=narration.words[offset]?Math.round(narration.words[offset]!.start*fps):totalFrames;
    return {beat,words,start,end};
  });
  const ranks=brief.beats.map((b,i)=>b.visualSubjects.map((_,j)=>rankMedia(brief,i,j,assets,records,[],true)));
  const choices=pins.map(asset=>{
    const record=byId.get(asset.id);
    const options=record?brief.beats.flatMap((b,i)=>b.visualSubjects.flatMap((_,j)=>{
      const score=requiredEvidence(brief,i,j,asset,record,ranks[i]![j]!);
      return score===undefined?[]:[{assetId:asset.id,beatId:b.id,subject:j,score,seconds:viewSeconds(record)}];
    })):[];
    return {asset,options:options.sort((a,b)=>b.score-a.score||a.beatId.localeCompare(b.beatId)||a.subject-b.subject)};
  }).sort((a,b)=>a.options.length-b.options.length||a.asset.id.localeCompare(b.asset.id));
  const opening=Math.max(titleSeconds(brief.story.title,3),continuityPolicy.preferredTitle)+continuityPolicy.openingTarget;
  const eventsFor=(placements:RequiredChoice[],variant=0,fullSecondary=false):RequiredEvent[]|undefined=>{
    const events:RequiredEvent[]=[];
    for(const [i,t] of timings.entries()){
      const group=placements.filter(p=>p.beatId===t.beat.id).sort((a,b)=>a.subject-b.subject||b.score-a.score||a.assetId.localeCompare(b.assetId));
      if(!group.length)continue;
      // A secondary request normally retains an independent primary view.
      // A sole explicit still or callback can still use its required primary.
      if(group.length>1&&(t.beat.composition==="still"||t.beat.callbackTo))return;
      const budgets=group.map(p=>Math.ceil((p.seconds+.65)*fps));
      const leadBudget=Math.ceil((i?2.8:opening)*fps);
      const optional=!fullSecondary&&group[0]!.subject>0&&budgets.reduce((a,b)=>a+b,0)+leadBudget<=t.end-t.start;
      // A short passage may devote its full independent view to relevant
      // required evidence when there is no room for a separate lead.
      if(optional&&(t.beat.composition==="still"||t.beat.callbackTo))return;
      if(!optional&&!i)budgets[0]=Math.max(budgets[0]!,Math.ceil(opening*fps));
      if(budgets.reduce((a,b)=>a+b,0)+(optional?leadBudget:0)>t.end-t.start)return;
      let frame=t.start;
      for(const [j,p] of group.entries()){
        if(j||optional){
          const earliest=frame+(j?budgets[j-1]!:leadBudget),latest=t.end-budgets.slice(j).reduce((a,b)=>a+b,0);
          const literal=p.subject>0?spokenReveal(t.beat,p.subject,t.words,earliest/fps,t.end/fps):undefined;
          const cues=t.words.map((w,k)=>({frame:Math.round(w.start*fps),clause:k>0&&/[.!?,;:]$/.test(t.words[k-1]!.text)})).filter(w=>w.frame>=earliest&&w.frame<=latest);
          const target=literal===undefined?earliest+(latest-earliest)*.35:literal*fps;
          cues.sort((a,b)=>Math.abs(a.frame-target)-(a.clause?fps*.5:0)-Math.abs(b.frame-target)+(b.clause?fps*.5:0));
          const chosen=cues[Math.min(variant,cues.length-1)];
          if(!chosen)return;
          frame=chosen.frame;
        }
        events.push({...p,frame});
      }
    }
    return events.sort((a,b)=>a.frame-b.frame||a.assetId.localeCompare(b.assetId));
  };
  type State={placements:RequiredChoice[];score:number};
  let beam:State[]=[{placements:[],score:0}];
  for(const pin of choices){
    const pool:State[]=[];
    for(const state of beam){
      pool.push(state); // retain partial alternatives when genuine incompatibility exists
      for(const option of pin.options){
        const placements=[...state.placements,option];
        if(eventsFor(placements))pool.push({placements,score:state.score+option.score-(state.placements.some(p=>p.beatId===option.beatId)?.075:0)});
      }
    }
    const seen=new Set<string>();
    const occupancy=new Map<string,number>();
    beam=pool.sort((a,b)=>b.placements.length-a.placements.length||b.score-a.score).filter(s=>{
      const key=s.placements.map(p=>p.assetId+":"+p.beatId+":"+p.subject).sort().join("|");
      const footprint=s.placements.map(p=>p.beatId+":"+p.subject).sort().join("|");
      if(seen.has(key)||(occupancy.get(footprint)??0)>=4)return false;
      seen.add(key);occupancy.set(footprint,(occupancy.get(footprint)??0)+1);return true;
    }).slice(0,64);
  }
  const schedules:RequiredSchedule[]=[];
  for(const state of beam.slice(0,12))for(const variant of [0,1,2]){
    if(schedules.length>=24)break;
    const events=eventsFor(state.placements,variant===2?0:variant,variant===2);
    if(events?.length&&!schedules.some(s=>JSON.stringify(s.events)===JSON.stringify(events)))schedules.push({events,score:state.score});
  }
  const scoreComposition=(timeline:StudioTimeline)=>choices.reduce((sum,{asset,options})=>{
    const views=[...requiredExposure(timeline,assets,records,brief,asset)].filter(v=>v.seconds>=v.minimum);
    return sum+Math.max(0,...options.filter(o=>views.some(v=>v.beatId===o.beatId&&v.subject===o.subject)).map(o=>o.score));
  },0);
  return {schedules,scoreComposition};
}






