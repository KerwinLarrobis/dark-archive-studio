import assert from "node:assert/strict";
import test from "node:test";
import type {ProductionBrief,VisualAnalysis,StudioAsset,StudioNarration} from "@dark-archive/shared";
import {rankMedia,visualQueries,editorialIntent,revealTreatment} from "../apps/server/src/studio/editorial.js";
import {buildStudioTimeline,validateTimeline} from "../apps/server/src/studio/timeline.js";
import {projectRegion} from "../apps/server/src/studio/layout.js";
import {layerBoxAt} from "../apps/server/src/studio/cinematic.js";
import {typeLines,textWidth,captionWidth,captionRole,studioAss,openingTitleLayout,typeRoles,captionPresentedByGraphic} from "../apps/server/src/studio/typography.js";

const makeBrief=():ProductionBrief=>({version:"1.0",story:{title:"A Door Beneath the Water",background:"Synthetic rule fixture, not a historical production.",entities:[{id:"vessel",kind:"object",name:"the vessel",context:"Anonymous test object"}],sources:[],uncertainties:[]},direction:{atmosphere:"Measured",emotionalArc:"Context to discovery",music:"Existing",ambience:"Existing",soundEffects:"off"},beats:[{id:"arrival",narration:"They waited outside. Then a door opened into the engine room where a gauge was missing.",purpose:"development",emotion:"Curiosity",pacing:"measured",composition:"auto",emphasis:[],visualSubjects:[{description:"a photograph of an exterior vessel",entityRefs:["vessel"]},{description:"a photograph inside the engine room",entityRefs:["vessel"]}]}]});
const asset=(id:string):StudioAsset=>({id,sha256:id,originalName:"filename-is-not-evidence.bin",path:"unused-by-planner",mediaKind:"image"});
const record=(id:string,subjectScores:Record<string,number>,extra:Partial<VisualAnalysis>={}):VisualAnalysis=>({assetId:id,sha256:id,version:"synthetic-v1",width:1600,height:1000,sharpness:110,faces:[],textRegions:[],saliency:{x:.2,y:.2,width:.5,height:.5},embedding:[],tags:[{label:"a photograph of a real scene",score:.4}],beatScores:{arrival:.3},subjectScores,document:false,perceptualHash:id,nearDuplicates:[],safeZoom:1.15,warnings:["Synthetic metadata, not an inference-quality benchmark"],cached:true,elapsedSeconds:0,...extra});
const narration=(brief:ProductionBrief):StudioNarration=>{const text=brief.beats.map(b=>b.narration).join(" "),words=text.split(/\s+/).map((text,i)=>({text,start:i*.55+.05,end:i*.55+.49,confidence:1,timing:"provider" as const}));return {path:"not-rendered.wav",duration:words.at(-1)!.end+.1,script:text,words,alignment:{method:"synthetic",coverage:1,warnings:[]},voice:{name:"unchanged-test-voice",id:"none",model:"none",settings:{}},source:"reused"};};

