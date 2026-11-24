import { checkOrigin, db, handle, RequestError } from "../../../../../lib/runs";
import { requireProject } from "../../../../../lib/projects";
import { createDelivery, deliveryFields } from "../../../../../lib/deliveries";
type Context = { params: Promise<{ id: string }> };
export function GET(request: Request, context: Context) {
  return handle(async () => {
    const project = requireProject((await context.params).id)!; const cursor = new URL(request.url).searchParams.get("before");
    if (cursor && !/^\d{1,16}:[0-9a-f]{32}$/.test(cursor)) throw new RequestError("交付记录页码无效");
    const args: (string | number)[] = [project.id]; let filter = "";
    if (cursor) { const [time,id] = cursor.split(":"); filter = "AND (created_at < ? OR (created_at = ? AND id < ?))"; args.push(Number(time),Number(time),id); }
    const rows = db().prepare(`SELECT ${deliveryFields} FROM project_deliveries WHERE project_id = ? ${filter} ORDER BY created_at DESC,id DESC LIMIT 13`).all(...args);
    const page = rows.slice(0,12); const last = page.at(-1);
    return Response.json({ deliveries: page, next_cursor: rows.length > 12 && last ? last.created_at + ":" + last.id : null }, { headers: { "Cache-Control": "no-store" } });
  });
}
export function POST(request: Request, context: Context) {
  return handle(async () => { checkOrigin(request); return Response.json({ delivery: createDelivery((await context.params).id, await request.json()) }, { status: 202 }); });
}
