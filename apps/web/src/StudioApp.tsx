import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { publicationCopy, publicationSchema, canonicalNarration, parseProductionBrief, photoSourceSchema, type StudioProject, type PassageCoverage } from "@dark-archive/shared";
import {Navigation} from "./Navigation.js";

const LegacyApp=lazy(()=>import("./App.js"));
type Preflight={estimate?:{model:string;voiceFactor:number};quote:string;credits:number;reservationIssue?:string;voice:string};
async function api<T>(url:string,options?:RequestInit):Promise<T>{const response=await fetch(`/api/studio${url}`,options);const result=await response.json();if(!response.ok)throw new Error(result.message??`Request failed (${response.status})`);return result as T;}

async function importPackage(id:string|undefined,brief:StudioProject["brief"]){
  const send=(topicConfirmation?:string)=>fetch("/api/studio/projects"+(id?"/"+id+"/brief":""),{
    method:id?"PUT":"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({brief,topicConfirmation})
  });
  let response=await send();
  let data=await response.json();
  if(response.status===409&&data.topicConfirmation){
    if(!window.confirm(data.message))return;
    response=await send(data.topicConfirmation);
    data=await response.json();
  }
  if(!response.ok)throw Error(data.message??"Could not import the production package.");
  return data as StudioProject;
}

function Coverage({rows,estimated}:{rows:PassageCoverage[];estimated?:boolean}){
  const needs=rows.filter(row=>row.need);
  return <div className="studio-coverage">
    <details open={needs.length>0&&needs.length<=4}><summary>Visual coverage · {needs.length} suggestions</summary>
      <p>{estimated?"Provisional search before speech timing. ":""}Suggestions are optional. Model matches cannot verify history.</p>
      {needs.map((row,i)=><p key={i}><strong>{row.beatId} · {row.need!.subject}</strong><br/>
        {row.repeatedSeconds?`${row.repeatedSeconds}s spanned by one source. `:""}{row.need!.reason} Suggested material · {row.need!.kind}. <a target="_blank" rel="noreferrer" href={"https://www.google.com/search?tbm=isch&q="+encodeURIComponent(row.need!.subject)}>Search images ↗</a></p>)}
    </details>
    <details><summary>Inspect passage matches</summary>{rows.map((row,i)=><p key={i}>{row.beatId} · {row.level} · {row.subject}<br/>{row.intentionalHold?"Directed hold. ":""}{row.reason}</p>)}</details>
  </div>;
}

