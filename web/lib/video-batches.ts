import { createHash,randomUUID } from "node:crypto";
import { mkdtemp,mkdir,writeFile,rm } from "node:fs/promises";
import { renameSync } from "node:fs";
import { join } from "node:path";
import { dataDir,db,findRun,idPattern,RequestError } from "./runs";
import { uploadedSource,librarySource,sourceIds,saveSource,linkSources,type MediaSource } from "./assets";
import { requireProject } from "./projects";
import { resolveFlow,validateFlow } from "./flows";
import { validateTimeline } from "./timeline";
import { addRound,recordBatchEvent } from "./batches";
const uuid=()=>randomUUID().replaceAll("-","");
const hash=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
export async function createVideoBatch(form:FormData){
 const name=String(form.get("name")||"").trim(),key=form.get("request_key");
 if(!name||name.length>80||typeof key!=="string"||!idPattern.test(key))throw new RequestError("请填写批次名称，最多80字");
 const flow=validateFlow(resolveFlow(form.get("template_id")||"ollie_local"));
 if(flow.kind!=="video"||flow.params.billing_mode!=="local"||(form.get("billing_mode")&&form.get("billing_mode")!=="local"))throw new RequestError("视频批次只支持本地零元成片模板");
 const project=requireProject(form.get("project_id"));
 const raw=JSON.parse(String(form.get("groups")||"null")) as {title:string;sources:string[];timeline:unknown}[];
 if(!Array.isArray(raw)||!raw.length||raw.length>24)throw new RequestError("每批请选择1–24组成片素材");
 for(const group of raw)if(!group||typeof group.title!=="string"||!group.title.trim()||group.title.length>80||!Array.isArray(group.sources)||!group.sources.length||group.sources.length>48||group.sources.some(key=>typeof key!=="string")||new Set(group.sources).size!==group.sources.length)throw new RequestError("每组需填写成片名称，选择1–24段视频及最多24个音频");
 const uploads=form.getAll("uploads"),ids=sourceIds(form,"asset_ids");
 if(uploads.length+ids.length>64)throw new RequestError("每批最多64个不同输入文件");
 const sources=new Map<string,MediaSource>();let bytes=0;
 for(const entry of [...uploads.map((file,i)=>({file,key:"upload:"+i})),...ids.map(id=>({id,key:"asset:"+id}))]){
  const source="file"in entry?await uploadedSource(entry.file):await librarySource(entry.id);
  if(!["video","audio"].includes(source.kind))throw new RequestError("视频批次仅接收MP4、WAV、MP3、M4A素材");
  bytes+=source.buffer.length;if(bytes>128*1024*1024)throw new RequestError("每批输入素材总计不能超过128 MB",413);sources.set(entry.key,source);
 }
 const used=new Set(raw.flatMap(group=>group.sources));if(used.size!==sources.size||[...used].some(key=>!sources.has(key)))throw new RequestError("分组素材引用无效，请重新选择");
 const groups=raw.map((group,index)=>{
  const inputs=group.sources.map(key=>sources.get(key)!);const video=inputs.filter(source=>source.kind==="video");
  if(!video.length||video.length>24||inputs.length-video.length>24||new Set(inputs.map(source=>source.name)).size!==inputs.length)throw new RequestError("每组需1–24段视频、最多24个音频，组内文件名须唯一");
  let timeline;try{timeline=validateTimeline(group.timeline,inputs);}catch(error){if(error instanceof RequestError)throw new RequestError(group.title+"："+error.message,error.status);throw error;}return {id:uuid(),title:group.title.trim(),inputs,flow:{...flow,params:{...flow.params,timeline}},position:index+1};
 });
 const fingerprint=hash({kind:"video",name,project_id:project?.id||null,flow,groups:raw,sources:[...sources].map(([key,source])=>({key,name:source.name,sha256:createHash("sha256").update(source.buffer).digest("hex")}))});
 const previous=()=>db().prepare("SELECT id,request_hash FROM batches WHERE request_key=?").get(key);
 const reuse=(row:NonNullable<ReturnType<typeof previous>>)=>{if(row.request_hash!==fingerprint)throw new RequestError("提交内容已变化，请重新获取批次报价",409);return {id:row.id as string};};
 const existing=previous();if(existing)return reuse(existing);
 requireProject(project?.id,"video");for(const source of sources.values())await saveSource(source);
 const id=uuid(),staging=await mkdtemp(join(dataDir,".batch-create-")),moved:string[]=[];let committed=false;
 try{
  for(const group of groups){const folder=join(staging,group.id,"media");await mkdir(folder,{recursive:true});const files=[];
   for(let index=0;index<group.inputs.length;index++){const source=group.inputs[index],stored="asset_"+index+"."+source.extension;await writeFile(join(folder,stored),source.buffer);files.push({name:source.name,stored,kind:source.kind,sha256:createHash("sha256").update(source.buffer).digest("hex")});}
   await writeFile(join(folder,"manifest.json"),JSON.stringify({files}));
  }
  const connection=db();connection.exec("BEGIN IMMEDIATE");try{
   const duplicate=previous();if(duplicate){const result=reuse(duplicate);connection.exec("COMMIT");return result;}
   const currentProject=requireProject(project?.id,"video"),now=Date.now();
   connection.prepare("INSERT INTO batches (id,name,project_id,project_snapshot,flow_snapshot,created_at,item_count,request_key,request_hash) VALUES (?,?,?,?,?,?,?,?,?)").run(id,name,currentProject?.id||null,currentProject?JSON.stringify({id:currentProject.id,name:currentProject.name,kind:currentProject.kind}):null,JSON.stringify(flow),now,groups.length,key,fingerprint);
   for(const group of groups){renameSync(join(staging,group.id),join(dataDir,group.id));moved.push(group.id);
    connection.prepare("INSERT INTO runs (id,source_name,state,action,blend,queued_at,history_imported,workflow_kind,project_id) VALUES (?,?,'awaiting_cost_approval','review',0,?,1,'video',?)").run(group.id,group.title,now,currentProject?.id||null);
    linkSources(group.id,group.inputs);connection.prepare("INSERT INTO batch_items (batch_id,run_id,position,asset_id,source_name) VALUES (?,?,?,?,?)").run(id,group.id,group.position,group.inputs.find(source=>source.kind==="video")!.assetId!,group.title);
   }
   addRound(id,"initial","",key,fingerprint,groups.map(group=>findRun(group.id)!),run=>groups.find(group=>group.id===run.id)!.flow,()=>({start:null,end:null,blend:0}),()=>null);
   recordBatchEvent(id,"created",{count:groups.length,kind:"video"});connection.exec("COMMIT");committed=true;return {id};
  }catch(error){connection.exec("ROLLBACK");throw error;}
 }finally{await rm(staging,{recursive:true,force:true});if(!committed)for(const run of moved)await rm(join(dataDir,run),{recursive:true,force:true});}
}
