import { readFileSync } from "node:fs";
import path from "node:path";
import { appConfig } from "../config.js";
import type { EditorialGraphic, StudioTimeline, TimedWord, StudioCaption, Region } from "@dark-archive/shared";
import {shortsLayout} from "./layout.js";

export const studioFontsDir=path.join(appConfig.repoRoot,"assets","studio","fonts");
type FontMetrics="sans"|"sansStrong"|"serif"|"italic"|"display";
const advances=JSON.parse(readFileSync(path.join(studioFontsDir,"approved-metrics.json"),"utf8")) as Record<FontMetrics,Record<string,number>>;
const assMetrics=JSON.parse(readFileSync(path.join(studioFontsDir,"approved-ass-metrics.json"),"utf8")) as Record<FontMetrics,number>;
// Approved Baskerville narration, 12.5% larger than the selected 80-unit proof.
// Renderer advances are calibrated; phrases wrap without size changes.
export const typeRoles={
  narration:{family:"Baskerville Old Face",size:90,bold:600,emphasisBold:700,metrics:"serif",resolvedFace:"BaskOldFace"},
  title:{family:"Baskerville Old Face",size:121,weight:400,metrics:"serif"},
  coverTitle:{family:"Franklin Gothic Demi Cond",size:208,weight:400,metrics:"display",resolvedFace:"FranklinGothic-DemiCond"},
  subtitle:{family:"Segoe UI Semilight",size:40,weight:600,metrics:"sans"},
  context:{family:"Segoe UI Semilight",size:38,weight:600,metrics:"sans"},
  annotation:{family:"Source Sans 3",size:32,weight:600,metrics:"sans"},
  quotation:{family:"Libre Baskerville",size:56,weight:400,metrics:"italic"},
} as const;
export type TypeRole=keyof typeof typeRoles;
export const captionWidth=1080*shortsLayout.caption.width;
export const textWidth=(text:string,role:TypeRole)=>{
  const style=typeRoles[role],table=advances[style.metrics];
  return [...text].reduce((sum,char)=>sum+(table[char]??1),0)*style.size*assMetrics[style.metrics]*1.025;
};
export const typeLines=(text:string,role:TypeRole,width=864):string[]=>{
  const lines:string[]=[];let line="";
  for(const word of text.trim().split(/\s+/)){
    // Existing hyphens are legitimate break opportunities; no invented hyphen
    // or type-size change is needed. Very long tokens break by grapheme.
    const units=word.split(/(?<=-)/u);let first=true;
    for(const unit of units){
      let token=unit;
      if(line&&textWidth(line+(first?" ":"")+token,role)>width){lines.push(line);line="";}
      if(textWidth(token,role)>width){
        for(const {segment}of new Intl.Segmenter(undefined,{granularity:"grapheme"}).segment(token)){
          if(line&&textWidth(line+segment,role)>width){lines.push(line);line="";}
          line+=segment;
        }
      }else line+=(line&&first?" ":"")+token;
      first=false;
    }
  }
  if(line)lines.push(line);
  return lines;
};

// Opening/cover display is allowed to adapt to title length. Narration never
// uses this fitting path and retains its fixed approved optical size.
export const openingTitleLayout=(text:string,area:Region,width:number,height:number)=>{
  const role="coverTitle",maximum=typeRoles[role].size*width/1080,minimum=132*width/1080;
  const fit=(size:number)=>{
    const lines=typeLines(text.toUpperCase(),role,area.width*width*typeRoles[role].size/size);
    const step=size*.86,capacity=Math.max(1,Math.min(4,Math.floor((area.height*height-size*.80)/step)+1));
    const intactWords=text.toUpperCase().split(/\s+/).every(word=>textWidth(word,role)*size/typeRoles[role].size<=area.width*width);
    return {lines,size,step,capacity,intactWords};
  };
  for(let size=maximum;size>=minimum;size-=4*width/1080){const result=fit(size);if(result.intactWords&&result.lines.length<=result.capacity)return {...result,pages:1};}
  const result=fit(minimum);return {...result,pages:Math.ceil(result.lines.length/result.capacity)};
};