function Publishing({film,saved,next}:{film:StudioProject;saved:(p:StudioProject)=>void;next?:()=>void}){
  const seed=film.brief.publishing;
  const parents=new Map(film.analysis?.map(a=>[a.assetId,a.derivation?.parentId]));
  const original=(id:string)=>parents.get(id)??id;
  const shown=new Set(film.timeline?.shots.flatMap(s=>s.kind==="slate"?[]:
    [original(s.assetId),...(s.kind==="image"?s.composition?.layers.map(l=>original(l.assetId))??[]:[])]));
  const sources=[...new Set([
    ...film.brief.story.sources.map(s=>s.title+" "+s.url),
    ...film.assets.filter(a=>shown.has(a.id))
      .map(a=>[a.source?.attribution,a.source?.url].filter(Boolean).join(" ")).filter(Boolean)
  ])];
  const initial=film.publication;
  const [title,setTitle]=useState(initial?.title??seed?.title??film.title);
  const [body,setBody]=useState(initial?.description??[seed?.description??film.brief.story.background,
    sources.length?"Sources\n"+sources.join("\n"):""].filter(Boolean).join("\n\n"));
  const [tags,setTags]=useState((initial?.hashtags??seed?.hashtags??[]).join(" "));
  const [date,setDate]=useState(initial?.date??""),[url,setUrl]=useState(initial?.url??"");
  const [notice,tell]=useState(""),[saving,lock]=useState(false);
  const meta={title:title.trim(),description:body.trim(),hashtags:tags.trim().split(/\s+/).filter(Boolean),
    date:date||undefined,url:url.trim()||undefined,published:initial?.published??false};
  const complete=publicationCopy(meta,film.musicCredit);
  const parsed=publicationSchema.safeParse(meta);
  const issue=complete.length>5000?"Shorten the description including credits.":parsed.success?"":parsed.error.issues.map(i=>i.path.join(".")+" · "+i.message).join(" ");
  async function save(published:boolean){
    if(published&&!meta.published&&!window.confirm("Confirm you published this film on YouTube? This only updates your library."))return;
    lock(true);
    try{
      saved(await api<StudioProject>("/projects/"+film.id+"/publication",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({...meta,published})}));
      tell("Saved to library");
    }catch(e){tell(String(e))}finally{lock(false)}
  }
  async function copy(value:string){
    try{await navigator.clipboard.writeText(value);tell("Copied to clipboard")}catch{tell("Clipboard unavailable. Select and copy the text manually.")}
  }
  return <section className="publish">
    <span className="studio-eyebrow">{meta.published?"PUBLISHED":"READY FOR REVIEW"}</span>
    <h2>YouTube details</h2>
    <fieldset disabled={saving} onChange={()=>tell("Unsaved changes")}>
      <label>Publication title · {title.length}/100<input value={title} onChange={e=>setTitle(e.target.value)}/></label>
      <button disabled={!meta.title||title.length>100||/[<>]/.test(title)} onClick={()=>copy(meta.title)}>Copy title</button>
      <label>Description<textarea rows={7} value={body} onChange={e=>setBody(e.target.value)}/></label>
      <label>Hashtags · up to five<input value={tags} onChange={e=>setTags(e.target.value)}/></label>
      {film.musicCredit?<p>Music credit included · {film.musicCredit}</p>:<p>Verify soundtrack credits before publishing. No selected track credit on file.</p>}
      <details><summary>Complete description · {complete.length}/5,000</summary><textarea readOnly rows={8} value={complete}/></details>
      <button disabled={!!issue} onClick={()=>copy(complete)}>Copy complete description</button>
      <a href="https://studio.youtube.com/" target="_blank" rel="noreferrer">YouTube Studio ↗</a>
      <label>Video URL (optional)<input type="url" placeholder="https://youtu.be/…" value={url} onChange={e=>setUrl(e.target.value)}/></label>
      <label>Publication date (optional)<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
      {issue&&<p role="alert">{issue}</p>}
      <button disabled={!!issue} onClick={()=>save(meta.published)}>Save details</button>
      {!meta.published&&<button disabled={!!issue} onClick={()=>save(true)}>Mark as published</button>}
      {next&&<button onClick={next}>Next unpublished →</button>}
    </fieldset>
    <p role="status">{saving?"Saving…":notice}</p>
  </section>;
}