test("explicit settings and representation outrank a superficially similar wrong scene",()=>{
  const brief=makeBrief();brief.beats[0]!.visualSubjects=[{description:"a photograph taken underwater beside the vessel",entityRefs:["vessel"]}];
  const data=[record("harbor",{"arrival:0":.43},{settingScores:{outdoor:.5,underwater:.2}}),record("submerged",{"arrival:0":.39},{settingScores:{outdoor:.2,underwater:.5}}),record("drawing",{"arrival:0":.7},{depictionScores:{photograph:.2,illustration:.4}})];
  assert.equal(rankMedia(brief,0,0,data.map(r=>asset(r.assetId)),data)[0]!.asset.id,"submerged");
  assert.ok(Object.keys(visualQueries(brief)).some(key=>key.startsWith("setting:")));
});
test("a uniquely useful future image is reserved when another current image is competitive",()=>{
  const brief=makeBrief();brief.beats[0]!.visualSubjects=brief.beats[0]!.visualSubjects.slice(0,1);brief.beats.push({...brief.beats[0]!,id:"discovery",purpose:"revelation",visualSubjects:[{description:"the missing gauge photographed clearly",entityRefs:["vessel"]}]});
  const data=[record("unique",{"arrival:0":.32,"discovery:0":.7}),record("context",{"arrival:0":.315,"discovery:0":.2})];
  const ranked=rankMedia(brief,0,0,data.map(r=>asset(r.assetId)),data);
  assert.equal(ranked[0]!.asset.id,"context");assert.ok(ranked[1]!.reservation>0);
  assert.equal(rankMedia(brief,1,0,data.map(r=>asset(r.assetId)),data,["context"])[0]!.asset.id,"unique");
});
test("printed mentions do not outrank a competitive photograph of the requested physical scene",()=>{
  const brief=makeBrief();brief.beats[0]!.visualSubjects=[{description:"equipment stored on workshop shelves",entityRefs:["vessel"]}];
  const data=[record("article",{"arrival:0":.32},{document:true,tags:[{label:"a newspaper article",score:.4}]}),record("equipment",{"arrival:0":.30})];
  assert.equal(rankMedia(brief,0,0,data.map(r=>asset(r.assetId)),data)[0]!.asset.id,"equipment");
});
test("a quiet beat may change visual focus rather than being forced to reuse its predecessor",()=>{
  const brief=makeBrief();brief.beats[0]!.visualSubjects=brief.beats[0]!.visualSubjects.slice(0,1);brief.beats.push({...brief.beats[0]!,id:"inspection",pacing:"hold",visualSubjects:[{description:"an open compartment with a missing gauge",entityRefs:["vessel"]}]});
  const data=[record("old",{"arrival:0":.5,"inspection:0":.30}),record("new",{"arrival:0":.2,"inspection:0":.32})];
  const rank=rankMedia(brief,1,0,data.map(r=>asset(r.assetId)),data,["old"]);assert.equal(rank[0]!.asset.id,"new");
});
test("photo-only related media enter on spoken subject words and survive the opening",()=>{
  const brief=makeBrief(),voice=narration(brief),data=[record("exterior",{"arrival:0":.5,"arrival:1":.2},{settingScores:{outdoor:.5,interior:.1}}),record("interior",{"arrival:0":.15,"arrival:1":.55},{settingScores:{outdoor:.1,interior:.5}})];
  const timeline=buildStudioTimeline(brief,voice,data.map(r=>asset(r.assetId)),data),shot=timeline.shots[0]!;
  assert.equal(shot.kind,"image");if(shot.kind!=="image")return;
  const context=shot.composition!.layers.find(layer=>layer.role==="context")!;assert.ok(context);
  const engine=voice.words.find(word=>word.text==="engine")!;
  assert.equal(context.animation!.enter,Math.round(engine.start*30));assert.ok(context.animation!.enter>timeline.opening!.end*30);
  assert.equal(context.assetId,"interior");validateTimeline(timeline);
  const shuffled=buildStudioTimeline(brief,voice,data.map(r=>asset(r.assetId)).reverse().map(a=>({...a,originalName:"decisive-evidence.jpg"})),[...data].reverse());assert.deepEqual(shuffled,timeline);
});

test("a secondary photograph can arrive on its spoken subject before a late emphasis",()=>{
  const brief=makeBrief();brief.beats[0]!.emphasis=["missing"];
  const voice=narration(brief),data=[record("exterior",{"arrival:0":.5,"arrival:1":.2},{settingScores:{outdoor:.5,interior:.1}}),record("interior",{"arrival:0":.15,"arrival:1":.55},{settingScores:{outdoor:.1,interior:.5}})];
  const shot=buildStudioTimeline(brief,voice,data.map(r=>asset(r.assetId)),data).shots[0]!;if(shot.kind!=="image")throw new Error("Expected photograph");
  const context=shot.composition!.layers.find(layer=>layer.role==="context");assert.ok(context,"Late dramatic emphasis must not suppress an earlier spoken photographic subject");
  assert.equal(context.animation!.enter,Math.round(voice.words.find(word=>word.text==="engine")!.start*30));
});

test("an automatic quiet beat freezes a continuing photograph without a framing reset",()=>{
  const brief=makeBrief();brief.beats[0]!.visualSubjects=brief.beats[0]!.visualSubjects.slice(0,1);
  brief.beats.push({...brief.beats[0]!,id:"silence",narration:"Only silence remained around the vessel.",purpose:"context",pacing:"hold",composition:"auto",emphasis:[]});
  const voice=narration(brief),data=record("exterior",{"arrival:0":.5,"silence:0":.5});
  const timeline=buildStudioTimeline(brief,voice,[asset("exterior")],[data]);assert.equal(timeline.shots.length,1,"The continuing image must not cut or reset");
  const shot=timeline.shots[0]!;if(shot.kind!=="image")throw new Error("Expected photograph");
  const primary=shot.composition!.layers.find(layer=>layer.role==="primary")!,begin=Math.round(timeline.beats[1]!.start*30)-shot.startFrame;
  const held=layerBoxAt(primary.animation!.keys,begin);
  for(let frame=begin;frame<shot.endFrame-shot.startFrame;frame++)assert.deepEqual(layerBoxAt(primary.animation!.keys,frame),held,"A merged quiet beat must not retain the preceding drift");
  assert.notDeepEqual(layerBoxAt(primary.animation!.keys,0),held,"The earlier editorial movement must remain");
});

