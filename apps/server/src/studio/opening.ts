import type {ProductionBrief,Region,VisualAnalysis} from "@dark-archive/shared";
import {containImage,projectRegion} from "./layout.js";
import {isPrinted,localizedSubject} from "./editorial.js";
import {openingTitleLayout,typeLines,textWidth} from "./typography.js";

const hookSize=54;
const hookStep=66/1920;
const hookWrap=(text:string,width:number)=>typeLines(text,"narration",width*1080*90/hookSize);
const overlap=(a:Region,b:Region)=>Math.max(0,Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y));
// The approved stacked and side language remains; actual focal geometry and
// measured texture decide when either arrangement can carry a readable title.
export const adaptiveOpening=(brief:ProductionBrief,hero:VisualAnalysis,width:number,height:number,hookText?:string)=>{
  const colon=brief.story.title.indexOf(":"),title=colon<=0?brief.story.title:brief.story.title.slice(0,colon),subtitle=colon<=0?undefined:brief.story.title.slice(colon+1).trim();
  const focal=localizedSubject(hero,brief.beats[0]!);
  const subjects=[...hero.faces,...(focal?[focal.region]:[])];
  const mode:"archive"|"subject"|"environment"=isPrinted(hero)?"archive":subjects.length?"subject":"environment";
  const options=(["stacked","side"] as const).map(layout=>{
    const side=layout==="side",photo=containImage(hero,side?{x:.32,y:.035,width:.70,height:.84}:{x:.035,y:hookText?.485:.425,width:.93,height:hookText?.245:.305},width/height);
    const area={x:.07,y:.155,width:side?.49:.76,height:side?.39:Math.max(.20,photo.y-.155-(subtitle?.055:.018))};
    const hookLines=hookText?hookWrap(hookText,area.width).length:0;
    const hookReserve=hookLines>0&&hookLines<=3?hookLines*hookStep+.025:0;
    const reserved=hookReserve&&!side?{...area,height:Math.max(.12,area.height-hookReserve)}:area;
    const trial=openingTitleLayout(title,reserved,width,height);
    const display=trial.pages===1?trial:openingTitleLayout(title,area,width,height);
    const titleBox={...area,height:((Math.min(display.lines.length,display.capacity)-1)*display.step+display.size*.80)/height+(hookText&&trial.pages===1?hookReserve:0)};
    const collisions=subjects.reduce((sum,region)=>sum+overlap(projectRegion(region,photo),titleBox),0);
    const texture=hero.presentation?.quietAreas?.filter(a=>a.region.x===0&&a.region.width===.5)[0];
    const enoughPixels=Math.min(hero.width,hero.height)>=600;
    const score=side?(hero.width/hero.height<.85&&enoughPixels&&!isPrinted(hero)?1.1:.2)-(collisions>0?2:0)-(texture?.edgeDensity??.15)*.4-display.pages*.08:1-display.pages*.08;
    return {layout,photo,area,display,score,collisions};
  }).sort((a,b)=>b.score-a.score);
  const selected=options[0]!;
  const titleBottom=selected.area.y+((Math.min(selected.display.lines.length,selected.display.capacity)-1)*selected.display.step+selected.display.size*.8)/height;
  const subtitleLines=subtitle?typeLines(subtitle,"subtitle",selected.area.width*width):[];
  const hookY=titleBottom+.025+subtitleLines.length*.025;
  const hookBottom=selected.layout==="stacked"?selected.photo.y-.018:.68;
  const hookArea={x:.075,y:hookY,width:selected.area.width,height:Math.max(0,hookBottom-hookY)};
  return {...selected,title,subtitle,mode,hookArea,reason:`${mode} opening: ${selected.layout} scores ${selected.score.toFixed(2)} against ${options[1]!.score.toFixed(2)}; ${subjects.length} localized subject regions, ${selected.collisions.toFixed(4)} title overlap; ${selected.display.pages} measured title page(s). No source pixels are reconstructed.`};
};

export const openingHookLines=(text:string,area:Region,width:number,height:number)=>{
  const lines=hookWrap(text,area.width);
  if(lines.length>3||lines.some(line=>textWidth(line,"narration")*hookSize/90>area.width*1080)||lines.length*hookStep>area.height+.0001)return;
  return lines.map((text,index)=>({text,x:area.x,y:area.y+index*hookStep,size:hookSize/1080,width:area.width}));
};
