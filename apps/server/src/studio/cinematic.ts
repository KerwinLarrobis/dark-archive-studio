import {continuityPolicy,titleSeconds,viewSeconds} from "./timing.js";
import {closureEvidence} from "./closure.js";
import {reviewCoverage} from "./coverage.js";
import type { EditorialGraphic, ImageShot, LayerKeyframe, MediaLayer, ProductionBrief, Region, StudioAsset, StudioNarration, StudioTimeline, VisualAnalysis } from "@dark-archive/shared";
import {readingSeconds,contribution,storyLink,rankMedia,subjectMatch,chooseTreatment,spokenReveal,revealTreatment,isLikelyIllustration,isPrinted} from "./editorial.js";
import {planHandoffs,spokenAccent} from "./transitions.js";
import {containImage} from "./layout.js";

import {openingTitleLayout,typeLines,captionPresentedByGraphic,textWidth,typeRoles} from "./typography.js";
import {adaptiveOpening,openingHookLines} from "./opening.js";
export {isLikelyIllustration} from "./editorial.js";

const whole:Region={x:0,y:0,width:1,height:1};
const clamp=(n:number,a:number,b:number)=>Math.max(a,Math.min(b,n));
const placement=(record:VisualAnalysis,box:Region,width:number,height:number):Region=>containImage(record,box,width/height);
const project=(r:Region,p:Region):Region=>({x:p.x+r.x*p.width,y:p.y+r.y*p.height,width:r.width*p.width,height:r.height*p.height});
const targetView=(region:Region,zoom:number):Region=>{
  const extent=1/zoom;
  return {x:clamp(region.x+region.width/2-extent*.5,0,1-extent),y:clamp(region.y+region.height/2-extent*.40,0,1-extent),width:extent,height:extent};
};
import {viewAt,layerBoxAt} from "./camera-path.js";
export {viewAt,layerBoxAt};
const facesOf=(record:VisualAnalysis)=>record.regions?.filter(region=>region.kind==="face"&&region.faceScore>.015).map(region=>region.region)??record.faces;
const screenBox=(box:Region,view:Region):Region=>({x:(box.x-view.x)/view.width,y:(box.y-view.y)/view.height,width:box.width/view.width,height:box.height/view.height});
const phraseAnchor=(phrase:string,narration:Pick<StudioNarration,"script"|"words"|"duration">,start=0,end=narration.duration)=>{
  const key=(s:string)=>s.toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
  const target=phrase.split(/\s+/).map(key),words=narration.words.filter(word=>word.start>=start&&word.start<end);
  const index=words.findIndex((_,i)=>target.every((token,j)=>words[i+j]&&key(words[i+j]!.text)===token));
  return index<0?undefined:words[index];
};
const keysFor=(from:Region,to:Region,frames:number):LayerKeyframe[]=>[{frame:0,box:from},{frame:frames-1,box:to}];
const animate=(layer:MediaLayer,keys:LayerKeyframe[],frames:number,enter=0,fadeIn=0,exit=frames+30,fadeOut=0):MediaLayer=>({...layer,rotation:0,surface:layer.surface??"paper",animation:{keys,enter,fadeIn,exit,fadeOut}});

const fitted=(record:VisualAnalysis,box:Region,timeline:StudioTimeline)=>placement(record,box,timeline.width,timeline.height);

const photographKeys=(record:VisualAnalysis,box:Region,frames:number,timeline:StudioTimeline,decision:NonNullable<NonNullable<ImageShot["composition"]>["editorial"]>):LayerKeyframe[]=>{
  const seconds=frames/timeline.fps;
  if(decision.movement==="hold"||seconds<2.4)return keysFor(box,box,frames);
  if(decision.movement==="detail"&&decision.focalRegion){
    const r=decision.focalRegion,scale=Math.min(1.18,record.width/(box.width*timeline.width),record.height/(box.height*timeline.height));
    if(scale<=1.04)return photographKeys(record,box,frames,timeline,{...decision,movement:"approach"});
    const enlarged={x:box.x-box.width*(scale-1)*(r.x+r.width/2),y:box.y-box.height*(scale-1)*(r.y+r.height/2),width:box.width*scale,height:box.height*scale};
    enlarged.x=clamp(enlarged.x,-enlarged.width+.1,.90);enlarged.y=clamp(enlarged.y,-enlarged.height+.1,.70);
    // Keep all detected faces visible; uncertain/unsafe framing retains context.
    if([...facesOf(record),r].some(face=>{const p=project(face,enlarged);return p.x<0||p.y<0||p.x+p.width>1||p.y+p.height>.805;}))return photographKeys(record,box,frames,timeline,{...decision,movement:"approach"});
    return [{frame:0,box},{frame:Math.round(frames*.18),box},{frame:Math.min(Math.round(frames*.73),frames-Math.ceil(continuityPolicy.arrival*timeline.fps)),box:enlarged},{frame:frames-1,box:enlarged}];
  }
  if(decision.movement==="track"){
    const travel=Math.min(.065,Math.max(0,(1-box.width)/2-.02));
    if(travel<.012)return photographKeys(record,box,frames,timeline,{...decision,movement:"approach"});
    return keysFor({...box,x:box.x-travel/2},{...box,x:box.x+travel/2},frames);
  }
  // Both endpoints stay within the fit. Native detail only limits enlargement beyond it.
  const rate=decision.energy==="active"?.018:decision.intent==="reflect"?.009:.014;
  const amount=Math.min(.095,seconds*rate);
  const faces=facesOf(record),anchor=decision.focalRegion??(faces.length===1?faces[0]!:whole);
  const scale=1-amount;
  const smaller={x:box.x+box.width*(1-scale)*(anchor.x+anchor.width/2),y:box.y+box.height*(1-scale)*(anchor.y+anchor.height/2),width:box.width*scale,height:box.height*scale};
  // Approach a supported subject, or release to its surrounding context.
  return decision.movement==="release"?keysFor(box,smaller,frames):keysFor(smaller,box,frames);
};

