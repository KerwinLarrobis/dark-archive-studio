import path from "node:path";
import express from "express";
import { appConfig } from "./config.js";
import { serverBuildInfo } from "./generated/build-info.js";
import type { GenerationService } from "./services/generation-service.js";
import { StudioService } from "./studio/service.js";
import { createStudioRouter } from "./studio/router.js";

export const createApp = () => {
  const app = express();
  const studio = new StudioService();
  app.locals.restoreStudio=()=>studio.restoreQueue();
  app.locals.productionBusy = () => studio.busy || !!generationService?.busy;
  let generationService: GenerationService | undefined;
  let legacyRouter: express.Router | undefined;
  const legacyService = async () => {
    if (!generationService) { const { GenerationService } = await import("./services/generation-service.js"); generationService ??= new GenerationService(); }
    return generationService;
  };
  const webDist = path.join(appConfig.repoRoot, "apps", "web", "dist");

  app.use((request,response,next)=>{
    const origin=request.get("origin");
    const local=/^(localhost|127\.0\.0\.1)(:\d+)?$/i;
    if(!local.test(request.get("host")??"")||
       (origin && ![request.get("host"),"localhost:5173","127.0.0.1:5173"].some(host=>origin===`http://${host}`))){
      response.sendStatus(403);
      return;
    }
    next();
  });
  app.use(express.json({ limit: "12mb" }));
  app.use("/api/studio", createStudioRouter(studio));
  app.use(
    "/media",
    (request,response,next)=>{
      // Studio serves extensionless uploads through its project routes.
      if(!/^\/(projects|uploads|candidate-previews|narration-cache|remote-audio-cache|input)\/[\w./ -]+\.(jpg|jpeg|png|gif|avif|webp|mp4|mov|webm|wav|mp3|m4a|ogg|srt|vtt|zip)$/i.test(request.path)||
         request.path.split("/").includes("..")){
        response.sendStatus(404);
        return;
      }
      next();
    },
    express.static(appConfig.dataDir, {
      setHeaders: (response) => {
        response.setHeader("Cache-Control", "no-store, max-age=0");
        response.setHeader("Accept-Ranges", "bytes");
      }
    })
  );
  app.use("/api", (_request, response, next) => {
    response.setHeader("Cache-Control", "no-store, max-age=0");
    next();
  });
  app.use("/api", async (request, response, next) => {
    if (!legacyRouter) { const { createProjectsRouter } = await import("./routes/projects.js"); legacyRouter = createProjectsRouter(await legacyService()); }
    legacyRouter(request, response, next);
  });

  app.get("/api/health", (_request, response) => {
    response.json({ ok: true, mode: appConfig.mode });
  });

  app.get("/api/runtime", async (_request, response, next) => {
    try {
      const generationService = await legacyService();
      const { ProviderRegistry } = await import("./providers/provider-registry.js");
      const { AudioProviderRegistry } = await import("./providers/audio-provider-registry.js");
      const providers = new ProviderRegistry();
      const audioProviders = new AudioProviderRegistry();
      response.json({
        ok: true,
        backend: serverBuildInfo,
        runtime: {
          appVersion: appConfig.appVersion,
          configProfile: appConfig.configProfile,
          mode: appConfig.mode,
          scriptPrepMode: appConfig.scriptPrepMode,
          narrationProvider: appConfig.narrationProvider,
          configuredNarrationProvider: appConfig.configuredNarrationProvider,
          narrationCostMode: appConfig.narrationCostMode,
          aiImageMode: appConfig.aiImageMode,
          sfxEnabled: appConfig.sfxEnabled,
          dataDir: appConfig.dataDir,
          cacheDir: appConfig.cacheDir,
          projectsDir: appConfig.projectsDir,
          remoteAudioCacheDir: appConfig.remoteAudioCacheDir,
          narrationCacheDir: appConfig.narrationCacheDir,
          aiImageCacheDir: appConfig.aiImageCacheDir,
          evidenceBundleCacheDir: appConfig.evidenceBundleCacheDir,
          candidatePreviewsDir: appConfig.candidatePreviewsDir,
          uploadedImagesDir: appConfig.uploadedImagesDir,
          uploadedVideosDir: appConfig.uploadedVideosDir,
          musicDir: appConfig.musicDir,
          sfxDir: appConfig.sfxDir
        },
        providers: providers.getAvailability(),
        discoveryProviders: await generationService.getDiscoveryProviderHealth(),
        audioProviders: audioProviders.getAvailability(),
        narrator: await generationService.getNarratorDiagnostics()
      });
    } catch (error) {
      next(error);
    }
  });

  app.use(
    express.static(webDist, {
      etag: false,
      lastModified: false,
      setHeaders: (response) => response.setHeader("Cache-Control", "no-store, max-age=0")
    })
  );

  app.get(/.*/, (_request, response) => {
    response.setHeader("Cache-Control", "no-store, max-age=0");
    response.sendFile(path.join(webDist, "index.html"));
  });

  app.use((error: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
    const message = error instanceof Error ? error.message : "Unexpected server error";
    response.status(500).json({ message });
  });

  return app;
};
