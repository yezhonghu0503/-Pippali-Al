import {createHash,randomUUID,timingSafeEqual} from "node:crypto";
import {mkdtemp,mkdir,writeFile,rm} from "node:fs/promises";
import {renameSync} from "node:fs";
import {join} from "node:path";
import {db,dataDir,idPattern,RequestError} from "./runs";
import {bufferedSource,metadata,findAsset,publicAsset,assetCounts} from "./assets";
import {requireProject,linkProjectAssets} from "./projects";
const uuid=()=>randomUUID().replaceAll("-","");
const hash=(value:string|Buffer)=>createHash("sha256").update(value).digest("hex");
export function authorizeMcp(request:Request){
  const token=process.env.PIPPALI_MCP_TOKEN;
  if(!token||token.length<32)throw new RequestError("MCP 接入尚未启用，请运行本地初始化命令",503);
  const candidate=request.headers.get("authorization")||"",expected="Bearer "+token;
  if(Buffer.byteLength(candidate)!==Buffer.byteLength(expected)||!timingSafeEqual(Buffer.from(candidate),Buffer.from(expected)))throw new RequestError("MCP 接入凭据无效",401);
  const origin=request.headers.get("origin");if(origin&&origin!==new URL(request.url).origin)throw new RequestError("不接受跨站 MCP 请求",403);
}
export async function mcpBody(request:Request){
  const limit=45*1024*1024,length=Number(request.headers.get("content-length"));if(length>limit)throw new RequestError("导入请求过大",413);
  if(!request.body)throw new RequestError("缺少导入内容");const reader=request.body.getReader(),parts:Uint8Array[]=[];let size=0;
  try{while(true){const result=await reader.read();if(result.done)break;size+=result.value.length;if(size>limit)throw new RequestError("导入请求过大",413);parts.push(result.value);}}finally{await reader.cancel().catch(()=>{});}
  let body;try{body=JSON.parse(Buffer.concat(parts).toString("utf8"));}catch{throw new RequestError("请求须为 JSON");}
  if(!body||typeof body!=="object"||Array.isArray(body))throw new RequestError("导入格式无效");return body as Record<string,unknown>;
}
export function importReceipt(id:string){
  if(!idPattern.test(id))throw new RequestError("导入记录编号无效");const row=db().prepare("SELECT id,asset_id,project_id,script_id,version_id,source_note,name,created_at FROM external_imports WHERE id=?").get(id);if(!row)throw new RequestError("找不到导入记录",404);
  const asset=findAsset(row.asset_id as string);return {...row,asset:asset?publicAsset(asset):null,asset_url:"/assets?asset="+row.asset_id,script_url:row.script_id?"/scripts?script="+row.script_id+"&version="+row.version_id:null};
}
export function assetImports(assetId:string){return db().prepare("SELECT id,script_id,version_id,source_note,name,created_at FROM external_imports WHERE asset_id=? ORDER BY created_at DESC,id DESC LIMIT 30").all(assetId);}
export function importedAssets(body:Record<string,unknown>){
  const kind=body.kind??"",search=body.search??"",cursor=body.before;
  if(typeof kind!=="string"||kind&&!['video','audio','image','document'].includes(kind)||typeof search!=="string"||search.length>120||cursor!=null&&(typeof cursor!=="string"||!/^\d{1,16}:[a-f0-9]{32}$/.test(cursor)))throw new RequestError("素材筛选条件无效");
  const project=requireProject(body.project_id),clauses=["a.deleted_at IS NULL"],args:(string|number)[]=[];
  if(kind){clauses.push("a.kind=?");args.push(kind);}if(project){clauses.push("EXISTS (SELECT 1 FROM project_assets p WHERE p.asset_id=a.id AND p.project_id=?)");args.push(project.id);}
  if(search){clauses.push("a.name LIKE ? ESCAPE '!'");args.push('%'+search.replace(/[!%_]/g,'!$&')+'%');}if(cursor){const [time,id]=(cursor as string).split(':');clauses.push("(a.created_at<? OR (a.created_at=? AND a.id<?))");args.push(Number(time),Number(time),id);}
  const rows=db().prepare(`SELECT a.*,${assetCounts} FROM media_assets a WHERE ${clauses.join(' AND ')} ORDER BY a.created_at DESC,a.id DESC LIMIT 25`).all(...args),page=rows.slice(0,24),last=page.at(-1);return {assets:page.map(publicAsset),next_cursor:rows.length>24&&last?last.created_at+':'+last.id:null};
}
export async function importExternal(body:Record<string,unknown>){
  if(typeof body.request_key!=="string"||!idPattern.test(body.request_key))throw new RequestError("请提供 32 位十六进制导入请求编号");
  const script=body.action==="import_script",project=requireProject(body.project_id,script?"video":undefined);
  const values=metadata({category:body.category??(script?"剧本":"外部导入"),tags:body.tags??[]});
  const sourceNote=body.source_note??"MCP 外部导入";if(typeof sourceNote!=="string"||sourceNote.length>500||/[\x00-\x1f]/.test(sourceNote))throw new RequestError("来源说明最多 500 字");
  let name=body.name,buffer:Buffer;const title=body.title,duration=body.duration_seconds;
  if(script){
    if(!project)throw new RequestError("剧本导入须选择视频或综合项目");
    if(typeof title!=="string"||!title.trim()||title.length>120||/[\x00-\x1f]/.test(title)||typeof body.content!=="string"||!body.content.trim()||body.content.length>80000)throw new RequestError("请提供有效标题和不超过 80000 字的剧本正文");
    if(!Number.isSafeInteger(duration)||Number(duration)<5||Number(duration)>60)throw new RequestError("剧本计划时长须为 5–60 秒的整数");
    name=title.trim().replace(/[\/\\]/g,'_')+'.md';buffer=Buffer.from(body.content,'utf8');
  }else{
    if(typeof body.content_base64!=="string"||body.content_base64.length>Math.ceil(32*1024*1024/3)*4||!body.content_base64.length||/[^A-Za-z0-9+/=]/.test(body.content_base64))throw new RequestError("请提供 32 MB 以内文件的标准 Base64 内容");
    buffer=Buffer.from(body.content_base64,'base64');
    if(buffer.toString('base64')!==body.content_base64)throw new RequestError("Base64 内容无效");
  }
  if(typeof name!=="string")throw new RequestError("请提供素材文件名");const input=bufferedSource(name,buffer),digest=hash(buffer),key=body.request_key;
  const fingerprint=hash(JSON.stringify({action:body.action,project:project?.id||null,name,sha256:digest,...values,sourceNote,...(script?{title,duration}:{})}));
  const previous=()=>db().prepare("SELECT id,request_hash FROM external_imports WHERE request_key=?").get(key);
  const reuse=(row:NonNullable<ReturnType<typeof previous>>)=>{if(row.request_hash!==fingerprint)throw new RequestError("请求编号已用于不同的导入内容，请使用新编号",409);return importReceipt(row.id as string);};
  const existing=previous();if(existing)return reuse(existing);
  await mkdir(join(dataDir,'assets'),{recursive:true});const staging=await mkdtemp(join(dataDir,'.external-import-'));let moved:string|null=null,committed=false;
  try{await writeFile(join(staging,'input'),buffer);const connection=db();connection.exec('BEGIN IMMEDIATE');try{
    const duplicate=previous();if(duplicate){const result=reuse(duplicate);connection.exec('COMMIT');return result;}
    requireProject(project?.id,script?'video':undefined);const now=Date.now(),id=uuid(),old=connection.prepare("SELECT id FROM media_assets WHERE sha256=?").get(digest),assetId=old?.id as string||uuid();
    if(old)connection.prepare("UPDATE media_assets SET deleted_at=NULL WHERE id=?").run(assetId);
    else{moved=join(dataDir,'assets',assetId+'.'+input.extension);renameSync(join(staging,'input'),moved);connection.prepare("INSERT INTO media_assets (id,name,kind,mime,extension,sha256,bytes,category,tags,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)").run(assetId,input.name,input.kind,input.mime,input.extension,digest,buffer.length,values.category,JSON.stringify(values.tags),now);}
    if(project)linkProjectAssets(project.id,[assetId]);let scriptId:string|null=null,versionId:string|null=null;
    if(script){scriptId=uuid();versionId=uuid();const settings={project_id:project!.id,connection_id:'',topic:title as string,duration_seconds:duration as number,style:'外部创作',audience:'',input_price_cents:0,output_price_cents:0,max_tokens:2048};
      connection.prepare("INSERT INTO script_jobs (id,project_id,connection_id,connection_version,service_name,model,settings,request_json,request_key,request_hash,input_budget,estimated_cents,created_at,kind,state,draft_markdown,title,current_version_id,finished_at,origin) VALUES (?,?,'',0,'外部剧本导入','external-import',?,'{}',?,?,0,0,?,'script','ready',?,?,?,?, 'external')").run(scriptId,project!.id,JSON.stringify(settings),'external:'+key,fingerprint,now,body.content as string,(title as string).trim(),versionId,now);
      connection.prepare("INSERT INTO script_versions (id,script_id,title,content,created_at,request_key,request_hash) VALUES (?,?,?,?,?,?,?)").run(versionId,scriptId,(title as string).trim(),body.content as string,now,key,digest);
    }
    connection.prepare("INSERT INTO external_imports (id,request_key,request_hash,asset_id,project_id,script_id,version_id,source_note,name,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)").run(id,key,fingerprint,assetId,project?.id||null,scriptId,versionId,sourceNote,name,now);connection.exec('COMMIT');committed=true;return importReceipt(id);
  }catch(error){if(connection.isTransaction)connection.exec('ROLLBACK');throw error;}}finally{await rm(staging,{recursive:true,force:true});if(!committed&&moved)await rm(moved,{force:true});}
}
