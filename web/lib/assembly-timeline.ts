import type {Timeline} from "./timeline";
const rounded=(value:number)=>Math.round(value*1000000)/1000000;
export function assemblyClipPositions(timeline:Timeline){let frames=0;return timeline.shots.map(shot=>{if(shot.out==null)throw new Error("自动组装须明确每镜出点");const count=Math.floor((shot.out-shot.in)*24+0.000001);if(!Number.isFinite(count)||count<1)throw new Error("每镜至少保留一帧");const result={number:shot.source_shot_number,start:frames/24,duration:count/24};frames+=count;return result;});}
export function realignAssemblyTimeline(previous:Timeline,next:Timeline):Timeline{
  if(JSON.stringify(previous.shots)===JSON.stringify(next.shots))return next;
  const old=assemblyClipPositions(previous),fresh=assemblyClipPositions(next);
  const delta=(number:number|undefined)=>{if(number==null)return 0;const before=old.find(shot=>shot.number===number),after=fresh.find(shot=>shot.number===number);if(!before||!after)throw new Error("镜头来源丢失，请重新排布");return after.start-before.start;};
  return {...next,audio:next.audio.map(track=>({...track,start:rounded(track.start+delta(track.source_shot_number))})),subtitles:next.subtitles.map(caption=>({...caption,start:rounded(caption.start+delta(caption.source_shot_number)),end:rounded(caption.end+delta(caption.source_shot_number))}))};
}
