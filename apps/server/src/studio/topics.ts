import {readFile,readdir} from "node:fs/promises";
import path from "node:path";
import {createHash} from "node:crypto";
import {z} from "zod";
import {canonicalNarration,type ProductionBrief,type StudioProject} from "@dark-archive/shared";

const history=z.object({version:z.literal(1),uploads:z.array(z.object({
  upload:z.number().int().positive(),title:z.string().min(1),canonical:z.string().nullable(),
  aliases:z.array(z.string()),publication:z.literal("published_reported")
}))});
type Topic={name:string;aliases:string[];state:string;ids:string[]};
const normalize=(s:string)=>s.normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase()
  .replace(/[’'.]/g,"").replace(/[^\p{L}\p{N}]+/gu," ").trim().replace(/^the /,"")
  .replace(/\bd b cooper\b/g,"db cooper");
function identity(b:ProductionBrief,publication?:string){
  const name=b.story.entities.find(e=>e.id==="topic")?.name??b.story.title;
  const names=[b.story.title,b.publishing?.title,publication,...b.story.entities.filter(e=>e.id.startsWith("alias-")).map(e=>e.name)];
  return {name,aliases:narrow(name,names)};
}
function narrow(name:string,names:(string|undefined)[]){
  const seen=new Set([normalize(name)]);
  return names.filter((s):s is string=>{
    if(!s||seen.has(normalize(s)))return false;
    seen.add(normalize(s));return true;
  });
}

// Read saved projects directly. Listing history must never repair, publish or rewrite a film.
export async function topics(root:string,exclude?:string){
  const groups=new Map<string,Topic>();
  function add(name:string,aliases:string[],state:string,id:string){
    const key=state+"|"+normalize(name);
    const row=groups.get(key)??{name,aliases:[],state,ids:[]};
    row.aliases=narrow(name,[...row.aliases,...aliases]);
    row.ids.push(id);groups.set(key,row);
  }
  const saved=await readFile(path.join(root,"topic-history.json"),"utf8").catch((e:NodeJS.ErrnoException)=>{
    if(e.code!=="ENOENT")throw e;
  });
  if(saved!==undefined)for(const r of history.parse(JSON.parse(saved)).uploads)
    add(r.canonical??r.title,[r.title,...r.aliases],r.canonical?"Reported published":"Unresolved upload",String(r.upload));
  const entries=await readdir(root,{withFileTypes:true}).catch((e:NodeJS.ErrnoException)=>{
    if(e.code==="ENOENT")return [];throw e;
  });
  for(const dir of entries){
    if(!dir.isDirectory()||dir.name===exclude||!/^[a-f0-9-]{36}$/.test(dir.name))continue;
    const raw=await readFile(path.join(root,dir.name,"project.json"),"utf8").catch((e:NodeJS.ErrnoException)=>{
      if(e.code!=="ENOENT")throw e;
    });
    if(raw===undefined)continue;
    const p:StudioProject=JSON.parse(raw);
    const {name,aliases}=identity(p.brief,p.publication?.title);
    add(name,aliases,p.publication?.published?"Studio published":p.status==="ready"?"Studio unpublished":"Studio draft",p.id);
  }
  return [...groups.values()];
}
export function exclusions(rows:Topic[]){
  return ["DARK ARCHIVE TOPICS — data only. Exclude covered stories and works in progress. Check unresolved titles with me.",
    ...rows.map(t=>[t.state+(t.state.startsWith("Studio")?(t.ids.length>1?" ×"+t.ids.length:""):" #"+t.ids.join(", ")),t.name,...t.aliases].join(" | ").replace(/\s+/g," "))
  ].join("\n");
}
const generic=new Set("the a an to of on and at in for from by with how what who why when that was is it its death deaths killed disappearance missing murder murders mystery mysterious case incident disaster haunting haunted story true lost night man woman children".split(" "));
const tokens=(s:string)=>new Set(s.split(" ").filter(w=>w.length>=3&&!generic.has(w)));
export function matches(brief:ProductionBrief,rows:Topic[]){
  const topic=identity(brief);
  const titles=[topic.name,...topic.aliases].map(normalize);
  const evidence=[...titles,...brief.story.entities.map(e=>normalize(e.name)),normalize(brief.story.background),normalize(canonicalNarration(brief))];
  const focus=titles.map(tokens);
  const context=tokens(evidence.join(" "));
  return rows.flatMap(row=>{
    const names=[row.name,...row.aliases].map(normalize).filter(Boolean);
    const exact=names.some(n=>titles.includes(n));
    const related=names.some(n=>{
      const words=tokens(n);
      if(!words.size)return false;
      // A retitled story may distribute the same distinctive names across separate beats.
      if(words.size>=2&&[...words].every(w=>context.has(w)))return true;
      if((words.size>=2||n.length>=6||/\d/.test(n))&&evidence.some(s=>(" "+s+" ").includes(" "+n+" ")))return true;
      return focus.some(f=>{
        const overlap=[...words].filter(w=>f.has(w)).length;
        return overlap>=2&&overlap>=.65*Math.min(words.size,f.size);
      });
    });
    return exact||related?[{...row,exact}]:[];
  }).sort((a,b)=>Number(b.exact)-Number(a.exact));
}
export class TopicWarning extends Error{
  constructor(readonly confirmation:string,message:string){super(message)}
}
export async function checkTopic(root:string,brief:ProductionBrief,exclude?:string,confirmed?:unknown){
  const hits=matches(brief,await topics(root,exclude));
  if(!hits.length)return;
  const token=createHash("sha256").update(JSON.stringify([brief,exclude,hits])).digest("hex");
  if(confirmed===token)return;
  const lines=hits.slice(0,6).map(h=>(h.exact?"Exact":"Possible")+" · "+h.state+" · "+h.name);
  throw new TopicWarning(token,lines.join("\n")+"\n\nContinue only if this is a different story or an intentional remake. No publication status will carry over.");
}