const composeLayers=(timeline:StudioTimeline,brief:ProductionBrief,narration:Pick<StudioNarration,"script"|"words"|"duration">,assets:StudioAsset[],analysis:VisualAnalysis[],reservations?:Map<string,string>)=>{
  const records=new Map(analysis.map(record=>[record.assetId,record]));
  const graphics:EditorialGraphic[]=[];
  const first=timeline.shots[0],firstBeat=brief.beats[0]!;
  const firstRecord=first?.kind==="image"?records.get(first.assetId):undefined;
  const openingRanks=rankMedia(brief,0,0,assets,analysis).filter(c=>!reservations?.has(c.asset.id)||reservations.get(c.asset.id)===firstBeat.id);
  const lead=openingRanks.find(c=>c.asset.id===firstRecord?.assetId);
  // A supported human perspective can follow a stronger establishing view.
  const separate=lead&&firstBeat.visualSubjects.length===1&&firstBeat.purpose==="hook"&&
    contribution(brief,firstBeat,lead.asset,lead.record)&&first&&
    (first.endFrame-first.startFrame)/timeline.fps>=readingSeconds(lead.record)+3;
  const establish=separate?openingRanks.filter(c=>c.asset.mediaKind==="image"&&
    c.match>lead.match+.035&&!c.reservation&&!isLikelyIllustration(c.record)&&
    !lead.record.nearDuplicates.includes(c.asset.id)).map(c=>{
      const wide=c.record.width/c.record.height>=1.2;
      const titleWords=brief.story.title.toLowerCase().split(/\s+/).filter(w=>w.length>3);
      const printed=(c.record.readableLines??[]).map(l=>l.text).join(" ").toLowerCase();
      const identity=titleWords.some(w=>printed.includes(w));
      return {record:c.record,score:c.score+(wide?.025:0)+(identity?.02:0)};
    }).sort((a,b)=>b.score-a.score)[0]?.record:undefined;
  const hero=firstRecord&&reservations?.get(firstRecord.assetId)===firstBeat.id?firstRecord:establish??(firstRecord&&(!isPrinted(firstRecord)||(lead?.scene??0)>.05)&&!isLikelyIllustration(firstRecord)?firstRecord:openingRanks.find(item=>item.asset.mediaKind==="image"&&!isPrinted(item.record))?.record??firstRecord);
  const firstEmphasis=firstBeat.emphasis.flatMap(phrase=>{const word=phraseAnchor(phrase,narration,0,timeline.beats[0]!.end);return word?[word.start]:[];}).sort((a,b)=>a-b)[0];
  const firstSeconds=first?(first.endFrame-first.startFrame)/timeline.fps:narration.duration;
  const firstReveal=first?.kind==="image"?first.composition?.editorial?.revealFrame:undefined;
  const revealTitleEnd=firstReveal===undefined?Infinity:firstReveal/timeline.fps+(firstSeconds-firstReveal/timeline.fps<1.15?-.15:.3);
  const preferredEnd=Math.max(0,Math.min(firstSeconds-(firstSeconds>=2.4?continuityPolicy.opening:.15),Math.max(2.2,Math.min(4.1,firstEmphasis===undefined?continuityPolicy.preferredTitle:firstEmphasis-.12)),revealTitleEnd));
  const place=brief.story.entities.find(entity=>entity.kind==="place"&&narration.script.toLowerCase().includes(entity.name.toLowerCase().split(" ")[0]!))?.name;
  const date=narration.script.match(/\b(?:1[5-9]\d{2}|20\d{2})\b/)?.[0];
  const tallHeroBox=hero?fitted(hero,{x:.32,y:.035,width:.70,height:.84},timeline):whole;
  const titleColumn={x:.07,y:.14,width:.50,height:.42};
  const faceBehindTitle=hero&&facesOf(hero).some(face=>{const r=project(face,tallHeroBox);return r.x<titleColumn.x+titleColumn.width&&r.x+r.width>titleColumn.x&&r.y<titleColumn.y+titleColumn.height&&r.y+r.height>titleColumn.y;});
  const tallHero=Boolean(hero&&!isPrinted(hero)&&hero.width/hero.height<.8&&Math.min(hero.width,hero.height)>=600&&!faceBehindTitle);
  const colon=brief.story.title.indexOf(":"),title=colon<=0?brief.story.title:brief.story.title.slice(0,colon),subtitle=colon<=0?undefined:brief.story.title.slice(colon+1).trim();
  const width=tallHero?.49:.76,titleY=.155;
  const openingPhoto=hero?fitted(hero,tallHero?{x:.32,y:.035,width:.70,height:.84}:{x:.035,y:.425,width:.93,height:.355},timeline):whole;
  const titleArea={x:.07,y:titleY,width,height:tallHero?.39:Math.max(.20,openingPhoto.y-titleY-(subtitle?.055:.018))};
  const display=openingTitleLayout(title,titleArea,timeline.width,timeline.height);
  const supplied=brief.story.hook;
  const displayHook=supplied?.toLowerCase()!==brief.story.title.toLowerCase()?supplied:undefined;
  const adaptive=hero&&(hero.understanding||displayHook)?adaptiveOpening(brief,hero,timeline.width,timeline.height,displayHook):undefined;
  const side=adaptive?adaptive.layout==="side":tallHero;
  const activeDisplay=adaptive?.display??display,activeArea=adaptive?.area??titleArea;
  const activePhoto=adaptive?.photo??openingPhoto;
  const minimum=titleSeconds(title,activeDisplay.lines.length,activeDisplay.pages);
  const openingEnd=firstRecord?.sharedPhotos===undefined?preferredEnd:Math.min(firstSeconds,Math.max(minimum,preferredEnd));
  if(openingEnd>.6){
    graphics.push({kind:"brand",text:"DARK ARCHIVE",start:0,end:openingEnd,x:.075,y:.06,size:.024,width:.86,entrance:.35});
    if(place||date)graphics.push({kind:"context",text:[date,place].filter(Boolean).join("  /  "),start:0,end:openingEnd,x:.075,y:.104,size:.025,width,entrance:.35});
    activeDisplay.lines.forEach((text,i)=>{const page=Math.floor(i/activeDisplay.capacity);graphics.push({kind:"title",text,start:page*openingEnd/activeDisplay.pages,end:(page+1)*openingEnd/activeDisplay.pages,x:activeArea.x,y:activeArea.y+(i%activeDisplay.capacity)*activeDisplay.step/timeline.height,size:activeDisplay.size/timeline.width,width:activeArea.width,entrance:Math.min(.42,openingEnd/activeDisplay.pages*.22)});});
    if(subtitle){const subY=titleY+((Math.min(activeDisplay.lines.length,activeDisplay.capacity)-1)*activeDisplay.step+activeDisplay.size*.80)/timeline.height+.012;typeLines(subtitle,"subtitle",activeArea.width*timeline.width).forEach((text,i)=>graphics.push({kind:"subtitle",text,start:0,end:openingEnd,x:.075,y:subY+i*.025,size:40/1080,width:activeArea.width,entrance:.45}));}
    if(display.pages>1&&openingEnd/display.pages<1.2)timeline.warnings.push("The title is long for its opening hook; a shorter main title with a subtitle would improve readability.");
    graphics.push({kind:"rule",text:"",start:0,end:openingEnd,x:.075,y:.137,size:.002,width:.12,entrance:.3});
    timeline.opening={end:openingEnd,coverTime:Math.min(1.1,openingEnd*.5),heroAssetId:hero?.assetId,layout:side?"side":"stacked",...(adaptive?{mode:adaptive.mode,reason:adaptive.reason}:{})};
    if(displayHook){
      const lines=adaptive&&activeDisplay.pages===1&&activeDisplay.size>=96
        ?openingHookLines(displayHook,adaptive.hookArea,timeline.width,timeline.height):undefined;
      if(lines)for(const line of lines)graphics.push({...line,kind:"hook",start:0,end:openingEnd,entrance:.38});
      else timeline.warnings.push("The supplied hook cannot fit below this title. Shorten it for the opening graphic.");
    }
  }
  for(const [index,shot]of timeline.shots.entries()){
    if(shot.kind!=="image"||!shot.composition)continue;
    const scene=shot.composition,record=records.get(shot.assetId)!,beat=brief.beats.find(beat=>beat.id===shot.beatId)!,frames=shot.endFrame-shot.startFrame;
    const primary=scene.layers.find(layer=>layer.role==="primary")!;
    const context=scene.layers.find(layer=>layer.role==="context");
    primary.protectedRegions=isPrinted(record)?[]:[...facesOf(record),...(scene.editorial?.focalRegion?[scene.editorial.focalRegion]:[])];
    let layers:MediaLayer[]=[];
    const decision=scene.editorial!,closing=decision.intent==="reflect";
    if(closing){
      const box=fitted(record,record.panelCount!==undefined&&frames>timeline.fps*4?{x:.03,y:.055,width:.94,height:.62}:{x:.06,y:.18,width:.88,height:.43},timeline);
      layers=[animate(primary,photographKeys(record,box,frames,timeline,decision),frames)];scene.treatment="closing";
      graphics.push({kind:"rule",text:"",start:shot.startFrame/timeline.fps,end:shot.endFrame/timeline.fps,x:.08,y:.70,size:.002,width:.10,entrance:.4});
    }else if(isPrinted(record)){
      let primaryKeys=scene.camera.map(key=>({frame:key.frame,box:screenBox(primary.placement,key.view)}));
      if(!scene.focus){
        const box=fitted(record,record.sharedPhotos?{x:.02,y:.065,width:.96,height:.655}:{x:.055,y:.13,width:.89,height:.59},timeline),still=decision.movement==="hold";
        primaryKeys=record.sharedPhotos&&!still?photographKeys(record,box,frames,timeline,decision):keysFor(still?box:{...box,x:box.x+.006,y:box.y+.008,width:box.width*.985,height:box.height*.985},box,frames);
        const timing=timeline.beats.find(t=>t.id===beat.id)!,word=beat.emphasis[0]?phraseAnchor(beat.emphasis[0],narration,timing.start,timing.end):undefined;
        const arrive=word?Math.round(word.start*timeline.fps)-shot.startFrame:0;
        if(!still&&arrive>timeline.fps*.8&&arrive<frames-timeline.fps*.6){
          // When small print cannot be localized, develop the whole document
          // on the spoken phrase. Never invent a detail or crop out its context.
          const scale=Math.min(1.07,.98/box.width,.76/box.height);
          const closer={x:box.x-box.width*(scale-1)/2,y:box.y-box.height*(scale-1)/2,width:box.width*scale,height:box.height*scale};
          const hold=Math.min(frames-2,arrive+Math.round(timeline.fps*.7));
          primaryKeys=[{frame:0,box},{frame:arrive,box:closer},{frame:hold,box:closer},{frame:frames-1,box}];
        }
      }
      layers.unshift(animate(primary,primaryKeys,frames));
      // An explanation is a stable reading composition, not another paper stack.
      if(!scene.focus)scene.treatment="document-journey";
    }else{
      const highResolution=Math.min(record.width,record.height)>=600,portrait=record.width/record.height<.85;
      const box=fitted(record,portrait?{x:.045,y:.05,width:.91,height:.76}:decision.movement==="track"?{x:.07,y:.22,width:.86,height:.52}:{x:.025,y:.22,width:.95,height:.52},timeline);
      const keys=photographKeys(record,box,frames,timeline,decision);
      layers=[animate({...primary,surface:highResolution?"photograph":"paper"},keys,frames)];
      scene.treatment=portrait&&facesOf(record).length?"portrait":"photograph";
    }
    // One spoken-reveal primitive retains the approved loose, staggered spatial
    // balance for either photographs or documents. Each original has its own path.
    if(context&&decision.revealFrame!==undefined){
      const departure=decision.revealFrame,land=Math.min(frames-1,departure+Math.round(timeline.fps*.95));
      const original=layers.find(layer=>layer.role==="primary")!,keys=original.animation!.keys;
      const secondary=records.get(context.assetId)!;
      if(decision.revealTreatment==="cut"){
        // Keep the spoken reveal, but use a clean image cut when a staggered
        // entrance would leave no settling time before the next edit.
        const box=fitted(secondary,secondary.width/secondary.height<.85?{x:.045,y:.05,width:.91,height:.76}:{x:.025,y:.22,width:.95,height:.52},timeline);
        const remaining=frames-departure,develop=photographKeys(secondary,box,remaining,timeline,decision.movement==="detail"?{...decision,movement:"approach",focalRegion:undefined}:decision);
        const incoming=[{frame:0,box:develop[0]!.box},...develop.map(key=>({...key,frame:key.frame+departure}))];
        layers=[animate(original,keys,frames,0,0,departure,0),animate({...context,protectedRegions:facesOf(secondary)},incoming,frames,departure,0)];
        scene.treatment="photograph";
      }else{
      const lead=layerBoxAt(keys,departure),upper=fitted(record,{x:.055,y:.19,width:.69,height:.28},timeline);
      const lower=fitted(secondary,{x:.19,y:.44,width:.76,height:.32},timeline);
      const entry={...lower,x:lower.x+.055,y:lower.y+.025};
      layers=[animate(original,[...keys.filter(key=>key.frame<departure),{frame:departure,box:lead},{frame:land,box:upper},...(land<frames-1?[{frame:frames-1,box:{...upper,x:upper.x-.008}}]:[])],frames),
        animate({...context,protectedRegions:facesOf(secondary)},[{frame:0,box:entry},{frame:departure,box:entry},{frame:Math.min(frames-1,departure+Math.round(timeline.fps*.85)),box:lower},{frame:frames-1,box:{...lower,y:lower.y-.008}}],frames,departure,Math.round(timeline.fps*.38))];
      scene.treatment="archive-pair";
      }
      if(scene.focus)scene.focus.untilFrame=departure;
    }

    if(index===0&&hero&&timeline.opening){
      const end=Math.round(openingEnd*timeline.fps),reveal=Math.max(0,end-Math.round(timeline.fps*.20));
      const heroBox=activePhoto;
      const entry=decision.movement==="hold"?heroBox:{...heroBox,x:heroBox.x+heroBox.width*.021,y:heroBox.y+heroBox.height*.032,width:heroBox.width*.958,height:heroBox.height*.958};
      const liftEnd=reveal+Math.round(.85*timeline.fps);
      const arrival=Math.max(reveal,Math.min(liftEnd,Math.round((firstEmphasis??openingEnd)*timeline.fps)));
      const room=frames-arrival>=Math.ceil((readingSeconds(record)+.65)*timeline.fps);
      if(establish&&room&&hero.width/hero.height>=1.2&&record.width/record.height>=1.2&&!scene.focus&&!context){
        const upper=fitted(hero,{x:.045,y:.115,width:.83,height:.285},timeline);
        const lower=fitted(record,{x:.06,y:.414,width:.90,height:.34},timeline);
        const land=liftEnd,incoming=arrival;
        const settle=incoming+Math.round(.65*timeline.fps);
        const start={...lower,y:lower.y+.025};
        layers=[
          animate({...primary,protectedRegions:facesOf(record)},[{frame:0,box:start},{frame:incoming,box:start},{frame:settle,box:lower},{frame:frames-1,box:{...lower,y:lower.y-.008}}],frames,incoming,Math.round(.45*timeline.fps)),
          animate({assetId:hero.assetId,placement:heroBox,rotation:0,role:"hero",surface:"paper",protectedRegions:facesOf(hero)},
            [{frame:0,box:entry},{frame:reveal,box:heroBox},{frame:land,box:upper},{frame:frames-1,box:{...upper,x:upper.x+.012}}],frames)];
        shot.reason+=" Establish the story with a stronger wide source, then lift it as the title clears and introduce corroborated context on the spoken phrase.";
      }else if(hero.assetId===primary.assetId){
        const land=Math.min(frames-1-Math.round(timeline.fps*.25),Math.max(end+Math.round(timeline.fps*.45),(decision.revealFrame??0)+Math.round(timeline.fps*.95)));
        const original=layers.find(layer=>layer.role==="primary")!;
        const from=layerBoxAt(keysFor(entry,heroBox,reveal+1),reveal),to=layerBoxAt(original.animation!.keys,land);
        const keys=[{frame:0,box:entry},{frame:reveal,box:from},{frame:land,box:to},...original.animation!.keys.filter(key=>key.frame>land)];
        const a=original.animation!;
        layers=layers.map(layer=>layer===original?animate({...original,protectedRegions:facesOf(hero)},decision.movement==="hold"||land-reveal<timeline.fps*.55||a.exit<frames?keysFor(heroBox,heroBox,frames):keys,frames,a.enter,a.fadeIn,a.exit,a.fadeOut):layer);
      }else{
        for(const layer of layers)if(layer.animation&&layer.role!=="context"){layer.animation.enter=Math.max(layer.animation.enter,reveal);layer.animation.fadeIn=Math.round(timeline.fps*.4);}
        layers.push(animate({assetId:hero.assetId,placement:heroBox,rotation:0,role:"hero",surface:"photograph",protectedRegions:facesOf(hero)},keysFor(entry,heroBox,frames),frames,0,0,end,Math.round(timeline.fps*.5)));
      }
      const openingLayer=layers.find(l=>l.assetId===hero.assetId)?.animation;
      if(openingLayer&&openingLayer.enter===0)openingLayer.fadeIn=Math.round(timeline.fps*.10);
      scene.treatment="hero";
    }
    scene.layers=layers;
    const timing=timeline.beats.find(t=>t.id===beat.id)!;
    const cues=timeline.captions.filter(c=>c.start>=timing.start-.02&&c.end<=timing.end+.1);
    const setup=beat.purpose==="context"&&beat.pacing==="measured"&&beat.composition==="auto"&&
      brief.beats[brief.beats.indexOf(beat)+1]?.purpose==="revelation"&&
      timing.end-timing.start<=4&&cues.length===2&&!isPrinted(record)&&!beat.emphasis.length;
    const phrase=setup&&/[.!?]$/.test(cues[1]!.text)?cues[1]!.text.replace(/[.!?]$/,""):
      beat.purpose==="revelation"&&beat.emphasis.length===1?beat.emphasis[0]:undefined;
    if(phrase&&phrase.split(/\s+/).length<=3&&phrase.length<=28&&layers.length===1&&!scene.focus){
      const word=phraseAnchor(phrase,narration,timing.start,timing.end);
      const exactCue=timeline.captions.find(caption=>caption.start>=timing.start-.02&&caption.end<=timing.end+.1&&caption.text.toLowerCase().replace(/[^\p{L}\p{N}]/gu,"")===phrase.toLowerCase().replace(/[^\p{L}\p{N}]/gu,""));
      if(word&&exactCue&&exactCue.start>=shot.startFrame/timeline.fps&&exactCue.end<=shot.endFrame/timeline.fps){
        const frame=Math.round(word.start*timeline.fps)-shot.startFrame;
        const path=layers[0]!.animation!,end=exactCue.end;
        const stop=Math.ceil(end*timeline.fps)-shot.startFrame;
        const bottom=Math.max(...[frame,stop,...path.keys.map(k=>k.frame).filter(f=>f>frame&&f<stop)]
          .map(f=>layerBoxAt(path.keys,f)).map(box=>box.y+box.height));
        const units=textWidth(exactCue.text,"title")/typeRoles.title.size;
        const size=Math.min(.1,.84/units),width=size*units;
        if(bottom<.71&&size>=.065&&frame>=path.enter+path.fadeIn&&stop<=path.exit&&
          Math.abs(word.start-exactCue.start)<.12&&end-word.start>.75&&end-word.start<=2.1&&
          !graphics.some(g=>g.start<end&&g.end>exactCue.start)){
          graphics.push({kind:"emphasis",text:exactCue.text,start:exactCue.start,end,x:(1-width)/2,y:bottom+.025,size,width,entrance:.35});
        }
      }
    }
    // Let a compact, complete utterance carry a reveal after an extended
    // exposure. Keep the original cue and words in both subtitle sidecars.
    if(record.sharedPhotos&&shot.endFrame<timeline.totalFrames&&frames>=timeline.fps*9&&layers.length===1&&!scene.focus&&beat.emphasis.length){
      const cue=cues.find(c=>c.emphasis?.length&&c.text.split(/\s+/).length<=5&&
        c.start*timeline.fps>=shot.startFrame+timeline.fps*4&&c.end*timeline.fps<=shot.endFrame&&
        c.end-c.start>=1.1&&c.end-c.start<=2.4&&/[.!?]$/.test(c.text)&&
        !graphics.some(g=>g.kind!=="rule"&&c.start<g.end&&c.end>g.start));
      if(cue){
        const units=textWidth(cue.text,"title")/typeRoles.title.size;
        const size=Math.min(.098,.87/units),width=size*units;
        const from=Math.round(cue.start*timeline.fps)-shot.startFrame;
        const until=Math.round(cue.end*timeline.fps)-shot.startFrame;
        const end=frames-until<timeline.fps*.4;
        const a=layers[0]!.animation!;
        if(size>=.055&&(end||frames-until>timeline.fps*4)&&from-a.enter>timeline.fps*4){
          if(!end){
            const resumed=structuredClone(layers[0]!);
            resumed.role="context";
            resumed.animation!.enter=until;
            resumed.animation!.fadeIn=Math.round(timeline.fps*.4);
            layers.push(resumed);
          }
          a.exit=from;a.fadeOut=Math.round(timeline.fps*.28);
          graphics.push({kind:"emphasis",text:cue.text,start:cue.start,end:end?shot.endFrame/timeline.fps:cue.end,x:(1-width)/2,y:.43,size,width,entrance:.3});
        }
      }
    }
    shot.reason+=` Independent ${scene.treatment} layers; original media remain intact.`;
  }
  // Let one complete authored sentence ending take over at a natural cut.
  // A longer pause keeps its photograph under the lettering instead.
  if(!graphics.some(g=>g.kind==="emphasis")&&analysis.some(r=>r.sharedPhotos!==undefined)){
    const choices=timeline.captions.flatMap(c=>{
      if(!c.emphasis?.length||!/[.!?]$/.test(c.text)||c.text.split(/\s+/).length>8||
         c.end-c.start<1||c.end-c.start>3||graphics.some(g=>g.kind!=="rule"&&g.start<c.end&&g.end>c.start))return [];
      const shot=timeline.shots.find(s=>s.startFrame<=c.start*timeline.fps&&s.endFrame>=Math.round(c.end*timeline.fps));
      if(shot?.kind!=="image"||!shot.startFrame||
         shot.composition?.layers.length!==1||shot.composition.focus)return [];
      const beat=brief.beats.find(b=>b.id===shot.beatId)!;
      const normalize=(x:string)=>x.toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
      if(!beat.emphasis.some(p=>normalize(c.text).endsWith(normalize(p))&&normalize(p).length>=5))return [];
      const a=shot.composition.layers[0]!.animation!,from=Math.round(c.start*timeline.fps)-shot.startFrame;
      const stop=shot.endFrame/timeline.fps,tail=stop-c.end;
      if((from-a.enter-a.fadeIn)/timeline.fps<Math.max(2.4,readingSeconds(records.get(shot.assetId)!)+.5)||
         tail>1.3||a.exit<shot.endFrame-shot.startFrame)return [];
      const units=textWidth(c.text,"title")/typeRoles.title.size,size=Math.min(.098,.87/units);
      const standalone=tail<.5&&stop-c.start<=3&&!timeline.captions.some(n=>n.start>=c.end&&n.start<stop-.02);
      const bottom=Math.max(...a.keys.map(k=>k.box.y+k.box.height));
      if(size<.048||(!standalone&&bottom>.68))return [];
      return [{a,c,from,stop,size,width:size*units,standalone,bottom,
        score:Number(shot.endFrame===timeline.totalFrames)*4+Number(standalone)*3+Number(["escalation","revelation"].includes(beat.purpose))*2+Number(beat.pacing==="hold")}];
    });
    const best=choices.sort((a,b)=>b.score-a.score)[0];
    if(best){
      const {a,c,from,stop,size,width,standalone,bottom}=best;
      if(standalone){a.exit=from;a.fadeOut=Math.round(timeline.fps*.28);}
      const graphic:EditorialGraphic={kind:"emphasis",text:c.text,start:c.start,end:standalone?Math.max(stop,c.end):c.end,
        x:(1-width)/2,y:standalone?.43:bottom+.025,size,width,entrance:.3};
      graphic.accent=spokenAccent(graphic,narration,c.emphasis??[]);
      graphics.push(graphic);
    }
  }
  timeline.editorialGraphics=graphics;
  timeline.coverGraphics=graphics.filter(graphic=>graphic.start<openingEnd&&graphic.kind!=="emphasis"&&graphic.kind!=="hook").map(graphic=>({...graphic,kind:graphic.kind==="title"?"cover-title":graphic.kind}));
  if(adaptive&&timeline.opening)timeline.opening.captionReplacements=timeline.captions.filter(caption=>caption.end<=openingEnd&&captionPresentedByGraphic(caption,timeline)).map(({start,end,text})=>({start,end,text}));
  timeline.graphics=[];
  timeline.captions=timeline.captions.map(caption=>{
    const beat=brief.beats.find(beat=>{const timing=timeline.beats.find(t=>t.id===beat.id)!;return caption.start>=timing.start-.02&&caption.start<timing.end;});
    return {...caption,treatment:beat&&(beat.purpose==="unresolved"||beat.purpose==="resolution")?"closing":caption.emphasis?.length?"emphasis":"narration"};
  });
};

