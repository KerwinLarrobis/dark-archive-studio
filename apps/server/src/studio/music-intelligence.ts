import {createHash, randomUUID} from "node:crypto";
import {createReadStream} from "node:fs";
import {mkdir, readFile, rename, writeFile} from "node:fs/promises";
import path from "node:path";
import {z} from "zod";
import type {ProductionBrief, StudioNarration, StudioTimeline} from "@dark-archive/shared";
import {appConfig} from "../config.js";
import {studioCacheDir} from "./local-worker.js";
import {captureProcess} from "./process.js";

const finite=z.number().finite();
const binSchema=z.object({time:finite,rmsDb:finite,centroidHz:finite,voiceBand:finite,lowBand:finite,flux:finite,chroma:z.array(finite).length(12).optional(),attacks:finite.optional()});
const featuresSchema=z.object({
  duration:finite.positive(),rmsDb:finite,peakDb:finite,dynamicRangeDb:finite,
  bins:z.array(binSchema).min(1),
  transitions:z.array(z.object({time:finite,deltaDb:finite,evidence:z.string()})),
  sections:z.array(z.object({start:finite,end:finite,rmsDb:finite,character:z.string()})),
  rhythm:z.array(z.object({start:finite,bpm:finite.nullable(),confidence:finite})),
  textureRecurrence:z.object({lagSeconds:finite,distance:finite}).nullable(),uncertainty:z.string()
});
const cacheSchema=featuresSchema.extend({version:z.literal("music-features-1"),sourceSha256:z.string(),workerSha256:z.string()});
export type MusicAnalysis=z.infer<typeof cacheSchema>;
export interface MusicLicense {title:string;artist:string;sourceUrl:string;downloadUrl?:string;license:string;licenseUrl:string;attribution:string;description:string;verifiedAt:string;sha256?:string;notes?:string}
export interface MusicTrack {category?:typeof import("./reviews.js").categories[number];path:string;license:MusicLicense;analysis:MusicAnalysis}
export interface AudioPoint {time:number;db:number;reason:string}
export interface SoundtrackPlan {
  version:"studio-soundtrack-1";trackSha256:string;sourceStart:number;duration:number;score:number;
  envelope:AudioPoint[];passages:{id:string;start:number;end:number;purpose:string;intensity:number}[];
  entryFade:{start:number;end:number;curve:"qsin"};
  endingFade:{start:number;end:number;curve:"qsin"};
  loop?:{start:number;end:number;crossfade:number;repetitions:number};
  reasons:string[];warnings:string[];
}
export const sha256File=async(file:string)=>{
  const hash=createHash("sha256");for await(const chunk of createReadStream(file))hash.update(chunk);return hash.digest("hex");
};
export async function analyzeMusic(source:string,cacheRoot=path.join(studioCacheDir,"music")){
  const sourceSha256=await sha256File(source),worker=path.join(appConfig.repoRoot,"tools","studio","music_features.py"),workerSha256=await sha256File(worker);
  const file=path.join(cacheRoot,`${sourceSha256}-${workerSha256.slice(0,12)}.json`);
  try{const cached=cacheSchema.parse(JSON.parse(await readFile(file,"utf8")));if(cached.sourceSha256===sourceSha256&&cached.workerSha256===workerSha256)return {analysis:cached,cached:true};}catch{/* Missing/invalid caches are recomputed from the actual bytes. */}
  const python=process.env.STUDIO_PYTHON||path.join(appConfig.repoRoot,".studio-venv","Scripts","python.exe");
  const result=await captureProcess(python,[worker,appConfig.ffmpegPath,source],150_000);
  const analysis=cacheSchema.parse({...featuresSchema.parse(JSON.parse(result.stdout)),version:"music-features-1",sourceSha256,workerSha256});
  await mkdir(cacheRoot,{recursive:true});const temp=`${file}.${randomUUID()}.tmp`;await writeFile(temp,JSON.stringify(analysis,null,2));await rename(temp,file);
  return {analysis,cached:false};
}
const clamp=(x:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,x));
export function storyProfile(brief:ProductionBrief,timeline:StudioTimeline){
  let eerie=0,reflection=0,tension=0,mystery=0,total=0;
  const active=new Set<string>();
  for(const t of timeline.beats){
    const beat=brief.beats.find(b=>b.id===t.id)!;
    const w=t.end-t.start, intent=beat.audioIntent??[beat.emotion,brief.direction.music].join(" ");
    total+=w;
    if(/supernatural|haunt|eerie|paranormal|ghost|unexplained|enigmatic/i.test(intent+" "+beat.emotion))eerie+=w;
    if(/mystery|investigat|curiosity|uncertainty/i.test(intent))mystery+=w;
    if(/\b(grief|mourn\w*|melanchol\w*|somber|sombre|reflect\w*|elegiac|sorrow\w*)\b/i.test(intent))reflection+=w;
    else if(beat.purpose==="aftermath")reflection+=w*.6;
    if(beat.purpose==="escalation"||/\b(puls\w*|rhyth\w*|dramat\w*|urgent|build\w*)\b/i.test(intent)){
      if(/\b(urgent|intens\w*|accelerat\w*|pulse)\b/i.test(intent)&&!/\b(no|avoid|without|hero\w*|triumph\w*|victor\w*|action|trailer|quiet|restrain\w*|subtle|silence|reduce)\b/i.test(intent))active.add(t.id);
      tension+=w;
    }else if(/ominous|suspense|dread|fear|unease/i.test(intent))tension+=w*.7;
  }
  return {active,eerie:eerie/Math.max(total,.01),mystery:mystery/Math.max(total,.01),reflection:reflection/Math.max(total,.01),tension:tension/Math.max(total,.01)};
}
const intensity:Record<ProductionBrief["beats"][number]["purpose"],number>={hook:.45,context:.35,introduction:.4,development:.5,escalation:.72,revelation:.3,explanation:.32,aftermath:.38,resolution:.3,unresolved:.25};
export function narrativePassages(brief:ProductionBrief,timeline:StudioTimeline){
  return timeline.beats.map(t=>{
    const beat=brief.beats.find(b=>b.id===t.id);if(!beat)throw new Error(`Missing narrative beat ${t.id}`);
    const quiet=/\b(silence|quiet|reduce|restrain|subtle)\b/i.test(beat.audioIntent??"");
    return {...t,purpose:beat.purpose,intensity:quiet?Math.min(.28,intensity[beat.purpose]):intensity[beat.purpose]};
  });
}
// Six-second separation compares phrases, independent of absolute RMS.
// Stop rewarding movement once it reaches the approved reference range.
export function developmentPenalty(bins:MusicAnalysis["bins"]){
  if(bins.length<5 || bins.some(b=>!b.chroma || b.attacks===undefined))return 0;
  let pitch=0, texture=0, attacks=0, flux=0;
  for(const [i,b] of bins.entries()){
    attacks+=b.attacks!;
    flux+=b.flux;
    const prior=bins[i-3];
    if(!prior)continue;
    pitch+=b.chroma!.reduce((sum,value,k)=>sum+Math.abs(value-prior.chroma![k]!),0)/2;
    texture+=Math.abs(b.lowBand-prior.lowBand);
  }
  pitch/=bins.length-3;
  texture/=bins.length-3;
  attacks/=2*bins.length;
  flux/=bins.length;
  const still=110*Math.max(0,.145-pitch)+120*Math.max(0,.09-texture)
    +35*Math.max(0,.11-attacks)+180*Math.max(0,.12-flux);
  return Math.min(22,still)+Math.min(10,8*Math.max(0,attacks-.55));
}
export function planSoundtrack(analysis:MusicAnalysis,brief:ProductionBrief,timeline:StudioTimeline,narration:StudioNarration,options:{lockStart?:number}={}):SoundtrackPlan{
  const duration=narration.duration,passages=narrativePassages(brief,timeline);
  let loop:SoundtrackPlan["loop"];
  if(analysis.duration+.03<duration){
    const usable=analysis.bins.filter(b=>b.rmsDb>-48);
    const start=usable[0]?.time??0,end=Math.min(analysis.duration,(usable.at(-1)?.time??0)+2),length=end-start;
    if(length<6)throw new Error("Track has no sufficiently long usable section for a smooth music repeat");
    const crossfade=Math.min(2,length*.15);
    loop={start,end,crossfade,repetitions:Math.ceil((duration-crossfade)/(length-crossfade))};
  }
  const maxStart=Math.max(0,analysis.duration-duration);
  if(options.lockStart!==undefined&&(options.lockStart<0||options.lockStart>maxStart+.03))throw new Error("Requested music interval is unavailable");
  const candidates=options.lockStart!==undefined?[options.lockStart]:loop?[loop.start]:Array.from({length:Math.floor(maxStart/2)+1},(_,i)=>i*2);
  const profile=storyProfile(brief,timeline);
  let best={start:0,score:-Infinity,development:0};
  for(const start of candidates){
    const bins=analysis.bins.filter(b=>b.time>=start&&b.time<start+duration);
    if(!bins.length)continue;
    const dbs=bins.map(b=>b.rmsDb),mean=dbs.reduce((a,b)=>a+b,0)/bins.length;
    const spread=Math.max(6,Math.max(...dbs)-Math.min(...dbs));
    let cost=0;
    for(const bin of bins){
      const time=bin.time-start,passage=passages.find(p=>time>=p.start&&time<p.end)??passages.at(-1)!;
      const energy=clamp(.45+(bin.rmsDb-mean)/spread,0,1);
      // Allow controlled spectral motion in active passages without relaxing speech protection.
      const active=profile.active.has(passage.id);
      cost+=(energy-passage.intensity)**2+(active?Math.abs(bin.flux-.025)*.65:bin.flux*2)+bin.voiceBand*.10+(bin.rmsDb<-55?.8:0);
    }
    const transitions=analysis.transitions.filter(t=>t.time>start+2&&t.time<start+duration-2);
    const abrupt=transitions.reduce((sum,t)=>sum+Math.max(0,Math.abs(t.deltaDb)-7)*.025,0);
    // Avoid naturally fading-out source endings before the final spoken words.
    const ending=bins.filter(b=>b.time>=Math.min(analysis.duration,start+duration)-3);
    const earlySilence=ending.some(b=>b.rmsDb<-48)?8:0;
    // Penalize sustained fast pulses and large swings that an RMS match hides.
    const fast=analysis.rhythm.filter(r=>r.start>=start&&r.start<start+duration&&r.bpm!==null&&r.bpm>=105&&r.confidence>.4);
    const pulse=fast.reduce((sum,r)=>sum+r.confidence*(profile.active.has(passages.find(p=>p.start<=r.start-start&&p.end>r.start-start)?.id??"")?1:4),0);
    const swing=dbs.reduce((sum,db)=>sum+Math.max(0,Math.abs(db-mean)-5)**2,0)/bins.length;
    const development=developmentPenalty(bins);
    const score=100*(1-cost/bins.length-abrupt)-earlySilence-(bins[0]!.rmsDb<-48?8:0)-(loop?8:0)-Math.min(10,pulse)-Math.min(15,swing)-development;
    if(score>best.score)best={start,score,development};
  }
  if(!Number.isFinite(best.score))throw new Error("No usable continuous music section");
  // One broad contour per passage; suppress small adjacent changes instead of sentence pumping.
  // Entry is a short amplitude fade, not a multi-second ramp out of near-silence.
  // The hook uses the same bounded ordinary level as all following passages.
  let previous=clamp(((passages[0]?.intensity??.45)-.5)*15,-4,4);
  const envelope:AudioPoint[]=[{time:0,db:previous,reason:"Establish the ordinary atmospheric bed immediately through a short amplitude fade"}];
  for(let i=1;i<passages.length;i++){
    const p=passages[i]!,prior=passages[i-1]!;
    const next=clamp((p.intensity-.5)*15,-4,4);
    if(Math.abs(next-previous)<1.5)continue;
    const transition=clamp(Math.min(p.end-p.start,prior.end-prior.start)*.28,.6,2.5);
    const pause=narration.words.slice(1).map((word,j)=>({start:narration.words[j]!.end,end:word.start})).find(gap=>gap.end-gap.start>=.3&&Math.abs((gap.start+gap.end)/2-p.start)<.6);
    const center=pause?(pause.start+pause.end)/2:p.start;
    const start=Math.max(envelope.at(-1)!.time,center-transition);
    envelope.push({time:start,db:previous,reason:`Bridge into ${p.purpose}${pause?" around a measured narration pause":""}`},{time:Math.min(p.end-.05,center+transition),db:next,reason:`${p.id}: ${p.purpose}; sustained narrative contour`});
    previous=next;
  }
  const lastWord=narration.words.at(-1);
  // Fade amplitude, not tens of decibels across the concluding sentence. The
  // final word remains supported, with no added tail or altered narration time.
  const fadeStart=Math.max(0,duration-clamp(duration-(lastWord?.start??duration-1.2),.35,1.2));
  const trimmed=envelope.filter(p=>p.time<fadeStart);
  trimmed.push({time:fadeStart,db:previous,reason:"Keep the final phrase supported; begin the short amplitude fade"},{time:duration,db:previous,reason:"Amplitude fade reaches silence exactly at the existing ending"});
  return {version:"studio-soundtrack-1",trackSha256:analysis.sourceSha256,sourceStart:best.start,duration,score:best.score,loop,entryFade:{start:0,end:Math.min(.3,duration*.1),curve:"qsin"},endingFade:{start:fadeStart,end:duration,curve:"qsin"},
    envelope:trimmed.filter((p,i,a)=>i===a.length-1||p.time<a[i+1]!.time),passages,
    reasons:[loop?"One soundtrack with planned overlapping crossfades only because the story exceeds its usable duration":"One uninterrupted track excerpt; no forced tempo, switch, stinger or invented ambience","Measured energy trajectory fitted to brief purposes across complete passages","Voice-band energy and onset activity penalize potentially distracting sections","Phrase movement and attack density penalty: "+best.development.toFixed(2)],
    warnings:["Ranking estimates underscore suitability; it cannot establish emotion, instrumentation or audible artistic quality"]};
}
export function rankSoundtracks(tracks:MusicTrack[],brief:ProductionBrief,timeline:StudioTimeline,narration:StudioNarration,recentTrackHashes:readonly string[]=[]){
  const direction=[brief.direction.music,...brief.beats.flatMap(b=>[b.audioIntent,b.emotion])].join(". ");
  const theme=[brief.story.title,brief.story.background,direction].join(". ")
    .split(/[.;,!?]/).filter(s=>!/\b(no|avoid|without|not|never|exclude)\b/i.test(s)).join(" ");
  const ritual=/\b(ritual\w*|occult|pagan|ceremonial|cult rites|folk horror)\b/i.test(theme);
  const paranormal=/\b(supernatural|paranormal|haunt\w*|ghost\w*|apparition\w*|poltergeist\w*|unexplained|folklore|demonic)\b/i.test(theme);
  const dread=/\b(psychological dread|oppressive|slow(?:ly)? (?:building |developing )?(?:unease|dread)|creeping dread|claustrophobic)\b/i.test(theme);
  const disturbing=/\b(disturbing|distress\w*|horrific|gruesome|terrifying|macabre|torture|mutilat\w*)\b/i.test(theme);
  const specialist=ritual?"ritual":paranormal?"supernatural":dread?"dread":disturbing?"disturbing":undefined;
  return tracks.map(track=>{
    try{
      if(track.category&&["ritual","supernatural","disturbing","dread"].includes(track.category)&&track.category!==specialist)
        throw Error("Requires a matching narrative theme: "+track.category);
      const plan=planSoundtrack(track.analysis,brief,timeline,narration);
      const {reflection,tension,mystery,eerie}=storyProfile(brief,timeline);
      // Editorial preferences, independent of measured passage dynamics.
      const treatments:Record<string,[string,number]>={
        "Dark Walk":["dissonant unease",4*tension-3*reflection],
        "Intervention (No Piano Melody)":["restrained investigation",3*mystery-2*eerie],
        "Undertow":["somber ebb",32*reflection-20*tension-5*mystery-9],
        "The Long Dark":["melancholy stillness",34*reflection-22*tension-4*mystery-10],
        "Unseen Horrors":["light uncanny mystery",24*eerie+6*mystery-14*reflection-10*tension-12]
      };
      const affinity={investigation:.65,ritual:1,supernatural:1,disturbing:1,dread:1,suspense:(tension+mystery)/2,tension,mystery,reflection};
      const [treatment,weight]=track.category?[track.category,32*affinity[track.category]-10] as const:treatments[track.license.title]??["unclassified",0];
      const fit=track.category&&track.category===specialist?30:clamp(weight,-20,14);
      plan.score+=fit;
      plan.reasons.push("Story fit "+fit.toFixed(2)+" points; editorial treatment "+treatment+"; weighted "+JSON.stringify({reflection,tension,mystery,eerie}));
      const usagePenalty=track.category?0:Math.min(2,recentTrackHashes.slice(-5).filter(hash=>hash===track.analysis.sourceSha256).length*.5);
      plan.score-=usagePenalty;
      if(usagePenalty)plan.reasons.push(`Recent use breaks close suitability ties (${usagePenalty.toFixed(1)} point penalty); no forced track rotation`);
      return {track,plan,error:undefined};
    }
    catch(error){return {track,plan:undefined,error:error instanceof Error?error.message:String(error)};}
  }).sort((a,b)=>(b.plan?.score??-Infinity)-(a.plan?.score??-Infinity)||a.track.analysis.sourceSha256.localeCompare(b.track.analysis.sourceSha256));
}




