"use client";

import {CanvasOriginNotice,canvasOriginPayload,canvasWorkbenchAddress} from "./canvas-origin";
import {useEffect,useMemo,useRef,useState,type FormEvent,type ReactNode} from "react";
import {CircleAlert,Film,LoaderCircle,Save,Sparkles} from "lucide-react";
import type {ServiceConnection} from "../../lib/connection-types";
import type {ProjectOption} from "../../lib/project-types";
import type {ScriptVersion} from "../../lib/script-types";
import type {StoryboardContent,StoryboardJob} from "../../lib/storyboard-types";
import {activeShotStates,shotStateLabels,type ShotJob} from "../../lib/shot-types";
import {scriptApi} from "./script-workbench";
import {money} from "./billing";
import {Alert,AlertDescription,AlertTitle} from "./ui/alert";
import {Badge} from "./ui/badge";
import {Button} from "./ui/button";
import {Card,CardContent,CardDescription,CardFooter,CardHeader,CardTitle} from "./ui/card";
import {Empty,EmptyDescription,EmptyHeader,EmptyMedia,EmptyTitle} from "./ui/empty";
import {Field,FieldDescription,FieldGroup,FieldLabel} from "./ui/field";
import {Input} from "./ui/input";
import {Select,SelectContent,SelectGroup,SelectItem,SelectTrigger,SelectValue} from "./ui/select";
import {Textarea} from "./ui/textarea";

