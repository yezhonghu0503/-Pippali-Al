"use client";
import { AppCheckbox } from "@/app/components/form-controls";
import {useEffect,useRef,useState} from "react";
import {CircleAlert,Film,Save,Sparkles} from "lucide-react";
import type {ProjectOption} from "../../lib/project-types";
import type {ServiceConnection} from "../../lib/connection-types";
import type {ScriptVersion} from "../../lib/script-types";
import type {StoryboardContent,StoryboardJob} from "../../lib/storyboard-types";
import {activeShotStates,shotStateLabels,type ShotBatch,type ShotJob} from "../../lib/shot-types";
import {scriptApi} from "./script-workbench";
import {Choice,Video} from "./shot-workbench";
import {money} from "./billing";
import {Button} from "./ui/button";
import {Card,CardContent,CardDescription,CardFooter,CardHeader,CardTitle} from "./ui/card";
import {Alert,AlertDescription,AlertTitle} from "./ui/alert";
import {Badge} from "./ui/badge";
import {Field,FieldDescription,FieldGroup,FieldLabel} from "./ui/field";
import {Input} from "./ui/input";
import {Textarea} from "./ui/textarea";
import {Empty,EmptyDescription,EmptyHeader,EmptyMedia,EmptyTitle} from "./ui/empty";

