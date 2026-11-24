import {createHash,randomUUID} from "node:crypto";
import {db,idPattern,RequestError} from "./runs";
import {requireProject} from "./projects";
import {createShot,shotDetail,confirmShot,cancelShot} from "./shots";
import type {ShotBatch} from "./shot-types";
const hash=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
function identifier(value:unknown){if(typeof value!=="string"||!idPattern.test(value))throw new RequestError("整组镜头编号无效");return value;}
export function shotBatchDetail(id:string):ShotBatch{
  const batch=db().prepare("SELECT * FROM shot_batches WHERE id=?").get(identifier(id));if(!batch)throw new RequestError("找不到这组镜头",404);
  const jobs=db().prepare("SELECT job_id FROM shot_batch_items WHERE batch_id=? ORDER BY position").all(id).map(item=>shotDetail(item.job_id as string));
  return {id:batch.id as string,project_id:batch.project_id as string,source_board_id:batch.source_board_id as string,source_version_id:batch.source_version_id as string,source_title:batch.source_title as string,created_at:Number(batch.created_at),approved_at:batch.approved_at==null?null:Number(batch.approved_at),jobs,estimated_cents:jobs.reduce((sum,job)=>sum+job.estimated_cents,0)};
}
export function listShotBatches(projectId?:string){
  if(projectId)requireProject(projectId);
  return db().prepare("SELECT id FROM shot_batches"+(projectId?" WHERE project_id=?":"")+" ORDER BY created_at DESC,id DESC LIMIT 30").all(...(projectId?[projectId]:[])).map(item=>shotBatchDetail(item.id as string));
}
export function createShotBatch(body:Record<string,unknown>){
  const project=requireProject(body.project_id,"video");if(!project)throw new RequestError("请选择视频或综合项目");
  identifier(body.source_board_id);identifier(body.source_version_id);identifier(body.connection_id);
  if(!Array.isArray(body.items)||!body.items.length||body.items.length>24)throw new RequestError("每组请选择 1–24 个镜头");
  const seen=new Set<number>();
  const items=body.items.map(item=>{
    if(!item||typeof item!=="object"||Array.isArray(item)||!Number.isSafeInteger(item.shot_number)||seen.has(item.shot_number))throw new RequestError("镜头编号无效或重复");
    seen.add(item.shot_number);
    return {shot_number:item.shot_number,prompt:item.prompt,negative_prompt:item.negative_prompt??"",duration_seconds:item.duration_seconds,estimated_tokens:item.estimated_tokens};
  }).sort((a,b)=>a.shot_number-b.shot_number);
  const common={project_id:project.id,connection_id:body.connection_id,source_board_id:body.source_board_id,source_version_id:body.source_version_id,ratio:body.ratio,resolution:body.resolution,price_cents_per_million_tokens:body.price_cents_per_million_tokens};
  const requestKey=identifier(body.request_key),digest=hash({common,items}),connection=db();connection.exec("BEGIN IMMEDIATE");
  try{
    const previous=connection.prepare("SELECT * FROM shot_batches WHERE request_key=?").get(requestKey);
    if(previous){if(previous.request_hash!==digest)throw new RequestError("所选镜头或参数已变化，请重新获取整组报价",409);connection.exec("COMMIT");return shotBatchDetail(previous.id as string);}
    const id=randomUUID().replaceAll("-",""),now=Date.now();
    connection.prepare("INSERT INTO shot_batches (id,project_id,source_board_id,source_version_id,source_title,request_key,request_hash,created_at) VALUES (?,?,?,?,'',?,?,?)").run(id,project.id,body.source_board_id as string,body.source_version_id as string,requestKey,digest,now);
    for(const [index,item] of items.entries()){
      const job=createShot({...common,...item,request_key:hash(id+":"+index).slice(0,32)});
      connection.prepare("UPDATE script_jobs SET created_at=? WHERE id=?").run(now+index,job.id);
      connection.prepare("INSERT INTO shot_batch_items (batch_id,job_id,position) VALUES (?,?,?)").run(id,job.id,index);
      if(!index)connection.prepare("UPDATE shot_batches SET source_title=? WHERE id=?").run(job.source.title,id);
    }
    connection.exec("COMMIT");return shotBatchDetail(id);
  }catch(error){if(connection.isTransaction)connection.exec("ROLLBACK");throw error;}
}
export function confirmShotBatch(id:string){
  const connection=db();connection.exec("BEGIN IMMEDIATE");
  try{
    const batch=shotBatchDetail(id);
    if(batch.approved_at!=null){connection.exec("COMMIT");return batch;}
    if(batch.jobs.some(job=>job.state!=="quoted"||job.approved_at!=null))throw new RequestError("整组报价已变化、取消或过期，请重新勾选并获取报价",409);
    for(const job of batch.jobs)confirmShot(job.id,id);
    connection.prepare("UPDATE shot_batches SET approved_at=? WHERE id=?").run(Date.now(),id);
    connection.exec("COMMIT");return shotBatchDetail(id);
  }catch(error){if(connection.isTransaction)connection.exec("ROLLBACK");throw error;}
}
export function cancelShotBatch(id:string){
  const connection=db();connection.exec("BEGIN IMMEDIATE");
  try{const batch=shotBatchDetail(id);for(const job of batch.jobs)cancelShot(job.id,id);connection.exec("COMMIT");return shotBatchDetail(id);}
  catch(error){if(connection.isTransaction)connection.exec("ROLLBACK");throw error;}
}
