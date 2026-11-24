import {createHash,randomUUID} from "node:crypto";
import {mkdtemp,mkdir,writeFile,rm} from "node:fs/promises";
import {renameSync} from "node:fs";
import {join} from "node:path";
import {db,dataDir,findRun,idPattern,RequestError} from "./runs";
import {assemblyDetail,prepareAssembly} from "./assemblies";
import {findAsset,linkSources} from "./assets";
import {requireProject} from "./projects";
import {resolveFlow} from "./flows";
import {addRound,recordBatchEvent} from "./batches";
import type {AssemblyDraft} from "./assembly-types";
const uuid=()=>randomUUID().replaceAll("-","");
const hash=(value:string|Buffer)=>createHash("sha256").update(value).digest("hex");
export async function createAssemblyBatch(body:Record<string,unknown>){
  if(typeof body.name!=="string"||!body.name.trim()||body.name.length>80||/[\x00-\x1f]/.test(body.name))throw new RequestError("批次名称须为 1–80 字");
  if(typeof body.request_key!=="string"||!idPattern.test(body.request_key))throw new RequestError("批次提交编号无效");
  if(!Array.isArray(body.draft_ids)||!body.draft_ids.length||body.draft_ids.length>24||body.draft_ids.some(id=>typeof id!=="string"||!idPattern.test(id))||new Set(body.draft_ids).size!==body.draft_ids.length)throw new RequestError("请选择 1–24 份不同的组装草稿");
  const project=requireProject(body.project_id,"video");if(!project)throw new RequestError("请选择所属项目");
  const name=body.name.trim(),key=body.request_key,fingerprint=hash(JSON.stringify({kind:"assembly",project_id:project.id,name,draft_ids:body.draft_ids}));
  const previous=()=>db().prepare("SELECT id,request_hash FROM batches WHERE request_key=?").get(key);
  const reuse=(row:NonNullable<ReturnType<typeof previous>>)=>{if(row.request_hash!==fingerprint)throw new RequestError("批次内容已变化，请重新提交",409);return {id:row.id as string};};
  const existing=previous();if(existing)return reuse(existing);
  const drafts=body.draft_ids.map(id=>assemblyDetail(id));if(drafts.some(draft=>draft.project_id!==project.id))throw new RequestError("所有组装草稿须属于同一个项目",409);
  let bytes=0;const groups:({draft:AssemblyDraft;id:string;draftId:string}&Awaited<ReturnType<typeof prepareAssembly>>)[]=[];
  for(const draft of drafts){const prepared=await prepareAssembly(draft);bytes+=prepared.sources.reduce((sum,input)=>sum+input.buffer.length,0);if(bytes>128*1024*1024)throw new RequestError("本批复制输入总量不能超过 128 MB，请拆成较小批次",413);groups.push({draft,...prepared,id:uuid(),draftId:uuid()});}
  const id=uuid(),flow=resolveFlow("ollie_local"),staging=await mkdtemp(join(dataDir,".assembly-batch-")),moved:string[]=[];let committed=false;
  try{
    for(const group of groups){const folder=join(staging,group.id,"media");await mkdir(folder,{recursive:true});const files=[];
      for(const [index,input]of group.sources.entries()){const stored="asset_"+index+"."+input.extension;await writeFile(join(folder,stored),input.buffer);files.push({name:input.name,stored,kind:input.kind,sha256:hash(input.buffer)});}
      await writeFile(join(folder,"manifest.json"),JSON.stringify({files}));await writeFile(join(staging,group.id,"assembly-source.json"),JSON.stringify({draft_id:group.draftId,parent_draft_id:group.draft.id,batch_id:id,source:group.draft.source,selections:group.draft.selections,assets:group.draft.assets}));
    }
    const connection=db();connection.exec("BEGIN IMMEDIATE");try{
      const duplicate=previous();if(duplicate){const result=reuse(duplicate);connection.exec("COMMIT");return result;}
      const current=requireProject(project.id,"video")!,now=Date.now();
      for(const group of groups)for(const asset of group.draft.assets){const found=findAsset(asset.asset_id);if(!found||found.sha256!==asset.sha256||found.bytes!==asset.bytes)throw new RequestError("来源素材已变化，请刷新草稿",409);}
      connection.prepare("INSERT INTO batches (id,name,project_id,project_snapshot,flow_snapshot,created_at,item_count,request_key,request_hash) VALUES (?,?,?,?,?,?,?,?,?)").run(id,name,current.id,JSON.stringify({id:current.id,name:current.name,kind:current.kind}),JSON.stringify(flow),now,groups.length,key,fingerprint);
      for(const [index,group]of groups.entries()){
        renameSync(join(staging,group.id),join(dataDir,group.id));moved.push(group.id);
        connection.prepare("INSERT INTO runs (id,source_name,state,action,blend,queued_at,history_imported,workflow_kind,project_id) VALUES (?,?,'awaiting_cost_approval','review',0,?,1,'video',?)").run(group.id,group.draft.title,now,current.id);
        linkSources(group.id,group.sources);connection.prepare("INSERT INTO batch_items (batch_id,run_id,position,asset_id,source_name) VALUES (?,?,?,?,?)").run(id,group.id,index+1,group.sources.find(input=>input.kind==="video")!.assetId!,group.draft.title);
        const {id:_id,project_id:_project,title,created_at:_created,run_id:_run,parent_draft_id:_parent,...plan}=group.draft;
        connection.prepare("INSERT INTO assembly_drafts (id,project_id,title,source_board_id,source_version_id,plan,created_at,request_key,request_hash,run_id,parent_draft_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)").run(group.draftId,current.id,title,plan.source.board_id,plan.source.version_id,JSON.stringify(plan),now,uuid(),hash(JSON.stringify(plan)),group.id,group.draft.id);
      }
      addRound(id,"initial","组装草稿独立快照 · 逐份检查时间线后确认",key,fingerprint,groups.map(group=>findRun(group.id)!),run=>({...flow,params:{...flow.params,timeline:groups.find(group=>group.id===run.id)!.timeline}}),()=>({start:null,end:null,blend:0}),()=>null);
      recordBatchEvent(id,"created",{count:groups.length,kind:"assembly",draft_ids:drafts.map(draft=>draft.id)});connection.exec("COMMIT");committed=true;return {id};
    }catch(error){if(connection.isTransaction)connection.exec("ROLLBACK");throw error;}
  }finally{await rm(staging,{recursive:true,force:true});if(!committed)for(const runId of moved)await rm(join(dataDir,runId),{recursive:true,force:true});}
}
