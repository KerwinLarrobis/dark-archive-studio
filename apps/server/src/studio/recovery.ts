import type {StudioTimeline, StudioAsset, ProductionBrief, VisualAnalysis, StudioNarration, LayerKeyframe} from "@dark-archive/shared";
import {layerBoxAt} from "./camera-path.js";
import {continuityPolicy, readingWindow, simplifyArrivals, viewSeconds} from "./timing.js";
import {evaluateEdit, presentationRegression} from "./self-review.js";
import {reviewCoverage} from "./coverage.js";
import {planHandoffs} from "./transitions.js";
import {containImage} from "./layout.js";

type Speech = Pick<StudioNarration,"words">;
type Assessment = ReturnType<typeof evaluateEdit>;
type Proposal = {name:string; timeline:StudioTimeline};

function retime(keys:LayerKeyframe[], start:number, oldEnd:number, newEnd:number):LayerKeyframe[] {
  const result = new Map<number,LayerKeyframe>();
  for(const key of keys){
    const frame = key.frame <= start ? key.frame : start+Math.round((key.frame-start)*(newEnd-start)/(oldEnd-start));
    result.set(frame,{frame,box:key.box});
  }
  return [...result.values()];
}

function* timingCandidates(t:StudioTimeline, assessment:Assessment, records:VisualAnalysis[], speech:Speech):Generator<Proposal>{
  const fps=t.fps;
  if(assessment.timing.rushed.length)yield {name:"Simplify a late photographic arrival",timeline:simplifyArrivals(t,assessment.timing.rushed)};
  const openingDefect=assessment.timing.unreadable.some(d=>d.startsWith("Opening photograph"));
  const affected=(id:string)=>assessment.timing.unreadable.some(d=>d.startsWith(id+" "));
  for(const [index,shot] of t.shots.entries()){
    if(shot.kind!=="image"||!shot.composition||shot.composition.focus||shot.sourceCrop||
      !affected(shot.id)&&!(index===0&&openingDefect))continue;
    const scene=shot.composition,frames=shot.endFrame-shot.startFrame;
    const title=index===0?assessment.timing.titleExit:0;
    // An internal hard cut is a shot boundary in editorial terms. Both views
    // need their own reading time even when they share one render shot.
    if(scene.layers.length===2){
      for(const [i,layer] of scene.layers.entries()){
        const a=layer.animation;
        if(!a||a.fadeOut||a.exit>=frames)continue;
        const incoming=scene.layers.findIndex(l=>l!==layer&&l.animation?.enter===a.exit);
        if(incoming<0)continue;
        const other=scene.layers[incoming]!,path=other.animation!,record=records.find(r=>r.assetId===other.assetId);
        const originalRecord=records.find(r=>r.assetId===layer.assetId);
        const window=readingWindow(layer,frames,scene.transitionIn,fps,scene.layers.slice(i+1));
        const earliest=Math.max(title,window.readable)+Math.ceil((index===0?continuityPolicy.openingTarget:originalRecord?viewSeconds(originalRecord):2)*fps);
        const latest=frames-Math.ceil((record?viewSeconds(record):2)*fps)-path.fadeIn;
        const cues=[...new Set(speech.words.map(w=>Math.round(w.start*fps)-shot.startFrame).filter(f=>f>=earliest&&f<=latest&&f!==a.exit))];
        const preferred=cues.filter(f=>t.captions.some(c=>Math.round(c.start*fps)===f+shot.startFrame));
        for(const frame of [...new Set([...preferred,...cues])].slice(0,5)){
          const candidate=structuredClone(t),target=candidate.shots[index]!;
          if(target.kind!=="image")continue;
          const composition=target.composition!,out=composition.layers[i]!.animation!,next=composition.layers[incoming]!.animation!;
          out.exit=frame;
          const old=next.enter;
          next.enter=frame;
          const firstBox=layerBoxAt(path.keys,old);
          next.keys=[{frame:0,box:firstBox},{frame,box:firstBox},...path.keys.filter(k=>k.frame>old).map(k=>({frame:frame+Math.round((k.frame-old)*(frames-1-frame)/Math.max(1,frames-1-old)),box:k.box}))];
          next.keys=next.keys.filter((k,j,all)=>!j||k.frame>all[j-1]!.frame);
          if(composition.editorial)composition.editorial.revealFrame=frame;
          target.reason+=" Redistribute independent photographic exposure at a spoken cue.";
          // Restore the full-print position when the original opening had
          // to retain its smaller title layout. The reading gate accounts
          // for the new landing before the subsequent photographic reveal.
          if(index===0&&scene.treatment==="hero"&&layer.role==="primary"&&a.keys.length===2&&
            JSON.stringify(a.keys[0]!.box)===JSON.stringify(a.keys[1]!.box)){
            const developed=structuredClone(candidate),hero=developed.shots[0]!;
            if(hero.kind==="image"){
              const print=hero.composition!.layers[i]!,start=assessment.timing.titleExit,land=start+Math.round(.8*fps);
              if(land+Math.ceil(continuityPolicy.opening*fps)<=frame&&print.placement.width>print.animation!.keys[0]!.box.width*1.1){
                const from=print.animation!.keys[0]!.box,to=print.placement;
                print.animation!.keys=[{frame:0,box:from},{frame:start,box:from},{frame:land,box:to},{frame:frames-1,box:to}];
                hero.reason+=" Develop the headline composition into its existing full-print reading position.";
                yield {name:"Develop and hold opening photograph until spoken cue "+(frame/fps).toFixed(2),timeline:developed};
              }
            }
          }
          yield {name:"Move internal "+(index===0?"opening ":"")+"reveal to spoken cue "+((frame+shot.startFrame)/fps).toFixed(2),timeline:candidate};
        }
      }
    }
  }
  // Rebalance adjacent single-photo shots around a spoken cue. Hold the reached
  // outgoing position during any extension and retain the incoming path.
  for(const [i,left] of t.shots.entries()){
    const right=t.shots[i+1];
    if(left.kind!=="image"||right?.kind!=="image"||
      left.composition?.layers.length!==1||right.composition?.layers.length!==1||
      left.sourceCrop||right.sourceCrop||left.composition.focus||right.composition.focus||
      !affected(left.id)&&!affected(right.id)&&!(i===0&&openingDefect))continue;
    const a=left.composition.layers[0]!.animation!,b=right.composition.layers[0]!.animation!;
    const leftLength=left.endFrame-left.startFrame,rightLength=right.endFrame-right.startFrame;
    if(a.exit<leftLength||b.exit<rightLength||a.fadeOut||b.fadeOut||a.enter||b.enter||leftLength<2||rightLength<2)continue;
    const leftWindow=readingWindow(left.composition.layers[0]!,leftLength,left.composition.transitionIn,fps);
    const rightRecord=records.find(r=>r.assetId===right.assetId),leftRecord=records.find(r=>r.assetId===left.assetId);
    const minimum=left.startFrame+Math.max(leftWindow.readable,i===0?assessment.timing.titleExit:0)+
      Math.ceil((i===0?continuityPolicy.openingTarget:leftRecord?viewSeconds(leftRecord):2)*fps);
    const maximum=right.endFrame-Math.ceil((rightRecord?viewSeconds(rightRecord):2)*fps)-b.fadeIn;
    const cues=speech.words.map(w=>Math.round(w.start*fps)).filter(f=>f!==left.endFrame&&f>=minimum&&f<=maximum);
    cues.sort((a,b)=>Math.abs(a-left.endFrame)-Math.abs(b-left.endFrame));
    for(const frame of [...new Set(cues)].slice(0,4)){
      const candidate=structuredClone(t),out=candidate.shots[i]!,next=candidate.shots[i+1]!;
      if(out.kind!=="image"||next.kind!=="image")continue;
      out.endFrame=next.startFrame=frame;
      for(const [target,oldLength] of [[out,leftLength],[next,rightLength]] as const){
        const length=target.endFrame-target.startFrame,scene=target.composition!,path=scene.layers[0]!.animation!;
        if(length>oldLength&&target===out){
          path.keys.push({frame:length-1,box:path.keys.at(-1)!.box});
          scene.camera.push({frame:length-1,view:scene.camera.at(-1)!.view});
        }else{
          path.keys=retime(path.keys,0,oldLength-1,length-1);
          scene.camera=scene.camera.map(k=>({...k,frame:Math.round(k.frame*(length-1)/(oldLength-1))})).filter((k,j,all)=>j===0||k.frame>all[j-1]!.frame);
        }
        path.exit+=length-oldLength;
      }
      out.reason+=" Redistribute the passage at an adjacent spoken cue.";
      yield {name:"Rebalance adjoining shots at "+(frame/fps).toFixed(2),timeline:candidate};
    }
  }
  // Rebudget a late movement against the existing shot. Preserve endpoints
  // and localized journeys; compress only the non-localized arrival path.
  for(const [i,shot] of t.shots.entries()){
    if(shot.kind!=="image"||!shot.composition||shot.composition.focus||shot.sourceCrop||
      !assessment.timing.unreadable.some(d=>d.startsWith(shot.id+" ")))continue;
    const frames=shot.endFrame-shot.startFrame;
    for(const [j,layer] of shot.composition.layers.entries()){
      const a=layer.animation;
      if(!a)continue;
      const reading=readingWindow(layer,frames,shot.composition.transitionIn,fps,shot.composition.layers.slice(j+1));
      const target=Math.min(frames,a.exit-a.fadeOut)-Math.ceil(continuityPolicy.arrival*fps);
      if(reading.arrival===undefined||reading.arrival<=target||target<=reading.start+Math.ceil(.3*fps))continue;
      const candidate=structuredClone(t),next=candidate.shots[i]!;
      if(next.kind!=="image")continue;
      const path=next.composition!.layers[j]!.animation!,arrival=reading.arrival;
      path.keys=path.keys.map(k=>({...k,frame:k.frame<=reading.start?k.frame:k.frame<=arrival?
        reading.start+Math.round((k.frame-reading.start)*(target-reading.start)/(arrival-reading.start)):
        target+Math.round((k.frame-arrival)*(frames-1-target)/Math.max(1,frames-1-arrival))}));
      if(path.keys.at(-1)!.frame<frames-1)path.keys.push({frame:frames-1,box:path.keys.at(-1)!.box});
      path.keys=path.keys.filter((k,j,all)=>!j||k.frame>all[j-1]!.frame);
      yield {name:"Complete movement earlier at "+shot.id,timeline:candidate};
    }
  }
  // A prolonged accidental static view can recover the original camera
  // intention using a small, fitted move around its known focal point.
  for(const [i,shot] of t.shots.entries()){
    if(shot.kind!=="image"||shot.sourceCrop||shot.composition?.focus||shot.composition?.layers.length!==1||
      !assessment.defects.includes(shot.beatId+": prolonged static view without a directed hold"))continue;
    const scene=shot.composition,layer=scene.layers[0]!,path=layer.animation,decision=scene.editorial;
    if(!path||!decision||decision.movement==="hold"||path.enter||path.fadeOut||path.keys.length!==2)continue;
    const box=path.keys[0]!.box,record=records.find(r=>r.assetId===layer.assetId);
    if(!record)continue;
    const anchor=decision.focalRegion??(record.faces.length===1?record.faces[0]:undefined);
    const x=anchor?anchor.x+anchor.width/2:.5,y=anchor?anchor.y+anchor.height/2:.5;
    const amount=.065,smaller={x:box.x+box.width*amount*x,y:box.y+box.height*amount*y,width:box.width*(1-amount),height:box.height*(1-amount)};
    const candidate=structuredClone(t),target=candidate.shots[i]!;
    if(target.kind!=="image")continue;
    const keys=target.composition!.layers[0]!.animation!.keys;
    if(decision.movement==="release")keys[1]!.box=smaller;
    else keys[0]!.box=smaller;
    target.reason+=" Restore a measured movement within the existing photographic fit.";
    yield {name:"Restore the planned photographic movement at "+shot.id,timeline:candidate};
  }
  // Keep the spoken anchor and text intact when a graphic spends too much
  // of its actual interval animating. The ordinary reading gate still applies.
  if(assessment.timing.shortTitle){
    const candidate=structuredClone(t);
    for(const g of candidate.editorialGraphics??[])if(g.kind==="title")g.entrance=Math.min(g.entrance??.45,.1);
    yield {name:"Give the opening headline more settled reading time",timeline:candidate};
  }
  if(assessment.timing.unreadable.some(d=>d.startsWith("Dramatic phrase disappears"))){
    const candidate=structuredClone(t);
    for(const g of candidate.editorialGraphics??[]){
      if(g.kind!=="emphasis"||g.accent||!assessment.timing.unreadable.includes("Dramatic phrase disappears during animation: "+g.text))continue;
      g.entrance=Math.min(g.entrance??.3,.1);
      g.exitMs=Math.min(g.exitMs??300,100);
    }
    yield {name:"Shorten dramatic phrase animation at its original speech anchor",timeline:candidate};
  }
  // Preserve reached geometry across the edit, including a supporting photo.
  for(const [i,shot] of t.shots.entries()){
    const prior=t.shots[i-1];
    if(!assessment.continuity.includes(shot.id+": shared image changes framing at boundary.")||shot.kind!=="image"||prior?.kind!=="image"||shot.sourceCrop||shot.composition?.focus)continue;
    const candidate=structuredClone(t),target=candidate.shots[i]!;
    if(target.kind!=="image")continue;
    for(const layer of target.composition?.layers??[]){
      const from=prior.composition?.layers.find(l=>l.assetId===layer.assetId)?.animation,a=layer.animation;
      if(!from||!a||a.enter||a.fadeIn)continue;
      a.keys[0]!.box=layerBoxAt(from.keys,prior.endFrame-prior.startFrame-1);
    }
    yield {name:"Continue reached framing at "+shot.id,timeline:candidate};
  }
}

