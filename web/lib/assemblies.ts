import {createHash,randomUUID} from "node:crypto";
import {mkdir,readFile,rename,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {db,dataDir,idPattern,RequestError,findRun,publicRun} from "./runs";
import {requireProject} from "./projects";
import {validateStoryboard} from "./storyboard-content";
import {shotDetail} from "./shots";
import {voiceDetail} from "./voices";
import {findAsset,librarySource,linkSources,type MediaSource} from "./assets";
import {validateTimeline,type Timeline} from "./timeline";
import {assemblyClipPositions} from "./assembly-timeline";
import {resolveFlow} from "./flows";
import {proposeQuote} from "./billing";
import type {AssemblySource,AssemblyPlan,AssemblyAsset,AssemblySelection,AssemblyDraft,AssemblyOptions} from "./assembly-types";
const hash=(value:string|Buffer)=>createHash("sha256").update(value).digest("hex");
function identifier(value:unknown){if(typeof value!=="string"||!idPattern.test(value))throw new RequestError("组装来源编号无效");return value;}
function source(projectId:string,boardId:unknown,versionId:unknown):AssemblySource{
  const job=db().prepare("SELECT * FROM script_jobs WHERE id=? AND project_id=? AND kind='storyboard' AND state='ready'").get(identifier(boardId),projectId);
  const version=db().prepare("SELECT * FROM script_versions WHERE id=? AND script_id=?").get(identifier(versionId),identifier(boardId));
  if(!job||!version)throw new RequestError("请选择本项目已保存的分镜版本",404);
  return {board_id:boardId as string,version_id:versionId as string,title:version.title as string,created_at:Number(version.created_at),sha256:hash(version.content as string),board:validateStoryboard(JSON.parse(version.content as string),JSON.parse(job.settings as string).duration_seconds)};
}
export function assemblyOptions(projectId:string,boardId:string,versionId:string,draftId?:string):AssemblyOptions{
  requireProject(projectId,"video");const saved=source(projectId,boardId,versionId);
  const candidates=(kind:string,number:number,role?:string)=>db().prepare(`SELECT j.id FROM script_jobs j JOIN ${kind==='shot'?'shot_asset_links l ON l.shot_job_id':'voice_asset_links l ON l.voice_job_id'}=j.id JOIN media_assets a ON a.id=l.asset_id WHERE j.kind=? AND j.project_id=? AND j.state='ready' AND a.deleted_at IS NULL AND l.source_board_id=? AND l.source_version_id=? AND l.shot_number=? ${role?'AND l.role=?':''} ORDER BY j.created_at DESC,j.id DESC LIMIT 20`).all(kind,projectId,boardId,versionId,number,...(role?[role]:[]));
  const result={project_id:projectId,source:saved,shots:saved.board.shots.map(shot=>({number:shot.number,videos:candidates('shot',shot.number).map(row=>shotDetail(row.id as string)),narration:candidates('voice',shot.number,'narration').map(row=>voiceDetail(row.id as string)),dialogue:candidates('voice',shot.number,'dialogue').map(row=>voiceDetail(row.id as string))}))};
  if(draftId){const draft=assemblyDetail(draftId);if(draft.project_id!==projectId||draft.source.board_id!==boardId||draft.source.version_id!==versionId)throw new RequestError("草稿与所选来源不匹配",409);for(const choice of draft.selections){const options=result.shots.find(shot=>shot.number===choice.shot_number)!;if(!options.videos.some(job=>job.id===choice.shot_job_id))options.videos.push(shotDetail(choice.shot_job_id));for(const role of ['narration','dialogue'] as const){const id=choice[role+'_voice_id' as 'narration_voice_id'|'dialogue_voice_id'];if(id&&!options[role].some(job=>job.id===id))options[role].push(voiceDetail(id));}}}
  return result;
}
function selectedAsset(assetId:string|null,expectedHash:string,kind:"video"|"audio"){
  if(!assetId)throw new RequestError("所选镜头和配音须先预览 / 试听并保存到素材库",409);
  const asset=findAsset(assetId);if(!asset||asset.kind!==kind||asset.sha256!==expectedHash)throw new RequestError("来源素材不可用或已变化，请重新选择",409);return asset;
}
const rounded=(value:number)=>Math.round(value*1000000)/1000000;
function captions(text:string,start:number,duration:number,number:number):Timeline['subtitles']{
  if(!text.trim())return [];const parts:string[]=[];let current="";for(const character of text){if(current.length+character.length>480){parts.push(current);current="";}current+=character;}if(current)parts.push(current);if(duration<=0)throw new RequestError("镜头 "+number+" 的文字没有剩余字幕时间，请调整时长或配音");
  return parts.map((part,index)=>({start:rounded(start+duration*index/parts.length),end:rounded(start+duration*(index+1)/parts.length),zh:part,en:"",source_shot_number:number}));
}
export function planAssembly(body:Record<string,unknown>):AssemblyPlan{
  const project=requireProject(body.project_id,"video");if(!project)throw new RequestError("请选择视频或综合项目");const saved=source(project.id,body.source_board_id,body.source_version_id);
  if(!Array.isArray(body.selections)||!body.selections.length||body.selections.length>24||typeof body.captions!=="boolean")throw new RequestError("请选择 1–24 个镜头并明确字幕选项");
  if(body.selections.some(item=>!item||typeof item!=="object"||Array.isArray(item)||!Number.isSafeInteger(item.shot_number)))throw new RequestError("镜头选择格式无效");
  const seen=new Set<number>(),assets:AssemblyAsset[]=[],timeline:Timeline={version:1,shots:[],audio:[],subtitles:[]},selections:AssemblySelection[]=[];let cursor=0,totalFrames=0;
  for(const selected of [...body.selections].sort((a,b)=>a.shot_number-b.shot_number)){
    if(!selected||typeof selected!=="object"||!Number.isSafeInteger(selected.shot_number)||seen.has(selected.shot_number))throw new RequestError("镜头选择无效或重复");seen.add(selected.shot_number);
    const boardShot=saved.board.shots.find(shot=>shot.number===selected.shot_number);if(!boardShot)throw new RequestError("所选镜头不在当前分镜版本中");
    const video=shotDetail(identifier(selected.shot_job_id));if(video.state!=="ready"||!video.result||video.project_id!==project.id||video.source.board_id!==saved.board_id||video.source.version_id!==saved.version_id||video.source.shot.number!==boardShot.number||video.source.sha256!==saved.sha256)throw new RequestError("视频与所选分镜版本或镜头不匹配",409);
    const videoAsset=selectedAsset(video.published_asset_id,video.result.preview_sha256,"video");
    const requested=selected.duration_seconds??Math.min(boardShot.duration_seconds,video.result.duration_seconds);
    if(typeof requested!=="number"||!Number.isFinite(requested)||requested<1/24||requested>video.result.duration_seconds+0.001)throw new RequestError("镜头 "+boardShot.number+" 的剪辑时长超出视频范围");
    const length=Math.floor(requested*24+0.000001)/24,number=boardShot.number,file="shot-"+number+"-"+video.id.slice(0,8)+".mp4";
    timeline.shots.push({file,in:0,out:length,keep_audio:false,source_shot_number:number});assets.push({file,asset_id:videoAsset.id,sha256:videoAsset.sha256,bytes:videoAsset.bytes,kind:"video",duration_seconds:video.result.duration_seconds,source_job_id:video.id,shot_number:number});
    const voices=(["narration","dialogue"] as const).map(role=>{
      const id=selected[role+"_voice_id"];if(id==null||id==="")return {role,id:null,text:boardShot[role],duration:0,voice:null};
      const voice=voiceDetail(identifier(id));if(voice.state!=="ready"||!voice.result||voice.project_id!==project.id||voice.source.board_id!==saved.board_id||voice.source.version_id!==saved.version_id||voice.source.shot_number!==number||voice.source.role!==role||voice.source.sha256!==saved.sha256)throw new RequestError("配音与所选分镜版本、镜头或用途不匹配",409);
      selectedAsset(voice.published_asset_id,voice.result.sha256,"audio");return {role,id:voice.id,text:voice.settings.text,duration:voice.result.duration_seconds,voice};
    });
    const fixed=voices.reduce((sum,lane)=>sum+lane.duration,0);if(fixed>length+0.000001)throw new RequestError("镜头 "+number+" 的配音合计 "+fixed.toFixed(2)+" 秒，超过镜头 "+length.toFixed(2)+" 秒；请调整剪辑时长或选择较短配音");
    const remaining=Math.max(0,length-fixed),characters=voices.filter(lane=>!lane.voice).reduce((sum,lane)=>sum+lane.text.length,0);let offset=0;
    for(const lane of voices){const span=lane.voice?lane.duration:characters?remaining*lane.text.length/characters:0;if(lane.voice){const voice=lane.voice,audioAsset=selectedAsset(voice.published_asset_id,voice.result!.sha256,"audio"),audioFile="voice-"+number+"-"+lane.role+"-"+voice.id.slice(0,8)+".wav";assets.push({file:audioFile,asset_id:audioAsset.id,sha256:audioAsset.sha256,bytes:audioAsset.bytes,kind:"audio",duration_seconds:lane.duration,source_job_id:voice.id,shot_number:number,role:lane.role});timeline.audio.push({file:audioFile,start:rounded(cursor+offset),in:0,out:lane.duration,gain_db:0,kind:"voice",source_shot_number:number});}
      if(body.captions)timeline.subtitles.push(...captions(lane.text,cursor+offset,span,number));offset+=span;
    }
    selections.push({shot_number:number,shot_job_id:video.id,narration_voice_id:voices[0].id,dialogue_voice_id:voices[1].id,duration_seconds:length});totalFrames+=Math.round(length*24);cursor=totalFrames/24;
  }
  if(cursor>60.000001||timeline.audio.length>24||timeline.subtitles.length>200)throw new RequestError("本地成片最多 60 秒、24 段配音和 200 条字幕，请减少选择");
  if(assets.reduce((sum,asset)=>sum+asset.bytes,0)>128*1024*1024)throw new RequestError("组装输入素材总量超过 128 MB");
  return {source:saved,selections,timeline,assets,total_seconds:cursor,captions:body.captions};
}
export function checkedAssemblyTimeline(plan:AssemblyPlan,value:unknown):Timeline{
  const raw=validateTimeline(value,plan.assets.map(asset=>({name:asset.file,kind:asset.kind}))),videos=plan.assets.filter(asset=>asset.kind==="video"),audios=plan.assets.filter(asset=>asset.kind==="audio");
  if(raw.shots.length!==videos.length||new Set(raw.shots.map(shot=>shot.file)).size!==videos.length||raw.audio.length!==audios.length||new Set(raw.audio.map(track=>track.file)).size!==audios.length)throw new RequestError("时间线须保留所选镜头和配音；如需增减，请重新选择来源");
  const timeline:Timeline={version:1,shots:raw.shots.map(shot=>{const asset=videos.find(asset=>asset.file===shot.file)!;if(shot.out==null||shot.out>asset.duration_seconds+0.000001)throw new RequestError("镜头出点超出来源视频");return {file:shot.file,in:shot.in,out:shot.out,keep_audio:shot.keep_audio!==false,source_shot_number:asset.shot_number};}),audio:raw.audio.map(track=>{const asset=audios.find(asset=>asset.file===track.file)!;if(track.out==null||track.out>asset.duration_seconds+0.000001||track.kind!=="voice")throw new RequestError("配音出点或用途无效");return {file:track.file,start:track.start,in:track.in,out:track.out,gain_db:track.gain_db,kind:"voice",source_shot_number:asset.shot_number};}),subtitles:raw.subtitles.map(caption=>({start:caption.start,end:caption.end,en:caption.en,zh:caption.zh,...(caption.source_shot_number!=null?{source_shot_number:caption.source_shot_number}:{})}))};
  let positions;try{positions=assemblyClipPositions(timeline);}catch(error){throw new RequestError((error as Error).message);}
  const total=positions.reduce((sum,shot)=>sum+shot.duration,0);if(total>60+0.000001)throw new RequestError("成片不能超过 60 秒");
  for(const track of timeline.audio){const shot=positions.find(shot=>shot.number===track.source_shot_number)!;if(track.start<shot.start-0.000001||track.start+track.out!-track.in>shot.start+shot.duration+0.000001)throw new RequestError("镜头 "+shot.number+" 的配音超出剪辑时段，请调整音频位置或剪点");}
  for(const caption of timeline.subtitles){const shot=caption.source_shot_number==null?null:positions.find(shot=>shot.number===caption.source_shot_number);if(caption.end>total+0.000001||caption.source_shot_number!=null&&(!shot||caption.start<shot.start-0.000001||caption.end>shot.start+shot.duration+0.000001))throw new RequestError("字幕超出所属镜头或成片时长，请调整字幕时间");}
  return timeline;
}
export function assemblyDetail(id:string):AssemblyDraft{
  const row=db().prepare("SELECT * FROM assembly_drafts WHERE id=?").get(identifier(id));if(!row)throw new RequestError("找不到这份组装草稿",404);
  return {...JSON.parse(row.plan as string),id:row.id,project_id:row.project_id,title:row.title,created_at:row.created_at,run_id:row.run_id,parent_draft_id:row.parent_draft_id};
}
export function listAssemblies(projectId?:string,standalone=false){if(projectId)requireProject(projectId);return db().prepare("SELECT d.id,d.project_id,d.title,d.created_at,d.run_id,d.parent_draft_id,i.batch_id,json_extract(d.plan,'$.total_seconds') AS total_seconds,json_array_length(d.plan,'$.timeline.shots') AS shot_count,json_array_length(d.plan,'$.timeline.audio') AS voice_count FROM assembly_drafts d LEFT JOIN batch_items i ON i.run_id=d.run_id"+" WHERE "+(projectId?"d.project_id=? AND ":"")+(standalone?"i.batch_id IS NULL":"1=1")+" ORDER BY d.created_at DESC,d.id DESC LIMIT 30").all(...(projectId?[projectId]:[]));}
export function saveAssembly(body:Record<string,unknown>){
  const key=identifier(body.request_key),base=planAssembly(body),timeline=checkedAssemblyTimeline(base,body.timeline??base.timeline),plan={...base,timeline,total_seconds:assemblyClipPositions(timeline).reduce((sum,shot)=>sum+shot.duration,0)};
  if(typeof body.title!=="string"||!body.title.trim()||body.title.length>80||/[\x00-\x1f]/.test(body.title))throw new RequestError("成片名称须为 1–80 字");const title=body.title.trim();
  const parent=body.parent_draft_id?assemblyDetail(identifier(body.parent_draft_id)):null;if(parent&&(parent.project_id!==body.project_id||parent.source.board_id!==base.source.board_id||parent.source.version_id!==base.source.version_id))throw new RequestError("草稿来源与当前项目或分镜版本不匹配",409);
  const digest=hash(JSON.stringify({project_id:body.project_id,title,plan,parent:parent?.id||null})),connection=db();connection.exec("BEGIN IMMEDIATE");
  try{const previous=connection.prepare("SELECT id,request_hash FROM assembly_drafts WHERE request_key=?").get(key);if(previous){if(previous.request_hash!==digest)throw new RequestError("草稿内容已变化，请重新保存",409);connection.exec("COMMIT");return assemblyDetail(previous.id as string);}const id=randomUUID().replaceAll("-","");connection.prepare("INSERT INTO assembly_drafts (id,project_id,title,source_board_id,source_version_id,plan,created_at,request_key,request_hash,parent_draft_id) VALUES (?,?,?,?,?,?,?,?,?,?)").run(id,body.project_id as string,title,base.source.board_id,base.source.version_id,JSON.stringify(plan),Date.now(),key,digest,parent?.id||null);connection.exec("COMMIT");return assemblyDetail(id);}catch(error){if(connection.isTransaction)connection.exec("ROLLBACK");throw error;}
}
async function atomicWrite(path:string,content:string|Buffer){const temporary=path+"."+randomUUID()+".part";await writeFile(temporary,content);await rename(temporary,path);}
export async function prepareAssembly(draft:AssemblyDraft){
  requireProject(draft.project_id,"video");const timeline=checkedAssemblyTimeline(draft,draft.timeline),sources:MediaSource[]=[];
  for(const asset of draft.assets){selectedAsset(asset.asset_id,asset.sha256,asset.kind);const input=await librarySource(asset.asset_id);if(input.kind!==asset.kind||input.buffer.length!==asset.bytes||hash(input.buffer)!==asset.sha256)throw new RequestError("来源素材文件已变化，无法创建成片",409);sources.push({...input,name:asset.file});}
  return {timeline,sources};
}
export async function createAssemblyRun(id:string){
  const draft=assemblyDetail(id);if(draft.run_id){const existing=findRun(draft.run_id);if(!existing)throw new RequestError("草稿关联的成片记录缺失",409);return publicRun(existing);}
  const {timeline,sources}=await prepareAssembly(draft);
  const runId=hash("assembly:"+id).slice(0,32),folder=join(dataDir,runId,"media");await mkdir(folder,{recursive:true});const files=[];
  for(const [index,source]of sources.entries()){const stored="asset_"+index+"."+source.extension;await atomicWrite(join(folder,stored),source.buffer);files.push({name:source.name,stored,kind:source.kind,sha256:hash(source.buffer)});}
  await atomicWrite(join(folder,"manifest.json"),JSON.stringify({files}));await atomicWrite(join(dataDir,runId,"assembly-source.json"),JSON.stringify({draft_id:draft.id,source:draft.source,selections:draft.selections,assets:draft.assets}));
  const connection=db();connection.exec("BEGIN IMMEDIATE");try{
    const current=assemblyDetail(id);if(current.run_id){connection.exec("COMMIT");return publicRun(findRun(current.run_id)!);}requireProject(draft.project_id,"video");for(const asset of draft.assets)selectedAsset(asset.asset_id,asset.sha256,asset.kind);
    connection.prepare("INSERT INTO runs (id,source_name,state,action,blend,queued_at,history_imported,workflow_kind,project_id) VALUES (?,?,'awaiting_cost_approval','review',0,?,1,'video',?)").run(runId,draft.title,Date.now(),draft.project_id);linkSources(runId,sources);const flow=resolveFlow("ollie_local");proposeQuote(findRun(runId)!,{start:null,end:null,blend:0,reason:"",mode:"local",flow:{...flow,params:{...flow.params,timeline}}},false);
    connection.prepare("UPDATE assembly_drafts SET run_id=? WHERE id=? AND run_id IS NULL").run(runId,id);connection.exec("COMMIT");return publicRun(findRun(runId)!);
  }catch(error){if(connection.isTransaction)connection.exec("ROLLBACK");throw error;}
}
