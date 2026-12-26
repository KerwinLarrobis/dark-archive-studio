import { spawn } from "node:child_process";
import path from "node:path";
import { appConfig } from "../config.js";

const dataScoped=(value:string|undefined,fallback:string)=>value?(path.isAbsolute(value)?value:path.join(appConfig.dataDir,value)):fallback;
export const studioProjectsDir = dataScoped(process.env.STUDIO_PROJECTS_DIR,path.join(appConfig.dataDir, "studio", "projects"));
export const studioCacheDir = path.join(appConfig.cacheDir, "studio");
export const studioNarrationCacheDir = path.join(appConfig.narrationCacheDir, "studio");
export const studioModelDir = dataScoped(process.env.STUDIO_MODELS_DIR,path.join(appConfig.dataDir, "models", "studio"));

export const localWorker = <T>(request: Record<string, unknown>, timeoutMs = 600_000): Promise<T> => new Promise((resolve, reject) => {
  const python = process.env.STUDIO_PYTHON || path.join(appConfig.repoRoot, ".studio-venv", "Scripts", "python.exe");
  const child = spawn(python, [path.join(appConfig.repoRoot, "tools", "studio", "worker.py")], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  let stdout = ""; let stderr = "";
  const timer = setTimeout(() => { child.kill(); reject(new Error("Local Studio processing timed out. Completed stages have been saved; retry to resume.")); }, timeoutMs);
  child.stdout.on("data", chunk => { stdout += chunk.toString(); });
  child.stderr.on("data", chunk => { stderr = (stderr + chunk.toString()).slice(-12000); });
  child.on("error", error => { clearTimeout(timer); reject(new Error(`Studio Python could not start: ${error.message}. Run npm run studio:setup.`)); });
  child.on("close", code => {
    clearTimeout(timer);
    if (code !== 0) { reject(new Error(`Local Studio stage failed: ${stderr}`)); return; }
    try { resolve(JSON.parse(stdout) as T); } catch { reject(new Error(`Local Studio returned invalid results: ${stderr}`)); }
  });
  child.stdin.on("error",error=>{clearTimeout(timer);child.kill();reject(new Error("Local worker input failed. Check Python and retry. "+error.message));});
  child.stdin.end(JSON.stringify({ ...request, modelDir: studioModelDir }));
});

