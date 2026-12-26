import assert from "node:assert/strict";
import {mkdtemp, copyFile, readFile, writeFile} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type {StudioProject,StudioNarration} from "@dark-archive/shared";
import {appConfig} from "../apps/server/src/config.js";
import {captureProcess} from "../apps/server/src/studio/process.js";
import {analyzeMusic, planSoundtrack, rankSoundtracks, type MusicAnalysis, type MusicTrack} from "../apps/server/src/studio/music-intelligence.js";
import {automationDb,renderSoundtrackAudio} from "../apps/server/src/studio/adaptive-audio.js";
import {approvedSoundtracks,readSoundtrackHistory,recordSoundtrackUse} from "../apps/server/src/studio/soundtrack.js";
import {reuseCompletedPicture,savePictureCache} from "../apps/server/src/studio/picture-cache.js";

test("automation eases continuously with zero slope at contour joins",()=>{
  const points=[{time:0,db:-20,reason:"start"},{time:4,db:0,reason:"rise"},{time:8,db:-10,reason:"release"}];
  assert.ok(Math.abs(automationDb(points,2)+10)<1e-10);assert.equal(automationDb(points,4),0);
  assert.ok(Math.abs(automationDb(points,3.999)-automationDb(points,4.001))<.00001);
  assert.equal(automationDb(points,20),-10);assert.throws(()=>automationDb([],0),/Empty/);
});
test("actual local DSP recognizes a steady ambient tone, caches by bytes and rejects silence",async()=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),"studio-music-test-")),file=path.join(directory,"tone.wav"),renamed=path.join(directory,"other-name.wav"),cache=path.join(directory,"cache");
  const ffmpeg=(args:string[])=>captureProcess(appConfig.ffmpegPath,["-v","error","-y",...args],30_000);
  await ffmpeg(["-f","lavfi","-i","sine=frequency=110:duration=32","-c:a","pcm_s16le",file]);
  const first=await analyzeMusic(file,cache);assert.equal(first.cached,false);assert.ok(Math.abs(first.analysis.duration-32)<.01);
  assert.ok(first.analysis.bins.every(b=>b.lowBand>.98));assert.ok(first.analysis.rhythm.every(r=>r.bpm===null),"Ambient tone must not acquire an invented beat");
  await copyFile(file,renamed);const second=await analyzeMusic(renamed,cache);assert.equal(second.cached,true);assert.deepEqual(second.analysis,first.analysis);
  const cacheFile=path.join(cache,`${first.analysis.sourceSha256}-${first.analysis.workerSha256.slice(0,12)}.json`);await writeFile(cacheFile,"{corrupt");
  assert.equal((await analyzeMusic(file,cache)).cached,false,"Corrupt cache recomputes source samples");
  const silence=path.join(directory,"silence.wav");await ffmpeg(["-f","lavfi","-i","anullsrc=r=16000:cl=mono","-t","4",silence]);
  await assert.rejects(analyzeMusic(silence,cache),/no usable signal/);
});
test("tempo is reported when a sustained periodic onset train actually supports it",async()=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),"studio-rhythm-test-")),file=path.join(directory,"pulse.wav");
  await captureProcess(appConfig.ffmpegPath,["-v","error","-y","-f","lavfi","-i","aevalsrc=0.6*sin(2*PI*440*t)*exp(-30*mod(t\\,0.5)):s=16000:d=32",file],30_000);
  const {analysis}=await analyzeMusic(file,path.join(directory,"cache"));
  assert.ok(analysis.rhythm.some(r=>r.bpm!==null&&Math.abs(r.bpm-120)<6&&r.confidence>.32),"A 120 BPM onset train should support an approximate pulse estimate");
});

