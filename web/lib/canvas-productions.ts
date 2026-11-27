import {createHash,randomUUID} from 'node:crypto';
import {db,idPattern,RequestError} from './runs';
import {canvasDetail,resolveCanvasResource,saveCanvas} from './canvases';
import {connectionError,referenceKey,type CanvasReference,type CanvasKind,type CanvasResource} from './canvas-graph';
import {productionId,productionRow,currentProductionSource,type CanvasProductionAction} from './canvas-production-links';
const uuid=()=>randomUUID().replaceAll('-',''),hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const productionActions={storyboard:{label:'拆成分镜',target:'storyboard',port:'text'},voice:{label:'制作配音',target:'audio',port:'context'},shot:{label:'制作视频镜头',target:'video',port:'context'}} as const;
type Candidate={key:string;reference:CanvasReference;resource:CanvasResource;job_id:string;binding:{node_id:string;version_id:string}|null};
export function beginCanvasProduction(canvasId:string,body:Record<string,unknown>){
 if(!body||typeof body!=='object'||Array.isArray(body)||!Object.hasOwn(productionActions,String(body.action)))throw new RequestError('请选择支持的制作入口');
 const key=productionId(body.request_key),nodeId=productionId(body.node_id),base=productionId(body.base_version_id),action=body.action as CanvasProductionAction,digest=hash({canvasId,nodeId,base,action}),connection=db();connection.exec('BEGIN IMMEDIATE');
 try{const previous=connection.prepare('SELECT id,request_hash FROM canvas_productions WHERE request_key=?').get(key);if(previous){if(previous.request_hash!==digest)throw new RequestError('入口提交内容已变化，请重新进入',409);connection.exec('COMMIT');return canvasProductionDetail(previous.id as string);}
  const detail=canvasDetail(canvasId);if(detail.canvas.current_version_id!==base)throw new RequestError('画板版本已变化，请先载入最新画板',409);const node=detail.graph.nodes.find(node=>node.id===nodeId),expected=action==='storyboard'?'script':'storyboard';
  if(!node||node.kind!==expected||node.data.reference?.kind!==expected)throw new RequestError('请先关联已保存的'+(expected==='script'?'剧本':'分镜')+'版本',409);
  const resource=resolveCanvasResource(detail.canvas.project_id,node.kind,node.data.reference),id=uuid();connection.prepare('INSERT INTO canvas_productions (id,canvas_id,node_id,project_id,action,source_snapshot,created_at,request_key,request_hash) VALUES (?,?,?,?,?,?,?,?,?)').run(id,canvasId,nodeId,detail.canvas.project_id,action,JSON.stringify(resource),Date.now(),key,digest);connection.exec('COMMIT');return canvasProductionDetail(id);
 }catch(error){if(connection.isTransaction)connection.exec('ROLLBACK');throw error;}
}
function workbenchHref(row:Record<string,unknown>,job?:Record<string,unknown>){
 const source=JSON.parse(row.source_snapshot as string) as CanvasResource,query=new URLSearchParams({project:row.project_id as string,canvas_production:row.id as string});let path:string;
 if(row.action==='storyboard'){path='/storyboards';if(job)query.set('board',job.id as string);else{query.set('script',source.reference.id);query.set('version',source.reference.version_id!);}}
 else if(row.action==='voice'){path='/voices';if(job)query.set('voice',job.id as string);else{query.set('board',source.reference.id);query.set('version',source.reference.version_id!);}}
 else{path='/shots';if(job)query.set('shot',job.id as string);else{query.set('board',source.reference.id);query.set('version',source.reference.version_id!);}}
 return path+'?'+query;
}
export function canvasProductionDetail(id:string){
 const row=productionRow(id),action=row.action as CanvasProductionAction,source=JSON.parse(row.source_snapshot as string) as CanvasResource,candidates:Candidate[]=[];
 const records=db().prepare('SELECT j.id,j.kind,j.state,j.title,j.created_at,j.settings,j.current_version_id FROM canvas_production_jobs p JOIN script_jobs j ON j.id=p.job_id WHERE p.production_id=? ORDER BY j.created_at DESC,j.id DESC LIMIT 100').all(id);
 const labels:Record<string,string>={quoted:'待确认报价',queued:'排队中',generating:'生成中',waiting_remote:'模型生成中',downloading:'正在取回',ready:'已生成',failed:'制作失败',uncertain:'结果待核对',expired:'报价已过期',cancelled:'已取消'};
 const jobs=records.map(job=>{
  const before=candidates.length;
  if(job.state==='ready'){
   if(action==='storyboard')for(const version of db().prepare('SELECT id FROM script_versions WHERE script_id=? ORDER BY created_at DESC,id DESC LIMIT 20').all(job.id as string)){
    const ref:CanvasReference={kind:'storyboard',id:job.id as string,version_id:version.id as string};candidates.push({key:referenceKey(ref),reference:ref,resource:resolveCanvasResource(row.project_id as string,'storyboard',ref),job_id:job.id as string,binding:null});
   }else{
    const table=action==='voice'?'voice_asset_links':'shot_asset_links',column=action==='voice'?'voice_job_id':'shot_job_id';
    const link=db().prepare(`SELECT l.asset_id FROM ${table} l JOIN media_assets a ON a.id=l.asset_id WHERE l.${column}=? AND a.deleted_at IS NULL`).get(job.id as string);
    if(link){const ref:CanvasReference={kind:'asset',id:link.asset_id as string};try{const resource=resolveCanvasResource(row.project_id as string,productionActions[action].target,ref);candidates.push({key:referenceKey(ref),reference:ref,resource,job_id:job.id as string,binding:null});}catch(error){if(!(error instanceof RequestError))throw error;}}
   }
  }
  const count=candidates.length-before,state=job.state as string,expired=state==='quoted'&&Number(job.created_at)<Date.now()-1800000;
  return {id:job.id as string,title:job.title as string,state:expired?'expired':state,label:expired?labels.expired:state==='ready'&&!count?action==='storyboard'?'已生成，待保存版本':'已生成，待收录素材库':labels[state]||'状态待核对',created_at:job.created_at as number,href:workbenchHref(row,job),output_count:count};
 });
 const unique=candidates.filter((candidate,index,all)=>all.findIndex(item=>item.key===candidate.key)===index);for(const candidate of unique){const bound=db().prepare('SELECT node_id,version_id FROM canvas_production_bindings WHERE production_id=? AND resource_key=?').get(id,candidate.key);if(bound)candidate.binding={node_id:bound.node_id as string,version_id:bound.version_id as string};}
 const active=jobs.some(job=>['queued','generating','waiting_remote','downloading'].includes(job.state)),pending=jobs.some(job=>job.state==='quoted'),unbound=unique.filter(item=>!item.binding).length,failed=jobs.filter(job=>['failed','uncertain'].includes(job.state)).length;
 let source_current=true;try{currentProductionSource(row);}catch(error){if(!(error instanceof RequestError))throw error;source_current=false;}
 const state=!source_current?'source_changed':active?'active':unbound?'awaiting_bind':pending?'awaiting_approval':unique.length?'bound':jobs.some(job=>job.state==='ready')?'awaiting_publish':failed?'needs_attention':jobs.length?'ended':'prepared';
 const statusLabels:Record<string,string>={source_changed:'画板来源已变化',active:'制作中',awaiting_bind:'有产物待关联',awaiting_approval:'待确认报价',bound:'产物已关联',awaiting_publish:action==='storyboard'?'待保存分镜版本':'待收录素材库',needs_attention:'需要核对制作结果',ended:'制作已结束',prepared:'等待制作'};
 return {id,canvas_id:row.canvas_id as string,node_id:row.node_id as string,action,label:productionActions[action].label,target_kind:productionActions[action].target,source,created_at:row.created_at as number,source_current,state,status_label:statusLabels[state],job_count:jobs.length,failed_count:failed,unbound_count:unbound,bound_count:unique.length-unbound,href:workbenchHref(row,records[0]),return_href:'/canvas?'+new URLSearchParams({board:row.canvas_id as string,node:row.node_id as string,production:id}),jobs,candidates:unique};
}
export function listCanvasProductions(canvasId:string){canvasDetail(canvasId);const rows=db().prepare("SELECT p.id FROM canvas_productions p WHERE p.canvas_id=? ORDER BY EXISTS(SELECT 1 FROM canvas_production_jobs l JOIN script_jobs j ON j.id=l.job_id WHERE l.production_id=p.id AND j.state IN ('queued','generating','waiting_remote','downloading')) DESC,p.created_at DESC,p.id DESC LIMIT 100").all(canvasId);return rows.map(row=>{const {jobs:_jobs,candidates:_candidates,...summary}=canvasProductionDetail(row.id as string);return summary;});}
export function bindCanvasProduction(id:string,body:Record<string,unknown>){
 if(!body||typeof body!=='object'||Array.isArray(body)||typeof body.candidate_key!=='string'||body.candidate_key.length>160)throw new RequestError('请选择此制作记录的产物');
 const key=productionId(body.request_key),base=productionId(body.base_version_id),targetId=body.target_node_id==null?null:productionId(body.target_node_id),digest=hash({id,candidate:body.candidate_key,base,targetId}),connection=db();connection.exec('BEGIN IMMEDIATE');
 try{
  const previous=connection.prepare('SELECT version_id,node_id,request_hash FROM canvas_production_bindings WHERE request_key=?').get(key);if(previous){if(previous.request_hash!==digest)throw new RequestError('本次关联内容已变化，请刷新后重试',409);const row=productionRow(id);connection.exec('COMMIT');return {detail:canvasDetail(row.canvas_id as string,previous.version_id as string),node_id:previous.node_id as string};}
  const production=canvasProductionDetail(id),candidate=production.candidates.find(item=>item.key===body.candidate_key);if(!candidate)throw new RequestError('产物尚未保存 / 入库，或不属于此次制作',409);
  if(candidate.binding){connection.exec('COMMIT');return {detail:canvasDetail(production.canvas_id,candidate.binding.version_id),node_id:candidate.binding.node_id};}
  currentProductionSource(productionRow(id));const detail=canvasDetail(production.canvas_id);if(detail.canvas.current_version_id!==base)throw new RequestError('画板已有新修改，请载入最新版本后再关联；原产物保留',409);
  const graph=structuredClone(detail.graph),source=graph.nodes.find(node=>node.id===production.node_id)!,definition=productionActions[production.action];let target=targetId?graph.nodes.find(node=>node.id===targetId):null;
  if(targetId&&(!target||target.kind!==definition.target||target.data.reference))throw new RequestError('目标节点不存在、类型不符或已有关联内容，请另选空节点',409);
  if(!target){if(graph.nodes.length>=80)throw new RequestError('画板已达 80 个节点，请选择已有的空节点');target={id:uuid(),kind:definition.target as CanvasKind,position:{x:source.position.x+300,y:source.position.y},data:{label:candidate.resource.title.slice(0,100),note:'',reference:null}};while(graph.nodes.some(node=>Math.abs(node.position.x-target!.position.x)<245&&Math.abs(node.position.y-target!.position.y)<190))target.position.y+=230;graph.nodes.push(target);}
  target.data.reference=candidate.reference;const edge={id:uuid(),source:source.id,target:target.id,sourceHandle:'output',targetHandle:definition.port};const exists=graph.edges.some(item=>item.source===edge.source&&item.target===edge.target&&item.sourceHandle===edge.sourceHandle&&item.targetHandle===edge.targetHandle);if(!exists){const error=connectionError(graph,edge);if(error)throw new RequestError(error,409);graph.edges.push(edge);}
  const saved=saveCanvas(detail.canvas.id,{title:detail.canvas.title,graph,base_version_id:base,request_key:key},false);connection.prepare('INSERT INTO canvas_production_bindings (production_id,resource_key,node_id,version_id,request_key,request_hash,created_at) VALUES (?,?,?,?,?,?,?)').run(id,candidate.key,target.id,saved.version!.id,key,digest,Date.now());connection.exec('COMMIT');return {detail:saved,node_id:target.id};
 }catch(error){if(connection.isTransaction)connection.exec('ROLLBACK');throw error;}
}
