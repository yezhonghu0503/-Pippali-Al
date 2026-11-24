import { createHash,randomUUID } from "node:crypto";
import { mkdtemp,mkdir,writeFile,rm } from "node:fs/promises";
import { renameSync } from "node:fs";
import { join } from "node:path";
import { db,dataDir,findRun,idPattern,publicRun,readOptions,RequestError,type Run } from "./runs";
import { librarySource,uploadedSource,sourceIds,saveSource,linkSources,type MediaSource } from "./assets";
import { requireProject } from "./projects";
import { resolveFlow,validateFlow,type FlowDefinition } from "./flows";
import { approveQuote,proposeQuote,type Quote } from "./billing";
import type { Batch,BatchDetail,BatchRound,BatchSummary,BatchTask } from "./batch-types";
const uuid=()=>randomUUID().replaceAll("-","");
const hash=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function findBatch(id:string){if(!idPattern.test(id))throw new RequestError("批次编号无效");const row=db().prepare("SELECT * FROM batches WHERE id=?").get(id);if(!row)throw new RequestError("找不到这个批次",404);return row;}
export function publicBatch(row:Record<string,unknown>):Batch {const {request_key:_key,request_hash:_hash,...values}=row;const assembly_count=Number(db().prepare("SELECT COUNT(*) AS n FROM batch_items i JOIN assembly_drafts d ON d.run_id=i.run_id WHERE i.batch_id=?").get(row.id as string)!.n);return {...values,assembly_count,flow_snapshot:JSON.parse(row.flow_snapshot as string),project_snapshot:row.project_snapshot?JSON.parse(row.project_snapshot as string):null} as Batch;}
export function batchSummary(id:string):BatchSummary {
 const groups=db().prepare("SELECT r.state,COUNT(*) AS count FROM batch_items i JOIN runs r ON r.id=i.run_id WHERE i.batch_id=? GROUP BY r.state").all(id);
 const states=Object.fromEntries(groups.map(row=>[row.state,row.count])) as Record<string,number>;
 const total=Object.values(states).reduce((a,b)=>a+b,0),generated=(states.awaiting_review||0)+(states.approved||0),failed=states.failed||0,cancelled=states.cancelled||0;
 const active=(states.queued||0)+(states.running||0)+(states.waiting_remote||0),pending=states.awaiting_cost_approval||0;
 return {total,states,generated,failed,cancelled,active,pending,ended:generated+failed+cancelled,status:active?"running":pending?"awaiting_cost_approval":failed?"failed":cancelled===total?"cancelled":(states.awaiting_review||0)>0?"awaiting_review":"completed"};
}
export function recordBatchEvent(batchId:string,action:string,detail:Record<string,unknown>){db().prepare("INSERT INTO batch_events (id,batch_id,action,detail,created_at) VALUES (?,?,?,?,?)").run(uuid(),batchId,action,JSON.stringify(detail),Date.now());}
export function canCancel(run:Run,quote:Quote|undefined){return !!quote&&quote.mode==="local"&&quote.estimated_cents===0&&quote.started_at==null&&run.action==="review"&&["awaiting_cost_approval","queued"].includes(run.state)&&["pending","approved"].includes(quote.status);}
export function roundDetail(id:string,batchId:string):BatchRound {
 const row=db().prepare("SELECT id,batch_id,kind,reason,created_at FROM batch_rounds WHERE id=? AND batch_id=?").get(id,batchId);if(!row)throw new RequestError("找不到该批次的报价",404);
 const items=db().prepare(`SELECT q.*,r.source_name,r.state AS current_state,r.quote_id AS current_quote_id FROM batch_round_items i
  JOIN cost_quotes q ON q.id=i.quote_id JOIN runs r ON r.id=i.run_id WHERE i.round_id=? ORDER BY r.id`).all(id);
 let pending=0,approved=0,cancelled=0,voidCount=0,estimated=0;
 for(const item of items){estimated+=Number(item.estimated_cents);if(item.status==="cancelled")cancelled++;else if(item.approved_at!=null)approved++;else if(item.status==="pending"&&item.current_quote_id===item.id&&item.current_state==="awaiting_cost_approval")pending++;else voidCount++;}
 return {...row,total:items.length,pending,approved,cancelled,void:voidCount,estimated_cents:estimated,state:pending?(approved?"partial":"pending"):approved?"approved":cancelled===items.length?"cancelled":"void",
  items:items.map(({current_quote_id,...item})=>({...item,available:item.status==="pending"&&current_quote_id===item.id&&item.current_state==="awaiting_cost_approval"}))} as BatchRound;
}
export function batchRounds(batchId:string,cursor?:string|null){
 if(cursor&&!/^\d{1,16}:[0-9a-f]{32}$/.test(cursor))throw new RequestError("报价页码无效");const args:(string|number)[]=[batchId];let filter="";
 if(cursor){const [time,id]=cursor.split(":");filter="AND (created_at < ? OR (created_at = ? AND id < ?))";args.push(Number(time),Number(time),id);}
 const rows=db().prepare(`SELECT id,created_at FROM batch_rounds WHERE batch_id=? ${filter} ORDER BY created_at DESC,id DESC LIMIT 13`).all(...args);const page=rows.slice(0,12),last=page.at(-1);
 return {rounds:page.map(row=>roundDetail(row.id as string,batchId)),next_round_cursor:rows.length>12&&last?last.created_at+":"+last.id:null};
}
export function batchDetail(id:string):BatchDetail {
 const batch=publicBatch(findBatch(id));
 const items=db().prepare("SELECT r.*,i.position,i.asset_id FROM batch_items i JOIN runs r ON r.id=i.run_id WHERE i.batch_id=? ORDER BY i.position").all(id).map(row=>{
  const run=row as Run&{position:number;asset_id:string};const value=publicRun(run);const quote=value.quote as Quote|undefined;
  return {...value,quote:quote!,project:value.project as BatchTask["project"],position:run.position,asset_id:run.asset_id,can_cancel:canCancel(run,quote),can_retry:run.state==="failed"&&run.action==="review"&&quote?.mode==="local",can_retry_export:run.state==="failed"&&run.action==="approve"&&!!run.revision&&quote?.mode==="local",
   controlled_quote:!!db().prepare("SELECT 1 FROM batch_round_items WHERE quote_id=?").get(run.quote_id)};
 });
 return {batch,summary:batchSummary(id),items:items as BatchTask[],...batchRounds(id),events:db().prepare("SELECT id,action,detail,created_at FROM batch_events WHERE batch_id=? ORDER BY created_at DESC,id DESC LIMIT 40").all(id).map(row=>({...row,detail:JSON.parse(row.detail as string)})) as BatchDetail["events"]};
}
export function addRound(batchId:string,kind:string,reason:string,key:string,fingerprint:string,runs:Run[],flowFor:(run:Run)=>FlowDefinition,paramsFor:(run:Run)=>{start:number|null;end:number|null;blend:number},feedbackFor:(run:Run)=>string|null){
 const id=uuid();db().prepare("INSERT INTO batch_rounds (id,batch_id,kind,reason,created_at,request_key,request_hash) VALUES (?,?,?,?,?,?,?)").run(id,batchId,kind,reason,Date.now(),key,fingerprint);
 for(const run of runs){const params=paramsFor(run);proposeQuote(run,{...params,reason,mode:"local",rerunFrom:"auto",flow:flowFor(run),feedbackId:feedbackFor(run)},false);
  db().prepare("INSERT INTO batch_round_items (round_id,run_id,quote_id,project_id) VALUES (?,?,?,?)").run(id,run.id,findRun(run.id)!.quote_id,run.project_id);}
 return id;
}
export async function createBatch(form:FormData){
 const name=String(form.get("name")||"").trim(),requestKey=form.get("request_key");
 if(!name||name.length>80||typeof requestKey!=="string"||!idPattern.test(requestKey))throw new RequestError("请填写批次名称，最多80字");
 const selected=validateFlow(resolveFlow(form.get("template_id")));if((selected.kind||"game_frames")!=="game_frames"||selected.params.billing_mode!=="local"||form.get("billing_mode")&&form.get("billing_mode")!=="local")throw new RequestError("批处理只支持游戏帧本地零元模板");
 const params=readOptions({...selected.params,...Object.fromEntries(form)});const flow={...selected,params:{...selected.params,in_frame:params.start,out_frame:params.end,blend:params.blend,billing_mode:"local"}};
 const project=requireProject(form.get("project_id"));const uploads=form.getAll("videos"),ids=sourceIds(form,"asset_ids");if(uploads.length+ids.length<1||uploads.length+ids.length>24)throw new RequestError("每批请选择1–24个MP4视频");
 const sources:MediaSource[]=[];let bytes=0;
 for(const entry of [...uploads.map(file=>({file})),...ids.map(id=>({id}))]){const source="file"in entry?await uploadedSource(entry.file):await librarySource(entry.id);if(source.kind!=="video")throw new RequestError("游戏帧批处理只接收MP4视频");bytes+=source.buffer.length;if(bytes>128*1024*1024)throw new RequestError("每批素材不能超过128 MB",413);sources.push(source);}
 const fingerprint=hash({name,project_id:project?.id||null,flow,sources:sources.map(source=>({name:source.name,sha256:createHash("sha256").update(source.buffer).digest("hex")}))});
 let existing=db().prepare("SELECT id,request_hash FROM batches WHERE request_key=?").get(requestKey);if(existing){if(existing.request_hash!==fingerprint)throw new RequestError("提交内容已变化，请重新获取批次报价",409);return {id:existing.id as string};}
 requireProject(project?.id,"game_frames");for(const source of sources)await saveSource(source);
 const id=uuid(),runIds=sources.map(()=>uuid());const staging=await mkdtemp(join(dataDir,".batch-create-"));const moved:string[]=[];let committed=false;
 try{
  for(let index=0;index<sources.length;index++){const dir=join(staging,runIds[index],"原始视频");await mkdir(dir,{recursive:true});await writeFile(join(dir,"source.mp4"),sources[index].buffer);}
  const connection=db();connection.exec("BEGIN IMMEDIATE");try{
   existing=connection.prepare("SELECT id,request_hash FROM batches WHERE request_key=?").get(requestKey);if(existing){if(existing.request_hash!==fingerprint)throw new RequestError("提交内容已变化，请重新获取批次报价",409);connection.exec("COMMIT");return {id:existing.id as string};}
   const currentProject=requireProject(project?.id,"game_frames"),now=Date.now();
   connection.prepare("INSERT INTO batches (id,name,project_id,project_snapshot,flow_snapshot,created_at,item_count,request_key,request_hash) VALUES (?,?,?,?,?,?,?,?,?)").run(id,name,currentProject?.id||null,currentProject?JSON.stringify({id:currentProject.id,name:currentProject.name,kind:currentProject.kind}):null,JSON.stringify(flow),now,sources.length,requestKey,fingerprint);
   for(let i=0;i<sources.length;i++){renameSync(join(staging,runIds[i]),join(dataDir,runIds[i]));moved.push(runIds[i]);
    connection.prepare("INSERT INTO runs (id,source_name,state,action,blend,queued_at,history_imported,workflow_kind,project_id) VALUES (?,?,'awaiting_cost_approval','review',?,?,1,'game_frames',?)").run(runIds[i],sources[i].name,params.blend,now,currentProject?.id||null);
    linkSources(runIds[i],[sources[i]]);connection.prepare("INSERT INTO batch_items (batch_id,run_id,position,asset_id,source_name) VALUES (?,?,?,?,?)").run(id,runIds[i],i+1,sources[i].assetId!,sources[i].name);}
   addRound(id,"initial","",requestKey,fingerprint,runIds.map(run=>findRun(run)!),()=>flow,()=>params,()=>null);recordBatchEvent(id,"created",{count:sources.length});
   connection.exec("COMMIT");committed=true;return {id};
  }catch(error){connection.exec("ROLLBACK");throw error;}
 }finally{await rm(staging,{recursive:true,force:true});if(!committed)for(const run of moved)await rm(join(dataDir,run),{recursive:true,force:true});}
}
export function confirmRound(batchId:string,roundId:unknown){const batch=publicBatch(findBatch(batchId));if(typeof roundId!=="string"||!idPattern.test(roundId))throw new RequestError("批次报价编号无效");const connection=db();connection.exec("BEGIN IMMEDIATE");let confirmed=0;
 try{roundDetail(roundId,batchId);const items=connection.prepare("SELECT * FROM batch_round_items WHERE round_id=?").all(roundId);
  for(const item of items){const run=findRun(item.run_id as string)!;const quote=connection.prepare("SELECT * FROM cost_quotes WHERE id=?").get(item.quote_id) as Quote;
   if(quote.status==="cancelled"||quote.status==="superseded"||quote.approved_at!=null)continue;
   if(run.quote_id!==quote.id)continue;
   if(run.project_id!==item.project_id)throw new RequestError("任务项目归属已变化，请在单项工作台确认或取消该任务",409);
   if(quote.mode!=="local"||quote.estimated_cents!==0||run.workflow_kind!==(batch.flow_snapshot.kind||"game_frames")||run.input_kind!=="video")throw new RequestError("批次只允许确认类型匹配的本地零元任务",409);
   approveQuote(run,quote.id,false);connection.prepare("UPDATE cost_quotes SET approved_by='批次统一确认' WHERE id=?").run(quote.id);confirmed++;}
  if(confirmed)recordBatchEvent(batchId,"confirmed",{round_id:roundId,count:confirmed});connection.exec("COMMIT");return {confirmed};
 }catch(error){connection.exec("ROLLBACK");throw error;}
}
function selectedItems(batchId:string,value:unknown,withQuote=false){if(!Array.isArray(value)||!value.length||value.length>24)throw new RequestError("请选择1–24个批次任务");
 const items=value.map(item=>withQuote?item:{run_id:item});if(items.some(item=>!item||typeof item.run_id!=="string"||!idPattern.test(item.run_id)||withQuote&&(typeof item.quote_id!=="string"||!idPattern.test(item.quote_id)))||new Set(items.map(item=>item.run_id)).size!==items.length)throw new RequestError("批次任务选择无效");
 for(const item of items)if(!db().prepare("SELECT 1 FROM batch_items WHERE batch_id=? AND run_id=?").get(batchId,item.run_id))throw new RequestError("所选任务不属于此批次",404);return items as {run_id:string;quote_id:string;timeline?:unknown}[];
}
export function cancelItems(batchId:string,value:unknown){findBatch(batchId);const items=selectedItems(batchId,value);const connection=db();connection.exec("BEGIN IMMEDIATE");const cancelled:string[]=[],skipped:{run_id:string;state:string}[]=[];let already=0;
 try{for(const item of items){const run=findRun(item.run_id)!;if(run.state==="cancelled"){already++;continue;}const quote=run.quote_id?connection.prepare("SELECT * FROM cost_quotes WHERE id=?").get(run.quote_id) as Quote:undefined;
   if(!canCancel(run,quote)){skipped.push({run_id:run.id,state:run.state});continue;}
   connection.prepare("UPDATE cost_quotes SET status='cancelled',finished_at=?,actual_cents=0 WHERE id=?").run(Date.now(),quote!.id);
   connection.prepare("UPDATE runs SET state='cancelled',error=NULL WHERE id=?").run(run.id);cancelled.push(run.id);}
  if(cancelled.length)recordBatchEvent(batchId,"cancelled",{run_ids:cancelled,count:cancelled.length});connection.exec("COMMIT");return {cancelled:cancelled.length,already,skipped};
 }catch(error){connection.exec("ROLLBACK");throw error;}
}
export function retryFailed(batchId:string,value:unknown){const batch=publicBatch(findBatch(batchId));const body=value as {items:unknown;params?:Record<string,unknown>;reason?:string;request_key:string};const items=selectedItems(batchId,body?.items,true);
 if(!body||typeof body.request_key!=="string"||!idPattern.test(body.request_key)||typeof body.reason!=="string"||body.reason.length>500)throw new RequestError("请填写重试原因，最多500字");const reason=body.reason.trim()||"批次失败重试";
 if(body.params!=null&&(typeof body.params!=="object"||Array.isArray(body.params)))throw new RequestError("重试参数无效");
 if(batch.flow_snapshot.kind==="video"&&body.params!=null)throw new RequestError("视频批次请调整时间线，无需设置帧参数");
 const params=body.params==null?null:readOptions(body.params);const fingerprint=hash({kind:"retry",items:[...items].sort((a,b)=>a.run_id.localeCompare(b.run_id)),params,reason});const connection=db();connection.exec("BEGIN IMMEDIATE");
 try{const existing=connection.prepare("SELECT id,request_hash FROM batch_rounds WHERE batch_id=? AND request_key=?").get(batchId,body.request_key);if(existing){if(existing.request_hash!==fingerprint)throw new RequestError("重试内容已变化，请刷新后重新报价",409);connection.exec("COMMIT");return {round_id:existing.id as string};}
  const runs=items.map(item=>{const run=findRun(item.run_id)!;const quote=run.quote_id?connection.prepare("SELECT * FROM cost_quotes WHERE id=?").get(run.quote_id) as Quote:undefined;
   if(run.state!=="failed"||run.action!=="review"||run.quote_id!==item.quote_id||quote?.mode!=="local"||run.workflow_kind!==(batch.flow_snapshot.kind||"game_frames")||run.input_kind!=="video")throw new RequestError("失败任务状态或报价已变化，请刷新批次后重试",409);return run;});
  const round=addRound(batchId,"retry",reason,body.request_key,fingerprint,runs,run=>{const flow=validateFlow(JSON.parse(run.flow_snapshot!));const item=items.find(item=>item.run_id===run.id)!;if(run.workflow_kind==="video"&&item.timeline!=null)return validateFlow({...flow,params:{...flow.params,timeline:item.timeline}});if(run.workflow_kind!=="video"&&item.timeline!=null)throw new RequestError("游戏帧任务不接受视频时间线");return flow;},run=>params||{start:run.in_frame,end:run.out_frame,blend:run.blend},run=>{const quote=connection.prepare("SELECT feedback_id FROM cost_quotes WHERE id=?").get(run.quote_id)!;return quote.feedback_id as string|null;});recordBatchEvent(batchId,"retry_quoted",{round_id:round,count:runs.length});connection.exec("COMMIT");return {round_id:round};
 }catch(error){connection.exec("ROLLBACK");throw error;}
}
export function retryExport(batchId:string,runId:unknown){findBatch(batchId);const items=selectedItems(batchId,[runId]);const connection=db();connection.exec("BEGIN IMMEDIATE");
 try{const run=findRun(items[0].run_id)!;if(run.action==="approve"&&["queued","running","approved"].includes(run.state)){connection.exec("COMMIT");return {queued:false};}
  const quote=connection.prepare("SELECT mode FROM cost_quotes WHERE id=?").get(run.quote_id);
  if(run.state!=="failed"||run.action!=="approve"||!run.revision||quote?.mode!=="local")throw new RequestError("没有可重试的本地导出任务",409);
  connection.prepare("UPDATE runs SET state='queued',error=NULL,queued_at=? WHERE id=?").run(Date.now(),run.id);recordBatchEvent(batchId,"retry_export",{run_id:run.id,revision:run.revision});connection.exec("COMMIT");return {queued:true};
 }catch(error){connection.exec("ROLLBACK");throw error;}
}
