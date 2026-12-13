"use client";
import { AppSelect } from "@/app/components/form-controls";

import { useEffect, useState } from "react";
import type { FlowDefinition } from "../../lib/flows";
import type { Version } from "../../lib/versions";

export function FlowPanel({ selectedId, snapshot, onSelect, params, trace, kind = "game_frames" }: {
  selectedId: string; snapshot?: FlowDefinition; onSelect: (flow: FlowDefinition) => void;
  params: { in_frame: string; out_frame: string; blend: string; billing_mode: string; timeline?: unknown };
  kind?: "game_frames" | "video";
  trace: Version["flow_trace"];
}) {
  const [templates, setTemplates] = useState<FlowDefinition[]>([]);
  const [components, setComponents] = useState<{ id: string; title: string; input: string; output: string }[]>([]);
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/templates", { signal: controller.signal, cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new Error("流程模板读取失败");
      return response.json();
    }).then((data) => {
      if (!controller.signal.aborted) { setTemplates(data.templates.filter((flow: FlowDefinition) => (flow.kind || "game_frames") === kind)); setComponents(data.components); }
    }).catch((err: Error) => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [kind]);

  async function save() {
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/templates", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, template_id: snapshot?.id || selectedId, params }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setTemplates((previous) => [...previous, data]);
      if (!snapshot) onSelect(data);
      setMessage("已保存为模板，新建任务时可以选用"); setName("");
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  const definition = snapshot || templates.find((item) => item.id === selectedId);
  const statusNames: Record<string, string> = { completed: "已完成", reused: "复用上游结果", awaiting_approval: "待批准导出" };
  return <section className="panel flow-panel" aria-label="流程模板">
    <div className="panel-head"><h2>流程模板</h2><span>{definition ? definition.name + " · v" + definition.version : "正在载入"}</span></div>
    <div className="flow-controls">
      {!snapshot && <label>选用模板<AppSelect aria-label="选用模板" value={selectedId} onChange={(event) => {
        const flow = templates.find((item) => item.id === event.target.value);
        if (flow) onSelect(flow);
      }}>{templates.map((flow) => <option key={flow.id} value={flow.id}>{flow.name}</option>)}</AppSelect></label>}
      <label>新模板名称<input value={name} maxLength={80} onChange={(event) => setName(event.target.value)} placeholder="保存当前步骤与参数" /></label>
      <button type="button" className="text-button" disabled={busy || !name.trim()} onClick={save}>保存为模板</button>
    </div>
    <p className="flow-note">{trace.length ? "所选版本的组件运行记录" : "运行完成后会记录每一步的执行和复用情况"}</p>
    <ol className="flow-components">{definition?.steps.map((id, index) => {
      const component = components.find((item) => item.id === id);
      const record = trace.find((item) => item.id === id);
      return <li key={id}><span className="flow-order">{index + 1}</span><strong>{component?.title || id}</strong>
        <small>{record ? statusNames[record.status] || record.status : "待运行"}</small>
        {record && <small>{(record.elapsed_ms / 1000).toFixed(2)} 秒</small>}
      </li>;
    })}</ol>
    {message && <p className="connection-message" role="status">{message}</p>}
    {error && <p className="error" role="alert">{error}</p>}
  </section>;
}
