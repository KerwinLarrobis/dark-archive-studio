import {layerBoxAt} from "./camera-path.js";
import {viewSeconds} from "./timing.js";
import type {EditorialGraphic,ImageShot,StudioNarration,StudioTimeline,VisualAnalysis} from "@dark-archive/shared";
import {readingSeconds,isPrinted} from "./editorial.js";

const clean=(text:string)=>text.toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");

// Only accent an authored phrase heard in full. The timing is relative to
// the graphic so subrange previews and the full export use the same event.
export function spokenAccent(g:EditorialGraphic,n:Pick<StudioNarration,"words">,phrases:string[]){
  const tokens=g.text.trim().split(/\s+/);
  const words=n.words.filter(w=>w.start>=g.start-.035&&w.start<g.end-.035);
  if(tokens.length!==words.length||words.some((w,i)=>clean(w.text)!==clean(tokens[i]!)))return;
  const target=words.at(-1);
  if(!target||clean(target.text).length<3||/^(this|that|them|were|have|from|their|there|with|into|what|they|away)$/.test(clean(target.text)))return;
  const suffix=phrases.some(p=>{
    const span=p.trim().split(/\s+/);
    return span.length<=words.length&&span.every((w,i)=>clean(w)===clean(words[words.length-span.length+i]!.text));
  });
  const offsetMs=Math.round(1000*(target.start-g.start));
  const room=Math.round(1000*(g.end-target.start))-(g.exitMs??300);
  if(!suffix||offsetMs<400||room<230)return;
  return {wordIndex:tokens.length-1,offsetMs,riseMs:Math.min(145,Math.round(room*.45))};
}

export function chooseHandoff(previous:ImageShot,next:ImageShot,record:VisualAnalysis,fps:number,
  graphic?:EditorialGraphic):NonNullable<ImageShot["handoff"]>{
  const cut=(reason:string)=>({kind:"cut" as const,frames:0,reason});
  const prior=previous.composition!,scene=next.composition!;
  const length=next.endFrame-next.startFrame,last=previous.endFrame-previous.startFrame;
  const primary=scene.layers.find(l=>l.role==="primary")!.animation!;
  const visible=prior.layers.filter(l=>l.animation&&l.animation.enter+l.animation.fadeIn<last&&l.animation.exit>last-1);
  if(visible.some(l=>l.assetId===next.assetId))
    return {kind:"continue",frames:0,reason:"Keep the reached framing of the visible subject."};
  if(primary.enter||primary.fadeIn||scene.focus)return cut("Keep the timed entrance or localized camera move independent.");
  const type=graphic&&visible.length===0;
  const stop=Math.min(length,primary.exit-primary.fadeOut,...scene.layers.filter(l=>l.animation!.enter>0).map(l=>l.animation!.enter));
  const reserve=Math.ceil(fps*(record.sharedPhotos?viewSeconds(record):readingSeconds(record)));
  const budget=Math.min(stop-reserve,Math.floor(stop*.25),Math.floor(last*.25));
  if(budget<Math.ceil(fps*.2))return cut("Insufficient settled exposure before the next cue.");
  if(type){
    const time=Math.min(.56,(graphic.end-graphic.start)*.28,isPrinted(record)?.42:.52);
    return {kind:"type-reveal",frames:Math.min(budget,Math.round(time*fps)),reason:"Ease from the empty type background into the first spoken clause."};
  }
  if(visible.some(l=>l.animation!.exit-l.animation!.fadeOut<last||last-l.animation!.enter-l.animation!.fadeIn<fps*.45))
    return cut("Avoid doubling or interrupting an outgoing layer fade.");
  const related=previous.beatId===next.beatId;
  // Bridge a large change of print scale within the same opening thought.
  // Reserve the full reading budget even when the incoming source is print.
  if(related&&prior.treatment==="hero"&&visible.length===1&&scene.layers.length===1&&
     scene.editorial?.energy!=="active"&&budget>=Math.ceil(.3*fps)){
    const a=layerBoxAt(visible[0]!.animation!.keys,last-1),b=primary.keys[0]!.box;
    const ratio=b.width*b.height/(a.width*a.height);
    if(ratio>1.65||ratio<.6)return {kind:"dissolve",frames:Math.min(budget,Math.round(.42*fps)),
      reason:"Bridge a large change in photographic scale within the opening passage."};
  }
  const quiet=scene.editorial?.intent==="reflect"||next.purpose==="aftermath";
  if(!quiet&&(!related||scene.editorial?.energy==="active"||isPrinted(record)||prior.focus))
    return cut("New subject, reading view or active change of direction.");
  const moving=scene.editorial?.movement!=="hold"&&prior.editorial?.movement!=="hold";
  const frames=Math.min(budget,Math.round(fps*(moving?.24:quiet?.30:.34)));
  return {kind:"dissolve",frames,reason:quiet?"Allow the reflective passage to settle.":"Connect complementary evidence within one passage."};
}

export function planHandoffs(t:StudioTimeline,records:VisualAnalysis[],n:Pick<StudioNarration,"words">){
  let lastAccent=-Infinity;
  for(const [i,next] of t.shots.entries()){
    const prev=t.shots[i-1];
    if(prev?.kind!=="image"||!prev.composition||next.kind!=="image"||!next.composition)continue;
    const record=records.find(r=>r.assetId===next.assetId);
    if(!record)continue;
    const g=t.editorialGraphics?.find(g=>g.kind==="emphasis"&&Math.round(g.end*t.fps)===next.startFrame);
    // Legacy saved observations predate the independent panel and layer pass.
    if(!g&&record.sharedPhotos===undefined)continue;
    const choice=chooseHandoff(prev,next,record,t.fps,g);
    if(record.sharedPhotos===undefined&&choice.kind!=="type-reveal")continue;
    next.handoff=choice;
    next.composition.transitionIn=choice.frames;
    if(g&&choice.kind==="type-reveal"){
      g.exitMs=Math.min(290,Math.round(choice.frames*500/t.fps));
      const cue=t.captions.find(c=>c.text===g.text&&Math.abs(c.start-g.start)<.04);
      if(cue&&g.start-lastAccent>30&&prev.purpose!=="resolution"){
        const accent=spokenAccent(g,n,cue.emphasis??[]);
        if(accent){g.accent=accent;lastAccent=g.start;}
      }
    }
  }
}

