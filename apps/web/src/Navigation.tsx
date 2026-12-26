import {useEffect,useState} from "react";
import "./studio.css";
export function Navigation({page,onLibrary,onNew,legacy,disabled}:{page:string;onLibrary?:()=>void;onNew?:()=>void;legacy?:()=>void;disabled?:boolean}){
 const [activity,setActivity]=useState("");
 useEffect(()=>{
   if(onLibrary)return;
   let live=true;
   const refresh=async()=>{
     try{
       const response=await fetch("/api/studio/projects");
       if(!response.ok)return;
       const films:{status:string;progress:number}[]=await response.json();
       const jobs=films.filter(f=>f.status==="running");
       const active=jobs.filter(f=>f.progress>0).length;
       if(live)setActivity(jobs.length?`${active} active · ${jobs.length-active} queued`:"");
     }catch{/* Navigation remains available during a server restart. */}
   };
   void refresh();
   const timer=setInterval(refresh,5000);
   return ()=>{live=false;clearInterval(timer)};
 },[Boolean(onLibrary)]);
 return <nav className="archive-nav" aria-label="Studio">
 {["Library","New film","Soundtracks","Engineering"].map((name,i)=>{
 const action=i===0?onLibrary:i===1?onNew:undefined;
 return <a key={name} href={["/","/?new","/?soundtracks","/?engineering"][i]} aria-current={page===name?"page":undefined}
 onClick={e=>{if(disabled||action){e.preventDefault();if(!disabled)action?.()}}}>{name}</a>
 })}
 {activity&&<a href="/">{activity}</a>}
 {legacy&&<button className="studio-link" onClick={legacy}>Previous workspace ↗</button>}
 </nav>
}
