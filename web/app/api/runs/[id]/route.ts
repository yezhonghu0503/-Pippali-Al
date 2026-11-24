import { checkOrigin, db, findRun, handle, publicRun, readOptions, RequestError } from "../../../../lib/runs";
import { listVersions } from "../../../../lib/versions";
import { approveQuote, proposeQuote, readMode } from "../../../../lib/billing";

type Context = { params: Promise<{ id: string }> };

export function GET(_request: Request, context: Context) {
  return handle(async () => {
    const run = findRun((await context.params).id);
    if (!run) throw new RequestError("找不到这条制作任务", 404);
    return Response.json(publicRun(run), { headers: { "Cache-Control": "no-store" } });
  });
}

export function POST(request: Request, context: Context) {
  return handle(async () => {
    checkOrigin(request);
    const { id } = await context.params;
    const run = findRun(id);
    if (!run) throw new RequestError("找不到这条制作任务", 404);
    const body = await request.json();
    if (!body || typeof body !== "object") throw new RequestError("请求格式无效");
    if (body.action === "approve_cost") {
      approveQuote(run, body.quote_id);
      return Response.json(publicRun(findRun(id)!));
    }
    if (body.action === "resume_remote") {
      const connection = db();
      connection.exec("BEGIN IMMEDIATE");
      try {
        const current = findRun(id)!;
        const remote = current.quote_id ? connection.prepare("SELECT state FROM remote_jobs WHERE quote_id = ?").get(current.quote_id) : null;
        if (!current.quote_id || !["waiting_remote", "failed"].includes(current.state) ||
            !remote || !["ready", "submitting", "submitted", "downloaded"].includes(remote.state as string)) {
          throw new RequestError("没有需要取回的远端任务", 409);
        }
        connection.prepare("UPDATE cost_quotes SET status = 'approved', error = NULL WHERE id = ? AND approved_at IS NOT NULL").run(current.quote_id);
        connection.prepare("UPDATE runs SET state = 'queued', error = NULL WHERE id = ?").run(id);
        connection.exec("COMMIT");
      } catch (error) {
        connection.exec("ROLLBACK");
        throw error;
      }
      return Response.json(publicRun(findRun(id)!));
    }
    if (body.action === "approve" && run.revision && body.revision === run.revision &&
        run.action === "approve" && ["queued", "running", "approved"].includes(run.state)) {
      return Response.json(publicRun(run));
    }
    if (run.state === "queued" || run.state === "running" || run.state === "waiting_remote") {
      throw new RequestError("任务正在处理，请稍后再试", 409);
    }

    let changed;
    if (body.action === "approve") {
      if (run.state !== "awaiting_review" || !run.revision || body.revision !== run.revision) {
        throw new RequestError("审核版本已变化，请刷新后确认", 409);
      }
      changed = db().prepare(`
        UPDATE runs SET state = 'queued', action = 'approve', error = NULL, queued_at = ?
        WHERE id = ? AND state = 'awaiting_review' AND revision = ?
      `).run(Date.now(), id, run.revision);
    } else if (body.action === "reexport") {
      if (run.state !== "approved" || body.revision !== run.revision) {
        throw new RequestError("请选择已交付的当前版本重新打包", 409);
      }
      changed = db().prepare("UPDATE runs SET state = 'queued', action = 'approve', queued_at = ? WHERE id = ? AND state = 'approved' AND revision = ?")
        .run(Date.now(), id, run.revision);
    } else if (body.action === "review") {
      const { start, end, blend } = readOptions(body);
      if (body.reason != null && (typeof body.reason !== "string" || body.reason.length > 500)) {
        throw new RequestError("返工原因最多填写 500 字");
      }
      listVersions(run);
      proposeQuote(run, {
        start, end, blend, reason: body.reason?.trim() ?? "", mode: readMode(body.billing_mode),
        connectionId: body.connection_id,
        rerunFrom: body.rerun_from,
        feedbackId: body.feedback_id,
        flow: run.workflow_kind === "video" ? {
          ...JSON.parse(run.flow_snapshot!),
          params: { ...JSON.parse(run.flow_snapshot!).params, timeline: body.timeline },
        } : undefined,
      });
      return Response.json(publicRun(findRun(id)!), { status: 202 });
    } else {
      throw new RequestError("未知操作");
    }
    if (!changed.changes) throw new RequestError("任务状态已变化，请刷新后重试", 409);
    return Response.json(publicRun(findRun(id)!), { status: 202 });
  });
}