type Form={project_id:string;source_board_id:string;source_version_id:string;connection_id:string;ratio:string;resolution:string;price:string;estimated_tokens:string};
type Item={shot_number:number;scene:string;visual:string;source_duration:number;enabled:boolean;prompt:string;negative_prompt:string;duration_seconds:string;estimated_tokens:string};
type BoardDetail={storyboard:StoryboardJob;versions:ScriptVersion[]};
const initial:Form={project_id:"",source_board_id:"",source_version_id:"",connection_id:"",ratio:"16:9",resolution:"720p",price:"",estimated_tokens:"100000"};
const post=(body?:unknown):RequestInit=>({method:"POST",headers:{"Content-Type":"application/json"},...(body?{body:JSON.stringify(body)}:{})});
const active=(batch:ShotBatch|null)=>!!batch?.jobs.some(job=>activeShotStates.includes(job.state));
export function ShotBatchWorkbench(){
  const [form,setForm]=useState(initial),[items,setItems]=useState<Item[]>([]),[batch,setBatch]=useState<ShotBatch|null>(null),[recent,setRecent]=useState<ShotBatch[]>([]);
  const [projects,setProjects]=useState<ProjectOption[]>([]),[services,setServices]=useState<ServiceConnection[]>([]),[boards,setBoards]=useState<StoryboardJob[]>([]),[versions,setVersions]=useState<ScriptVersion[]>([]);
  const [loading,setLoading]=useState(true),[sourceLoading,setSourceLoading]=useState(false),[busy,setBusy]=useState(""),[error,setError]=useState(""),[sourceError,setSourceError]=useState(""),[notice,setNotice]=useState(""),[reload,setReload]=useState(0),[quoted,setQuoted]=useState("");
  const initialized=useRef(false),sourceKey=useRef(""),quoteRequest=useRef<{fingerprint:string;key:string}|null>(null);
  const working=!!busy||active(batch),fingerprint=JSON.stringify({form,items}),dirty=quoted!==fingerprint,selected=items.filter(item=>item.enabled),version=versions.find(value=>value.id===form.source_version_id);
  const usable=services.filter(service=>service.enabled&&service.check_status==="ok");
  function accept(value:ShotBatch,restore=false){
    setBatch(value);
    if(restore){const first=value.jobs[0],settings=first.settings;
      const next:Form={project_id:value.project_id,source_board_id:value.source_board_id,source_version_id:value.source_version_id,connection_id:first.connection_id,ratio:settings.ratio,resolution:settings.resolution,price:(settings.price_cents_per_million_tokens/100).toFixed(2),estimated_tokens:String(settings.estimated_tokens)};
      const lines=value.jobs.map(job=>({shot_number:job.source.shot.number,scene:job.source.shot.scene,visual:job.source.shot.visual,source_duration:job.source.shot.duration_seconds,enabled:true,prompt:job.settings.prompt,negative_prompt:job.settings.negative_prompt,duration_seconds:String(job.settings.duration_seconds),estimated_tokens:String(job.settings.estimated_tokens)}));
      sourceKey.current=value.source_board_id+":"+value.source_version_id;setForm(next);setItems(lines);setQuoted(JSON.stringify({form:next,items:lines}));
    }
  }
  function change(name:keyof Form,value:string){
    if(["project_id","source_board_id","source_version_id"].includes(name)){setBatch(null);setItems([]);sourceKey.current="";setNotice("");if(name==="project_id")setBoards([]);}
    setForm(old=>({...old,[name]:value,...(name==="project_id"?{source_board_id:"",source_version_id:""}:name==="source_board_id"?{source_version_id:""}:{})}));
  }
  function extract(){if(!version)return;const content=JSON.parse(version.content) as StoryboardContent;setItems(content.shots.map(shot=>({shot_number:shot.number,scene:shot.scene,visual:shot.visual,source_duration:shot.duration_seconds,enabled:true,prompt:shot.prompt,negative_prompt:shot.negative_prompt,duration_seconds:String(Math.max(4,Math.min(12,Math.round(shot.duration_seconds)))),estimated_tokens:""})));sourceKey.current=form.source_board_id+":"+version.id;setBatch(null);setQuoted("");}
  function edit(number:number,patch:Partial<Item>){setItems(old=>old.map(item=>item.shot_number===number?{...item,...patch}:item));}
  useEffect(()=>{const controller=new AbortController();setLoading(true);
    Promise.all([scriptApi<{projects:ProjectOption[]}>("/api/projects?choices=1&kind=video",{signal:controller.signal}),scriptApi<{connections:ServiceConnection[]}>("/api/connections?kind=ark_video",{signal:controller.signal})]).then(async([available,connections])=>{
      if(controller.signal.aborted)return;setProjects(available.projects);setServices(connections.connections);if(initialized.current)return;
      const query=new URLSearchParams(location.search);
      if(query.get("batch")){const value=await scriptApi<{batch:ShotBatch}>("/api/shot-batches/"+query.get("batch"),{signal:controller.signal});if(!controller.signal.aborted)accept(value.batch,true);}
      else{const source=query.get("board")?await scriptApi<BoardDetail>("/api/storyboards/"+query.get("board"),{signal:controller.signal}):null;
        if(query.get("version")&&!source?.versions.some(version=>version.id===query.get("version")))throw new Error("指定的分镜版本不存在，请重新选择。");
        if(!controller.signal.aborted)setForm(old=>({...old,project_id:source?.storyboard.project_id||(available.projects.some(project=>project.id===query.get("project"))?query.get("project")!:available.projects[0]?.id||""),source_board_id:source?.storyboard.id||"",source_version_id:query.get("version")||source?.versions[0]?.id||"",connection_id:connections.connections.find(service=>service.enabled&&service.check_status==="ok")?.id||""}));}
      initialized.current=true;
    }).catch((failure:Error)=>{if(!controller.signal.aborted)setError(failure.message);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});return()=>controller.abort();
  },[reload]);
  useEffect(()=>{if(loading||!form.project_id)return;const controller=new AbortController();setSourceError("");
    Promise.all([scriptApi<{storyboards:StoryboardJob[]}>("/api/storyboards?project="+form.project_id,{signal:controller.signal}),scriptApi<{batches:ShotBatch[]}>("/api/shot-batches?project="+form.project_id,{signal:controller.signal})]).then(async([data,groups])=>{
      const saved=data.storyboards.filter(board=>board.current_version_id);
      if(form.source_board_id&&!saved.some(board=>board.id===form.source_board_id)){const detail=await scriptApi<BoardDetail>("/api/storyboards/"+form.source_board_id,{signal:controller.signal});if(detail.storyboard.project_id!==form.project_id||!detail.versions.length)throw new Error("来源分镜尚未保存或不属于当前项目");saved.unshift(detail.storyboard);}
      if(controller.signal.aborted)return;setBoards(saved);setRecent(groups.batches);if(!form.source_board_id&&saved.length)setForm(old=>({...old,source_board_id:saved[0].id,source_version_id:""}));
    }).catch((failure:Error)=>{if(!controller.signal.aborted)setSourceError(failure.message);});return()=>controller.abort();
  },[loading,form.project_id,form.source_board_id,reload]);
  useEffect(()=>{setVersions([]);if(loading||!form.source_board_id)return;const controller=new AbortController();setSourceLoading(true);
    scriptApi<BoardDetail>("/api/storyboards/"+form.source_board_id,{signal:controller.signal}).then(data=>{if(controller.signal.aborted)return;if(data.storyboard.project_id!==form.project_id)throw new Error("分镜与项目不匹配");setVersions(data.versions);setForm(old=>({...old,source_version_id:old.source_version_id||data.versions[0]?.id||""}));}).catch((failure:Error)=>{if(!controller.signal.aborted)setSourceError(failure.message);}).finally(()=>{if(!controller.signal.aborted)setSourceLoading(false);});return()=>controller.abort();
  },[loading,form.project_id,form.source_board_id,reload]);
  useEffect(()=>{if(version&&sourceKey.current!==form.source_board_id+":"+version.id)extract();},[version,form.source_board_id]);
  useEffect(()=>{if(!batch||!active(batch))return;const controller=new AbortController();let pending=false;
    const timer=setInterval(async()=>{if(pending)return;pending=true;try{const value=await scriptApi<{batch:ShotBatch}>("/api/shot-batches/"+batch.id,{signal:controller.signal});if(!controller.signal.aborted)accept(value.batch);}catch(failure){if(!controller.signal.aborted)setError((failure as Error).message);}finally{pending=false;}},1500);return()=>{controller.abort();clearInterval(timer);};
  },[batch?.id,active(batch)]);
  async function quote(){setBusy("quote");setError("");setNotice("");try{
    if(!/^\d+(\.\d{1,2})?$/.test(form.price))throw new Error("请明确填写每百万输出 token 单价，免费服务可填 0。");
    if(!selected.length)throw new Error("请至少勾选一个镜头。");
    if(quoteRequest.current?.fingerprint!==fingerprint)quoteRequest.current={fingerprint,key:crypto.randomUUID().replaceAll("-","")};
    const value=await scriptApi<{batch:ShotBatch}>("/api/shot-batches",post({...form,price_cents_per_million_tokens:Math.round(Number(form.price)*100),items:selected.map(item=>({shot_number:item.shot_number,prompt:item.prompt,negative_prompt:item.negative_prompt,duration_seconds:Number(item.duration_seconds),estimated_tokens:Number(item.estimated_tokens||form.estimated_tokens)})),request_key:quoteRequest.current.key}));
    quoteRequest.current=null;accept(value.batch);setQuoted(fingerprint);window.history.replaceState(null,"","/shots/batches?batch="+value.batch.id);setNotice("整组报价已保存，请检查逐镜金额和合计，确认后才会开始生成。");
  }catch(failure){setError((failure as Error).message);}finally{setBusy("");}}
  async function act(type:"confirm"|"cancel"){if(!batch)return;setBusy(type);setError("");try{accept((await scriptApi<{batch:ShotBatch}>("/api/shot-batches/"+batch.id+"/"+type,post())).batch);setNotice(type==="confirm"?"费用已统一确认，后台将按分镜顺序逐镜生成；关闭页面后仍会继续。":"尚未提交的镜头已取消，已提交的镜头继续取回。");}catch(failure){setError((failure as Error).message);}finally{setBusy("");}}
  async function publish(job:ShotJob){setBusy(job.id);setError("");try{await scriptApi("/api/shots/"+job.id+"/publish",post());accept((await scriptApi<{batch:ShotBatch}>("/api/shot-batches/"+batch!.id)).batch);setNotice("该镜头已保存到项目素材，其他镜头继续按队列处理。");}catch(failure){setError((failure as Error).message);}finally{setBusy("");}}
  const uncertain=batch?.jobs.some(job=>job.state==="uncertain"),ready=batch?.jobs.filter(job=>job.state==="ready").length||0,queued=batch?.jobs.filter(job=>job.state==="queued").length||0;
  return <main className="script-workspace shot-batch-workspace" data-has-script={ready>0}><div className="heading"><div><p className="eyebrow">工作室 / 整组镜头</p><h1>整组镜头生成</h1><p className="subtitle">选好这一版的镜头，统一确认费用，再按顺序把画面做出来。</p></div><Button asChild variant="outline"><a href="/shots">单镜头工作台</a></Button></div>
    {notice&&<Alert className="script-feedback" role="status"><Save aria-hidden="true"/><AlertTitle>整组记录已更新</AlertTitle><AlertDescription>{notice}</AlertDescription></Alert>}
    {error&&<Alert variant="destructive" className="script-feedback"><CircleAlert aria-hidden="true"/><AlertTitle>操作未完成</AlertTitle><AlertDescription>{error}</AlertDescription><Button variant="outline" onClick={()=>setReload(old=>old+1)}>重新读取资源</Button></Alert>}
    <div className="script-layout"><div className="script-brief-column"><Card className="script-brief"><CardHeader><p className="eyebrow">01 / 来源与规格</p><CardTitle>安排这一组画面</CardTitle><CardDescription>同组使用一个视频服务和统一规格，每镜可单独调整提示词、时长和预计用量。</CardDescription></CardHeader><CardContent><FieldGroup>
      <Choice id="group-project" label="所属项目" value={form.project_id} options={projects.map(project=>({value:project.id,label:project.name}))} disabled={working||loading} onChange={value=>change("project_id",value)}/>
      <Choice id="group-board" label="来源分镜" value={form.source_board_id} options={boards.map(board=>({value:board.id,label:board.title}))} disabled={working||loading} onChange={value=>change("source_board_id",value)}>{!loading&&!boards.length&&<a href={"/storyboards?project="+form.project_id}>先生成并保存一版分镜</a>}</Choice>
      <Choice id="group-version" label="分镜版本" value={form.source_version_id} options={versions.map((version,index)=>({value:version.id,label:"版本 "+(versions.length-index)+" · "+new Date(version.created_at).toLocaleString("zh-CN")}))} disabled={working||loading||sourceLoading} onChange={value=>change("source_version_id",value)}/>
      <Choice id="group-service" label="视频模型服务" value={form.connection_id} options={usable.map(service=>({value:service.id,label:service.name+" · "+service.model}))} disabled={working||loading} onChange={value=>change("connection_id",value)}><a href="/connections">{usable.length?"管理视频连接":"先添加并测试方舟视频服务"}</a>。须支持文生视频及所选规格。</Choice>
      <div className="script-paired-fields"><Choice id="group-ratio" label="画幅" value={form.ratio} options={["16:9","9:16","1:1"].map(value=>({value,label:value}))} disabled={working} onChange={value=>change("ratio",value)}/><Choice id="group-resolution" label="分辨率" value={form.resolution} options={["480p","720p"].map(value=>({value,label:value}))} disabled={working} onChange={value=>change("resolution",value)}/></div>
      <Field><FieldLabel htmlFor="group-price">每百万输出 token 单价（元）</FieldLabel><Input id="group-price" inputMode="decimal" value={form.price} disabled={working} onChange={event=>change("price",event.target.value)} placeholder="填写本模型与规格的单价"/><FieldDescription>按每镜预计用量分别向上取整到分，再汇总；免费服务可明确填 0。</FieldDescription></Field>
      <Field><FieldLabel htmlFor="group-tokens">每镜默认预计用量（token）</FieldLabel><Input id="group-tokens" type="number" min={1000} max={50000000} step={1} value={form.estimated_tokens} disabled={working} onChange={event=>change("estimated_tokens",event.target.value)}/><FieldDescription>仅用于报价，不限制供应商实际支出；可在单个镜头中覆盖。</FieldDescription></Field>
    </FieldGroup></CardContent><CardFooter><Button disabled={working||loading||sourceLoading||!selected.length||!form.connection_id||!!sourceError} onClick={quote}><Sparkles data-icon="inline-start" aria-hidden="true"/>{busy==="quote"?"正在获取…":"获取所选镜头报价"}</Button></CardFooter></Card>
    {!!recent.length&&<Card><CardHeader><CardTitle>最近整组制作</CardTitle><CardDescription>当前项目最近 30 组，点击可找回报价和结果。</CardDescription></CardHeader><CardContent><div className="shot-batch-recent">{recent.map(group=><a key={group.id} href={"/shots/batches?batch="+group.id}>{group.source_title}<small>{group.jobs.length} 镜 · {new Date(group.created_at).toLocaleString("zh-CN")}</small></a>)}</div></CardContent></Card>}
    </div><div className="script-manuscript-column">
      {sourceError&&<Alert variant="destructive"><CircleAlert aria-hidden="true"/><AlertTitle>来源读取失败</AlertTitle><AlertDescription>{sourceError}</AlertDescription></Alert>}
      {batch&&<Card className="script-quote" aria-label="整组费用确认"><CardHeader><p className="eyebrow">02 / 整组费用确认</p><CardTitle>本组 {batch.jobs.length} 个镜头</CardTitle><CardDescription>{batch.source_title} · {new Date(batch.created_at).toLocaleString("zh-CN")}</CardDescription></CardHeader><CardContent><div className="shot-batch-quote-list">{batch.jobs.map(job=><div key={job.id}><span>镜头 {job.source.shot.number} · {job.settings.duration_seconds} 秒 · {job.settings.estimated_tokens.toLocaleString()} token</span><strong>≈{money(job.estimated_cents)}</strong></div>)}<div className="shot-batch-total"><span>本组预估合计</span><strong>≈{money(batch.estimated_cents)}</strong></div></div><p className="hint">预估不等于供应商账单上限。确认后每镜只提交一次，按分镜顺序执行。</p>{batch.approved_at!=null&&<p className="hint">已完成 {ready} / {batch.jobs.length} · 等待提交 {queued} · 已取消 {batch.jobs.filter(job=>job.state==="cancelled").length}</p>}{dirty&&batch.approved_at==null&&<p className="hint">所选镜头或参数已修改，请重新获取整组报价。</p>}{uncertain&&<Alert variant="destructive"><CircleAlert aria-hidden="true"/><AlertTitle>后续镜头已暂停提交</AlertTitle><AlertDescription>有镜头的结果与费用待核对。请进入该镜头查询原任务；确认结果后，队列会继续。也可取消尚未提交的镜头。</AlertDescription></Alert>}</CardContent><CardFooter className="script-editor-actions">{batch.approved_at==null&&batch.jobs.every(job=>job.state==="quoted")&&<Button disabled={!!busy||dirty} onClick={()=>act("confirm")}>确认总费用并生成本组</Button>}{batch.jobs.some(job=>["quoted","queued"].includes(job.state))&&<Button variant="ghost" disabled={!!busy} onClick={()=>act("cancel")}>取消尚未提交的镜头</Button>}<Button asChild variant="outline"><a href={"/assemble?board="+batch.source_board_id+"&version="+batch.source_version_id}>组装这版分镜成片</a></Button><Button asChild variant="ghost"><a href={"/projects/"+batch.project_id+"#ledger"}>查看项目与账本</a></Button></CardFooter></Card>}
      <Card className="script-manuscript"><CardHeader><p className="eyebrow">03 / 镜头清单与预览</p><CardTitle>逐镜检查，逐镜保留</CardTitle><CardDescription>{version?version.title+" · "+new Date(version.created_at).toLocaleString("zh-CN"):"先选择一版已保存的分镜。"}</CardDescription></CardHeader><CardContent>
        {!!items.length&&<div className="voice-list-toolbar"><span>{items.length} 个镜头 · 已选 {selected.length} 个</span><div className="script-editor-actions"><Button variant="ghost" disabled={working} onClick={()=>setItems(old=>old.map(item=>({...item,enabled:true})))}>全选镜头</Button><Button variant="ghost" disabled={working} onClick={()=>setItems(old=>old.map(item=>({...item,enabled:false})))}>取消全选</Button><Button variant="ghost" disabled={working||!version} onClick={extract}>重新提取整版镜头</Button></div></div>}
        {!items.length&&<Empty><EmptyHeader><EmptyMedia variant="icon"><Film aria-hidden="true"/></EmptyMedia><EmptyTitle>{loading||sourceLoading?"正在读取分镜":"先选一版已保存的分镜"}</EmptyTitle><EmptyDescription>每组最多 24 个镜头，可只勾选需要制作的部分。</EmptyDescription></EmptyHeader></Empty>}
        <div className="voice-line-list">{items.map(item=>{const job=batch?.jobs.find(job=>job.source.shot.number===item.shot_number);return <article className="voice-line" aria-label={"镜头 "+item.shot_number} key={item.shot_number}><div className="voice-line-heading"><label className="voice-selection"><AppCheckbox checked={item.enabled} disabled={working} onChange={event=>edit(item.shot_number,{enabled:event.target.checked})}/>镜头 {item.shot_number} · {item.scene}</label>{job&&<Badge variant={job.state==="ready"?"success":job.state==="failed"?"destructive":"secondary"}>{shotStateLabels[job.state]}</Badge>}</div><p className="shot-batch-description">{item.visual} · 分镜 {item.source_duration} 秒</p>
          <Field><FieldLabel htmlFor={"group-prompt-"+item.shot_number}>镜头 {item.shot_number} 生成提示词</FieldLabel><Textarea id={"group-prompt-"+item.shot_number} rows={3} maxLength={4000} value={item.prompt} disabled={working} onChange={event=>edit(item.shot_number,{prompt:event.target.value})}/></Field>
          <details className="voice-override"><summary>本镜头时长、预计用量与避开内容</summary><FieldGroup><div className="script-paired-fields"><Field><FieldLabel htmlFor={"group-duration-"+item.shot_number}>镜头 {item.shot_number} 生成秒数</FieldLabel><Input id={"group-duration-"+item.shot_number} type="number" min={4} max={12} step={1} value={item.duration_seconds} disabled={working} onChange={event=>edit(item.shot_number,{duration_seconds:event.target.value})}/></Field><Field><FieldLabel htmlFor={"group-budget-"+item.shot_number}>镜头 {item.shot_number} 预计 token</FieldLabel><Input id={"group-budget-"+item.shot_number} type="number" min={1000} max={50000000} step={1} placeholder={form.estimated_tokens} value={item.estimated_tokens} disabled={working} onChange={event=>edit(item.shot_number,{estimated_tokens:event.target.value})}/></Field></div><Field><FieldLabel htmlFor={"group-negative-"+item.shot_number}>镜头 {item.shot_number} 避开内容</FieldLabel><Textarea id={"group-negative-"+item.shot_number} maxLength={1000} value={item.negative_prompt} disabled={working} onChange={event=>edit(item.shot_number,{negative_prompt:event.target.value})}/></Field></FieldGroup></details>
          {job?.error&&<p role="alert" className="error">{job.error}</p>}{job?.state==="ready"&&job.result&&<><Video job={job} label={"镜头 "+item.shot_number+" 预览"}/><p className="hint">实际 {job.result.duration_seconds.toFixed(2)} 秒，来源分镜 {item.source_duration} 秒；后续可在成片时间线调整。</p><div className="script-editor-actions">{job.published_asset_id?<Button asChild variant="outline"><a href={"/assets?asset="+job.published_asset_id}>查看镜头素材</a></Button>:<Button variant="outline" disabled={!!busy} onClick={()=>publish(job)}>保存此镜头到素材库</Button>}<Button asChild variant="ghost"><a href={"/api/shots/"+job.id+"/video?download=1"}>下载 MP4</a></Button></div></>}
          {job&&<div className="script-editor-actions"><Button asChild variant="ghost"><a href={"/shots?shot="+job.id}>{job.state==="ready"?"查看或重做本镜头":job.state==="uncertain"?"核对并取回原任务":"查看本镜头详情"}</a></Button></div>}
        </article>;})}</div>
      </CardContent><CardFooter><p className="hint">修改台词和参数不会改写来源分镜。每镜的原视频、预览、报价和费用独立保留；保存素材后可手动进入视频成片工作台。</p></CardFooter></Card>
    </div></div>
  </main>;
}
