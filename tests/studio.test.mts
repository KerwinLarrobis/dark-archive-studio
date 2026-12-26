import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import test from "node:test";
import path from "node:path";
import { canonicalNarration, parseProductionBrief, type ProductionBrief, type StudioProject, type StudioNarration, type VisualAnalysis } from "@dark-archive/shared";
import { buildStudioTimeline, cameraFor, containsRegion, validateTimeline } from "../apps/server/src/studio/timeline.js";
import { configuredVoice, narrationKey, requireNarrationAuthorization, voiceMatches } from "../apps/server/src/studio/narration.js";
import { ElevenLabsTtsProvider } from "../apps/server/src/providers/elevenlabs-tts-provider.js";
import { layerBoxAt, viewAt } from "../apps/server/src/studio/cinematic.js";
import {studioAss} from "../apps/server/src/studio/render.js";
import { typeLines, textWidth, typeRoles,captionRole,captionWidth,captionLines,assertNarrationAss,verifyNarrationFonts } from "../apps/server/src/studio/typography.js";
import { localWorker, studioCacheDir } from "../apps/server/src/studio/local-worker.js";

const brief=parseProductionBrief(await readFile("examples/station.brief.json","utf8"));
const clone=()=>structuredClone(brief);
test("one fenced brief yields only the canonical narration",()=>{
  const imported=parseProductionBrief(`\n\`\`\`json\n${JSON.stringify(brief)}\n\`\`\`\n`);
  assert.deepEqual(imported,parseProductionBrief(JSON.stringify(brief,null,2)));
  assert.deepEqual(imported,parseProductionBrief(JSON.stringify(brief)));
  assert.equal(canonicalNarration(imported),canonicalNarration(brief));
  assert.ok(!canonicalNarration(imported).includes(brief.direction.atmosphere));
  assert.ok(!canonicalNarration(imported).includes(brief.story.background));
});
test("malformed JSON, unknown fields, duplicate ids and broken references fail clearly",()=>{
  assert.throws(()=>parseProductionBrief('{"version":'),/valid JSON/);
  const extra={...clone(),script:"Never speak this"};assert.throws(()=>parseProductionBrief(extra),/Unrecognized/);
  const duplicate=clone();duplicate.beats[1]!.id=duplicate.beats[0]!.id;assert.throws(()=>parseProductionBrief(duplicate),/Duplicate beat/);
  const badReference=clone();badReference.beats[0]!.visualSubjects[0]!.entityRefs=["unknown"];assert.throws(()=>parseProductionBrief(badReference),/Unknown entity/);
  const badEmphasis=clone();badEmphasis.beats[0]!.emphasis=["not in narration"];assert.throws(()=>parseProductionBrief(badEmphasis),/exact phrase/);
  const version=clone();(version as unknown as {version:string}).version="2.0";assert.throws(()=>parseProductionBrief(version),/1.0/);
});
test("paid narration is guarded, exact caches include voice settings",()=>{
  assert.throws(()=>requireNarrationAuthorization(false,false),/authorize ElevenLabs/);
  assert.doesNotThrow(()=>requireNarrationAuthorization(true,false));
  assert.doesNotThrow(()=>requireNarrationAuthorization(false,true));
  const voice=configuredVoice();assert.ok(voiceMatches(voice));
  assert.equal(voiceMatches({...voice,settings:{...voice.settings,speed:.1}}),false);
  assert.equal(voiceMatches({...voice,settings:undefined} as unknown as StudioNarration["voice"]),false);
  assert.equal(narrationKey("One.\n\nTwo."),narrationKey("One. Two."));
  assert.notEqual(narrationKey("One. Two."),narrationKey("One. Three."));
});
test("resolved renderer faces are checked and substitutions cannot pass on declared names",()=>{
  const real="[subtitles] fontselect: (Baskerville Old Face, 600, 0) -> BaskOldFace, 0, BaskOldFace\n[subtitles] fontselect: (Baskerville Old Face, 700, 0) -> BaskOldFace, 0, BaskOldFace";
  assert.equal(verifyNarrationFonts(real).selections.length,2);
  assert.throws(()=>verifyNarrationFonts(real.replace(/-> BaskOldFace, 0, BaskOldFace/g,"-> Arial, 0, ArialMT")),/substitution/);
  assert.throws(()=>verifyNarrationFonts("[subtitles] fontselect: (Baskerville Old Face, 400, 0) -> BaskOldFace, 0, BaskOldFace"),/did not report/);
  assert.throws(()=>verifyNarrationFonts("No font-selection evidence"),/did not report/);
});

