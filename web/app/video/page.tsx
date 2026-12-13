"use client";
import { AppFileInput, AppSelect } from "@/app/components/form-controls";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Alert,AlertTitle,AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Card,CardHeader,CardTitle,CardContent,CardFooter } from "../components/ui/card";
import { Dialog,DialogTrigger,DialogContent,DialogHeader,DialogTitle,DialogDescription,DialogClose } from "../components/ui/dialog";
import { StudioStatus } from "../components/studio-status";
import { StudioMedia } from "../components/studio-media";
import { ReviewTimeline } from "../components/review-timeline";
import { Check,Download,History,Film,CheckCheck,MessageCircle } from "lucide-react";
import type { Timeline } from "../../lib/timeline";
import type { FlowDefinition } from "../../lib/flows";
import type { Quote } from "../../lib/billing";
import type { Version, VersionResult } from "../../lib/versions";
import { TaskList } from "../components/tasks";
import { FlowPanel } from "../components/flow";
import { CostApproval, Ledger } from "../components/billing";
import { TimelineEditor } from "../components/timeline";
import type { Asset } from "../../lib/asset-types";
import { AssetPicker } from "../components/asset-picker";
import { ProjectContext } from "../components/project-context";
import { ReworkFeedback } from "../components/feedback-context";
import type { FeedbackContextData } from "../../lib/delivery-types";

type Run = { id: string; source_name: string; state: string; batch:{id:string;name:string}|null; assembly:{id:string;title:string;source_board_id:string;source_version_id:string}|null; workflow_kind: string; revision: string | null; quote: Quote; project_id: string | null;
  result: VersionResult | null; flow_snapshot: FlowDefinition; pending_reason: string; error: string | null };
const empty = (): Timeline => ({ version: 1, shots: [], audio: [], subtitles: [] });
const labels: Record<string, string> = { awaiting_cost_approval: "待费用批准", queued: "排队中", running: "处理中", awaiting_review: "待审核", approved: "已交付", cancelled: "已取消", failed: "处理失败" };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: "no-store" });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "请求失败");
  return body;
}

