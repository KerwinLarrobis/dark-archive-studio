import type { CoverageLevel, NarrativeBeat, ProductionBrief, StudioAsset, VisualAnalysis } from "@dark-archive/shared";

export type VisualForm="photograph"|"document"|"diagram"|"map"|"illustration"|"portrait";
const forms:Record<VisualForm,string>={photograph:"a documentary photograph of a real scene or object",document:"a scanned printed newspaper, letter or archival document",diagram:"a technical diagram or explanatory chart",map:"a printed geographical map",illustration:"a drawing, painting or artistic illustration",portrait:"a close portrait photograph of an individual person"};
type Setting="interior"|"outdoor"|"space"|"underwater"|"aerial";
const settings:Record<Setting,string>={interior:"a photograph taken inside a room or vehicle interior",outdoor:"a photograph taken outdoors on the ground",space:"a spacecraft floating in outer space against a black background",underwater:"a photograph taken underwater beneath the surface",aerial:"an aerial photograph looking down from above"};
export const requestedSetting=(text:string):Setting|undefined=>/\b(?:outer|black|empty) space\b|\bin (?:orbit|space)\b/i.test(text)?"space":/\bunderwater\b|\bsubmerged\b/i.test(text)?"underwater":/\b(?:inside|interior|indoors|cockpit)\b/i.test(text)?"interior":/\baerial\b|\bfrom above\b/i.test(text)?"aerial":/\b(?:outside|outdoors|exterior)\b/i.test(text)?"outdoor":undefined;
const requestedForm=(text:string):VisualForm|undefined=>/\b(?:diagram|chart)\b/i.test(text)?"diagram":/\bmap\b/i.test(text)?"map":/\b(?:newspaper|clipping|document|letter|manuscript|headline)\b/i.test(text)?"document":/\b(?:illustration|painting|drawing)\b/i.test(text)?"illustration":/\bportrait\b/i.test(text)?"portrait":/\bphoto(?:graph(?:s|ed)?)?\b/i.test(text)?"photograph":undefined;
const settingConflict=(record:VisualAnalysis,wanted:Setting|undefined)=>{
  if(!wanted)return false;
  const scores=Object.entries(record.settingScores??{}).sort((a,b)=>b[1]-a[1]);
  const detected=scores.length?(scores[0]![1]>(record.settingScores?.[wanted]??scores[0]![1])+.025?scores[0]![0] as Setting:undefined):requestedSetting(record.tags[0]?.label??"");
  return detected!==undefined&&detected!==wanted&&!([wanted,detected].every(s=>s==="outdoor"||s==="aerial"));
};
const key=(text:string)=>text.toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
const mentions=(text:string,phrase:string)=>{
  const words=(value:string)=>value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
  return ` ${words(text)} `.includes(` ${words(phrase)} `);
};
const ignored=new Set(["photograph","photographed","image","picture","showing","against","inside","outside","about","their","with","from","that","which","archival","historic","historical","photo","scene","object","people"]);
const term=(text:string)=>key(text).replace(/(?<=.{4})s$/,"");
const terms=(text:string)=>new Set(text.split(/\s+/).map(term).filter(word=>word.length>=4&&!ignored.has(word)));
export type MatchEvidence={kind:"pixel-similarity"|"pixel-localization"|"model-description"|"source-context"|"ocr-overlap";detail:string};
export const matchEvidence=(brief:ProductionBrief,beat:NarrativeBeat,index:number,asset:StudioAsset,record:VisualAnalysis):MatchEvidence[]=>{
  const evidence:MatchEvidence[]=[{kind:"pixel-similarity",detail:"CLIP similarity is an uncalibrated visual hint; it does not verify identity."}];
  const subject=beat.visualSubjects[index]!,wanted=terms(subject.description);
  const focal=localizedSubject(record,beat,index);
  const captionScore=record.captionScores?.[`${beat.id}:${index}`];
  if(captionScore!==undefined)evidence.push({kind:"model-description",detail:`Fallible Florence description has text-semantic agreement ${captionScore.toFixed(3)} with the supplied subject. This is corroboration, not a verified source fact.`});
  if(focal)evidence.push({kind:"pixel-localization",detail:`Repeatable model region “${focal.label??"subject"}”, cross-view IoU ${focal.repeatability!.toFixed(2)}, regional CLIP ${focal.subjectScores[`${beat.id}:${index}`]!.toFixed(3)}. Label and relevance remain estimates.`});
  const entities=brief.story.entities.filter(entity=>subject.entityRefs.includes(entity.id));
  if(!asset.derivation&&asset.context&&entities.some(entity=>mentions(asset.context!,entity.name)))evidence.push({kind:"source-context",detail:`Supplied source context: ${asset.context}`});
  const source=asset.source;
  if(source){
    const described=terms([source.caption,source.subject,source.location].join(" "));
    const overlap=[...wanted].filter(word=>described.has(word));
    const linked=entities.filter(e=>[source.subject,source.location].some(v=>v&&mentions(v,e.name)));
    if(linked.length||overlap.length>=2)evidence.push({kind:"source-context",detail:"Supplied subject evidence: "+[...linked.map(e=>e.name),...overlap].join(", ")+". Attribution and identity require source review."});
  }
  const lines=record.readableLines?.filter(line=>[...terms(line.text)].filter(word=>wanted.has(word)).length>=2);
  if(lines?.length)evidence.push({kind:"ocr-overlap",detail:`Fallible OCR overlaps requested subject: ${lines.map(line=>line.text).join(" / ")}`});
  return evidence;
};
export const contextDescription=(description:string)=>description.match(/\b(?:against|inside|outside|underwater|beneath|surrounded by|from above|at sea)\b.+/i)?.[0];
export const visualQueries=(brief:ProductionBrief)=>{
  const queries:Record<string,string>=Object.fromEntries(Object.entries(forms).map(([form,prompt])=>[`form:${form}`,prompt]));
  Object.entries(settings).forEach(([setting,prompt])=>{queries[`setting:${setting}`]=prompt;});
  for(const beat of brief.beats){
    queries[`beat:${beat.id}`]=beat.visualSubjects.map(subject=>subject.description).join(". ");
    beat.visualSubjects.forEach((subject,i)=>{queries[`subject:${beat.id}:${i}`]=subject.description;const fragment=contextDescription(subject.description);
      // Compare the visible scene independently of names, dates and catalog language.
      const scene=subject.description.replace(/\b(?:[A-Z][\w'-]*|\d+|authentic|photographs?|historical|original|verified|documenting|showing|reporting|actual|from|with|against|their|that|the|and|for|its|of|to|by|in|at)\b/g," ").replace(/[^a-z ]/g," ").replace(/\s+/g," ").trim();
      if(scene.length>=5)queries[`subject:scene:${beat.id}:${i}`]="a documentary photograph of "+scene;
      const linked=brief.version==="1.1"?brief.story.entities.filter(e=>subject.entityRefs.includes(e.id)&&["place","object","event"].includes(e.kind)).map(e=>e.name+" "+e.context):[];
      const context=[fragment,...linked].filter(Boolean).join(". ").slice(0,240);
      if(context)queries[`context:${beat.id}:${i}`]=`a photograph ${context}`;});
  }
  return queries;
};
export const visualForm=(record:VisualAnalysis):VisualForm=>{
  const label=record.tags[0]?.label??"";
  const caption=record.understanding?.caption??"";
  if(/\b(?:diagram|floor plan|cross.section|schematic|drawing of)\b/i.test(caption)&&
    (record.formScores?.diagram??0)>(record.formScores?.photograph??1)+.01)return "diagram";
  if(record.document){
    // Small, high-contrast prints often trigger the text detector. Require
    // independent scene evidence before relaxing the default reading treatment.
    const scene=record.understanding;
    const margin=(record.formScores?.document??1)-(record.formScores?.photograph??0);
    if(scene&&!record.readableLines?.length&&margin<.03&&
      !/\b(text|poster|newspaper|letter|writing|document|headline|map|diagram|page|sign)\b/i.test(scene.caption)&&
      scene.objects.some(o=>/^(person|woman|man|building|car|train|ship)$/i.test(o.label)&&o.repeatability>=.65)&&
      Math.max(record.formScores?.diagram??0,record.formScores?.map??0)<(record.formScores?.photograph??0))
      return "photograph";
    const printed=[...(["document","diagram","map"] as const)].sort((a,b)=>(record.formScores?.[b]??0)-(record.formScores?.[a]??0))[0]!;
    if((record.formScores?.[printed]??0)>(record.formScores?.photograph??1)+.018)return printed;
    if(/diagram|chart/i.test(label))return "diagram";if(/map of/i.test(label))return "map";return "document";
  }
  const scores=Object.entries(record.formScores??{}) as [VisualForm,number][];
  const top=scores.sort((a,b)=>b[1]-a[1])[0];
  if(top&&top[1]>(record.formScores?.photograph??0)+.018)return top[0];
  if(record.depictionScores&&record.depictionScores.illustration>record.depictionScores.photograph+.01)return "illustration";
  return /portrait photograph/i.test(label)?"portrait":"photograph";
};
export const isLikelyIllustration=(record:VisualAnalysis)=>visualForm(record)==="illustration";
export const isPrinted=(record:VisualAnalysis)=>["document","diagram","map"].includes(visualForm(record));
// Detection repeatability is necessary but insufficient. Require independent
// crop/image semantic agreement; reject whole-image boxes and contrast blobs.
export const localizedSubject=(record:VisualAnalysis,beat:NarrativeBeat,index=0)=>{
  if(!record.understanding||record.document)return;
  const query=`${beat.id}:${index}`,whole=record.subjectScores[query]??0;
  return record.regions?.filter(region=>region.kind==="object"&&(region.repeatability??0)>=.65&&region.region.width*region.region.height>=.04&&region.region.width*region.region.height<=.7&&(region.subjectScores[query]??0)>=Math.max(.24,whole+.012))
    .sort((a,b)=>(b.subjectScores[query]??0)-(a.subjectScores[query]??0)||b.region.width*b.region.height-a.region.width*a.region.height)[0];
};
export const subjectMatch=(record:VisualAnalysis,beat:NarrativeBeat,index:number)=>{
  const raw=record.subjectScores[`${beat.id}:${index}`]??record.beatScores[beat.id]??0,context=record.contextScores?.[`${beat.id}:${index}`];
  const scene=record.subjectScores[`scene:${beat.id}:${index}`];
  const full=scene===undefined?raw:raw*.48+scene*.52;
  const focal=localizedSubject(record,beat,index),regional=focal?.subjectScores[`${beat.id}:${index}`]??full;
  return (context===undefined?full:full+Math.max(-.012,Math.min(.012,(context-full)*.35)))+(full>=.20?Math.min(.018,Math.max(0,regional-full)*.15):0);
};
export const usableFor=(asset:StudioAsset,record:VisualAnalysis,description:string)=>{
  const form=visualForm(record),photo=/\bphoto(?:graph(?:s|ed)?)?\b/i.test(description),art=/\b(?:illustration|drawing|painting)\b/i.test(description);
  if(form==="portrait"&&!asset.context&&requestedForm(description)!=="portrait"&&!/\b(face|faces|facial)\b/i.test(description))return false;
  if(photo&&["illustration","diagram","map"].includes(form)&&!art&&!/\b(?:diagram|chart|map)\b/i.test(description))return false;
  return true;
};
// Only explicit capture metadata and a linked, unambiguous story date can
// exclude a photograph. A publication year or a model caption cannot date it.
export const wrongPeriod=(brief:ProductionBrief,beat:NarrativeBeat,index:number,asset:StudioAsset)=>{
  const capture=asset.context?.match(/^(?:captured|photographed)[: ]+((?:1[0-9]|20)\d{2})(?:-\d\d-\d\d)?(?:[.;]|$)/i);
  const period=asset.source?.capture??(capture?{from:Number(capture[1]),to:Number(capture[1])}:undefined);
  if(!period||asset.source?.certainty==="approximate")return false;
  const refs=beat.visualSubjects[index]!.entityRefs;
  const dates=brief.story.entities.filter(e=>e.kind==="date"&&refs.includes(e.id));
  const years=dates[0]?.name.match(/\b(?:1[0-9]|20)\d{2}\b/g);
  const wanted=beat.visualSubjects[index]!.period??(dates.length===1&&years?.length===1?
    {from:Number(years[0]),to:Number(years[0])}:brief.story.period);
  return Boolean(wanted&&(period.to<wanted.from||period.from>wanted.to));
};

export const sourceWarnings=(brief:ProductionBrief,assets:StudioAsset[])=>{
  const notes:string[]=[];
  const undated=assets.filter(a=>a.source?.certainty!=="documented").length;
  if(undated)notes.push(`${undated} of ${assets.length} items lack a documented capture range. Their chronology is uncertain.`);
  for(const asset of [...assets].sort((a,b)=>a.id.localeCompare(b.id))){
    const conflicts=brief.beats.filter(b=>b.visualSubjects.some((_,i)=>wrongPeriod(brief,b,i,asset)));
    if(conflicts.length)notes.push(`${asset.originalName} falls outside requested dates in ${conflicts.map(b=>b.id).join(", ")}. Conflicting views excluded.`);
    if(asset.source?.kind==="illustration")notes.push(`${asset.originalName} is illustrative. Only explicit illustration requests can use it.`);
  }
  return notes;
};
// Estimate the physical carrier separately from its topic. OCR and web
// context can support relevance but cannot turn a caption into a depicted object.
export function physicalForm(record:VisualAnalysis){
  const visible=(record.understanding?.caption??"").split(/\b(?:says|reads|written|words|text reads)\b/i)[0]!;
  if(record.panelCount)return "collage";
  // A sign behind a group is incidental. Do not reclassify a ceremony
  // because its podium has lettering in a later descriptive sentence.
  const first=visible.split(/[.!?]/)[0]!;
  const foreground=/\b(?:group of|crowd of|audience|ceremony|podium)\b/i.test(first);
  if(/\b(?:sign|plaque|historical marker|signboard)\b/i.test(first)&&!foreground)return "marker";
  if(/\b(?:monument|memorial|gravestone|headstone)\b/i.test(visible))return "memorial";
  if(/\b(?:letter|handwritten note|correspondence|postmarked envelope)\b/i.test(visible))return "letter";
  if(/\bnewspaper\b/i.test(visible))return "newspaper";
  const form=visualForm(record);
  if(form!=="photograph")return form;
  if(/\b(?:machinery|equipment|apparatus|machine|engine)\b/i.test(visible))return "equipment";
  if(/\b(?:building|factory|house|warehouse)\b/i.test(visible))return "building";
  if(/\b(?:street|landscape|tunnel|valley|forest|mountain)\b/i.test(visible))return "environment";
  return form;
}

const airborne=(caption:string)=>/\b(balloon|airship|airplane|aircraft|plane|helicopter)\b.{0,35}\b(in the air|aloft|flying|in flight|in the sky)\b/i.test(caption);
export function incompatibleObject(description:string,record:VisualAnalysis){
  if(/\b(balloon|airship|airplane|aircraft|plane|helicopter)\b/i.test(description)&&
    /\b(collapsed|wreckage|crashed|downed|grounded|lying across)\b/i.test(description)&&airborne(record.understanding?.caption??""))return true;
  const form=physicalForm(record);
  if(form==="marker"||form==="memorial")
    return !/\b(?:markers?|plaques?|signs?|signage|memorials?|monuments?|headstones?|cemetery|graves?|tombstones?|gravestones?|banners?|facades?|advertisement|billboards?)\b/i.test(description);
  if(/\b(?:letters?|handwritten(?:\s+\w+){0,3}\s+notes?|correspondence)\b/i.test(description)&&!/\b(?:lettering|block letters|capital letters|sign|marker|newspaper|headline)\b/i.test(description))
    return form!=="letter"&&(form!=="document"||!!record.understanding&&!record.readableLines?.length&&
      !(/\b(?:handwriting|handwritten|cursive|ink|writing)\b/i.test(record.understanding.caption)&&record.textRegions?.length));
  return false;
}
// The same safety rules apply even when direct subject matching fails.
function reservedCeremony(brief:ProductionBrief,beat:NarrativeBeat,description:string,r:VisualAnalysis){
  const caption=r.understanding?.caption??"";
  const ceremony=/\b(?:ceremony|funeral|burial|wedding|hearing|memorial service|press conference)\b/i;
  return /\b(?:podium|coffin|casket)\b/i.test(caption)&&/\b(?:suits|ties|flowers|mourners|microphone)\b/i.test(caption)&&
    !ceremony.test(description+" "+beat.narration)&&!/\b(?:speaker|podium|speech|officials|delegates)\b/i.test(description)&&
    brief.beats.slice(brief.beats.indexOf(beat)+1).some(b=>b.visualSubjects.some(s=>ceremony.test(s.description)));
}

function settingMismatch(record:VisualAnalysis,description:string){
  if(settingConflict(record,requestedSetting(description)))return true;
  return !!record.sharedPhotos&&/\b(?:underground|subterranean|inside a tunnel)\b/i.test(description)&&
    !["diagram","map","illustration"].includes(visualForm(record))&&
    (record.settingScores?.interior??0)<(record.settingScores?.outdoor??0)+.018&&
    !/\b(?:tunnel|underground|cave)\b/i.test(record.understanding?.caption??"");
}

export function contextualViews(brief:ProductionBrief,i:number,j:number,assets:StudioAsset[],records:VisualAnalysis[],history:string[]=[]){
  const beat=brief.beats[i]!,description=beat.visualSubjects[j]!.description;
  return assets.flatMap(asset=>{
    const r=records.find(item=>item.assetId===asset.id);
    if(!r||asset.mediaKind!=="image"||asset.source?.kind==="illustration"||r.panelCount||
       wrongPeriod(brief,beat,j,asset)||settingMismatch(r,description)||reservedCeremony(brief,beat,description,r))return [];
    const form=physicalForm(r);
    const scene=["photograph","building","environment","equipment"].includes(form);
    const reference=["diagram","map","newspaper","document"].includes(form);
    if(!scene&&!reference||reference&&incompatibleObject(description,r))return [];
    const affinity=r.beatScores[beat.id]??0;
    const related=beat.visualSubjects.some((_,k)=>subjectMatch(r,beat,k)>=.22);
    if(affinity<.22||!related)return [];
    // Avoid leaking evidence strongly specific to a later revelation.
    if(brief.beats.slice(i+1).some(future=>future.purpose==="revelation"&&
       future.visualSubjects.some((_,k)=>subjectMatch(r,future,k)>affinity+.075)))return [];
    const recent=history.slice(-3).some(id=>asset.id===id||r.nearDuplicates.includes(id));
    return [{asset,score:affinity-(recent?.025:0)-(reference?.04:0)}];
  }).sort((a,b)=>b.score-a.score||a.asset.id.localeCompare(b.asset.id));
}

export function missingPassages(brief:ProductionBrief,assets:StudioAsset[],records:VisualAnalysis[]){
  return brief.beats.flatMap((beat,i)=>beat.visualSubjects.some((_,j)=>
    rankMedia(brief,i,j,assets,records,[],true).some(c=>c.match>=.18)||contextualViews(brief,i,j,assets,records).length
  )?[]:[beat.id+" ("+beat.visualSubjects[0]!.description+")"]);
}

const eligibleSubject=(brief:ProductionBrief,beat:NarrativeBeat,index:number,asset:StudioAsset,record:VisualAnalysis)=>{
  const subject=beat.visualSubjects[index]!,description=subject.description;
  if(incompatibleObject(description,record))return false;
  // Do not spend a distinctive later ceremony as anonymous crowd context.
  if(reservedCeremony(brief,beat,description,record))return false;
  const wantsArt=["illustration","diagram","map"].includes(requestedForm(description)??"");
  if(asset.source?.kind==="illustration"&&!wantsArt)return false;
  if(brief.version==="1.1"&&wantsArt&&!/photograph.* or .*?(?:drawing|illustration|diagram)/i.test(description)&&(asset.source?.kind==="historical"||
    !asset.source?.kind&&!["illustration","map","diagram"].includes(visualForm(record))))return false;
  const declaredView=asset.source?.kind==="illustration"&&wantsArt||asset.source?.subject&&visualForm(record)==="portrait"&&requestedForm(description)==="portrait";
  if(wrongPeriod(brief,beat,index,asset)||(!declaredView&&!usableFor(asset,record,description))||settingMismatch(record,description))return false;
  const namedPeople=brief.story.entities.filter(entity=>entity.kind==="person"&&(subject.entityRefs.includes(entity.id)||mentions(description,entity.name)));
  return (visualForm(record)!=="portrait"&&requestedForm(description)!=="portrait")||!namedPeople.length||namedPeople.some(entity=>asset.source?.subject?mentions(asset.source.subject,entity.name):asset.context&&mentions(asset.context,entity.name));
};
// Flag concrete counted finds even if the author only asked for a general
// setting. Unmentioned objects are unconfirmed, never proven absent.
export const countedFind=(beat:NarrativeBeat)=>{
  const match=beat.narration.match(/\b(?:found|held|carried|recovered|discovered|contained|uncovered|seized|opened|saw)\s+((?:two|three|four|five|six|seven|eight|nine|ten|\d+)\s+([a-z]{3,}s))\b/i);
  if(!match||/^(?:days|years|months|hours|minutes|seconds|miles|times)$/i.test(match[2]!))return;
  return {phrase:match[1]!,word:match[2]!.toLowerCase().replace(/(?<=.{4})s$/,"")};
};

// Language overlap is corroboration only. A matching format, generic color
// or a common word like "view" cannot establish the requested content.
const generic=new Set(["black","white","view","large","small","close","wide","paper","scanned","document","among","beside","near","through","around","above","below","photographic","illustration","portrait","group","ground"]);
export const observationTerms=(asset:StudioAsset,record:VisualAnalysis)=>terms([
  asset.source?.caption,asset.source?.subject,asset.source?.location,asset.context,
  record.understanding?.caption,...(record.understanding?.objects??[]).filter(o=>o.repeatability>=.65).map(o=>o.label),
  ...(record.readableLines??[]).map(l=>l.text)
].join(" "));
const coverageEvidence=(description:string,asset:StudioAsset,record:VisualAnalysis,match:number,evidence:MatchEvidence[]):{level:CoverageLevel;reason:string}=>{
  if(match<.18)return {level:"missing",reason:"No eligible view clears the relevance floor."};
  const form=physicalForm(record);
  if(incompatibleObject(description,record))return {level:"missing",reason:"Visible object differs from the requested evidence."};
  if(form==="marker"&&!/\b(marker|sign|plaque|signage|billboard)s?\b/i.test(description)||
     form!=="letter"&&/\b(?:letters?|correspondence)\b/i.test(description)||
     form!=="newspaper"&&/\bnewspapers?\b/i.test(description))
    return {level:"supporting",reason:"Related material only. The requested object is unconfirmed."};
  if((asset.source?.kind==="illustration"||record.document)&&
     /\b(?:photographs?|photos?|portraits?)\b/i.test(description)&&
     !/\b(?:document|print|illustration|newspaper|drawing|diagram)\b/i.test(description))
    return {level:"supporting",reason:"Printed or illustrated material cannot confirm a photographic request."};
  const observed=observationTerms(asset,record);
  const overlap=[...terms(description)].filter(t=>!generic.has(t)&&observed.has(t));
  const corroborated=evidence.some(e=>e.kind==="pixel-localization"||e.kind==="ocr-overlap"||e.kind==="source-context"&&overlap.length>0);
  const depicted=terms([record.understanding?.caption.split(/\b(?:says|reads|written|words)\b/i)[0],
    ...(record.understanding?.objects??[]).filter(o=>o.repeatability>=.65).map(o=>o.label)].join(" "));
  if(record.understanding&&/\b(?:children|family|survivors?|orphans?|rescuers?)\b/i.test(description)&&
     !asset.source?.subject)return {level:"supporting",reason:"The persons and their historical roles have no supplied identification."};
  const visible=!record.understanding||overlap.some(t=>depicted.has(t))||evidence.some(e=>e.kind==="pixel-localization");
  if(match>=.22&&visible&&(corroborated||overlap.length>=2))
    return {level:"direct",reason:corroborated?"Pixel relevance has additional region, text or supplied source support.":"Matching observations: "+overlap.join(", ")+"."};
  if(match>=.22||overlap.length)return {level:"supporting",reason:overlap.length?"Partial visual agreement: "+overlap.join(", ")+".":"Contextual similarity only. Specific subject unconfirmed."};
  return {level:"uncertain",reason:"Weak visual match without corroboration."};
};

// Scene cues are only priors. A group at a podium can support a public
// ceremony, but cannot establish which ceremony, date or participants.
function sceneFit(beat:NarrativeBeat,description:string,record:VisualAnalysis){
  const caption=record.understanding?.caption??"";
  const publicEvent=/\b(?:ceremony|funeral|burial|wedding|rally|protest|parade|hearing|press conference|memorial service)\b/i.test(description);
  const crowd=/\b(?:group of|crowd|audience|gathered|mourners)\b/i.test(caption);
  const visible=caption.split(/[.!?]/)[0]??"";
  const tokens=terms(description);
  const specific=[...terms(caption)].filter(t=>tokens.has(t)&&!generic.has(t)&&!["long","dark","body","first","original","side","early","period","came","taken"].includes(t));
  const comparison=/\b(?:compar\w+|before and after|contrast\w+)\b/i.test(beat.narration+" "+description);
  const paired=/two (?:images|photos|pictures|portraits)|side by side/i.test(visible);
  const portrait=/\b(face|portrait|headshot)\b/i.test(visible);
  let fit=0;
  if(!publicEvent&&crowd&&/\bpodium\b/i.test(caption)&&/\b(?:suits|ties|flowers|microphone)\b/i.test(caption)&&
     !/\b(?:speaker|podium|conference|speech|delegates|announcement|officials)\b/i.test(description))fit-=.09;
  if(publicEvent&&crowd&&/podium|suits|ceremony|speaking|flowers|microphone/i.test(caption))fit+=.105;
  if(comparison&&paired&&/face|portrait|identity/i.test(description+" "+beat.narration))fit+=.115;
  if(portrait&&/face|portrait/i.test(description))fit+=.035;
  if(/\b(headstone|tombstone|gravestone|grave marker)\b/i.test(visible))
    fit+=/\b(headstone|tombstone|gravestone|grave marker|cemetery)\b/i.test(description)?.07:-.07;
  if(/\b(building|station|street|exterior)\b/i.test(visible)&&/\b(buildings?|streets?|station)\b/i.test(description))fit+=.04;
  const spoken=terms(beat.narration);
  const read=terms((record.readableLines??[]).map(l=>l.text).join(" "));
  const detail=[...read].filter(t=>spoken.has(t)&&!generic.has(t));
  if(detail.length>=2)fit+=Math.min(.08,detail.length*.017);
  const credits=[...read].filter(t=>tokens.has(t)&&!generic.has(t)&&t.length>=4);
  if(credits.length&&specific.some(t=>credits.includes(t)))fit+=.034;
  if(/\b(?:signage|facades?|banners?|advertisement|promotional)\b/i.test(description)&&/\b(?:sign|poster|banner|billboard)\b/i.test(visible))fit+=.058;
  if(/\b(?:coroner|medical|forensic|examination)\b/i.test(description)&&/\b(?:coroner|medical|forensic|examination)\b/i.test(caption))fit+=.06;
  if(/\b(?:buildings?|street|facades?|exterior|midway|visitors|entrance)\b/i.test(description)&&/\b(?:face|portrait|body|headstone)\b/i.test(visible))fit-=.075;
  // A station can supply the requested crowd, and a detached rail car
  // inside a working building is weak evidence of a railway setting.
  const secondaryTransport=/\b(?:many people|crowd|group of men)\b/i.test(caption)&&
    (/\b(?:crowds?|gathered|family|families)\b/i.test(description)||
    /\b(?:underground|interior|tunnel)\b/i.test(description)&&(record.settingScores?.interior??0)>(record.settingScores?.outdoor??0)+.03);
  if(!secondaryTransport&&/\b(?:train|railway|locomotive)\b/i.test(visible)&&!/\b(?:rail\w*|train|station|locomotive)\b/i.test(description+" "+beat.narration))fit-=.09;
  return fit+Math.min(.036,specific.length*.012);
}
export const rankMedia=(brief:ProductionBrief,beatIndex:number,subjectIndex:number,assets:StudioAsset[],records:VisualAnalysis[],history:string[]=[],allowRequiredContext=false)=>{
  const beat=brief.beats[beatIndex]!,lookup=new Map(records.map(record=>[record.assetId,record]));
  const description=beat.visualSubjects[subjectIndex]!.description;
  const eligible=assets.flatMap(asset=>{
    const record=lookup.get(asset.id);
    if(!record)return [];
    const eligible=eligibleSubject(brief,beat,subjectIndex,asset,record);
    // A user-required portrait with no identifying annotation may be used as
    // contextual archival imagery. Never infer a named person's identity or
    // override an explicit source annotation, date, setting or object conflict.
    const contextualRequired=!eligible&&allowRequiredContext&&asset.mustInclude&&asset.mediaKind==="image"&&
      asset.source?.kind!=="illustration"&&!asset.source?.subject&&!asset.source?.caption&&
      (!asset.context||/^https?:\/\/[^\s]+$/i.test(asset.context))&&requestedForm(description)==="portrait"&&!isPrinted(record)&&
      (record.faces.length>0||record.understanding?.objects.some(o=>/^(person|man|woman|human face)$/i.test(o.label)&&o.repeatability>=.65))&&
      !wrongPeriod(brief,beat,subjectIndex,asset)&&!incompatibleObject(description,record)&&!settingMismatch(record,description)&&
      !reservedCeremony(brief,beat,description,record)&&usableFor(asset,record,description);
    if(!eligible&&!contextualRequired)return [];
    return [{asset,record,contextualRequired:!!contextualRequired,match:subjectMatch(record,beat,subjectIndex),evidence:matchEvidence(brief,beat,subjectIndex,asset,record)}];
  });
  const best=Math.max(0,...eligible.map(item=>item.match));
  const observed=eligible.flatMap(item=>{const value=item.record.captionScores?.[`${beat.id}:${subjectIndex}`];return value===undefined?[]:[value];});
  const meanObserved=observed.reduce((a,b)=>a+b,0)/Math.max(1,observed.length);
  return eligible.map(item=>{
    const {record,asset,match}=item;
    // Reserve a uniquely useful future image only when another current image is
    // competitive. Relevance takes precedence over novelty or this reservation.
    let reservation=0;
    if(!history.includes(asset.id)&&eligible.some(other=>other.asset.id!==asset.id&&other.match>=match-.025)){
      for(const future of brief.beats.slice(beatIndex+1))for(let i=0;i<future.visualSubjects.length;i++){
        if(!eligibleSubject(brief,future,i,asset,record))continue;
        const own=subjectMatch(record,future,i),alternative=Math.max(0,...assets.flatMap(other=>{const visual=lookup.get(other.id);return other.id!==asset.id&&visual&&eligibleSubject(brief,future,i,other,visual)?[subjectMatch(visual,future,i)]:[];}));
        // A source strongly associated with a later disclosure can leak it
        // early even when it also scores well for the current request.
        if(future.purpose==="revelation"&&own>=.25&&own>=match-.01&&own>=alternative-.035&&
          eligible.some(other=>other.asset.id!==asset.id&&other.match>=match-.015&&subjectMatch(other.record,future,i)<own-.03))
          reservation=Math.max(reservation,.018);
        if(own>match+.08&&own>alternative+.04)reservation=Math.max(reservation,Math.min(.018,(own-alternative)*.18));
      }
    }
    const recent=history.slice(-3),same=history.at(-1)===asset.id,repeat=recent.includes(asset.id)||record.nearDuplicates.some(id=>recent.includes(id));
    const uses=history.filter(id=>id===asset.id).length;
    const continuity=same&&(beat.pacing==="hold"||beat.composition==="still")?.009:same?-.024:repeat?-Math.min(.022,.008*uses+.006):uses?-.012:0;
    const pixels=Math.min(1,Math.min(record.width,record.height)/900),clarity=Math.min(1,Math.sqrt(Math.max(0,record.sharpness)/90));
    const quality=(pixels*.65+clarity*.35)*.006;
    const vertical=beatIndex===0&&!record.document&&record.width/record.height>.6&&record.width/record.height<1.1?pixels*.009:0;
    const form=visualForm(record),wantedForm=requestedForm(description)??"photograph";
    const representation=asset.source?.kind==="illustration"?.012:wantedForm===form?.012:wantedForm==="photograph"&&isPrinted(record)?-.04:0;
    const corroboration=match>=.18?item.evidence.reduce((sum,evidence)=>sum+(evidence.kind==="source-context"?.018:evidence.kind==="ocr-overlap"?.012:0),0):0;
    const wanted=terms(description);
    const observedWords=terms(record.understanding?.caption??"");
    const overlap=[...wanted].filter(word=>observedWords.has(word));
    const grounding=match>=.20?Math.min(.012,.006*overlap.length):0;
    const descriptionScore=record.captionScores?.[`${beat.id}:${subjectIndex}`];
    const observation=descriptionScore===undefined?0:Math.max(-.012,Math.min(.012,(descriptionScore-meanObserved)*.12));
    const range=asset.source?.capture,period=beat.visualSubjects[subjectIndex]!.period??brief.story.period;
    const chronology=range&&period&&asset.source?.certainty==="approximate"&&(range.to<period.from||range.from>period.to)?.012:0;
    // A supplied subject can distinguish visually similar records, such as a
    // register and coded notes. Require independent pixel and form support.
    const subjectSupport=match>=.22&&form===wantedForm&&asset.source?.subject&&
      brief.story.entities.some(e=>e.kind==="object"&&beat.visualSubjects[subjectIndex]!.entityRefs.includes(e.id)&&
        mentions(asset.source!.subject!,e.name))?.02:0;
    const find=subjectIndex===0?countedFind(beat):undefined;
    const spokenSupport=find&&match>=.22&&observationTerms(asset,record).has(find.word)?.015:0;
    const depicted=record.understanding?.caption??"";
    const environment=/\b(tunnels?|underground|passages?|interior)\b/i;
    const setting=environment.test(description)&&environment.test(depicted)?.065:0;
    const group=/\b(crowds?|families|residents|gathered)\b/i.test(description)&&/\b(crowd|many people)\b/i.test(depicted)?.045:0;
    const people=/\b(?:family|children|families|residents|crowds?)\b/i.test(description);
    const publicView=people&&/\b(?:crowd|many people|group of people|children|family)\b/i.test(depicted)?.045:0;
    const gathering=/\b(?:crowds?|family|families|children|rescuers?|personnel|officials)\b/i.test(description);
    const observers=/\b(?:group|men|women|children|people|crowd|families|family)\b/i.test(depicted);
    const humanFit=gathering?(observers?.028:-.055):0;
    const groupPortrait=/\bgroup photo/i.test(description)&&/\bgroup of\b/i.test(depicted)?.055:0;
    const publicScene=gathering&&/\b(?:children|family|crowds?)\b/i.test(description)&&
      (record.settingScores?.interior??0)>(record.settingScores?.outdoor??0)+.025?-.085:0;
    const panel=asset.derivation&&match>=.24&&/\b(?:buildings?|towers?|factory|exterior)\b/i.test(description)&&/\b(?:buildings?|towers?|factory)\b/i.test(depicted)?.035:0;
    const flight=/\b(balloon|airship|airplane|aircraft|plane|helicopter)\b/i.test(description)&&
      /\b(departure|launch|takeoff|flight)\b/i.test(description)&&airborne(depicted)?.055:0;
    const scene=record.sharedPhotos&&match>=.19?flight+sceneFit(beat,description,record)+setting+Math.max(group,publicView)+panel+humanFit+publicScene+groupPortrait:0;
    const distancePenalty=match<best-.035&&scene<.035?.1:0;
    const composite=!(/compar\w+|side by side/i.test(beat.narration+" "+description)&&/two (?:images|pictures|photos)|side by side/i.test(record.understanding?.caption??""))&&(record.panelCount??0)>=2&&!/montage|collage|comparison/i.test(description);
    const shared=record.sharedPhotos??[];
    const familiar=shared.some(m=>history.some(id=>m.ids.includes(id)&&id!==asset.id));
    const standalone=asset.derivation&&shared.some(m=>assets.some(a=>m.ids.includes(a.id)&&a.id!==asset.derivation!.parentId&&!a.derivation&&!lookup.get(a.id)?.panelCount&&
      (lookup.get(a.id)?.width??0)>record.width));
    const smallPanel=asset.derivation&&Math.min(record.width,record.height)<240&&match<best-.02;
    const redundancy=(smallPanel?.024:0)+(composite?.085:0)+(familiar?(record.panelCount?.075:.035):0)+(standalone?.022:0);
    const repeatCost=record.sharedPhotos&&history.includes(asset.id)&&!beat.callbackTo&&(beat.pacing!=="hold"||history.at(-1)!==asset.id)&&
      eligible.some(c=>!history.includes(c.asset.id)&&!c.record.panelCount&&
        !c.record.nearDuplicates.includes(asset.id)&&!c.record.sharedPhotos?.some(m=>m.ids.includes(asset.id))&&
        c.match>=Math.max(.22,match-.035))?.075:0;
    const score=match+scene-repeatCost-redundancy+spokenSupport+subjectSupport+continuity+quality+vertical+representation+Math.min(.03,corroboration)-chronology+grounding+observation-reservation-distancePenalty;
    return {...item,scene,distancePenalty,coverage:item.contextualRequired?{level:"supporting" as const,reason:"User-selected contextual archive photograph. Historical identity remains unconfirmed."}:coverageEvidence(description,asset,record,match,item.evidence),score,subjectSupport,reservation,observation,overlap,form:visualForm(record)};
  }).sort((a,b)=>b.score-a.score||a.asset.id.localeCompare(b.asset.id));
};

export const editorialIntent=(beat:NarrativeBeat,previous:NarrativeBeat|undefined,next:NarrativeBeat|undefined,seconds:number,document:boolean,verifiedDetail=false,record?:VisualAnalysis)=>{
  const still=beat.composition==="still"||beat.pacing==="hold";
  const intent=beat.purpose==="unresolved"||beat.purpose==="resolution"?"reflect":beat.purpose==="revelation"?"reveal":document||beat.purpose==="explanation"?"inspect":beat.purpose==="aftermath"?"relate":"establish";
  const energy=still?"quiet":beat.pacing==="urgent"?"active":"measured";
  const restAfterActivity=previous?.pacing==="urgent"&&beat.pacing==="measured"&&seconds<4;
  const groupSurvey=record&&record.width>=1200&&record.faces.length>=3&&record.width/record.height>=1.45&&
    seconds>=7&&beat.pacing==="measured"&&(beat.composition??"auto")==="auto";
  const panorama=record&&(groupSurvey||record.width/record.height>=2.1||beat.purpose==="development"&&record.width/record.height>1.45&&seconds>=6)&&seconds>=4&&!document&&beat.composition!=="preserve";
  const punctuation=beat.purpose==="revelation"&&previous?.purpose==="escalation"&&!document&&(beat.composition??"auto")==="auto";
  if(still||restAfterActivity||punctuation||seconds<2.4||document&&!verifiedDetail&&(!record?.sharedPhotos||seconds<4))return {intent,energy,movement:"hold"} as const;
  if(beat.composition==="pan"||panorama&&["context","introduction","development"].includes(beat.purpose))return {intent,energy,movement:"track"} as const;
  if(intent==="reflect"||intent==="relate"||beat.purpose==="context")return {intent,energy,movement:"release"} as const;
  return {intent,energy,movement:next?.pacing==="hold"&&seconds<3?"hold":"approach"} as const;
};

type StoryLink={kind:"introduce"|"continue"|"develop"|"return";origin:number;shared:string[]};
export const storyLink=(brief:ProductionBrief,index:number):StoryLink=>{
  const beat=brief.beats[index]!,subject=beat.visualSubjects[0]!;
  const wanted=terms(subject.description);
  if(beat.callbackTo)return {kind:"return",origin:brief.beats.findIndex(b=>b.id===beat.callbackTo),shared:[]};
  for(let origin=index-1;origin>=0;origin--){
    const prior=brief.beats[origin]!.visualSubjects[0]!;
    const refs=prior.entityRefs.filter(ref=>subject.entityRefs.includes(ref));
    const shared=[...terms(prior.description)].filter(word=>wanted.has(word));
    const specific=brief.story.entities.some(e=>refs.includes(e.id)&&(e.kind==="object"||e.kind==="person"));
    if(!specific&&!(refs.length&&shared.length)&&shared.length<2)continue;
    if(origin<index-1)return {kind:"return",origin,shared};
    const change=/^(?:years later|meanwhile|later that|by then|elsewhere)\b/i.test(beat.narration);
    const linked=!change&&(specific||shared.length>=2)&&!["revelation","resolution","unresolved"].includes(beat.purpose);
    return {kind:linked?"continue":"develop",origin,shared};
  }
  return {kind:"introduce",origin:-1,shared:[]};
};

// Bounded sequence search considers the complete supplied story. It never
// rescues an ineligible source or trades meaningful relevance for novelty.

export function contribution(brief:ProductionBrief,beat:NarrativeBeat,asset:StudioAsset,record:VisualAnalysis){
  const supplied=asset.derivation?"":[asset.context,asset.source?.subject,asset.source?.caption].filter(Boolean).join(" ");
  const evidence=supplied+" "+(record.readableLines??[]).map(line=>line.text).join(" ");
  if(/\b(?:possibly|unconfirmed|unverified|unknown|unrelated|not|alleged|suspect)\b/i.test(evidence))return;
  // Preserve subjects already assigned to a later reveal.
  const named=brief.story.entities.find(e=>!beat.visualSubjects.slice(1).some(subject=>subject.entityRefs.includes(e.id))&&mentions(beat.narration,e.name)&&mentions(evidence,e.name)&&terms(e.name).size>=2);
  if(named)return "entity "+named.id;
  if(!/\b(?:died|dying|deaths?|killed|victims?|injured)\b/i.test(beat.narration))return;
  if(!/\b(?:victims?|those killed|people who died)\b/i.test(evidence))return;
  const shared=[...terms(beat.narration)].filter(w=>terms(evidence).has(w)&&!generic.has(w));
  if(shared.length>=2&&record.faces.length>=2&&/\b(?:portraits?|faces|photographs?)\b/i.test(supplied+" "+record.understanding?.caption))
    return "affected people";
}
// Full-opacity viewing time, excluding title and entrance travel.
export const readingSeconds=(r:VisualAnalysis)=>Math.min(4,1.15+Math.max(
  r.faces.length>1?.3*r.faces.length:0,isPrinted(r)?1+.12*(r.readableLines?.length??0):0));

export const planStoryMedia=(brief:ProductionBrief,assets:StudioAsset[],records:VisualAnalysis[],durations:number[],exclude?:{beatId:string;assetId:string})=>{
  if(!records.some(record=>record.understanding))return;
  type Step={role?:string;beatId:string;assetId:string;score:number;reason:string};
  const totalDuration=Math.max(1,durations.reduce((a,b)=>a+b,0));
  let states:{history:string[];score:number;steps:Step[]}[]=[{history:[],score:0,steps:[]}];
  for(const [index,beat]of brief.beats.entries()){
    const link=storyLink(brief,index);
    const expanded:typeof states=[];
    const priorSubjects=brief.beats[index-1]?.visualSubjects;
    const priorWords=terms(priorSubjects?.[0]?.description??"");
    const freshTerms=[...terms(beat.visualSubjects[0]!.description)].filter(t=>!generic.has(t)&&!priorWords.has(t));
    const find=countedFind(beat);
    if(find)freshTerms.push(find.word);
    for(const state of states){
      const candidates=rankMedia(brief,index,0,assets,records,state.history).filter(c=>c.asset.mediaKind!=="video"||(c.asset.durationSeconds??0)>=(durations[index]??0));
      const prior=state.steps.at(-1);
      const carry=beat.pacing==="hold"&&prior?.role&&beat.visualSubjects.length===1&&
        candidates.find(c=>c.asset.id===prior.assetId&&c.match>=.18&&readingSeconds(c.record)>(durations[index]??0));
      const best=Math.max(0,...candidates.map(c=>c.match));
      // A brief reflection can finish on the current scene when every close
      // alternative would be a third showing. Preserve explicit callbacks,
      // new evidence and the ordinary relevance floor.
      const reflect=beat.purpose==="aftermath"&&beat.pacing==="measured"&&!beat.callbackTo&&
        (beat.composition??"auto")==="auto"&&beat.visualSubjects.length===1&&priorSubjects?.length===1&&
        (durations[index]??0)<3&&candidates.some(c=>c.match===best&&c.asset.id!==prior?.assetId)&&
        candidates.filter(c=>c.match>=best-.015).every(c=>state.history.filter(id=>id===c.asset.id).length>=2);
      const competitive=(carry?[carry]:candidates).map(c=>{
        const previousBeat=brief.beats[index-1];
        const reflective=beat.purpose==="aftermath"&&/families|communities|loss|mourning|grief|survivors/i.test(beat.narration+" "+beat.emotion);
        const role=contribution(brief,beat,c.asset,c.record)??(reflective&&previousBeat&&
          contribution(brief,previousBeat,c.asset,c.record)==="affected people"?"affected people":undefined);
        const available=(durations[index]??0)-(index===0&&beat.purpose==="hook"?3:0);
        const fresh=role&&available>=Math.max(2,readingSeconds(c.record))&&c.match>=.22&&best-c.match<=.12&&
          !state.history.some(id=>id===c.asset.id||c.record.nearDuplicates.includes(id))&&
          !state.steps.some(step=>step.role===role);
        // Restore parity on both CLIP terms and the distance penalty for supported alternatives.
        const gap=fresh?best-c.match:0;
        const credit=fresh?gap+(c.subjectSupport?0:gap)+c.distancePenalty+.075:0;
        const sustain=reflect&&c.asset.id===prior?.assetId&&c.asset.mediaKind==="image"&&
          !isPrinted(c.record)&&c.match>=Math.max(.22,best-.025)&&!c.reservation&&c.coverage.level!=="uncertain";
        return {...c,role:fresh?role:undefined,credit,gap,sustain};
      }).filter(c=>carry||c.sustain||c.match+c.gap+Math.max(0,c.scene)>=Math.max(.18,best-(c.record.subjectScores[`scene:${beat.id}:0`]!==undefined? .045:.015)-c.subjectSupport))
        .filter(c=>beat.id!==exclude?.beatId||c.asset.id!==exclude.assetId)
        .sort((a,b)=>b.score+b.credit-a.score-a.credit).slice(0,6);
      if(!competitive.length){expanded.push({...state,steps:[...state.steps,{beatId:beat.id,assetId:"",score:0,reason:"No direct lead. Search for contextual coverage."}]});continue;}
      for(const candidate of competitive){
        const source=state.steps[link.origin];
        const same=source?.assetId===candidate.asset.id;
        const previous=brief.beats[index-1];
        const connected=link.kind==="continue"&&same&&previous?.visualSubjects.length===1&&
          beat.visualSubjects.length===1&&candidate.asset.mediaKind==="image"&&
          ((durations[index]??0)+(durations[index-1]??0)<=10||competitive.some(other=>other.reservation>0));
        const callback=link.kind==="return"&&same&&candidate.coverage.level!=="uncertain"&&
          (beat.purpose!==brief.beats[link.origin]?.purpose||Boolean(beat.callbackTo&&link.origin<index-1));
        const duplicate=candidate.record.nearDuplicates.includes(state.steps.at(-1)?.assetId??"");
        const continuity=candidate.sustain?.06:connected?.036:callback?.022:duplicate?-.018:link.kind==="introduce"&&state.history.slice(-3).includes(candidate.asset.id)?-.012:0;
        const leadIn=index===1&&brief.version==="1.1"&&previous?.purpose==="hook"&&(durations[0]??0)<2.4&&
          previous.visualSubjects.length===1&&beat.visualSubjects.length===1&&state.steps[0]?.assetId===candidate.asset.id&&
          brief.story.entities.some(e=>e.kind==="place"&&previous.visualSubjects[0]!.entityRefs.includes(e.id)&&beat.visualSubjects[0]!.entityRefs.includes(e.id));
        const repeats=state.steps.at(-1)?.assetId===candidate.asset.id||duplicate;
        const deliberate=beat.pacing==="hold"||beat.composition==="still"||callback;
        let exposure=0;
        if(repeats&&!deliberate&&freshTerms.length){
          for(let j=index-1;j>=0;j--){
            const priorId=state.steps[j]!.assetId;
            if(priorId!==candidate.asset.id&&!candidate.record.nearDuplicates.includes(priorId))break;
            exposure+=durations[j]??0;
          }
        }
        // Only trade continuity for a distinct, competitive view that actually
        // supports new information. Scale by exposure relative to this story.
        const currentWords=observationTerms(candidate.asset,candidate.record);
        const alternative=exposure>0&&competitive.some(other=>{
          if(other.asset.id===candidate.asset.id||candidate.record.nearDuplicates.includes(other.asset.id)||
            other.record.nearDuplicates.includes(candidate.asset.id)||other.reservation||other.coverage.level==="uncertain")return false;
          const words=observationTerms(other.asset,other.record);
          return freshTerms.some(t=>words.has(t)&&!currentWords.has(t))||
            other.coverage.level==="direct"&&candidate.coverage.level!=="direct";
        });
        const seen=state.steps.reduce((s,step,j)=>s+(step.assetId===candidate.asset.id?durations[j]??0:0),0);
        const accumulated=candidate.record.sharedPhotos!==undefined&&!callback&&seen>=5&&competitive.some(c=>c.asset.id!==candidate.asset.id&&!state.history.includes(c.asset.id)&&!c.reservation&&c.match>=candidate.match-.025)
          ?Math.min(.085,seen*.004):0;
        const pressure=Math.max(accumulated,alternative?Math.min(.075,.14*exposure/totalDuration):0);
        const score=carry?2*best+continuity:candidate.score+Math.max(0,candidate.scene)*.65+candidate.credit-pressure+(candidate.subjectSupport?best:candidate.match)+continuity+(leadIn?.065:0);
        expanded.push({history:[...state.history,candidate.asset.id],score:state.score+score,steps:[...state.steps,{role:candidate.role,beatId:beat.id,assetId:candidate.asset.id,score:Number(score.toFixed(6)),reason:`${candidate.sustain?"Extend the current photograph through a brief reflection instead of repeating an earlier view. ":""}${link.kind} from ${source?.beatId??"new subject"} [${link.shared.join(", ")}], caption overlap [${candidate.overlap.join(", ")}]. Complete-story search among ${competitive.length} competitive eligible images including evidence overrides, scene adjustment ${candidate.scene.toFixed(3)}, ordinary window ${((candidate.record.subjectScores[`scene:${beat.id}:0`]===undefined?.015:.045)+candidate.subjectSupport).toFixed(3)} of the best pixel match; linked source support ${candidate.subjectSupport.toFixed(3)}, short opening continuity ${Boolean(leadIn)}, reuse adjustment ${pressure.toFixed(3)}; relevance ${candidate.match.toFixed(3)}, model-description contribution ${candidate.observation.toFixed(3)}, continuity ${continuity.toFixed(3)}, future reservation ${candidate.reservation.toFixed(3)}. Identity requires supplied context. Brief hold ${Boolean(carry)}. Coverage ${candidate.role??'ordinary match'} +${candidate.credit.toFixed(3)}.`}]});
      }
    }
    states=expanded.sort((a,b)=>b.score-a.score||a.history.join().localeCompare(b.history.join())).slice(0,16);
  }
  return {version:"story-search-v1" as const,decisions:states[0]!.steps};
};

export const chooseTreatment=(beat:NarrativeBeat,previous:NarrativeBeat|undefined,next:NarrativeBeat|undefined,seconds:number,document:boolean,verifiedDetail:boolean,record:VisualAnalysis,subject=0)=>{
  const base=editorialIntent(beat,previous,next,seconds,document,verifiedDetail,record);
  if(!record.understanding||document)return base;
  const focal=localizedSubject(record,beat,subject),r=focal?.region;
  const query=beat.id+":"+subject;
  const requested=terms(beat.visualSubjects[subject]?.description??"");
  const anchored=record.regions?.filter(candidate=>candidate.kind==="object"&&(candidate.repeatability??0)>=.85&&
    candidate.label&&terms(candidate.label).size>0&&[...terms(candidate.label)].some(term=>requested.has(term))&&
    (candidate.subjectScores?.[query]??0)>=Math.max(.225,(record.subjectScores[query]??0)-.035)&&
    Math.min(record.width*candidate.region.width,record.height*candidate.region.height)>=80&&
    candidate.region.width*candidate.region.height<.65).sort((a,b)=>(b.subjectScores[query]??0)-(a.subjectScores[query]??0))[0];
  const supported=r&&Math.min(record.width*r.width,record.height*r.height)>=360&&Math.min(record.width,record.height)>=1000;
  const explicit=beat.composition??"auto",constrained=explicit==="still"||beat.pacing==="hold"||seconds<2.4;
  const alternatives:{movement:"hold"|"approach"|"release"|"track"|"detail";score:number;reason:string}[]=[
    {movement:"hold",score:constrained?1:base.movement==="hold"?.9:.35,reason:constrained?"Stillness is directed or speech leaves no settling time.":Math.min(record.width,record.height)<500?"Native pixels do not support detail enlargement; a whole-image movement may still serve the narrative.":"Stable context preserves audience attention."},
  ];
  if(!constrained){
    if(base.movement!=="hold")alternatives.push({movement:base.movement,score:.65,reason:`Supplied ${beat.purpose} purpose and neighboring pacing support ${base.movement}.`});
    if(supported&&seconds>=4.5&&explicit!=="preserve"&&(explicit==="detail"||["explanation","development","revelation","escalation"].includes(beat.purpose)))alternatives.push({movement:"detail",score:explicit==="detail"?.99:.83,reason:`Repeatable localized subject agrees with regional CLIP and has ${Math.round(record.width*r.width)}×${Math.round(record.height*r.height)} native pixels; establish context before approaching it.`});
    if(explicit==="auto"&&seconds>=5&&record.width>=1400&&record.width/record.height>=2&&
       /landscape|panoram|valley|waterfront|shore|horizon|skyline|wide view/i.test(beat.visualSubjects[subject]?.description??""))
      alternatives.push({movement:"track",score:.76,reason:"A broad establishing view and sustained narration allow a lateral survey."});
    if(explicit==="pan"&&record.width>=1200)alternatives.push({movement:"track",score:.99,reason:"Directed survey has sufficient source resolution and speech time."});
  }
  alternatives.sort((a,b)=>b.score-a.score||a.movement.localeCompare(b.movement));
  const winner=alternatives[0]!;
  const anchor=!constrained&&seconds>=4.5&&["approach","release"].includes(winner.movement)?anchored?.region:undefined;
  return {...base,movement:winner.movement,focalRegion:winner.movement==="detail"?r:anchor,alternatives,reason:winner.reason+(anchor?" Repeatable matching region directs the full-image motion.":"")};
};

export const spokenReveal=(beat:NarrativeBeat,subjectIndex:number,words:{text:string;start:number}[],after:number,end:number)=>{
  const wanted=terms(beat.visualSubjects[subjectIndex]!.description),prior=terms(beat.visualSubjects.slice(0,subjectIndex).map(subject=>subject.description).join(" "));
  const distinctive=new Set([...wanted].filter(word=>!prior.has(word)));
  // A late literal mention must not be pulled forward to an unrelated conjunction.
  const literal=words.find(word=>distinctive.has(term(word.text)));
  if(literal)return literal.start>after+.45&&literal.start<end-1?literal.start:undefined;
  const clause=words.find(word=>word.start>after+.45&&word.start<end-1&&/^(and|but|then|while)$/i.test(word.text));
  return clause?.start;
};

// Layering explains a relationship. A change of place, subject or representation
// deserves a fresh image cut. Repeating an already established pair adds no context.
export const revealTreatment=(beat:NarrativeBeat,primary:VisualAnalysis,secondary:VisualAnalysis,previousAssets:string[]):{kind:"layer"|"cut";reason:string}=>{
  const [first,next]=beat.visualSubjects;
  const shared=first&&next&&first.entityRefs.some(ref=>next.entityRefs.includes(ref));
  const a=requestedSetting(first?.description??""),b=requestedSetting(next?.description??"");
  const contrast=a&&b&&a!==b||isPrinted(primary)!==isPrinted(secondary)&&beat.composition!=="preserve";
  if(contrast||!shared||beat.pacing==="urgent"||previousAssets.includes(primary.assetId)&&previousAssets.includes(secondary.assetId))return {kind:"cut",reason:contrast?"A contrasting setting or representation changes the viewer's focus.":!shared?"Distinct supplied subjects have no declared relationship to explain in a stack.":"The relationship is already established or the narration calls for a direct cut."};
  return {kind:"layer",reason:"Shared supplied entity context benefits from simultaneous comparison."};
};