test("local server rejects foreign origins, private data and invalid Studio uploads",async()=>{
 const {createApp}=await import("../apps/server/src/app.js");
 const {StudioService}=await import("../apps/server/src/studio/service.js");
 const service=new StudioService();
 for(const name of ["../clip.jpg","folder\\clip.jpg","clip.jpg:extra"]){
   await assert.rejects(service.addAsset("unused",Buffer.from("test"),name),/Invalid media name/);
 }
 const server=createApp().listen(0,"127.0.0.1");
 try{
   await new Promise<void>(resolve=>server.once("listening",resolve));
   const addr=server.address();assert.ok(addr&&typeof addr==="object");
   const url="http://127.0.0.1:"+addr.port;
   assert.equal((await fetch(url+"/api/health")).status,200);
   assert.equal((await fetch(url+"/api/health",{headers:{Origin:"https://example.org"}})).status,403);
   for(const path of ["/media/candidate-queue.json","/media/models/studio/manifest.json","/media/uploads/%2e%2e%2fprivate.jpg"]){
     assert.equal((await fetch(url+path)).status,404);
   }
 }finally{server.close();}
});

test("publishing is optional and independent of speech and cinematic title",async()=>{
 const input=JSON.parse(await readFile("examples/station.brief.json","utf8"));
 const publishing={title:"Bergen",description:"An investigation",hashtags:["#Bergen"]};
 for(const version of ["1.0","1.1"]){
   const old=parseProductionBrief({...input,version});
   const next=parseProductionBrief({...input,version,publishing});
   assert.equal(canonicalNarration(next),canonicalNarration(old));
   assert.equal(next.story.title,old.story.title);
   assert.deepEqual(next.publishing,publishing);
 }
 for(const change of [{title:"x".repeat(101)},{description:"a".repeat(4999)},{hashtags:["#two words"]}])
   assert.throws(()=>parseProductionBrief({...input,publishing:{...publishing,...change}}));
});

test("publication survives service restart, includes actual credit and rejects incomplete films",async()=>{
 const {StudioService}=await import("../apps/server/src/studio/service.js");
 const {mkdtemp,rm}=await import("node:fs/promises");
 const root=await mkdtemp(path.join(process.env.TEMP??".","studio-test-"));
 try{
   const service=new StudioService(root);
   const film=await service.create(JSON.parse(await readFile("examples/station.brief.json","utf8")));
   const meta={title:"Bergen",description:"Story",hashtags:[],published:false};
   await assert.rejects(service.publish(film.id,meta),/Finish/);
   const file=path.join(service.directory(film.id),"project.json");
   await writeFile(file,JSON.stringify({...film,status:"running"}));
   assert.equal((await new StudioService(root).get(film.id)).status,"failed");
   await writeFile(file,JSON.stringify({...film,status:"ready",musicCredit:"Credit"}));
   await assert.rejects(service.publish(film.id,{...meta,description:"a".repeat(4993)}),/5,000/);
   await assert.rejects(service.publish(film.id,{...meta,url:"https://youtube.com.example.org/"}));
   await service.publish(film.id,meta);
   assert.equal((await service.list())[0].published,false);
   await service.publish(film.id,{...meta,published:true});
   assert.equal((await new StudioService(root).list())[0].published,true);
 }finally{await rm(root,{recursive:true,force:true})}
});

