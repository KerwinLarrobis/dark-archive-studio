import assert from "node:assert/strict";
import test from "node:test";
import type {VisualAnalysis,ProductionBrief,StudioAsset,StudioNarration,StudioTimeline} from "@dark-archive/shared";
import {visualForm,storyLink,spokenReveal,localizedSubject,chooseTreatment,planStoryMedia,rankMedia} from "../apps/server/src/studio/editorial.js";
import {buildStudioTimeline,validateTimeline,readableDetail} from "../apps/server/src/studio/timeline.js";
import {adaptiveOpening} from "../apps/server/src/studio/opening.js";
import {captionPresentedByGraphic,captionBurns,studioAss,typeRoles} from "../apps/server/src/studio/typography.js";
import {captionSidecars} from "../apps/server/src/studio/captions.js";
import {layerBoxAt} from "../apps/server/src/studio/cinematic.js";
const brief=():ProductionBrief=>({version:"1.0",story:{title:"The Quiet Harbor",background:"Synthetic planner counterfactual; not model-quality evidence.",entities:[{id:"harbor",kind:"place",name:"Harbor",context:"Test setting"}],sources:[],uncertainties:[]},direction:{atmosphere:"Quiet",emotionalArc:"Discovery",music:"Approved",ambience:"Existing",soundEffects:"off"},beats:[{id:"arrival",narration:"The Quiet Harbor. A vehicle waited near the shore while the crew inspected its open cabin.",purpose:"development",pacing:"measured",emotion:"Curiosity",emphasis:[],visualSubjects:[{description:"a photograph of a vehicle beside the harbor",entityRefs:["harbor"]}]}]});
const asset=(id:string):StudioAsset=>({id,sha256:id,path:"unused",originalName:"unused.bin",mediaKind:"image"});
const record=(id:string,extra:Partial<VisualAnalysis>={}):VisualAnalysis=>({assetId:id,sha256:id,version:"synthetic-counterfactual",width:3000,height:1800,sharpness:100,faces:[],textRegions:[],saliency:{x:.2,y:.2,width:.4,height:.4},embedding:[],tags:[],beatScores:{arrival:.3},subjectScores:{"arrival:0":.3},document:false,nearDuplicates:[],perceptualHash:id,safeZoom:1.15,warnings:[],cached:true,elapsedSeconds:0,understanding:{version:"florence-observations-v1",model:"synthetic",revision:"none",modelSha256:"none",implementationSha256:"none",device:"cpu",caption:"Synthetic fixture",objects:[],warnings:[],cached:true,elapsedSeconds:0,peakWorkingSetMiB:0},...extra});
const localized=(x=.12):NonNullable<VisualAnalysis["regions"]>=>[{kind:"object",label:"vehicle",repeatability:.91,faceScore:0,region:{x,y:.2,width:.28,height:.45},subjectScores:{"arrival:0":.39}}];
const voice=(b:ProductionBrief):StudioNarration=>{const script=b.beats.map(b=>b.narration).join(" "),words=script.split(/\s+/).map((text,i)=>({text,start:i*.48,end:i*.48+.44,confidence:1,timing:"provider" as const}));return {path:"unused.wav",script,duration:words.at(-1)!.end+.1,words,alignment:{method:"synthetic",coverage:1,warnings:[]},source:"reused",voice:{name:"unchanged",id:"unchanged",model:"unchanged",settings:{}}};};

