import { z } from "zod";

const text = z.string().trim().min(1);
const id = text.regex(/^[a-z][a-z0-9-]*$/, "Use a lowercase identifier such as first-discovery");
const year=z.number().int().min(1).max(9999);
export const periodSchema=z.strictObject({from:year,to:year}).refine(p=>p.from<=p.to,"Start year must precede or equal end year");
const sourceText=text.max(800).regex(/^[^\x00-\x1f]+$/,"Use one line of source information");
export const photoSourceSchema=z.strictObject({
  url:z.url({protocol:/^https?$/}).max(2048).optional(),attribution:sourceText.optional(),
  caption:sourceText.optional(),subject:sourceText.optional(),location:sourceText.optional(),
  capture:periodSchema.optional(),certainty:z.enum(["documented","approximate"]).optional(),
  kind:z.enum(["historical","illustration"]).optional()
}).refine(s=>Boolean(s.capture)===Boolean(s.certainty),"Supply a capture range and its certainty together");
export type PhotoSource=z.infer<typeof photoSourceSchema>;
const subject = z.strictObject({ description: text, entityRefs: z.array(id).default([]), period:periodSchema.optional() });
export const publishingSchema=z.strictObject({
  title:text.max(100).regex(/^[^<>\r\n]+$/),
  description:text.max(5000).regex(/^[^<>]+$/),
  hashtags:z.array(text.regex(/^#[\p{L}\p{N}_]+$/u)).max(5)
});
export function publicationCopy(meta:z.infer<typeof publishingSchema>,credit?:string){
  return [meta.description.trim(),meta.hashtags.join(" "),credit?.trim()].filter(Boolean).join("\n\n");
}
export const publicationSchema=publishingSchema.extend({
  date:z.iso.date().optional(),
  url:z.url({protocol:/^https$/,hostname:/^((www\.|m\.)?youtube\.com|youtu\.be)$/}).optional(),
  published:z.boolean()
});
export const productionBriefSchema = z.strictObject({
  version: z.enum(["1.0","1.1"]),
  publishing: publishingSchema.optional(),
  story: z.strictObject({
    title: text,
    hook: text.max(120).optional(),
    background: text,
    period:periodSchema.optional(),
    entities: z.array(z.strictObject({ id, kind: z.enum(["person", "place", "object", "event", "date"]), name: text, context: text })).default([]),
    sources: z.array(z.strictObject({ url: z.url(), title: text, supports: text })).default([]),
    uncertainties: z.array(text).default([])
  }),
  direction: z.strictObject({
    atmosphere: text,
    emotionalArc: text,
    music: text,
    ambience: text,
    soundEffects: z.enum(["off", "restrained"])
  }).default({atmosphere:"Archival documentary",emotionalArc:"Follow the supplied beats",music:"Approved score",ambience:"Approved soundtrack",soundEffects:"off"}),
  beats: z.array(z.strictObject({
    id,
    callbackTo:id.optional(),
    narration: text,
    purpose: z.enum(["hook", "context", "introduction", "development", "escalation", "revelation", "explanation", "aftermath", "resolution", "unresolved"]),
    emotion: text,
    pacing: z.enum(["urgent", "measured", "hold"]).default("measured"),
    visualSubjects: z.array(subject).min(1),
    emphasis: z.array(text).default([]),
    composition: z.enum(["auto", "preserve", "detail", "still", "pan"]).optional(),
    audioIntent: text.optional()
  })).min(1)
}).superRefine((brief, ctx) => {
  const entities = new Set<string>();
  if(brief.publishing&&publicationCopy(brief.publishing).length>5000)
    ctx.addIssue({code:"custom",path:["publishing","description"],message:"Description including hashtags exceeds 5,000 characters"});
  brief.story.entities.forEach((entity, i) => {
    if (entities.has(entity.id)) ctx.addIssue({ code: "custom", path: ["story", "entities", i, "id"], message: "Duplicate entity identifier" });
    entities.add(entity.id);
  });
  const beats = new Set<string>();
  brief.beats.forEach((beat, i) => {
    if (beats.has(beat.id)) ctx.addIssue({ code: "custom", path: ["beats", i, "id"], message: "Duplicate beat identifier" });
    if(beat.callbackTo&&!beats.has(beat.callbackTo))ctx.addIssue({code:"custom",path:["beats",i,"callbackTo"],message:"Callback must refer to an earlier beat"});
    beats.add(beat.id);
    beat.visualSubjects.forEach((visual, j) => visual.entityRefs.forEach((ref, k) => {
      if (!entities.has(ref)) ctx.addIssue({ code: "custom", path: ["beats", i, "visualSubjects", j, "entityRefs", k], message: `Unknown entity '${ref}'` });
    }));
    beat.emphasis.forEach((phrase, j) => {
      if (!beat.narration.toLowerCase().includes(phrase.toLowerCase())) ctx.addIssue({ code: "custom", path: ["beats", i, "emphasis", j], message: "Emphasis must be an exact phrase in this beat's narration" });
    });
  });
});

export type ProductionBrief = z.infer<typeof productionBriefSchema>;
export type NarrativeBeat = ProductionBrief["beats"][number];
export const canonicalNarration = (brief: ProductionBrief): string => brief.beats.map(beat => beat.narration).join("\n\n");
export const normalizedNarration = (script: string): string => script.replace(/\s+/g, " ").trim();
export const parseProductionBrief = (input: unknown): ProductionBrief => {
  let value = input;
  if (typeof input === "string") {
    const clean = input.trim().replace(/^```(?:json)?\s*\n?/i, "").replace(/\n?```\s*$/, "").trim();
    try { value = JSON.parse(clean); }
    catch (error) { throw new Error(`Brief is not valid JSON: ${error instanceof Error ? error.message : String(error)}`); }
  }
  const result = productionBriefSchema.safeParse(value);
  if (!result.success) throw new Error(result.error.issues.map(issue => `${issue.path.join(".") || "brief"}: ${issue.message}`).join("\n"));
  return result.data;
};
export const productionBriefJsonSchema = () => z.toJSONSchema(productionBriefSchema, { target: "draft-2020-12",io:"input" });

export interface Region { x: number; y: number; width: number; height: number }
export interface LayerKeyframe { frame:number; box:Region }
export interface MediaLayer {
  assetId:string;
  visualSubject?:number;
  placement:Region;
  rotation:number;
  role:"primary"|"context"|"hero";
  surface?:"paper"|"photograph";
  animation?:{keys:LayerKeyframe[];enter:number;fadeIn:number;exit:number;fadeOut:number};
  protectedRegions?:Region[];
}
export interface EditorialGraphic {
  accent?: {wordIndex:number;offsetMs:number;riseMs:number};
  exitMs?:number;
  start:number;end:number;text:string;
  kind:"brand"|"title"|"cover-title"|"subtitle"|"context"|"label"|"emphasis"|"hook"|"rule";
  x:number;y:number;size:number;width:number;
  entrance?:number;
}
export interface StudioAsset {
  mustInclude?:boolean;
  derivation?: {parentId:string; pixels:number[]; edgeSupport:number; sharpness:number; version:string};
  id: string;
  sha256: string;
  originalName: string;
  path: string;
  mediaKind: "image" | "video";
  durationSeconds?: number;
  previewPath?: string;
  context?: string;
  source?: PhotoSource;
}
export interface PhotoIdentityMatch {
  ids: string[];
  version: "photo-identity-v1";
  method: "identical-pixels" | "aligned-pixels";
  coverage: number[];
  correlation: number;
  meanError: number;
  inliers: number;
  span: number[];
}
export interface VisualAnalysis {
  photoIdentity?: PhotoIdentityMatch[];
  derivation?: StudioAsset["derivation"];
  sharedPhotos?: {ids:string[]; inliers:number; span:number[]}[];
  panelCount?: number;
  assetId: string;
  sha256: string;
  version: string;
  semanticVersion?: string;
  width: number;
  height: number;
  sharpness: number;
  faces: Region[];
  textRegions: Region[];
  saliency: Region;
  embedding: number[];
  tags: { label: string; score: number }[];
  beatScores: Record<string, number>;
  subjectScores: Record<string, number>;
  captionScores?:Record<string,number>;
  captionSemanticVersion?:"clip-text-observation-v1";
  regionalVersion?:"semantic-regions-v2";
  depictionScores?: {photograph:number;illustration:number};
  formScores?: Partial<Record<"photograph"|"document"|"diagram"|"map"|"illustration"|"portrait",number>>;
  contextScores?: Record<string,number>;
  settingScores?: Partial<Record<"interior"|"outdoor"|"space"|"underwater"|"aerial",number>>;
  understanding?: {
    version:"florence-observations-v1"; model:string;revision:string;modelSha256:string;implementationSha256:string;device:"cpu";
    runtime?:{transformers:string;sharp:Record<string,string>};
    caption:string;objects:{label:string;region:Region;repeatability:number}[];
    warnings:string[];cached:boolean;elapsedSeconds:number;peakWorkingSetMiB:number;
  };
  presentation?: {version:string;background:[number,number,number];borderUniformity:number;foreground?:Region;retainedContrast?:number;quietAreas?:{region:Region;edgeDensity:number;luminanceStd:number}[]};
  document: boolean;
  inscriptionLines?:string[];
  readableLines?: { text: string; region: Region; method: string }[];
  lineRegions?: Region[];
  regions?: { region:Region; kind:"face"|"text"|"contrast"|"object";label?:string;repeatability?:number; subjectScores:Record<string,number>; faceScore:number }[];
  perceptualHash: string;
  nearDuplicates: string[];
  safeZoom: number;
  warnings: string[];
  cached: boolean;
  elapsedSeconds: number;
}
export interface TimedWord {
  text: string;
  start: number;
  end: number;
  confidence: number;
  timing: "acoustic" | "between-acoustic-anchors" | "provider";
}
export interface StudioNarration {
  path: string;
  duration: number;
  script: string;
  words: TimedWord[];
  alignment: { method: string; coverage: number; warnings: string[] };
  voice: { name: string; id: string; model: string; settings: Record<string, unknown> };
  source: "reused" | "generated";
  sourceProjectId?: string;
}
interface ShotBase {
  id: string;
  beatId: string;
  startFrame: number;
  endFrame: number;
  purpose: NarrativeBeat["purpose"];
  reason: string;
  captionPosition: "top" | "bottom";
}
export interface ImageShot extends ShotBase {
  handoff?: {kind:"type-reveal"|"dissolve"|"continue"|"cut";frames:number;reason:string};
  kind: "image";
  assetId: string;
  visualSubject?: number;
  motion: "still" | "push" | "pull" | "pan";
  startView: Region;
  endView: Region;
  protectedRegions: Region[];
  sourceCrop?: Region;
  detailEvidence?: string;
  composition?: {
    treatment:"document-journey"|"photograph"|"archive-pair"|"hero"|"portrait"|"comparison"|"closing";
    layers:MediaLayer[];
    camera:{frame:number;view:Region}[];
    focus?:{region:Region;fromFrame:number;untilFrame:number;evidence:string};
    transitionIn:number;
    captionClearance:number;
    background?:[number,number,number];
    backgroundMode?:"native"|"directional";
    editorial?:{intent:"establish"|"inspect"|"reveal"|"relate"|"reflect";energy:"quiet"|"measured"|"active";movement:"hold"|"approach"|"release"|"track"|"detail";focalRegion?:Region;alternatives?:{movement:string;score:number;reason:string}[];contextAssetId?:string;contextSubject?:number;revealFrame?:number;revealTreatment?:"layer"|"cut";reason?:string};
  };
}
export interface VideoShot extends ShotBase { kind: "video"; assetId: string; sourceStart: number; }
export interface SlateShot extends ShotBase { kind: "slate"; text: string; }
export type StudioShot = ImageShot | VideoShot | SlateShot;
export interface StudioCaption { start: number; end: number; text: string; position: "top" | "bottom"; emphasis?:string[];treatment?:"narration"|"emphasis"|"closing" }
export type VisualNeed={
  subject:string;
  kind:"archival photograph"|"archival document"|"context photograph"|"map"|"diagram"|"illustration";
  reason:string;
};
export type CoverageLevel="direct"|"supporting"|"uncertain"|"missing";
export type PassageCoverage={
  beatId:string;subject:string;level:CoverageLevel;reason:string;
  repeatedSeconds?:number;intentionalHold?:boolean;need?:VisualNeed;
};
export interface StudioTimeline {
  coverage?:PassageCoverage[];
  version: "1.0";
  fps: number;
  width: number;
  height: number;
  totalFrames: number;
  narrationDuration: number;
  beats: { id: string; start: number; end: number }[];
  shots: StudioShot[];
  captions: StudioCaption[];
  graphics?: {start:number;end:number;eyebrow:string;title:string}[];
  editorialGraphics?:EditorialGraphic[];
  coverGraphics?:EditorialGraphic[];
  opening?:{end:number;coverTime:number;heroAssetId?:string;layout?:"side"|"stacked"|"integrated";mode?:"subject"|"environment"|"archive";reason?:string;captionReplacements?:{start:number;end:number;text:string}[]};
  editorialPlan?:{version:"story-search-v1";decisions:{beatId:string;assetId:string;score:number;reason:string}[]};
  warnings: string[];
}
export interface StudioProject {
  publication?: z.infer<typeof publicationSchema>;
  musicCredit?: string;
  id: string;
  title: string;
  createdAt: string;
  brief: ProductionBrief;
  assets: StudioAsset[];
  status: "draft" | "running" | "ready" | "failed";
  stage: string;
  progress: number;
  error?: string;
  narration?: StudioNarration;
  analysis?: VisualAnalysis[];
  timeline?: StudioTimeline;
  outputUrl?: string;
  visualOutputUrl?: string;
  coverUrl?: string;
  warnings: string[];
  performance?: Record<string, number>;
  runPid?: number;
  submission?: { queuedAt:number; quote:string; credits:number; wasReady:boolean };
}