// Legacy treatment/position metadata must never select another narration font.
export const captionRole=(_caption:Pick<StudioCaption,"text"|"emphasis"|"treatment">):"narration"=>"narration";
export const captionGroups=(words:TimedWord[],emphasis:string[],_closing=false):TimedWord[][]=>{
  const normalized=(s:string)=>s.toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
  const prohibited=new Set<number>();
  for(const phrase of emphasis){
    const tokens=phrase.split(/\s+/).map(normalized);
    if(tokens.length<2)continue;
    const at=words.findIndex((_,i)=>tokens.every((token,j)=>words[i+j]&&normalized(words[i+j]!.text)===token));
    if(at>=0){
      const selected=words.slice(at,at+tokens.length),duration=selected.at(-1)!.end-selected[0]!.start;
      if(duration<=3.2&&typeLines(phrase,"narration",captionWidth).length<=2)for(let j=1;j<tokens.length;j++)prohibited.add(at+j);
    }
  }
  const costs=new Array<number>(words.length+1).fill(Infinity),next=new Array<number>(words.length).fill(0);costs[words.length]=0;
  for(let i=words.length-1;i>=0;i--){
    for(let j=i+1;j<=words.length;j++){
      const slice=words.slice(i,j),last=slice.at(-1)!,duration=last.end-slice[0]!.start;
      const text=slice.map(word=>word.text).join(" "),role=captionRole({text,emphasis});
      if(j>i+1&&(duration>2.8||j-i>8))break;
      if(j>i+1&&typeLines(text,role,captionWidth).length>2)continue;
      if(prohibited.has(j)&&j<words.length)continue;
      const dangling=/^(the|a|an|of|to|on|in|for|and|but|from|with|as|that|had|been|was|were|is|are|be|by|their|its|more|than|very|completely|across|around|through|beside|against|under|between|beyond|near|inside|into|over|ordinary|normal|largest|small|large|last|first|next|second|third|same|other|few)$/i.test(normalized(last.text));
      const punctuation=/[.!?;]$/.test(last.text),clause=/[,;:]$/.test(last.text)||/^(and|but|while|before|after|with|from)$/i.test(normalized(words[j]?.text??""));
      const cost=2+Math.abs(duration-2.25)*.65+(duration<.8?2:0)+(dangling?4:0)-(punctuation?1:clause?2.1:0)+costs[j]!;
      if(cost<costs[i]!){costs[i]=cost;next[i]=j;}
      if(punctuation||words[j]&&words[j]!.start-last.end>.32)break;
    }
    // An unusually long emphasized phrase may exceed a cue's reading budget.
    // In that case allow the ordinary phrase split; never drop words.
    if(!next[i]){next[i]=i+1;costs[i]=3+costs[i+1]!;}
  }
  const result:TimedWord[][]=[];
  for(let i=0;i<words.length;){const end=next[i]!;result.push(words.slice(i,end));i=end;}
  return result;
};

