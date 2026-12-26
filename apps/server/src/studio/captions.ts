import type {StudioCaption} from "@dark-archive/shared";

const stamp=(seconds:number,separator:string)=>{
  const ms=Math.round(seconds*1000);
  return `${String(Math.floor(ms/3_600_000)).padStart(2,"0")}:${String(Math.floor(ms/60_000)%60).padStart(2,"0")}:${String(Math.floor(ms/1000)%60).padStart(2,"0")}${separator}${String(ms%1000).padStart(3,"0")}`;
};
// Export every original cue, including cues represented by opening graphics.
export const captionSidecars=(captions:StudioCaption[])=>({
  srt:captions.map((c,i)=>`${i+1}\n${stamp(c.start,",")} --> ${stamp(c.end,",")}\n${c.text}`).join("\n\n")+"\n",
  vtt:"WEBVTT\n\n"+captions.map(c=>`${stamp(c.start,".")} --> ${stamp(c.end,".")}\n${c.text.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")}`).join("\n\n")+"\n",
});
