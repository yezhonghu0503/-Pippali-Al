import { randomUUID } from "node:crypto";
import { checkOrigin, db, handle, RequestError } from "../../../lib/runs";
import { projectSummary, projectValues } from "../../../lib/projects";
export function GET(request: Request) {
  return handle(async () => {
    const query = new URL(request.url).searchParams; const kind = query.get("kind") || ""; const search = query.get("q") || "";
    const cursor = query.get("before");
    if (kind && !["video", "game_frames", "mixed"].includes(kind) || search.length > 120 || cursor && !/^\d{1,16}:[0-9a-f]{32}$/.test(cursor)) throw new RequestError("项目筛选条件无效");
    const clauses = ["1=1"]; const args: (string | number)[] = [];
    if (kind) { clauses.push("kind IN (?, 'mixed')"); args.push(kind); }
    if (search) { clauses.push("(name LIKE ? ESCAPE '!' OR description LIKE ? ESCAPE '!')"); const term = "%" + search.replace(/[!%_]/g, "!$&") + "%"; args.push(term, term); }
    if (query.get("choices") === "1") return Response.json({ projects: db().prepare(`SELECT id,name,kind FROM projects WHERE ${clauses.join(" AND ")} ORDER BY created_at DESC,id DESC`).all(...args) }, { headers: { "Cache-Control": "no-store" } });
    if (cursor) { const [time, id] = cursor.split(":"); clauses.push("(created_at < ? OR (created_at = ? AND id < ?))"); args.push(Number(time), Number(time), id); }
    const rows = db().prepare(`SELECT * FROM projects WHERE ${clauses.join(" AND ")} ORDER BY created_at DESC,id DESC LIMIT 25`).all(...args);
    const page = rows.slice(0, 24); const last = page.at(-1);
    return Response.json({ projects: page.map((row) => ({ ...row, ...projectSummary(row.id as string) })), next_cursor: rows.length > 24 && last ? last.created_at + ":" + last.id : null }, { headers: { "Cache-Control": "no-store" } });
  });
}
export function POST(request: Request) {
  return handle(async () => {
    checkOrigin(request); const values = projectValues(await request.json()); const id = randomUUID().replaceAll("-", ""); const now = Date.now();
    db().prepare("INSERT INTO projects (id,name,description,kind,created_at,updated_at) VALUES (?,?,?,?,?,?)").run(id, values.name, values.description, values.kind, now, now);
    return Response.json({ id, ...values, created_at: now, updated_at: now }, { status: 201 });
  });
}