// Continue visible source images, not whole frames. Fresh-image and dramatic
// cuts retain their existing edit. A redundant dissolve within the same beat
// gives way to the source-image handoff; other dissolves remain unchanged.
export const continueSharedImages=(timeline:StudioTimeline,brief:ProductionBrief,modern=false)=>{
  for(const [index,shot]of timeline.shots.entries()){
    if(shot.kind!=="image"||!shot.composition)continue;
    const scene=shot.composition,frames=shot.endFrame-shot.startFrame,previous=timeline.shots[index-1];
    const primary=scene.layers.find(layer=>layer.role==="primary")!;
    const beat=brief.beats.find(beat=>beat.id===shot.beatId)!,automaticEndingHold=["resolution","unresolved"].includes(shot.purpose)&&beat.pacing==="hold"&&(beat.composition??"auto")==="auto";
    // A full-frame secondary can become the lead of a later revelation.
    // Keep its reached framing until the next spoken change of subject.
    const promoted=previous?.kind==="image"&&previous.composition?.editorial?.revealTreatment==="cut"&&
      previous.composition.editorial.contextAssetId===primary.assetId&&scene.editorial?.revealTreatment==="cut"&&
      (beat.composition??"auto")==="auto"&&!scene.transitionIn;
    if(previous?.kind==="image"&&previous.composition&&!scene.focus&&(modern||previous.beatId===shot.beatId||["context","development","explanation","aftermath"].includes(shot.purpose)||automaticEndingHold||promoted)){
      const last=previous.endFrame-previous.startFrame-1;
      const visible=(layer:MediaLayer)=>layer.animation&&last>=layer.animation.enter+layer.animation.fadeIn&&last<layer.animation.exit-layer.animation.fadeOut;
      const shared=previous.composition.layers.find(layer=>layer.assetId===primary.assetId&&visible(layer));
      if(shared){
        scene.transitionIn=0;
        for(const layer of scene.layers){
          const source=previous.composition.layers.find(item=>item.assetId===layer.assetId&&visible(item));if(!source)continue;
          const seed=layerBoxAt(source.animation!.keys,last),a=layer.animation!,begin=a.enter,travel=begin?Math.round(timeline.fps*.85):Math.min(Math.round(timeline.fps*.85),Math.floor(frames*.25)),join=begin+travel,keys=a.keys;
          layer.surface=source.surface;a.enter=0;a.fadeIn=0;
          if(promoted&&layer===primary&&scene.editorial?.movement==="approach"&&a.exit<frames){
            // Returning to the original approach start would jump backwards.
            // Open out to that wider view over the actual visible interval.
            const wide=keys[0]!.box;
            if(seed.width>wide.width&&a.exit>timeline.fps){
              a.keys=[{frame:0,box:seed},{frame:a.exit-1,box:wide},{frame:frames-1,box:wide}];
              shot.motion="pull";
              scene.editorial.movement="release";
              shot.reason+=" Release from the previous close view until the spoken cut.";
              continue;
            }
          }
          // Reusing the previous endpoint avoids a fast return to the new
          // shot's nominal starting zoom. Preserve authored multi-key paths.
          if(modern&&keys.length===2&&!begin&&a.exit>=frames&&scene.layers.length===1){
            const target=keys[1]!.box;
            const moving=scene.editorial?.movement!=="hold"&&beat.pacing!=="hold"&&
              beat.composition!=="still"&&frames>=timeline.fps*2.4;
            a.keys=keysFor(seed,moving?target:seed,frames);
            continue;
          }
          a.keys=travel<timeline.fps*.45||join>frames-1-Math.round(timeline.fps*.2)?keysFor(seed,seed,frames):[{frame:0,box:seed},...(begin?[{frame:begin,box:seed}]:[]),{frame:join,box:layerBoxAt(keys,join)},...keys.filter(key=>key.frame>join)];
        }
        const outgoing=previous.composition.layers.find(layer=>layer.role==="primary"&&layer.assetId!==primary.assetId&&visible(layer)&&!scene.layers.some(current=>current.assetId===layer.assetId));
        if(outgoing){const box=layerBoxAt(outgoing.animation!.keys,last),fade=Math.min(Math.round(timeline.fps*.35),Math.floor(frames*.15));scene.layers.unshift(animate({...outgoing,role:"context"},keysFor(box,box,frames),frames,0,0,fade,fade));}
        shot.reason+=" A visible photograph continues from its reached framing across the edit.";
      }
    }
    // Apply quiet intervals after the handoff, so a held beat keeps the reached
    // position. Directed preserve/detail/pan journeys retain their paths.
    const pauses=timeline.beats.filter(timing=>{const beat=brief.beats.find(item=>item.id===timing.id)!;return beat.pacing==="hold"&&(beat.composition??"auto")==="auto"&&timing.end*timeline.fps>shot.startFrame&&timing.start*timeline.fps<shot.endFrame;});
    for(const pause of pauses){
      const start=Math.max(0,Math.round(pause.start*timeline.fps)-shot.startFrame);
      const end=Math.min(frames-1,Math.round(pause.end*timeline.fps)-shot.startFrame-1);
      // Pause the composition together, after the incoming layer and its
      // companion have landed. A shorter pause yields to the active reveal.
      const from=scene.layers.reduce((ready,layer)=>{
        const a=layer.animation!;
        if(a.enter>end||a.exit<=start||!a.fadeIn)return ready;
        const landing=a.keys.find(k=>k.frame>a.enter&&k.frame<frames-1);
        return Math.max(ready,a.enter+a.fadeIn,landing?.frame??0);
      },start);
      if(end<=from)continue;
      for(const layer of scene.layers){
        const a=layer.animation!;
        if(from<a.enter||from>=a.exit)continue;
        const held=layerBoxAt(a.keys,from);
        a.keys=[...a.keys.filter(k=>k.frame<from),{frame:from,box:held},{frame:end,box:held},...a.keys.filter(k=>k.frame>end)];
      }
    }
  }
};
// A spoken date can carry the transition into a newly dated passage when
// the only viable photograph is already on screen. Use complete original
// cues, the existing emphasis treatment and the existing layer fades.
const developRepeatedView=(timeline:StudioTimeline,records:VisualAnalysis[])=>{
  const graphics=timeline.editorialGraphics;
  if(!graphics)return;
  for(const row of timeline.coverage??[]){
    if(!row.repeatedSeconds||row.intentionalHold)continue;
    const i=timeline.shots.findIndex(s=>s.beatId===row.beatId);
    const shot=timeline.shots[i],previous=timeline.shots[i-1];
    if(shot?.kind!=="image"||previous?.kind!=="image"||previous.assetId!==shot.assetId||
      !shot.composition||shot.composition.focus||shot.composition.transitionIn||previous.composition?.layers.length!==1)continue;
    const start=shot.startFrame/timeline.fps;
    const cues=timeline.captions.filter(c=>c.start>=start-.02&&c.end<=shot.endFrame/timeline.fps);
    const [day,year]=cues;
    if(!day||!year||Math.abs(day.start-start)>.05||Math.abs(day.end-year.start)>.1||
      !/^(?:on\s+)?(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2},?$/i.test(day.text)||
      !/^(?:1[5-9]|20)\d{2}[,.]?$/.test(year.text)||day.end-day.start<.65||year.end-year.start<.75||
      graphics.some(g=>g.start<year.end&&g.end>day.start))continue;
    const enter=Math.round(year.end*timeline.fps)-shot.startFrame;
    const outgoing=previous.composition.layers[0]!.animation;
    const incoming=shot.composition.layers.find(l=>l.role==="primary")?.animation;
    const record=records.find(r=>r.assetId===shot.assetId);
    const fade=Math.round(timeline.fps*.32);
    // Layer exits may extend beyond the rendered shot for compositor padding.
    if(!outgoing||!incoming||incoming.enter||!record||
      Math.min(shot.endFrame-shot.startFrame,incoming.exit-incoming.fadeOut)-enter-fade<
        timeline.fps*Math.max(1.2,readingSeconds(record))||
      previous.endFrame-previous.startFrame<timeline.fps||
      shot.composition.layers.some(l=>l.role!=="primary"&&(l.animation?.enter??0)<enter+timeline.fps))continue;
    outgoing.exit=previous.endFrame-previous.startFrame;
    outgoing.fadeOut=Math.round(timeline.fps*.24);
    incoming.enter=enter;incoming.fadeIn=fade;
    for(const cue of [day,year]){
      const units=textWidth(cue.text,"title")/typeRoles.title.size;
      const size=Math.min(cue===year?.112:.086,.84/units),width=units*size;
      graphics.push({kind:"emphasis",text:cue.text.replace(/,$/,""),start:cue.start,end:year.end,
        x:(1-width)/2,y:cue===year?.48:.415,size,width,entrance:.3});
    }
    shot.reason+=" The spoken date separates two uses of the same setting before returning on the next clause.";
    row.reason+=" A spoken date separates the two views.";
    if(row.need)row.need.reason="A spoken date breaks up the repeated view. A second perspective could add detail.";
  }
};