test("semantic localization requires cross-view stability, regional relevance and nontrivial geometry",()=>{
 const b=brief(),r=record("photo",{regions:localized()});assert.ok(localizedSubject(r,b.beats[0]!));
 for(const regions of [[{...localized()[0]!,repeatability:.4}],[{...localized()[0]!,subjectScores:{"arrival:0":.29}}],[{...localized()[0]!,region:{x:0,y:0,width:1,height:1}}],[{...localized()[0]!,kind:"contrast" as const}]])assert.equal(localizedSubject({...r,regions},b.beats[0]!),undefined);
});
test("source resolution and uncertainty prevent unsupported detail treatments",()=>{
 const b=brief(),r=record("photo",{regions:localized()});
 assert.equal(chooseTreatment(b.beats[0]!,undefined,undefined,7,false,false,r).movement,"detail");
 assert.notEqual(chooseTreatment(b.beats[0]!,undefined,undefined,7,false,false,{...r,width:240,height:160}).movement,"detail");
 assert.notEqual(chooseTreatment(b.beats[0]!,undefined,undefined,7,false,false,{...r,regions:[]}).movement,"detail");
 assert.equal(chooseTreatment({...b.beats[0]!,pacing:"hold"},undefined,undefined,7,false,false,r).movement,"hold");
});
test("localized subject position changes the actual rendered path without losing its region",()=>{
 const b=brief();b.beats.unshift({...b.beats[0]!,id:"hook",purpose:"hook",narration:"The harbor appeared quiet at first.",visualSubjects:[{description:"a photograph of an empty harbor",entityRefs:["harbor"]}]});
 const plans=[.08,.63].map(x=>{const r=record("photo",{regions:localized(x),subjectScores:{"arrival:0":.3,"hook:0":.1}}),intro=record("intro",{subjectScores:{"hook:0":.6,"arrival:0":.1},regions:[]});return buildStudioTimeline(b,voice(b),[asset("photo"),asset("intro")],[r,intro]);});
 const last=(t:StudioTimeline)=>{const shot=t.shots.at(-1)!;assert.equal(shot.kind,"image");if(shot.kind!=="image")throw new Error();assert.equal(shot.composition!.editorial!.movement,"detail");return shot.composition!.layers.find(l=>l.role==="primary")!.animation!.keys.at(-1)!.box;};
 assert.notEqual(last(plans[0]!).x,last(plans[1]!).x);for(const p of plans)validateTimeline(p);
});
test("complete-story search can preserve a uniquely useful later image, independently of upload order",()=>{
 const b=brief();b.beats.push({...b.beats[0]!,id:"inspection",purpose:"explanation"});
 const r=[record("a",{subjectScores:{"arrival:0":.34,"inspection:0":.7}}),record("b",{subjectScores:{"arrival:0":.33,"inspection:0":.2}})];
 const first=planStoryMedia(b,r.map(r=>asset(r.assetId)),r,[6,6]);
 assert.deepEqual(first?.decisions.map(d=>d.assetId),["b","a"]);
 assert.deepEqual(planStoryMedia(b,r.map(r=>asset(r.assetId)).reverse(),[...r].reverse(),[6,6]),first);
});
test("lookahead cannot replace a materially stronger picture merely to avoid repeating it",()=>{
 const b=brief();b.beats.push({...b.beats[0]!,id:"later",purpose:"context"});
 const data=[record("ship",{subjectScores:{"arrival:0":.30,"later:0":.30}}),record("ruins",{subjectScores:{"arrival:0":.277,"later:0":.20}})];
 assert.equal(planStoryMedia(b,data.map(r=>asset(r.assetId)),data,[6,6])?.decisions[0]!.assetId,"ship");
});
test("generated-description agreement is bounded and cannot override a substantially stronger pixel match",()=>{
 const b=brief(),data=[record("strong",{subjectScores:{"arrival:0":.40},captionScores:{"arrival:0":.1}}),record("hallucination",{subjectScores:{"arrival:0":.30},captionScores:{"arrival:0":.9}})];
 const ranked=rankMedia(b,0,0,data.map(r=>asset(r.assetId)),data);assert.equal(ranked[0]!.asset.id,"strong");assert.ok(ranked.every(r=>Math.abs(r.observation)<=.012));
});
test("adaptive opening uses focal geometry and image form while keeping approved type",()=>{
 const b=brief(),r=record("portrait",{width:1200,height:2100,faces:[{x:.6,y:.1,width:.25,height:.2}]});
 const subject=adaptiveOpening(b,r,1080,1920);assert.equal(subject.mode,"subject");assert.equal(subject.layout,"side");
 const blocked=adaptiveOpening(b,{...r,faces:[{x:0,y:.1,width:.8,height:.5}]},1080,1920);assert.equal(blocked.layout,"stacked");
 assert.equal(adaptiveOpening(b,{...r,document:true},1080,1920).mode,"archive");assert.equal(typeRoles.narration.size,90);assert.equal(typeRoles.narration.family,"Baskerville Old Face");
});
test("opening graphics replace complete timed cues, never partial text or adjacent new information",()=>{
 const b=brief(),r=record("photo"),t=buildStudioTimeline(b,voice(b),[asset("photo")],[r]);
 const cue={start:.5,end:1.8,text:"The Quiet Harbor",position:"bottom" as const};
 const g={kind:"title" as const,text:"THE QUIET HARBOR",start:0,end:2,x:.1,y:.1,size:.15,width:.8};t.editorialGraphics=[g];t.captions=[cue];
 assert.ok(captionPresentedByGraphic(cue,t));assert.ok(!studioAss(t).includes("Dialogue: 3,"));assert.equal(t.captions[0]!.text,cue.text);
 assert.match(captionSidecars(t.captions).srt,/00:00:00,500 --> 00:00:01,800\nThe Quiet Harbor/);
 assert.match(captionSidecars(t.captions).vtt,/WEBVTT[\s\S]*The Quiet Harbor/);
 assert.equal(captionPresentedByGraphic({...cue,text:"The Quiet Harbor was empty"},t),false);
 assert.equal(captionPresentedByGraphic({...cue,end:2.2},t),false);
 assert.deepEqual(captionBurns({...cue,end:2.2},t),[{...cue,start:2,end:2.2}],"Resume the same complete cue when the opening leaves; original timestamps stay in the export.");
 t.editorialGraphics=[{...g,text:"THE QUIET",end:1},{...g,text:"HARBOR",start:1}];assert.equal(captionPresentedByGraphic(cue,t),false);
});
test("unreadable documents cannot acquire semantic highlights from a generated description",()=>{
 const b=brief(),r=record("document",{document:true,readableLines:[],understanding:{...record("x").understanding!,caption:"The page says secret orders."}});
 assert.equal(readableDetail(b.beats[0]!,r,"secret orders"),undefined);
 assert.equal(chooseTreatment(b.beats[0]!,undefined,undefined,8,true,false,r).movement,"hold");
});
test("regional evidence cannot verify a named person's identity or override incompatible source context",()=>{
 const b=brief();b.story.entities=[{id:"person",kind:"person",name:"Ada Example",context:"Synthetic name"}];b.beats[0]!.visualSubjects=[{description:"a portrait photograph of Ada Example",entityRefs:["person"]}];
 const r=record("portrait",{formScores:{portrait:.5,photograph:.2},regions:localized()});
 assert.equal(rankMedia(b,0,0,[{...asset("portrait"),context:"Someone else"}],[r]).length,0);
});
test("explicit anonymous portrait intent remains usable without inventing a named identity",()=>{
 const b=brief();b.beats[0]!.visualSubjects=[{description:"an archival portrait photograph of an unidentified crew member",entityRefs:[]}];
 const r=record("portrait",{formScores:{portrait:.5,photograph:.2}});
 assert.equal(rankMedia(b,0,0,[asset("portrait")],[r])[0]!.asset.id,"portrait");
 b.story.entities.push({id:"ada",name:"Ada Example",kind:"person",context:"Synthetic name"});b.beats[0]!.visualSubjects[0]!.description="a portrait photograph of Ada Example";
 assert.equal(rankMedia(b,0,0,[asset("portrait")],[r]).length,0,"Omitting an entity reference cannot bypass supplied named-person protection");
});
test("future reservation uses the same historical-identity eligibility as current selection",()=>{
 const b=brief();b.story.entities.push({id:"ada",name:"Ada Example",kind:"person",context:"Synthetic name"});b.beats[0]!.visualSubjects=[{description:"an archival portrait photograph of an unidentified crew member",entityRefs:[]}];
 b.beats.push({...b.beats[0]!,id:"named",visualSubjects:[{description:"a portrait photograph of Ada Example",entityRefs:["ada"]}]});
 const data=[record("john",{formScores:{portrait:.5,photograph:.2},subjectScores:{"arrival:0":.33,"named:0":.7}}),record("other",{formScores:{portrait:.5,photograph:.2},subjectScores:{"arrival:0":.325,"named:0":.2}})];
 const assets=[{...asset("john"),context:"John Example"},asset("other")];
 assert.equal(rankMedia(b,0,0,assets,data).find(c=>c.asset.id==="john")!.reservation,0);
 assert.equal(rankMedia(b,1,0,assets,data).length,0);
});
test("an automatic held ending retains the same visible photograph's reached framing",()=>{
 const b=brief();b.beats[0]!.purpose="aftermath";b.beats.push({...b.beats[0]!,id:"ending",purpose:"unresolved",pacing:"hold",composition:"auto",narration:"Only the harbor remained."});
 const r=record("photo",{subjectScores:{"arrival:0":.5,"ending:0":.5}}),t=buildStudioTimeline(b,voice(b),[asset("photo")],[r]);
 assert.equal(t.shots.length,2);const [first,last]=t.shots;if(first!.kind!=="image"||last!.kind!=="image")throw new Error("Expected photographs");
 const a=first!.composition!.layers.find(l=>l.role==="primary")!,z=last!.composition!.layers.find(l=>l.role==="primary")!;
 const reached=layerBoxAt(a.animation!.keys,first!.endFrame-first!.startFrame-1);
 assert.deepEqual(layerBoxAt(z.animation!.keys,0),reached);assert.deepEqual(layerBoxAt(z.animation!.keys,last!.endFrame-last!.startFrame-1),reached);assert.equal(z.animation!.enter,0);assert.equal(last!.composition!.transitionIn,0);
});

test("opening copy is explicit and secondary, even when narration starts with a full sentence",()=>{
 const b=brief(),r=record("photo");
 const plan=()=>buildStudioTimeline(b,voice(b),[asset("photo")],[r]);
 const original=plan();
 assert.ok(!original.editorialGraphics?.some(g=>g.kind==="hook"));
 b.story.hook="One last signal";
 const updated=plan(),graphics=updated.editorialGraphics!;
 assert.equal(graphics.filter(g=>g.kind==="hook").map(g=>g.text).join(" "),b.story.hook);
 assert.ok(graphics.find(g=>g.kind==="hook")!.size<graphics.find(g=>g.kind==="title")!.size*.65);
 assert.deepEqual(updated.captions,original.captions);
});

test("unlocalized small photographs develop within their fit without inventing detail",()=>{
 const b=brief(),r=record("photo",{width:410,height:320,regions:[]});
 const t=buildStudioTimeline(b,voice(b),[asset("photo")],[r]);
 const shot=t.shots[0]!;
 assert.ok(shot.kind==="image"&&shot.composition);
 assert.equal(shot.composition.editorial?.movement,"approach");
 assert.equal(shot.composition.editorial?.focalRegion,undefined);
 const keys=shot.composition.layers[0]!.animation!.keys;
 assert.ok(keys.at(-1)!.box.width-keys.at(-2)!.box.width>.02);
});

