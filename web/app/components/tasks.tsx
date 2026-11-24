"use client";

import { useEffect, useRef, useState } from "react";

type Task = { id: string; source_name: string; state: keyof typeof statusText; queued_at: number; workflow_kind: string };
const statusText = { awaiting_cost_approval: "待费用批准", queued: "排队中", running: "处理中", waiting_remote: "等待远端", awaiting_review: "待审核", approved: "已交付", cancelled: "已取消", failed: "处理失败" };

async function api<T = Task>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: "no-store" });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "请求失败，请重试");
  return result;
}

export function TaskList({ activeId, refreshKey, newTaskHref = "/frames", projectId }: { activeId?: string; refreshKey: string; newTaskHref?: string; projectId?: string }) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const listRequest = useRef<AbortController | null>(null);
  const baseUrl = "/api/runs" + (projectId ? "?project=" + projectId : "");

  useEffect(() => {
    const controller = new AbortController();
    listRequest.current = controller;
    setBusy(false);
    setError("");
    setTasks([]); setCursor(null);
    api<{ runs: Task[]; next_cursor: string | null }>(baseUrl, { signal: controller.signal })
      .then((response) => {
        if (!controller.signal.aborted) {
          setTasks(response.runs);
          setCursor(response.next_cursor);
        }
      })
      .catch((err: Error) => {
        if (!controller.signal.aborted) setError(err.message);
      });
    return () => controller.abort();
  }, [refreshKey, baseUrl]);

  const activeIds = tasks.filter((task) => task.state === "queued" || task.state === "running" || task.state === "waiting_remote").map((task) => task.id).join(",");
  useEffect(() => {
    if (!activeIds) return;
    const controller = new AbortController();
    const timer = setInterval(async () => {
      try {
        const updates = await Promise.all(activeIds.split(",").map((id) => api("/api/runs/" + id, { signal: controller.signal })));
        if (!controller.signal.aborted) {
          setTasks((previous) => previous.map((task) => updates.find((update) => update.id === task.id) || task));
        }
      } catch (err) {
        if (!controller.signal.aborted) setError((err as Error).message);
      }
    }, 2500);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [activeIds, refreshKey, baseUrl]);

  async function loadMore() {
    if (!cursor) return;
    const signal = listRequest.current?.signal;
    setBusy(true);
    setError("");
    try {
      const response = await api<{ runs: Task[]; next_cursor: string | null }>(baseUrl + (projectId ? "&" : "?") + "before=" + encodeURIComponent(cursor), { signal });
      if (signal?.aborted) return;
      setTasks((previous) => [...previous, ...response.runs.filter((task) => !previous.some((item) => item.id === task.id))]);
      setCursor(response.next_cursor);
    } catch (err) {
      if (!signal?.aborted) setError((err as Error).message);
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }

  return <section className="panel task-list" aria-label="制作任务">
    <div className="panel-head"><h2>制作任务</h2><a href={newTaskHref}>新建任务</a></div>
    {tasks.length ? <div className="task-rows">{tasks.map((task) =>
      <a href={(task.workflow_kind === "video" ? "/video" : "/frames") + "?run=" + task.id} key={task.id} className={activeId === task.id ? "selected-task" : ""} aria-current={activeId === task.id ? "page" : undefined}>
        <strong>{task.source_name}</strong><span>{statusText[task.state]}</span>
        <time>{new Date(task.queued_at).toLocaleString("zh-CN")}</time>
      </a>)}</div> : <p className="empty-tasks">{error ? "暂时无法载入任务" : "上传第一段视频，开始制作。"}</p>}
    {cursor && <button className="more-tasks text-button" disabled={busy} onClick={loadMore}>{busy ? "正在载入…" : "加载更多任务"}</button>}
    {error && <p className="error" role="alert">{error}</p>}
  </section>;
}
