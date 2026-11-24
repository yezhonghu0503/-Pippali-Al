"use client";
import { useEffect, useState } from "react";
import { voiceRoleLabels, voiceStateLabels, type VoiceJob } from "../../lib/voice-types";
import { Button } from "./ui/button";
import { Badge } from "./ui/badge";
export function ProjectVoices({ projectId }: { projectId: string }) {
  const [voices, setVoices] = useState<VoiceJob[]>([]); const [error, setError] = useState(""); const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout>;
    async function load() { try { const response = await fetch("/api/voices?project=" + projectId, { signal: controller.signal, cache: "no-store" }); const data = await response.json(); if (!response.ok) throw new Error(data.error); if (controller.signal.aborted) return; setVoices(data.voices); setError(""); if (data.voices.some((job: VoiceJob) => ["queued", "generating"].includes(job.state))) timer = setTimeout(load, 2000); } catch (failure) { if (!controller.signal.aborted) setError((failure as Error).message); } }
    load(); return () => { controller.abort(); clearTimeout(timer); };
  }, [projectId, reload]);
  return <section className="panel project-scripts" aria-label="项目配音"><div className="panel-head"><h2>项目配音</h2><Button asChild variant="ghost"><a href={"/voices?project=" + projectId}>新建 AI 配音</a></Button></div>
    {voices.slice(0, 20).map((job) => <article className="project-script-row" key={job.id}><div><strong>{job.source.title} · 镜头 {job.source.shot_number} · {voiceRoleLabels[job.source.role]}</strong><p>{job.settings.voice} · {job.settings.speed} 倍速 · {new Date(job.created_at).toLocaleString("zh-CN")}</p></div><Badge variant={job.state === "ready" ? "success" : "secondary"}>{job.published_asset_id ? "已存素材库" : voiceStateLabels[job.state]}</Badge><Button asChild variant="outline"><a href={"/voices?voice=" + job.id}>查看配音</a></Button>{job.published_asset_id && <Button asChild variant="ghost"><a href={"/assets?asset=" + job.published_asset_id}>查看素材</a></Button>}</article>)}
    {!voices.length && !error && <p className="empty-tasks">从已保存的分镜提取台词，生成后试听并保存到素材库。</p>}{voices.length > 20 && <p className="empty-tasks">这里显示最近 20 条，更多记录可在配音工作台查看。</p>}{error && <p role="alert" className="error">{error}<Button variant="ghost" onClick={() => setReload((old) => old + 1)}>重新读取</Button></p>}
  </section>;
}