test("a later shot cannot replay a photographic entrance anchored before its own window",()=>{
  const brief=makeBrief();brief.beats[0]!.narration="They waited outside. Then a door opened into the engine room. Much later the gauge was missing and the lights went dark.";brief.beats[0]!.emphasis=["missing"];
  const voice=narration(brief),data=[record("exterior",{"arrival:0":.6,"arrival:1":.58}),record("interior",{"arrival:0":.5,"arrival:1":.6})];
  brief.beats.push({...brief.beats[0]!,id:"inspection",narration:"The engine room lay open and empty.",purpose:"development",emphasis:[],visualSubjects:[brief.beats[0]!.visualSubjects[1]!]});
  for(const item of data)item.subjectScores["inspection:0"]=item.assetId==="interior"?.7:.1;
  const timeline=buildStudioTimeline(brief,narration(brief),data.map(item=>asset(item.assetId)),data);assert.ok(timeline.shots.length>1);
  for(const [i,shot]of timeline.shots.entries())if(shot.kind==="image")for(const layer of shot.composition!.layers)if(layer.role==="context"){
    const prior=timeline.shots[i-1],carried=prior?.kind==="image"&&prior.composition!.layers.some(item=>item.assetId===layer.assetId);
    assert.ok(layer.animation!.enter>=Math.round(.45*30)||carried&&layer.animation!.enter===0,"Only an already visible photograph may continue from the first frame");
  }
});

test("visible photographs retain position, scale and a smooth velocity across a continuing cut",()=>{
  const brief=makeBrief();brief.beats[0]!.purpose="aftermath";brief.beats[0]!.narration="They waited outside. Then a door opened into the engine room. Much later the gauge was missing and the lights went dark.";brief.beats[0]!.emphasis=["missing"];
  const voice=narration(brief),data=[record("exterior",{"arrival:0":.6,"arrival:1":.58}),record("interior",{"arrival:0":.5,"arrival:1":.6})];
  brief.beats.push({...brief.beats[0]!,id:"inspection",narration:"The engine room lay open and empty.",purpose:"development",emphasis:[],visualSubjects:[brief.beats[0]!.visualSubjects[1]!]});
  for(const item of data)item.subjectScores["inspection:0"]=item.assetId==="interior"?.7:.1;
  const timeline=buildStudioTimeline(brief,narration(brief),data.map(item=>asset(item.assetId)),data);assert.equal(timeline.shots.length,2);
  const [first,next]=timeline.shots;if(first!.kind!=="image"||next!.kind!=="image")throw new Error("Expected photographs");
  for(const layer of next!.composition!.layers){const previous=first!.composition!.layers.find(item=>item.assetId===layer.assetId);if(!previous)continue;
    const end=first!.endFrame-first!.startFrame-1,before=layerBoxAt(previous.animation!.keys,end),at=layerBoxAt(layer.animation!.keys,0);assert.deepEqual(at,before);
    const prior=layerBoxAt(previous.animation!.keys,end-1),after=layerBoxAt(layer.animation!.keys,1);
    for(const field of ["x","y","width","height"] as const)assert.ok(Math.abs((after[field]-at[field])-(before[field]-prior[field]))<.003,"The handoff must not introduce a velocity spike");
    assert.equal(layer.animation!.enter,0,"An already visible photograph must not enter a second time");
  }
  assert.equal(next!.composition!.transitionIn,0,"Continuity must not add a whole-frame dissolve");validateTimeline(timeline);
});