export default function VideoPage() {
  const player = useRef<HTMLVideoElement>(null);
  const editing = useRef<HTMLDetailsElement>(null);
  const reasonInput = useRef<HTMLTextAreaElement>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [run, setRun] = useState<Run | null>(null);
  const [timeline, setTimeline] = useState<Timeline>(empty);
  const [videos, setVideos] = useState<File[]>([]);
  const [audio, setAudio] = useState<File[]>([]);
  const [libraryVideos, setLibraryVideos] = useState<Asset[]>([]);
  const [libraryAudio, setLibraryAudio] = useState<Asset[]>([]);
  const [projectId, setProjectId] = useState("");
  const [feedbackId, setFeedbackId] = useState("");
  const [title, setTitle] = useState("Ollie 本地成片");
  const [template, setTemplate] = useState("ollie_local");
  const [versions, setVersions] = useState<Version[]>([]);
  const [selected, setSelected] = useState("");
  const [compared, setCompared] = useState("");
  const [reason, setReason] = useState("");
  const [stage, setStage] = useState("auto");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const active = run?.state === "queued" || run?.state === "running";
  const disabled = busy || loading || active;

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    setProjectId(query.get("project") || "");
    setHistoryOpen(query.get("history") === "1");
    const id = query.get("run");
    if (!id) {
      const assetId = query.get("asset");
      if (!assetId) { setLoading(false); return; }
      const controller = new AbortController();
      api<{ asset: Asset }>("/api/assets/" + assetId, { signal: controller.signal }).then(({ asset }) => {
        if (asset.deleted_at || asset.kind === "image") throw new Error("请选择视频或音频素材");
        if (asset.kind === "video") { setLibraryVideos([asset]); updateShots([], [asset]); }
        else { setLibraryAudio([asset]); updateAudio([], [asset]); }
      }).catch((err: Error) => { if (!controller.signal.aborted) setError(err.message); })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
      return () => controller.abort();
    }
    const controller = new AbortController();
    api<Run>("/api/runs/" + id, { signal: controller.signal }).then((task) => {
      if (task.workflow_kind !== "video") { window.location.replace("/" + window.location.search); return; }
      setRun(task); setTitle(task.source_name); setTimeline(task.flow_snapshot.params.timeline as Timeline);
      setFeedbackId(task.quote?.feedback_id || "");
      setProjectId(task.project_id || "");
      setReason(task.pending_reason); setSelected(query.get("version") || "");
    }).catch((err: Error) => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!run?.id) return;
    const controller = new AbortController();
    api<{ versions: Version[] }>("/api/runs/" + run.id + "/versions", { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setVersions(data.versions); })
      .catch((err: Error) => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [run?.id, run?.revision, run?.state]);

  useEffect(() => {
    if (!run?.id || !active) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const next = await api<Run>("/api/runs/" + run!.id, { signal: controller.signal });
        if (!controller.signal.aborted) { setRun(next); if (next.state === "failed") setReason(next.pending_reason); }
      } catch (err) { if (!controller.signal.aborted) setError((err as Error).message); }
      if (!controller.signal.aborted) timer = setTimeout(poll, 1000);
    }
    timer = setTimeout(poll, 700);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [run?.id, active]);

  const viewed = versions.find((item) => item.revision === (selected || run?.revision));
  useEffect(() => setCurrentTime(0), [viewed?.revision]);
  const compare = versions.find((item) => item.revision === compared && item.revision !== viewed?.revision);
  const dirty = run && (JSON.stringify(timeline) !== JSON.stringify(run.flow_snapshot.params.timeline) ||
    (run.state === "awaiting_cost_approval" && feedbackId !== (run.quote?.feedback_id || "")) ||
    reason.trim() !== (run.state === "awaiting_cost_approval" ? run.pending_reason : ""));
  const asset = (version: Version, name: string) => "/api/runs/" + run?.id + "/" + name + "?revision=" + version.revision;

  function names(local: File[], saved: Asset[], other: string[]) {
    const result = [...local, ...saved].map((item) => item.name);
    if (new Set([...result, ...other]).size !== result.length + other.length) { setError("素材文件名重复，请选择不同名称的文件"); return null; }
    setError(""); return result;
  }
  function updateShots(local: File[], saved: Asset[]) {
    const files = names(local, saved, [...audio, ...libraryAudio].map((item) => item.name)); if (!files) return false;
    setTimeline((old) => ({ ...old, shots: files.map((file) => old.shots.find((item) => item.file === file) || { file, in: 0, out: null, keep_audio: true }) })); return true;
  }
  function updateAudio(local: File[], saved: Asset[]) {
    const files = names(local, saved, [...videos, ...libraryVideos].map((item) => item.name)); if (!files) return false;
    setTimeline((old) => ({ ...old, audio: files.map((file, index) => old.audio.find((item) => item.file === file) || { file, start: 0, in: 0, out: null, gain_db: 0, kind: index === 0 ? "voice" : "music" }) })); return true;
  }

  async function mutate(body: object) {
    if (!run) return;
    return api<Run>("/api/runs/" + run.id, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      let task: Run;
      if (run) {
        task = (await mutate(stage === "export" ? { action: "reexport", revision: run.revision } :
          { action: "review", timeline, in_frame: null, out_frame: null, blend: 0, billing_mode: "local", rerun_from: stage, reason, feedback_id: feedbackId || null }))!;
      } else {
        if (!videos.length && !libraryVideos.length) throw new Error("请先上传或从素材库选择镜头视频");
        const body = new FormData();
        body.append("title", title); body.append("template_id", template); body.append("timeline", JSON.stringify(timeline));
        body.append("project_id", projectId);
        videos.forEach((file) => body.append("videos", file));
        audio.forEach((file) => body.append("audio", file));
        libraryVideos.forEach((asset) => body.append("video_asset_ids", asset.id));
        libraryAudio.forEach((asset) => body.append("audio_asset_ids", asset.id));
        task = await api<Run>("/api/video-runs", { method: "POST", body });
        window.history.replaceState(null, "", "/video?run=" + task.id);
      }
      setRun(task); setReason(task.pending_reason); setSelected("");
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  async function confirm(cost: boolean) {
    setBusy(true); setError("");
    try {
      const task = await mutate(cost ? { action: "approve_cost", quote_id: run?.quote.id } : { action: "approve", revision: run?.revision });
      if (task) { setRun(task); setReason(""); setSelected(""); }
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }
  function applyFeedback(context: FeedbackContextData) {
    setFeedbackId(context.feedback.id); setReason(context.reason); setStage("auto");
  }

  return <>
    <header className="topbar"><div className="brand"><span className="brand-mark">P</span>Pippali AI</div>
      <nav className="top-actions"><a href="/projects">项目</a><a href={"/batches/video"+(projectId?"?project="+projectId:"")}>批量成片</a><a href="/frames">游戏动作帧</a><a href="/assets">素材库</a><a href="#ledger">费用账本</a><a href={projectId ? "/video?project=" + projectId : "/video"}>新建成片</a></nav></header>
    <main className="video-workbench" data-mode={run?"review":"new"}>
      <div className="heading"><div><h1>{run?.source_name||"创建视频成片"}</h1>
        <p className="subtitle">{run ? "检查画面与衔接，留下你的决定。" : "用本地镜头、配音和字幕编排时间线，审核后交付成片。"}</p></div>
        <div className="video-heading-actions">{run&&<StudioStatus state={run.state}/>}</div></div>
      {(error||run?.error)&&<Alert variant="destructive"><AlertTitle>制作操作未完成</AlertTitle><AlertDescription>{error||run?.error}</AlertDescription></Alert>}

      {run && <ReworkFeedback runId={run.id} quotedFeedbackId={run.quote?.feedback_id} activeId={feedbackId} onApply={applyFeedback} onDetach={() => setFeedbackId("")} disabled={!!disabled}
        onLoad={(context) => { if (!context.can_rework) { setFeedbackId(""); return; } setFeedbackId(context.feedback.id); if (run.quote?.feedback_id !== context.feedback.id) { applyFeedback(context); setSelected(context.feedback.revision); } }} />}
      {run?.assembly&&<p className="hint batch-message">来自自动组装草稿：<a href={"/assemble?draft="+run.assembly.id}>{run.assembly.title}</a> · <a href={"/storyboards?board="+run.assembly.source_board_id+"&version="+run.assembly.source_version_id}>查看来源分镜版本</a></p>}
      {run?.batch&&<p className="hint batch-message">所属批次：<a href={"/batches/"+run.batch.id}>{run.batch.name}</a></p>}
      <div className="video-workspace">
        <section className="panel review-screen" aria-label="成片预览">
          <div className="panel-head"><h2>成片预览</h2><span>1080P · 24 FPS</span></div>
          {!!versions.length && <div className="version-selectors">
            <label>查看版本<AppSelect aria-label="查看版本" value={viewed?.revision || ""} onChange={(e) => setSelected(e.target.value)}>
              {versions.map((item, index) => <option key={item.revision} value={item.revision}>版本 {versions.length - index}{item.approved_at ? " · 已交付" : ""}</option>)}</AppSelect></label>
            <label>对比版本<AppSelect aria-label="对比版本" value={compare?.revision || ""} onChange={(e) => setCompared(e.target.value)}>
              <option value="">不对比</option>{versions.filter((item) => item.revision !== viewed?.revision).map((item) =>
                <option key={item.revision} value={item.revision}>版本 {versions.length - versions.indexOf(item)}</option>)}</AppSelect></label>
          </div>}
          <div className={"video-previews" + (compare ? " two-videos" : "")}>
            {viewed ? <div><StudioMedia playerRef={player} onTimeUpdate={(event)=>setCurrentTime(event.currentTarget.currentTime)} key={viewed.revision} src={asset(viewed, "preview")} label="成片预览播放器" />
              <p className="hint">{viewed.result.duration.toFixed(2)} 秒 · {viewed.result.clip_count} 个镜头 · {viewed.result.subtitle_count} 条字幕</p></div>
              : <div className="placeholder"><strong>{active ? "正在渲染成片" : "等待成片预览"}</strong><p>先获取零元报价并确认运行。</p></div>}
            {compare && <div><video src={asset(compare, "preview")} controls preload="metadata" aria-label="对比版本播放器" /><p className="hint">{compare.result.duration.toFixed(2)} 秒 · 对比版本</p></div>}
          </div>
          {viewed && <div className="review-footer">
            <p>{viewed.reason || "本地视频版本"}</p>
            {viewed.approved_at != null ? <div className="version-actions"><Button variant="outline" asChild><a href={asset(viewed,"movie")}><Download data-icon="inline-start" aria-hidden="true"/>下载 MP4</a></Button><Button asChild><a href={asset(viewed,"download")}>下载视频交付包 ZIP ↓</a></Button></div>
              : viewed.revision === run?.revision && run?.state === "awaiting_review" && <span className="hint">预览确认后，使用「批准并导出」通过本版审核。</span>}
          </div>}
          {run&&viewed?.revision===run.revision&&["awaiting_review","approved"].includes(run.state)&&<ReviewTimeline value={run.flow_snapshot.params.timeline as Timeline} currentTime={currentTime} previewSrc={asset(viewed,"preview")} onSeek={(time)=>{if(player.current){player.current.currentTime=time;setCurrentTime(time);}}}/>}
        </section>
        <Card className="video-inspector" aria-label="成片信息"><CardHeader><span className="review-decision-icon"><CheckCheck aria-hidden="true"/></span><CardTitle>{viewed ? "这一版，准备好了吗？" : "制作信息"}</CardTitle></CardHeader><CardContent><p className="review-intro">{viewed ? "检查画面、衔接与字幕，再决定通过或返工。" : "编排镜头并确认报价，预览完成后在这里审核。"}</p><dl><div><dt>当前查看版本</dt><dd>{viewed?"版本 "+(versions.length-versions.indexOf(viewed)):"尚未生成"}</dd></div><div><dt>画面规格</dt><dd>1920 × 1080 / 24 FPS</dd></div><div><dt>时长与镜头</dt><dd>{viewed?viewed.result.duration.toFixed(2)+" 秒 / "+viewed.result.clip_count+" 个镜头":"添加素材后生成"}</dd></div><div><dt>中英字幕</dt><dd>{viewed?viewed.result.subtitle_count+" 条字幕":"支持双语字幕"}</dd></div><div><dt>审核状态</dt><dd>{viewed?.approved_at?"该版本已审核通过":viewed?"该版本尚未审核":"等待制作"}</dd></div></dl><div className="review-tip"><MessageCircle aria-hidden="true"/><p>留意镜头衔接、字幕和声音，<br/>有修改意见可以直接返工。</p></div></CardContent><CardFooter><div className="review-decisions">{viewed&&viewed.revision===run?.revision&&run?.state==="awaiting_review"&&<><Button size="lg" disabled={disabled||!!dirty} onClick={()=>confirm(false)}><Check data-icon="inline-start" aria-hidden="true"/>批准并导出</Button><p className="review-decision-note">{dirty?"参数已更改，请先获取新报价并制作，或恢复原参数。":"仅批准当前版本，确认后开始导出。"}</p></>}{viewed&&<Button variant="outline" disabled={!!disabled} onClick={()=>{if(editing.current){editing.current.open=true;editing.current.scrollIntoView({behavior:"auto",block:"start"});reasonInput.current?.focus({preventScroll:true});}}}>添加返工意见</Button>}<Dialog open={historyOpen} onOpenChange={setHistoryOpen}><DialogTrigger asChild><Button variant="outline" disabled={!versions.length}><History data-icon="inline-start" aria-hidden="true"/>版本历史</Button></DialogTrigger><DialogContent><DialogHeader><DialogTitle>成片版本历史</DialogTitle><DialogDescription>选择历史版本预览。已通过审核的版本仍可下载。</DialogDescription></DialogHeader><div className="video-history-list">{versions.map((version,index)=><div key={version.revision}><span><strong>版本 {versions.length-index}</strong><small>{version.reason||"首次制作"}</small></span><DialogClose asChild><Button variant="outline" size="sm" onClick={()=>setSelected(version.revision)}>查看{version.approved_at?"已审核":"未审核"}版本</Button></DialogClose></div>)}</div></DialogContent></Dialog></div></CardFooter></Card>
      </div>
      <details className="panel workspace-admin" open={!run}><summary>项目归属</summary>      <ProjectContext kind="video" value={projectId} onChange={setProjectId} runId={run?.id} assignedId={run?.project_id} disabled={!!disabled}
        onAssigned={(project_id) => setRun((old) => old ? { ...old, project_id } : old)} />
</details>
      {run?.quote?.status==="pending"&&<CostApproval kind="video" quote={run.quote} dirty={!!dirty} disabled={!!disabled} onConfirm={()=>confirm(true)}/>}
      <details ref={editing} className="panel video-timeline-disclosure" open={!run}><summary>时间线编排与返工参数<span>编辑镜头、声音与字幕 / 最长 60 秒</span></summary>
          <form className="video-form" onSubmit={submit}>
            <fieldset disabled={disabled}>
              {!run && <><label>任务名称<input maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
                <label>镜头视频 MP4<AppFileInput multiple accept="video/mp4,.mp4" onChange={(e) => {
                  const files = Array.from(e.target.files || []); if (updateShots(files, libraryVideos)) setVideos(files);
                }} /></label>
                <label>配音 / 配乐 / 音效<AppFileInput multiple accept=".wav,.mp3,.m4a" onChange={(e) => {
                  const files = Array.from(e.target.files || []); if (updateAudio(files, libraryAudio)) setAudio(files);
                }} /></label>
                <AssetPicker label="从素材库选择镜头" kinds={["video"]} selected={libraryVideos} disabled={!!disabled}
                  projectId={projectId || undefined}
                  onChange={(assets) => { if (updateShots(videos, assets)) setLibraryVideos(assets); }} />
                <AssetPicker label="从素材库选择音频" kinds={["audio"]} selected={libraryAudio} disabled={!!disabled}
                  projectId={projectId || undefined}
                  onChange={(assets) => { if (updateAudio(audio, assets)) setLibraryAudio(assets); }} />
                <p className="hint">每个文件最多 32 MB，总计最多 128 MB。上传的素材会自动收录。</p></>}
              {run && <label>重跑起点<AppSelect aria-label="重跑起点" value={stage} onChange={(e) => {
                setStage(e.target.value);
                if (["render", "review", "export"].includes(e.target.value)) setTimeline(run.flow_snapshot.params.timeline as Timeline);
              }}><option value="auto">自动 · 只运行变化的步骤</option><option value="source">导入素材及下游</option>
                <option value="timeline">时间线及下游</option><option value="render">渲染及下游</option><option value="review">仅重新审核已有成片</option>
                <option value="export" disabled={run.state !== "approved"}>重新打包交付</option></AppSelect></label>}
              <TimelineEditor value={timeline} onChange={setTimeline} disabled={!!disabled || ["render", "review", "export"].includes(stage)} />
              {run && <label>返工原因<textarea ref={reasonInput} aria-label="返工原因" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></label>}
              <button type="submit" className="primary submit" disabled={disabled}>{stage === "export" ? "重新打包交付" : "获取成片运行报价"}</button>
            </fieldset>
          </form>

      </details>
      <details className="panel workspace-tools"><summary>流程模板与制作任务</summary>      <TaskList activeId={run?.id} projectId={run ? run.project_id || undefined : projectId || undefined} refreshKey={(run?.id || "") + (run?.state || "")} newTaskHref={projectId ? "/video?project=" + projectId : "/video"} />
      <FlowPanel kind="video" selectedId={template} snapshot={run?.flow_snapshot} trace={viewed?.flow_trace || []}
        params={{ in_frame: "", out_frame: "", blend: "0", billing_mode: "local", timeline }}
        onSelect={(flow) => { setTemplate(flow.id); if ((flow.params.timeline as Timeline)?.shots.length) setTimeline(flow.params.timeline as Timeline); }} />
</details>
      <details className="panel workspace-tools"><summary>运行报价与费用账本</summary>{run?.quote&&run.quote.status!=="pending"&&<CostApproval kind="video" quote={run.quote} dirty={!!dirty} disabled={!!disabled} onConfirm={()=>confirm(true)}/>}<Ledger runId={run?.id} refreshKey={(run?.state||"")+(run?.quote?.id||"")}/></details>
      <footer>本地视频成片 <span>时间线 · 配音 · 配乐 · 中英字幕</span></footer>
    </main>
  </>;
}
