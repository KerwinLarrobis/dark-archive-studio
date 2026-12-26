// Approved Studio music renderer. Voice and picture timing are never normalized or retimed.
import {mkdir, writeFile} from "node:fs/promises";
import path from "node:path";
import type {StudioNarration} from "@dark-archive/shared";
import {appConfig} from "../config.js";
import {captureProcess} from "./process.js";
import {analyzeMusic, sha256File, type AudioPoint, type SoundtrackPlan} from "./music-intelligence.js";

export const automationDb=(points:AudioPoint[],time:number)=>{
  if(!points.length)throw new Error("Empty music automation");
  const index=points.findIndex(p=>p.time>time);
  if(index===0)return points[0]!.db;if(index<0)return points.at(-1)!.db;
  const a=points[index-1]!,b=points[index]!,t=(time-a.time)/(b.time-a.time);
  return a.db+(b.db-a.db)*(.5-.5*Math.cos(Math.PI*t));
};
function expression(points:AudioPoint[]){
  let value=String(points.at(-1)!.db);
  for(let i=points.length-2;i>=0;i--){
    const a=points[i]!,b=points[i+1]!,length=b.time-a.time;
    if(length<=0)throw new Error("Music automation times must increase");
    value=`if(lt(t,${b.time.toFixed(6)}),${a.db}+(${b.db-a.db})*(0.5-0.5*cos(PI*max(0,t-${a.time.toFixed(6)})/${length.toFixed(6)})),${value})`;
  }
  return `pow(10,(${value})/20)`;
}
export async function measureLoudness(file:string){
  const {stderr}=await captureProcess(appConfig.ffmpegPath,["-hide_banner","-nostats","-i",file,"-vn","-af","loudnorm=I=-18:TP=-1.5:LRA=9:print_format=json","-f","null","-"],120_000);
  const match=stderr.match(/\{\s*"input_i"[\s\S]*?\}/);
  if(!match)throw new Error("Missing integrated loudness measurement");
  const data=JSON.parse(match[0]) as Record<string,string>;
  const result={integratedLufs:Number(data.input_i),truePeakDb:Number(data.input_tp),loudnessRangeLu:Number(data.input_lra)};
  if(!Object.values(result).every(Number.isFinite))throw new Error("Invalid loudness measurements");
  return result;
}
export async function renderSoundtrackAudio(directory:string,narration:StudioNarration,musicPath:string,plan:SoundtrackPlan,trimDb=0){
  if(!Number.isFinite(trimDb)||Math.abs(trimDb)>2)throw new Error("Music calibration exceeds 2 dB");
  await mkdir(directory,{recursive:true});
  const originalNarrationHash=await sha256File(narration.path),music=await analyzeMusic(musicPath),voice=await analyzeMusic(narration.path);
  if(plan.trackSha256!==music.analysis.sourceSha256)throw new Error("Soundtrack plan does not match the music bytes");
  if(Math.abs(plan.duration-narration.duration)>.001||plan.sourceStart<0||(!plan.loop&&plan.sourceStart+plan.duration>music.analysis.duration+.03))throw new Error("Music interval or narration duration changed");
  const bins=music.analysis.bins.filter(b=>b.time>=plan.sourceStart&&b.time<Math.min(music.analysis.duration,plan.sourceStart+plan.duration));
  const energyMean=10*Math.log10(bins.reduce((sum,b)=>sum+10**(b.rmsDb/10),0)/bins.length);
  // Preserve voice level exactly; normalize only the music excerpt, then automate in dB.
  const musicGainDb=Math.min(12,voice.analysis.rmsDb-14-energyMean);
  const shaped=path.join(directory,"music-shaped.wav"),bed=path.join(directory,"music-ducked.wav"),output=path.join(directory,"mix.wav");
  const ffmpeg=(args:string[])=>captureProcess(appConfig.ffmpegPath,["-hide_banner","-loglevel","error","-y",...args],120_000);
  let continuous=musicPath,sourceStart=plan.sourceStart;
  if(plan.loop){
    const loop=plan.loop,unit=path.join(directory,"music-loop-unit.wav"),joined=path.join(directory,"music-continuous.wav");
    await ffmpeg(["-ss",String(loop.start),"-i",musicPath,"-t",String(loop.end-loop.start),"-ac","2","-ar","48000","-c:a","pcm_f32le",unit]);
    // Only long stories require repeats. Each join overlaps the same continuous
    // excerpt with a slow crossfade; a raw stream_loop seam never reaches the mix.
    const filters:string[]=[];let label="0:a";
    for(let i=1;i<loop.repetitions;i++){filters.push(`[${label}][${i}:a]acrossfade=d=${loop.crossfade}:c1=tri:c2=tri[j${i}]`);label=`j${i}`;}
    await ffmpeg([...Array.from({length:loop.repetitions},()=>["-i",unit]).flat(),"-filter_complex",filters.join(";"),"-map",`[${label}]`,"-t",String(plan.duration),"-c:a","pcm_f32le",joined]);
    continuous=joined;sourceStart=0;
  }
  await ffmpeg(["-ss",String(sourceStart),"-i",continuous,"-vn","-af",`highpass=f=55,lowpass=f=6500,equalizer=f=1900:t=q:w=0.8:g=-3,volume=${musicGainDb}dB,volume='${expression(plan.envelope)}':eval=frame,afade=t=in:st=${plan.entryFade.start}:d=${plan.entryFade.end-plan.entryFade.start}:curve=qsin,afade=t=out:st=${plan.endingFade.start}:d=${plan.endingFade.end-plan.endingFade.start}:curve=qsin`,"-t",String(plan.duration),"-ac","2","-ar","48000","-c:a","pcm_f32le",shaped]);
  // Long release and restrained ratio soften phrase-level masking without word-by-word gain toggles.
  // Requested +1 dB over the integrated mix. Apply it after ducking so its
  // response and the narration level stay unchanged.
  const postDuckMusicGainDb=6.5+trimDb;
  await ffmpeg(["-i",shaped,"-i",narration.path,"-filter_complex",`[0:a][1:a]sidechaincompress=threshold=0.07:ratio=2:attack=80:release=900:makeup=1:link=average,volume=${postDuckMusicGainDb}dB,volume=0.7071067811865476[bed]`,"-map","[bed]","-t",String(plan.duration),"-c:a","pcm_f32le",bed]);
  const bedDuration=Number((await captureProcess(appConfig.ffprobePath,["-v","error","-show_entries","format=duration","-of","default=noprint_wrappers=1:nokey=1",bed],30_000)).stdout.trim());
  if(!Number.isFinite(bedDuration)||Math.abs(bedDuration-plan.duration)>.03)throw new Error("Soundtrack ended before the complete narration");
  // Equal-power center avoids a 3 LU advantage over the unchanged mono reference.
  await ffmpeg(["-i",narration.path,"-i",bed,"-filter_complex","[0:a]aformat=sample_fmts=fltp,aresample=48000,pan=stereo|c0=0.7071067811865476*c0|c1=0.7071067811865476*c0[voice];[voice][1:a]amix=inputs=2:normalize=0,alimiter=limit=0.89125:level=0:latency=1[mix]","-map","[mix]","-t",String(plan.duration),"-ar","48000","-c:a","pcm_f32le",output]);
  const loudness=await measureLoudness(output);
  if(loudness.truePeakDb>-.8)throw new Error("Experimental mix exceeded true peak headroom");
  if(originalNarrationHash!==await sha256File(narration.path))throw new Error("Narration source changed");
  const report={version:"studio-soundtrack-1",narrationSha256:originalNarrationHash,narrationGain:1,narrationTimeStretch:false,sfxAdded:false,
    musicPath,musicSha256:music.analysis.sourceSha256,musicGainDb,plan,loudness,output,bed,shaped,
    settings:{musicBelowVoiceDb:14,postDuckMusicGainDb,trimDb,relativeToApprovedRevisedC:-.5+trimDb,relativeToInitialIntegratedMix:1+trimDb,overallNormalization:false,voiceBandCarveDb:-3,duckRatio:2,duckAttackMs:80,duckReleaseMs:900,limiterDb:-1,stereoMusic:true,stereoCenterGain:Math.SQRT1_2},
    approval:`Adaptive mix with ${postDuckMusicGainDb} dB post-duck gain, short amplitude entry and support through the final phrase.`};
  await writeFile(path.join(directory,"adaptive-soundtrack.json"),JSON.stringify(report,null,2));return report;
}