type Form={project_id:string;connection_id:string;source_board_id:string;source_version_id:string;shot_number:string;prompt:string;negative_prompt:string;duration_seconds:string;ratio:string;resolution:string;price:string;estimated_tokens:string};
type BoardDetail={storyboard:StoryboardJob;versions:ScriptVersion[]};
const initial:Form={project_id:"",connection_id:"",source_board_id:"",source_version_id:"",shot_number:"",prompt:"",negative_prompt:"",duration_seconds:"5",ratio:"16:9",resolution:"720p",price:"",estimated_tokens:"100000"};
const post=(body?:unknown):RequestInit=>({method:"POST",headers:{"Content-Type":"application/json"},...(body?{body:JSON.stringify(body)}:{})});
export function Choice({id,label,value,options,onChange,disabled,children}:{id:string;label:string;value:string;options:{value:string;label:string}[];onChange:(value:string)=>void;disabled:boolean;children?:ReactNode}){
  return <Field><FieldLabel htmlFor={id}>{label}</FieldLabel><Select value={value} onValueChange={onChange} disabled={disabled||!options.length}><SelectTrigger id={id}><SelectValue placeholder={"选择"+label}/></SelectTrigger><SelectContent position="popper"><SelectGroup>{options.map(option=><SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectGroup></SelectContent></Select>{children&&<FieldDescription>{children}</FieldDescription>}</Field>;
}
export function Video({job,history=false,label}:{job:ShotJob;history?:boolean;label?:string}){
  const [failed,setFailed]=useState(false);
  return <div className="shot-video"><video key={job.id} aria-label={label||(history?"历史镜头预览":"当前镜头预览")} controls playsInline preload={history?"none":"metadata"} src={"/api/shots/"+job.id+"/video"} style={{aspectRatio:job.result?job.result.width+" / "+job.result.height:"16 / 9"}} onError={()=>setFailed(true)}/>{failed&&<p role="alert">视频暂时无法播放，请重新载入或下载文件查看。</p>}<p>{job.result?.duration_seconds.toFixed(2)} 秒 · {job.result?.width} × {job.result?.height} · AI 生成视频</p></div>;
}

export function ShotWorkbench(){
  const [form,setForm]=useState<Form>(initial),[projects,setProjects]=useState<ProjectOption[]>([]),[services,setServices]=useState<ServiceConnection[]>([]);
  const [boards,setBoards]=useState<StoryboardJob[]>([]),[versions,setVersions]=useState<ScriptVersion[]>([]),[history,setHistory]=useState<ShotJob[]>([]);
  const [job,setJob]=useState<ShotJob|null>(null),[loading,setLoading]=useState(true),[sourceLoading,setSourceLoading]=useState(false),[busy,setBusy]=useState("");
  const [error,setError]=useState(""),[resourceError,setResourceError]=useState(""),[sourceError,setSourceError]=useState(""),[notice,setNotice]=useState("");
  const [reload,setReload]=useState(0),[refresh,setRefresh]=useState(0),[quoted,setQuoted]=useState(""),[remoteId,setRemoteId]=useState("");
  const initialized=useRef(false),sourceKey=useRef(""),pendingQuote=useRef<{fingerprint:string;key:string}|null>(null);
  const version=versions.find(value=>value.id===form.source_version_id);
  const sourceShots=useMemo(()=>version?(JSON.parse(version.content) as StoryboardContent).shots:[],[version]);
  const selectedShot=sourceShots.find(shot=>String(shot.number)===form.shot_number);
  const active=!!job&&activeShotStates.includes(job.state),working=!!busy||active,fingerprint=JSON.stringify(form),dirty=quoted!==fingerprint;
  const usable=services.filter(service=>service.enabled&&service.check_status==="ok");

  function accept(value:ShotJob,inputs=false){
    setJob(value);
    if(inputs){
      const settings=value.settings;
      const values:Form={project_id:value.project_id,connection_id:value.connection_id,source_board_id:value.source.board_id,source_version_id:value.source.version_id,shot_number:String(value.source.shot.number),prompt:settings.prompt,negative_prompt:settings.negative_prompt,duration_seconds:String(settings.duration_seconds),ratio:settings.ratio,resolution:settings.resolution,price:(settings.price_cents_per_million_tokens/100).toFixed(2),estimated_tokens:String(settings.estimated_tokens)};
      sourceKey.current=values.source_board_id+":"+values.source_version_id+":"+values.shot_number;setForm(values);setQuoted(JSON.stringify(values));setRemoteId("");
    }
  }
  function change(name:keyof Form,value:string){
    if(["project_id","source_board_id","source_version_id","shot_number"].includes(name)){
      setJob(null);setQuoted("");sourceKey.current="";setNotice("");
      if(name==="project_id")setBoards([]);
    }
    setForm(old=>({...old,[name]:value,...(name==="project_id"?{source_board_id:"",source_version_id:"",shot_number:""}:name==="source_board_id"?{source_version_id:"",shot_number:""}:name==="source_version_id"?{shot_number:""}:{})}));
  }
  useEffect(()=>{
    const controller=new AbortController();setLoading(true);setResourceError("");
    Promise.all([scriptApi<{projects:ProjectOption[]}>("/api/projects?choices=1&kind=video",{signal:controller.signal}),scriptApi<{connections:ServiceConnection[]}>("/api/connections?kind=ark_video",{signal:controller.signal})]).then(async([available,connections])=>{
      if(controller.signal.aborted)return;setProjects(available.projects);setServices(connections.connections);if(initialized.current)return;
      const query=new URLSearchParams(window.location.search);
      if(query.get("shot")){const value=await scriptApi<{shot:ShotJob}>("/api/shots/"+query.get("shot"),{signal:controller.signal});if(!controller.signal.aborted)accept(value.shot,true);}
      else{
        const source=query.get("board")?await scriptApi<BoardDetail>("/api/storyboards/"+query.get("board"),{signal:controller.signal}):null;
        if(query.get("version")&&!source?.versions.some(version=>version.id===query.get("version")))throw new Error("指定的分镜版本不存在，请重新选择。");
        if(!controller.signal.aborted)setForm(old=>({...old,project_id:source?.storyboard.project_id||(available.projects.some(project=>project.id===query.get("project"))?query.get("project")!:available.projects[0]?.id||""),source_board_id:source?.storyboard.id||"",source_version_id:query.get("version")||source?.versions[0]?.id||"",shot_number:query.get("number")||"",connection_id:connections.connections.find(service=>service.enabled&&service.check_status==="ok")?.id||""}));
      }
      initialized.current=true;
    }).catch((failure:Error)=>{if(!controller.signal.aborted)setResourceError(failure.message);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});return()=>controller.abort();
  },[reload]);
  useEffect(()=>{
    if(loading||!form.project_id)return;const controller=new AbortController();setSourceError("");
    scriptApi<{storyboards:StoryboardJob[]}>("/api/storyboards?project="+form.project_id,{signal:controller.signal}).then(async data=>{
      const saved=data.storyboards.filter(board=>board.current_version_id);
      if(form.source_board_id&&!saved.some(board=>board.id===form.source_board_id)){const detail=await scriptApi<BoardDetail>("/api/storyboards/"+form.source_board_id,{signal:controller.signal});if(detail.storyboard.project_id!==form.project_id||!detail.versions.length)throw new Error("分镜尚未保存或不属于当前项目。");saved.unshift(detail.storyboard);}
      if(controller.signal.aborted)return;setBoards(saved);if(!form.source_board_id&&saved.length)setForm(old=>({...old,source_board_id:saved[0].id,source_version_id:"",shot_number:""}));
    }).catch((failure:Error)=>{if(!controller.signal.aborted)setSourceError(failure.message);});return()=>controller.abort();
  },[loading,form.project_id,form.source_board_id,reload]);
  useEffect(()=>{
    setVersions([]);if(loading||!form.source_board_id)return;const controller=new AbortController();setSourceLoading(true);setSourceError("");
    scriptApi<BoardDetail>("/api/storyboards/"+form.source_board_id,{signal:controller.signal}).then(data=>{
      if(controller.signal.aborted)return;if(data.storyboard.project_id!==form.project_id)throw new Error("分镜与所选项目不匹配。");setVersions(data.versions);setForm(old=>({...old,source_version_id:old.source_version_id||data.versions[0]?.id||""}));
    }).catch((failure:Error)=>{if(!controller.signal.aborted)setSourceError(failure.message);}).finally(()=>{if(!controller.signal.aborted)setSourceLoading(false);});return()=>controller.abort();
  },[loading,form.project_id,form.source_board_id,reload]);
  useEffect(()=>{
    if(!sourceShots.length)return;
    if(!form.shot_number){setForm(old=>({...old,shot_number:String(sourceShots[0].number)}));return;}
    const key=form.source_board_id+":"+form.source_version_id+":"+form.shot_number;
    if(selectedShot&&sourceKey.current!==key){sourceKey.current=key;setForm(old=>({...old,prompt:selectedShot.prompt||selectedShot.visual,negative_prompt:selectedShot.negative_prompt,duration_seconds:String(Math.max(4,Math.min(12,Math.round(selectedShot.duration_seconds))))}));}
  },[sourceShots,selectedShot,form.shot_number,form.source_board_id,form.source_version_id]);
  useEffect(()=>{
    if(loading||!form.source_version_id){setHistory([]);return;}const controller=new AbortController();
    scriptApi<{shots:ShotJob[]}>("/api/shots?"+new URLSearchParams({project:form.project_id,board:form.source_board_id,version:form.source_version_id}),{signal:controller.signal}).then(data=>{if(!controller.signal.aborted)setHistory(data.shots);}).catch((failure:Error)=>{if(!controller.signal.aborted)setError(failure.message);});return()=>controller.abort();
  },[loading,form.project_id,form.source_board_id,form.source_version_id,refresh]);
  useEffect(()=>{
    if(!job||!active)return;const controller=new AbortController();let pending=false;
    const timer=setInterval(async()=>{if(pending)return;pending=true;try{const value=await scriptApi<{shot:ShotJob}>("/api/shots/"+job.id,{signal:controller.signal});if(!controller.signal.aborted){accept(value.shot);if(!activeShotStates.includes(value.shot.state))setRefresh(old=>old+1);}}catch(failure){if(!controller.signal.aborted)setError((failure as Error).message);}finally{pending=false;}},1500);
    return()=>{controller.abort();clearInterval(timer);};
  },[job?.id,active]);

  async function quote(event?:FormEvent){
    event?.preventDefault();setBusy("quote");setError("");setNotice("");
    try{
      if(!/^\d+(\.\d{1,2})?$/.test(form.price))throw new Error("请明确填写每百万输出 token 单价，免费服务可填 0。");
      const parent=job?.approved_at?job.id:job?.settings.parent_shot_id||null;
      const requestFingerprint=JSON.stringify({form,parent});if(pendingQuote.current?.fingerprint!==requestFingerprint)pendingQuote.current={fingerprint:requestFingerprint,key:crypto.randomUUID().replaceAll("-","")};
      const value=await scriptApi<{shot:ShotJob}>("/api/shots",post({...form,...canvasOriginPayload(),shot_number:Number(form.shot_number),duration_seconds:Number(form.duration_seconds),estimated_tokens:Number(form.estimated_tokens),price_cents_per_million_tokens:Math.round(Number(form.price)*100),parent_shot_id:parent,request_key:pendingQuote.current.key}));
      pendingQuote.current=null;accept(value.shot);setQuoted(fingerprint);setRefresh(old=>old+1);window.history.replaceState(null,"",canvasWorkbenchAddress("/shots?shot="+value.shot.id));setNotice("报价已保存。确认费用后，才会提交这一个镜头。");
    }catch(failure){setError((failure as Error).message);}finally{setBusy("");}
  }
  async function action(type:"confirm"|"cancel"|"query"|"publish"){
    if(!job)return;setBusy(type);setError("");setNotice("");
    try{
      const value=await scriptApi<{shot:ShotJob}>("/api/shots/"+job.id+"/"+type,post(type==="query"?{remote_id:job.remote_id||remoteId.trim()}:undefined));accept(value.shot);setRefresh(old=>old+1);
      setNotice(type==="confirm"?"费用已确认，后台将提交并查询生成进度；关闭页面后仍会继续。":type==="cancel"?"未提交的镜头已取消。":type==="query"?"已安排查询原任务，不会再次提交生成。":"视频已保存到项目素材，可在视频成片工作台中选择。");
    }catch(failure){setError((failure as Error).message);}finally{setBusy("");}
  }
  const takes=history.filter(take=>take.source.shot.number===Number(form.shot_number)&&take.id!==job?.id);
  return <main className="script-workspace shot-workspace" data-has-script={job?.state==="ready"}>
    <div className="heading"><div><p className="eyebrow">工作室 / 镜头制作</p><h1>AI 镜头</h1><p className="subtitle">从一个镜头开始，让分镜里的画面动起来。预览满意后，再保存到素材库。</p></div><Button asChild variant="outline"><a href={"/shots/batches?"+new URLSearchParams({project:form.project_id,board:form.source_board_id,version:form.source_version_id})}>整组镜头生成</a></Button><Button asChild variant="outline"><a href={form.source_board_id?"/storyboards?board="+form.source_board_id+"&version="+form.source_version_id:"/storyboards"}>查看来源分镜</a></Button></div>
    <CanvasOriginNotice action="shot" jobIds={job?[job.id]:[]}/>
    {notice&&<Alert role="status" className="script-feedback"><Save aria-hidden="true"/><AlertTitle>镜头记录已更新</AlertTitle><AlertDescription>{notice}</AlertDescription></Alert>}
    {error&&<Alert variant="destructive" className="script-feedback"><CircleAlert aria-hidden="true"/><AlertTitle>操作未完成</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
    {resourceError&&<Alert variant="destructive" className="script-feedback"><CircleAlert aria-hidden="true"/><AlertTitle>创作资源读取失败</AlertTitle><AlertDescription>{resourceError}</AlertDescription><Button variant="outline" onClick={()=>setReload(old=>old+1)}>重新读取</Button></Alert>}
    <div className="script-layout">
      <Card className="script-brief"><CardHeader><p className="eyebrow">01 / 镜头与模型</p><CardTitle>选一镜，拍一次</CardTitle><CardDescription>绑定已保存的分镜版本，单独控制这一次的画面和费用。</CardDescription></CardHeader><CardContent><form id="shot-brief" onSubmit={quote}><fieldset disabled={working||loading}><FieldGroup>
        <Choice id="shot-project" label="所属项目" value={form.project_id} options={projects.map(project=>({value:project.id,label:project.name}))} onChange={value=>change("project_id",value)} disabled={working||loading}>{!loading&&!projects.length&&<a href="/projects">先创建视频或综合项目</a>}</Choice>
        <Choice id="shot-board" label="来源分镜" value={form.source_board_id} options={boards.map(board=>({value:board.id,label:board.title}))} onChange={value=>change("source_board_id",value)} disabled={working||loading}>{!loading&&!boards.length&&<a href={"/storyboards?project="+form.project_id}>先生成并保存一版分镜</a>}</Choice>
        <Choice id="shot-version" label="分镜版本" value={form.source_version_id} options={versions.map((version,index)=>({value:version.id,label:"版本 "+(versions.length-index)+" · "+new Date(version.created_at).toLocaleString("zh-CN")}))} onChange={value=>change("source_version_id",value)} disabled={working||loading||sourceLoading}/>
        <Choice id="shot-number" label="当前镜头" value={form.shot_number} options={sourceShots.map(shot=>({value:String(shot.number),label:"镜头 "+shot.number+" · "+shot.scene}))} onChange={value=>change("shot_number",value)} disabled={working||loading||sourceLoading}/>
        <Choice id="shot-service" label="视频模型服务" value={form.connection_id} options={usable.map(service=>({value:service.id,label:service.name+" · "+service.model}))} onChange={value=>change("connection_id",value)} disabled={working||loading}><a href="/connections">{usable.length?"管理视频连接":"先添加并测试方舟视频服务"}</a>。首版使用火山方舟文生视频接口；所选模型须已开通并支持这些参数。</Choice>
        <div className="script-paired-fields"><Field><FieldLabel htmlFor="shot-duration">本次生成时长（秒）</FieldLabel><Input id="shot-duration" type="number" min={4} max={12} step={1} required value={form.duration_seconds} onChange={event=>change("duration_seconds",event.target.value)}/></Field><Choice id="shot-ratio" label="画幅" value={form.ratio} options={["16:9","9:16","1:1"].map(value=>({value,label:value}))} onChange={value=>change("ratio",value)} disabled={working||loading}/></div>
        <Choice id="shot-resolution" label="分辨率" value={form.resolution} options={["480p","720p"].map(value=>({value,label:value}))} onChange={value=>change("resolution",value)} disabled={working||loading}/>
        <Field><FieldLabel htmlFor="shot-price">每百万输出 token 单价（元）</FieldLabel><Input id="shot-price" required inputMode="decimal" value={form.price} onChange={event=>change("price",event.target.value)} placeholder="填写本模型和规格的单价"/><FieldDescription>按供应商对所选模型、分辨率与声音规格的计价填写，免费服务可明确填 0。</FieldDescription></Field>
        <Field><FieldLabel htmlFor="shot-budget">预计输出用量（token）</FieldLabel><Input id="shot-budget" required type="number" min={1000} max={50000000} step={1} value={form.estimated_tokens} onChange={event=>change("estimated_tokens",event.target.value)}/><FieldDescription>只用于报价估算，不限制供应商实际用量或支出；生成后按服务返回的用量估算，最终核对账单。</FieldDescription></Field>
      </FieldGroup></fieldset></form></CardContent><CardFooter><Button form="shot-brief" type="submit" disabled={working||loading||sourceLoading||!selectedShot||!form.connection_id||!!resourceError||!!sourceError}><Sparkles data-icon="inline-start" aria-hidden="true"/>{busy==="quote"?"正在获取…":"获取本镜头报价"}</Button></CardFooter></Card>

      <div className="script-manuscript-column">
        {sourceError&&<Alert variant="destructive"><CircleAlert aria-hidden="true"/><AlertTitle>来源读取失败</AlertTitle><AlertDescription>{sourceError}</AlertDescription><Button variant="outline" onClick={()=>setReload(old=>old+1)}>重新读取</Button></Alert>}
        {job&&<Card className="script-quote" aria-label="镜头费用确认"><CardHeader><p className="eyebrow">02 / 费用确认</p><div className="script-quote-heading"><CardTitle>{job.title}</CardTitle><Badge variant={job.state==="ready"?"success":job.state==="failed"?"destructive":"secondary"}>{shotStateLabels[job.state]}</Badge></div><CardDescription>{job.service_name} · {job.model}</CardDescription></CardHeader><CardContent><div className="shot-quote-facts"><span>{job.settings.duration_seconds} 秒 · {job.settings.ratio} · {job.settings.resolution}</span><strong>≈{money(job.estimated_cents)}</strong></div><p className="billing-note">按预计 {job.settings.estimated_tokens.toLocaleString()} 输出 token 估算。实际用量和费用可能不同；确认后只提交这一个镜头。</p>{job.completion_tokens!=null&&<p className="hint">服务报告 {job.completion_tokens.toLocaleString()} 输出 token · 用量估算 ≈{money(job.usage_estimated_cents||0)}</p>}{job.error&&<Alert variant="destructive"><CircleAlert aria-hidden="true"/><AlertTitle>{job.state==="waiting_remote"?"查询暂未完成":"需要检查"}</AlertTitle><AlertDescription>{job.error}</AlertDescription></Alert>}{job.remote_id&&<p className="shot-remote-id">供应商任务：{job.remote_id}</p>}{job.state==="quoted"&&dirty&&<p className="hint">参数已修改，请重新获取报价。</p>}{job.state==="uncertain"&&!job.remote_id&&<Field><FieldLabel htmlFor="shot-remote-id">供应商任务 ID</FieldLabel><Input id="shot-remote-id" maxLength={160} value={remoteId} onChange={event=>setRemoteId(event.target.value)} placeholder="核对供应商记录后填写"/><FieldDescription>用于取回已提交的任务，不会重新生成。</FieldDescription></Field>}</CardContent><CardFooter className="script-editor-actions">
          {job.state==="quoted"&&(job.batch_id?<Button asChild variant="outline"><a href={"/shots/batches?batch="+job.batch_id}>返回整组统一确认费用</a></Button>:<Button disabled={!!busy||dirty} onClick={()=>action("confirm")}>确认费用并生成镜头</Button>)}
          {["quoted","queued"].includes(job.state)&&(!job.batch_id||job.approved_at!=null)&&<Button variant="ghost" disabled={!!busy} onClick={()=>action("cancel")}>取消尚未提交的镜头</Button>}
          {["waiting_remote","uncertain"].includes(job.state)&&<Button variant="outline" disabled={!!busy||(!job.remote_id&&!remoteId.trim())} onClick={()=>action("query")}>查询原任务取回</Button>}
          <Button asChild variant="ghost"><a href={"/projects/"+job.project_id+"#ledger"}>查看项目与账本</a></Button>
        </CardFooter></Card>}

        <Card className="shot-screen script-manuscript"><CardHeader><p className="eyebrow">03 / 画面与预览</p><CardTitle>{selectedShot?"镜头 "+selectedShot.number+" · "+selectedShot.scene:"让画面动起来"}</CardTitle><CardDescription>{version?"来源："+version.title+" · "+new Date(version.created_at).toLocaleString("zh-CN"):"先选一版已保存的分镜，再挑一个镜头。"}</CardDescription></CardHeader><CardContent>
          {selectedShot?<div className="shot-scene"><div className="shot-scene-facts"><Badge variant="secondary">{selectedShot.framing}</Badge><Badge variant="secondary">{selectedShot.camera}</Badge><span>分镜时长 {selectedShot.duration_seconds} 秒</span></div><p>{selectedShot.visual}</p><FieldGroup><Field><FieldLabel htmlFor="shot-prompt">生成提示词</FieldLabel><Textarea id="shot-prompt" rows={5} maxLength={4000} value={form.prompt} disabled={working} onChange={event=>change("prompt",event.target.value)}/><FieldDescription>修改只用于本次生成，不改写来源分镜。此版本仅支持文字生成视频。</FieldDescription></Field><Field><FieldLabel htmlFor="shot-negative">避开内容（可选）</FieldLabel><Textarea id="shot-negative" rows={2} maxLength={1000} value={form.negative_prompt} disabled={working} onChange={event=>change("negative_prompt",event.target.value)}/><FieldDescription>作为文字描述附加到提示词中，实际遵循程度由模型决定。</FieldDescription></Field></FieldGroup></div>:<Empty><EmptyHeader><EmptyMedia variant="icon"><Film aria-hidden="true"/></EmptyMedia><EmptyTitle>{loading||sourceLoading?"正在读取分镜":"先选一个已保存的镜头"}</EmptyTitle><EmptyDescription>每次只制作一个镜头，确认费用后才会开始生成。</EmptyDescription></EmptyHeader></Empty>}
          {active&&<div className="shot-progress" role="status"><LoaderCircle aria-hidden="true" className="animate-spin"/><div><strong>{shotStateLabels[job!.state]}</strong><p>后台保存任务进度，关闭页面后仍会继续。重新载入不会重复生成。</p></div></div>}
          {job?.state==="ready"&&job.result&&<div className="shot-ready"><Video key={job.id} job={job}/>{dirty&&<p className="hint">当前预览属于上次确认的参数，编辑提示词不会替换已有视频。</p>}{Math.abs(job.result.duration_seconds-job.source.shot.duration_seconds)>0.5&&<p className="hint">视频为 {job.result.duration_seconds.toFixed(2)} 秒，来源分镜为 {job.source.shot.duration_seconds} 秒；后续可在成片时间线调整剪点。</p>}<div className="script-editor-actions">{job.published_asset_id?<Button asChild variant="outline"><a href={"/assets?asset="+job.published_asset_id}>查看镜头素材</a></Button>:<Button variant="outline" disabled={!!busy} onClick={()=>action("publish")}><Save data-icon="inline-start" aria-hidden="true"/>保存镜头到素材库</Button>}<Button asChild variant="ghost"><a href={"/api/shots/"+job.id+"/video?download=1"}>下载兼容 MP4</a></Button><Button asChild variant="ghost"><a href={"/api/shots/"+job.id+"/video?original=1&download=1"}>下载原始文件</a></Button><Button variant="ghost" disabled={working||!selectedShot} onClick={()=>quote()}>重做本镜头</Button></div>{job.published_asset_id&&<p className="hint">已关联当前项目与来源镜头。<a href={"/video?asset="+job.published_asset_id+"&project="+job.project_id}>带入视频成片</a>，再选择配音并调整剪辑；此处不会自动混音。</p>}</div>}
        </CardContent><CardFooter><p className="hint">视频保存为本地文件，预览使用兼容 MP4。原始文件保留；模型是否生成原声取决于服务，成片时可关闭原声。</p></CardFooter></Card>

        {!!takes.length&&<Card className="shot-history script-manuscript"><CardHeader><CardTitle>本镜头的制作记录</CardTitle><CardDescription>旧视频、报价和来源始终保留；当前分镜版本最多显示最近 100 次制作。</CardDescription></CardHeader><CardContent><div className="shot-take-list">{takes.map(take=><article key={take.id} className="shot-take"><div className="panel-head"><strong>{new Date(take.created_at).toLocaleString("zh-CN")}</strong><Badge variant={take.state==="ready"?"success":"secondary"}>{shotStateLabels[take.state]}</Badge></div><p>{take.settings.duration_seconds} 秒 · {take.settings.ratio} · {take.settings.resolution} · {take.model}</p>{take.state==="ready"&&take.result&&<Video job={take} history/>}<div className="script-editor-actions"><Button disabled={working} variant="outline" onClick={()=>{accept(take,true);setError("");window.history.replaceState(null,"",canvasWorkbenchAddress("/shots?shot="+take.id));}}>查看这次制作</Button>{take.published_asset_id&&<Button asChild variant="ghost"><a href={"/assets?asset="+take.published_asset_id}>查看这一版素材</a></Button>}</div></article>)}</div></CardContent></Card>}
      </div>
    </div>
  </main>;
}
