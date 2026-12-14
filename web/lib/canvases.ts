import {createHash,randomUUID} from 'node:crypto';
import {db,idPattern,RequestError} from './runs';
import {requireProject} from './projects';
import {findAsset} from './assets';
import {canvasModules,validateCanvasGraph,referenceKey,emptyCanvas,type CanvasKind,type CanvasReference,type CanvasResource,type CanvasGraph} from './canvas-graph';
const uuid=()=>randomUUID().replaceAll('-',''),hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function identifier(value:unknown){if(typeof value!=='string'||!idPattern.test(value))throw new RequestError('画板或版本编号无效');return value;}
function title(value:unknown){if(typeof value!=='string'||!value.trim()||value.length>80||/[\x00-\x1f]/.test(value))throw new RequestError('画板名称须为 1–80 字');return value.trim();}
function findCanvas(id:string){const row=db().prepare('SELECT * FROM canvases WHERE id=? AND deleted_at IS NULL').get(identifier(id));if(!row)throw new RequestError('找不到这份画板',404);return row;}
export function resolveCanvasResource(projectId:string,kind:CanvasKind,ref:CanvasReference):CanvasResource{
 if(ref.kind==='asset'){
  const asset=findAsset(ref.id);if(!asset||asset.kind!==kind||!db().prepare("SELECT 1 FROM project_assets WHERE project_id=? AND asset_id=? UNION ALL SELECT 1 FROM canvas_references r JOIN canvases c ON c.id=r.canvas_id WHERE c.project_id=? AND r.kind='asset' AND r.resource_id=? LIMIT 1").get(projectId,ref.id,projectId,ref.id))throw new RequestError('素材不可用或不属于本项目，请重新关联',409);
  return {reference:ref,title:asset.name,summary:asset.category,href:'/assets?asset='+asset.id,preview_url:'/api/assets/'+asset.id+'/file',media_kind:asset.kind};
 }
 if(ref.kind==='script'||ref.kind==='storyboard'){
  const row=db().prepare("SELECT v.title,v.content,v.created_at FROM script_versions v JOIN script_jobs j ON j.id=v.script_id WHERE v.id=? AND j.id=? AND j.project_id=? AND j.kind=? AND j.state='ready'").get(ref.version_id!,ref.id,projectId,ref.kind);
  if(!row)throw new RequestError('请选择本项目已保存的剧本 / 分镜版本',409);
  return {reference:ref,title:row.title as string,summary:'保存于 '+new Date(Number(row.created_at)).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}),href:(ref.kind==='script'?'/scripts?script=':'/storyboards?board=')+ref.id+'&version='+ref.version_id};
 }
 const row=db().prepare('SELECT title,plan,created_at FROM assembly_drafts WHERE id=? AND project_id=?').get(ref.id,projectId);if(!row)throw new RequestError('组装草稿不属于本项目或已不可用',409);const plan=JSON.parse(row.plan as string);
 return {reference:ref,title:row.title as string,summary:plan.total_seconds.toFixed(2)+' 秒 · '+plan.timeline.shots.length+' 镜',href:'/assemble?draft='+ref.id};
}
export function canvasDetail(id:string,versionId?:string|null){
 const canvas=findCanvas(id),selected=versionId?identifier(versionId):canvas.current_version_id as string|null;
 const version=selected?db().prepare('SELECT id,number,title,graph,created_at FROM canvas_versions WHERE id=? AND canvas_id=?').get(selected,id):null;if(selected&&!version)throw new RequestError('找不到这份画板版本',404);
 const draft=!versionId&&typeof canvas.draft_graph==='string'&&(canvas.draft_base_version_id??null)===(canvas.current_version_id??null)?{title:canvas.draft_title as string,graph:JSON.parse(canvas.draft_graph) as CanvasGraph,updated_at:canvas.draft_updated_at as number}:null;
 const graph=draft?draft.graph:version?JSON.parse(version.graph as string) as CanvasGraph:emptyCanvas(),resources:Record<string,CanvasResource|null>={};
 for(const node of graph.nodes)if(node.data.reference){const ref=node.data.reference;try{resources[referenceKey(ref)]=resolveCanvasResource(canvas.project_id as string,node.kind,ref);}catch(error){if(!(error instanceof RequestError))throw error;resources[referenceKey(ref)]=null;}}
 return {canvas:{id:canvas.id as string,project_id:canvas.project_id as string,title:canvas.title as string,current_version_id:canvas.current_version_id as string|null,updated_at:canvas.updated_at as number},version:version?{id:version.id as string,number:version.number as number,title:version.title as string,created_at:version.created_at as number}:null,draft:draft?{title:draft.title,updated_at:draft.updated_at}:null,graph,resources,versions:db().prepare('SELECT id,number,title,created_at FROM canvas_versions WHERE canvas_id=? ORDER BY number DESC LIMIT 200').all(id)};
}
export function deleteCanvas(id:string){const canvas=findCanvas(id);db().prepare('UPDATE canvases SET deleted_at=? WHERE id=? AND deleted_at IS NULL').run(Date.now(),canvas.id);return {id:canvas.id as string,title:canvas.title as string};}
export function restoreCanvas(id:string){const row=db().prepare('SELECT id FROM canvases WHERE id=? AND deleted_at IS NOT NULL').get(identifier(id));if(!row)throw new RequestError('找不到要恢复的画板',404);db().prepare('UPDATE canvases SET deleted_at=NULL WHERE id=?').run(row.id);return canvasDetail(row.id as string);}
export function listRecentCanvases(){return db().prepare('SELECT c.id,c.title,c.project_id,p.name AS project_name,c.current_version_id,c.updated_at FROM canvases c JOIN projects p ON p.id=c.project_id WHERE c.deleted_at IS NULL ORDER BY c.updated_at DESC,c.id DESC LIMIT 30').all();}
export function saveCanvasDraft(id:string,body:Record<string,unknown>){
 if(!body||typeof body!=='object'||Array.isArray(body))throw new RequestError('画板草稿格式无效');
 const name=title(body.title),base=body.base_version_id===null?null:identifier(body.base_version_id);let graph:CanvasGraph;try{graph=validateCanvasGraph(body.graph);}catch(error){throw new RequestError((error as Error).message);}
 const connection=db();connection.exec('BEGIN IMMEDIATE');
 try{const canvas=findCanvas(id);if((canvas.current_version_id??null)!==base)throw new RequestError('画板已有新版本。请先导出本页草稿，再载入最新版本合并，避免覆盖其他修改。',409);
  const now=Math.max(Date.now(),Number(canvas.updated_at)+1);connection.prepare('UPDATE canvases SET title=?,draft_graph=?,draft_title=?,draft_base_version_id=?,draft_updated_at=?,updated_at=? WHERE id=?').run(name,JSON.stringify(graph),name,base,now,now,id);connection.exec('COMMIT');return {id,title:name,updated_at:now};
 }catch(error){if(connection.isTransaction)connection.exec('ROLLBACK');throw error;}
}
export function listCanvases(projectId:string){requireProject(identifier(projectId));return db().prepare('SELECT id,title,current_version_id,updated_at FROM canvases WHERE project_id=? AND deleted_at IS NULL ORDER BY updated_at DESC,id DESC LIMIT 30').all(projectId);}
export function createCanvas(body:Record<string,unknown>){
 if(!body||typeof body!=='object'||Array.isArray(body))throw new RequestError('画板信息格式无效');
 const project=requireProject(identifier(body.project_id))!,name=title(body.title),key=identifier(body.request_key),digest=hash({project:project.id,title:name}),connection=db();connection.exec('BEGIN IMMEDIATE');
 try{const previous=connection.prepare('SELECT id,request_hash FROM canvases WHERE request_key=?').get(key);if(previous){if(previous.request_hash!==digest)throw new RequestError('提交编号已用于不同的画板',409);connection.exec('COMMIT');return canvasDetail(previous.id as string);}
 const id=uuid();connection.prepare('INSERT INTO canvases (id,project_id,title,created_at,updated_at,request_key,request_hash) VALUES (?,?,?,?,?,?,?)').run(id,project.id,name,Date.now(),Date.now(),key,digest);connection.exec('COMMIT');return canvasDetail(id);}catch(error){if(connection.isTransaction)connection.exec('ROLLBACK');throw error;}
}
export function saveCanvas(id:string,body:Record<string,unknown>,manageTransaction=true){
 if(!body||typeof body!=='object'||Array.isArray(body))throw new RequestError('画板保存格式无效');
 const name=title(body.title),key=identifier(body.request_key),base=body.base_version_id===null?null:identifier(body.base_version_id);let graph:CanvasGraph;try{graph=validateCanvasGraph(body.graph);}catch(error){throw new RequestError((error as Error).message);}
 const digest=hash({title:name,graph,base}),connection=db();if(manageTransaction)connection.exec('BEGIN IMMEDIATE');
 try{const canvas=findCanvas(id),previous=connection.prepare('SELECT id,request_hash FROM canvas_versions WHERE canvas_id=? AND request_key=?').get(id,key);
  if(previous){if(previous.request_hash!==digest)throw new RequestError('本次保存内容已变化，请重新保存',409);if(manageTransaction)connection.exec('COMMIT');return canvasDetail(id,previous.id as string);}
  if(canvas.current_version_id!==base)throw new RequestError('画板已有新版本。请先导出本页草稿，再载入最新版本合并，避免覆盖其他修改。',409);
  const count=Number(connection.prepare('SELECT COUNT(*) AS n FROM canvas_versions WHERE canvas_id=?').get(id)!.n);if(count>=200)throw new RequestError('每份画板最多保存 200 个版本，请新建画板继续');
  const refs=graph.nodes.filter(node=>node.data.reference);for(const node of refs)resolveCanvasResource(canvas.project_id as string,node.kind,node.data.reference!);
  const version=uuid(),now=Math.max(Date.now(),Number(canvas.updated_at)+1);connection.prepare('INSERT INTO canvas_versions (id,canvas_id,number,title,graph,created_at,request_key,request_hash,parent_version_id) VALUES (?,?,?,?,?,?,?,?,?)').run(version,id,count+1,name,JSON.stringify(graph),now,key,digest,base);
  for(const node of refs){const ref=node.data.reference!;connection.prepare('INSERT INTO canvas_references (canvas_id,version_id,node_id,kind,resource_id,resource_version_id) VALUES (?,?,?,?,?,?)').run(id,version,node.id,ref.kind,ref.id,ref.version_id||null);}
  connection.prepare('UPDATE canvases SET title=?,current_version_id=?,updated_at=?,draft_graph=NULL,draft_title=NULL,draft_base_version_id=NULL,draft_updated_at=NULL WHERE id=?').run(name,version,now,id);if(manageTransaction)connection.exec('COMMIT');return canvasDetail(id);
 }catch(error){if(manageTransaction&&connection.isTransaction)connection.exec('ROLLBACK');throw error;}
}
export function canvasResources(query:URLSearchParams){
 const projectId=identifier(query.get('project'));requireProject(projectId);const kind=query.get('kind') as CanvasKind,search=query.get('q')||'',cursor=query.get('before');if(!Object.hasOwn(canvasModules,kind)||['note','review'].includes(kind)||search.length>120||cursor&&!/^\d{1,16}:[a-f0-9]{32}$/.test(cursor))throw new RequestError('画板资源筛选条件无效');
 const args:(string|number)[]=[projectId],filter:string[]=[];let sql:string;
 if(['image','audio','video'].includes(kind)){sql='SELECT a.id,a.name AS title,a.created_at FROM media_assets a JOIN project_assets p ON p.asset_id=a.id WHERE p.project_id=? AND a.deleted_at IS NULL AND a.kind=?';args.push(kind);filter.push('a.name');}
 else if(kind==='assembly'){sql='SELECT id,title,created_at FROM assembly_drafts WHERE project_id=?';filter.push('title');}
 else{sql="SELECT v.id,j.id AS job_id,v.title,v.created_at FROM script_versions v JOIN script_jobs j ON j.id=v.script_id WHERE j.project_id=? AND j.kind=? AND j.state='ready'";args.push(kind);filter.push('v.title');}
 const titleField=filter[0],idField=kind==='assembly'?'id':['script','storyboard'].includes(kind)?'v.id':'a.id',timeField=kind==='assembly'?'created_at':['script','storyboard'].includes(kind)?'v.created_at':'a.created_at';
 if(search){sql+=' AND '+titleField+" LIKE ? ESCAPE '!'";args.push('%'+search.replace(/[!%_]/g,'!$&')+'%');}if(cursor){const [time,after]=cursor.split(':');sql+=' AND ('+timeField+'<? OR ('+timeField+'=? AND '+idField+'<?))';args.push(Number(time),Number(time),after);}
 const rows=db().prepare(sql+' ORDER BY '+timeField+' DESC,'+idField+' DESC LIMIT 25').all(...args),page=rows.slice(0,24),last=page.at(-1);
 return {resources:page.map(row=>resolveCanvasResource(projectId,kind,kind==='assembly'?{kind:'assembly',id:row.id as string}:['script','storyboard'].includes(kind)?{kind:kind as 'script'|'storyboard',id:row.job_id as string,version_id:row.id as string}:{kind:'asset',id:row.id as string})),next_cursor:rows.length>24&&last?last.created_at+':'+last.id:null};
}
