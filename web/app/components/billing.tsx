"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import type { Quote } from "../../lib/billing";
import { scriptStateLabels, type ScriptJob } from "../../lib/script-types";
import type { StoryboardJob } from "../../lib/storyboard-types";
import { voiceStateLabels, type VoiceJob } from "../../lib/voice-types";
import {shotStateLabels,type ShotJob} from "../../lib/shot-types";

export function money(cents: number) {
  return "¥" + (cents / 100).toFixed(2);
}

export function CostApproval({ quote, dirty, disabled, onConfirm, kind = "game_frames" }: {
  quote: Quote; dirty: boolean; disabled: boolean; onConfirm: () => void; kind?: "game_frames" | "video";
}) {
  return <section className="panel cost-approval" aria-label="运行前报价" id="cost-quote">
    <div className="panel-head"><h2>运行前报价</h2><span>{quote.mode === "comfyui" ? "ComfyUI 真实生成" : quote.mode === "mock_gpu" ? "模拟 GPU" : "本地处理"}</span></div>
    <div className="quote-content">
      {quote.mode === "mock_gpu" && <p className="billing-note">模拟 GPU 使用演示价格，实际支出为 ¥0.00。</p>}
      {quote.mode === "comfyui" && <p className="billing-note">按连接中配置的单价和时长估算。服务执行时间与供应商收费可能不同，完成后请核对账单。</p>}
      <dl className="quote-lines">
        {quote.mode === "mock_gpu" && <div><dt>模拟 GPU · 预计 120 秒 · ¥3.90/小时</dt><dd>≈{money(quote.estimated_cents)}</dd></div>}
        {quote.mode === "comfyui" && <div><dt>ComfyUI · 1 次工作流 · 预计 {quote.expected_seconds} 秒 · {money(quote.price_per_hour_cents || 0)}/小时</dt><dd>≈{money(quote.estimated_cents)}</dd></div>}
        <div><dt>{kind === "video" ? "本地视频拼接、混音、字幕与成片导出" : "本地抠像、循环处理与图集导出"}</dt><dd>≈¥0.00</dd></div>
        <div className="quote-total"><dt>{quote.mode === "mock_gpu" ? "模拟费用合计" : "预计费用合计"}</dt><dd>≈{money(quote.estimated_cents)}</dd></div>
      </dl>
      {quote.status === "pending" ? <>
        <p className="hint">{dirty ? "参数已修改，请重新获取报价。" : "确认这次报价后，任务才会开始执行。"}</p>
        <button type="button" className="primary" disabled={disabled || dirty} onClick={onConfirm}>确认报价并运行</button>
      </> : <p className="hint">
        {quote.approved_at ? "已由本机确认 · " + new Date(quote.approved_at).toLocaleString("zh-CN") : "报价已作废"}
      </p>}
    </div>
  </section>;
}

type LedgerData = {
  entries: (Quote & { source_name: string; workflow_kind: string })[];
  script_entries: ScriptJob[];
  storyboard_entries: StoryboardJob[];
  voice_entries: VoiceJob[];
  shot_entries: ShotJob[];
  totals: { simulated_cents: number; local_cents: number; quote_count: number; service_estimated_cents: number; unsettled_count: number };
};

const labels: Record<Quote["status"], string> = {
  pending: "待批准", approved: "已批准", completed: "已完成", failed: "失败", superseded: "已作废", cancelled: "已取消",
};

