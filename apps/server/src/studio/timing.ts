import {layerBoxAt} from "./camera-path.js";
import type {StudioTimeline,VisualAnalysis,MediaLayer,Region} from "@dark-archive/shared";
import {isPrinted,physicalForm,readingSeconds} from "./editorial.js";

export function titleSeconds(title:string,lines:number,pages=1){
  const words=title.split(/\s+/);
  const difficult=words.filter(w=>w.length>=10||/\d/.test(w)).length;
  return pages*(.42+.20+Math.max(2.5,words.length/pages*.39+Math.max(0,lines/pages-2)*.25+difficult*.22));
}
export function viewSeconds(r:VisualAnalysis,layered=false){
  const detail=isPrinted(r)||["diagram","memorial","map"].includes(physicalForm(r));
  return Math.max(readingSeconds(r),detail?2.4:2)+(layered?.25:0);
}
// Distinguish fitted drift from a new reading position, in canvas units.
export const continuityPolicy={preferredTitle:3.4-.12,opening:1.5,openingTarget:1.8,arrival:1.5,major:.13,rapid:1.5,run:4,closing:2.5};
const distance=(a:Region,b:Region)=>Math.max(Math.abs(a.x-b.x),Math.abs(a.y-b.y),
  Math.abs(a.width-b.width),Math.abs(a.height-b.height));
export function readingWindow(layer:MediaLayer,frames:number,transition:number,fps:number,above:MediaLayer[]=[]){
  const a=layer.animation!;
  // The renderer uses a one-frame alpha ramp for delayed zero-fade layers.
  const start=Math.max(0,a.enter+Math.max(a.enter>0?1:0,a.fadeIn),transition),stop=Math.min(frames,a.exit-a.fadeOut);
  const arrivals:number[]=[];
  let anchor=a.keys[0]!;
  for(const [i,k] of a.keys.entries()){
    if(!i||k.frame<=a.enter){anchor=k;continue;}
    const prev=a.keys[i-1]!;
    const travel=distance(anchor.box,k.box);
    const entrance=prev.frame===a.enter&&a.enter>0&&k.frame-a.enter<=fps*1.15&&distance(prev.box,k.box)>.035;
    const speed=distance(prev.box,k.box)*fps/Math.max(1,k.frame-prev.frame);
    if(entrance||travel>=continuityPolicy.major&&speed>.10){
      if(prev.frame<stop&&k.frame>start)arrivals.push(k.frame);
      anchor=k;
    }
  }
  const arrival=arrivals.at(-1);
  let readable=Math.max(start,arrival??start),end=stop;
  // Use the longest continuous interval with the majority of the print visible.
  if(above.length){
    let since=readable;
    end=readable;
    for(let f=readable;f<stop;f++){
      const b=layerBoxAt(a.keys,f);
      if(above.some(other=>{
        const path=other.animation;
        if(!path||f<path.enter+path.fadeIn/2||f>=path.exit-path.fadeOut/2)return false;
        const c=layerBoxAt(path.keys,f);
        const width=Math.max(0,Math.min(b.x+b.width,c.x+c.width)-Math.max(b.x,c.x));
        const height=Math.max(0,Math.min(b.y+b.height,c.y+c.height)-Math.max(b.y,c.y));
        return width*height>=.5*b.width*b.height;
      }))since=f+1;
      if(f+1-since>end-readable){readable=since;end=f+1;}
    }
  }
  return {start,stop,end,arrival,arrivals,readable,seconds:Math.max(0,end-readable)/fps};
}