test("only an explicit capture date conflicts with a single linked year",()=>{
 const b=brief(),r=record("a");
 b.story.entities.push({id:"year",name:"1912",kind:"date",context:"Scene year"});
 b.beats[0]!.visualSubjects[0]!.entityRefs.push("year");
 const eligible=(context:string)=>rankMedia(b,0,0,[{...asset("a"),context}],[r]).length;
 assert.equal(eligible("Captured: 1915. Archive"),0);
 assert.equal(eligible("Published 1915"),1);
 assert.equal(eligible("Photographed 1912"),1);
 b.story.entities.at(-1)!.name="1912 to 1915";
 assert.equal(eligible("Captured: 1915"),1);
});
test("related short explanation continues, a place alone does not establish a callback",()=>{
 const b=brief(),first=b.beats[0]!;
 b.beats.push({...first,id:"detail",purpose:"explanation"});
 const data=[record("a",{subjectScores:{"arrival:0":.32,"detail:0":.30}}),record("b",{subjectScores:{"arrival:0":.26,"detail:0":.302}})];
 const plan=planStoryMedia(b,data.map(r=>asset(r.assetId)),data,[4,4])!;
 assert.deepEqual(plan.decisions.map(d=>d.assetId),["a","a"]);
 b.beats[1]!.visualSubjects=[{description:"a photograph of lighthouse windows",entityRefs:["harbor"]}];
 assert.equal(storyLink(b,1).kind,"introduce");
 b.beats.push({...first,id:"return",purpose:"resolution"});
 assert.equal(storyLink(b,2).kind,"return");
});
test("late subject mentions cannot trigger an earlier unrelated conjunction",()=>{
 const beat=brief().beats[0]!;
 beat.visualSubjects.push({description:"a photograph of the cabin",entityRefs:["harbor"]});
 const words=[{text:"and",start:1},{text:"cabin",start:4}];
 assert.equal(spokenReveal(beat,1,words,0,4.5),undefined);
 assert.equal(spokenReveal(beat,1,words,0,6),4);
});

test("weak print classification yields to repeated scene evidence only without readable lines",()=>{
 const r=record("scene",{document:true,formScores:{photograph:.23,document:.25}});
 r.understanding!.objects=[{label:"person",repeatability:.8,region:{x:.3,y:.1,width:.2,height:.5}}];
 assert.equal(visualForm(r),"photograph");
 r.understanding!.caption="A newspaper page showing a crowd";
 assert.equal(visualForm(r),"document");
});
test("reserve a dual-purpose view when the later revelation has a close alternative too",()=>{
 const b=brief(),first=b.beats[0]!;
 b.beats.push({...first,id:"disclosure",purpose:"revelation",visualSubjects:[{description:"broken windows",entityRefs:[]}]});
 const data=[record("both",{subjectScores:{"arrival:0":.30,"disclosure:0":.31}}),record("plain",{subjectScores:{"arrival:0":.297,"disclosure:0":.20}}),record("later",{subjectScores:{"arrival:0":.16,"disclosure:0":.32}})];
 const plan=planStoryMedia(b,data.map(d=>asset(d.assetId)),data,[6,6]);
 assert.deepEqual(plan?.decisions.map(d=>d.assetId),["plain","later"]);
});
test("a context fragment cannot dominate the whole requested subject",()=>{
 const b=brief();
 const data=[record("subject",{subjectScores:{"arrival:0":.32},contextScores:{"arrival:0":.2}}),record("setting",{subjectScores:{"arrival:0":.27},contextScores:{"arrival:0":.42}})];
 assert.equal(rankMedia(b,0,0,data.map(d=>asset(d.assetId)),data)[0]!.asset.id,"subject");
});

import {canonicalNarration,parseProductionBrief,photoSourceSchema} from "@dark-archive/shared";
import {sourceWarnings,visualQueries} from "../apps/server/src/studio/editorial.js";
import {readFileSync} from "node:fs";
test("authoring example parses with narration isolated from hook and linked context",()=>{
 const prompt=readFileSync("docs/production-brief.md","utf8");
 const pkg=parseProductionBrief(prompt.slice(prompt.indexOf("{"),prompt.lastIndexOf("}")+1));
 assert.equal(canonicalNarration(pkg),"The station register listed every train except one.\n\nThe inquiry never established why that train was missing.");
 assert.equal(pkg.direction.soundEffects,"off");
 assert.match(visualQueries(pkg)["context:arrival:0"]!,/Station name/);
 assert.equal(storyLink(pkg,1).origin,0);
 pkg.beats[0]!.callbackTo="return";
 assert.throws(()=>parseProductionBrief(pkg),/earlier beat/);
});
test("strict sources reject invalid ranges, unsafe protocols and unsupported fields",()=>{
 for(const value of [{capture:{from:1930,to:1911},certainty:"documented"},{url:"file:///private"},{capture:{from:1940,to:1940}},{path:"outside"}])assert.equal(photoSourceSchema.safeParse(value).success,false);
});
test("documented intervals constrain eligibility while approximate and missing years remain candidates",()=>{
 const b=brief();b.story.period={from:1930,to:1940};
 const a=asset("v"),r=record("v");
 a.source={capture:{from:1941,to:1950},certainty:"documented"};
 assert.equal(rankMedia(b,0,0,[a],[r]).length,0);
 assert.match(sourceWarnings(b,[a]).join(" "),/excluded/);
 a.source.certainty="approximate";
 assert.equal(rankMedia(b,0,0,[a],[r]).length,1);
 a.source.certainty="documented";b.beats[0]!.visualSubjects[0]!.period={from:1950,to:1951};
 assert.equal(rankMedia(b,0,0,[a],[r]).length,1);
});
test("a supplied reconstruction cannot substitute for a photographic request",()=>{
 const a=asset("v");a.source={kind:"illustration"};
 assert.equal(rankMedia(brief(),0,0,[a],[record("v")]).length,0);
});
test("an object reference disambiguates visually similar documents within a bounded pixel margin",()=>{
 const b=brief();b.version="1.1";b.story.entities=[{id:"ledger",name:"Port ledger",kind:"object",context:"Record of arrivals"}];
 b.beats[0]!.visualSubjects=[{description:"a scanned document of port records",entityRefs:["ledger"]}];
 const a=asset("a"),c=asset("c");c.source={subject:"Port ledger"};
 const plan=(match:number)=>planStoryMedia(b,[a,c],[record("a",{document:true,subjectScores:{"arrival:0":.31}}),record("c",{document:true,subjectScores:{"arrival:0":match}})],[5])!.decisions[0]!.assetId;
 assert.equal(plan(.282),"c");assert.equal(plan(.22),"a");
 c.source=undefined;assert.equal(plan(.282),"a");
});
test("source review and planning stay stable across upload permutations",()=>{
 const b=brief(),assets=[asset("a"),asset("z")];
 assets.forEach(a=>{a.originalName=a.id;a.source={kind:"illustration"};});
 assert.deepEqual(sourceWarnings(b,assets),sourceWarnings(b,[...assets].reverse()));
});