export function Ledger({ runId, projectId, refreshKey }: { runId?: string; projectId?: string; refreshKey: string }) {
  const [data, setData] = useState<LedgerData | null>(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    setData(null);
    const query = new URLSearchParams(); if (runId) query.set("run", runId); if (projectId) query.set("project", projectId);
    fetch("/api/ledger?" + query, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("账本读取失败，请刷新后重试");
        return response.json() as Promise<LedgerData>;
      })
      .then((next) => {
        if (!controller.signal.aborted) setData(next);
      })
      .catch((err: Error) => {
        if (!controller.signal.aborted) setError(err.message);
      });
    return () => controller.abort();
  }, [runId, projectId, refreshKey, reload]);

  return <section className="panel ledger" aria-label="费用账本" id="ledger">
    <div className="panel-head"><h2>{runId ? "任务账本" : projectId ? "项目账本" : "工作室账本"}</h2>
      <span>{data ? data.totals.quote_count + " 次报价" : "费用记录"}</span></div>
    {data && <>
      <dl className="metrics billing-totals">
        <div><dt>已核对支出</dt><dd>{money(data.totals.local_cents)}</dd></div>
        <div><dt>模拟 GPU 结算合计</dt><dd>{money(data.totals.simulated_cents)}</dd></div>
        <div><dt>真实服务执行估算</dt><dd>≈{money(data.totals.service_estimated_cents)}</dd></div>
      </dl>
      <p className="billing-note">模拟金额单独记账。升级前的历史运行未记录费用。</p>
      {!!data.totals.unsettled_count && <p className="billing-note">{data.totals.unsettled_count} 次真实任务的供应商费用待核对。</p>}
      {data.entries.length ? <div className="ledger-scroll"><table>
        <thead><tr><th>任务 / 状态</th><th>模式</th><th>报价</th><th>结算</th><th>运行历时</th><th>费用批准</th><th>产出</th></tr></thead>
        <tbody>{data.entries.map((entry) => <tr key={entry.id}>
          <td><span className="ledger-source" title={entry.source_name}>{entry.source_name}</span><small>{labels[entry.status]}{entry.error ? " · " + entry.error : ""}</small></td>
          <td>{entry.mode === "comfyui" ? "ComfyUI" : entry.mode === "mock_gpu" ? "模拟 GPU" : "本地"}
            {entry.gpu_seconds > 0 && <small>{entry.mode === "comfyui" ? "服务执行" : "模拟"} {entry.gpu_seconds} 秒</small>}
            {entry.estimated_usage_cents != null && <small>执行估算 ≈{money(entry.estimated_usage_cents)}</small>}
          </td>
          <td>≈{money(entry.estimated_cents)}</td>
          <td>{entry.actual_cents == null ? "—" : money(entry.actual_cents)}
            {entry.mode === "comfyui" && entry.actual_cents == null && ["completed", "failed"].includes(entry.status) &&
              <Reconcile quoteId={entry.id} onDone={() => setReload((value) => value + 1)} />}
            {entry.settlement_note && <small>{entry.settlement_note}</small>}
          </td>
          <td>{entry.elapsed_ms == null ? "—" : (entry.elapsed_ms / 1000).toFixed(1) + " 秒"}</td>
          <td>{entry.approved_at ? <>{entry.approved_by}<small>{new Date(entry.approved_at).toLocaleString("zh-CN")}</small></> : entry.status === "pending" ? "待确认" : "未批准"}</td>
          <td>{entry.revision ? <a href={(entry.workflow_kind === "video" ? "/video" : "/") + "?run=" + entry.run_id + "&version=" + entry.revision}>查看产出版本</a> : "—"}</td>
        </tr>)}</tbody>
      </table></div> : !data.script_entries?.length && !data.storyboard_entries?.length && !data.voice_entries?.length && !data.shot_entries?.length && <p className="empty-tasks">获取运行报价后，会在这里记录费用和批准结果。</p>}
      {data.totals.quote_count > 100 && <p className="billing-note">展示最近 100 次报价，合计包含全部记录。</p>}
      {[{ title: "AI 剧本", path: "/scripts?script=", entries: data.script_entries || [] }, { title: "AI 分镜", path: "/storyboards?board=", entries: data.storyboard_entries || [] }].filter((group) => group.entries.length).map((group) => <div className="script-ledger" key={group.title}><h3>{group.title} · 最近 50 次报价</h3><p className="billing-note">用量估算采用填写的单价和服务报告的 token 数，核对供应商账单后才计入已核对支出。</p><div className="ledger-scroll"><table>
        <thead><tr><th>创作 / 状态</th><th>服务与模型</th><th>生成前估算</th><th>用量估算</th><th>已核对支出</th><th>费用批准</th></tr></thead><tbody>{group.entries.map((entry) => <tr key={entry.id}>
          <td><a className="ledger-source" href={group.path + entry.id}>{entry.title || entry.settings.topic.slice(0, 40)}</a><small>{scriptStateLabels[entry.state]}{entry.error ? " · " + entry.error : ""}</small></td>
          <td>{entry.service_name}<small>{entry.model}</small></td><td>≈{money(entry.estimated_cents)}</td>
          <td>{entry.usage_estimated_cents == null ? entry.approved_at ? "待核对" : "尚未调用" : "≈" + money(entry.usage_estimated_cents)}{entry.prompt_tokens != null && <small>输入 {entry.prompt_tokens} / 输出 {entry.completion_tokens} token</small>}</td>
          <td>{entry.actual_cents == null ? "—" : money(entry.actual_cents)}{entry.approved_at != null && ["ready", "failed", "uncertain"].includes(entry.state) && entry.actual_cents == null && <Reconcile quoteId={entry.id} onDone={() => setReload((old) => old + 1)} />}{entry.settlement_note && <small>{entry.settlement_note}</small>}</td>
          <td>{entry.approved_at ? <>本机确认<small>{new Date(entry.approved_at).toLocaleString("zh-CN")}</small></> : "未批准"}</td>
        </tr>)}</tbody></table></div></div>)}
      {!!data.voice_entries?.length && <div className="script-ledger"><h3>AI 配音 · 最近 500 条</h3><p className="billing-note">字符估算采用提交文字和填写的字符单价，不等同于供应商账单；按 token 或时长计费的服务不适用此估算口径。</p><div className="ledger-scroll"><table><thead><tr><th>配音 / 状态</th><th>服务 / 音色</th><th>字符与报价</th><th>生成后估算</th><th>已核对支出</th><th>批准时间</th></tr></thead><tbody>{data.voice_entries.map((entry) => <tr key={entry.id}><td><a href={"/voices?voice=" + entry.id}>{entry.title}</a><small>{voiceStateLabels[entry.state]}{entry.error ? " · " + entry.error : ""}</small></td><td>{entry.service_name}<small>{entry.model} · {entry.settings.voice}</small></td><td>{entry.settings.characters} 字符<small>≈{money(entry.estimated_cents)}</small></td><td>{entry.usage_estimated_cents == null ? entry.submitted_at ? "待核对" : "尚未调用" : "≈" + money(entry.usage_estimated_cents)}</td><td>{entry.actual_cents == null ? "—" : money(entry.actual_cents)}{entry.approved_at != null && ["ready", "failed", "uncertain"].includes(entry.state) && entry.actual_cents == null && <Reconcile quoteId={entry.id} onDone={() => setReload((old) => old + 1)} />}{entry.settlement_note && <small>{entry.settlement_note}</small>}</td><td>{entry.approved_at ? new Date(entry.approved_at).toLocaleString("zh-CN") : "未批准"}</td></tr>)}</tbody></table></div></div>}
      {!!data.shot_entries?.length&&<div className="script-ledger"><h3>AI 镜头 · 最近 100 次报价</h3><p className="billing-note">生成前按预计输出 token 和填写单价估算；用量估算采用供应商返回的有效 token 数，最终以核对账单为准。</p><div className="ledger-scroll"><table><thead><tr><th>镜头 / 状态</th><th>服务与规格</th><th>生成前估算</th><th>用量估算</th><th>已核对支出</th><th>批准时间</th></tr></thead><tbody>{data.shot_entries.map(entry=><tr key={entry.id}><td><a href={"/shots?shot="+entry.id}>{entry.title}</a><small>{shotStateLabels[entry.state]}{entry.error?" · "+entry.error:""}</small></td><td>{entry.service_name}<small>{entry.model}</small><small>{entry.settings.duration_seconds} 秒 · {entry.settings.ratio} · {entry.settings.resolution}</small></td><td>≈{money(entry.estimated_cents)}</td><td>{entry.usage_estimated_cents==null?entry.submitted_at?"待核对":"尚未调用":"≈"+money(entry.usage_estimated_cents)}{entry.completion_tokens!=null&&<small>输出 {entry.completion_tokens} token</small>}</td><td>{entry.actual_cents==null?"—":money(entry.actual_cents)}{entry.submitted_at!=null&&["ready","failed","uncertain"].includes(entry.state)&&entry.actual_cents==null&&<Reconcile quoteId={entry.id} onDone={()=>setReload(old=>old+1)}/>}<small>{entry.settlement_note}</small></td><td>{entry.approved_at?new Date(entry.approved_at).toLocaleString("zh-CN"):"未批准"}</td></tr>)}</tbody></table></div></div>}
    </>}
    {error && <p className="error" role="alert">{error}</p>}
  </section>;
}

function Reconcile({ quoteId, onDone }: { quoteId: string; onDone: () => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      const data = new FormData(event.currentTarget);
      const amount = String(data.get("amount"));
      if (!/^\d+(\.\d{1,2})?$/.test(amount)) throw new Error("金额最多填写两位小数");
      const response = await fetch("/api/ledger/" + quoteId, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actual_cents: Math.round(Number(amount) * 100), note: data.get("note") }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      onDone();
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }
  return <details className="reconcile"><summary>核对账单</summary><form onSubmit={save}>
    <label>账单金额（元）<input name="amount" required inputMode="decimal" /></label>
    <label>核对依据<input name="note" required maxLength={300} /></label>
    <button type="submit" className="text-button" disabled={busy}>确认记账</button>
    {error && <p role="alert">{error}</p>}
  </form></details>;
}
