import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { dataDir, db, findRun, RequestError, type Run } from "./runs";
import { getConnection } from "./connections";
import { readRerun, resolveFlow, validateFlow, type RerunStage } from "./flows";
import { validateTimeline } from "./timeline";
import { assertFeedback } from "./acceptance";

export type BillingMode = "local" | "mock_gpu" | "comfyui";

export type Quote = {
  id: string;
  run_id: string;
  base_revision: string | null;
  mode: BillingMode;
  status: "pending" | "approved" | "completed" | "failed" | "superseded" | "cancelled";
  in_frame: number | null;
  out_frame: number | null;
  blend: number;
  reason: string;
  estimated_cents: number;
  actual_cents: number | null;
  gpu_seconds: number;
  created_at: number;
  approved_at: number | null;
  approved_by: string | null;
  started_at: number | null;
  finished_at: number | null;
  elapsed_ms: number | null;
  revision: string | null;
  error: string | null;
  connection_id: string | null;
  price_per_hour_cents: number | null;
  expected_seconds: number | null;
  estimated_usage_cents: number | null;
  settled_at: number | null;
  settlement_note: string | null;
  rerun_from: RerunStage;
  flow_snapshot: string | null;
  feedback_id: string | null;
};

export function readMode(mode: unknown): BillingMode {
  if (mode == null || mode === "local") return "local";
  if (mode === "mock_gpu") return "mock_gpu";
  if (mode === "comfyui") return "comfyui";
  throw new RequestError("请选择有效的费用模式");
}