import {reviewCoverage} from "../apps/server/src/studio/coverage.js";
test("coverage pressure favors a newly supported view, protects directed holds and ignores near duplicates",()=>{
 const b=brief(),first=b.beats[0]!;
 b.beats.push({...first,id:"inspect",purpose:"explanation",visualSubjects:[{description:"a photograph of a vehicle beside the harbor with an open cabin",entityRefs:["harbor"]}]});
 const a=record("old",{subjectScores:{"arrival:0":.38,"inspect:0":.31}}),c=record("fresh",{subjectScores:{"arrival:0":.2,"inspect:0":.30}});
 c.understanding!.caption="The open cabin.";
 const pick=()=>planStoryMedia(b,[asset("old"),asset("fresh")],[a,c],[4,5])!.decisions[1]!;
 assert.equal(pick().assetId,"fresh");
 b.beats[1]!.pacing="hold";assert.equal(pick().assetId,"old");
 b.beats[1]!.pacing="measured";a.nearDuplicates=["fresh"];c.nearDuplicates=["old"];assert.equal(pick().assetId,"old");
 c.nearDuplicates=[];a.nearDuplicates=[];c.understanding!.caption="Unrelated";assert.equal(pick().assetId,"old");
});
test("counted finds use supplied evidence without asserting that unseen evidence is absent",()=>{
 const b=brief(),a=asset("photo"),v=record("photo");
 b.beats[0]!.narration="Police recovered two cameras.";
 const gap=()=>reviewCoverage(b,[a],[v]).find(r=>r.subject==="two cameras");
 assert.equal(gap()?.level,"uncertain");
 a.source={subject:"Pair of cameras"};assert.equal(gap(),undefined);
 a.source.kind="illustration";assert.equal(gap()?.level,"uncertain");
});
test("an uncertain reference can request a map without blocking automatic planning",()=>{
 const b=brief();b.beats[0]!.visualSubjects[0]!.description="a map of the coastal route";
 assert.equal(reviewCoverage(b,[],[])[0]!.need?.kind,"map");
 const input=structuredClone(b);input.beats[0]!.visualSubjects[0]!.period={from:1951,to:1920};
 assert.throws(()=>parseProductionBrief(input),/Start year/);
 assert.throws(()=>parseProductionBrief({...b,story:{...b.story,hook:"x".repeat(121)}}));
 assert.throws(()=>parseProductionBrief({...b,story:{...b.story,sources:[{url:"invalid",title:"Test",supports:"Source"}]}}));
});
test("connected subject development does not create a gap solely because of exposure",()=>{
 const b=brief(),first=b.beats[0]!;
 b.beats.push({...first,id:"again",narration:"Its open door showed the cabin.",purpose:"explanation",visualSubjects:[{description:"a vehicle in the harbor with an open door",entityRefs:["harbor"]}]});
 const r=record("same",{subjectScores:{"arrival:0":.31,"again:0":.32}});
 const timeline=buildStudioTimeline(b,voice(b),[asset("same")],[r]);
 assert.equal(timeline.coverage?.some(row=>row.repeatedSeconds!==undefined),false);
});
test("weak evidence stays uncertain while a date conflict excludes the source",()=>{
 const b=brief(),a=asset("v"),r=record("v",{subjectScores:{"arrival:0":.12}});
 assert.equal(reviewCoverage(b,[a],[r])[0]!.level,"uncertain");
 b.story.period={from:1880,to:1881};
 a.source={capture:{from:1913,to:1913},certainty:"documented"};
 const row=reviewCoverage(b,[a],[r])[0]!;
 assert.equal(row.level,"missing");assert.match(row.reason,/capture dates/);
});

test("spoken consequences can justify a contextual group portrait, never a face count alone",()=>{
 const b=brief();
 b.beats[0]!.narration="People died aboard the Harbor ferry.";
 const group=asset("group"),scene=asset("scene");
 const face={x:.1,y:.1,width:.1,height:.1};
 const records=[record("scene"),record("group",{faces:[face,{...face,x:.6}],subjectScores:{"arrival:0":.23}})];
 const pick=(seconds=5)=>planStoryMedia(b,[group,scene],records,[seconds])!.decisions[0]!.assetId;
 assert.equal(pick(),"scene");
 group.context="Group portraits of Harbor ferry victims";
 assert.equal(pick(),"group");
 assert.equal(pick(1),"scene");
 group.context="Unverified portraits of Harbor ferry victims";
 assert.equal(pick(),"scene");
});

test("a title source develops into corroborated context without a mid-clause cut",async()=>{
 const {continuityWarnings}=await import("../apps/server/src/studio/cinematic.js");
 const b=brief(),beat=b.beats[0]!;
 beat.purpose="hook";
 beat.narration="The Harbor ferry had been sailing across the water when several people died aboard the vessel.";
 beat.emphasis=["people died"];
 const group=asset("group"),scene=asset("scene");
 group.context="Group portraits of Harbor ferry victims";
 const face={x:.1,y:.1,width:.1,height:.1};
 const records=[record("scene"),record("group",{faces:[face,{...face,x:.6}],subjectScores:{"arrival:0":.23}})];
 const t=buildStudioTimeline(b,voice(b),[scene,group],records);
 assert.equal(t.opening?.heroAssetId,"scene");
 assert.equal(t.shots.length,1);
 const shot=t.shots[0]!;
 assert(shot.kind==="image"&&shot.composition);
 const hero=shot.composition.layers.find(l=>l.role==="hero")!.animation!;
 const incoming=shot.composition.layers.find(l=>l.assetId==="group")!.animation!;
 assert(hero.fadeIn>0&&hero.exit>=shot.endFrame);
 assert(incoming.enter>0&&incoming.fadeIn>0);
 assert(hero.keys.at(-1)!.box.y<hero.keys[0]!.box.y);
 assert.deepEqual(continuityWarnings(t,records),[]);
 incoming.enter=shot.endFrame-1;
 assert(continuityWarnings(t,records).some(w=>w.includes("interrupted")));
 assert.equal(planStoryMedia(b,[scene,group],records,[3])!.decisions[0]!.assetId,"scene");
});

test("short reflections can sustain a close match but respect a requested return",()=>{
 const b=brief(),base=b.beats[0]!;
 b.beats=["pier","harbor","waves","echo"].map((id,i)=>({...base,id,purpose:i===3?"aftermath":"development"}));
 const earlier=record("earlier",{subjectScores:{"pier:0":.4,"harbor:0":.4,"waves:0":.15,"echo:0":.30}});
 const current=record("current",{subjectScores:{"pier:0":.12,"harbor:0":.12,"waves:0":.4,"echo:0":.28}});
 const plan=(seconds:number)=>planStoryMedia(b,[asset("earlier"),asset("current")],[earlier,current],[5,4,5,seconds])!.decisions.at(-1)!;
 assert.equal(plan(2.5).assetId,"current");
 assert.equal(plan(5).assetId,"earlier");
 b.beats[3]!.callbackTo="pier";
 assert.equal(plan(2.5).assetId,"earlier");
});

test("a montage and embedded view cannot masquerade as unrelated fresh evidence",()=>{
 const b=brief();
 const photos=[asset("page"),asset("photo"),asset("crop")];
 const sharedPhotos=[{ids:["photo","crop"],span:[.71,.4],inliers:32}];
 const observations=[record("page",{panelCount:4,sharedPhotos:[]}),record("photo",{sharedPhotos}),record("crop",{sharedPhotos})];
 const result=rankMedia(b,0,0,photos,observations,["photo"]);
 const score=(id:string)=>result.find(c=>c.asset.id===id)!.score;
 assert.ok(score("page")<score("photo"));
 const fresh=rankMedia(b,0,0,photos,observations).find(c=>c.asset.id==="crop")!;
 assert.ok(score("crop")<fresh.score);
});

test("a long quiet beat can reveal distinct evidence at a complete clause with caption space",()=>{
 const b=brief(),beat=b.beats[0]!;
 beat.pacing="hold";
 beat.narration="We looked out across the harbor for the last time. A lighthouse stood alone near the shore above the wreckage.";
 beat.visualSubjects.push({description:"a photograph of a lighthouse",entityRefs:["harbor"]});
 const records=["pier","light"].map((id,i)=>record(id,{sharedPhotos:[],subjectScores:{"arrival:0":i?.21:.34,"arrival:1":i?.34:.21}}));
 const n=voice(b),timeline=buildStudioTimeline(b,n,records.map(r=>asset(r.assetId)),records);
 assert.equal(timeline.shots.length,2);
 assert.equal(timeline.shots[1]!.startFrame,Math.round(n.words[11]!.start*timeline.fps));
 assert.ok(timeline.shots[1]!.kind==="image"&&timeline.shots[1]!.assetId==="light");
 assert.equal(timeline.totalFrames,Math.ceil(n.duration*timeline.fps));
});

