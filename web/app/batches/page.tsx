"use client";
import { useEffect,useRef,useState,type FormEvent } from "react";
import { AssetPicker,fileSize } from "../components/asset-picker";
import { ProjectSelector } from "../components/project-context";
import { FlowPanel } from "../components/flow";
import { BatchList,BatchNav,batchApi } from "../components/batches";
import type { Asset } from "../../lib/asset-types";
export default function BatchesPage(){
 const [name,setName]=useState(""),[project,setProject]=useState(""),[files,setFiles]=useState<File[]>([]),[assets,setAssets]=useState<Asset[]>([]),[template,setTemplate]=useState("game_frames_auto"),[start,setStart]=useState(""),[end,setEnd]=useState(""),[blend,setBlend]=useState("0"),[busy,setBusy]=useState(false),[error,setError]=useState("");const request=useRef<{fingerprint:string;key:string}|null>(null);
 useEffect(()=>{setProject(new URLSearchParams(window.location.search).get("project")||"");},[]);
 const count=files.length+assets.length,bytes=files.reduce((sum,file)=>sum+file.size,0)+assets.reduce((sum,asset)=>sum+asset.bytes,0);
 async function submit(event:FormEvent){event.preventDefault();setBusy(true);setError("");try{
 const fingerprint=JSON.stringify({name,project,template,start,end,blend,files:files.map(file=>[file.name,file.size,file.lastModified]),assets:assets.map(asset=>asset.id)});if(request.current?.fingerprint!==fingerprint)request.current={fingerprint,key:crypto.randomUUID().replaceAll("-","")};
 const form=new FormData();Object.entries({name,project_id:project,template_id:template,in_frame:start,out_frame:end,blend,billing_mode:"local",request_key:request.current.key}).forEach(([key,value])=>form.set(key,value));files.forEach(file=>form.append("videos",file));assets.forEach(asset=>form.append("asset_ids",asset.id));
 const result=await batchApi<{id:string}>("/api/batches",{method:"POST",body:form});window.location.assign("/batches/"+result.id);
 }catch(err){setError((err as Error).message);setBusy(false);}}
 return <><BatchNav/><main><div className="heading"><div><p className="eyebrow">工作室 / 批量制作</p><h1>一组素材，统一制作</h1><p className="subtitle">同一模板处理多个游戏动作视频，先确认报价，再依次运行。</p></div><span className="status">本地处理 · ¥0.00</span></div>
 <div className="project-actions"><a className="button primary" href="/batches/video">新建视频成片批次</a></div>
 <div className="batch-create"><section className="panel"><div className="panel-head"><h2>新建游戏帧批次</h2><span>{count} / 24 项</span></div><form className="batch-form" onSubmit={submit}><fieldset disabled={busy}>
 <label>批次名称<input required maxLength={80} value={name} onChange={e=>setName(e.target.value)} placeholder="例如：角色待机动作 · 第一组"/></label><ProjectSelector kind="game_frames" value={project} onChange={setProject}/>
 <label className="upload">选择多个 MP4 视频<input aria-label="选择批次视频" type="file" multiple accept="video/mp4,.mp4" onChange={e=>setFiles(Array.from(e.target.files||[]))}/><small>单个最多32 MB，每批最多24项、128 MB</small></label>
 {files.length>0&&<ul className="batch-files">{files.map((file,index)=><li key={index}><span>{file.name}<small>{fileSize(file.size)}</small></span><button className="text-button" type="button" aria-label={"移除文件 "+file.name} onClick={()=>setFiles(old=>old.filter((_,i)=>i!==index))}>移除</button></li>)}</ul>}
 <AssetPicker label="从素材库选择视频" kinds={["video"]} selected={assets} onChange={setAssets} projectId={project}/>
 <div className="field-row"><label>统一入点帧<input type="number" min="0" step="1" placeholder="自动" value={start} onChange={e=>setStart(e.target.value)}/></label><label>统一出点帧<input type="number" min="1" step="1" placeholder="自动（不计入）" value={end} onChange={e=>setEnd(e.target.value)}/></label></div><label className="blend-label">统一补帧数<input type="number" min="0" max="24" step="1" value={blend} onChange={e=>setBlend(e.target.value)}/></label>
 <p className="hint">已选 {count} 项 · {fileSize(bytes)}。所有素材使用相同参数；视频长度不一时可留空入点、出点，自动选循环。</p><button className="primary submit" disabled={busy||!count||count>24||bytes>128*1024*1024}>{busy?"正在创建报价…":"获取本批次零元报价"}</button><p className="hint">生成后需逐项预览并批准导出。这里创建游戏帧批次；视频成片请使用上方入口。</p></fieldset></form>{error&&<p className="error" role="alert">{error}</p>}</section>
 <fieldset disabled={busy}><FlowPanel selectedId={template} params={{in_frame:start,out_frame:end,blend,billing_mode:"local"}} trace={[]} onSelect={flow=>{if(flow.params.billing_mode!=="local"){setError("批处理仅支持本地零元模板，请选择本地模板。");return;}setError("");setTemplate(flow.id);setStart(flow.params.in_frame==null?"":String(flow.params.in_frame));setEnd(flow.params.out_frame==null?"":String(flow.params.out_frame));setBlend(String(flow.params.blend??0));}}/></fieldset></div>
 <BatchList/><footer><a href="/frames">返回单项工作台</a><span>批量任务 · 本地制作</span></footer></main></>;
}