// Review flags complement the hard path, crop and caption checks in validateTimeline.
export function continuityWarnings(timeline:StudioTimeline,records:VisualAnalysis[]){
  const warnings:string[]=[];
  for(const [index,shot] of timeline.shots.entries()){
    if(shot.kind!=="image"||!shot.composition)continue;
    const scene=shot.composition,frames=shot.endFrame-shot.startFrame;
    const previous=timeline.shots[index-1],next=timeline.shots[index+1];
    const primary=scene.layers.find(l=>l.role==="primary")?.animation;
    if(primary&&scene.treatment==="photograph"&&scene.layers.length===1&&frames>=timeline.fps*3&&
      scene.editorial?.movement!=="hold"&&primary.keys.every(k=>{
        const first=primary.keys[0]!.box;
        return Math.max(Math.abs(first.x-k.box.x),Math.abs(first.y-k.box.y),Math.abs(first.width-k.box.width))<.001;
      }))warnings.push(shot.id+": planned movement resolves to a static photograph.");
    if(index>=3&&shot.motion!=="still"&&scene.treatment==="photograph"&&!scene.focus&&
      timeline.shots.slice(index-3,index).every(s=>s.kind==="image"&&s.motion===shot.motion&&
        s.composition?.treatment===scene.treatment&&!s.composition.focus&&s.composition.layers.length===scene.layers.length))
      warnings.push(shot.id+": review repeated photographic movement across four shots.");
    if(previous?.kind==="image"&&previous.beatId===shot.beatId&&!scene.transitionIn&&
      previous.assetId!==shot.assetId&&!scene.layers.some(l=>l.assetId===previous.assetId))
      warnings.push(shot.id+": review hard cut within one spoken passage.");
    for(const layer of scene.layers){
      const a=layer.animation,record=records.find(r=>r.assetId===layer.assetId);
      if(!a){warnings.push(shot.id+": missing layer path.");continue;}
      if(!record)continue;
      const settled=a.enter+a.fadeIn,stop=Math.min(frames,a.exit-a.fadeOut);
      const continues=next?.kind==="image"&&next.composition?.layers.some(l=>l.assetId===layer.assetId&&l.animation?.enter===0);
      if(settled>=stop&&a.fadeIn>0)warnings.push(shot.id+": interrupted layer entrance.");
      else if(!continues&&a.enter>=0&&a.exit>=frames&&(record.faces.length>1||isPrinted(record))&&
        stop-settled<readingSeconds(record)*timeline.fps)
        warnings.push(shot.id+": review short reading time for "+layer.role+".");
      if(previous?.kind==="image"&&!scene.transitionIn&&!a.enter&&!a.fadeIn){
        const last=previous.endFrame-previous.startFrame-1;
        const prior=previous.composition?.layers.find(l=>l.assetId===layer.assetId)?.animation;
        if(prior&&last>=prior.enter+prior.fadeIn&&last<prior.exit-prior.fadeOut){
          const from=layerBoxAt(prior.keys,last),to=layerBoxAt(a.keys,0);
          if(Math.max(Math.abs(from.x-to.x),Math.abs(from.y-to.y),Math.abs(from.width-to.width))>.025)
            warnings.push(shot.id+": shared image changes framing at boundary.");
        }
      }
    }
    if(scene.layers.every(l=>l.animation)&&Array.from({length:frames},(_,i)=>i).some(i=>
      (index>0||i>0)&&scene.layers.every(l=>i<l.animation!.enter||i>=l.animation!.exit)&&
      !timeline.editorialGraphics?.some(g=>g.kind==="emphasis"&&Math.round(g.start*timeline.fps)<=shot.startFrame+i&&
        Math.round(g.end*timeline.fps)>shot.startFrame+i)))
      warnings.push(shot.id+": no active photographic layer.");
  }
  return warnings;
}