import {chooseHandoff,spokenAccent} from "../apps/server/src/studio/transitions.js";
import {continueSharedImages} from "../apps/server/src/studio/cinematic.js";
import type {ImageShot,EditorialGraphic} from "@dark-archive/shared";
function transitionFixture(){
 const b=brief();
 const t=buildStudioTimeline(b,voice(b),[asset("harbor")],[record("harbor")]);
 const first=t.shots[0] as ImageShot,second=structuredClone(first);
 delete t.opening;
 second.id="incoming";second.assetId="pier";
 second.startFrame=first.endFrame;second.endFrame=first.endFrame*2;
 second.composition!.layers[0]!.assetId="pier";
 for(const s of [first,second]){
  const a=s.composition!.layers[0]!.animation!;
  a.enter=0;a.fadeIn=0;a.exit=first.endFrame+30;a.fadeOut=0;
  s.composition!.transitionIn=0;
 }
 t.shots=[first,second];t.totalFrames=second.endFrame;
 const g:EditorialGraphic={kind:"emphasis",text:"One empty cabin.",start:first.endFrame/30-2,end:first.endFrame/30,x:.1,y:.42,width:.8,size:.08};
 return {first,second,t,b,g};
}
test("standalone type yields a bounded photographic entrance without a second fade",()=>{
 const {first,second,g}=transitionFixture();
 first.composition!.layers[0]!.animation!.exit=first.endFrame-60;
 const choice=chooseHandoff(first,second,record("pier"),30,g);
 assert.equal(choice.kind,"type-reveal");
 assert.ok(choice.frames>=6&&choice.frames<=17);
 second.composition!.layers[0]!.animation!.fadeIn=7;
 assert.equal(chooseHandoff(first,second,record("pier"),30,g).frames,0);
});
test("reading time and an imminent secondary reveal take priority over a dissolve",()=>{
 const {first,second}=transitionFixture();
 second.endFrame=second.startFrame+35;
 assert.equal(chooseHandoff(first,second,record("pier"),30).frames,0);
 second.endFrame=second.startFrame+210;
 const extra=structuredClone(second.composition!.layers[0]!);
 extra.role="context";extra.animation!.enter=22;
 second.composition!.layers.push(extra);
 assert.equal(chooseHandoff(first,second,record("pier"),30).frames,0);
});
test("validation rejects a transition interrupted by an early exit",()=>{
 const {second,t}=transitionFixture();
 second.composition!.transitionIn=12;
 second.handoff={kind:"dissolve",frames:12,reason:"test"};
 second.composition!.layers[0]!.animation!.exit=10;
 assert.throws(()=>validateTimeline(t),/Interrupted or stacked/);
});
test("a continuing moving photograph eases from its actual endpoint without a restart",()=>{
 const {first,second,t,b}=transitionFixture();
 const old=first.composition!.layers[0]!,next=second.composition!.layers[0]!;
 second.assetId=next.assetId=old.assetId;
 const start={x:.1,y:.2,width:.8,height:.4},end={x:.05,y:.15,width:.9,height:.45};
 old.animation!.keys=[{frame:0,box:end},{frame:first.endFrame-1,box:start}];
 next.animation!.keys=[{frame:0,box:end},{frame:first.endFrame-1,box:end}];
 second.composition!.editorial!.movement="approach";
 continueSharedImages(t,b,true);
 assert.deepEqual(next.animation!.keys[0]!.box,start);
 assert.ok(layerBoxAt(next.animation!.keys,30).width<.82);
 assert.deepEqual(next.animation!.keys.at(-1)!.box,end);
});
test("spoken accent requires an exact authored phrase and time to settle",()=>{
 const b=brief();b.beats[0]!.narration="One empty cabin.";
 const n=voice(b),{g}=transitionFixture();g.start=0;g.end=1.8;
 assert.equal(spokenAccent(g,n,["empty cabin"])?.offsetMs,960);
 assert.equal(spokenAccent(g,n,["empty"]),undefined);
 g.end=1.18;assert.equal(spokenAccent(g,n,["empty cabin"]),undefined);
});

test("a marker discussing correspondence is neither a letter nor a family portrait",()=>{
 const b=brief();
 const marker=record("sign");
 marker.understanding!.caption="A blue sign that says farewell letters to their family.";
 marker.readableLines=[{text:"Farewell letters",region:{x:.2,y:.2,width:.5,height:.1},confidence:1}];
 const letter=record("paper", {document:true,subjectScores:{"arrival:0":.23}});
 letter.understanding!.caption="A handwritten letter on folded paper.";
 const sign={...asset("sign"),context:"Archive of farewell letters"};
 const request=b.beats[0]!.visualSubjects[0]!;
 request.description="Original handwritten farewell letters";
 assert.deepEqual(rankMedia(b,0,0,[sign,asset("paper")],[marker,letter]).map(c=>c.asset.id),["paper"]);
 request.description="Family photograph";
 assert.equal(rankMedia(b,0,0,[sign],[marker]).length,0);
 request.description="The memorial commemorating the families";
 assert.equal(rankMedia(b,0,0,[sign],[marker])[0]?.coverage.level,"supporting");
});

test("a drawing corroborated by diagram scores stays available despite a higher generic print score",()=>{
 const b=brief();b.version="1.1";
 b.beats[0]!.visualSubjects[0]!.description="Technical diagram of the building";
 const view=record("plan",{document:true,formScores:{document:.27,diagram:.25,photograph:.22,map:.2,portrait:.15,illustration:.2}});
 view.understanding!.caption="A drawing of a floor plan.";
 assert.equal(visualForm(view),"diagram");
 assert.equal(rankMedia(b,0,0,[asset("plan")],[view]).length,1);
});

test("an unrelated collection cannot pass review on a placeholder and matching context is usable",async()=>{
 const {evaluateEdit,regression}=await import("../apps/server/src/studio/self-review.js");
 const b=brief();
 b.beats[0]!.visualSubjects[0]!.description="An original handwritten letter";
 const data=[record("shore",{subjectScores:{"arrival:0":.08},beatScores:{arrival:.06}})];
 const assets=[asset("shore")];
 const plan=()=>buildStudioTimeline(b,voice(b),assets,data);
 const bad=evaluateEdit(plan(),b,assets,data);
 assert.ok(bad.defects.some(d=>d.includes("needs media")));
 data[0]!.subjectScores["arrival:0"]=.24;data[0]!.beatScores.arrival=.26;
 const t=plan(),good=evaluateEdit(t,b,assets,data);
 assert.ok(t.shots.every(s=>s.kind==="image"));
 assert.notEqual(t.coverage?.[0]?.level,"direct");
 assert.equal(good.defects.length,0);
 assert.ok(regression(good,bad));
});

test("extended imperfect narration develops a distinct view at a sentence boundary",()=>{
 const b=brief();
 b.beats[0]!.narration="The boat waited near the harbor until the last passengers had left the pier. By then the rain was coming down so heavily that the lamps could barely be seen.";
 const media=[asset("pier"),asset("boat")];
 const data=media.map(a=>record(a.id,{sharedPhotos:[]}));
 const t=buildStudioTimeline(b,voice(b),media,data);
 assert.equal(new Set(t.shots.map(s=>s.kind!=="slate"&&s.assetId)).size,2);
 assert.equal(t.shots[1]?.startFrame,Math.round(voice(b).words[14]!.start*30));
});

