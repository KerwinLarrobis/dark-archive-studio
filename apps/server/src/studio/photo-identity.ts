import type {StudioAsset,VisualAnalysis} from "@dark-archive/shared";

/** Only an original with a direct, current pixel-identity proof is interchangeable. */
export function sameOriginalPhoto(a:StudioAsset,b:StudioAsset,records:VisualAnalysis[]){
  if(a.mediaKind!=="image"||b.mediaKind!=="image"||a.derivation||b.derivation)return false;
  if(a.id===b.id||a.sha256===b.sha256)return true;
  const left=records.find(r=>r.assetId===a.id);
  return !!left?.photoIdentity?.some(m=>m.version==="photo-identity-v1"&&
    (m.method==="identical-pixels"||m.method==="aligned-pixels")&&m.ids.length===2&&
    m.ids.includes(a.id)&&m.ids.includes(b.id));
}

function compatibleContext(a:StudioAsset,b:StudioAsset){
  const left=a.context??"",right=b.context??"";
  if(left===right)return true;
  // Different page URLs can credit the same pixels. Preserve both originals
  // and choose one representative when no distinct historical text is supplied.
  const urlOnly=(value:string)=>/^https?:\/\/[^\s]+$/i.test(value);
  return urlOnly(left)&&urlOnly(right);
}

/** Retain all uploads. Represent proven copies with one eligible original when
 * their supplied historical annotations agree. Do not merge through a third image. */
export function representativePhotos(assets:StudioAsset[],records:VisualAnalysis[]){
  const byId=new Map(records.map(r=>[r.assetId,r]));
  const area=(a:StudioAsset)=>{const r=byId.get(a.id);return (r?.width??0)*(r?.height??0);};
  const groups:StudioAsset[][]=[];
  for(const asset of [...assets].sort((a,b)=>Number(!!b.mustInclude)-Number(!!a.mustInclude)||
    area(b)-area(a)||a.id.localeCompare(b.id))){
    const group=groups.find(g=>g.every(other=>sameOriginalPhoto(asset,other,records)&&
      JSON.stringify(asset.source??null)===JSON.stringify(other.source??null)&&
      compatibleContext(asset,other)));
    if(group)group.push(asset);else groups.push([asset]);
  }
  return groups.map(g=>g[0]!);
}
