import { assetCounts, metadata, publicAsset, saveSource, uploadedSource } from "../../../lib/assets";
import { checkOrigin, db, handle, RequestError } from "../../../lib/runs";
import { linkProjectAssets, requireProject } from "../../../lib/projects";

export function GET(request: Request) {
  return handle(async () => {
    const query = new URL(request.url).searchParams;
    const search = query.get("q") || "";
    const kind = query.get("kind") || "";
    const category = query.get("category") || "";
    const cursor = query.get("before");
    if (search.length > 120 || category.length > 40 || (kind && !["video", "audio", "image", "document"].includes(kind)) ||
        (cursor && !/^\d{1,16}:[0-9a-f]{32}$/.test(cursor))) throw new RequestError("素材筛选条件无效");
    const clauses = [query.get("trash") === "1" ? "a.deleted_at IS NOT NULL" : "a.deleted_at IS NULL"];
    const args: (string | number)[] = [];
    const projectId = query.get("project");
    if (projectId) { requireProject(projectId); clauses.push("EXISTS (SELECT 1 FROM project_assets p WHERE p.asset_id = a.id AND p.project_id = ?)"); args.push(projectId); }
    if (search) {
      clauses.push("(a.name LIKE ? ESCAPE '!' OR a.category LIKE ? ESCAPE '!' OR a.tags LIKE ? ESCAPE '!')");
      const term = "%" + search.replace(/[!%_]/g, "!$&") + "%";
      args.push(term, term, term);
    }
    if (kind) { clauses.push("a.kind = ?"); args.push(kind); }
    if (category) { clauses.push("a.category = ?"); args.push(category); }
    const total = db().prepare("SELECT COUNT(*) AS count FROM media_assets a WHERE " + clauses.join(" AND ")).get(...args)!.count;
    if (cursor) {
      const [time, id] = cursor.split(":");
      clauses.push("(a.created_at < ? OR (a.created_at = ? AND a.id < ?))"); args.push(Number(time), Number(time), id);
    }
    const rows = db().prepare(`SELECT a.*, ${assetCounts} FROM media_assets a WHERE ${clauses.join(" AND ")}
      ORDER BY a.created_at DESC, a.id DESC LIMIT 25`).all(...args);
    const page = rows.slice(0, 24); const last = page.at(-1);
    return Response.json({ assets: page.map(publicAsset), total,
      next_cursor: rows.length > 24 && last ? last.created_at + ":" + last.id : null,
      categories: db().prepare("SELECT DISTINCT category FROM media_assets WHERE deleted_at IS NULL ORDER BY category").all().map((row) => row.category),
    }, { headers: { "Cache-Control": "no-store" } });
  });
}

export function POST(request: Request) {
  return handle(async () => {
    checkOrigin(request);
    const length = Number(request.headers.get("content-length"));
    if (!length || length > 128 * 1024 * 1024 + 65536) throw new RequestError("每批素材不能超过 128 MB", 413);
    const form = await request.formData(); const files = form.getAll("files");
    const project = requireProject(form.get("project_id"));
    if (!files.length || files.length > 24) throw new RequestError("每批请选择 1–24 个素材");
    const values = metadata({ category: form.get("category") || "未分类", tags: JSON.parse(String(form.get("tags") || "[]")) });
    const sources = [];
    let bytes = 0;
    for (const file of files) {
      const source = await uploadedSource(file); bytes += source.buffer.length;
      if (bytes > 128 * 1024 * 1024) throw new RequestError("每批素材不能超过 128 MB", 413);
      sources.push(source);
    }
    const ids: string[] = [];
    for (const source of sources) ids.push(await saveSource(source, values));
    if (project) {
      const connection = db(); connection.exec("BEGIN IMMEDIATE");
      try { linkProjectAssets(project.id, ids); connection.exec("COMMIT"); }
      catch (error) { connection.exec("ROLLBACK"); throw error; }
    }
    return Response.json({ ids: [...new Set(ids)], count: sources.length }, { status: 201 });
  });
}
