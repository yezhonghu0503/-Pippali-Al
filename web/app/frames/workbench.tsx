"use client";
import { AppSelect } from "@/app/components/form-controls";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import type { Version } from "../../lib/versions";
import type { BillingMode, Quote } from "../../lib/billing";
import { CostApproval, Ledger } from "../components/billing";
import { Connections } from "../components/connections";
import type { ServiceConnection } from "../../lib/connections";
import { FlowPanel } from "../components/flow";
import { TaskList } from "../components/tasks";
import type { FlowDefinition } from "../../lib/flows";
import type { Asset } from "../../lib/asset-types";
import { AssetPicker } from "../components/asset-picker";
import { ProjectContext } from "../components/project-context";
import { ReworkFeedback } from "../components/feedback-context";
import type { FeedbackContextData } from "../../lib/delivery-types";

type Run = {
  id: string;
  source_name: string;
  state: "awaiting_cost_approval" | "queued" | "running" | "waiting_remote" | "awaiting_review" | "approved" | "failed" | "cancelled";
  action: "review" | "approve";
  in_frame: number | null;
  out_frame: number | null;
  blend: number;
  revision: string | null;
  result: { in_frame: number; out_frame: number; duration: number; frames: number; cols: number; rows: number } | null;
  error: string | null;
  queued_at: number;
  pending_reason: string;
  quote: Quote | null;
  input_kind: "video" | "image";
  remote_job: { state: string; prompt_id: string | null } | null;
  flow_snapshot: FlowDefinition;
  workflow_kind: string;
  project_id: string | null;
  batch: {id:string;name:string}|null;
};

const statusText = {
  awaiting_cost_approval: "待费用批准",
  queued: "排队中",
  running: "处理中",
  waiting_remote: "等待远端",
  awaiting_review: "待审核",
  approved: "已交付",
  failed: "处理失败",
  cancelled: "已取消",
};

async function api<T = Run>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: "no-store" });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "请求失败，请重试");
  return result;
}