test("a late spoken subject uses a purposeful cut when a layered entrance cannot settle",()=>{
  const brief=makeBrief();brief.beats[0]!.narration="They waited outside and entered the engine room.";
  const voice=narration(brief),data=[record("exterior",{"arrival:0":.6,"arrival:1":.2}),record("interior",{"arrival:0":.2,"arrival:1":.6})];
  const timeline=buildStudioTimeline(brief,voice,data.map(item=>asset(item.assetId)),data),shot=timeline.shots[0]!;if(shot.kind!=="image")throw new Error("Expected photograph");
  assert.equal(shot.composition!.editorial!.revealTreatment,"cut");
  const context=shot.composition!.layers.find(layer=>layer.assetId==="interior")!,primary=shot.composition!.layers.find(layer=>layer.role==="primary")!;
  assert.ok(context);assert.equal(context.animation!.enter,Math.round(voice.words.find(word=>word.text==="engine")!.start*30));
  assert.equal(context.animation!.fadeIn,0);assert.equal(primary.animation!.exit,context.animation!.enter);assert.equal(primary.animation!.fadeOut,0);
  assert.deepEqual(context.animation!.keys[0]!.box,context.animation!.keys.at(-1)!.box);assert.equal(shot.composition!.transitionIn,0);
});

test("display title fitting preserves words and readable bounds across photo orientations",()=>{
  for(const [width,height]of [[3000,700],[800,1600],[600,600],[180,120]])for(const title of ["A Door","The Vanishing of the Lighthouse Keepers","The Unresolved Disappearance Beyond the Quiet Mountain Village"]){
    const area={x:.07,y:.155,width:width<height?.49:.86,height:width<height?.39:.26},layout=openingTitleLayout(title,area,1080,1920);
    assert.equal(layout.lines.join("").replace(/\s/g,""),title.toUpperCase().replace(/\s/g,""));
    assert.ok(layout.lines.every(line=>textWidth(line,"coverTitle")*layout.size/typeRoles.coverTitle.size<=area.width*1080+.01));
    assert.ok((Math.min(layout.capacity,layout.lines.length)-1)*layout.step+layout.size*.80<=area.height*1920+.01);
    assert.ok(layout.size>=132&&layout.size<=208);assert.equal(typeRoles.narration.family,"Baskerville Old Face");assert.equal(typeRoles.narration.size,90);
  }
  const side=openingTitleLayout("Apollo 13",{x:.07,y:.155,width:.49,height:.39},1080,1920);
  assert.equal(side.lines.join(" "),"APOLLO 13","Use the existing adaptive size before breaking a normal title word");
});
test("wide, tall and off-center photographs retain full subjects and balanced placement",()=>{
  for(const [width,height,roi]of [[5000,800,{x:.77,y:.1,width:.18,height:.7}],[700,3600,{x:.1,y:.05,width:.8,height:.25}],[180,120,{x:0,y:0,width:1,height:1}],[1600,1600,{x:.7,y:.65,width:.25,height:.3}]] as const){
    const brief=makeBrief();brief.beats[0]!.visualSubjects=brief.beats[0]!.visualSubjects.slice(0,1);
    const data=record("photo",{"arrival:0":.5},{width,height,faces:[roi]}),timeline=buildStudioTimeline(brief,narration(brief),[asset("photo")],[data]);
    const shot=timeline.shots[0]!;if(shot.kind!=="image")throw new Error("Expected source photograph");
    for(const key of shot.composition!.layers.find(layer=>layer.role==="primary")!.animation!.keys){
      const placed=projectRegion(roi,key.box);
      assert.ok(placed.x>=-.015&&placed.y>=-.015&&placed.x+placed.width<=1.015&&placed.y+placed.height<=1.015);
      assert.ok(Math.abs(key.box.width/key.box.height-width/height/(1080/1920))<.0001);
    }
  }
});
test("sequence context creates quiet holds instead of animating every photograph",()=>{
  const brief=makeBrief(),beat=brief.beats[0]!;
  assert.equal(editorialIntent({...beat,pacing:"hold"},undefined,undefined,8,false).movement,"hold");
  assert.equal(editorialIntent(beat,{...beat,pacing:"urgent"},undefined,3,false).movement,"hold");
  assert.equal(editorialIntent({...beat,purpose:"context"},undefined,undefined,8,false).movement,"release");
  const voice=narration({...brief,beats:[{...beat,pacing:"hold",composition:"still",visualSubjects:beat.visualSubjects.slice(0,1)}]});
  const held={...brief,beats:[{...beat,pacing:"hold" as const,composition:"still" as const,visualSubjects:beat.visualSubjects.slice(0,1)}]},data=record("still",{"arrival:0":.5});
  const timeline=buildStudioTimeline(held,voice,[asset("still")],[data]),shot=timeline.shots[0]!;if(shot.kind==="image")assert.deepEqual(shot.composition!.layers[0]!.animation!.keys[0]!.box,shot.composition!.layers[0]!.animation!.keys.at(-1)!.box);
});
test("large type wraps real hyphens and long tokens without losing characters or changing size",()=>{
  for(const text of ["leading to the tamper-evident seals","antidisestablishmentarianism","A very long geographical name"]){
    const lines=typeLines(text,"narration",captionWidth);assert.equal(lines.join("").replace(/\s/g,""),text.replace(/\s/g,""));assert.ok(lines.every(line=>textWidth(line,"narration")<=captionWidth));
  }
  assert.equal(captionRole({text:"There was no warning.",emphasis:["no warning"]}),"narration");
  assert.equal(captionRole({text:"No warning.",emphasis:["no warning"]}),"narration");
  const brief=makeBrief(),data=record("frame",{"arrival:0":.5,"arrival:1":.2});const timeline=buildStudioTimeline(brief,narration(brief),[asset("frame")],[data]);
  assert.ok(studioAss(timeline).includes("\\pos(540,1613)"));
  assert.ok(!timeline.shots.some(shot=>shot.kind==="image"&&shot.composition?.background?.every(value=>value>180)));
});

