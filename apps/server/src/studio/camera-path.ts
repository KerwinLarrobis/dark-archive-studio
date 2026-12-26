import type {Region,LayerKeyframe} from "@dark-archive/shared";
const clamp=(n:number,a:number,b:number)=>Math.max(a,Math.min(b,n));
export const viewAt=(keys:{frame:number;view:Region}[],frame:number):Region=>{
  const next=keys.findIndex(key=>key.frame>frame);
  if(next<0)return keys.at(-1)!.view;if(next===0)return keys[0]!.view;
  const a=keys[next-1]!,b=keys[next]!,u=clamp((frame-a.frame)/(b.frame-a.frame),0,1),t=u*u*(3-2*u);
  return {x:a.view.x+(b.view.x-a.view.x)*t,y:a.view.y+(b.view.y-a.view.y)*t,width:a.view.width+(b.view.width-a.view.width)*t,height:a.view.height+(b.view.height-a.view.height)*t};
};

export const layerBoxAt=(keys:LayerKeyframe[],frame:number)=>viewAt(keys.map(key=>({frame:key.frame,view:key.box})),frame);
