import type {Region} from "@dark-archive/shared";

// Approved archive composition: interface clearance applies to text and actual
// protected subjects, not a mandatory upper-screen photograph container.
export const shortsLayout={
  caption:{x:.15,y:.75,width:.70,height:.09},
  captionBaseline:.84,
  rightUi:{x:.855,y:.24,width:.145,height:.55},
  bottomUi:{x:0,y:.86,width:1,height:.14},
} as const;
export const projectRegion=(r:Region,p:Region):Region=>({x:p.x+r.x*p.width,y:p.y+r.y*p.height,width:r.width*p.width,height:r.height*p.height});
export const containImage=(record:{width:number;height:number},area:Region,aspect=1080/1920):Region=>{
  const width=Math.min(area.width,area.height/aspect*record.width/record.height),height=width*aspect/(record.width/record.height);
  return {x:area.x+(area.width-width)/2,y:area.y+(area.height-height)/2,width,height};
};