test("emphasis alone cannot manufacture picture cuts or photographic layering",()=>{
  const brief=makeBrief();brief.beats[0]!.visualSubjects=brief.beats[0]!.visualSubjects.slice(0,1);
  const data=[record("lead",{"arrival:0":.5}),record("other",{"arrival:0":.48})],voice=narration(brief);
  const before=buildStudioTimeline(brief,voice,data.map(item=>asset(item.assetId)),data);
  brief.beats[0]!.emphasis=["door opened","gauge was missing"];
  const after=buildStudioTimeline(brief,voice,data.map(item=>asset(item.assetId)),data);
  const cuts=(timeline:typeof before)=>timeline.shots.map(shot=>({kind:shot.kind,start:shot.startFrame,end:shot.endFrame,asset:shot.kind==="image"?shot.assetId:undefined,layers:shot.kind==="image"?shot.composition!.layers.map(layer=>layer.assetId):[]}));
  assert.deepEqual(cuts(after),cuts(before));assert.equal(after.editorialGraphics!.filter(graphic=>graphic.kind==="emphasis").length,0);
});

test("source context can corroborate a named portrait, filenames and unrelated context cannot",()=>{
  const brief=makeBrief();brief.story.entities.push({id:"engineer",kind:"person",name:"Ada Example",context:"Synthetic named-person fixture"});
  brief.beats[0]!.visualSubjects=[{description:"a portrait of Ada Example, the engineer",entityRefs:["engineer"]}];
  const data=[record("unknown",{"arrival:0":.7},{formScores:{portrait:.6,photograph:.2}}),record("declared",{"arrival:0":.4},{formScores:{portrait:.6,photograph:.2}})];
  const inputs=data.map(item=>({...asset(item.assetId),context:item.assetId==="unknown"?"An archival portrait of someone":"Source caption supplied by user: Ada Example"}));
  const ranked=rankMedia(brief,0,0,inputs,data);assert.equal(ranked.length,1);assert.equal(ranked[0]!.asset.id,"declared");
  assert.ok(ranked[0]!.evidence.some(evidence=>evidence.kind==="source-context"));
});

test("document selection uses actual OCR overlap without treating it as verified transcription",()=>{
  const brief=makeBrief();brief.beats[0]!.visualSubjects=[{description:"an archival document about engine room repairs",entityRefs:["vessel"]}];
  const data=[record("generic",{"arrival:0":.4},{document:true}),record("readable",{"arrival:0":.395},{document:true,readableLines:[{text:"Engine Room Repairs",region:{x:.1,y:.1,width:.8,height:.1},method:"fixture OCR"}]})];
  const ranked=rankMedia(brief,0,0,data.map(item=>asset(item.assetId)),data);assert.equal(ranked[0]!.asset.id,"readable");
  assert.match(ranked[0]!.evidence.find(evidence=>evidence.kind==="ocr-overlap")!.detail,/Fallible OCR/);
});

