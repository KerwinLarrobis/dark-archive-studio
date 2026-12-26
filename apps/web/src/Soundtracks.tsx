import {useEffect,useRef,useState} from "react";
import {Navigation} from "./Navigation.js";
import "./soundtracks.css";

type Track={sha256:string;title:string;source:string;artist:string;status:"pending"|"approved"|"rejected";notes:string;category:string};
const labels:Record<string,string>={investigation:"Ominous investigation",disturbing:"Disturbing mystery",dread:"Psychological dread",ritual:"Ritual & folklore",supernatural:"Paranormal mystery",suspense:"Suspense",reflection:"Reflection",tension:"Rising tension",mystery:"Mystery"};
const url="/api/studio/soundtracks";
export default function Soundtracks(){
 const [tracks,setTracks]=useState<Track[]>([]),[categories,setCategories]=useState<string[]>([]);
 const [archive,setArchive]=useState(false),[id,setId]=useState(""),[voice,setVoice]=useState("0");
 const [solo,setSolo]=useState(false),[error,setError]=useState(""),[saving,setSaving]=useState(false);
 const [compare,setCompare]=useState(false),player=useRef<HTMLAudioElement>(null);
 const [playing,setPlaying]=useState(false);
 useEffect(()=>{
  document.body.classList.add("studio-mode");
  const controller=new AbortController();
  fetch(url,{signal:controller.signal}).then(async r=>{
   if(!r.ok)throw Error();
   const data:{tracks:Track[];categories:string[]}=await r.json();
   setTracks(data.tracks);setCategories(data.categories);
  }).catch(()=>{if(!controller.signal.aborted)setError("Could not load the music library.")});
  return ()=>{controller.abort();document.body.classList.remove("studio-mode")}
 },[]);
 const visible=tracks.filter(t=>(t.status==="approved")!==archive);
 const item=visible.find(t=>t.sha256===id)??visible[0],reference=tracks.find(t=>t.title==="Dark Walk");
 const heard=compare?reference:item;
 function play(t:Track,part=solo?"solo":"mix",v=voice,position=0){
  const a=player.current!;
  a.pause();setError("");
  a.src=url+"/"+t.sha256+"/"+v+"/"+part;
  if(position>0)a.currentTime=position;
  void a.play().catch(e=>{if(e.name!=="AbortError")setError("Preview unavailable. Check the recording and cached narration.")});
 }
 function reset(){
  const a=player.current!;a.pause();a.removeAttribute("src");a.load();setCompare(false);setId("");setError("");
 }
 async function update(t:Track){
  setSaving(true);setError("");
  try{
   const res=await fetch(url+"/"+t.sha256,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({category:t.category,status:t.status,notes:t.notes})});
   if(!res.ok)throw Error();
   setTracks(rows=>rows.map(x=>x.sha256===t.sha256?t:x));
   if(t.status!==item?.status)reset();
  }catch{setError("Could not save. Check the recording and retry.")}
  finally{setSaving(false)}
 }
 return <main className="studio-shell">
  <header className="studio-header"><div><span className="studio-eyebrow">DARK ARCHIVE</span><h1>Studio</h1></div><Navigation page="Soundtracks"/></header>
  <section className="scores">
   <div className="score-heading"><h2>Soundtracks</h2><div>{["Active","Archive"].map((tab,i)=><button key={tab} aria-pressed={archive===!!i} onClick={()=>{reset();setArchive(!!i)}}>{tab} · {tracks.filter(t=>(t.status==="approved")!==!!i).length}</button>)}</div></div>
   <div className="score-layout"><div className="score-list">
    {visible.map(t=><button key={t.sha256} aria-pressed={t===item} onClick={()=>{
     if(t===item&&playing&&!compare){player.current?.pause();return}
     setId(t.sha256);setCompare(false);play(t);
    }}><span>{t===heard&&playing?"Ⅱ":"▶"}</span><div>{t.title}<small>{labels[t.category]}</small></div>
    <small>{t===reference?"Default":t.status==="rejected"?"Excluded":t.artist}</small></button>)}
    {!visible.length&&<p>No recordings here.</p>}
   </div>
   <div className="score-player">
    <span className="studio-eyebrow">{compare?"REFERENCE":"NOW SELECTED"}</span>
    <h3>{heard?.title}</h3>
    <audio ref={player} controls onPlaying={()=>setPlaying(true)} onPause={()=>setPlaying(false)} onEnded={()=>setPlaying(false)}/>
    {item&&heard&&<>
     <div className="score-controls"><select aria-label="Narration" value={voice} disabled={solo} onChange={e=>{setVoice(e.target.value);play(heard,"mix",e.target.value)}}><option value="0">Preview project 1</option><option value="1">Preview project 2</option></select>
     <button aria-pressed={solo} onClick={()=>{setSolo(!solo);play(heard,solo?"mix":"solo",voice,player.current!.currentTime)}}>Music only</button></div>
     {reference&&item!==reference&&<button className="compare" onClick={()=>{setCompare(!compare);play(compare?item:reference,undefined,voice,player.current!.currentTime)}}>{compare?"Return to "+item.title:"Compare with Dark Walk"}</button>}
     {!compare&&<fieldset disabled={saving}>
      <label>Classification<select value={item.category} onChange={e=>void update({...item,category:e.target.value})}>{categories.map(c=><option key={c} value={c}>{labels[c]}</option>)}</select></label>
      <div className="score-controls"><a href={item.source} target="_blank" rel="noreferrer">{item.artist} ↗</a>
       <button onClick={()=>void update({...item,status:archive?"approved":"rejected"})}>{archive?"Activate":"Exclude"}</button>
       {archive&&item.status==="pending"&&<button onClick={()=>void update({...item,status:"rejected"})}>Reject</button>}
      </div>
      {item.notes&&<p>{item.notes}</p>}
     </fieldset>}
    </>}
    {error&&<p role="alert">{error}</p>}
   </div></div>
  </section>
 </main>
}
