"use client";
import { AppSelect } from "@/app/components/form-controls";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { ProjectCard, ProjectKind } from "../../lib/project-types";
import { projectKindLabels } from "../components/project-context";
export default function ProjectsPage() {
  const [projects, setProjects] = useState<ProjectCard[]>([]); const [cursor, setCursor] = useState<string | null>(null);
  const [name, setName] = useState(""); const [description, setDescription] = useState(""); const [kind, setKind] = useState<ProjectKind>("video");
  const [search, setSearch] = useState(""); const [filter, setFilter] = useState(""); const [busy, setBusy] = useState(false); const [loading, setLoading] = useState(true); const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null); const url = "/api/projects?" + new URLSearchParams({ q: search, kind: filter });
  useEffect(() => {
    const controller = new AbortController(); request.current = controller; setLoading(true); setError(""); setProjects([]); setCursor(null);
    const timer = setTimeout(() => { fetch(url, { signal: controller.signal, cache: "no-store" }).then(async (response) => { const data = await response.json(); if (!response.ok) throw new Error(data.error); return data; })
      .then((data) => { if (!controller.signal.aborted) { setProjects(data.projects); setCursor(data.next_cursor); } })
      .catch((err: Error) => { if (!controller.signal.aborted) setError(err.message); }).finally(() => { if (!controller.signal.aborted) setLoading(false); }); }, 150);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [url]);
  async function more() {
    const signal = request.current?.signal; setLoading(true);
    try { const response = await fetch(url + "&before=" + cursor, { signal }); const data = await response.json(); if (!response.ok) throw new Error(data.error); if (!signal?.aborted) { setProjects((old) => [...old, ...data.projects]); setCursor(data.next_cursor); } }
    catch (err) { if (!signal?.aborted) setError((err as Error).message); } finally { if (!signal?.aborted) setLoading(false); }
  }
  async function create(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    try { const response = await fetch("/api/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, description, kind }) }); const project = await response.json(); if (!response.ok) throw new Error(project.error); window.location.assign("/projects/" + project.id); }
    catch (err) { setError((err as Error).message); setBusy(false); }
  }
  return <><header className="topbar"><div className="brand"><span className="brand-mark">P</span>Pippali AI</div><nav className="top-actions"><a href="/projects" aria-current="page">项目</a><a href="/frames">游戏动作帧</a><a href="/video">视频成片</a><a href="/assets">素材库</a></nav></header>
    <main><div className="heading"><div><p className="eyebrow">工作室 / 项目管理</p><h1>制作项目</h1><p className="subtitle">把素材、任务、版本和交付文件整理到同一个项目。</p></div></div>
      <section className="panel project-create" aria-label="创建项目"><div className="panel-head"><h2>创建项目</h2></div><form className="project-form" onSubmit={create}><fieldset disabled={busy}>
        <div className="field-row"><label>项目名称<input required maxLength={80} placeholder="例如，Ollie 第 1 集" value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label>制作类型<AppSelect aria-label="制作类型" value={kind} onChange={(e) => setKind(e.target.value as ProjectKind)}><option value="video">视频成片</option><option value="game_frames">游戏动作帧</option><option value="mixed">综合制作</option></AppSelect></label></div>
        <label>项目说明<textarea maxLength={2000} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="记录制作目标和交付要求" /></label><button className="primary" disabled={busy}>{busy ? "正在创建…" : "创建并进入项目"}</button>
      </fieldset></form></section>
      {error && <p className="error" role="alert">{error}</p>}
      <section className="panel project-list" aria-label="项目列表"><div className="panel-head"><h2>全部项目</h2></div>
        <div className="project-filters"><label>搜索项目<input type="search" maxLength={120} placeholder="名称或说明" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
          <label>按制作类型筛选<AppSelect aria-label="按制作类型筛选" value={filter} onChange={(e) => setFilter(e.target.value)}><option value="">全部类型</option><option value="video">视频成片及综合项目</option><option value="game_frames">游戏帧及综合项目</option><option value="mixed">综合制作</option></AppSelect></label></div>
        <div className="project-cards">{projects.map((project) => <a key={project.id} href={"/projects/" + project.id} className="project-card"><span>{projectKindLabels[project.kind]}</span><h2>{project.name}</h2><p>{project.description || "暂无项目说明"}</p><div>{project.task_count} 个任务 · {project.asset_count} 个素材 · {project.version_count} 个版本</div><small>当前已交付任务 {project.states.approved || 0} / {project.task_count-(project.states.cancelled||0)}{project.states.cancelled?" · 已取消 "+project.states.cancelled:""}</small></a>)}</div>
        {loading && <p className="empty-tasks" role="status">正在载入项目…</p>}{!loading && !projects.length && <p className="empty-tasks">暂无匹配项目，可以先创建一个制作项目。</p>}{cursor && <button className="text-button more-tasks" disabled={loading} onClick={more}>加载更多项目</button>}
      </section><footer>项目管理<span>素材 · 制作 · 审核 · 交付</span></footer>
    </main></>;
}