test("contrasting locations cut on speech while related originals can still share the approved stack",()=>{
  const brief=makeBrief(),voice=narration(brief),data=[record("exterior",{"arrival:0":.6,"arrival:1":.2}),record("interior",{"arrival:0":.2,"arrival:1":.6})];
  const timeline=buildStudioTimeline(brief,voice,data.map(item=>asset(item.assetId)),data),shot=timeline.shots[0]!;if(shot.kind!=="image")throw new Error("Expected image");
  assert.equal(shot.composition!.editorial!.revealTreatment,"cut");
  const outgoing=shot.composition!.layers.find(layer=>layer.role==="primary")!,incoming=shot.composition!.layers.find(layer=>layer.role==="context")!;
  assert.equal(outgoing.animation!.exit,incoming.animation!.enter);assert.equal(incoming.animation!.fadeIn,0);
  brief.beats[0]!.visualSubjects[0]!.description="the vessel's engine equipment";brief.beats[0]!.visualSubjects[1]!.description="the engine room's missing gauge";
  assert.equal(revealTreatment(brief.beats[0]!,data[0]!,data[1]!,[]).kind,"layer");
  assert.equal(revealTreatment(brief.beats[0]!,data[0]!,data[1]!,["exterior","interior"]).kind,"cut");
});

test("camera decisions reach real layer paths: context releases, panoramas track, short shots hold",()=>{
  const brief=makeBrief();brief.beats[0]!.visualSubjects=brief.beats[0]!.visualSubjects.slice(0,1);brief.beats[0]!.purpose="context";
  // The first scene keeps its approved opening. Test the automatic body decision.
  brief.beats.unshift({...brief.beats[0]!,id:"hook",purpose:"hook",narration:"A vessel waited.",pacing:"hold"});
  const data=[record("opening",{"hook:0":.8,"arrival:0":.1}),record("body",{"hook:0":.1,"arrival:0":.8})];
  const plan=(records:VisualAnalysis[])=>buildStudioTimeline(brief,narration(brief),records.map(item=>asset(item.assetId)),records);
  let shot=plan(data).shots[1]!;if(shot.kind!=="image")throw new Error("Expected image");
  let path=shot.composition!.layers.find(layer=>layer.role==="primary")!.animation!.keys;
  assert.ok(path.at(-1)!.box.width<path[0]!.box.width,"Context should actually pull back");
  data[1]!.width=4000;data[1]!.height=1000;shot=plan(data).shots[1]!;if(shot.kind!=="image")throw new Error("Expected image");
  path=shot.composition!.layers.find(layer=>layer.role==="primary")!.animation!.keys;
  assert.equal(shot.motion,"pan");assert.equal(path[0]!.box.width,path.at(-1)!.box.width);assert.notEqual(path[0]!.box.x,path.at(-1)!.box.x);
  brief.beats[1]!.narration="The vessel waited.";shot=plan(data).shots[1]!;if(shot.kind!=="image")throw new Error("Expected image");
  path=shot.composition!.layers.find(layer=>layer.role==="primary")!.animation!.keys;assert.deepEqual(path[0]!.box,path.at(-1)!.box);
});

test("standalone typography replaces only a complete matching cue and keeps the transcript",()=>{
  const brief=makeBrief(),data=record("photo",{"arrival:0":.6,"arrival:1":.1}),timeline=buildStudioTimeline(brief,narration(brief),[asset("photo")],[data]);
  timeline.captions=[{start:1,end:2,text:"Poison.",position:"bottom"},{start:2,end:3,text:"It was poison.",position:"bottom"}];
  timeline.editorialGraphics=[{kind:"emphasis",text:"Poison",start:1,end:2,x:.08,y:.6,size:.1,width:.84}];
  assert.equal(captionPresentedByGraphic(timeline.captions[0]!,timeline),true);assert.equal(captionPresentedByGraphic(timeline.captions[1]!,timeline),false);
  const ass=studioAss(timeline),ordinary=ass.split("\n").filter(line=>line.startsWith("Dialogue: 3,"));
  assert.equal(ordinary.length,1);assert.match(ordinary[0]!,/It was poison/);assert.equal(timeline.captions.length,2);
});

