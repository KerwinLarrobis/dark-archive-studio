import {mkdir,readFile,readdir,rename,writeFile} from "node:fs/promises";
import {randomUUID} from "node:crypto";
import path from "node:path";
import {z} from "zod";
import {appConfig} from "../config.js";

export const shelf=path.join(appConfig.dataDir,"auditions");
export const categories=["suspense","dread","tension","mystery","supernatural","reflection","investigation","disturbing","ritual"] as const;
export const review=z.object({category:z.enum(categories),status:z.enum(["pending","approved","rejected"]),notes:z.string().max(3000)});
const recording=z.object({id:z.string().regex(/^[a-z0-9-]+$/),sha256:z.string().regex(/^[a-f0-9]{64}$/),category:z.enum(categories),
 license:z.object({title:z.string().trim().min(1),artist:z.string(),sourceUrl:z.url(),downloadUrl:z.url(),license:z.literal("CC BY 4.0"),licenseUrl:z.url(),verifiedAt:z.string(),description:z.string(),attribution:z.string()})});
export async function candidates(){
 const files:string[]=await readdir(shelf).catch((e:NodeJS.ErrnoException)=>{if(e.code==="ENOENT")return [];throw e});
 const items=[];
 for(const file of files.filter(f=>f.endsWith(".json"))){
  const item=recording.parse(JSON.parse(await readFile(path.join(shelf,file),"utf8")));
  const decision=await decisionFor(item.sha256,item.category);
  items.push({...item,...decision,path:path.join(shelf,item.id+".mp3")});
 }
 return items;
}
export async function saveReview(hash:string,input:unknown){
 await mkdir(shelf,{recursive:true});
 const target=path.join(shelf,hash+".review"),tmp=target+"."+randomUUID()+".tmp";
 await writeFile(tmp,JSON.stringify(review.parse(input)),{flush:true});
 await rename(tmp,target);
}


export const preferred:Readonly<Partial<Record<string,typeof categories[number]>>>={
 "9844d103a492b51e02cb89daeabb6da02d0d15f2568f887913690a051a3fdec6":"investigation",
 "c80c5136705b17b557e55bbb8f2fcdc49c4107bda419e5bbb1742ef313e6efb2":"disturbing",
 "6f933a86122fade9ac69b848edf101a1dd286fac788488466b1b77f0e89721ec":"dread",
 "f94d1bc51651c5a4e4e81da032a2eae15df726857fce5a14babcfa9227cdb5dd":"ritual",
 "e50eb62e720fc21b8a31133bff8ad397beb3a137b5b979b90130c6e74316b289":"supernatural"
};
export async function decisionFor(hash:string,fallback:typeof categories[number]="reflection"){
 try{return review.parse(JSON.parse(await readFile(path.join(shelf,hash+".review"),"utf8")))}
 catch(e){
  if((e as NodeJS.ErrnoException).code!=="ENOENT")throw e;
  return review.parse({category:preferred[hash]??fallback,status:preferred[hash]?"approved":"pending",notes:""});
 }
}
export const productionTrim=(hash:string)=>preferred[hash]==="ritual"?0:1.5;