test("the copyable authoring template parses and publication fields stay out of speech",async()=>{
  const prompt=await readFile("docs/production-brief.md","utf8");
  const sample=parseProductionBrief(prompt.slice(prompt.indexOf("{"),prompt.lastIndexOf("}")+1));
  assert.equal(sample.version,"1.1");
  assert.equal(sample.publishing?.hashtags.length,3);
  assert.equal(canonicalNarration(sample),sample.beats.map(b=>b.narration).join("\n\n"));
  for(const invalid of [{title:"a".repeat(101)},{description:"a".repeat(5000)}]){
    assert.throws(()=>parseProductionBrief({...sample,publishing:{...sample.publishing,...invalid}}));
  }
});
test("timestamped speech never retries failed or ambiguous requests",async()=>{
 const previous=globalThis.fetch,voice=configuredVoice();
 try{
  for(const [code,expected] of [[401,/credentials/],[403,/plan/],[429,/limit/],[402,/exhausted/],[500,/availability/],[200,/Missing narration/],[0,/interrupted/]] as const){
   const provider=new ElevenLabsTtsProvider();
   provider.preflight=async()=>({provider:"elevenlabs",voiceName:voice.name,voiceId:"test",model:voice.model,settings:{...voice.settings}});
   let calls=0;
   globalThis.fetch=async()=>{calls++;if(!code)throw Error("offline");return Response.json(code===402?{detail:{status:"quota_exceeded"}}:{},{status:code})};
   await assert.rejects(provider.synthesizeWithTimestamps("Test","unused.wav"),expected);
   await assert.rejects(provider.synthesizeWithTimestamps("Test","unused.wav",async()=>{throw Error("reserved")}),/reserved/);
   assert.equal(calls,1);
  }
 }finally{globalThis.fetch=previous}
});
test("private review decisions are explicit and bounded",async()=>{
 const {review}=await import("../apps/server/src/studio/reviews.js");
 const input={category:"dread",notes:"quiet",status:"pending"};
 assert.deepEqual(review.parse(input),input);
 for(const status of ["approved","rejected"])assert.equal(review.parse({...input,status}).status,status);
 assert.throws(()=>review.parse({...input,status:true}));
 assert.throws(()=>review.parse({...input,category:"unknown"}));
});

test("topic import preserves uploads, requires scoped confirmation and follows draft publication",async()=>{
 const {mkdtemp}=await import("node:fs/promises");
 const {tmpdir}=await import("node:os");
 const {StudioService}=await import("../apps/server/src/studio/service.js");
 const {topics,matches,TopicWarning}=await import("../apps/server/src/studio/topics.js");
 const root=await mkdtemp(path.join(tmpdir(),"registry-")),service=new StudioService(root);
 const upload={title:"Tamám Shud",canonical:"Tamám Shud case",aliases:["Somerton Man"],publication:"published_reported"};
 await writeFile(path.join(root,"topic-history.json"),JSON.stringify({version:1,uploads:[1,2].map(i=>({...upload,upload:i}))}));
 assert.equal((await service.list()).length,0);
 const rows=await topics(root);
 assert.deepEqual(rows[0]?.ids,["1","2"]);
 const prompt=await readFile("docs/production-brief.md","utf8");
 const sample=parseProductionBrief(prompt.slice(prompt.indexOf("{"),prompt.lastIndexOf("}")+1));
 assert.equal(matches(sample,rows).length,0);
 const disguised=structuredClone(sample);
 disguised.beats[0]!.narration="In Chicago, seven people died.";
 disguised.beats[1]!.narration="The link was Tylenol.";
 const poison=[{name:"Tylenol murders",aliases:["Chicago Tylenol case"],state:"Reported published",ids:["3"]}];
 assert.equal(matches(disguised,poison)[0]?.exact,false);
 disguised.beats[1]!.narration="The fire broke out at dawn.";
 assert.equal(matches(disguised,poison).length,0);
 const renamed=structuredClone(sample);
 renamed.story.background="A discovery involving the Somerton Man on the beach.";
 assert.equal(matches(renamed,rows)[0]?.exact,false);
 renamed.story.title="The Tamam Shud Case";
 assert.equal(matches(renamed,rows)[0]?.exact,true);
 let confirmation="";
 await assert.rejects(service.create(renamed),e=>{
   assert.ok(e instanceof TopicWarning);confirmation=e.confirmation;return true;
 });
 await assert.rejects(service.create({...renamed,story:{...renamed.story,title:"Somerton Man"}},confirmation),TopicWarning);
 assert.equal((await service.list()).length,0);
 const remake=await service.create(renamed,confirmation);
 assert.equal(remake.publication,undefined);
 assert.equal(remake.status,"draft");
 const newStory=structuredClone(sample);
 newStory.story.title="Crash in East Harbour";
 newStory.publishing!.title="Pier Seven collision";
 newStory.story.entities[0]!.name="East Harbour crash";
 newStory.story.entities[1]!.name="Pier Seven collision";
 const pair=await Promise.allSettled([service.create(newStory),service.create(newStory)]);
 assert.equal(pair.filter(r=>r.status==="fulfilled").length,1);
 const draft=pair.find(r=>r.status==="fulfilled")!;
 await service.updateBrief(draft.value.id,newStory);
 await assert.rejects(service.updateBrief(draft.value.id,renamed),TopicWarning);
 assert.match(await service.topicList(),/Studio draft \| East Harbour crash.*Pier Seven collision/);
 await writeFile(path.join(root,draft.value.id,"project.json"),JSON.stringify({...draft.value,status:"ready"}));
 await service.publish(draft.value.id,{...sample.publishing,published:true});
 assert.match(await service.topicList(),/Studio published \| East Harbour crash/);
 assert.equal((await service.get(remake.id)).publication,undefined);
});