test("independent collage views retain parent provenance in the source audit",async()=>{
 const {sourceAudit}=await import("../apps/server/src/studio/self-review.js");
 const b=brief(),page=asset("spread"),child=asset("view");
 child.derivation={parentId:page.id,pixels:[10,10,440,350],sharpness:90,edgeSupport:.9,version:"panels-v1"};
 const records=[record(page.id,{panelCount:4,sharedPhotos:[]}),record(child.id,{sharedPhotos:[]})];
 const t=buildStudioTimeline(b,voice(b),[page,child],records);
 const audit=sourceAudit(t,b,[page,child],records);
 assert.equal(audit.length,1);
 assert.deepEqual(audit[0]?.used,[child.id]);
});

test("panel search recognizes series wording but leaves newspaper layouts intact",async()=>{
 const {mayContainPanels}=await import("../apps/server/src/studio/analysis.js");
 assert.ok(mayContainPanels("A series of pictures are on a wall."));
 assert.ok(mayContainPanels("Four sepia photographs of a harbor."));
 assert.equal(mayContainPanels("A newspaper article with four photographs."),false);
 assert.equal(mayContainPanels("A photograph of a building with four windows."),false);
});

test("pre-speech coverage cannot use a marker or a conflicting date to fill a missing letter",async()=>{
 const {missingPassages}=await import("../apps/server/src/studio/editorial.js");
 const b=brief(),view=b.beats[0]!.visualSubjects[0]!;
 view.description="Surviving letters from the expedition";
 view.period={from:1915,to:1918};
 const marker=record("plaque");
 marker.understanding!.caption="A plaque that reads Letters from the expedition";
 const scene=asset("port");
 scene.source={capture:{from:2019,to:2019},certainty:"documented"};
 const photos=[asset("plaque"),scene],records=[marker,record("port")];
 assert.equal(missingPassages(b,photos,records).length,1);
 delete scene.source;
 assert.deepEqual(missingPassages(b,photos,records),[]);
});

test("final coverage rejects unresolved slates independently of decoding",async()=>{
 const {checkRenderedCoverage}=await import("../apps/server/src/studio/quality.js");
 const b=brief(),t=buildStudioTimeline(b,voice(b),[],[]);
 await assert.rejects(checkRenderedCoverage("not-rendered",t,[]),/Unresolved media slot/);
});

test("incidental podium signage cannot turn a ceremony into a historical marker or a carnival",async()=>{
 const {physicalForm}=await import("../apps/server/src/studio/editorial.js");
 const event=record("assembly",{sharedPhotos:[]});
 event.understanding!.caption="A group of men and women outside. The men wear suits and ties. A podium has a sign on it.";
 assert.notEqual(physicalForm(event),"marker");
 const b=brief(),view=b.beats[0]!.visualSubjects[0]!;
 view.description="An entrance with sideshow banners and crowds of visitors";
 const midway=rankMedia(b,0,0,[asset("assembly")],[event])[0]!;
 view.description="A public funeral and burial ceremony";
 const ceremony=rankMedia(b,0,0,[asset("assembly")],[event])[0]!;
 assert.ok(ceremony.score>midway.score+.05);
 b.beats.push({...structuredClone(b.beats[0]!),id:"final",purpose:"resolution"});
 view.description="Crowds of visitors outside a park";
 assert.equal(rankMedia(b,0,0,[asset("assembly")],[event]).length,0);
 assert.equal(rankMedia(b,1,0,[asset("assembly")],[event]).length,1);
});

test("related evidence selected at a clause boundary develops as a staggered pair",()=>{
 const b=brief(),base=b.beats[0]!;
 b.beats=[{...base,id:"first",purpose:"hook",narration:"The harbor was silent."},
   {...base,narration:"The vehicle stood near the water as the morning light began to fade. The crew then searched the nearby pier for signs of the missing boat.",
    visualSubjects:[base.visualSubjects[0]!,{description:"a photograph of the pier at the harbor",entityRefs:["harbor"]}]}];
 const assets=["opening","vehicle","pier"].map(asset);
 const data=assets.map((a,i)=>record(a.id,{sharedPhotos:[],subjectScores:{"first:0":i===0?.4:.1,"arrival:0":i===1?.4:.1,"arrival:1":i===2?.4:.1}}));
 const t=buildStudioTimeline(b,voice(b),assets,data);
 const shot=t.shots.find(s=>s.beatId==="arrival");
 assert.ok(shot?.kind==="image"&&shot.composition);
 assert.equal(shot.composition.editorial?.revealTreatment,"layer");
 const [lead,next]=shot.composition.layers;
 assert.equal(lead!.assetId,"vehicle");assert.equal(next!.assetId,"pier");
 assert.ok(next!.animation!.enter>0&&next!.animation!.fadeIn>0);
 assert.ok(lead!.animation!.exit>next!.animation!.enter+next!.animation!.fadeIn);
 assert.equal(shot.startFrame+next!.animation!.enter,Math.round(voice(b).words[17]!.start*30));
});

test("a short authored sentence can punctuate the end of a measured photograph without a second caption",()=>{
 const b=brief(),base=b.beats[0]!;
 b.beats=[{...base,id:"first",purpose:"hook",narration:"The harbor was silent."},
   {...base,purpose:"escalation",narration:"The crew watched the empty channel from the pier. Nothing came back.",emphasis:["Nothing came back"]},
   {...base,id:"last",narration:"The search began at dawn."}];
 const assets=["opening","pier","boat"].map(asset);
 const data=assets.map((a,i)=>record(a.id,{sharedPhotos:[],subjectScores:{"first:0":i===0?.4:.1,"arrival:0":i===1?.4:.1,"last:0":i===2?.4:.1}}));
 const t=buildStudioTimeline(b,voice(b),assets,data);
 const g=t.editorialGraphics?.find(g=>g.kind==="emphasis");
 assert.equal(g?.text,"Nothing came back.");
 const cue=t.captions.find(c=>c.text===g?.text)!;
 assert.equal(g?.start,cue.start);
 assert.deepEqual(captionBurns(cue,t),[]);
 const next=t.shots.at(-1);
 assert.ok(next?.kind==="image"&&next.handoff?.kind==="type-reveal");
 assert.ok(g?.accent);
});

import {closureEvidence} from "../apps/server/src/studio/closure.js";
import {timingReview,titleSeconds,viewSeconds} from "../apps/server/src/studio/timing.js";