export function proposeQuote(run: Run, options: {
  start: number | null; end: number | null; blend: number; reason: string; mode: BillingMode; connectionId?: unknown;
  rerunFrom?: unknown; flow?: unknown; feedbackId?: unknown;
}, manageTransaction = true) {
  const connection = db();
  if (manageTransaction) connection.exec("BEGIN IMMEDIATE");
  try {
    const current = findRun(run.id)!;
    const feedback = assertFeedback(options.feedbackId, current);
    if (current.state === "queued" || current.state === "running" || current.state === "waiting_remote" ||
        current.quote_id !== run.quote_id || current.revision !== run.revision) {
      throw new RequestError("任务状态已变化，请刷新后重新报价", 409);
    }
    const unresolved = connection.prepare(`
      SELECT 1 FROM remote_jobs j JOIN cost_quotes q ON q.id = j.quote_id
      WHERE q.run_id = ? AND j.state IN ('submitting', 'submitted') LIMIT 1
    `).get(run.id);
    if (unresolved) throw new RequestError("远端任务结果尚未确认，请先查询取回", 409);
    const rerun = readRerun(options.rerunFrom);
    const allowed = current.workflow_kind === "video" ? ["auto", "source", "timeline", "render", "review"] : ["auto", "source", "chroma", "loop", "review"];
    if (!allowed.includes(rerun)) throw new RequestError("重跑步骤与流程类型不符");
    if (["chroma", "loop", "review"].includes(rerun)) options.mode = "local";
    if (rerun === "review" && (options.start !== current.in_frame || options.end !== current.out_frame ||
        options.blend !== current.blend)) throw new RequestError("循环参数已变化，请从选循环步骤重跑");
    const selected = validateFlow(options.flow ?? (current.flow_snapshot ? JSON.parse(current.flow_snapshot) : resolveFlow(null)));
    if ((selected.kind || "game_frames") !== current.workflow_kind) throw new RequestError("流程类型与任务不一致");
    if (current.workflow_kind === "video") {
      if (options.mode !== "local") throw new RequestError("视频成片使用本地零元处理");
      const manifest = JSON.parse(readFileSync(join(dataDir, run.id, "media", "manifest.json"), "utf8"));
      validateTimeline(selected.params.timeline, manifest.files);
      if (["render", "review"].includes(rerun) && current.flow_snapshot &&
          JSON.stringify(selected.params.timeline) !== JSON.stringify(JSON.parse(current.flow_snapshot).params.timeline)) {
        throw new RequestError("时间线已修改，请从时间线步骤重跑");
      }
    }
    const flow = JSON.stringify({ ...selected, params: {
      ...selected.params,
      in_frame: options.start, out_frame: options.end, blend: options.blend, billing_mode: options.mode,
    } });
    if (run.input_kind === "image" && options.mode !== "comfyui" &&
        !existsSync(join(dataDir, run.id, "原始视频", "source.mp4"))) {
      throw new RequestError("请先通过生成连接取得视频，再复用视频处理");
    }
    const service = options.mode === "comfyui" ? getConnection(options.connectionId) : undefined;
    if (options.mode === "comfyui" && (!service?.enabled || service.kind !== "comfyui" || run.input_kind !== "image")) {
      throw new RequestError("真实生成需要启用的 ComfyUI 连接和参考图");
    }
    if (current.quote_id) {
      connection.prepare("UPDATE cost_quotes SET status = 'superseded' WHERE id = ? AND status = 'pending'")
        .run(current.quote_id);
    }
    const id = randomUUID().replaceAll("-", "");
    const now = Date.now();
    // 演示用固定价格：120 GPU 秒 × ¥3.90/小时，向上取整到分。
    const estimate = service ? Math.ceil(service.expected_seconds * service.price_per_hour_cents / 3600)
      : options.mode === "mock_gpu" ? Math.ceil(120 * 390 / 3600) : 0;
    connection.prepare(`
      INSERT INTO cost_quotes
        (id, run_id, base_revision, mode, in_frame, out_frame, blend, reason, estimated_cents, created_at,
         connection_id, price_per_hour_cents, expected_seconds, flow_snapshot, rerun_from,feedback_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, run.id, run.revision, options.mode, options.start, options.end, options.blend,
      options.reason, estimate, now, service?.id ?? null, service?.price_per_hour_cents ?? null, service?.expected_seconds ?? null, flow, rerun, feedback?.id || null);
    connection.prepare(`
      UPDATE runs SET state = 'awaiting_cost_approval', action = 'review', quote_id = ?,
        in_frame = ?, out_frame = ?, blend = ?, pending_reason = ?, error = NULL, queued_at = ?, flow_snapshot = ?
      WHERE id = ?
    `).run(id, options.start, options.end, options.blend, options.reason, now, flow, run.id);
    if (manageTransaction) connection.exec("COMMIT");
  } catch (error) {
    if (manageTransaction) connection.exec("ROLLBACK");
    throw error;
  }
}

export function approveQuote(run: Run, quoteId: unknown, manageTransaction = true) {
  const connection = db();
  if (manageTransaction) connection.exec("BEGIN IMMEDIATE");
  try {
    const current = findRun(run.id)!;
    if (typeof quoteId !== "string" || quoteId !== current.quote_id) {
      throw new RequestError("报价已变化，请确认当前报价", 409);
    }
    const quote = connection.prepare("SELECT * FROM cost_quotes WHERE id = ? AND run_id = ?")
      .get(quoteId, run.id) as Quote | undefined;
    if (!quote) throw new RequestError("找不到这次报价", 404);
    if (quote.approved_at != null) {
      if (manageTransaction) connection.exec("COMMIT");
      return;
    }
    if (current.state !== "awaiting_cost_approval" || quote.status !== "pending") {
      throw new RequestError("这次报价已失效，请重新报价", 409);
    }
    if (quote.feedback_id) assertFeedback(quote.feedback_id,current);
    const service = quote.mode === "comfyui" ? getConnection(quote.connection_id) : undefined;
    if (quote.mode === "comfyui" && (!service?.enabled || service.kind !== "comfyui")) {
      throw new RequestError("连接已停用，请重新配置并报价", 409);
    }
    connection.prepare(`
      UPDATE cost_quotes SET status = 'approved', approved_at = ?, approved_by = '本机确认' WHERE id = ?
    `).run(Date.now(), quoteId);
    connection.prepare("UPDATE runs SET state = 'queued', queued_at = ? WHERE id = ?")
      .run(Date.now(), run.id);
    if (manageTransaction) connection.exec("COMMIT");
  } catch (error) {
    if (manageTransaction) connection.exec("ROLLBACK");
    throw error;
  }
}