test("Studio reserves once, releases definitive denials and retains uncertain speech outcomes",async()=>{
 const {requestNarration}=await import("../apps/server/src/studio/narration.js");
 const {mkdtemp,readdir}=await import("node:fs/promises");
 const {tmpdir}=await import("node:os");
 const cache=await mkdtemp(path.join(tmpdir(),"speech-guard-"));
 const provider=new ElevenLabsTtsProvider(),voice=configuredVoice();
 provider.preflight=async()=>({provider:"elevenlabs",voiceName:voice.name,voiceId:"fixture",model:voice.model,settings:{...voice.settings}});
 const previous=globalThis.fetch;
 let posts=0;
 try{
  globalThis.fetch=async()=>{posts++;return Response.json({detail:{status:"paid_plan_required"}},{status:403})};
  await assert.rejects(requestNarration(path.join(cache,"missing"),"test",provider),/Local narration reservation failed/);
  assert.equal(posts,0);
  await assert.rejects(requestNarration(cache,"test",provider),/plan does not permit/);
  assert.equal(posts,1);
  assert.ok((await readdir(cache)).some(f=>f.startsWith("request.rejected-403")));
  globalThis.fetch=async()=>{posts++;throw Error("offline")};
  const attempts=await Promise.allSettled([requestNarration(cache,"test",provider),requestNarration(cache,"test",provider)]);
  assert.ok(attempts.every(a=>a.status==="rejected"));
  assert.equal(posts,2);
  const marker=await readFile(path.join(cache,"request.pending"),"utf8");
  await assert.rejects(requestNarration(cache,"test",provider),/active or its billing is unresolved/);
  assert.equal(await readFile(path.join(cache,"request.pending"),"utf8"),marker);
  assert.equal(posts,2);
 }finally{globalThis.fetch=previous}
});
test("Free plan blocks copied library voice before reservation or speech",async()=>{
 const provider=new ElevenLabsTtsProvider();
 const {appConfig}=await import("../apps/server/src/config.js");
 const oldVoice=appConfig.elevenLabsVoiceId,oldKey=appConfig.elevenLabsApiKey,previous=globalThis.fetch;
 try{
  appConfig.elevenLabsApiKey="fixture";appConfig.elevenLabsVoiceId="fixture";
  let reserved=false,posts=0;
  globalThis.fetch=async(url,init)=>{
   if(init?.method==="POST")posts++;
   return Response.json(String(url).endsWith("/subscription")?{tier:"free",character_limit:10000}:{voice_id:"fixture",name:"Test",sharing:{status:"copied"}});
  };
  await assert.rejects(provider.synthesizeWithTimestamps("fixture","unused.wav",async()=>{reserved=true}),/Free does not allow API use/);
  assert.equal(posts,0);assert.equal(reserved,false);
 }finally{globalThis.fetch=previous;appConfig.elevenLabsApiKey=oldKey;appConfig.elevenLabsVoiceId=oldVoice}
});

