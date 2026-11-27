import {linkCanvasProduction,productionHashPart} from "./canvas-production-links";
import {createHash,randomUUID} from "node:crypto";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {dataDir,db,idPattern,RequestError} from "./runs";
import {getConnection} from "./connections";
import {requireProject,linkProjectAssets} from "./projects";
import {bufferedSource,saveSource,findAsset,publicAsset} from "./assets";
import {validateStoryboard} from "./storyboard-content";
import type {ShotJob,ShotSettings,ShotSource} from "./shot-types";

const uuid=()=>randomUUID().replaceAll("-","");
const hash=(value:string|Buffer)=>createHash("sha256").update(value).digest("hex");
function identifier(value:unknown){if(typeof value!=="string"||!idPattern.test(value))throw new RequestError("镜头记录编号无效");return value;}
function text(value:unknown,label:string,max:number,optional=false){if(typeof value!=="string"||(!optional&&!value.trim())||value.length>max||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value))throw new RequestError(label+"为空或超出长度限制");return value.trim();}
function sourceVersion(projectId:string,boardId:unknown,versionId:unknown){
  const board=db().prepare("SELECT * FROM script_jobs WHERE id=? AND kind='storyboard' AND project_id=? AND state='ready'").get(identifier(boardId),projectId);
  const version=db().prepare("SELECT * FROM script_versions WHERE id=? AND script_id=?").get(identifier(versionId),identifier(boardId));
  if(!board||!version)throw new RequestError("请选择本项目已保存的分镜版本",404);
  return {board,version,content:validateStoryboard(JSON.parse(version.content as string),JSON.parse(board.settings as string).duration_seconds),sha256:hash(version.content as string)};
}
function recover(){db().prepare("UPDATE script_jobs SET state='expired' WHERE kind='shot' AND state='quoted' AND created_at<?").run(Date.now()-1800000);}
function row(id:string){const found=db().prepare("SELECT * FROM script_jobs WHERE id=? AND kind='shot'").get(identifier(id));if(!found)throw new RequestError("找不到这次镜头制作",404);return found;}
function publicShot(value:Record<string,unknown>):ShotJob{
  const remote=db().prepare("SELECT remote_id,remote_status FROM shot_remote_tasks WHERE job_id=?").get(value.id as string);
  return {kind:"shot",batch_id:db().prepare("SELECT batch_id FROM shot_batch_items WHERE job_id=?").get(value.id as string)?.batch_id||null,id:value.id,project_id:value.project_id,connection_id:value.connection_id,service_name:value.service_name,model:value.model,
    settings:JSON.parse(value.settings as string),source:JSON.parse(value.source_snapshot as string),state:value.state,input_budget:value.input_budget,
    estimated_cents:value.estimated_cents,usage_estimated_cents:value.usage_estimated_cents,prompt_tokens:null,completion_tokens:value.completion_tokens,
    actual_cents:value.actual_cents,settlement_note:value.settlement_note,created_at:value.created_at,approved_at:value.approved_at,submitted_at:value.submitted_at,
    finished_at:value.finished_at,current_version_id:null,error:value.error,title:value.title,result:value.result_json?JSON.parse(value.result_json as string):null,
    remote_id:remote?.remote_id||null,remote_status:remote?.remote_status||"",published_asset_id:db().prepare("SELECT asset_id FROM shot_asset_links WHERE shot_job_id=?").get(value.id as string)?.asset_id||null} as ShotJob;
}
export function shotDetail(id:string){recover();return publicShot(row(id));}
export function shotPath(id:string,preview=false){return join(dataDir,"shots",identifier(id)+(preview?".preview.mp4":".mp4"));}
export function listShots(projectId?:string,boardId?:string,versionId?:string){
  recover();if(projectId)requireProject(projectId);const clauses=["kind='shot'"];const args:string[]=[];
  if(projectId){clauses.push("project_id=?");args.push(projectId);}if(boardId){clauses.push("json_extract(source_snapshot,'$.board_id')=?");args.push(identifier(boardId));}
  if(versionId){clauses.push("json_extract(source_snapshot,'$.version_id')=?");args.push(identifier(versionId));}
  return db().prepare("SELECT * FROM script_jobs WHERE "+clauses.join(" AND ")+" ORDER BY created_at DESC,id DESC LIMIT 100").all(...args).map(publicShot);
}
export function createShot(body:Record<string,unknown>){
  const project=requireProject(body.project_id,"video");if(!project)throw new RequestError("请选择视频或综合项目");
  const service=getConnection(body.connection_id);if(!service||service.kind!=="ark_video"||!service.enabled||service.check_status!=="ok")throw new RequestError("请选择启用且测试通过的方舟视频连接");
  const source=sourceVersion(project.id,body.source_board_id,body.source_version_id);
  const shot=source.content.shots.find(shot=>shot.number===body.shot_number);if(!shot)throw new RequestError("来源分镜中没有这个镜头");
  if(!Number.isSafeInteger(body.duration_seconds)||Number(body.duration_seconds)<4||Number(body.duration_seconds)>12)throw new RequestError("生成时长须为 4–12 整秒，模型还须支持所选时长");
  if(!["16:9","9:16","1:1"].includes(String(body.ratio))||!["480p","720p"].includes(String(body.resolution)))throw new RequestError("请选择支持的画幅和分辨率");
  if(!Number.isSafeInteger(body.price_cents_per_million_tokens)||Number(body.price_cents_per_million_tokens)<0||Number(body.price_cents_per_million_tokens)>1000000)throw new RequestError("请明确填写每百万输出 token 单价，最多 10000 元");
  if(!Number.isSafeInteger(body.estimated_tokens)||Number(body.estimated_tokens)<1000||Number(body.estimated_tokens)>50000000)throw new RequestError("预计输出用量须为 1000–50000000 token");
  const parent=body.parent_shot_id?shotDetail(identifier(body.parent_shot_id)):null;
  if(parent&&(parent.project_id!==project.id||parent.source.board_id!==body.source_board_id||parent.source.version_id!==body.source_version_id||parent.source.shot.number!==shot.number))throw new RequestError("重做来源与所选镜头不匹配");
  const settings:ShotSettings={project_id:project.id,connection_id:service.id,topic:"镜头 "+shot.number+" · "+shot.scene,prompt:text(body.prompt,"生成提示词",4000),negative_prompt:text(body.negative_prompt??"","避开内容",1000,true),duration_seconds:Number(body.duration_seconds),ratio:body.ratio as ShotSettings["ratio"],resolution:body.resolution as ShotSettings["resolution"],estimated_tokens:Number(body.estimated_tokens),price_cents_per_million_tokens:Number(body.price_cents_per_million_tokens),parent_shot_id:parent?.id||null};
  const snapshot:ShotSource={board_id:source.board.id as string,version_id:source.version.id as string,title:source.version.title as string,created_at:Number(source.version.created_at),sha256:source.sha256,shot};
  const request={model:service.model,content:[{type:"text",text:settings.prompt+(settings.negative_prompt?"\n避免出现："+settings.negative_prompt:"")}],duration:settings.duration_seconds,ratio:settings.ratio,resolution:settings.resolution};
  const requestKey=identifier(body.request_key),digest=hash(JSON.stringify({settings,snapshot,...productionHashPart(body.canvas_production_id)}));
  const connection=db(),ownsTransaction=!connection.isTransaction;if(ownsTransaction)connection.exec("BEGIN IMMEDIATE");
  try{
    const previous=connection.prepare("SELECT * FROM script_jobs WHERE request_key=?").get(requestKey);
    if(previous){if(previous.kind!=="shot"||previous.request_hash!==digest)throw new RequestError("镜头参数已变化，请重新获取报价",409);if(ownsTransaction)connection.exec("COMMIT");return shotDetail(previous.id as string);}
    const id=uuid();connection.prepare(`INSERT INTO script_jobs (id,project_id,connection_id,connection_version,service_name,model,settings,request_json,request_key,request_hash,state,input_budget,estimated_cents,created_at,kind,source_snapshot,title)
      VALUES (?,?,?,?,?,?,?,?,?,?,'quoted',?,?,?,'shot',?,?)`).run(id,project.id,service.id,service.updated_at,service.name,service.model,JSON.stringify(settings),JSON.stringify(request),requestKey,digest,settings.estimated_tokens,Math.ceil(settings.estimated_tokens*settings.price_cents_per_million_tokens/1000000),Date.now(),JSON.stringify(snapshot),settings.topic);
    linkCanvasProduction(body.canvas_production_id,project.id,"shot",{kind:"storyboard",id:body.source_board_id as string,version_id:body.source_version_id as string},id);
    if(ownsTransaction)connection.exec("COMMIT");return shotDetail(id);
  }catch(error){if(ownsTransaction&&connection.isTransaction)connection.exec("ROLLBACK");throw error;}
}
export function confirmShot(id:string,batchId?:string){
  recover();const connection=db(),ownsTransaction=!connection.isTransaction;if(ownsTransaction)connection.exec("BEGIN IMMEDIATE");
  try{
    const job=shotDetail(id);if(job.approved_at!=null){if(ownsTransaction)connection.exec("COMMIT");return job;}
    if(job.batch_id&&job.batch_id!==batchId)throw new RequestError("该镜头属于整组报价，请在整组工作台统一确认",409);
    if(job.state!=="quoted")throw new RequestError("报价已失效，请重新获取报价",409);
    requireProject(job.project_id,"video");const current=row(id),service=getConnection(job.connection_id);
    if(!service||service.kind!=="ark_video"||!service.enabled||service.check_status!=="ok"||service.updated_at!==current.connection_version)throw new RequestError("视频服务已变化，请检查后重新报价",409);
    if(sourceVersion(job.project_id,job.source.board_id,job.source.version_id).sha256!==job.source.sha256)throw new RequestError("来源分镜已变化，请重新报价",409);
    const privateService=connection.prepare("SELECT encrypted_config FROM connections WHERE id=?").get(service.id)!;
    connection.prepare("INSERT INTO shot_remote_tasks (job_id,connection_id,base_url,encrypted_config) VALUES (?,?,?,?)").run(id,service.id,service.base_url,privateService.encrypted_config as string);
    connection.prepare("UPDATE script_jobs SET state='queued',approved_at=? WHERE id=? AND state='quoted'").run(Date.now(),id);
    if(ownsTransaction)connection.exec("COMMIT");return shotDetail(id);
  }catch(error){if(ownsTransaction&&connection.isTransaction)connection.exec("ROLLBACK");throw error;}
}
export function cancelShot(id:string,batchId?:string){const job=shotDetail(id);if(job.batch_id&&!job.approved_at&&job.batch_id!==batchId)throw new RequestError("请在整组工作台取消尚未确认的镜头报价",409);db().prepare("UPDATE script_jobs SET state='cancelled',actual_cents=0,finished_at=?,error='已取消，未提交视频服务' WHERE id=? AND kind='shot' AND state IN ('quoted','queued') AND submitted_at IS NULL").run(Date.now(),job.id);return shotDetail(id);}
export function queryShot(id:string,remoteId?:unknown){
  const connection=db();connection.exec("BEGIN IMMEDIATE");
  try{
    const job=shotDetail(id),remote=connection.prepare("SELECT * FROM shot_remote_tasks WHERE job_id=?").get(id);
    if(!job.approved_at||!job.submitted_at||!remote||!["uncertain","waiting_remote"].includes(job.state))throw new RequestError("当前记录无需取回；此操作只查询已提交的任务",409);
    const target=remote.remote_id||remoteId;
    if(typeof target!=="string"||!/^cgt-[a-zA-Z0-9_-]{1,156}$/.test(target))throw new RequestError("请填写以 cgt- 开头的方舟视频任务 ID");
    if(remote.remote_id&&remoteId&&remoteId!==remote.remote_id)throw new RequestError("已绑定的供应商任务 ID 不能替换",409);
    if(connection.prepare("SELECT 1 FROM shot_remote_tasks WHERE connection_id=? AND remote_id=? AND job_id!=?").get(job.connection_id,target,id))throw new RequestError("该供应商任务已绑定其他镜头制作",409);
    connection.prepare("UPDATE shot_remote_tasks SET remote_id=?,next_poll_at=0,query_failures=0 WHERE job_id=?").run(target,id);
    connection.prepare("UPDATE script_jobs SET state='waiting_remote',error=NULL,finished_at=NULL WHERE id=?").run(id);
    connection.exec("COMMIT");return shotDetail(id);
  }catch(error){if(connection.isTransaction)connection.exec("ROLLBACK");throw error;}
}
export async function publishShot(id:string){
  const job=shotDetail(id);if(job.state!=="ready"||!job.result)throw new RequestError("镜头完成并预览后才能保存到素材库",409);
  requireProject(job.project_id,"video");const content=await readFile(shotPath(id,true));
  if(content.length!==job.result.preview_bytes||hash(content)!==job.result.preview_sha256)throw new RequestError("镜头文件校验失败，请检查本地文件",409);
  const assetId=await saveSource(bufferedSource("镜头-"+job.source.shot.number+"-"+id.slice(0,8)+".mp4",content),{category:"AI 镜头",tags:["镜头 "+job.source.shot.number,"AI 生成"]});
  const connection=db();connection.exec("BEGIN IMMEDIATE");try{
    linkProjectAssets(job.project_id,[assetId]);connection.prepare("INSERT OR IGNORE INTO shot_asset_links (shot_job_id,asset_id,project_id,source_board_id,source_version_id,shot_number,created_at) VALUES (?,?,?,?,?,?,?)").run(id,assetId,job.project_id,job.source.board_id,job.source.version_id,job.source.shot.number,Date.now());
    connection.exec("COMMIT");return {shot:shotDetail(id),asset:publicAsset(findAsset(assetId)!)};
  }catch(error){if(connection.isTransaction)connection.exec("ROLLBACK");throw error;}
}