test("a decisive standalone revelation can present its spoken cue once",()=>{
  const brief=makeBrief();brief.beats[0]!.visualSubjects=brief.beats[0]!.visualSubjects.slice(0,1);
  brief.beats.push({...brief.beats[0]!,id:"finding",narration:"Silence. Poison.",purpose:"revelation",emphasis:["Poison"]});
  const voice=narration(brief),last=voice.words.at(-1)!;last.end=last.start+1.1;voice.duration=last.end+.1;
  const data=[record("establish",{"arrival:0":.7,"finding:0":.1}),record("finding",{"arrival:0":.1,"finding:0":.7})];
  const timeline=buildStudioTimeline(brief,voice,data.map(item=>asset(item.assetId)),data);
  const graphics=timeline.editorialGraphics!.filter(graphic=>graphic.kind==="emphasis");assert.equal(graphics.length,1);
  const cue=timeline.captions.find(caption=>caption.text==="Poison.")!;assert.ok(cue);assert.equal(captionPresentedByGraphic(cue,timeline),true);
  assert.equal(graphics[0]!.start,last.start);assert.equal(graphics[0]!.end,cue.end);
  assert.ok(!studioAss(timeline).split("\n").some(line=>line.startsWith("Dialogue: 3,")&&line.includes("Poison")));
});

test("three supplied subjects use distinct acoustic nouns without emphasis-driven subdivisions",()=>{
  const brief=makeBrief();brief.beats[0]!.visualSubjects.push({description:"a diagram of the pressure gauge",entityRefs:["vessel"]});
  const voice=narration(brief),data=[record("exterior",{"arrival:0":.7,"arrival:1":.1,"arrival:2":.1}),record("engine",{"arrival:0":.1,"arrival:1":.7,"arrival:2":.1}),record("gauge",{"arrival:0":.1,"arrival:1":.1,"arrival:2":.7},{formScores:{diagram:.6,photograph:.1},document:true,tags:[{label:"a technical diagram",score:.6}]})];
  const timeline=buildStudioTimeline(brief,voice,data.map(item=>asset(item.assetId)),data);
  assert.equal(timeline.shots.length,3);assert.deepEqual(timeline.shots.map(shot=>shot.kind==="image"?shot.assetId:"slate"),["exterior","engine","gauge"]);
  assert.equal(timeline.shots[1]!.startFrame,Math.round(voice.words.find(word=>word.text==="engine")!.start*30));
  assert.equal(timeline.shots[2]!.startFrame,Math.round(voice.words.find(word=>word.text==="gauge")!.start*30));
  assert.ok(timeline.shots.every(shot=>shot.kind!=="image"||shot.composition!.layers.length===1));
});

test("a late group portrait cannot flash by on the budget of a simple cut",()=>{
  const brief=makeBrief();brief.beats[0]!.narration="They waited outside and entered the engine room.";
  const voice=narration(brief),data=[record("exterior",{"arrival:0":.6,"arrival:1":.2}),record("interior",{"arrival:0":.2,"arrival:1":.6})];
  data[1]!.faces=Array.from({length:5},()=>({x:.1,y:.1,width:.1,height:.1}));
  const timeline=buildStudioTimeline(brief,voice,data.map(item=>asset(item.assetId)),data),shot=timeline.shots[0]!;if(shot.kind!=="image")throw new Error("Expected photograph");
  assert.equal(shot.composition!.layers.length,1);
  assert.equal(shot.composition!.editorial!.revealFrame,undefined);
});

test("preflight rejects a lost layer path and a fade that never lands",()=>{
  const brief=makeBrief(),voice=narration(brief);
  const data=[record("outside",{"arrival:0":.6,"arrival:1":.2}),record("inside",{"arrival:0":.2,"arrival:1":.6})];
  const t=buildStudioTimeline(brief,voice,data.map(r=>asset(r.assetId)),data);
  const shot=t.shots[0]!;
  assert.ok(shot.kind==="image");
  const layer=shot.composition!.layers[0]!,path=layer.animation!;
  delete layer.animation;
  assert.throws(()=>validateTimeline(t),/Missing independent/);
  layer.animation={...path,enter:shot.endFrame-1,fadeIn:2};
  assert.throws(()=>validateTimeline(t),/settled layer/);
});

import {evaluateEdit,refineEdit,regression} from "../apps/server/src/studio/self-review.js";

function reviewFixture(){
  const brief=makeBrief();
  brief.beats[0]!.visualSubjects.length=1;
  const records=[record("exterior",{"arrival:0":.5})],assets=[asset("exterior")];
  const timeline=buildStudioTimeline(brief,narration(brief),assets,records);
  return {brief,records,assets,timeline};
}

test("review keeps a supported single photograph and never searches for arbitrary variety",()=>{
  const {timeline,brief,assets,records}=reviewFixture();
  const result=refineEdit(timeline,brief,assets,records,()=>assert.fail("unexpected search"),validateTimeline);
  assert.equal(result.timeline,timeline);
  assert.deepEqual(result.review.attempts,[]);
  assert.equal(result.review.baseline.layers[0]?.asset,"exterior");
});