export function timingReview(t:StudioTimeline,records:VisualAnalysis[]){
  const titles=t.editorialGraphics?.filter(g=>g.kind==="title")??[];
  const pages=new Set(titles.map(g=>g.start)).size;
  const required=titles.length?titleSeconds(titles.map(g=>g.text).join(" "),titles.length,pages)/pages:0;
  const settled=titles.map(g=>g.end-g.start-Math.max(.1,g.entrance??.45)-.2);
  const shortTitle=Boolean(t.opening&&!titles.length)||settled.some(seconds=>seconds+.001<required-.62);
  const heading=t.editorialGraphics?.filter(g=>["title","hook","subtitle"].includes(g.kind)&&g.start<=(t.opening?.end??0))??[];
  const titleExit=Math.ceil(Math.max(t.opening?.end??0,...heading.map(g=>g.end))*t.fps-1e-6);
  let independent:number|undefined;
  const exceptions:string[]=[],unreadable:string[]=[];
  const windows: {shot:string;asset:string;role:string;start:number;stop:number;arrival?:number;seconds:number;minimum:number}[]=[];
  const rushed:string[]=[],advisories:string[]=[];
  let rapid=0,clusters=0,run=0,plain=0;
  const movements=new Set<string>();
  for(const [index,s] of t.shots.entries()){
    if(s.kind!=="image"||!s.composition){rapid=run=plain=0;continue;}
    const scene=s.composition,frames=s.endFrame-s.startFrame;
    const prev=t.shots[index-1],next=t.shots[index+1];
    const move=scene.editorial?.movement??s.motion;
    movements.add(move);
    const simple=scene.layers.length===1&&!scene.focus&&scene.treatment==="photograph";
    run=!simple?0:prev?.kind==="image"&&(prev.composition?.editorial?.movement??prev.motion)===move?run+1:1;
    plain=simple?plain+frames/t.fps:0;
    if(run===continuityPolicy.run)advisories.push(s.id+" repeats the same camera treatment four times.");
    if(plain>=20&&plain-frames/t.fps<20)advisories.push(s.id+" reaches twenty seconds without a change of photographic composition.");
    rapid=frames/t.fps<continuityPolicy.rapid?rapid+1:0;
    if(rapid===3){
      clusters++;
      const urgent=t.shots.slice(index-2,index+1).every(x=>x.kind==="image"&&x.composition?.editorial?.energy==="active");
      (urgent?advisories:unreadable).push(s.id+" ends three rapid cuts."+(urgent?" Urgent narration.":" Consolidate the passage."));
    }
    for(const [i,l] of scene.layers.entries()){
      const a=l.animation,r=records.find(x=>x.assetId===l.assetId);
      if(!a)continue;
      if(l.role==="context"&&a.enter===0&&a.exit===a.fadeOut)continue;
      const w=readingWindow(l,frames,scene.transitionIn,t.fps,scene.layers.slice(i+1));
      const settled=w.end-w.readable;
      if(a.enter+a.fadeIn>=w.stop||a.exit>frames&&a.exit-a.fadeOut<frames)
        unreadable.push(s.id+" interrupts a layer fade.");

      const minimum=Math.max(r?viewSeconds(r,scene.layers.length>1):2,next?0:continuityPolicy.closing);
      windows.push({shot:s.id,asset:l.assetId,role:l.role,start:w.readable,stop:w.end,arrival:w.arrival,seconds:w.seconds,minimum});
      const following=next?.kind==="image"?next.composition:undefined;
      let extended=0;
      const carried=w.end===frames&&next&&following&&!following.transitionIn&&following.layers.some((other,j)=>{
        const path=other.animation;
        if(other.assetId!==l.assetId||!path||path.enter||path.fadeIn||
          distance(path.keys[0]!.box,layerBoxAt(a.keys,frames-1))>=.025)return false;
        const continuation=readingWindow(other,next.endFrame-next.startFrame,0,t.fps,following.layers.slice(j+1));
        if(continuation.readable!==0)return false;
        extended=continuation.seconds;
        return extended+w.seconds>=continuityPolicy.arrival;
      });
      if(!index&&titleExit&&l.role!=="context"&&w.end>titleExit){
        // The headline competes for attention even when laid out beside the print.
        // Require a continuous interval after both the heading and motion clear.
        const free=Math.max(0,w.end-Math.max(titleExit,w.readable))/t.fps;
        independent=Math.max(independent??0,free+extended);
      }
      if(a.enter>0&&!carried&&w.arrival===undefined&&w.seconds+1/t.fps<continuityPolicy.arrival)
        unreadable.push(s.id+" introduces "+l.role+" too late for a readable reveal.");
      if(w.arrival!==undefined&&!carried&&w.seconds+1/t.fps<continuityPolicy.arrival){
        rushed.push(s.id);
        unreadable.push(s.id+" cuts "+w.seconds.toFixed(2)+"s after the "+l.role+" moved into place.");
      }
      if(w.arrivals.some((end,i)=>i>0&&end-w.arrivals[i-1]!<t.fps*.5))
        advisories.push(s.id+" has successive large moves. Check for a continuous sweep.");
      if(w.arrival===undefined&&settled/t.fps<1&&(settled/t.fps<.5||scene.editorial?.energy!=="active"&&
         !t.editorialGraphics?.some(g=>g.kind==="emphasis"&&g.start*t.fps>=s.startFrame&&g.start*t.fps<s.endFrame))&&
         !carried&&!(prev?.kind==="image"&&!w.readable&&prev.composition?.layers.some(x=>x.assetId===l.assetId&&
           x.animation&&x.animation.exit-x.animation.fadeOut>=prev.endFrame-prev.startFrame&&
           distance(layerBoxAt(x.animation.keys,prev.endFrame-prev.startFrame-1),a.keys[0]!.box)<.025)))
        unreadable.push(s.id+" "+l.role+" disappears before it can be read. Allow more speech time or simplify the composition.");
      if(w.seconds<minimum){
        const reason=carried?"Framing continues across the cut.":scene.editorial?.energy==="active"?"Active narration.":undefined;
        (reason?exceptions:advisories).push(s.id+" "+l.role+" readable "+w.seconds.toFixed(2)+"s. "+(reason??"Check reading time against the spoken edit."));
      }
    }
  }
  const first=t.shots[0];
  if(titleExit&&first?.kind==="image"&&first.composition&&t.shots.length>1&&
    (independent??0)+1/t.fps<continuityPolicy.opening)
    unreadable.push("Opening photograph has only "+(independent??0).toFixed(2)+"s after the title and camera clear. Move the change to a later spoken cue.");
  for(const g of t.editorialGraphics??[]){
    if(g.kind!=="emphasis")continue;
    const visible=g.end-g.start-(g.entrance??.3)-(g.exitMs??300)/1000;
    if(visible<.12)unreadable.push("Dramatic phrase disappears during animation: "+g.text);
    else if(visible<Math.max(.4,g.text.split(/\s+/).length*.18))advisories.push("Brief spoken accent: "+g.text);
    if(g.start<(t.opening?.end??0))unreadable.push("Dramatic phrase overlaps the opening title.");
  }
  return {titleExit,independent,shortTitle,required,settled,exceptions,unreadable,windows,rushed,advisories,clusters,movements:[...movements]};
}