test("Studio rejects uncertain pricing and insufficient allowance before reserving speech",async()=>{
 const {appConfig}=await import("../apps/server/src/config.js");
 const oldVoice=appConfig.elevenLabsVoiceId,oldKey=appConfig.elevenLabsApiKey,previous=globalThis.fetch;
 try{
  appConfig.elevenLabsApiKey="fixture";appConfig.elevenLabsVoiceId="fixture";
  for(const [rate,count,reason] of [[2,0,/Voice Library multiplier/],[0,99,/Insufficient/],[0,undefined,/Cannot verify/]] as const){
    globalThis.fetch=async(url,init)=>{
      assert.notEqual(init?.method,"POST");
      if(String(url).endsWith("/models"))return Response.json([{model_id:appConfig.elevenLabsModel,can_do_text_to_speech:true,model_rates:{character_cost_multiplier:1,cost_discount_multiplier:1}}]);
      return Response.json(String(url).endsWith("/subscription")?
        {tier:"creator",character_limit:100,character_count:count}:
        {voice_id:"fixture",name:"Test",sharing:rate?{status:"copied",rate}:undefined});
    };
    await assert.rejects(new ElevenLabsTtsProvider().synthesizeWithTimestamps("fixture","unused.wav",async()=>assert.fail()),reason);
  }
 }finally{globalThis.fetch=previous;appConfig.elevenLabsApiKey=oldKey;appConfig.elevenLabsVoiceId=oldVoice}
});

test("Studio quotes the matching Voice Library listing and model, then rechecks before reservation",async()=>{
 const {appConfig}=await import("../apps/server/src/config.js");
 const oldVoice=appConfig.elevenLabsVoiceId,oldKey=appConfig.elevenLabsApiKey,previous=globalThis.fetch;
 try{
  appConfig.elevenLabsApiKey="fixture";appConfig.elevenLabsVoiceId="copy";
  let factor:number|null=1,limit=100,characterFactor=1,discount=1;
  globalThis.fetch=async(input,init)=>{
    assert.equal(init?.method??"GET","GET");
    const url=new URL(String(input));
    switch(url.pathname){
      case "/v1/voices/copy":return Response.json({voice_id:"copy",name:"Fixture Voice",sharing:{status:"copied",original_voice_id:"original",public_owner_id:"owner",rate:99,fiat_rate:5}});
      case "/v1/user/subscription":return Response.json({tier:"starter",character_count:0,character_limit:limit});
      case "/v1/models":return Response.json([{model_id:appConfig.elevenLabsModel,can_do_text_to_speech:true,model_rates:{character_cost_multiplier:characterFactor,cost_discount_multiplier:discount}}]);
      case "/v1/shared-voices":
        assert.equal(url.searchParams.get("include_custom_rates"),"true");
        assert.equal(url.searchParams.get("owner_id"),"owner");
        return Response.json(url.searchParams.get("page")==="0"?
          {voices:[{voice_id:"original",public_owner_id:"other",rate:9}],has_more:true}:
          {voices:[{voice_id:"original",public_owner_id:"owner",rate:factor}],has_more:false});
      default:throw Error("Unexpected call");
    }
  };
  const quote=async()=> (await new ElevenLabsTtsProvider().preflight(undefined,true,7)).estimate!;
  const first=await quote();assert.equal(first.credits,7);
  factor=1.5;assert.equal((await quote()).credits,11);
  await assert.rejects(new ElevenLabsTtsProvider().synthesizeWithTimestamps("fixture","unused.wav",async()=>assert.fail(),first),/pricing changed/);
  limit=10;await assert.rejects(quote(),/Insufficient/);
  characterFactor=.5;discount=.8;assert.equal((await quote()).credits,5);
  factor=1.1;limit=110;characterFactor=discount=1;
  assert.equal((await new ElevenLabsTtsProvider().preflight(undefined,true,100)).estimate?.credits,110);
  factor=null;await assert.rejects(quote(),/Voice Library multiplier/);
  factor=2;discount=0;await assert.rejects(quote(),/model rate/);
 }finally{globalThis.fetch=previous;appConfig.elevenLabsApiKey=oldKey;appConfig.elevenLabsVoiceId=oldVoice}
});
