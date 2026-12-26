// Short-lived local ONNX inference. No network, remote code, or historical identity.
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import sharp from 'sharp';
import {env, Florence2ForConditionalGeneration, AutoProcessor, AutoTokenizer, RawImage} from '@huggingface/transformers';

env.allowRemoteModels = false;
env.useBrowserCache = false;
const req = JSON.parse(await readFile(process.argv[2], 'utf8'));
const manifest = JSON.parse(await readFile(path.join(req.model, 'manifest.json'), 'utf8'));
const sha = value => createHash('sha256').update(value).digest('hex');
const runtime={transformers:env.version,sharp:sharp.versions};
const identity = sha(JSON.stringify([manifest, runtime, await readFile(new URL(import.meta.url), 'utf8')]));
const modelHash = sha(JSON.stringify(manifest));
const tick = performance.now();
let peak = process.memoryUsage().rss;
const monitor = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 100);
let model;
try {
  // Check installed bytes before loading; never silently use a changed model.
  for (const file of manifest.files) {
    const bytes = await readFile(path.join(req.model, file.name));
    if (sha(bytes) !== file.sha256) throw new Error(`Changed Florence model file: ${file.name}. Run studio:setup.`);
  }
  const cache = path.join(req.cacheDir, `${req.asset.sha256}-${identity.slice(0, 20)}.json`);
  try {
    const cached = JSON.parse(await readFile(cache, 'utf8'));
    process.stdout.write(JSON.stringify({...cached, cached:true, elapsedSeconds:0}));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    model = await Florence2ForConditionalGeneration.from_pretrained(req.model, {
      local_files_only:true, device:'cpu', dtype:manifest.dtype,
      session_options:{intraOpNumThreads:4, interOpNumThreads:1, executionMode:'sequential'},
    });
    const processor = await AutoProcessor.from_pretrained(req.model, {local_files_only:true});
    const tokenizer = await AutoTokenizer.from_pretrained(req.model, {local_files_only:true});
    const image = (await RawImage.read(req.asset.previewPath || req.asset.path)).rgb();
    const infer = async (input, task, max_new_tokens) => {
      const output = await model.generate({
        ...tokenizer(processor.construct_prompts(task)), ...await processor(input),
        max_new_tokens, do_sample:false, num_beams:1,
      });
      const raw = tokenizer.batch_decode(output, {skip_special_tokens:false})[0];
      return {raw, result:processor.post_process_generation(raw, task, input.size)[task]};
    };
    const caption = await infer(image, '<MORE_DETAILED_CAPTION>', 160);
    const objects = await infer(image, '<OD>', 256);
    const data = new Uint8ClampedArray(image.data.length);
    for (let y=0; y<image.height; y++) for (let x=0; x<image.width; x++) {
      const src=(y*image.width+x)*3, dst=(y*image.width+image.width-1-x)*3;
      data.set(image.data.subarray(src,src+3),dst);
    }
    const flipped = await infer(new RawImage(data,image.width,image.height,3), '<OD>', 256);
    const boxes = value => (value?.bboxes || []).map((b,i)=>({
      label:value.labels[i], region:{x:Math.max(0,b[0]/image.width),y:Math.max(0,b[1]/image.height),
        width:Math.min(image.width,b[2])/image.width-Math.max(0,b[0]/image.width),
        height:Math.min(image.height,b[3])/image.height-Math.max(0,b[1]/image.height)},
    })).filter(b=>b.region.width>.01&&b.region.height>.01);
    const mirror = boxes(flipped.result).map(b=>({...b,region:{...b.region,x:1-b.region.x-b.region.width}}));
    const iou = (a,b) => {
      const area=Math.max(0,Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y));
      return area/(a.width*a.height+b.width*b.height-area || 1);
    };
    const detections=boxes(objects.result).map(b=>({...b,repeatability:Math.max(0,...mirror.filter(m=>m.label.toLowerCase()===b.label.toLowerCase()).map(m=>iou(b.region,m.region)))}));
    const result={version:'florence-observations-v1', model:manifest.repo, revision:manifest.revision,
      modelSha256:modelHash, implementationSha256:identity, runtime, device:'cpu',
      caption:String(caption.result || ''), objects:detections,
      raw:{caption:caption.raw,objects:objects.raw,flippedObjects:flipped.raw},
      warnings:['Generated descriptions and object labels are fallible observations, not source facts, identities, or verified OCR.','Repeatability is original/mirrored box IoU, not calibrated semantic confidence.'],
      cached:false,elapsedSeconds:(performance.now()-tick)/1000,peakWorkingSetMiB:peak/1024**2};
    await mkdir(req.cacheDir,{recursive:true});
    await writeFile(`${cache}.tmp`,JSON.stringify(result));
    const {rename}=await import('node:fs/promises'); await rename(`${cache}.tmp`,cache);
    process.stdout.write(JSON.stringify(result));
  }
} finally {
  clearInterval(monitor);
  if (model) await model.dispose();
}