const stamp=(s:number)=>{ const cs=Math.round(s*100);return `${Math.floor(cs/360000)}:${String(Math.floor(cs/6000)%60).padStart(2,"0")}:${String(Math.floor(cs/100)%60).padStart(2,"0")}.${String(cs%100).padStart(2,"0")}`; };
const assText=(s:string)=>s.replace(/\\/g,"＼").replace(/[{}]/g,"").replace(/\r?\n/g," ");
export const captionLines=(text:string,_closing=false):string[]=>{
  const role="narration",words=text.split(/\s+/);
  if(text.length<=25&&textWidth(text,role)<=captionWidth)return [text];
  const candidates=words.slice(1).map((_,i)=>{
    const left=words.slice(0,i+1).join(" "),right=words.slice(i+1).join(" ");
    const a=textWidth(left,role),b=textWidth(right,role);
    const dangling=/\b(the|a|an|of|to|on|in|for|and|from|with|as|had|been)$/i.test(left);
    return {lines:[left,right],cost:Math.abs(a-b)+(dangling?150:0),fits:Math.max(a,b)<=captionWidth};
  }).filter(candidate=>candidate.fits).sort((a,b)=>a.cost-b.cost);
  return candidates[0]?.lines??typeLines(text,role,captionWidth);
};
const captionText=(text:string,emphasis:string[])=>{
  const font=typeRoles.narration;
  let value=captionLines(assText(text)).join("\\N");
  for(const phrase of emphasis){const escaped=phrase.split(/\s+/).map(word=>word.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")).join("(?:\\s|\\\\N)+");value=value.replace(new RegExp(escaped,"ig"),match=>`{\\c&HA8C4D1&\\b${font.emphasisBold}}${match}{\\c&HEDEEEA&\\b${font.bold}}`);}
  return value;
};
const graphicAss=(graphic:EditorialGraphic,timeline:StudioTimeline)=>{
  const x=Math.round(graphic.x*timeline.width),y=Math.round(graphic.y*timeline.height),entrance=Math.round((graphic.entrance??.45)*1000);
  const opening=graphic.kind==="title"||graphic.kind==="cover-title";
  const style=opening?"OpeningTitle":graphic.kind==="emphasis"||graphic.kind==="hook"?"Title":graphic.kind==="subtitle"?"Subtitle":"Context";
  const rule=graphic.kind==="rule",color=graphic.kind==="brand"||rule?"&HA8C4D1&":"&HEDEEEA&";
  const accent=graphic.kind==="emphasis"?graphic.accent:undefined;
  const lettering=accent?graphic.text.split(/(\s+)/).map((token,i)=>{
    if(i!==accent.wordIndex*2)return assText(token);
    const at=accent.offsetMs;
    return `{\\t(${at},${at+accent.riseMs},\\1c&HA8C4D1&)}${assText(token)}`;
  }).join(""):assText(graphic.text);
  const content=rule?`{\\p1}m 0 0 l ${Math.round(graphic.width*timeline.width)} 0 l ${Math.round(graphic.width*timeline.width)} ${Math.max(2,Math.round(graphic.size*timeline.height))} l 0 ${Math.max(2,Math.round(graphic.size*timeline.height))}{\\p0}`:lettering;
  const display=opening?`\\fscx102\\fscy102\\t(0,${entrance},\\fscx100\\fscy100)`:"";
  return `Dialogue: 2,${stamp(graphic.start)},${stamp(graphic.end)},${style},,0,0,0,,{\\an7\\move(${x},${y+Math.round(timeline.height*.008)},${x},${y},0,${entrance})\\fs${Math.round(graphic.size*timeline.width)}\\c${color}\\fad(${opening?100:140},${opening?200:graphic.exitMs??300})${display}${graphic.kind==="hook"?`\\b${typeRoles.narration.bold}`:""}${graphic.kind==="brand"?"\\fsp5":graphic.kind==="context"?"\\fsp2.5":"\\fsp0.5"}}${content}`;
};

export const assertNarrationAss=(ass:string,width:number):void=>{
  const font=typeRoles.narration;
  const lines=ass.split(/\r?\n/),styles=lines.filter(line=>line.startsWith("Style: Narration,")).map(line=>line.slice(7).split(","));
  if(styles.length!==1||styles[0]![1]!==font.family||Number(styles[0]![2])!==Math.round(font.size*width/1080)||styles[0]![7]!=="0")throw new Error("Conflicting narration subtitle style");
  for(const line of lines.filter(line=>line.startsWith("Dialogue: 3,"))){
    const fields=line.split(","),text=fields.slice(9).join(",");
    if(fields[3]!=="Narration"||/\\(?:fn|fs|r)/.test(text))throw new Error("Narration must use one family and size, including emphasis and closing captions");
    if([...text.matchAll(/\\b(-?\d+)/g)].some(match=>Number(match[1])!==font.bold&&Number(match[1])!==font.emphasisBold))throw new Error("Unexpected narration weight override");
  }
};

// libass reports the actual PostScript face it used. Family declarations and
// installed-file checks alone cannot detect a substituted renderer font.
const fontSelections=(stderr:string,family:string)=>[...stderr.matchAll(/fontselect:\s*\((.+),\s*(-?\d+),\s*-?\d+\)\s*->\s*.+,\s*\d+,\s*([^\r\n]+)/g)]
    .filter(match=>match[1]===family).map(match=>({family:match[1]!,requestedWeight:Number(match[2]),resolvedFace:match[3]!.trim()}));
export const verifyNarrationFonts=(stderr:string)=>{
  const font=typeRoles.narration;
  const selections=fontSelections(stderr,font.family)
    .filter(selection=>selection.requestedWeight===font.bold||selection.requestedWeight===font.emphasisBold);
  const key=(name:string)=>name.toLowerCase().replace(/[^a-z0-9]/g,"");
  if(!selections.length)throw new Error(`Renderer did not report narration font resolution for ${font.family}`);
  if(selections.some(selection=>key(selection.resolvedFace)!==key(font.resolvedFace)))throw new Error(`Narration font substitution: expected ${font.resolvedFace}, resolved ${selections.map(selection=>selection.resolvedFace).join(", ")}`);
  return {passed:true,expectedFamily:font.family,expectedFace:font.resolvedFace,selections};
};
export const verifyOpeningFont=(stderr:string)=>{
  const font=typeRoles.coverTitle,selections=fontSelections(stderr,font.family);
  if(!selections.length||selections.some(item=>item.resolvedFace!==font.resolvedFace))throw new Error(`Opening title font did not resolve to ${font.resolvedFace}`);
  return {passed:true,expectedFamily:font.family,expectedFace:font.resolvedFace,selections};
};
// The timeline retains the complete spoken transcript. A dramatic graphic can
// present one whole cue instead, at exactly its original speech interval. Never
// hide a larger caption merely because it contains one emphasized word.
export const captionBurns=(caption:StudioCaption,timeline:StudioTimeline):StudioCaption[]=>{
  const key=(text:string)=>text.toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
  const words=(text:string)=>text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
  const index=timeline.captions.indexOf(caption);
  const month=/\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\b/i;
  const year=/\b(?:1[5-9]|20)\d{2}\b/;
  const previous=timeline.captions[index-1],next=timeline.captions[index+1];
  const date=previous&&month.test(previous.text)&&year.test(caption.text)?previous.text+" "+caption.text:
    next&&month.test(caption.text)&&year.test(next.text)?caption.text+" "+next.text:undefined;
  const groups=new Map<string,{kind:string;start:number;end:number;text:string[]}>();
  for(const g of timeline.editorialGraphics??[]){
    if(!["emphasis","title","subtitle","hook","context"].includes(g.kind))continue;
    const id=`${g.kind}:${g.start}:${g.end}`,group=groups.get(id)??{kind:g.kind,start:g.start,end:g.end,text:[]};group.text.push(g.text);groups.set(id,group);
  }
  const partner=date?(year.test(caption.text)?previous:next):undefined;
  const partnerCovered=partner&&[...groups.values()].some(g=>g.start<=partner.start&&g.end>=partner.end&&
    (" "+words(g.text.join(" "))+" ").includes(" "+words(partner.text)+" "));
  const splitNamed=(cue:StudioCaption|undefined,prior:StudioCaption|undefined)=>{
    if(!cue||!prior)return;
    const match=cue.text.match(/^(as|called|known as|named)\s+(the\s+.+)$/i);
    if(!match)return;
    const g=[...groups.values()].find(g=>g.kind==="emphasis"&&key(g.text.join(" "))===key(match[2]!)&&g.start>cue.start&&g.end>=cue.end-.04);
    if(!g||cue.start-prior.end>.35||typeLines(prior.text+" "+match[1],"narration",captionWidth).length>2)return;
    return {g,prefix:match[1]!};
  };
  const own=splitNamed(caption,previous);
  if(own)return [];
  const following=splitNamed(next,caption);
  if(following)return [{...caption,text:caption.text+" "+following.prefix,end:following.g.start}];
  let burns=[caption];
  for(const group of groups.values()){
    const text=group.text.join(" "),represents=group.kind==="emphasis"?key(text)===key(caption.text):` ${words(text)} `.includes(` ${words(caption.text)} `);
    if(!represents||date&&!partnerCovered&&!words(text).includes(words(date)))continue;
    burns=burns.flatMap(cue=>group.end<=cue.start||group.start>=cue.end?[cue]:[...(cue.start<group.start?[{...cue,end:group.start}]:[]),...(cue.end>group.end?[{...cue,start:group.end}]:[])]);
  }
  return burns;
};
export const captionPresentedByGraphic=(caption:StudioCaption,timeline:StudioTimeline)=>captionBurns(caption,timeline).length===0;
export const studioAss=(timeline:StudioTimeline,includeCaptions=true):string=>{const font=typeRoles.narration,ass=`[Script Info]
ScriptType: v4.00+
PlayResX: ${timeline.width}
PlayResY: ${timeline.height}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Narration,${font.family},${Math.round(font.size*timeline.width/1080)},&H00EDEEEA,&H00EDEEEA,&H00100E0C,&H88000000,0,0,0,0,100,100,0.4,0,1,0.7,0.7,2,${Math.round(timeline.width*.10)},${Math.round(timeline.width*.10)},${Math.round(timeline.height*.10)},1
Style: Title,Baskerville Old Face,${Math.round(timeline.width*.112)},&H00EDEEEA,&H00EDEEEA,&H00100E0C,&H88000000,0,0,0,0,100,100,0.5,0,1,0,0,7,0,0,0,1
Style: OpeningTitle,${typeRoles.coverTitle.family},${Math.round(typeRoles.coverTitle.size*timeline.width/1080)},&H00EDEEEA,&H00EDEEEA,&H00100E0C,&H88000000,0,0,0,0,100,100,0.4,0,1,0.5,1,7,0,0,0,1
Style: Subtitle,Segoe UI Semilight,${Math.round(timeline.width*.037)},&H00D8DBD6,&H00D8DBD6,&H00100E0C,&H88000000,0,0,0,0,100,100,0.5,0,1,0,0,7,0,0,0,1
Style: Context,Segoe UI Semilight,${Math.round(timeline.height*.020)},&H00B7B7AC,&H00B7B7AC,&H00100E0C,&H88000000,0,0,0,0,100,100,3,0,1,0,0,7,${Math.round(timeline.width*.08)},${Math.round(timeline.width*.08)},${Math.round(timeline.height*.065)},1
Style: Date,Georgia,${Math.round(timeline.height*.044)},&H00E3E2D7,&H00E3E2D7,&H00100E0C,&H88000000,0,0,0,0,100,100,0,0,1,0,0,7,${Math.round(timeline.width*.08)},${Math.round(timeline.width*.08)},${Math.round(timeline.height*.095)},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${(includeCaptions?timeline.captions.flatMap(caption=>captionBurns(caption,timeline)):[]).map(caption=>`Dialogue: 3,${stamp(caption.start)},${stamp(caption.end)},Narration,,0,0,0,,{\\an2\\pos(${Math.round(timeline.width*(shortsLayout.caption.x+shortsLayout.caption.width/2))},${Math.round(timeline.height*shortsLayout.captionBaseline)})\\b${font.bold}\\fad(90,90)}${captionText(caption.text,caption.emphasis??[])}`).join("\n")}
${(timeline.graphics??[]).flatMap(graphic=>[`Dialogue: 1,${stamp(graphic.start)},${stamp(graphic.end)},Context,,0,0,0,,{\\fad(350,400)}${assText(graphic.eyebrow.toUpperCase())}`,`Dialogue: 1,${stamp(graphic.start)},${stamp(graphic.end)},Date,,0,0,0,,{\\fad(350,400)}${assText(graphic.title)}`]).join("\n")}
${(includeCaptions?timeline.editorialGraphics??[]:timeline.coverGraphics??timeline.editorialGraphics??[]).map(graphic=>graphicAss(graphic,timeline)).join("\n")}
`;
  assertNarrationAss(ass,timeline.width);return ass;
};



// A named-event card begins when the spoken name starts. Keep the connecting
// words in the preceding readable sentence and leave the original sidecars.
export function refineNamedGraphics(t:StudioTimeline,narration:{words:TimedWord[]}){
  for(const g of t.editorialGraphics??[]){
    if(g.kind!=="emphasis"||g.y<.38||g.y>.5)continue;
    const match=g.text.match(/^(as|called|known as|named)\s+(the\s+.+)$/i);
    if(!match||match[2]!.split(/\s+/).length<3)continue;
    const i=t.captions.findIndex(c=>Math.abs(c.start-g.start)<.035&&c.text===g.text);
    if(i<1)continue;
    const cue=t.captions[i]!,prior=t.captions[i-1]!;
    if(cue.start-prior.end>.35||typeLines(prior.text+" "+match[1],"narration",captionWidth).length>2)continue;
    const words=narration.words.filter(w=>w.start>=cue.start-.035&&w.start<cue.end);
    const anchor=words[match[1]!.split(/\s+/).length]?.start;
    if(anchor===undefined||anchor<=g.start||g.end-anchor<1.2)continue;
    const priorStart=g.start;
    const shot=t.shots.find(s=>s.startFrame<=Math.round(priorStart*t.fps)&&s.endFrame>=Math.round(g.end*t.fps));
    if(shot?.kind==="image"&&shot.composition?.layers.length===1){
      const a=shot.composition.layers[0]!.animation;
      if(a&&Math.abs(a.exit+shot.startFrame-Math.round(priorStart*t.fps))<=1)
        a.exit=Math.round(anchor*t.fps)-shot.startFrame;
    }
    g.text=match[2]!.replace(/[.!?]$/,"");g.start=anchor;
    const units=textWidth(g.text,"title")/typeRoles.title.size;
    g.size=Math.min(.098,.87/units);g.width=units*g.size;g.x=(1-g.width)/2;
    if(g.accent){g.accent.offsetMs-=Math.round((anchor-priorStart)*1000);g.accent.wordIndex-=match[1]!.split(/\s+/).length;if(g.accent.offsetMs<0||g.accent.wordIndex<0)delete g.accent;}
  }
}