test("title pages reserve animation and settled reading separately",()=>{
 assert.ok(titleSeconds("A Lost Vessel",2)>=3.12);
 assert.ok(titleSeconds("The Unexplained Disappearance of Expedition 1874",4)>titleSeconds("A Lost Vessel",2));
 assert.ok(titleSeconds("One small title",3,2)>=6.24);
 const b=brief(),t=buildStudioTimeline(b,voice(b),[asset("a")],[record("a",{sharedPhotos:[]})]);
 const g=t.editorialGraphics!.find(g=>g.kind==="title")!;
 assert.equal(timingReview(t,[]).shortTitle,false);
 g.end=g.start+2.7;
 assert.equal(timingReview(t,[]).shortTitle,true);
});
test("view policy reserves settled time for reading and rejects clipped layer exits",()=>{
 const b=brief(),r=record("boat",{sharedPhotos:[]});
 assert.ok(viewSeconds({...r,document:true},true)>viewSeconds(r));
 const t=buildStudioTimeline(b,voice(b),[asset("boat")],[r]);
 const shot=t.shots[0]!;
 assert.ok(shot.kind==="image"&&shot.composition);
 const a=shot.composition.layers[0]!.animation!;
 a.exit=shot.endFrame+2;a.fadeOut=10;
 assert.throws(()=>validateTimeline(t),/Interrupted layer exit/);
});
test("inscription corroboration supports closure without assigning a capture or death date",()=>{
 const b=brief(),beat=b.beats[0]!;
 beat.purpose="resolution";beat.narration="The crew found her remains in May.";
 b.story.entities.push({id:"pilot",kind:"person",name:"Nora Evans",context:"The missing pilot"});
 beat.visualSubjects[0]!.entityRefs=["pilot"];
 const stone=asset("stone"),r=record("stone",{document:true,inscriptionLines:["MAY 1941"]});
 r.understanding!.caption="A headstone reading Nora. May 1941.";
 const find=()=>closureEvidence(b,[stone],[r]);
 assert.equal(find().length,0);
 r.inscriptionLines=["EVANS","May 1941"];
 assert.match(find()[0]!.reason,/Context only/);
 r.understanding!.caption="A headstone with flowers.";
 assert.equal(find().length,0);
 r.inscriptionLines=["NORA EVANS","May 1941"];
 assert.equal(find().length,1);
 beat.visualSubjects[0]!.period={from:1941,to:1941};
 stone.source={capture:{from:1990,to:1990},certainty:"documented"};
 assert.equal(find().length,0);
 delete stone.source;beat.narration="She boarded the boat in May.";
 assert.equal(find().length,0);
});
test("repeated closing view yields to identified context only after a complete sentence",()=>{
 const b=brief(),beat=b.beats[0]!;
 b.story.entities.push({id:"pilot",kind:"person",name:"Nora Evans",context:"Pilot"});
 beat.visualSubjects[0]!.entityRefs=["pilot"];
 b.beats.push({...beat,id:"end",purpose:"resolution",pacing:"hold",narration:"The crew found her remains in May. Her family held a service in the village."});
 const r=record("stone",{sharedPhotos:[],inscriptionLines:["NORA EVANS"],subjectScores:{"end:0":.29}});
 r.understanding!.caption="A headstone in a cemetery.";
 const produce=()=>buildStudioTimeline(b,voice(b),[asset("pier"),asset("stone")],
  [record("pier",{sharedPhotos:[],subjectScores:{"arrival:0":.4,"end:0":.4}}),r]);
 const t=produce(),last=t.shots.at(-1)!;
 assert.ok(last.kind==="image"&&last.assetId==="stone");
 assert.match(last.reason,/^Context only/);
 assert.ok(last.startFrame>t.beats.at(-1)!.start*t.fps);
 r.inscriptionLines=["1941"];
 assert.equal(produce().shots.some(s=>s.kind==="image"&&s.assetId==="stone"),false);
});
import {refineEdit} from "../apps/server/src/studio/self-review.js";
import {readingWindow} from "../apps/server/src/studio/timing.js";

test("a late expansion is repaired without changing the spoken edit or cutting a slow sweep",()=>{
 const b=brief(),assets=[asset("a")],records=[record("a",{sharedPhotos:[]})];
 const t=buildStudioTimeline(b,voice(b),assets,records);
 const s=t.shots[0]!;
 assert.ok(s.kind==="image"&&s.composition);
 const l=s.composition.layers[0]!,a=l.animation!,n=s.endFrame-s.startFrame;
 const box=a.keys[0]!.box,land={...box,x:box.x+.2};
 a.keys=[{frame:0,box},{frame:n-1,box:land}];
 assert.equal(readingWindow(l,n,0,t.fps).arrival,undefined);
 assert.equal(readingWindow(l,n,0,t.fps,[structuredClone(l)]).seconds,0);
 a.keys=[{frame:0,box},{frame:n-26,box:{...box,x:box.x+.04}},{frame:n-8,box:land},{frame:n-1,box:land}];
 const original=structuredClone(t);
 assert.deepEqual(timingReview(t,records).rushed,[s.id]);
 const {timeline,review}=refineEdit(t,b,assets,records,()=>assert.fail(),validateTimeline);
 assert.deepEqual(t,original);
 assert.equal(review.attempts.length,1); assert.ok(!review.decision.startsWith("Retain"),review.attempts[0]!.reason);
 assert.deepEqual(timingReview(timeline,records).unreadable,[]);
 assert.deepEqual(timeline.captions,t.captions);
 assert.deepEqual(timeline.editorialGraphics,t.editorialGraphics);
 assert.equal(timeline.totalFrames,t.totalFrames);
 a.keys[1]!.box=box;
 const rejected=refineEdit(t,b,assets,records,()=>assert.fail(),validateTimeline);
 assert.equal(rejected.timeline,t);
 assert.match(rejected.review.attempts[0]!.reason,/stagnant/);
 a.keys=[{frame:0,box},{frame:n-1,box}];
 a.fadeIn=n-5;
 assert.ok(timingReview(t,records).unreadable.some(x=>x.includes("disappears")));
});
import {requiredIssues,claimConflict} from "../apps/server/src/studio/opportunities.js";

test("a year-only slug cannot replace the year of a spoken two-cue date",()=>{
 const b=brief(),t=buildStudioTimeline(b,voice(b),[asset("a")],[record("a")]);
 const first={...t.captions[0]!,text:"On January thirtieth,",start:0,end:1.405};
 const second={...first,text:"1925,",start:first.end,end:2.949};
 t.captions=[first,second];
 const g={...t.editorialGraphics![0]!,kind:"context" as const,start:0,end:3.23,text:"1925 / Sand Cave"};
 t.editorialGraphics=[g];
 assert.deepEqual(t.captions.flatMap(c=>captionBurns(c,t)),t.captions);
 assert.match(captionSidecars(t.captions).vtt,/January thirtieth,[\s\S]*1925/);
 t.editorialGraphics=[{...g,kind:"emphasis",text:"1925",start:1.8,end:2.5}];
 assert.deepEqual(captionBurns(second,t),[second]);
 t.editorialGraphics=[{...g,text:"On January thirtieth, 1925"}];
 assert.deepEqual(t.captions.flatMap(c=>captionBurns(c,t)),[]);
});

test("mandatory originals need recognizable continuous exposure and cannot inherit a panel or duplicate",()=>{
 const b=brief(),a={...asset("a"),mustInclude:true},r=record("a",{sharedPhotos:[]});
 const t=buildStudioTimeline(b,voice(b),[a],[r]);
 assert.deepEqual(requiredIssues(t,[a],[r],b),[]);
 const s=t.shots[0]!;
 assert.ok(s.kind==="image"&&s.composition);
 const layer=s.composition.layers[0]!;
 layer.assetId="panel";
 assert.match(requiredIssues(t,[a],[r],b)[0]!,/Must include/);
 layer.assetId=a.id;
 const path=layer.animation!;
 path.exit=15;
 assert.equal(requiredIssues(t,[a],[r],b).length,1);
 path.exit=s.endFrame;
 for(const k of path.keys)k.box={x:.3,y:.3,width:.15,height:.1};
 assert.equal(requiredIssues(t,[a],[r],b).length,1);
});

test("contradictory lettering blocks mandatory inclusion before narration",()=>{
 const b=brief(),a={...asset("a"),mustInclude:true};
 b.beats[0]!.narration="Investigators couldn't determine the exact cause.";
 const r=record("a",{inscriptionLines:["A MATHEMATICAL ERROR","ACCIDENTALLY PUNCTURED THE MINE"]});
 assert.throws(()=>buildStudioTimeline(b,voice(b),[a],[r]),/Must include.*cause/);
 b.beats[0]!.narration="There were 17 survivors.";
 assert.match(claimConflict(b,{...r,inscriptionLines:["19 survivors"]})!,/count/);
 assert.equal(claimConflict(b,{...r,inscriptionLines:["17 survivors"]}),undefined);
});

test("an airborne observation cannot illustrate a collapsed aircraft",async()=>{
 const {incompatibleObject}=await import("../apps/server/src/studio/editorial.js");
 const r=record("air");
 r.understanding!.caption="A balloon in the air above mountains.";
 assert.equal(incompatibleObject("The collapsed balloon lying on ice",r),true);
 assert.equal(incompatibleObject("Balloon at departure",r),false);
});

