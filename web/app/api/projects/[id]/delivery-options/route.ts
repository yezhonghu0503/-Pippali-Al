import { db, handle, RequestError } from "../../../../../lib/runs";
import { requireProject } from "../../../../../lib/projects";
export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const project = requireProject((await context.params).id)!; const cursor = new URL(request.url).searchParams.get("before");
    if (cursor && !/^\d{1,16}:[0-9a-f]{32}$/.test(cursor)) throw new RequestError("任务页码无效");
    const args: (string | number)[] = [project.id]; let filter = "";
    if (cursor) { const [time, id] = cursor.split(":"); filter = "AND (queued_at < ? OR (queued_at = ? AND id < ?))"; args.push(Number(time),Number(time),id); }
    const rows = db().prepare(`SELECT id,source_name,workflow_kind,state,queued_at FROM runs WHERE project_id = ? ${filter} ORDER BY queued_at DESC,id DESC LIMIT 25`).all(...args);
    const page = rows.slice(0,24); const last = page.at(-1);
    return Response.json({ tasks: page.map((row) => ({ ...row, versions: db().prepare(`SELECT revision,created_at,approved_at,reason,result FROM run_versions
      WHERE run_id = ? AND approved_at IS NOT NULL ORDER BY created_at DESC,revision DESC`).all(row.id).map((v) => ({ ...v, result: JSON.parse(v.result as string) })) })),
      next_cursor: rows.length > 24 && last ? last.queued_at + ":" + last.id : null }, { headers: { "Cache-Control": "no-store" } });
  });
}
