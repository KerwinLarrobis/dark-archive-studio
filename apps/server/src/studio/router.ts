import {readFile} from "node:fs/promises";
import type {StudioAsset} from "@dark-archive/shared";
import {TopicWarning} from "./topics.js";
import {musicRouter} from "./audition.js";
import path from "node:path";
import express from "express";
import { narrationPreflight } from "./narration.js";
import { parseProductionBrief, productionBriefJsonSchema } from "@dark-archive/shared";
import { StudioService } from "./service.js";
import { appConfig } from "../config.js";
import {captionSidecars} from "./captions.js";

export const createStudioRouter=(service=new StudioService())=>{
  const router=express.Router();
  router.use("/soundtracks",musicRouter);
  router.get("/prompt",(_request,response)=>{response.type("text/plain").sendFile(path.join(appConfig.repoRoot,"docs/production-brief.md"));});
  router.get("/schema",(_request,response)=>{response.json(productionBriefJsonSchema());});
  router.post("/estimate",async(req,res)=>{
    try{res.json(await narrationPreflight(parseProductionBrief(req.body.brief)))}
    catch(error){res.status(400).json({message:error instanceof Error?error.message:"Estimate unavailable"})}
  });
  router.get("/projects",async(_request,response)=>{response.json(await service.list());});
  router.put("/projects/:id/publication",async(req,res)=>{
    try{res.json(await service.publish(req.params.id,req.body));}
    catch(error){res.status(400).json({message:error instanceof Error?error.message:String(error)});}
  });
  router.post("/topics/check",async(req,res)=>{
    try{await service.checkImport(req.body.brief,req.body.id);res.json({message:""})}
    catch(e){if(e instanceof TopicWarning)res.json({message:e.message.split("\n\n")[0]});else res.status(400).json({message:"Unable to check topics."})}
  });
  router.get("/topics",async(_req,res)=>{res.set("Cache-Control","no-store").attachment("dark-archive-topics.txt").type("text/plain").send(await service.topicList())});
  router.post("/projects",async(request,response)=>{try{response.status(201).json(await service.create(request.body.brief??request.body,request.body.topicConfirmation));}catch(error){if(error instanceof TopicWarning){response.status(409).json({message:error.message,topicConfirmation:error.confirmation});return}response.status(400).json({message:error instanceof Error?error.message:String(error)});}});
  router.get("/projects/:id",async(request,response)=>{
    const project=await service.get(request.params.id);
    if(project.status==="ready"&&project.analysis?.some(a=>a.panelCount)){
      const file=path.join(service.directory(project.id),"derived-media.json");
      const children:StudioAsset[]=JSON.parse(await readFile(file,"utf8").catch(error=>{
        if(error.code!=="ENOENT")throw error;
        project.warnings.push("Panel source record unavailable. Check original credits before publishing.");
        return "[]";
      }));
      const origins=new Map(children.map(a=>[a.id,a.derivation]));
      for(const record of project.analysis)if(origins.has(record.assetId))record.derivation=origins.get(record.assetId);
    }
    response.json(project);
  });
  router.put("/projects/:id/brief",async(request,response)=>{try{response.json(await service.updateBrief(request.params.id,request.body.brief??request.body,request.body.topicConfirmation));}catch(error){if(error instanceof TopicWarning){response.status(409).json({message:error.message,topicConfirmation:error.confirmation});return}response.status(400).json({message:error instanceof Error?error.message:String(error)});}});
  router.post("/projects/:id/media",express.raw({type:"application/octet-stream",limit:"300mb"}),async(request,response)=>{
    try{if(!Buffer.isBuffer(request.body))throw new Error("Upload must contain media bytes");response.status(201).json(await service.addAsset(request.params.id,request.body,decodeURIComponent(request.header("x-file-name")??"media"),request.header("x-source-context")?decodeURIComponent(request.header("x-source-context")!):undefined));}
    catch(error){response.status(400).json({message:error instanceof Error?error.message:String(error)});}
  });
  router.put("/projects/:id/media/:assetId/required",async(request,response)=>{
    try{response.json(await service.requirePhoto(request.params.id,request.params.assetId,request.body?.mustInclude));}
    catch(error){response.status(400).json({message:error instanceof Error?error.message:String(error)});}
  });
  router.delete("/projects/:id/media/:assetId",async(request,response)=>{
    try{response.json(await service.detachAsset(request.params.id,request.params.assetId));}
    catch(error){response.status(400).json({message:error instanceof Error?error.message:String(error)});}
  });
  router.put("/projects/:id/media/:assetId/source",async(request,response)=>{
    try{response.json(await service.updateSource(request.params.id,request.params.assetId,request.body));}
    catch(error){response.status(400).json({message:error instanceof Error?error.message:String(error)});}
  });
  router.post("/projects/:id/review",async(request,response)=>{
    try{response.json(await service.review(request.params.id,true));}
    catch(error){response.status(409).json({message:error instanceof Error?error.message:String(error)});}
  });
  router.get("/projects/:id/preflight",async(request,response)=>{response.json(await service.preflight(request.params.id,request.query.voice==="check"));});
  router.post("/projects/:id/cancel",async(req,res)=>{
    try{await service.cancel(req.params.id);res.status(202).json({requested:true});}
    catch(error){res.status(409).json({message:error instanceof Error?error.message:String(error)});}
  });
  router.post("/projects/:id/generate",async(request,response)=>{try{response.status(202).json(await service.start(request.params.id,request.body.quote??undefined,request.body.credits));}catch(error){response.status(409).json({message:error instanceof Error?error.message:String(error)});}});
  router.get("/projects/:id/video",async(request,response)=>{const project=await service.get(request.params.id);if(project.status!=="ready"){response.status(409).json({message:"Video is not ready"});return;}response.sendFile(path.join(service.directory(project.id),"renders","studio.mp4"));});
  router.get("/projects/:id/visual-video",async(request,response)=>{const project=await service.get(request.params.id);if(project.status!=="ready"){response.sendStatus(409);return;}response.sendFile(path.join(service.directory(project.id),"renders","studio-visual.mp4"));});
  router.get("/projects/:id/cover",async(request,response)=>{const project=await service.get(request.params.id);if(project.status!=="ready"||!project.coverUrl){response.sendStatus(409);return;}response.sendFile(path.join(service.directory(project.id),"renders","cover.png"));});
  router.get("/projects/:id/timeline",async(request,response)=>{const project=await service.get(request.params.id);response.json(project.timeline??null);});
  for(const extension of ["srt","vtt"] as const)router.get(`/projects/:id/captions.${extension}`,async(request,response)=>{
    const project=await service.get(request.params.id);if(project.status!=="ready"||!project.timeline){response.sendStatus(409);return;}
    response.type(extension==="vtt"?"text/vtt":"application/x-subrip").send(captionSidecars(project.timeline.captions)[extension]);
  });
  router.get("/projects/:id/media/:assetId",async(request,response)=>{const project=await service.get(request.params.id);const asset=project.assets.find(a=>a.id===request.params.assetId);if(!asset){response.sendStatus(404);return;}
    const root=asset.mediaKind==="image"?appConfig.uploadedImagesDir:appConfig.uploadedVideosDir;
    const file=asset.previewPath??asset.path;
    const name=asset.sha256+(asset.previewPath?".preview.jpg":"");
    const allowed=[path.join(root,"studio",project.id),path.join(service.directory(project.id),"media")];
    if(!/^[a-f0-9]{64}$/.test(asset.sha256)||!allowed.some(dir=>path.join(dir,name)===path.resolve(file))){
      response.sendStatus(404);
      return;
    }
    response.sendFile(file);});
  router.use((_request,response)=>{response.status(404).json({message:"Studio route not found"});});
  router.use((error:unknown,_request:express.Request,response:express.Response,_next:express.NextFunction)=>{response.status((error as NodeJS.ErrnoException)?.code==="ENOENT"?404:500).json({message:error instanceof Error?error.message:String(error)});});
  return router;
};


