"use client";
import {useEffect,useState} from "react";
import {activeShotStates,shotStateLabels,type ShotJob} from "../../lib/shot-types";
import {Button} from "./ui/button";
import {Badge} from "./ui/badge";
export function ProjectShots({projectId}:{projectId:string}){
  const [shots,setShots]=useState<ShotJob[]>([]),[error,setError]=useState(""),[reload,setReload]=useState(0);
  useEffect(()=>{const controller=new AbortController();let timer:ReturnType<typeof setTimeout>;
    async function load(){try{const response=await fetch("/api/shots?project="+projectId,{signal:controller.signal,cache:"no-store"});const data=await response.json();if(!response.ok)throw new Error(data.error);if(controller.signal.aborted)return;setShots(data.shots);setError("");if(data.shots.some((job:ShotJob)=>activeShotStates.includes(job.state)))timer=setTimeout(load,2000);}catch(failure){if(!controller.signal.aborted)setError((failure as Error).message);}}
    load();return()=>{controller.abort();clearTimeout(timer);};
  },[projectId,reload]);
  return <section className="panel project-scripts" aria-label="项目 AI 镜头"><div className="panel-head"><h2>项目 AI 镜头</h2><Button asChild variant="outline"><a href={"/assemble?project="+projectId}>自动组装成片</a></Button><Button asChild variant="outline"><a href={"/shots/batches?project="+projectId}>整组镜头生成</a></Button><Button asChild variant="ghost"><a href={"/shots?project="+projectId}>新建 AI 镜头</a></Button></div>{shots.slice(0,20).map(job=><article className="project-script-row" key={job.id}><div><strong>{job.source.title} · 镜头 {job.source.shot.number}</strong><p>{job.settings.duration_seconds} 秒 · {job.settings.ratio} · {new Date(job.created_at).toLocaleString("zh-CN")}</p></div><Badge variant={job.state==="ready"?"success":"secondary"}>{job.published_asset_id?"已存素材库":shotStateLabels[job.state]}</Badge><Button asChild variant="outline"><a href={"/shots?shot="+job.id}>查看镜头</a></Button>{job.batch_id&&<Button asChild variant="ghost"><a href={"/shots/batches?batch="+job.batch_id}>查看所属整组</a></Button>}</article>)}{!shots.length&&!error&&<p className="empty-tasks">从已保存的分镜制作单个视频镜头，预览后保存到项目素材。</p>}{shots.length>20&&<p className="empty-tasks">这里显示最近 20 次制作，更多记录可在 AI 镜头工作台查看。</p>}{error&&<p className="error" role="alert">{error}<Button variant="ghost" onClick={()=>setReload(old=>old+1)}>重新读取</Button></p>}</section>;
}