import {assertCinematicTiming} from "../apps/server/src/studio/timing.js";
test("title clearance is independent of total viewing time and is rechecked after graphic edits",()=>{
 const b=brief(),r=record("a",{sharedPhotos:[]});
 const t=buildStudioTimeline(b,voice(b),[asset("a")],[r]);
 const first=t.shots[0]!;
 assert.ok(first.kind==="image"&&first.composition);
 const next=structuredClone(first);
 next.id="next";
 next.startFrame=first.endFrame;
 next.endFrame=2*first.endFrame;
 next.assetId="other";
 next.composition!.layers[0]!.assetId="other";
 t.shots=[first,next];
 const a=first.composition.layers[0]!.animation!;
 const box=a.keys[0]!.box;
 a.keys=[{frame:0,box},{frame:first.endFrame-1,box:{...box,x:box.x+.02}}];
 assert.ok(assertCinematicTiming(t).independent!>1.5);
 for(const g of t.editorialGraphics!)if(g.kind==="title")g.end=first.endFrame/t.fps-.8;
 assert.throws(()=>assertCinematicTiming(t),/0.80s after the title/);
});
test("a later subject uses its own localized evidence and a wide survey competes with ordinary motion",()=>{
 const beat=brief().beats[0]!;
 beat.visualSubjects.push({...beat.visualSubjects[0]!,description:"A wide view of the waterfront"});
 const r=record("wide",{width:3600,height:1500,regions:[{...localized()[0]!,subjectScores:{"arrival:1":.39}}]});
 assert.equal(chooseTreatment(beat,undefined,undefined,7,false,false,r,1).movement,"detail");
 assert.equal(chooseTreatment(beat,undefined,undefined,7,false,false,{...r,regions:[]},1).movement,"track");
 assert.notEqual(chooseTreatment(beat,undefined,undefined,7,false,false,r,0).movement,"detail");
});

test("narration preparation joins only named geographic expressions and restores canonical timed words",async()=>{
 const {prepareSpokenScript,canonicalTimedWords}=await import("../apps/server/src/studio/narration.js");
 const b=brief();
 b.story.entities[0]!.name="Tampa, Florida";
 b.beats[0]!.narration="In Tampa, Florida, the road was empty. But then, a car appeared.";
 assert.equal(prepareSpokenScript(b),"In Tampa Florida, the road was empty. But then, a car appeared.");
 const spoken=prepareSpokenScript(b).split(/\s+/).map((text,i)=>({text,start:i,end:i+.4,confidence:1,timing:"provider" as const}));
 assert.equal(canonicalTimedWords(b.beats[0]!.narration,spoken)?.[1]?.text,"Tampa,");
 assert.equal(canonicalTimedWords("Changed script",spoken),undefined);
});

test("named event typography keeps the connector in the preceding readable cue",async()=>{
 const {refineNamedGraphics,captionBurns}=await import("../apps/server/src/studio/typography.js");
 const b=brief(),t=buildStudioTimeline(b,voice(b),[asset("a")],[record("a")]);
 const previous={...t.captions[0]!,start:3,end:5,text:"It became known"},cue={...previous,start:5,end:7.5,text:"as the affair of the cursed bread."};
 t.captions=[previous,cue];t.editorialGraphics=[{kind:"emphasis",text:cue.text,start:5,end:7.6,x:.06,y:.43,size:.075,width:.87}];
 const words=cue.text.split(" ").map((text,i)=>({text,start:5+i*.35,end:5+i*.35+.25,confidence:1,timing:"provider" as const}));
 refineNamedGraphics(t,{words});
 assert.equal(t.editorialGraphics[0]!.text,"the affair of the cursed bread");
 assert.equal(t.editorialGraphics[0]!.start,5.35);
 assert.deepEqual(captionBurns(cue,t),[]);
 assert.equal(captionBurns(previous,t)[0]!.text,"It became known as");
 assert.equal(t.captions[1]!.text,cue.text);
});

test("photo copy consolidation requires current pixel proof and preserves independent mandatory views",async()=>{
 const {representativePhotos,sameOriginalPhoto}=await import("../apps/server/src/studio/photo-identity.js");
 const b=brief(),a={...asset("a"),mustInclude:true},c={...asset("c"),mustInclude:true};
 const first=record(a.id,{nearDuplicates:[c.id],sharedPhotos:[]}),second=record(c.id,{nearDuplicates:[a.id],sharedPhotos:[]});
 // Legacy fingerprints and feature matches alone are never an alias.
 assert.equal(sameOriginalPhoto(a,c,[first,second]),false);
 assert.equal(representativePhotos([a,c],[first,second]).length,2);
 const t=buildStudioTimeline(b,voice(b),[a],[first]);
 assert.equal(requiredIssues(t,[a,c],[first,second],b).length,1);
 const proof={ids:[a.id,c.id],version:"photo-identity-v1" as const,method:"aligned-pixels" as const,coverage:[.99,.96],correlation:.999,meanError:.8,inliers:75,span:[.7,.7]};
 first.photoIdentity=[proof];second.photoIdentity=[proof];
 assert.equal(sameOriginalPhoto(a,c,[first,second]),true);
 assert.equal(representativePhotos([a,c],[first,second]).length,1);
 assert.equal(representativePhotos([{...a,context:"https://archive.example/source"},{...c,context:"https://museum.example/copy"}],[first,second]).length,1);
 assert.equal(representativePhotos([{...a,context:"Captured: 1897"},{...c,context:"Captured: 1902"}],[first,second]).length,2);
 assert.deepEqual(requiredIssues(t,[a,c],[first,second],b),[]);
 // The source objects and the user's selections are untouched.
 assert.ok(a.mustInclude&&c.mustInclude);
 const fragment={...c,derivation:{parentId:a.id,pixels:[0,0,100,100],edgeSupport:1,sharpness:200,version:"panels-v1" as const}};
 assert.equal(sameOriginalPhoto(a,fragment,[first,second]),false);
});

test("verified copy groups never propagate through an unverified transitive link",async()=>{
 const {representativePhotos}=await import("../apps/server/src/studio/photo-identity.js");
 const media=["a","b","c"].map(id=>({...asset(id),mustInclude:true}));
 const proof=(a:string,b:string)=>({ids:[a,b],version:"photo-identity-v1" as const,method:"aligned-pixels" as const,coverage:[.95,.95],correlation:.995,meanError:1,inliers:40,span:[.6,.6]});
 const ab=proof("a","b"),bc=proof("b","c");
 const records=[record("a",{photoIdentity:[ab]}),record("b",{photoIdentity:[ab,bc]}),record("c",{photoIdentity:[bc]})];
 assert.deepEqual(representativePhotos(media,records).map(a=>a.id),["a","c"]);
});

test("required archival portraits may supply contextual coverage without overriding known identity or dates",()=>{
 const b=brief();b.story.entities=[{id:"person",kind:"person",name:"Ada Example",context:"Named subject"}];
 b.beats[0]!.visualSubjects=[{description:"an archival portrait of Ada Example",entityRefs:["person"]}];
 const r=record("portrait",{formScores:{portrait:.5,photograph:.2},faces:[{x:.2,y:.1,width:.3,height:.4}]});
 const required={...asset("portrait"),mustInclude:true};
 assert.equal(rankMedia(b,0,0,[required],[r]).length,0);
 const contextual=rankMedia(b,0,0,[required],[r],[],true);
 assert.equal(contextual[0]?.coverage.level,"supporting");
 assert.ok(contextual[0]?.contextualRequired);
 assert.equal(rankMedia(b,0,0,[{...required,context:"Someone else"}],[r],[],true).length,0);
 b.beats[0]!.visualSubjects[0]!.period={from:1900,to:1910};
 assert.equal(rankMedia(b,0,0,[{...required,context:"captured: 1960"}],[r],[],true).length,0);
});
