import type {ProductionBrief,StudioAsset,VisualAnalysis} from "@dark-archive/shared";
import {physicalForm,visualForm,wrongPeriod} from "./editorial.js";
const tokens=(s:string):string[]=>s.toLowerCase().match(/\p{L}+/gu)??[];
const names=(s:string)=>tokens(s).filter(w=>w.length>=3);
export function closureEvidence(brief:ProductionBrief,assets:StudioAsset[],analysis:VisualAnalysis[]){
  const beat=brief.beats.at(-1)!;
  if(!["resolution","aftermath","unresolved"].includes(beat.purpose)||beat.callbackTo||
    (beat.composition??"auto")!=="auto")return [];
  const refs=new Set(beat.visualSubjects.flatMap(v=>v.entityRefs));
  const entities=brief.story.entities.filter(e=>refs.has(e.id)||e.id.startsWith("alias-")&&refs.has("topic"));
  const outcome=brief.beats.slice(-2).map(b=>b.narration).join(" ");
  return assets.flatMap(asset=>{
    const r=analysis.find(x=>x.assetId===asset.id);
    if(!r||asset.mediaKind!=="image"||r.panelCount)return [];
    const form=physicalForm(r),portrait=visualForm(r)==="portrait";
    const memorial=form==="memorial"||form==="marker"&&/memorial|monument|commemorat/i.test(r.understanding?.caption??"");
    if(asset.source?.kind==="illustration"&&form!=="diagram"&&form!=="map")return [];
    if(memorial&&!/\b(dead|died|death|killed|buried|burial|remains|victims|funeral|commemorated|lost their lives)\b/i.test(outcome))return [];
    if(!memorial&&!portrait&&!["newspaper","document","diagram","map","letter"].includes(form))return [];
    if(!memorial&&!portrait&&!/\b(record|report|newspaper|document|letter|map|diagram|evidence|inquiry|investigation|headline|archives?)s?\b/i.test(beat.narration))return [];
    const supplied=tokens(asset.source?.subject||asset.context||"");
    const lines=[...(r.readableLines??[]).map(l=>l.text),...(r.inscriptionLines??[])];
    const ocr=tokens(lines.join(" ")),caption=tokens(r.understanding?.caption??"");
    for(const e of entities){
      if(e.kind==="date"||e.kind==="object"||portrait&&!memorial&&e.kind!=="person")continue;
      const parts=names(e.name),last=parts.at(-1);
      if(!last||parts.length<2)continue;
      const stated=supplied.some((_,i)=>parts.every((word,j)=>supplied[i+j]===word));
      // Faces, dates and a surname by itself are never identification.
      const unique=brief.story.entities.filter(x=>x.kind===e.kind&&names(x.name).at(-1)===last).length===1;
      const first=parts[0]!;
      const middle=parts.slice(1,-1);
      const captionSupport=memorial&&caption.includes(first)&&middle.every(x=>
        caption.includes(x)||x.length>=5&&caption.some(w=>w.length===x.length&&w.slice(0,-1)===x.slice(0,-1)));
      const linked=unique&&e.kind!=="place"&&first.length>=4&&ocr.includes(last)&&
        (ocr.includes(first)&&middle.every(x=>ocr.includes(x)||caption.includes(x))||captionSupport);
      if(!stated&&(!linked||!memorial&&portrait||asset.source?.subject))continue;
      if(memorial&&e.kind!=="person"&&!stated)continue;
      const affinity=Math.max(r.beatScores[beat.id]??0,...beat.visualSubjects.map((_,i)=>r.subjectScores[beat.id+":"+i]??0));
      if(affinity<.22||wrongPeriod(brief,beat,0,asset))continue;
      return [{asset,record:r,form:memorial?"memorial":form,entity:e.name,score:affinity+(stated?.1:0),
        reason:"Context only. "+form+" associated with "+e.name+" by "+(stated?"supplied context":"inscription and corroborating name evidence")+". No event depiction or capture date inferred."}];
    }
    return [];
  }).sort((a,b)=>b.score-a.score);
}