// Keep the established framing when a late expansion consumes its own
// reading window. A newly arriving layer can fade straight into its landing.
export function simplifyArrivals(t:StudioTimeline,rushed:string[]){
  const candidate=structuredClone(t);
  for(const s of candidate.shots){
    if(s.kind!=="image"||!s.composition||s.composition.focus||s.sourceCrop||!rushed.includes(s.id))continue;
    const frames=s.endFrame-s.startFrame;
    for(const l of s.composition.layers){
      const a=l.animation;
      if(!a)continue;
      const w=readingWindow(l,frames,s.composition.transitionIn,t.fps);
      if(w.arrival===undefined||w.seconds>=continuityPolicy.arrival)continue;
      const i=a.keys.findIndex(k=>k.frame===w.arrival);
      const before=a.keys[i-1]!,land=a.keys[i]!;
      if(a.enter>0&&before.frame===a.enter&&a.fadeIn>0){
        a.keys=[{frame:0,box:land.box},{frame:frames-1,box:a.keys.at(-1)!.box}];
        s.reason+=" Fade directly into the supporting view to preserve reading time.";
      }else if(s.composition.layers.length===1&&i>=2&&before.frame>w.start&&w.arrivals.length===1){
        a.keys=[...a.keys.slice(0,i-1),{frame:frames-1,box:before.box}];
        s.reason+=" Continue the established framing through the cut instead of a late expansion.";
      }
    }
  }
  return candidate;
}


export function assertCinematicTiming(t:StudioTimeline){
  const review=timingReview(t,[]);
  if(review.shortTitle||review.unreadable.length)
    throw Error("Cinematic review failed. "+(review.shortTitle?"Insufficient title exposure. ":"")+review.unreadable.join(" "));
  return review;
}
