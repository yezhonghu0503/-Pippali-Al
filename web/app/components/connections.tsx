"use client";
import { AppFileInput } from "@/app/components/form-controls";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import type { ServiceConnection } from "../../lib/connections";

export function Connections({ onChange }: { onChange: (connections: ServiceConnection[]) => void }) {
  const [items, setItems] = useState<ServiceConnection[]>([]);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/connections?kind=comfyui", { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("连接列表读取失败");
        return response.json();
      })
      .then((data) => { setItems(data.connections); onChange(data.connections); })
      .catch((err: Error) => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [onChange]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    setBusy(true); setError(""); setMessage("");
    try {
      const workflowFile = values.get("workflow");
      if (!(workflowFile instanceof File) || !workflowFile.size || workflowFile.size > 2000000) {
        throw new Error("请选择不超过 2 MB 的 API 格式工作流 JSON");
      }
      const price = String(values.get("hourly"));
      if (!/^\d+(\.\d{1,2})?$/.test(price)) throw new Error("每小时价格最多填写两位小数");
      const response = await fetch("/api/connections", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: values.get("name"), base_url: values.get("base_url"), api_key: values.get("api_key"),
          workflow: JSON.parse(await workflowFile.text()), image_node: values.get("image_node"),
          output_node: values.get("output_node"), price_per_hour_cents: Math.round(Number(price) * 100),
          expected_seconds: Number(values.get("seconds")),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      const next = [result, ...items];
      setItems(next); onChange(next); form.reset(); setExpanded(false); setMessage("连接已加密保存");
    } catch (err) {
      setError(err instanceof SyntaxError ? "工作流 JSON 格式无效" : (err as Error).message);
    } finally { setBusy(false); }
  }

  async function action(item: ServiceConnection, check: boolean) {
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/connections/" + item.id + (check ? "/check" : ""), {
        method: check ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        ...(check ? {} : { body: JSON.stringify({ enabled: !item.enabled }) }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (check) setMessage(item.name + " · 连接正常");
      else {
        const next = items.map((entry) => entry.id === item.id ? result : entry);
        setItems(next); onChange(next);
      }
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  return <section className="panel connections" aria-label="生成服务连接" id="connections">
    <div className="panel-head"><h2>生成服务连接</h2>
      <button type="button" className="text-button" onClick={() => setExpanded(!expanded)}>{expanded ? "收起配置" : "新增 ComfyUI 连接"}</button></div>
    {items.map((item) => <article className="connection-row" key={item.id}>
      <div><strong>{item.name}</strong><p>{item.base_url}</p><small>
        {item.enabled ? "已启用" : "已停用"} · {item.key_suffix ? "密钥 •••• " + item.key_suffix : "无需认证"}
        {" · 配置价格 ¥" + (item.price_per_hour_cents / 100).toFixed(2) + "/小时"}
      </small></div>
      <div className="version-actions">
        <button type="button" className="text-button" disabled={busy || !item.enabled} onClick={() => action(item, true)}>检查连接</button>
        <button type="button" className="text-button" disabled={busy} onClick={() => action(item, false)}>{item.enabled ? "停用" : "启用"}</button>
      </div>
    </article>)}
    {!items.length && !expanded && <p className="empty-tasks">添加服务地址和 API 格式工作流后，可从参考图生成视频。</p>}
    {expanded && <form className="connection-form" onSubmit={save}>
      <fieldset disabled={busy}>
        <div className="connection-fields">
          <label>连接名称<input name="name" required maxLength={80} placeholder="工作室 ComfyUI" /></label>
          <label>服务地址<input name="base_url" required type="url" placeholder="https://comfy.example.com" /></label>
          <label>API 密钥（可留空）<input name="api_key" type="password" autoComplete="new-password" maxLength={4096} /></label>
          <label>API 格式工作流 JSON<AppFileInput name="workflow" required accept=".json,application/json" /></label>
          <label>LoadImage 节点 ID<input name="image_node" required placeholder="例如 10" /></label>
          <label>视频输出节点 ID<input name="output_node" required placeholder="例如 50" /></label>
          <label>每小时价格（元）<input name="hourly" required inputMode="decimal" placeholder="请填供应商价格" /></label>
          <label>预计执行秒数<input name="seconds" required type="number" min={1} max={1800} defaultValue={120} /></label>
        </div>
        <p className="hint">使用 ComfyUI 导出的 API 格式工作流，提前配置模型、动作描述及视频规格，选定的输出节点须输出一个 MP4。Docker 访问本机服务可用 host.docker.internal。</p>
        <button className="primary" type="submit">{busy ? "正在保存…" : "加密保存连接"}</button>
      </fieldset>
    </form>}
    {message && <p className="connection-message" role="status">{message}</p>}
    {error && <p className="error" role="alert">{error}</p>}
  </section>;
}
