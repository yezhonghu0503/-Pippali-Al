"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, ArrowRight, RefreshCw, Film, Images, CheckCheck, Clapperboard, Library, Play, History, ChevronRight, HardDrive, AudioLines, FileText } from "lucide-react";
import type { StudioOverview, StudioTask, StudioAsset } from "../../lib/studio-types";
import { Button } from "./ui/button";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "./ui/tabs";
import { Skeleton } from "./ui/skeleton";
import { Alert, AlertTitle, AlertDescription } from "./ui/alert";
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription, EmptyMedia, EmptyContent } from "./ui/empty";
import { StudioStatus } from "./studio-status";
import { StudioMedia } from "./studio-media";
import { NewProduction } from "./studio-shell";
const taskHref = (task: StudioTask) => (task.workflow_kind === "video" ? "/video" : "/frames") + "?run=" + task.id;
const historyHref = (task: StudioTask) => taskHref(task) + (task.workflow_kind === "video" ? "&history=1" : "#versions");
function Thumbnail({ task }: { task: StudioTask }) {
  const [failed, setFailed] = useState(false);
  return <div className="task-thumbnail">{task.workflow_kind === "game_frames" && task.revision && !failed
    ? <img loading="lazy" src={"/api/runs/" + task.id + "/preview?revision=" + task.revision} alt="" onError={() => setFailed(true)} />
    : task.workflow_kind === "video" ? <Film aria-hidden="true" /> : <Images aria-hidden="true" />}</div>;
}
function QuickActions({ task }: { task: StudioTask }) {
  return <div className="task-quick-actions"><Button variant="ghost" size="icon-sm" asChild><a href={taskHref(task)} aria-label={(task.revision ? "预览：" : "查看任务：") + task.source_name} title={task.revision ? "预览" : "查看任务"}><Play aria-hidden="true" /></a></Button>{task.revision && <Button variant="ghost" size="icon-sm" asChild><a href={historyHref(task)} aria-label={"版本历史：" + task.source_name} title="版本历史"><History aria-hidden="true" /></a></Button>}</div>;
}
function Tasks({ tasks, review }: { tasks: StudioTask[]; review?: boolean }) {
  return tasks.length ? <div className="studio-task-list">{tasks.map(task => <div className="studio-task-row" key={task.id}><a className="studio-task-main" href={taskHref(task)}><Thumbnail task={task} /><div className="studio-task-title"><strong>{task.source_name}</strong><span>{task.project_name || "未归项目"} / {task.workflow_kind === "video" ? "视频成片" : "游戏动作帧"}</span></div><StudioStatus state={task.state} /><span className="studio-task-time">{task.result ? task.result.duration.toFixed(1) + " 秒" : new Date(task.queued_at).toLocaleDateString("zh-CN")}</span><ArrowUpRight className="task-arrow" aria-hidden="true" /></a><QuickActions task={task} /></div>)}</div>
    : <Empty><EmptyHeader><EmptyMedia variant="icon"><CheckCheck aria-hidden="true" /></EmptyMedia><EmptyTitle>{review ? "这边都已处理妥当" : "开始第一条制作"}</EmptyTitle><EmptyDescription>{review ? "新的制作结果会在这里等你审核。" : "添加素材，制作视频成片或游戏动作帧。"}</EmptyDescription></EmptyHeader>{!review && <EmptyContent><NewProduction /></EmptyContent>}</Empty>;
}
function AssetPreview({ asset }: { asset: StudioAsset }) {
  const [failed, setFailed] = useState(false);
  const src = "/api/assets/" + asset.id + "/file";
  return <div className={"home-asset-visual asset-kind-" + asset.kind}>{!failed && asset.kind === "image" ? <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} /> : !failed && asset.kind === "video" ? <video src={src} preload="metadata" muted playsInline aria-hidden="true" onError={() => setFailed(true)} /> : <div className="home-asset-placeholder">{asset.kind === "audio" ? <AudioLines aria-hidden="true" /> : asset.kind === "image" ? <Images aria-hidden="true" /> : asset.kind === "document" ? <FileText aria-hidden="true" /> : <Film aria-hidden="true" />}<span>{failed ? "预览暂不可用" : asset.kind === "document" ? "文字素材" : "音频素材"}</span></div>}<span className="home-asset-type">{{ image: "图片素材", video: "镜头素材", audio: "声音素材", document: "文档素材" }[asset.kind]}</span><span className="home-asset-open"><ArrowUpRight aria-hidden="true" /></span></div>;
}
export default function StudioHome() {
  const [data, setData] = useState<StudioOverview | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false), [previewFailed, setPreviewFailed] = useState(false), [tab, setTab] = useState("recent");
  const records = useRef<HTMLDetailsElement>(null);
  const load = useCallback(async (signal?: AbortSignal) => {
    setBusy(true);
    try { const response = await fetch("/api/studio", { cache: "no-store", signal }); const value = await response.json(); if (!response.ok) throw new Error(value.error || "暂时无法载入工作室"); if (!signal?.aborted) { setData(value); setError(""); } }
    catch (err) { if (!signal?.aborted) setError((err as Error).message); } finally { if (!signal?.aborted) setBusy(false); }
  }, []);
  useEffect(() => { const c = new AbortController(); void load(c.signal); const focus = () => void load(c.signal); window.addEventListener("focus", focus); return () => { c.abort(); window.removeEventListener("focus", focus); }; }, [load]);
  const processing = (data?.states.queued || 0) + (data?.states.running || 0) + (data?.states.waiting_remote || 0);
  useEffect(() => { if (!processing) return; const c = new AbortController(); const timer = setInterval(() => void load(c.signal), 5000); return () => { c.abort(); clearInterval(timer); }; }, [processing, load]);
  const featured = data?.featured;
  useEffect(() => setPreviewFailed(false), [featured?.id, featured?.revision]);
  function showAllReviews() { setTab("review"); if (records.current) { records.current.open = true; records.current.scrollIntoView({ block: "start" }); } }
  return <main className="studio-overview">
    <div className="overview-heading"><div><h1>接着上次的灵感。</h1><p className="studio-subtitle">{processing ? processing + " 个任务正在制作，完成后可在这里继续审核。" : "作品与素材都在这里，随时继续创作。"}</p></div><NewProduction /></div>
    {error && <Alert variant="destructive"><AlertTitle>工作室载入失败</AlertTitle><AlertDescription>{error}<Button variant="outline" size="sm" onClick={() => load()} disabled={busy}>重新载入</Button></AlertDescription></Alert>}
    {!data && !error && <div className="studio-loading" aria-label="正在载入工作室"><Skeleton className="h-64 w-full" /><Skeleton className="h-12 w-full" /><Skeleton className="h-12 w-full" /></div>}
    {data && <><div className="home-creation-grid">
      {featured ? <section className="continue-project glass-surface" aria-label="继续上次的创作"><div className="section-heading featured-heading"><h2>继续创作</h2><span><Film aria-hidden="true" />{featured.workflow_kind === "video" ? "视频成片" : "游戏动作帧"}</span></div><div className="continue-preview" data-kind={featured.workflow_kind}>
        {featured.workflow_kind === "video" ? <StudioMedia key={featured.id + featured.revision} src={"/api/runs/" + featured.id + "/preview?revision=" + featured.revision} label="最近成片预览" /> : !previewFailed ? <img src={"/api/runs/" + featured.id + "/preview?revision=" + featured.revision} alt="最近游戏动作循环预览" onError={() => setPreviewFailed(true)} /> : <div className="preview-fallback"><Clapperboard aria-hidden="true" /><span>预览暂不可用</span><a href={taskHref(featured)}>打开任务检查文件</a></div>}
      </div><div className="continue-info"><div><h3>{featured.source_name}</h3><p className="featured-project">{featured.project_name || "独立制作"} · {featured.result?.duration.toFixed(1)} 秒</p></div><Button variant="outline" asChild><a href={taskHref(featured)}>{featured.state === "awaiting_review" ? "继续审核" : "查看作品"}<ArrowUpRight data-icon="inline-end" aria-hidden="true" /></a></Button></div></section>
      : <section className="glass-surface first-production" aria-label="开始制作"><div className="section-heading featured-heading"><h2>下一部作品，从这里开始</h2></div><Empty><EmptyHeader><EmptyMedia variant="icon"><Clapperboard /></EmptyMedia><EmptyTitle>为灵感，留一个位置</EmptyTitle><EmptyDescription>选择素材，确认运行报价，预览完成后继续审核。</EmptyDescription></EmptyHeader><EmptyContent><Button asChild variant="outline"><a href="/assets">选择素材<ArrowUpRight data-icon="inline-end" /></a></Button></EmptyContent></Empty></section>}
      <aside className="decision-desk glass-surface" aria-label="等待处理的事项"><div className="decision-heading"><h2>待你审核</h2><span>{data.states.awaiting_review || 0}</span></div>
        {data.review.length ? <div className="decision-list">{data.review.slice(0, 3).map(task => <div className="decision-row" key={task.id}><a className="decision-main" href={taskHref(task)}><Thumbnail task={task} /><span><strong>{task.source_name}</strong><small>{task.workflow_kind === "video" ? "视频成片" : "游戏动作帧"} · 待审核</small></span><ArrowUpRight className="task-arrow" aria-hidden="true" /></a><QuickActions task={task} /></div>)}</div>
          : <Empty><EmptyHeader><EmptyMedia variant="icon"><CheckCheck /></EmptyMedia><EmptyTitle>暂时没有待审作品</EmptyTitle><EmptyDescription>可以继续新创作，或整理已有素材。</EmptyDescription></EmptyHeader></Empty>}
        <div className="task-reassurance"><CheckCheck aria-hidden="true" /><span>看过预览，再放心交付。</span>{data.review.length > 3 && <Button variant="link" size="sm" onClick={showAllReviews}>查看全部</Button>}</div>
        <div className="home-creation-links"><a href="/video"><Clapperboard aria-hidden="true" /><span><strong>制作一条视频</strong><small>镜头、声音与字幕，自然组合</small></span><ChevronRight aria-hidden="true" /></a><a href="/frames"><Images aria-hidden="true" /><span><strong>打磨一组动作</strong><small>循环、抠像与图集，逐帧呈现</small></span><ChevronRight aria-hidden="true" /></a></div>
      </aside></div>
      <section className="home-assets-section" aria-label="最近素材"><div className="section-heading"><h2>最近的素材</h2><Button variant="ghost" size="sm" asChild><a href="/assets">打开素材库<ArrowUpRight data-icon="inline-end" aria-hidden="true" /></a></Button></div><div className="home-asset-grid">{data.recent_assets?.map(asset => <a className="home-asset-card glass-surface" key={asset.id} href={"/assets?asset=" + asset.id}><AssetPreview asset={asset} /><div className="home-asset-caption"><h3 title={asset.name}>{asset.name}</h3><p>{asset.category} · {(asset.bytes / 1024 / 1024).toFixed(1)} MB</p></div></a>)}<a href="/assets" className="home-library glass-surface"><span className="folder-object" aria-hidden="true"><span /></span><h3>给灵感，留个位置。</h3><p>整理素材，让下一次创作更顺手。</p><span className="home-library-link">我的素材库<ArrowUpRight aria-hidden="true" /></span></a></div></section>
      {!!data.attention?.length && <section className="home-attention" aria-label="需要处理的任务">{data.attention.map(task => <a key={task.id} href={taskHref(task)}><span>{task.source_name}</span><StudioStatus state={task.state} /><ArrowUpRight aria-hidden="true" /></a>)}</section>}
      <details className="panel home-records" ref={records}><summary>制作记录与项目档案<span>{data.totals.runs} 个任务 · {data.totals.projects} 个项目</span></summary><section className="overview-tasks" id="production-records" aria-label="制作任务概览"><div className="section-heading"><h2>制作记录</h2><Button variant="ghost" size="sm" disabled={busy} onClick={() => load()}><RefreshCw data-icon="inline-start" aria-hidden="true" />{busy ? "正在刷新" : "刷新"}</Button></div><Tabs value={tab} onValueChange={setTab}><TabsList><TabsTrigger value="recent">最近制作</TabsTrigger><TabsTrigger value="review">待审核 {data.states.awaiting_review || 0}</TabsTrigger></TabsList><TabsContent value="review"><Tasks tasks={data.review} review /></TabsContent><TabsContent value="recent"><Tasks tasks={data.recent} /></TabsContent></Tabs><div className="overview-summary"><span>{data.totals.runs} 个任务 / {processing} 个制作中 / {data.states.awaiting_cost_approval || 0} 个待确认报价</span><a href="/batches">查看制作批次<ArrowRight aria-hidden="true" /></a></div></section>
      <section className="overview-projects" aria-label="最近项目"><div className="section-heading"><h2>项目档案</h2><Button variant="ghost" size="sm" asChild><a href="/projects">管理项目<ArrowRight data-icon="inline-end" aria-hidden="true" /></a></Button></div>{data.projects.length ? <div className="studio-project-grid">{data.projects.map(project => <a className="project-entry" key={project.id} href={"/projects/" + project.id}><h3>{project.name}</h3><div><p>{project.task_count} 个任务 / {project.approved_count} 个已交付</p><ArrowUpRight aria-hidden="true" /></div></a>)}</div> : <Empty><EmptyHeader><EmptyTitle>为作品建立一个项目</EmptyTitle><EmptyDescription>集中整理素材、版本和交付记录。</EmptyDescription></EmptyHeader><EmptyContent><Button variant="outline" asChild><a href="/projects">创建项目</a></Button></EmptyContent></Empty>}</section></details>
      <footer className="studio-home-footer"><span><HardDrive aria-hidden="true" />本地工作室 · {data.totals.assets} 个素材</span><span>创作有序，灵感自由。</span></footer>
    </>}
  </main>;
}
