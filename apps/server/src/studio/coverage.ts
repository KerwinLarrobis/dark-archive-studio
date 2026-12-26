import type {PassageCoverage,ProductionBrief,StudioAsset,StudioTimeline,VisualAnalysis,VisualNeed} from "@dark-archive/shared";
import {storyLink,countedFind,observationTerms,planStoryMedia,rankMedia,wrongPeriod} from "./editorial.js";

const needFor=(subject:string,reason:string):VisualNeed=>{
  const kind=/\b(map|route|border)\b/i.test(subject)?"map":
    /\b(diagram|mechanism|schematic)\b/i.test(subject)?"diagram":
    /\b(illustration|drawing|reconstruction)\b/i.test(subject)?"illustration":
    /\b(document|newspaper|record|letter|report|ledger|note|form)\b/i.test(subject)?"archival document":
    /\b(landscape|street|exterior|valley|location|harbor)\b/i.test(subject)?"context photograph":"archival photograph";
  return {kind,subject,reason};
};

export function reviewCoverage(brief:ProductionBrief,assets:StudioAsset[],records:VisualAnalysis[],timeline?:StudioTimeline):PassageCoverage[]{
  // Before a new voice exists only the primary search can be previewed.
  const steps=timeline?.editorialPlan?.decisions??planStoryMedia(brief,assets,records,brief.beats.map(b=>b.narration.split(/\s+/).length/2.5))?.decisions;
  const rows:PassageCoverage[]=[];
  const seen=new Set<string>();
  let last="",since=0;
  for(const [i,beat] of brief.beats.entries()){
    const time=timeline?.beats[i];
    const shots=timeline?.shots.filter(s=>s.kind!=="slate"&&time&&s.startFrame<Math.round(time.end*timeline.fps)&&s.endFrame>Math.round(time.start*timeline.fps))??[];
    const first=shots[0];
    const id=first&&first.kind!=="slate"?first.assetId:steps?.[i]?.assetId;
    const primary=records.find(r=>r.assetId===id);
    const continuing=Boolean(id&&(id===last||primary?.nearDuplicates.includes(last)));
    if(!continuing)since=time?.start??0;
    last=id??"";
    const hold=beat.pacing==="hold"||beat.composition==="still";
    for(const [j,subject] of beat.visualSubjects.entries()){
      const eligible=rankMedia(brief,i,j,assets,records,[],Boolean(timeline));
      const ranked=eligible.filter(c=>c.match>=.18);
      const event=shots.find(s=>s.kind==="image"&&s.visualSubject===j);
      const support=shots.flatMap(s=>s.kind==="image"&&s.composition?s.composition.layers.filter(l=>l.role==="context"&&
        (l.visualSubject??(s.composition!.editorial?.contextAssetId===l.assetId?s.composition!.editorial?.contextSubject??1:-1))===j).map(l=>l.assetId):[])[0];
      const displayed=j===0?id:event?.kind==="image"?event.assetId:support;
      const selected=ranked.find(c=>c.asset.id===displayed)??(!timeline&&j>0?ranked[0]:undefined);
      const conflict=assets.some(a=>wrongPeriod(brief,beat,j,a));
      const reason=selected?.coverage.reason??(ranked.length?"No distinct view entered during this passage.":eligible.length?"Available views have weak semantic agreement. Review before relying on them.":conflict?"No suitable view remains after checking capture dates.":"No eligible visual match in this collection.");
      const row:PassageCoverage={beatId:beat.id,subject:subject.description,level:selected?.coverage.level??(eligible.length?"uncertain":"missing"),reason};
      if(selected?.asset.source?.kind==="illustration")row.reason="Illustrative material. "+row.reason;
      if(hold)row.intentionalHold=true;
      if(!hold&&row.level==="supporting"&&/\b(map|route|diagram|schematic|ledger|letter|report|document)\b/i.test(row.subject))
        row.need=needFor(row.subject,"Only indirect evidence supports the requested reference.");
      if(!hold&&(row.level==="missing"||row.level==="uncertain"))row.need=needFor(row.subject,reason);
      if(!j&&continuing&&time&&timeline&&!hold&&first?.kind==="image"){
        const entrance=first.composition?.editorial?.revealFrame;
        const until=Math.min(time.end,first.endFrame/timeline.fps,entrance===undefined?Infinity:(first.startFrame+entrance)/timeline.fps);
        const span=until-since;
        const prior=brief.beats[i-1]!;
        const link=storyLink(brief,i);
        const unchanged=prior.visualSubjects[0]!.description===subject.description||
          (link.kind==="continue"&&link.shared.length>=2&&beat.visualSubjects.length===1);
        if(!unchanged&&span>timeline.narrationDuration/brief.beats.length&&row.level!=="direct"){
          row.repeatedSeconds=Math.round(span*10)/10;
          row.need=needFor(row.subject,"The same view carries changing information. A distinct supporting view could clarify this passage.");
          const priorRow=[...rows].reverse().find(r=>r.repeatedSeconds&&r.beatId===prior.id);
          if(priorRow){delete priorRow.repeatedSeconds;if(priorRow.level==="supporting")delete priorRow.need;}
        }
      }
      rows.push(row);
    }
    const find=countedFind(beat);
    if(find&&!seen.has(find.word)){
      seen.add(find.word);
      const supported=assets.some(asset=>{
        const record=records.find(r=>r.assetId===asset.id);
        return record&&asset.source?.kind!=="illustration"&&!wrongPeriod(brief,beat,0,asset)&&observationTerms(asset,record).has(find.word);
      });
      if(!supported){
        const reason="The narration names this find, but supplied descriptions and local observations do not confirm it.";
        rows.push({beatId:beat.id,subject:find.phrase,level:"uncertain",reason,need:needFor(find.phrase,reason)});
      }
    }
  }
  return rows;
}