test("review vetoes lost reading time, support, chronology and protected callbacks independently",()=>{
  const {timeline,brief,assets,records}=reviewFixture();
  const before=evaluateEdit(timeline,brief,assets,records);
  const after=structuredClone(before);
  after.layers[0]!.seconds=0;
  assert.match(regression(before,after)!,/reading/);
  after.layers[0]!.seconds=before.layers[0]!.seconds;
  after.layers[0]!.conflict=true;
  assert.match(regression(before,after)!,/period/);
  after.layers[0]!.conflict=false;
  after.passages[0]!.lead="different";
  after.passages[0]!.match=.05;
  assert.match(regression(before,after)!,/semantic/);
  before.passages[0]!.protected=true;
  assert.match(regression(before,after)!,/callback/);
});

test("unsafe continuity proposals fail closed without mutating the original",()=>{
  const {timeline,brief,assets,records}=reviewFixture();
  const shot=timeline.shots[0]!;
  assert.ok(shot.kind==="image"&&shot.composition);
  const next=structuredClone(shot);
  next.id="continuation";
  next.startFrame=shot.endFrame;
  next.endFrame=2*shot.endFrame;
  const a=next.composition!.layers[0]!.animation!;
  a.enter=a.fadeIn=0;
  const prior=shot.composition.layers[0]!.animation!;
  prior.exit=shot.endFrame;
  prior.fadeOut=0;
  next.composition!.transitionIn=0;
  const box={...prior.keys.at(-1)!.box,x:prior.keys.at(-1)!.box.x+.1};
  a.keys=[{frame:0,box},{frame:shot.endFrame-1,box}];
  timeline.shots.push(next);
  const snapshot=structuredClone(timeline);
  const result=refineEdit(timeline,brief,assets,records,()=>assert.fail(),()=>{throw Error("Unsafe geometry");});
  assert.match(result.review.attempts[0]!.reason,/Unsafe geometry/);
  assert.deepEqual(result.timeline,snapshot);
});

import {previewEdit} from "../apps/server/src/studio/timeline.js";
test("estimated preview composes the entire script without a voice or audio path",()=>{
  const brief=makeBrief(), original=structuredClone(brief);
  const media=[asset("exterior"),asset("interior")];
  const analysis=[record("exterior",{"arrival:0":.5,"arrival:1":.2}),record("interior",{"arrival:0":.15,"arrival:1":.55})];
  const plan=previewEdit(brief,media,analysis);
  assert.deepEqual(brief,original);
  assert.equal(plan.totalFrames,Math.ceil(brief.beats[0]!.narration.split(/\s+/).length/(134/60)*30));
  assert.ok(plan.shots.some(s=>s.kind==="image"&&s.composition?.layers.length));
  assert.equal(plan.coverage?.length,2);
  validateTimeline(plan);
});
import {presentationRegression} from "../apps/server/src/studio/self-review.js";
test("review permits a small title exit adjustment but protects spoken words and graphic copy",()=>{
 const {timeline}=reviewFixture();
 const t=structuredClone(timeline);
 const g=t.editorialGraphics![0]!;
 g.end-=.05;
 assert.equal(presentationRegression(timeline,t),undefined);
 g.text+=" changed";
 assert.match(presentationRegression(timeline,t)!,/Graphic/);
 t.captions[0]!.start+=.1;
 assert.match(presentationRegression(timeline,t)!,/Spoken/);
});

test("lost fitted pull is restored only for a moving brief and revalidated",()=>{
 const {timeline,brief,assets,records}=reviewFixture();
 const s=timeline.shots[0]!;
 assert.ok(s.kind==="image"&&s.composition?.editorial);
 const scene=s.composition,layer=scene.layers[0]!;
 s.motion="pull";
 scene.editorial!.alternatives=[{movement:"release",score:.8,reason:"planned pull"}];
 const keys=layer.animation!.keys;
 keys.splice(1,keys.length-2);
 keys[1]!.box=structuredClone(keys[0]!.box);
 const run=()=>refineEdit(timeline,brief,assets,records,()=>assert.fail(),validateTimeline);
 const restored=run();
 assert.match(restored.review.decision,/Restore planned pull/);
 assert.deepEqual(keys[1]!.box,keys[0]!.box);
 brief.beats[0]!.pacing="hold";
 assert.equal(run().timeline,timeline);
});
