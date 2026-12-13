"use client";
import { AppSelect } from "@/app/components/form-controls";
import { useEffect, useState } from "react";
import type { ProjectOption } from "../../lib/project-types";
export const projectKindLabels = { video: "视频成片", game_frames: "游戏动作帧", mixed: "综合制作" };
export function ProjectSelector({ value, onChange, kind, label = "所属项目", disabled = false, emptyLabel = "未归项目" }: {
  value: string; onChange: (id: string) => void; kind?: string; label?: string; disabled?: boolean; emptyLabel?: string;
}) {
  const [projects, setProjects] = useState<ProjectOption[]>([]); const [error, setError] = useState(""); const [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError("");
    fetch("/api/projects?choices=1" + (kind ? "&kind=" + kind : ""), { signal: controller.signal, cache: "no-store" }).then(async (response) => {
      const data = await response.json(); if (!response.ok) throw new Error(data.error); return data.projects;
    }).then((items) => { if (!controller.signal.aborted) setProjects(items); })
      .catch((err: Error) => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [kind]);
  return <label className="project-selector">{label}<AppSelect aria-label={label} value={value} disabled={disabled || loading || !!error} onChange={(e) => onChange(e.target.value)}>
    <option value="">{loading ? "载入项目…" : emptyLabel}</option>
    {value && !projects.some((project) => project.id === value) && <option value={value}>当前项目</option>}
    {projects.map((project) => <option key={project.id} value={project.id}>{project.name} · {projectKindLabels[project.kind]}</option>)}
  </AppSelect>{error && <span className="hint" role="alert">{error}</span>}</label>;
}
export function ProjectContext({ kind, value, onChange, runId, assignedId, onAssigned, disabled }: {
  kind: string; value: string; onChange: (id: string) => void; runId?: string; assignedId?: string | null;
  onAssigned: (id: string | null) => void; disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [message, setMessage] = useState("");
  async function save() {
    if (!runId) return; setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/runs/" + runId + "/project", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ project_id: value || null }) });
      const next = await response.json(); if (!response.ok) throw new Error(next.error);
      onAssigned(next.project_id); setMessage("项目归属已保存，任务与历史版本已更新。");
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }
  return <section className="panel project-context" aria-label="项目归属"><div className="project-context-controls">
    <ProjectSelector value={value} kind={kind} onChange={(id) => { onChange(id); setMessage(""); setError(""); }} disabled={disabled || busy} />
    {runId && <button className="text-button" type="button" onClick={save} disabled={disabled || busy || value === (assignedId || "")}>{busy ? "正在保存…" : "保存项目归属"}</button>}
    {value && <a href={"/projects/" + value}>查看项目</a>}<a href="/projects">管理项目</a>
  </div>{message && <p className="connection-message" role="status">{message}</p>}{error && <p className="error" role="alert">{error}</p>}</section>;
}
