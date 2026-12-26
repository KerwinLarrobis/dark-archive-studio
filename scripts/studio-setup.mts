import path from "node:path";
import { existsSync } from "node:fs";
import { appConfig } from "../apps/server/src/config.js";
import { studioModelDir } from "../apps/server/src/studio/local-worker.js";
import { captureProcess } from "../apps/server/src/studio/process.js";
const python=process.env.STUDIO_PYTHON||path.join(appConfig.repoRoot,".studio-venv","Scripts","python.exe");
if(!existsSync(python)){console.log("Creating Studio Python environment…");await captureProcess("python",["-m","venv",path.dirname(path.dirname(python))]);}
console.log("Installing the tested local inference dependencies…");
await captureProcess(python,["-m","pip","install","-r",path.join(appConfig.repoRoot,"tools","studio","requirements.txt")]);
console.log("Preparing CLIP similarity and Vosk acoustic alignment…");
const result=await captureProcess(python,[path.join(appConfig.repoRoot,"tools","studio","setup.py"),"--models",studioModelDir]);
console.log(result.stdout);
console.log("Preparing pinned Florence visual understanding for CPU inference…");
console.log((await captureProcess(python,[path.join(appConfig.repoRoot,"tools/studio/setup_vision.py"),"--models",studioModelDir],1_800_000)).stdout);