export default function StudioApp(){
  const [legacy,setLegacy]=useState(false),[brief,setBrief]=useState(""),[files,setFiles]=useState<File[]>([]);
  const pins=useRef(new WeakSet<File>());
  const pin=(id:string,asset:string,mustInclude:boolean)=>api<StudioProject>("/projects/"+id+"/media/"+asset+"/required",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({mustInclude})});
  const [project,setProject]=useState<StudioProject>(),[error,setError]=useState(""),[busy,setBusy]=useState(false),[uploadProgress,setUploadProgress]=useState("");
  const [preflight,setPreflight]=useState<Preflight>(),[dragging,setDragging]=useState(false);
  const [history,setHistory]=useState<{id:string;title:string;createdAt:string;status:string;stage:string;progress:number;queuedAt?:number;duration?:number;thumbnail?:string;published?:boolean}[]>([]);
  const [library,setLibrary]=useState(!new URLSearchParams(location.search).has("new")),[filter,setFilter]=useState("All"),[loading,setLoading]=useState(true);
  const [sourceDirty,setSourceDirty]=useState(false);
  const unsaved=(sourceDirty||files.length>0||!!brief.trim()&&brief!==JSON.stringify(project?.brief,null,2));
  useEffect(()=>{
    if(!unsaved)return;
    const guard=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true};
    window.addEventListener("beforeunload",guard);
    return ()=>window.removeEventListener("beforeunload",guard);
  },[unsaved]);
  const labels:Record<string,string>={draft:"Draft",running:"Generating",failed:"Needs attention",ready:"Ready"};
  const state=(i:typeof history[number])=>i.status==="ready"&&i.published?"Published":labels[i.status];
  const visible=history.filter(i=>filter==="All"||state(i)===filter);
  const [stopping,setStopping]=useState("");
  const origins=useRef(new WeakMap<File,string>());
  const pending=useRef(new Map<string,HTMLFieldSetElement>());
  const fileInput=useRef<HTMLInputElement>(null),briefInput=useRef<HTMLInputElement>(null);
  useEffect(()=>{document.body.classList.toggle("studio-mode",!legacy);return()=>document.body.classList.remove("studio-mode");},[legacy]);
  useEffect(()=>{
    let live=true;
    const refresh=()=>void api<typeof history>("/projects").then(items=>{if(live)setHistory(items)}).catch(e=>{if(live)setError(String(e))}).finally(()=>{if(live)setLoading(false)});
    refresh();
    const timer=setInterval(refresh,history.some(i=>i.status==="running")?3000:15000);
    window.addEventListener("focus",refresh);
    return()=>{live=false;clearInterval(timer);window.removeEventListener("focus",refresh)};
  },[library,project?.status,project?.publication?.published,history.some(i=>i.status==="running")]);
  useEffect(()=>{
    if(library||project?.status!=="running")return;
    const interval=window.setInterval(()=>{void api<StudioProject>(`/projects/${project.id}`).then(p=>setProject(old=>old?.id===p.id&&old.status==="running"?p:old)).catch(e=>setError(String(e.message)));},1300);
    return()=>window.clearInterval(interval);
  },[library,project?.id,project?.status]);
  const addFiles=(incoming:File[])=>{if(!incoming.length){setError("No file received. Save the image locally if permitted, then drop the saved file.");return;}
    const unsupported=incoming.filter(f=>!f.size||!(/^(image|video)\//.test(f.type)||/\.(jpe?g|png|webp|gif|bmp|tiff?|mov|mp4|webm|mkv)$/i.test(f.name)));
    if(unsupported.length){setError("Nothing added. Unsupported or empty files: "+unsupported.map(f=>f.name).join(", "));return;}
    incoming=incoming.filter((f,i)=>incoming.findIndex(g=>g.name===f.name&&g.size===f.size&&g.lastModified===f.lastModified)===i);
    setError("");setFiles(previous=>[...previous,...incoming.filter(file=>!previous.some(old=>old.name===file.name&&old.size===file.size&&old.lastModified===file.lastModified))]);};
  const submitting=useRef(false);
  const generate=async(draftOnly=false)=>{
    if(submitting.current)return;
    submitting.current=true;
    setError("");setBusy(true);
    try{
      const validated=parseProductionBrief(brief);
      if(!draftOnly&&!preflight)return;
      if(!draftOnly&&!project?.assets.length&&!files.length)throw new Error("Add at least one photograph or video clip.");
      let current=project;
      if(!current||JSON.stringify(current.brief)!==JSON.stringify(validated)){
        current=await importPackage(current?.id,validated);
        if(!current)return;
        setProject(current);
      }
      if(files.length){
        for(const [i,file] of files.entries()){
          setUploadProgress(`Importing media ${i+1} of ${files.length}`);
          const uploaded=await api<StudioProject["assets"][number]>(`/projects/${current.id}/media`,{method:"POST",headers:{"Content-Type":"application/octet-stream","x-file-name":encodeURIComponent(file.name),...(origins.current.has(file)?{"x-source-context":encodeURIComponent(origins.current.get(file)!)}:{})},body:file});
          if(pins.current.has(file)&&uploaded.mediaKind==="image"){await pin(current.id,uploaded.id,true);uploaded.mustInclude=true;}
          setProject(old=>old&&old.id===current?.id?{...old,assets:[...old.assets.filter(a=>a.id!==uploaded.id),uploaded]}:old);
          setFiles(list=>list.filter(f=>f!==file));
        }
        setFiles([]);setUploadProgress("");
      }
      for(const [id,fields] of pending.current){
        const input:Record<string,unknown>={};
        for(const field of fields.querySelectorAll<HTMLInputElement|HTMLSelectElement>("input,select")){
          if(field.value.trim())input[field.name]=field.value.trim();
        }
        if(input.from||input.to){
          input.capture={from:Number(input.from),to:Number(input.to??input.from)};
          input.certainty??="approximate";
        }
        delete input.from;delete input.to;
        const parsed=photoSourceSchema.safeParse(input);
        if(!parsed.success)throw new Error(fields.dataset.name+" — "+parsed.error.issues.map(i=>i.path.join(".")+" "+i.message).join(", "));
        await api(`/projects/${current.id}/media/${id}/source`,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(parsed.data)});
        pending.current.delete(id);
      }
      setSourceDirty(false);
      current=await api<StudioProject>(`/projects/${current.id}`);setProject(current);
      if(draftOnly){reset();window.history.replaceState(null,'','/');setLibrary(true);return;}
      setUploadProgress("Queueing film…");
      const submitted=await api<StudioProject>(`/projects/${current.id}/generate`,{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({quote:preflight!.quote,credits:preflight!.credits})
      });
      setReceipt({id:submitted.id,title:submitted.title});
      setHistory(items=>[{id:submitted.id,title:submitted.title,stage:submitted.stage,createdAt:submitted.createdAt,progress:submitted.progress,status:submitted.status,queuedAt:submitted.submission?.queuedAt},...items.filter(item=>item.id!==submitted.id)]);
      reset();
    }catch(e){setRetry(n=>n+1);setError(e instanceof Error?e.message:String(e));}
    finally{submitting.current=false;setBusy(false);setUploadProgress("");}
  };
  const [receipt,setReceipt]=useState<Pick<StudioProject,"id"|"title">>();
  const [retry,setRetry]=useState(0);
  const reset=()=>{
    window.history.replaceState(null,"","/?new");
    pending.current.clear();setSourceDirty(false);setLibrary(false);setProject(undefined);setBrief("");setFiles([]);
    setError("");setPreflight(undefined);setStopping("");setFilter("All");
  };
  const openProject=async(id:string)=>{
    if(unsaved){window.open("/?film="+id,"_blank","noopener");return}
    setBusy(true);try{const loaded=await api<StudioProject>(`/projects/${id}`);window.history.replaceState(null,"","/?film="+id);pending.current.clear();setSourceDirty(false);setLibrary(false);setPreflight(undefined);setProject(loaded);setBrief(JSON.stringify(loaded.brief,null,2));setFiles([]);setError("");}catch(e){setError(String(e));}finally{setBusy(false)}};
  useEffect(()=>{
    const id=new URLSearchParams(location.search).get("film");
    if(id&&/^[a-f0-9-]{36}$/.test(id))void openProject(id);
  },[]);
  let summary="",validation="";
  if(brief.trim())try{
    const parsed=parseProductionBrief(brief);
    const count=canonicalNarration(parsed).trim().split(/\s+/).length;
    const seconds=Math.round(count*60/134);
    const estimate="Estimated "+Math.floor(seconds/60)+":"+String(seconds%60).padStart(2,"0");
    summary=[parsed.story.title,parsed.story.hook,count+" spoken words",parsed.beats.length+" beats",estimate,
      seconds>65?"Longer than the 55–65 second target. Check pacing and photographic coverage.":""
    ].filter(Boolean).join(" · ");
  }catch(e){validation=e instanceof Error?e.message:String(e);}
  const [estimateError,setEstimateError]=useState("");
  useEffect(()=>{
    setPreflight(undefined);setEstimateError("");
    if(!summary||library||project?.status==="running"||project?.status==="ready")return;
    const controller=new AbortController();
    const timer=setTimeout(()=>{
      void api<Preflight>("/estimate",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({brief}),signal:controller.signal})
        .then(cost=>{if(!controller.signal.aborted)setPreflight(cost)})
        .catch(e=>{if(!controller.signal.aborted)setEstimateError(String(e.message))});
    },200);
    return ()=>{clearTimeout(timer);controller.abort()};
  },[brief,library,summary,retry,project?.status]);
  const jobs=history.filter(i=>i.status==="running").sort((a,b)=>(a.queuedAt??0)-(b.queuedAt??0));
  const active=jobs.filter(i=>i.progress>0).length;
  const [topicNotice,setTopicNotice]=useState("");
  useEffect(()=>{
    setTopicNotice("");
    if(library||!summary||!unsaved||project?.status==="ready")return;
    const controller=new AbortController();
    const timer=setTimeout(()=>{
      void api<{message:string}>("/topics/check",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({brief,id:project?.id}),signal:controller.signal})
        .then(r=>{if(!controller.signal.aborted)setTopicNotice(r.message)})
        .catch(()=>{if(!controller.signal.aborted)setTopicNotice("Topic check unavailable. Retry before importing.")});
    },350);
    return ()=>{clearTimeout(timer);controller.abort()};
  },[library,summary,brief,unsaved,project?.id,project?.status]);
  if(legacy)return <><button className="studio-back" onClick={()=>setLegacy(false)}>← Dark Archive Studio</button><Suspense fallback={<p>Opening previous workspace…</p>}><LegacyApp/></Suspense></>;
  const running=project?.status==="running",disabled=busy||running;
  const previousError=project?.error?.startsWith("Cannot reserve narration.")?
    (preflight?undefined:"Previous narration attempt stopped. Check the narration cache and ElevenLabs plan."):project?.error;
  const position=history.findIndex(i=>i.id===project?.id);
  const next=[...history.slice(position+1),...history.slice(0,Math.max(0,position))].find(i=>i.status==="ready"&&!i.published);
  const accepts=(e:React.DragEvent)=>!library&&!running&&project?.status!=="ready"&&(e.dataTransfer.types.includes("Files")||e.dataTransfer.types.includes("text/uri-list")&&e.dataTransfer.types.includes("text/html")&&!e.dataTransfer.types.includes("text/plain"));
  return <main className="studio-shell"
    onDragOver={e=>{if(accepts(e)){e.preventDefault();e.dataTransfer.dropEffect=disabled?"none":"copy";setDragging(!disabled)}}}
    onDragLeave={e=>{if(!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)))setDragging(false)}}
    onDrop={event=>{
      setDragging(false);
      if(!accepts(event))return;
      event.preventDefault();
      if(disabled)return;
            const incoming=Array.from(event.dataTransfer.files);
            const link=event.dataTransfer.getData("text/uri-list").split(/\r?\n/).find(s=>/^https?:\/\//i.test(s));
            if(link&&link.length<=1000&&incoming.length===1){
              try{const u=new URL(link);if(!u.username&&!u.password)origins.current.set(incoming[0],u.href)}catch{/* Ignore malformed references. */}
            }
            addFiles(incoming);}}>
    {dragging&&<div className="drop-veil">Release to add photographs and video clips</div>}
    <header className="studio-header"><div><span className="studio-eyebrow">DARK ARCHIVE</span><h1>Studio</h1></div><Navigation page={library?"Library":"New film"} disabled={busy} onLibrary={()=>{window.history.replaceState(null,"","/");setLibrary(true);setError("")}}
      onNew={()=>{if(unsaved){setLibrary(false);window.history.replaceState(null,"","/?new")}else reset()}} legacy={()=>setLegacy(true)}/></header>
    {(jobs.length>0||receipt)&&<div className="production-strip">
      {jobs.length>0&&<details><summary>{active} active · {jobs.length-active} queued</summary>
        {jobs.map(job=><button className="studio-link" key={job.id} disabled={busy} onClick={()=>void openProject(job.id)}>
          {job.title} · {job.progress?`${job.stage} · ${Math.round(job.progress)}%`:"Queued"}
        </button>)}</details>}
      {receipt&&<span role="status">Submitted · <button className="studio-link" disabled={busy} onClick={()=>void openProject(receipt.id)}>{receipt.title} ↗</button>
        <button className="studio-link" aria-label="Dismiss confirmation" onClick={()=>setReceipt(undefined)}>×</button></span>}
    </div>}
    {library&&<section className="collection">
      <h2>Film library</h2>
      <nav>{["All",...Object.values(labels),"Published"].map(s=><button key={s} aria-pressed={filter===s} onClick={()=>setFilter(s)}>{s}</button>)}<a className="studio-link" href="/api/studio/topics" download>Export topic exclusions ↓</a></nav>
      {error&&<p role="alert">{error}</p>}
      {loading?<p>Loading films…</p>:!visible.length&&<p>No films here yet. Choose New film to start.</p>}
      <div className="shelf">{visible.map(item=><button key={item.id} disabled={busy} onClick={()=>void openProject(item.id)}>
        {item.thumbnail?<img loading="lazy" alt="" src={item.thumbnail}/>:<span>DA</span>}
        <strong>{item.title}</strong><small>{item.stage==="Cancelled"||item.stage==="Needs media"?item.stage:item.status==="running"?(item.progress?item.stage+" · "+Math.round(item.progress)+"%":"Queued"):state(item)} {item.duration?" · "+Math.round(item.duration)+"s":""} · {new Date(item.createdAt).toLocaleString(undefined,{month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit"})}</small>
      </button>)}</div>
    </section>}
    {(!library||unsaved)&&<div className="studio-grid" style={library?{display:"none"}:undefined}>
      {project?.status==="ready"?<Publishing key={project.id} film={project} saved={setProject} next={next?()=>void openProject(next.id):undefined}/>:<section className="studio-inputs">
        <div className="studio-label"><label htmlFor="production-brief">Production package</label><button className="studio-link" disabled={disabled} onClick={()=>briefInput.current?.click()}>Import JSON</button></div>
        <textarea id="production-brief" placeholder={'Paste the complete JSON production brief here…'} value={brief} disabled={disabled} spellCheck={false} onChange={event=>{setBrief(event.target.value);setPreflight(undefined);}}/>
        <input ref={briefInput} hidden type="file" accept=".json,.txt,.md" onChange={async event=>{const file=event.target.files?.[0];if(file){try{setBrief(await file.text());setPreflight(undefined);setError("");}catch(e){setError(String(e));}event.target.value="";}}}/>
        <div className="studio-help">{summary||"JSON 1.0 or 1.1"} · <a href="/api/studio/schema" target="_blank" rel="noreferrer">Brief schema</a> · <a href="/api/studio/prompt" target="_blank" rel="noreferrer">Authoring guide</a></div>
        {topicNotice&&<p role="status">{topicNotice.split("\n").join(" / ")}</p>}
        {validation&&<p className="studio-error" role="alert">{validation}</p>}
        {!running&&summary&&<div className="studio-help" role="status">
          {estimateError?<>{estimateError} <button className="studio-link" onClick={()=>setRetry(n=>n+1)}>Retry estimate</button></>:
            !preflight?"Checking narration…":preflight.reservationIssue||
            (preflight.credits?`Generate authorizes an estimated ${preflight.credits.toLocaleString()} ElevenLabs credits · ${preflight.voice}${preflight.estimate?" · "+preflight.estimate.model+" · "+preflight.estimate.voiceFactor+"× voice":""}`:"Cached narration · 0 ElevenLabs credits")}
        </div>}
        {!running&&<button className="studio-link" disabled={busy||!summary} onClick={()=>void generate(true)}>Save draft to library</button>}
        <button className="studio-generate" disabled={disabled||!summary||!preflight||!!preflight.reservationIssue||(!files.length&&!project?.assets.length)} onClick={()=>void generate()}>{busy?uploadProgress||"Preparing…":running?"In production":"Generate video"}</button>
        {(error||previousError)&&<div className="studio-error" role="alert">{error||previousError}
          {project?.assets.filter(a=>(error||previousError||"").includes("("+a.sha256.slice(0,7)+")")).map(a=><div className="media-error-row" key={a.id}>
            <img src={`/api/studio/projects/${project.id}/media/${a.id}`} alt={a.originalName}/>
            <div><strong>{a.originalName}</strong><br/><small>{a.id}</small><br/>
            <button className="studio-link" onClick={()=>document.getElementById("media-"+a.id)?.scrollIntoView({behavior:"smooth",block:"center"})}>Locate photograph</button>
            <span> · Review its source details or change Must include.</span>
            </div></div>)}</div>}
      </section>}
      <section className="studio-output" onClick={e=>{if(e.target instanceof HTMLAnchorElement&&e.target.download){const status=e.currentTarget.querySelector("output");if(status)status.textContent="Download requested · "+e.target.download}}} aria-live="polite">
        {running?<div className="studio-status"><span className="studio-eyebrow">IN PRODUCTION</span><h2>{project.stage}</h2><progress max={100} value={project.progress}/><p>{Math.round(project.progress)}% · Completed stages are saved.</p>
          {project.progress<98&&<button className="studio-link" disabled={stopping===project.id} onClick={async()=>{
            if(project.progress>0&&!confirm("Stop after the current processing step?"))return;
            setStopping(project.id);
            try{await api("/projects/"+project.id+"/cancel",{method:"POST"})}catch(e){setStopping("");setError(String(e))}
          }}>{stopping===project.id?"Stopping after current step…":"Cancel generation"}</button>}</div>:project?.status==="ready"&&project.outputUrl?<>
          <output/><video key={project.outputUrl} src={project.outputUrl} poster={project.coverUrl} controls preload="metadata"><track kind="captions" src={`/api/studio/projects/${project.id}/captions.vtt`} srcLang="en" label="Complete narration"/></video>
          <div className="studio-result"><h2>{project.title}</h2><a className="studio-export" href={project.outputUrl} download={`${project.title}.mp4`}>Export MP4 ↓</a></div>
          {project.coverUrl&&<a className="studio-timeline" href={project.coverUrl} download={`${project.title}-cover.png`}>Export opening cover ↓</a>}
          <a className="studio-timeline" href={`/api/studio/projects/${project.id}/captions.srt`} download={`${project.title}.srt`}>Export complete captions ↓</a>
          <a className="studio-timeline" href={`/api/studio/projects/${project.id}/captions.vtt`} download={`${project.title}.vtt`}>Export WebVTT ↓</a>
          {project.timeline?.coverage&&<Coverage rows={project.timeline.coverage}/>}
          <details className="studio-warnings"><summary>Why these photographs?</summary>{project.timeline?.shots.map(shot=><p key={shot.id}><strong>{(shot.startFrame/project.timeline!.fps).toFixed(1)}s · {shot.kind==="slate"?"Title":project.assets.find(a=>a.id===shot.assetId)?.originalName}</strong> {shot.reason}</p>)}</details>
          {project.visualOutputUrl&&<a className="studio-timeline" href={project.visualOutputUrl} target="_blank" rel="noreferrer">Compare with original audio</a>}
          <a className="studio-timeline" href={`/api/studio/projects/${project.id}/timeline`} target="_blank" rel="noreferrer">Inspect editing timeline</a>
        </>:<div className="archive-media">        <div className={`studio-drop ${dragging?"is-dragging":""}`} role="button" tabIndex={0} aria-label="Add photographs or video clips" onPaste={e=>{
            if(disabled||!e.clipboardData.files.length)return;
            e.preventDefault();addFiles(Array.from(e.clipboardData.files));
          }} onClick={()=>!disabled&&fileInput.current?.click()} onKeyDown={event=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();if(!disabled)fileInput.current?.click();}}}>          <span className="studio-plus">＋</span><strong>Drop photographs & video clips</strong><span>Any order. Browse or paste an image here.</span>
          <input ref={fileInput} hidden type="file" accept="image/*,video/*" multiple onChange={event=>{addFiles(Array.from(event.target.files??[]));event.target.value=""}}/>
        </div>
        {(files.length>0||Boolean(project?.assets.length))&&<div className="studio-files"><span>{files.length?`${files.length} files ready to import`:`${project?.assets.length} media files saved`}</span>{files.length>0&&<button className="studio-link" disabled={disabled} onClick={()=>setFiles([])}>Clear</button>}</div>}
<div className="contact-sheet">
 {files.map((file,i)=><PendingMedia pins={pins.current} key={i} file={file} disabled={disabled} remove={()=>{setFiles(list=>list.filter(f=>f!==file))}}/>)}
 {project?.assets.map(asset=><div key={asset.id} id={"media-"+asset.id} className={(error||previousError||"").includes("("+asset.sha256.slice(0,7)+")")?"media-error-highlight":undefined}><img title={asset.originalName} alt={asset.originalName} src={`/api/studio/projects/${project.id}/media/${asset.id}`}/>
{asset.mediaKind==="image"&&<label className="must-photo"><input type="checkbox" checked={!!asset.mustInclude} disabled={disabled||project.status==="ready"} onChange={async e=>{
 const value=e.target.checked;
 setBusy(true);
 setProject({...project,assets:project.assets.map(a=>a.id===asset.id?{...a,mustInclude:value}:a)});
 try{setProject(await pin(project.id,asset.id,value));setError("")}catch(err){setProject(project);setError(String(err))}finally{setBusy(false)}
}}/> Must include</label>}
<button className="studio-link" disabled={disabled} onClick={async()=>{
  if(!confirm("Remove "+asset.originalName+" from this draft?"))return;
  setBusy(true);
  try{setProject(await api<StudioProject>("/projects/"+project.id+"/media/"+asset.id,{method:"DELETE"}));pending.current.delete(asset.id);setError("")}
  catch(e){setError(String(e))}finally{setBusy(false)}
}}>Remove</button> {asset.originalName}</div>)}
</div>        {Boolean(project?.assets.length)&&<details className="studio-sources">
          <summary>Optional source details · {project?.assets.filter(a=>a.source).length} annotated</summary>
          <p>Use a documented range only when supported by a source. Leave unknown fields blank. Save draft or generate to apply edits.</p>
          {project?.assets.map(asset=>{
            const src=asset.source,analysis=project.analysis?.find(a=>a.assetId===asset.id);
            return <details key={project.id+asset.id}>
              <summary><img alt="" loading="lazy" src={`/api/studio/projects/${project.id}/media/${asset.id}`}/>{asset.originalName} {src?.kind==="illustration"?" · Illustration":""}</summary>
              {asset.context&&<p>Imported context · {asset.context}</p>}
              <fieldset disabled={disabled} data-name={asset.originalName} onChange={event=>{pending.current.set(asset.id,event.currentTarget);setSourceDirty(true);}}>
                {(["url","attribution","caption","subject","location"] as const).map(name=><label key={name}>{name==="url"?"Source URL":name==="subject"?"Documented subject":name}<input type={name==="url"?"url":"text"} name={name} defaultValue={src?.[name]??(name==="url"&&!src&&asset.context?.startsWith("http")?asset.context:"")}/></label>)}
                <label>Material<select name="kind" defaultValue={src?.kind}><option value="">Unknown</option><option value="historical">Historical evidence</option><option value="illustration">Illustration or reconstruction</option></select></label>
                <label>Capture year<input type="number" name="from" defaultValue={src?.capture?.from}/></label>
                <label>Through year (optional)<input type="number" name="to" defaultValue={src?.capture?.to}/></label>
                <label>Date evidence<select name="certainty" defaultValue={src?.certainty}><option value="">Unknown</option><option value="approximate">Approximate</option><option value="documented">Documented</option></select></label>
              </fieldset>
              {Boolean(analysis?.panelCount)&&<p>{analysis?.panelCount} panels analyzed separately. Check their boundaries against the original.</p>}
              {project.analysis?.filter(a=>a.derivation?.parentId===asset.id).map(a=><p key={a.assetId}>Crop · {a.derivation!.pixels.join(", ")} px (left, top, width, height) · {Math.round(a.derivation!.edgeSupport*100)}% edge support · {a.understanding?.caption}</p>)}
              {analysis?.understanding&&<p>Local model estimate · {analysis.understanding.caption}</p>}
            </details>;
          })}
        </details>}</div>}
        {project?.warnings.length&&project.status!=="draft"? <details className="studio-warnings"><summary>Production notes ({project.warnings.length})</summary>{project.warnings.map((warning,i)=><p key={i}>{warning}</p>)}</details>:null}
      </section>
    </div>
    }
  </main>;
}


function PendingMedia({file,disabled,remove,pins}:{pins:WeakSet<File>;file:File;disabled:boolean;remove:()=>void}){
  const [,refresh]=useState(0);
  const [url,setUrl]=useState("");
  useEffect(()=>{const source=URL.createObjectURL(file);setUrl(source);return ()=>URL.revokeObjectURL(source)},[file]);
  return <div>{url&&(file.type.startsWith("video/")?<video muted controls preload="metadata" src={url}/>:<img alt={file.name} src={url}/>)}{!file.type.startsWith("video/")&&<label className="must-photo"><input type="checkbox" disabled={disabled} checked={pins.has(file)} onChange={e=>{if(e.target.checked)pins.add(file);else pins.delete(file);refresh(n=>n+1)}}/> Must include</label>}<button className="studio-link" disabled={disabled} onClick={remove} aria-label={"Remove "+file.name}>Remove</button> {file.name}</div>
}

