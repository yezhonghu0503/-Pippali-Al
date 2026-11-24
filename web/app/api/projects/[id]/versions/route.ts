import { db, handle, RequestError } from "../../../../../lib/runs";
import { requireProject } from "../../../../../lib/projects";
export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const project = requireProject((await context.params).id)!; const cursor = new URL(request.url).searchParams.get("before");
    if (cursor && !/^\d{1,16}:[0-9a-f]{32}:[0-9a-f]{32}$/.test(cursor)) throw new RequestError("版本页码无效");
    const args: (string | number)[] = [project.id]; let clause = "";
    if (cursor) { const [time, run, revision] = cursor.split(":"); clause = "AND (v.created_at < ? OR (v.created_at = ? AND v.run_id < ?) OR (v.created_at = ? AND v.run_id = ? AND v.revision < ?))"; args.push(Number(time), Number(time), run, Number(time), run, revision); }
    const rows = db().prepare(`SELECT v.run_id,v.revision,v.created_at,v.approved_at,v.reason,v.result,r.source_name,r.workflow_kind
      FROM run_versions v JOIN runs r ON r.id = v.run_id WHERE r.project_id = ? ${clause}
      ORDER BY v.created_at DESC,v.run_id DESC,v.revision DESC LIMIT 13`).all(...args);
    const page = rows.slice(0,12); const last = page.at(-1);
    return Response.json({ versions: page.map((row) => ({ ...row, result: JSON.parse(row.result as string) })), next_cursor: rows.length > 12 && last ? last.created_at + ":" + last.run_id + ":" + last.revision : null }, { headers: { "Cache-Control": "no-store" } });
  });
}
