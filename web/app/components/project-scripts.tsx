"use client";
import { useEffect, useState } from "react";
import { scriptStateLabels } from "../../lib/script-types";
import type { CreativeJob } from "../../lib/storyboard-types";
import { Button } from "./ui/button";
import { Badge } from "./ui/badge";

export function ProjectScripts({ projectId, kind = "script" }: { projectId: string; kind?: "script" | "storyboard" }) {
  const [scripts, setScripts] = useState<CreativeJob[]>([]);
  const noun = kind === "storyboard" ? "分镜" : "剧本";
  const route = kind === "storyboard" ? "/storyboards" : "/scripts";
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError("");
    fetch("/api" + route + "?project=" + projectId, { signal: controller.signal, cache: "no-store" }).then(async (response) => {
      const data = await response.json(); if (!response.ok) throw new Error(data.error); return data;
    }).then((data) => { if (!controller.signal.aborted) setScripts(kind === "storyboard" ? data.storyboards : data.scripts); })
      .catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [projectId, reload, route, kind]);
  return <section className="panel project-scripts" aria-label={"项目" + noun}><div className="panel-head"><h2>项目{noun}</h2><Button asChild variant="ghost"><a href={route + "?project=" + projectId}>新建 AI {noun}</a></Button></div>
    {scripts.map((script) => <article key={script.id} className="project-script-row"><div><strong>{script.title || script.settings.topic.slice(0, 50)}</strong><p>{script.settings.duration_seconds} 秒 · {script.service_name} · {new Date(script.created_at).toLocaleString("zh-CN")}</p></div><Badge variant={script.current_version_id ? "success" : "secondary"}>{script.current_version_id ? "已保存" : scriptStateLabels[script.state]}</Badge><Button asChild variant="outline"><a href={route + (kind === "storyboard" ? "?board=" : "?script=") + script.id}>查看{noun}</a></Button>{script.current_version_id && <Button asChild variant="ghost"><a href={"/api" + route + "/" + script.id + "/download"}>下载</a></Button>}{kind === "script" && script.current_version_id && <Button asChild variant="ghost"><a href={"/storyboards?script=" + script.id + "&version=" + script.current_version_id}>拆解分镜</a></Button>}</article>)}
    {loading && <p className="empty-tasks" role="status">正在读取{noun}…</p>}{!loading && !scripts.length && !error && <p className="empty-tasks">为这个项目生成{noun}，修改后保存独立版本。</p>}{error && <p className="error" role="alert">{error}<Button variant="ghost" onClick={() => setReload((old) => old + 1)}>重新读取</Button></p>}
  </section>;
}