export default function Page() {
  const [run, setRun] = useState<Run | null>(null);
  const [video, setVideo] = useState<File | null>(null);
  const [libraryInput, setLibraryInput] = useState<Asset | null>(null);
  const [projectId, setProjectId] = useState("");
  const [feedbackId, setFeedbackId] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [blend, setBlend] = useState("0");
  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reason, setReason] = useState("");
  const [versions, setVersions] = useState<Version[]>([]);
  const [selectedRevision, setSelectedRevision] = useState("");
  const [compareRevision, setCompareRevision] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [billingMode, setBillingMode] = useState<BillingMode>("local");
  const [connections, setConnections] = useState<ServiceConnection[]>([]);
  const [connectionId, setConnectionId] = useState("");
  const [templateId, setTemplateId] = useState("game_frames_auto");
  const [rerunFrom, setRerunFrom] = useState("auto");

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    setProjectId(query.get("project") || "");
    const id = query.get("run");
    if (!id) {
      const assetId = query.get("asset");
      if (assetId) {
        const controller = new AbortController();
        api<{ asset: Asset }>("/api/assets/" + assetId, { signal: controller.signal }).then(({ asset }) => {
          if (asset.deleted_at || asset.kind === "audio") throw new Error("请选择视频或图片素材");
          setLibraryInput(asset); if (asset.kind === "image") setBillingMode("comfyui");
        }).catch((err: Error) => { if (!controller.signal.aborted) setError(err.message); })
          .finally(() => { if (!controller.signal.aborted) setLoading(false); });
        return () => controller.abort();
      }
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    api("/api/runs/" + encodeURIComponent(id), { signal: controller.signal })
      .then((existing) => {
        if (existing.workflow_kind === "video") {
          window.location.replace("/video" + window.location.search);
          return;
        }
        setRun(existing);
        setFeedbackId(existing.quote?.feedback_id || "");
        setProjectId(existing.project_id || "");
        setStart(existing.in_frame?.toString() ?? "");
        setEnd(existing.out_frame?.toString() ?? "");
        setBlend(String(existing.blend));
        setReason(existing.pending_reason);
        setBillingMode(existing.quote?.mode ?? "local");
        setConnectionId(existing.quote?.connection_id || "");
        setSelectedRevision(new URLSearchParams(window.location.search).get("version") || "");
        setRerunFrom(existing.quote?.rerun_from || "auto");
      })
      .catch((err: Error) => {
        if (!controller.signal.aborted) setError(err.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  const id = run?.id;
  const active = run?.state === "queued" || run?.state === "running" || run?.state === "waiting_remote";
  useEffect(() => {
    if (run?.quote?.status === "pending") {
      document.getElementById("cost-quote")?.scrollIntoView({ block: "center" });
    }
  }, [run?.quote?.id, run?.quote?.status]);
  useEffect(() => {
    if (run?.state === "failed") setReason(run.pending_reason);
  }, [run?.state, run?.pending_reason]);
  useEffect(() => {
    setHistoryError("");
    if (!id) {
      setVersions([]);
      return;
    }
    const controller = new AbortController();
    api<{ versions: Version[] }>("/api/runs/" + id + "/versions", { signal: controller.signal })
      .then((response) => {
        if (!controller.signal.aborted) setVersions(response.versions);
      })
      .catch((err: Error) => {
        if (!controller.signal.aborted) setHistoryError(err.message);
      });
    return () => controller.abort();
  }, [id, run?.revision, run?.state]);

  useEffect(() => {
    if (!id || !active) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const next = await api("/api/runs/" + id, { signal: controller.signal });
        if (!controller.signal.aborted) {
          setRun(next);
          setError("");
        }
      } catch (err) {
        if (!controller.signal.aborted) setError((err as Error).message);
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, 1100);
    }
    timer = setTimeout(poll, 800);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [id, active]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      const params = { in_frame: start, out_frame: end, blend, reason, billing_mode: billingMode,
        feedback_id: feedbackId || null,
        connection_id: connectionId, template_id: templateId, rerun_from: rerunFrom };
      let next: Run;
      if (run) {
        next = await api("/api/runs/" + run.id, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(rerunFrom === "export"
            ? { action: "reexport", revision: run.revision } : { action: "review", ...params }),
        });
      } else {
        if (!video && !libraryInput) throw new Error("请先上传或从素材库选择输入文件");
        const body = new FormData();
        if (libraryInput) body.append("asset_id", libraryInput.id);
        else body.append("video", video!);
        body.append("project_id", projectId);
        Object.entries(params).forEach(([key, value]) => body.append(key, value ?? ""));
        next = await api("/api/runs", { method: "POST", body });
        window.history.replaceState(null, "", "?run=" + next.id);
        setVideo(null);
      }
      setRun(next);
      setReason(next.pending_reason);
      setSelectedRevision("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  async function approve() {
    if (run?.state !== "awaiting_review") return;
    setSubmitting(true);
    setError("");
    try {
      setRun(await api("/api/runs/" + run.id, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "approve", revision: run.revision }),
      }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  async function approveCost() {
    if (!run?.quote) return;
    setSubmitting(true);
    setError("");
    try {
      setRun(await api("/api/runs/" + run.id, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "approve_cost", quote_id: run.quote.id }),
      }));
      setReason("");
      setSelectedRevision("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  async function resumeRemote() {
    if (!run) return;
    setSubmitting(true);
    try {
      setRun(await api("/api/runs/" + run.id, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "resume_remote" }),
      }));
    } catch (err) {
      setError((err as Error).message);
    } finally { setSubmitting(false); }
  }

  function newRun() {
    const assigned = run?.project_id || "";
    window.history.replaceState(null, "", "/frames" + (assigned ? "?project=" + assigned : ""));
    setProjectId(assigned);
    setRun(null);
    setVideo(null);
    setLibraryInput(null);
    setFeedbackId("");
    setStart("");
    setEnd("");
    setBlend("0");
    setError("");
    setReason("");
    setSelectedRevision("");
    setCompareRevision("");
    setBillingMode("local");
    setConnectionId("");
    setRerunFrom("auto");
    setTemplateId("game_frames_auto");
  }

  const viewed = versions.find((version) => version.revision === (selectedRevision || run?.revision));
  const compared = versions.find((version) => version.revision === compareRevision && version.revision !== viewed?.revision);
  const result = viewed?.result;
  const revision = "?revision=" + (viewed?.revision || "");
  const assetPath = "/api/runs/" + run?.id;
  const disabled = loading || submitting || active;
  const stage = run?.state === "approved" ? 3 : run?.state === "awaiting_review" || run?.action === "approve" ? 2 : 1;
  const dirty = run && (start !== (run.in_frame?.toString() ?? "") ||
    end !== (run.out_frame?.toString() ?? "") || blend !== String(run.blend) ||
    reason.trim() !== (run.state === "awaiting_cost_approval" ? run.pending_reason : "") ||
    billingMode !== (run.quote?.mode ?? "local") ||
    (run.state === "awaiting_cost_approval" && feedbackId !== (run.quote?.feedback_id || "")) ||
    (billingMode === "comfyui" && connectionId !== run.quote?.connection_id));
  const currentReview = viewed?.revision === run?.revision && run?.state === "awaiting_review";
  function versionLabel(version: Version) {
    return "版本 " + (versions.length - versions.indexOf(version));
  }
  function applyFeedback(context: FeedbackContextData) {
    setFeedbackId(context.feedback.id); setReason(context.reason); setBillingMode("local"); setRerunFrom("auto");
  }

  return (
    <>
      <header className="topbar">
        <div className="brand"><span className="brand-mark" aria-hidden="true">P</span> Pippali AI</div>
        <div className="top-actions"><a href="/projects">项目</a><a href="/batches">批量任务</a><a href="/video">视频成片</a><a href="/assets">素材库</a><a href="#connections">连接</a><a href="#ledger">费用账本</a><div className="top-note"><span /> 本地工作室</div></div>
      </header>
      <main>
        <div className="heading">
          <div><p className="eyebrow">工作台 / 游戏美术</p><h1>游戏动作帧</h1>
            <p className="subtitle">从品红底视频制作循环动画，审核后导出可交付图集。</p></div>
          <span className={"status " + (run?.state ?? "")} aria-live="polite">
            <span />{loading ? "载入中" : run ? statusText[run.state] : "新任务"}
          </span>
        </div>
        <ProjectContext kind="game_frames" value={projectId} onChange={setProjectId} runId={id} assignedId={run?.project_id} disabled={!!disabled}
          onAssigned={(project_id) => setRun((old) => old ? { ...old, project_id } : old)} />
        {run && <ReworkFeedback runId={run.id} quotedFeedbackId={run.quote?.feedback_id} activeId={feedbackId} onApply={applyFeedback} onDetach={() => setFeedbackId("")} disabled={!!disabled}
          onLoad={(context) => { if (!context.can_rework) { setFeedbackId(""); return; } setFeedbackId(context.feedback.id); if (run.quote?.feedback_id !== context.feedback.id) { applyFeedback(context); setSelectedRevision(context.feedback.revision); } }} />}
        <TaskList activeId={id} projectId={run ? run.project_id || undefined : projectId || undefined} refreshKey={(id || "") + (run?.state || "")} newTaskHref={projectId ? "/frames?project=" + projectId : "/frames"} />
        <FlowPanel selectedId={templateId} snapshot={run?.flow_snapshot} trace={viewed?.flow_trace || []}
          params={{ in_frame: start, out_frame: end, blend, billing_mode: billingMode }}
          onSelect={(flow) => {
            setTemplateId(flow.id); setStart(flow.params.in_frame?.toString() ?? "");
            setEnd(flow.params.out_frame?.toString() ?? ""); setBlend(String(flow.params.blend));
            if ((billingMode === "comfyui") !== (flow.params.billing_mode === "comfyui")) { setVideo(null); setLibraryInput(null); }
            setBillingMode(flow.params.billing_mode as BillingMode);
          }} />
        <ol className="steps" aria-label="制作进度">
          {["输入与参数", "循环审核", "图集交付"].map((name, i) => (
            <li key={name} className={stage >= i + 1 ? "reached" : ""} aria-current={stage === i + 1 ? "step" : undefined}>
              <span>0{i + 1}</span>{name}
            </li>
          ))}
        </ol>
        {run?.batch && <p className="hint batch-message">所属批次：<a href={"/batches/"+run.batch.id}>{run.batch.name}</a></p>}
        <div className="workspace">
          <section className="panel review" aria-labelledby="preview-title">
            <div className="panel-head"><h2 id="preview-title">循环预览</h2><span>90 × 90 PX</span></div>
            {versions.length > 0 && <div className="version-selectors">
              <label>查看版本<AppSelect aria-label="查看版本" value={viewed?.revision || ""} onChange={(event) => setSelectedRevision(event.target.value)}>
                {versions.map((version) => <option key={version.revision} value={version.revision}>
                  {versionLabel(version)}{version.revision === run?.revision ? " · 当前" : ""}{version.approved_at ? " · 已交付" : ""}
                </option>)}
              </AppSelect></label>
              <label>对比版本<AppSelect aria-label="对比版本" value={compared?.revision || ""} onChange={(event) => setCompareRevision(event.target.value)}>
                <option value="">不对比</option>
                {versions.filter((version) => version.revision !== viewed?.revision).map((version) =>
                  <option key={version.revision} value={version.revision}>{versionLabel(version)}</option>)}
              </AppSelect></label>
            </div>}
            <div className={"preview" + (compared ? " comparison" : "")}>
              {viewed ? <>
                <figure>
                  <img src={assetPath + "/preview" + revision} width={90} height={90} alt="90 像素游戏动作循环预览" />
                  <figcaption>{versionLabel(viewed)} · {viewed.result.frames} 帧 · {viewed.result.duration.toFixed(2)} 秒
                    <span>源帧 {viewed.result.in_frame}–{viewed.result.out_frame} · 补帧 {viewed.blend}</span>
                    <span>{viewed.reason || "未记录返工原因"}</span>
                  </figcaption>
                </figure>
                {compared && <figure>
                  <img src={assetPath + "/preview?revision=" + compared.revision} width={90} height={90} alt="对比版本的游戏动作循环预览" />
                  <figcaption>{versionLabel(compared)} · {compared.result.frames} 帧 · {compared.result.duration.toFixed(2)} 秒
                    <span>源帧 {compared.result.in_frame}–{compared.result.out_frame} · 补帧 {compared.blend}</span>
                    <span>{compared.reason || "未记录返工原因"}</span>
                  </figcaption>
                </figure>}
              </> : (
                <div className="placeholder">
                  {active ? <span className="spinner" aria-hidden="true" /> : (
                    <svg width="50" height="50" viewBox="0 0 48 48" fill="none" aria-hidden="true">
                      <rect x="8" y="8" width="32" height="32" rx="7" stroke="currentColor" strokeDasharray="4 4" />
                      <path d="m21 18 9 6-9 6V18Z" stroke="currentColor" strokeLinejoin="round" />
                    </svg>
                  )}
                  <strong>{active ? (run?.action === "approve" ? "正在打包交付文件" : "正在处理视频") : run?.state === "awaiting_cost_approval" ? "等待确认运行报价" : "等待生成预览"}</strong>
                  <p>{active ? "你可以刷新页面，任务会继续执行。" : "获取并确认报价后，可在这里查看循环效果。"}</p>
                </div>
              )}
            </div>
            <dl className="metrics">
              <div><dt>循环时长</dt><dd>{result ? result.duration.toFixed(2) + " 秒" : "—"}</dd></div>
              <div><dt>输出帧数</dt><dd>{result ? result.frames + " 帧" : "—"}</dd></div>
              <div><dt>图集排列</dt><dd>{result ? result.cols + " × " + result.rows : "—"}</dd></div>
            </dl>
            {viewed && (
              <div className="review-footer">
                <p>源帧 {result?.in_frame}–{result?.out_frame} · 出点不计入</p>
                {viewed.approved_at != null ? (
                  <a className="button primary" href={assetPath + "/download" + revision}>下载交付包 ZIP ↓</a>
                ) : currentReview ? <button className="primary" type="button" onClick={approve} disabled={disabled || !!dirty}>批准并导出</button>
                  : <span className="hint">此版本未交付</span>}
              </div>
            )}
          </section>
          <section className="panel settings" aria-labelledby="settings-title">
            <div className="panel-head"><h2 id="settings-title">制作参数</h2>
              {run && <button className="text-button" type="button" onClick={newRun} disabled={submitting}>新建任务</button>}
            </div>
            <form onSubmit={submit}>
              <fieldset disabled={disabled}>
                {run?.revision && <label className="billing-mode">重跑起点
                  <AppSelect aria-label="重跑起点" value={rerunFrom} onChange={(event) => {
                    const stage = event.target.value;
                    setRerunFrom(stage);
                    if (["chroma", "loop", "review", "export"].includes(stage)) setBillingMode("local");
                    if (["review", "export"].includes(stage)) {
                      setStart(run.in_frame?.toString() ?? ""); setEnd(run.out_frame?.toString() ?? ""); setBlend(String(run.blend));
                    }
                  }}>
                    <option value="auto">自动 · 只运行变化的步骤</option>
                    <option value="source">视频输入 / 生成及下游</option>
                    <option value="chroma">抠像及下游</option>
                    <option value="loop">选循环及下游</option>
                    <option value="review">审核预览及下游</option>
                    <option value="export" disabled={run.state !== "approved"}>仅重新打包已交付图集</option>
                  </AppSelect>
                </label>}
                <div className="source-label">{billingMode === "comfyui" ? "参考图" : "输入素材"}</div>
                {run ? <div className="source-file" title={run.source_name}>{run.source_name}</div> : (
                  <><label className="upload">
                    <input type="file" accept={billingMode === "comfyui" ? "image/png,image/jpeg" : "video/mp4,.mp4"} onChange={(event) => { setVideo(event.target.files?.[0] ?? null); setLibraryInput(null); }} />
                    <span>{video?.name || (billingMode === "comfyui" ? "选择 PNG / JPEG 参考图" : "选择 MP4 视频")}</span>
                    <small>{billingMode === "comfyui" ? "品红底参考图 · 32 MB 以内" : "品红底 · 32 MB 以内 · 最长 10 秒"}</small>
                  </label>
                  <AssetPicker label="从素材库选择输入" kinds={[billingMode === "comfyui" ? "image" : "video"]} multiple={false} disabled={!!disabled}
                    projectId={projectId || undefined}
                    selected={libraryInput ? [libraryInput] : []} onChange={(assets) => { setLibraryInput(assets[0] || null); setVideo(null); }} />
                  {libraryInput && <p className="hint">已选素材库文件 · {libraryInput.name}</p>}</>
                )}
                <div className="field-row">
                  <label>入点帧<input disabled={["review", "export"].includes(rerunFrom)} type="number" min="0" max="10000" step="1" placeholder="自动" value={start} onChange={(event) => setStart(event.target.value)} /></label>
                  <label>出点帧<input disabled={["review", "export"].includes(rerunFrom)} type="number" min="1" max="10000" step="1" placeholder="自动" value={end} onChange={(event) => setEnd(event.target.value)} /></label>
                </div>
                <p className="hint">从第 0 帧计数，两项留空则自动选段。</p>
                <label className="blend-label">接缝补帧<input disabled={["review", "export"].includes(rerunFrom)} type="number" min="0" max="24" step="1" value={blend} onChange={(event) => setBlend(event.target.value)} /></label>
                <p className="hint">补齐循环首尾的衔接，0 表示不补帧。</p>
                <label className="billing-mode">费用模式
                  <AppSelect disabled={["chroma", "loop", "review", "export"].includes(rerunFrom)} aria-label="费用模式" value={billingMode} onChange={(event) => {
                    const next = event.target.value as BillingMode;
                    if (!run && (billingMode === "comfyui") !== (next === "comfyui")) { setVideo(null); setLibraryInput(null); }
                    setBillingMode(next);
                  }}>
                    <option value="local">{run?.input_kind === "image" ? "复用已生成视频 · ¥0.00" : "本地处理 · ¥0.00"}</option>
                    <option value="mock_gpu">模拟 GPU · 演示费用审批</option>
                    <option value="comfyui" disabled={!!run && run.input_kind !== "image"}>ComfyUI 真实生成并处理</option>
                  </AppSelect>
                  {run?.input_kind === "video" && <span className="hint">新建参考图任务，可使用 ComfyUI 真实生成。</span>}
                </label>
                {billingMode === "comfyui" && <label className="billing-mode">生成连接
                  <AppSelect aria-label="生成连接" required value={connectionId} onChange={(event) => setConnectionId(event.target.value)}>
                    <option value="">请选择连接</option>
                    {connections.filter((item) => item.enabled).map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
                  </AppSelect>
                  <span className="hint">使用连接中已配置的动作工作流。<a href="#connections">配置连接</a></span>
                </label>}
                {run?.revision && <label className="reason-label">返工原因（选填）
                  <textarea aria-label="返工原因（选填）" maxLength={500} rows={3} value={reason} onChange={(event) => setReason(event.target.value)}
                    placeholder="例如，循环首尾有跳动，调整入点后重新比较。" />
                </label>}
                <button className="submit primary" type="submit" disabled={disabled || (!run && !video && !libraryInput)}>
                  {submitting ? "正在提交…" : rerunFrom === "export" ? "重新打包交付" : run ? "获取本次运行报价" : "上传并获取报价"}
                </button>
              </fieldset>
            </form>
            {dirty && run?.state === "awaiting_review" && <p className="hint" role="status">参数已修改，请重新生成后再批准。</p>}
            {(run?.state === "waiting_remote" || (run?.state === "failed" && run.remote_job &&
              ["ready", "submitting", "submitted", "downloaded"].includes(run.remote_job.state))) && <div className="remote-status">
              <p>{run.error}</p><p>{run.remote_job?.prompt_id ? "任务 ID · " + run.remote_job.prompt_id : "正在查询提交结果"}</p>
              <button type="button" className="text-button" onClick={resumeRemote} disabled={submitting}>立即查询取回</button>
            </div>}
            {(error || (run?.state !== "waiting_remote" && run?.error)) && <p className="error" role="alert">{error || run?.error}</p>}
          </section>
        </div>
        {run?.quote && <CostApproval quote={run.quote} dirty={!!dirty} disabled={disabled} onConfirm={approveCost} />}
        {historyError && <p className="error" role="alert">版本记录读取失败，{historyError}</p>}
        {versions.length > 0 && <section id="versions" className="panel version-history" aria-label="历史版本">
          <div className="panel-head"><h2>历史版本</h2><span>{versions.length} 个版本</span></div>
          <div className="version-rows">{versions.map((version) => <article key={version.revision}>
            <div className="version-title"><strong>{versionLabel(version)}</strong>
              <span>{version.revision === run?.revision ? "当前版本 · " : ""}{version.approved_at != null ? "已交付" : "未交付"}</span>
              <time>{new Date(version.created_at).toLocaleString("zh-CN")}</time>
            </div>
            <p>源帧 {version.result.in_frame}–{version.result.out_frame} · 补帧 {version.blend} · {version.result.frames} 帧</p>
            <p className="version-reason">{version.reason || "未记录返工原因"}</p>
            <div className="version-actions">
              <button className="text-button" onClick={() => setSelectedRevision(version.revision)}>查看{versionLabel(version)}</button>
              {version.approved_at != null && <a href={assetPath + "/download?revision=" + version.revision}>下载{versionLabel(version)}</a>}
            </div>
          </article>)}</div>
        </section>}
        <Ledger runId={id} refreshKey={(run?.state || "") + (run?.quote?.id || "")} />
        <Connections onChange={setConnections} />
        <footer>游戏动作帧工作台 <span>本地处理 · 12 FPS 循环输出</span></footer>
      </main>
    </>
  );
}