export const compileCinematicTimeline=(timeline:StudioTimeline,brief:ProductionBrief,narration:Pick<StudioNarration,"script"|"words"|"duration">,assets:StudioAsset[],analysis:VisualAnalysis[],reservations?:Map<string,string>):StudioTimeline=>{
  const result=structuredClone(timeline),records=new Map(analysis.map(r=>[r.assetId,r]));
  const beats=new Map(brief.beats.map(beat=>[beat.id,beat]));
  // Reserve reading time before composing paths. Move a premature cut
  // only within the same beat, leaving the incoming evidence time to settle.
  const [initial,following]=result.shots;
  if(initial?.kind==="image"&&following?.kind==="image"&&initial.beatId===following.beatId&&
     !initial.sourceCrop&&!following.sourceCrop&&records.get(initial.assetId)?.sharedPhotos){
    const floor=Math.max(continuityPolicy.preferredTitle,titleSeconds(brief.story.title,3))+continuityPolicy.openingTarget;
    const latest=following.endFrame/result.fps-viewSeconds(records.get(following.assetId)!)-.4;
    if(initial.endFrame/result.fps<floor&&latest>=floor){
      const cue=result.captions.find(c=>c.start>=floor&&c.start<=Math.min(latest,floor+1.2))??
        narration.words.find(w=>w.start>=floor&&w.start<=latest);
      initial.endFrame=following.startFrame=Math.round((cue?.start??floor)*result.fps);
      initial.reason+=" Opening reserved through frame "+initial.endFrame+" for settled title reading and photographic motion.";
    }
  }
  for(const [i,s] of result.shots.entries()){
    const prev=result.shots[i-1];
    if(s.kind!=="image"||prev?.kind!=="image"||prev.beatId!==s.beatId||s.sourceCrop||prev.sourceCrop||
       beats.get(s.beatId)?.pacing==="hold"||!records.get(s.assetId)?.sharedPhotos)continue;
    const latest=s.endFrame/result.fps-viewSeconds(records.get(s.assetId)!);
    if(s.startFrame/result.fps<=latest)continue;
    const earliest=Math.max(s.startFrame/result.fps-1.2,prev.startFrame/result.fps+viewSeconds(records.get(prev.assetId)!)+.4,
      i===1?Math.max(continuityPolicy.preferredTitle,titleSeconds(brief.story.title,3))+continuityPolicy.openingTarget:0);
    const cue=result.captions.filter(c=>c.start>=earliest&&c.start<=latest).at(-1)??
      narration.words.filter(w=>w.start>=earliest&&w.start<=latest).at(-1);
    if(cue){
      prev.endFrame=s.startFrame=Math.round(cue.start*result.fps);
      s.reason+=" Earlier spoken lead-in preserves settled reading time.";
    }
  }
  const last=result.shots.at(-1),prior=result.shots.at(-2);
  if(last?.kind==="image"&&prior?.kind==="image"&&last.beatId===brief.beats.at(-1)?.id&&
    !last.sourceCrop&&records.get(last.assetId)?.sharedPhotos&&
    (prior.assetId===last.assetId||records.get(last.assetId)!.nearDuplicates.includes(prior.assetId)||
      result.shots.slice(0,-1).filter(s=>s.kind==="image"&&s.assetId===last.assetId).length>=2)){
    const closing=closureEvidence(brief,assets,analysis).find(c=>(!reservations?.has(c.asset.id)||reservations.get(c.asset.id)===last.beatId)&&!result.shots.some(s=>
      s.kind!=="slate"&&(s.assetId===c.asset.id||c.record.nearDuplicates.includes(s.assetId))));
    if(closing){
      const enter=narration.words.find((w,i)=>w.start>=last.startFrame/result.fps+viewSeconds(records.get(last.assetId)!)&&
        /[.!?]$/.test(narration.words[i-1]?.text??"")&&
        Math.max(narration.words[i-1]!.end,w.start-.3)+viewSeconds(closing.record)+.31<=last.endFrame/result.fps);
      if(enter){
        const startFrame=Math.round(Math.max(enter.start-.3,narration.words[narration.words.indexOf(enter)-1]!.end)*result.fps);
        result.shots.push({...last,id:last.id+"-context",assetId:closing.asset.id,startFrame,
          reason:closing.reason,visualSubject:undefined});
        last.endFrame=startFrame;
      }
    }
  }
  // A detail has the same media identity as the preceding wide view. Keep it on
  // one continuous camera path, rather than exporting a cropped replacement.
  const merged:StudioTimeline["shots"]=[];
  const arrivals=new Map<string,{frame:number;source:Region;evidence:string}[]>();
  for(const shot of result.shots){
    const previous=merged.at(-1);
    if(shot.kind==="image"&&!(["unresolved","resolution"] as string[]).includes(shot.purpose)&&previous?.kind==="image"&&(shot.beatId===previous.beatId||beats.get(shot.beatId)?.visualSubjects.length===1)&&shot.assetId===previous.assetId&&shot.startFrame===previous.endFrame){
      if(shot.sourceCrop)arrivals.set(previous.id,[...(arrivals.get(previous.id)??[]),{frame:shot.startFrame-previous.startFrame,source:shot.sourceCrop,evidence:shot.detailEvidence??"Matched document region"}]);
      previous.endFrame=shot.endFrame;previous.reason+=` Continuous exploration through ${shot.beatId}.`;
    }else merged.push(shot);
  }
  // A clause cut already selected both sources. Keep that exact second
  // choice and its aligned entrance when the views explain each other.
  const staged=new Map<string,{record:VisualAnalysis;frame:number}>();
  for(let i=1;i+1<merged.length;i++){
    const left=merged[i]!,right=merged[i+1]!;
    if(left.kind!=="image"||right.kind!=="image"||left.beatId!==right.beatId||
       left.endFrame!==right.startFrame||left.visualSubject!==0||right.visualSubject!==1||
       arrivals.has(left.id)||arrivals.has(right.id)||left.sourceCrop||right.sourceCrop)continue;
    const b=beats.get(left.beatId)!,a=records.get(left.assetId)!,r=records.get(right.assetId)!;
    const frame=right.startFrame-left.startFrame,seconds=(right.endFrame-right.startFrame)/result.fps;
    if(!a.sharedPhotos||b.pacing!=="measured"||(b.composition??"auto")!=="auto"||b.callbackTo||
       b.purpose==="resolution"||b.purpose==="unresolved"||a.assetId===r.assetId||
       [a,r].some(v=>isPrinted(v)||v.panelCount||v.faces.length>3||v.width/v.height<.75||v.width/v.height>2.5)||
       a.nearDuplicates.includes(r.assetId)||r.nearDuplicates.includes(a.assetId)||
       a.sharedPhotos.some(m=>m.ids.includes(r.assetId))||r.sharedPhotos?.some(m=>m.ids.includes(a.assetId))||
       frame/result.fps<Math.max(2.5,readingSeconds(a)+.5)||seconds<viewSeconds(r,true)+1||seconds>10||
       revealTreatment(b,a,r,[]).kind!=="layer")continue;
    const adjacent=[merged[i-1],merged[i+2]];
    if(adjacent.some(n=>n?.kind==="image"&&[a.assetId,r.assetId].includes(n.assetId)))continue;
    staged.set(left.id,{record:r,frame});
    left.endFrame=right.endFrame;
    left.reason+=" Staggered comparison on the original spoken boundary. "+right.reason;
    merged.splice(i+1,1);
    i++;
  }
  for(const [index,shot]of merged.entries()){
    if(shot.kind!=="image")continue;
    const record=records.get(shot.assetId)!,beat=beats.get(shot.beatId)!,duration=shot.endFrame-shot.startFrame;
    const lowResolution=Math.min(record.width,record.height)<500;
    const previous=merged[index-1];
    const meaningfulDetail=arrivals.get(shot.id)?.[0];
    let primary=placement(record,{x:.055,y:.15,width:.89,height:.61},result.width,result.height);
    const layers:NonNullable<ImageShot["composition"]>["layers"]=[{assetId:shot.assetId,placement:primary,rotation:0,role:"primary"}];
    // Carry related context across a change of shot. The second image must have
    // real semantic support and must not be an unidentified portrait.
    const beatIndex=brief.beats.findIndex(item=>item.id===beat.id),previousBeat=brief.beats[beatIndex-1],nextBeat=brief.beats[beatIndex+1];
    const baseDecision=chooseTreatment(beat,previousBeat,nextBeat,duration/result.fps,isPrinted(record),Boolean(meaningfulDetail),record,shot.visualSubject??0);
    const link=storyLink(brief,beatIndex);
    const returning=link.kind==="return"&&merged.slice(0,index).some(prior=>
      prior.kind==="image"&&prior.beatId===brief.beats[link.origin]?.id&&prior.assetId===shot.assetId);
    const wider=previous?.kind==="image"&&record.width/record.height>1.4&&
      records.get(previous.assetId)!.width/records.get(previous.assetId)!.height<1;
    const pullBack=baseDecision.movement==="approach"&&(beat.composition??"auto")==="auto"&&
      (returning||wider&&link.kind==="develop"&&beat.pacing==="measured");
    // Punctuation belongs to the first reveal. Let a subsequent contextual
    // view open out after that hold or a run of approaching photographs.
    const openOut=record.sharedPhotos!==undefined&&beat.purpose==="revelation"&&
      beat.pacing==="measured"&&(beat.composition??"auto")==="auto"&&!beat.callbackTo&&
      previous?.kind==="image"&&previous.beatId===beat.id&&previous.assetId!==shot.assetId&&
      (shot.visualSubject??0)>0&&!isPrinted(record)&&!meaningfulDetail&&duration>=4*result.fps&&
      (baseDecision.movement==="approach"||baseDecision.movement==="hold")&&
      (previous.motion==="still"||index>=3&&merged.slice(index-3,index).every(s=>s.kind==="image"&&s.motion==="push"));
    const decision=openOut?{...baseDecision,movement:"release" as const,
      reason:"Open out to the next spoken subject after the initial reveal."}:pullBack?{...baseDecision,movement:"release" as const,
      reason:returning?"Revisit an earlier subject by restoring its surroundings.":"Open out from the related narrow view into wider context."}:baseDecision;
    const secondarySubject=beat.visualSubjects.length>1?1:0;
    const timing=result.beats.find(item=>item.id===beat.id)!;
    const windowStart=Math.max(timing.start,shot.startFrame/result.fps),windowEnd=Math.min(timing.end,shot.endFrame/result.fps);
    const reveal=!shot.reason.startsWith("Context only")&&merged[index+1]?.beatId!==shot.beatId&&beat.visualSubjects.length===2&&(shot.visualSubject??0)===0&&beat.pacing!=="hold"?spokenReveal(beat,secondarySubject,narration.words.filter(word=>word.start>=windowStart&&word.start<windowEnd),windowStart,windowEnd):undefined;
    const ranked=rankMedia(brief,beatIndex,secondarySubject,assets,analysis,merged.slice(0,index).flatMap(item=>item.kind==="slate"?[]:[item.assetId]));
    const upcoming=merged[index+1];
    const options=ranked.filter(item=>(!reservations?.has(item.asset.id)||reservations.get(item.asset.id)===beat.id)&&item.scene>=0&&(!record.sharedPhotos||item.scene>0||item.coverage.level==="direct"||item.match>subjectMatch(record,beat,secondarySubject)+.012)&&!item.record.sharedPhotos?.some(m=>m.ids.includes(shot.assetId))&&item.asset.mediaKind==="image"&&item.asset.id!==shot.assetId&&!record.nearDuplicates.includes(item.asset.id)&&item.match>=Math.max(.20,subjectMatch(record,beat,secondarySubject)-.025));
    // Keep a fresh primary for the next beat when a competitive supporting view exists.
    const contextual=(options.find(item=>upcoming?.kind==="image"&&item.asset.id!==upcoming.assetId&&
      !item.record.nearDuplicates.includes(upcoming.assetId)&&item.match>=options[0]!.match-.012)??options[0])?.record;
    const planned=staged.get(shot.id);
    const related=planned?.record??(contextual&&reveal!==undefined?contextual:undefined);
    const candidate=planned?.frame??(reveal===undefined?undefined:Math.round(reveal*result.fps)-shot.startFrame);
    // A clean cut can show a simple subject for a second. A stack also
    // needs time for both layers to land before the reading interval starts.
    const remaining=candidate===undefined?0:(duration-1-candidate)/result.fps;
    const read=related?(related.sharedPhotos?viewSeconds(related):readingSeconds(related)):0;
    const revealFrame=related&&candidate!==undefined&&candidate>=result.fps*readingSeconds(record)&&
      remaining>=(related.sharedPhotos||related.faces.length>1||isPrinted(related)?read:1)&&
      (!meaningfulDetail||candidate>=meaningfulDetail.frame+result.fps*.7)?candidate:undefined;
    const pair=related&&revealFrame!==undefined;
    const treatment=pair?(remaining<.95+(related?.sharedPhotos ? viewSeconds(related,true) : read)?
      {kind:"cut" as const,reason:"Cut on the spoken subject to preserve reading time after the change."}:
      revealTreatment(beat,record,related,previous?.kind==="image"?previous.composition?.layers.map(layer=>layer.assetId)??[previous.assetId]:[])):undefined;
    if(pair&&isPrinted(record)&&meaningfulDetail){
      // Document exploration and its later juxtaposition share the approved
      // reading canvas. Centering it in a full-height box changes the camera path.
      primary=placement(record,{x:.055,y:.15,width:.89,height:.34},result.width,result.height);
      layers.find(layer=>layer.role==="primary")!.placement=primary;
    }
    // Source coordinates exist only for a verified document journey. Photograph
    // framing and all screen arrangements are owned by composeLayers, once.
    if(pair)layers.unshift({assetId:related!.assetId,placement:whole,rotation:0,role:"context"});
    const explicitStill=beat.composition==="still";
    const camera:NonNullable<ImageShot["composition"]>["camera"]=[{frame:0,view:whole}];
    let focus:NonNullable<ImageShot["composition"]>["focus"];
    if(meaningfulDetail&&!explicitStill){
      const region=project(meaningfulDetail.source,primary);
      const zoom=Math.min(lowResolution?1.32:1.65,1/(Math.max(region.width,region.height)+.035)),end=targetView(region,zoom);
      const arrive=clamp(meaningfulDetail.frame,Math.round(result.fps*.9),duration-1);
      camera.push({frame:arrive,view:end});
      const depart=pair?Math.max(arrive+1,revealFrame!):duration-1;
      const hold=result.beats.find(b=>b.id!==beat.id&&Math.round(b.end*result.fps)===shot.endFrame&&beats.get(b.id)?.pacing==="hold");
      const settle=hold?Math.round(hold.start*result.fps)-shot.startFrame:depart;
      if(settle>arrive&&settle<duration-1)camera.push({frame:settle,view:end});
      camera.push({frame:duration-1,view:end});
      focus={region,fromFrame:0,untilFrame:depart,evidence:meaningfulDetail.evidence};
    }else camera.push({frame:duration-1,view:whole});
    const keys=camera.filter((key,i)=>i===0||key.frame>camera[i-1]!.frame);
    shot.sourceCrop=undefined;shot.startView=keys[0]!.view;shot.endView=keys.at(-1)!.view;
    shot.motion=decision.movement==="hold"?"still":meaningfulDetail?"push":decision.movement==="track"?"pan":decision.movement==="release"?"pull":"push";
    shot.protectedRegions=[];shot.captionPosition="bottom";
    const transitionIn=index>0&&previous?.kind==="image"&&(beat.purpose==="aftermath"||decision.intent==="reflect")&&previous.assetId!==shot.assetId?Math.round(result.fps*.3):0;
    shot.composition={treatment:pair?"archive-pair":isPrinted(record)?"document-journey":"photograph",layers,camera:keys,transitionIn,captionClearance:.78,editorial:{...decision,contextAssetId:pair?related!.assetId:undefined,revealFrame:pair?revealFrame:undefined,revealTreatment:treatment?.kind,reason:["reason" in decision?decision.reason:undefined,treatment?.reason].filter(Boolean).join(" ")||undefined},
      focus};
    shot.reason+=` ${shot.composition.treatment}: ${explicitStill?"intentional stillness":`continuous ${shot.motion}`}; ${meaningfulDetail&&!explicitStill?"arrives on spoken emphasis, then retains the original document":"framing follows the composition and surrounding narrative"}.`;
  }
  result.shots=merged;
  const emphasis=brief.beats.flatMap(beat=>beat.emphasis);
  result.captions=result.captions.map(caption=>({...caption,position:"bottom",emphasis:emphasis.filter(phrase=>caption.text.toLowerCase().includes(phrase.toLowerCase()))}));
  composeLayers(result,brief,narration,assets,analysis,reservations);
  // Reserve the full two-line caption band, including motion extrema.
  // Use one scale per shot so easing and the aspect ratio survive.
  if(analysis.some(a=>a.sharedPhotos!==undefined)){
    const exposure=new Map<string,number>();
    for(const shot of result.shots){
      if(shot.kind!=="image"||!shot.composition)continue;
      const scene=shot.composition;
      for(const layer of scene.layers){
        const a=layer.animation;
        if(!a)continue;
        const seconds=(Math.min(a.exit,shot.endFrame-shot.startFrame)-a.enter)/result.fps;
        exposure.set(layer.assetId,(exposure.get(layer.assetId)??0)+seconds);
        if(!shot.startFrame||scene.focus||a.enter<0)continue;
        const bottom=Math.max(...a.keys.map(k=>k.box.y+k.box.height));
        const top=Math.min(...a.keys.map(k=>k.box.y));
        const scale=Math.min(1,.695/Math.max(.001,bottom-top));
        if(bottom>.735)for(const {box} of a.keys){
          box.y=.735-(bottom-box.y)*scale;
          box.x+=box.width*(1-scale)/2;
          box.width*=scale;box.height*=scale;
        }
      }
    }
    for(const [id,seconds] of exposure)if(seconds>Math.max(14,result.narrationDuration*.24))
      result.warnings.push(`A photograph appears for ${seconds.toFixed(1)}s across layers. Consider another verified view for ${result.shots.filter(s=>s.kind==="image"&&s.composition?.layers.some(l=>l.assetId===id)).map(s=>s.beatId).join(", ")}.`);
  }
  continueSharedImages(result,brief,analysis.some(r=>r.sharedPhotos!==undefined));
  result.coverage=reviewCoverage(brief,assets,analysis,result);
  developRepeatedView(result,analysis);
  planHandoffs(result,analysis,narration);
  result.warnings.push(...continuityWarnings(result,analysis));
  return result;
};











