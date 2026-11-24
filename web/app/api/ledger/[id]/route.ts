import { checkOrigin, db, handle, RequestError } from "../../../../lib/runs";
import type { Quote } from "../../../../lib/billing";

export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    checkOrigin(request);
    const { id } = await context.params;
    const body = await request.json();
    if (!Number.isSafeInteger(body?.actual_cents) || body.actual_cents < 0 || body.actual_cents > 1000000 ||
        typeof body.note !== "string" || !body.note.trim() || body.note.length > 300) {
      throw new RequestError("请填写账单金额和核对依据（最多 300 字）");
    }
    const quote = db().prepare("SELECT * FROM cost_quotes WHERE id = ?").get(id) as Quote | undefined;
    if (!quote) {
      const script = db().prepare("SELECT * FROM script_jobs WHERE id=?").get(id);
      if (!script || !script.approved_at || !["ready", "failed", "uncertain"].includes(String(script.state))) throw new RequestError("生成结束后可以核对服务账单", 409);
      if (script.actual_cents != null) {
        if (script.actual_cents !== body.actual_cents || script.settlement_note !== body.note.trim()) throw new RequestError("这笔费用已核对，请查看现有记录", 409);
      } else {
        const changed = db().prepare("UPDATE script_jobs SET actual_cents=?,settlement_note=?,settled_at=? WHERE id=? AND actual_cents IS NULL")
          .run(body.actual_cents, body.note.trim(), Date.now(), id);
        if (!changed.changes) throw new RequestError("费用记录已变化，请刷新", 409);
      }
      return Response.json({ ok: true });
    }
    if (!quote || quote.mode !== "comfyui" || !["completed", "failed"].includes(quote.status)) {
      throw new RequestError("任务结束后可以核对服务账单", 409);
    }
    if (quote.actual_cents != null) {
      if (quote.actual_cents !== body.actual_cents || quote.settlement_note !== body.note.trim()) {
        throw new RequestError("这笔费用已核对，请查看现有记录", 409);
      }
    } else {
      const result = db().prepare(`
        UPDATE cost_quotes SET actual_cents = ?, settlement_note = ?, settled_at = ?
        WHERE id = ? AND actual_cents IS NULL
      `).run(body.actual_cents, body.note.trim(), Date.now(), id);
      if (!result.changes) throw new RequestError("费用记录已变化，请刷新", 409);
    }
    return Response.json({ ok: true });
  });
}
