import { spawn } from "node:child_process";

export const captureProcess=(binary:string,args:string[],timeout=600_000):Promise<{stdout:string;stderr:string}>=>(new Promise((resolve,reject)=>{
  const child=spawn(binary,args,{windowsHide:true,stdio:["ignore","pipe","pipe"]});
  let stdout="",stderr="";
  const timer=setTimeout(()=>{child.kill();reject(new Error(`Media processing timed out after ${timeout/1000} seconds`));},timeout);
  child.stdout.on("data",data=>{stdout+=data.toString();});
  child.stderr.on("data",data=>{stderr=(stderr+data.toString()).slice(-100000);});
  child.on("error",error=>{clearTimeout(timer);reject(error);});
  child.on("close",code=>{clearTimeout(timer);code===0?resolve({stdout,stderr}):reject(new Error(`Media processing failed (${code}): ${stderr.slice(-6000)}`));});
}));