// Each candidate is checked after final transition planning, with fresh coverage
// and unchanged speech. Strict improvement and a finite budget prevent cycles.
export function recoverEdit(original:StudioTimeline,brief:ProductionBrief,assets:StudioAsset[],records:VisualAnalysis[],speech:Speech,
 validate:(t:StudioTimeline)=>void,compile:(exclude:{beatId:string;assetId:string})=>StudioTimeline){
  let current=original,assessment=evaluateEdit(current,brief,assets,records);
  const attempts:{proposal:string;reason:string;before:string[];after?:string[]}[]=[];
  const seen=new Set<string>();
  const signature=(t:StudioTimeline)=>JSON.stringify([t.shots.map(({reason,...shot})=>shot),t.editorialGraphics]);
  const faultKey=(d:string)=>d.replace(/\d+\.\d+(?=s\b)/g,"seconds");
  const penalty=(a:Assessment)=>a.timing.windows.reduce((sum,w)=>sum+Math.max(0,w.minimum-w.seconds),0)+
    (a.timing.unreadable.some(d=>d.startsWith("Opening photograph"))?Math.max(0,continuityPolicy.opening-(a.timing.independent??0)):0);
  const levels={missing:0,uncertain:1,supporting:2,direct:3};
  seen.add(signature(current));
  for(let round=0;round<4&&assessment.defects.length&&attempts.length<24;round++){
    const before=assessment;
    let best=current,bestAssessment=before;
    const consider=(proposal:string,make:()=>StudioTimeline)=>{
      if(attempts.length>=24)return;
      const entry:{proposal:string;reason:string;before:string[];after?:string[]}={proposal,reason:"",before:before.defects};
      attempts.push(entry);
      try{
        const candidate=make();
        planHandoffs(candidate,records,speech);
        const key=signature(candidate);
        if(seen.has(key))throw Error("Already evaluated");
        seen.add(key);
        validate(candidate);
        const presentation=presentationRegression(current,candidate,true);
        if(presentation)throw Error(presentation);
        candidate.coverage=reviewCoverage(brief,assets,records,candidate);
        const after=evaluateEdit(candidate,brief,assets,records);entry.after=after.defects;
        if(after.defects.length>bestAssessment.defects.length||after.defects.length===bestAssessment.defects.length&&penalty(after)+.001>=penalty(bestAssessment))throw Error("No net reduction in blocking defects or exposure deficit");
        if(before.passages.some((p,i)=>p.subjects.some((s,j)=>{
          const row=after.passages[i]?.subjects[j];
          return !row||levels[row.level]<levels[s.level]||!s.need&&!!row.need||!s.repeatedSeconds&&!!row.repeatedSeconds;
        })))throw Error("Lost subject support or introduced avoidable repetition");
        if(after.returns.some(r=>!before.returns.some(p=>p.beat===r.beat)))throw Error("New avoidable photographic return");
        if(after.longViews.some(id=>!before.longViews.includes(id)))throw Error("New prolonged view");
        if(before.layers.some(l=>l.region&&!after.layers.some(n=>n.asset===l.asset&&n.beat===l.beat&&JSON.stringify(n.region)===JSON.stringify(l.region))))throw Error("Lost a localized photographic view");
        if(before.passages.some((p,i)=>p.protected&&p.lead!==after.passages[i]?.lead))throw Error("Lost directed passage or callback");
        if(before.passages.some((p,i)=>p.lead!==after.passages[i]?.lead&&((after.passages[i]?.match??0)<Math.max(.18,(p.match??0)-.015))))throw Error("Lost semantic support at a changed passage");
        if(before.closing.some(c=>c.closingUse&&!after.closing.some(n=>n.asset===c.asset&&n.closingUse)))throw Error("Lost closing evidence");
        if(after.continuity.some(w=>!before.continuity.includes(w)))throw Error("New continuity warning");
        if(after.defects.some(d=>!before.defects.some(prior=>faultKey(prior)===faultKey(d))))throw Error("Introduced another blocking defect");
        if(after.layers.some(l=>l.conflict))throw Error("Historical capture-period conflict");
        if(before.timing.windows.some(w=>{
          const n=after.timing.windows.find(x=>x.shot===w.shot&&x.asset===w.asset&&x.role===w.role);
          return n&&Math.max(0,n.minimum-n.seconds)>Math.max(0,w.minimum-w.seconds)+1/current.fps;
        }))throw Error("Reduced independent reading time below its budget");
        best=candidate;bestAssessment=after;entry.reason="Improved blocking defects with validated coverage and continuity";
      }catch(error){entry.reason=String(error);}
    };
    for(const proposal of timingCandidates(current,before,records,speech)){
      consider(proposal.name,()=>proposal.timeline);
      if(!bestAssessment.defects.length||attempts.length>=24)break;
    }
    if(bestAssessment.defects.length){
      for(const passage of before.passages){
        if(attempts.length>=24)break;
        if(!passage.lead||passage.protected||!before.defects.some(d=>d.startsWith(passage.beatId+":")||current.shots.some(s=>s.beatId===passage.beatId&&d.startsWith(s.id+" "))))continue;
        const assetId=passage.lead;
        consider("Recompile alternative evidence for "+passage.beatId,()=>compile({beatId:passage.beatId,assetId}));
      }
    }
    if(best===current)break;
    current=best;assessment=bestAssessment;
  }
  return {timeline:current,attempts};
}




