"use client";
import { AppCheckbox, AppSelect } from "@/app/components/form-controls";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { Project, ProjectSummary, ProjectKind, ProjectVersion } from "../../../lib/project-types";
import type { Asset, AssetList } from "../../../lib/asset-types";
import { AssetPicker, fileSize, kindLabels } from "../../components/asset-picker";
import { projectKindLabels } from "../../components/project-context";
import { TaskList } from "../../components/tasks";
import { Ledger } from "../../components/billing";
import { BatchList } from "../../components/batches";
import { ProjectDeliveries } from "../../components/project-deliveries";
import { ProjectScripts } from "../../components/project-scripts";
import { ProjectVoices } from "../../components/project-voices";
import { ProjectShots } from "../../components/project-shots";
type Overview = { project: Project; summary: ProjectSummary };
type TaskChoice = { id: string; source_name: string; workflow_kind: string };
const stateLabels: Record<string, string> = { awaiting_cost_approval: "待费用批准", queued: "排队中", running: "处理中", waiting_remote: "等待远端", awaiting_review: "待审核", approved: "已交付", cancelled: "已取消", failed: "处理失败" };
async function api<T>(url: string, init?: RequestInit): Promise<T> { const response = await fetch(url, { ...init, cache: "no-store" }); const data = await response.json(); if (!response.ok) throw new Error(data.error || "项目操作失败"); return data; }
export default function ProjectPage() {
  const { id } = useParams<{ id: string }>(); const path = "/api/projects/" + id;
  const [overview, setOverview] = useState<Overview | null>(null); const [reload, setReload] = useState(0);
  const [name, setName] = useState(""); const [description, setDescription] = useState(""); const [kind, setKind] = useState<ProjectKind>("mixed"); const metaLoaded = useRef("");
  const [assets, setAssets] = useState<Asset[]>([]); const [assetCursor, setAssetCursor] = useState<string | null>(null); const [chosenAssets, setChosenAssets] = useState<Asset[]>([]);
  const [versions, setVersions] = useState<ProjectVersion[]>([]); const [versionCursor, setVersionCursor] = useState<string | null>(null);
  const [taskOpen, setTaskOpen] = useState(false); const [taskSearch, setTaskSearch] = useState(""); const [taskChoices, setTaskChoices] = useState<TaskChoice[]>([]); const [taskCursor, setTaskCursor] = useState<string | null>(null); const [chosenTasks, setChosenTasks] = useState<string[]>([]);
  const [busy, setBusy] = useState(false); const [assetBusy, setAssetBusy] = useState(false); const [versionBusy, setVersionBusy] = useState(false); const [taskBusy, setTaskBusy] = useState(false); const [error, setError] = useState(""); const [message, setMessage] = useState("");
  const taskRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController(); setError("");
    api<Overview>(path, { signal: controller.signal }).then((data) => { if (!controller.signal.aborted) { setOverview(data); if (metaLoaded.current !== id) { setName(data.project.name); setDescription(data.project.description); setKind(data.project.kind); metaLoaded.current = id; } } })
      .catch((err: Error) => { if (!controller.signal.aborted) setError(err.message); }); return () => controller.abort();
  }, [path, id, reload]);
  const summary = overview?.summary;
  const active = !!summary && ["queued", "running", "waiting_remote"].some((state) => summary.states[state] > 0);
  useEffect(() => {
    if (!active) return; const controller = new AbortController();
    const timer = setInterval(() => { api<Overview>(path, { signal: controller.signal }).then((data) => { if (!controller.signal.aborted) setOverview(data); }).catch((err: Error) => { if (!controller.signal.aborted) setError(err.message); }); }, 2000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [active, path]);
  useEffect(() => {
    if (!overview) return; const controller = new AbortController(); setAssetBusy(true);
    api<AssetList>("/api/assets?project=" + id, { signal: controller.signal }).then((data) => { if (!controller.signal.aborted) { setAssets(data.assets); setAssetCursor(data.next_cursor); } })
      .catch((err: Error) => { if (!controller.signal.aborted) setError(err.message); }).finally(() => { if (!controller.signal.aborted) setAssetBusy(false); }); return () => controller.abort();
  }, [id, !!overview, summary?.asset_count, reload]);
  useEffect(() => {
    if (!overview) return; const controller = new AbortController(); setVersionBusy(true);
    api<{ versions: ProjectVersion[]; next_cursor: string | null }>(path + "/versions", { signal: controller.signal }).then((data) => { if (!controller.signal.aborted) { setVersions(data.versions); setVersionCursor(data.next_cursor); } })
      .catch((err: Error) => { if (!controller.signal.aborted) setError(err.message); }).finally(() => { if (!controller.signal.aborted) setVersionBusy(false); }); return () => controller.abort();
  }, [path, !!overview, summary?.task_count, summary?.version_count, summary?.delivered_version_count, reload]);
  const taskUrl = "/api/runs?" + new URLSearchParams({ project: "none", q: taskSearch, ...(overview?.project.kind !== "mixed" && overview?.project.kind ? { kind: overview.project.kind } : {}) });
  useEffect(() => {
    if (!taskOpen || !overview) return; const controller = new AbortController(); taskRequest.current = controller; setTaskBusy(true);
    const timer = setTimeout(() => { api<{ runs: TaskChoice[]; next_cursor: string | null }>(taskUrl, { signal: controller.signal }).then((data) => { if (!controller.signal.aborted) { setTaskChoices(data.runs); setTaskCursor(data.next_cursor); } })
      .catch((err: Error) => { if (!controller.signal.aborted) setError(err.message); }).finally(() => { if (!controller.signal.aborted) setTaskBusy(false); }); }, 150);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [taskOpen, taskUrl, !!overview, reload]);
  async function moreTasks() { const signal = taskRequest.current?.signal; setTaskBusy(true); try { const data = await api<{ runs: TaskChoice[]; next_cursor: string | null }>(taskUrl + "&before=" + taskCursor, { signal }); if (!signal?.aborted) { setTaskChoices((old) => [...old, ...data.runs]); setTaskCursor(data.next_cursor); } } catch (err) { if (!signal?.aborted) setError((err as Error).message); } finally { if (!signal?.aborted) setTaskBusy(false); } }
  async function moreAssets() { setAssetBusy(true); try { const data = await api<AssetList>("/api/assets?project=" + id + "&before=" + assetCursor); setAssets((old) => [...old, ...data.assets]); setAssetCursor(data.next_cursor); } catch (err) { setError((err as Error).message); } finally { setAssetBusy(false); } }
  async function moreVersions() { setVersionBusy(true); try { const data = await api<{ versions: ProjectVersion[]; next_cursor: string | null }>(path + "/versions?before=" + versionCursor); setVersions((old) => [...old, ...data.versions]); setVersionCursor(data.next_cursor); } catch (err) { setError((err as Error).message); } finally { setVersionBusy(false); } }
  async function edit(event: FormEvent) { event.preventDefault(); await mutate(path, { name, description, kind }, "PATCH", "项目信息已保存。"); }
  async function mutate(url: string, body: object, method: string, text: string) {
    setBusy(true); setError(""); setMessage(""); try { await api(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); setMessage(text); setChosenAssets([]); setChosenTasks([]); setReload((n) => n + 1); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  const refreshKey = JSON.stringify(summary) + reload;
  const entry = overview?.project.kind === "game_frames" ? "/?project=" + id : "/video?project=" + id;
  return <><header className="topbar"><div className="brand"><span className="brand-mark">P</span>Pippali AI</div><nav className="top-actions"><a href="/projects">项目</a><a href="/frames">游戏动作帧</a><a href="/video">视频成片</a><a href="/assets">素材库</a></nav></header><main>
    {overview ? <><div className="heading"><div><p className="eyebrow">工作室 / 项目总览</p><h1>{overview.project.name}</h1><p className="subtitle project-description">{overview.project.description || "暂无项目说明"}</p></div><span className="status">{projectKindLabels[overview.project.kind]}</span></div>
      <div className="project-actions"><a href={"/canvas?project="+id}>创作画板</a>{overview.project.kind !== "game_frames" && <a className="button primary" href={"/video?project=" + id}>新建视频成片任务</a>}{overview.project.kind !== "video" && <a className="button primary" href={"/frames?project=" + id}>新建游戏帧任务</a>}{overview.project.kind !== "video" && <a href={"/batches?project="+id}>新建游戏帧批次</a>}{overview.project.kind !== "game_frames" && <a href={"/batches/video?project="+id}>新建视频成片批次</a>}<a href={"/assets?project=" + id}>管理项目素材</a><a href="#project-deliveries">项目交付打包</a></div>
      <section className="panel project-progress" aria-label="项目进度"><dl className="metrics project-metrics"><div><dt>制作任务</dt><dd>{summary!.task_count}</dd></div><div><dt>项目素材</dt><dd>{summary!.asset_count}</dd></div><div><dt>历史版本</dt><dd>{summary!.version_count}</dd></div><div><dt>已交付版本</dt><dd>{summary!.delivered_version_count}</dd></div></dl>
        <div className="project-progress-body"><label>当前任务交付进度 · {summary!.states.approved || 0} / {summary!.task_count-(summary!.states.cancelled||0)}<progress aria-label="当前任务交付进度" value={summary!.states.approved || 0} max={summary!.task_count-(summary!.states.cancelled||0) || 1} /></label><div className="project-state-counts">{Object.entries(summary!.states).map(([state, count]) => <span key={state}>{stateLabels[state] || state} {count}</span>)}</div></div></section>
      <details className="panel project-edit"><summary>编辑项目信息</summary><form className="project-form" onSubmit={edit}><fieldset disabled={busy}><div className="field-row"><label>项目名称<input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label><label>制作类型<AppSelect aria-label="制作类型" value={kind} onChange={(e) => setKind(e.target.value as ProjectKind)}><option value="video">视频成片</option><option value="game_frames">游戏动作帧</option><option value="mixed">综合制作</option></AppSelect></label></div><label>项目说明<textarea maxLength={2000} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} /></label><button className="primary" disabled={busy}>保存项目信息</button></fieldset></form></details>
      {message && <p className="connection-message" role="status">{message}</p>}
      <BatchList projectId={id} refreshKey={String(reload)} newKind={overview.project.kind} />
      <TaskList projectId={id} refreshKey={refreshKey} newTaskHref={entry} />
      <details className="panel project-associate" open={taskOpen} onToggle={(e) => setTaskOpen(e.currentTarget.open)}><summary>关联未归项目的任务</summary><div className="project-associate-body"><label>搜索未归项目任务<input value={taskSearch} maxLength={120} onChange={(e) => setTaskSearch(e.target.value)} /></label><fieldset disabled={busy} className="project-task-choices">{taskChoices.map((task) => <label key={task.id}><AppCheckbox checked={chosenTasks.includes(task.id)} onChange={(e) => setChosenTasks((old) => e.target.checked ? [...old, task.id] : old.filter((value) => value !== task.id))} /><span>{task.source_name}<small>{projectKindLabels[task.workflow_kind as ProjectKind]}</small></span></label>)}</fieldset>{taskBusy && <p className="hint">正在载入任务…</p>}{!taskBusy && !taskChoices.length && <p className="hint">暂无匹配的未归项目任务。</p>}{taskCursor && <button type="button" className="text-button" disabled={taskBusy} onClick={moreTasks}>加载更多待关联任务</button>}<button className="primary" disabled={busy || !chosenTasks.length || chosenTasks.length > 24} onClick={() => mutate(path + "/links", { run_ids: chosenTasks }, "POST", "任务已关联，已有版本和费用已计入项目。")}>关联所选任务</button></div></details>
      <section className="panel project-assets" aria-label="项目素材"><div className="panel-head"><h2>项目素材</h2><span>{summary!.asset_count} 项</span></div><div className="project-associate-body"><AssetPicker label="选择要加入项目的素材" kinds={["video", "image", "audio"]} selected={chosenAssets} disabled={busy} onChange={setChosenAssets} /><button type="button" className="text-button" disabled={busy || !chosenAssets.length || chosenAssets.length > 24} onClick={() => mutate(path + "/links", { asset_ids: chosenAssets.map((asset) => asset.id) }, "POST", "素材已加入项目。")}>加入所选素材</button></div>
        <div className="project-asset-rows">{assets.map((asset) => <article key={asset.id}><div><a href={"/assets?asset=" + asset.id + "&project=" + id}>{asset.name}</a><p>{kindLabels[asset.kind]} · {asset.category} · {fileSize(asset.bytes)}</p></div><button type="button" className="text-button" disabled={busy} onClick={() => mutate(path + "/links", { asset_ids: [asset.id] }, "DELETE", "素材已移出项目，原文件保留在素材库。")}>移出项目</button></article>)}</div>{!assetBusy && !assets.length && <p className="empty-tasks">可以关联已有素材，或从项目中创建任务，输入素材会自动归入项目。</p>}{assetCursor && <button className="text-button more-tasks" disabled={assetBusy} onClick={moreAssets}>加载更多项目素材</button>}</section>
      <section className="panel project-versions" aria-label="项目版本与交付"><div className="panel-head"><h2>版本与交付</h2><span>{summary!.version_count} 个版本</span></div><div className="version-rows">{versions.map((version) => {
        const workbench = (version.workflow_kind === "video" ? "/video" : "/") + "?run=" + version.run_id + "&version=" + version.revision;
        const base = "/api/runs/" + version.run_id;
        return <article key={version.run_id + version.revision}><div className="version-title"><strong>{version.source_name}</strong><span>{version.approved_at ? "已交付" : "未交付"}</span></div><p>{new Date(version.created_at).toLocaleString("zh-CN")} · {version.result.duration.toFixed(2)} 秒{version.result.frames != null ? " · " + version.result.frames + " 帧" : " · " + version.result.clip_count + " 个镜头"}</p><p className="version-reason">{version.reason || "未记录返工原因"}</p><div className="version-actions"><a href={workbench}>查看此版本</a>{version.approved_at != null && <>{version.workflow_kind === "video" && <a href={base + "/movie?revision=" + version.revision}>下载 MP4</a>}<a href={base + "/download?revision=" + version.revision}>下载交付包 ZIP</a></>}</div></article>;
      })}</div>{!versionBusy && !versions.length && <p className="empty-tasks">任务完成后，版本和已批准的交付文件会显示在这里。</p>}{versionCursor && <button className="text-button more-tasks" disabled={versionBusy} onClick={moreVersions}>加载更多项目版本</button>}</section>
      {overview.project.kind !== "game_frames" && <ProjectScripts projectId={id} />}
      {overview.project.kind !== "game_frames" && <ProjectScripts projectId={id} kind="storyboard" />}
      {overview.project.kind !== "game_frames" && <ProjectVoices projectId={id} />}
      {overview.project.kind !== "game_frames" && <ProjectShots projectId={id} />}
      <ProjectDeliveries projectId={id} refreshKey={refreshKey} />
      <Ledger projectId={id} refreshKey={refreshKey} />
    </> : !error && <p role="status">正在载入项目…</p>}{error && <p className="error project-error" role="alert">{error}</p>}<footer><a href="/projects">返回项目列表</a><span>项目管理 · 本地制作</span></footer>
  </main></>;
}