// Decoded verification can expose a renderer or composition fault after the
// plan passes. Every proposed alternative is encoded again and must pass the
// same complete verification gate. Essential media and dependency errors
// remain specific blockers.
export function recoverRenderedEdit(t:StudioTimeline,error:unknown,brief:ProductionBrief,assets:StudioAsset[],records:VisualAnalysis[],validate:(t:StudioTimeline)=>void){
  const message=String(error),candidate=structuredClone(t);
  const dissolve=message.match(/Missing or abrupt planned dissolve in (\S+) at \d+/)?.[1];
  const photograph=message.match(/Cannot verify planned photograph in (\S+) at frame \d+/)?.[1];
  const index=candidate.shots.findIndex(s=>s.id===(dissolve??photograph));
  const shot=candidate.shots[index],prior=candidate.shots[index-1],following=candidate.shots[index+1];
  let proposal:string;
  if(dissolve){
    if(shot?.kind!=="image"||prior?.kind!=="image"||shot.handoff?.kind!=="dissolve"||!shot.composition||
      shot.composition.focus||prior.composition?.layers.some(l=>l.assetId===shot.assetId))return;
    shot.handoff={kind:"cut",frames:0,reason:"Decoded dissolve failed verification. Use a motivated change of photographic evidence."};
    shot.composition.transitionIn=0;
    proposal="Replace the rejected dissolve at "+dissolve+" with an intentional verified cut";
  }else if(photograph){
    if(shot?.kind!=="image"||!index||shot.sourceCrop||shot.composition?.focus||shot.composition?.layers.length!==1||
      [prior,following].some(s=>s?.kind==="image"&&s.composition?.layers.some(l=>l.assetId===shot.assetId)))return;
    const record=records.find(r=>r.assetId===shot.assetId),layer=shot.composition.layers[0]!,path=layer.animation;
    if(!record||!path||!path.keys.length)return;
    const boxes=path.keys.map(k=>k.box),x=Math.min(...boxes.map(b=>b.x)),y=Math.min(...boxes.map(b=>b.y));
    const width=Math.max(...boxes.map(b=>b.x+b.width))-x,height=Math.max(...boxes.map(b=>b.y+b.height))-y;
    if(width<=0||height<=0)return;
    const fit=containImage(record,{x:.035,y:.055,width:.93,height:.68},t.width/t.height);
    const scale=Math.min(fit.width/width,fit.height/height),left=fit.x+(fit.width-width*scale)/2,top=fit.y+(fit.height-height*scale)/2;
    path.keys=path.keys.map(k=>({...k,box:{x:left+(k.box.x-x)*scale,y:top+(k.box.y-y)*scale,width:k.box.width*scale,height:k.box.height*scale}}));
    shot.reason+=" Refit the complete photographic path after decoded coverage verification failed.";
    proposal="Refit the verified source at "+photograph+" while retaining its camera trajectory";
  }else if(/Missing rendered frame|Undecodable picture at frame|Export has decoding errors|Export is missing video or audio|Planned lettering disappeared|Graphic remains after its planned exit|Unexpected black frames/.test(message)){
    proposal="Encode the validated edit again after a damaged or incomplete output";
  }else return;
  try{
    validate(candidate);
    if(presentationRegression(t,candidate))return;
    candidate.coverage=reviewCoverage(brief,assets,records,candidate);
    const assessment=evaluateEdit(candidate,brief,assets,records);
    if(assessment.defects.length)return;
    return {timeline:candidate,assessment,proposal};
  }catch{return;}
}
// Repair compiler-generated structural defects before an editorial assessment.
// Each pass is driven by the actual validator failure. Localized detail paths
// are left to the evidence-aware compiler because a generic fit could lose them.
export function validateOrRecoverStructure(original:StudioTimeline,validate:(t:StudioTimeline)=>void){
  let current=original;
  for(let attempt=0;attempt<4;attempt++){
    try{validate(current);return current;}
    catch(error){
      const message=String(error),candidate=structuredClone(current);
      const id=message.match(/ at ([^, (]+)/)?.[1];
      const shot=candidate.shots.find(s=>s.id===id);
      if(shot?.kind!=="image"||!shot.composition||shot.sourceCrop||shot.composition.focus)throw error;
      const scene=shot.composition,frames=shot.endFrame-shot.startFrame;
      if(frames<2)throw error;
      if(/Incomplete independent media path/.test(message)){
        for(const layer of scene.layers){
          const a=layer.animation;
          if(!a?.keys.length)continue;
          const keys=new Map(a.keys.map(k=>[Math.max(0,Math.min(frames-1,Math.round(k.frame))),k.box]));
          if(!keys.has(0))keys.set(0,a.keys[0]!.box);
          if(!keys.has(frames-1))keys.set(frames-1,a.keys.at(-1)!.box);
          a.keys=[...keys.entries()].sort(([a],[b])=>a-b).map(([frame,box])=>({frame,box}));
        }
      }else if(/Missing independent media path/.test(message)&&scene.layers.length===1){
        const layer=scene.layers[0]!;
        layer.animation={enter:0,exit:frames,fadeIn:0,fadeOut:0,keys:scene.camera.map(k=>({frame:k.frame,box:{
          x:(layer.placement.x-k.view.x)/k.view.width,y:(layer.placement.y-k.view.y)/k.view.height,
          width:layer.placement.width/k.view.width,height:layer.placement.height/k.view.height}}))};
      }else if(/No settled layer exposure|Interrupted layer exit/.test(message)){
        let changed=false;
        for(const layer of scene.layers){
          const a=layer.animation;
          if(!a)continue;
          if(a.fadeOut&&a.exit>frames&&a.exit-a.fadeOut<frames){a.exit=frames;changed=true;}
          const room=Math.min(frames,a.exit-a.fadeOut)-a.enter;
          if(room>0&&a.fadeIn>=room){a.fadeIn=Math.max(0,room-1);changed=true;}
        }
        if(!changed)throw error;
      }else if(/Independent layer clips a protected subject|Independent layer subject intersects the caption area/.test(message)&&shot.startFrame>0){
        const boxes=[...new Set(scene.layers.flatMap(l=>l.animation?.keys.map(k=>k.box)??[]))];
        if(!boxes.length)throw error;
        const x=Math.min(...boxes.map(b=>b.x)),y=Math.min(...boxes.map(b=>b.y));
        const width=Math.max(...boxes.map(b=>b.x+b.width))-x,height=Math.max(...boxes.map(b=>b.y+b.height))-y;
        const bottom=scene.captionClearance??.78;
        const scale=Math.min(1,.96/width,(bottom-.04)/height);
        if(!Number.isFinite(scale)||scale<=0)throw error;
        const left=Math.max(.02,Math.min(x,.98-width*scale)),top=Math.max(.02,Math.min(y,bottom-.02-height*scale));
        for(const box of boxes){box.x=left+(box.x-x)*scale;box.y=top+(box.y-y)*scale;box.width*=scale;box.height*=scale;}
      }else throw error;
      shot.reason+=" Autonomous structural correction: "+message;
      current=candidate;
    }
  }
  validate(current);
  return current;
}

