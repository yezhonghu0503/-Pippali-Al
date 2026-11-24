import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { checkOrigin, dataDir, db, findRun, handle, maxUpload, publicRun, readOptions, RequestError } from "../../../lib/runs";
import type { Run } from "../../../lib/runs";
import { proposeQuote, readMode } from "../../../lib/billing";
import { getConnection } from "../../../lib/connections";
import { resolveFlow } from "../../../lib/flows";
import { librarySource, linkSources, saveSource, sourceIds, uploadedSource } from "../../../lib/assets";
import { requireProject } from "../../../lib/projects";

export function GET(request: Request) {
  return handle(async () => {
    const query = new URL(request.url).searchParams;
    const cursor = query.get("before"); const project = query.get("project"); const kind = query.get("kind");
    const search = query.get("q") || "";
    if (kind && !["game_frames", "video"].includes(kind) || search.length > 120) throw new RequestError("任务筛选条件无效");
    if (project && project !== "none") requireProject(project);
    if (cursor && !/^\d{1,16}:[0-9a-f]{32}$/.test(cursor)) {
      throw new RequestError("任务列表页码无效");
    }
    const clauses = ["1=1"]; const args: (string | number)[] = [];
    if (project === "none") clauses.push("project_id IS NULL");
    else if (project) { clauses.push("project_id = ?"); args.push(project); }
    if (kind) { clauses.push("workflow_kind = ?"); args.push(kind); }
    if (search) { clauses.push("source_name LIKE ? ESCAPE '!'"); args.push("%" + search.replace(/[!%_]/g, "!$&") + "%"); }
    if (cursor) { const [time, id] = cursor.split(":"); clauses.push("(queued_at < ? OR (queued_at = ? AND id < ?))"); args.push(Number(time), Number(time), id); }
    const rows = db().prepare(`SELECT * FROM runs WHERE ${clauses.join(" AND ")} ORDER BY queued_at DESC,id DESC LIMIT 13`).all(...args) as Run[];
    const page = rows.slice(0, 12);
    const last = page.at(-1);
    return Response.json({
      runs: page.map(publicRun),
      next_cursor: rows.length > 12 && last ? last.queued_at + ":" + last.id : null,
    }, { headers: { "Cache-Control": "no-store" } });
  });
}

export function POST(request: Request) {
  return handle(async () => {
    checkOrigin(request);
    const length = Number(request.headers.get("content-length"));
    if (!length || length > maxUpload + 65_536) {
      throw new RequestError("请选择不超过 32 MB 的 MP4 视频", 413);
    }
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new RequestError("上传格式无效，请重新选择视频");
    }
    const flow = resolveFlow(form.get("template_id"));
    if (flow.kind === "video") throw new RequestError("请从视频成片工作台创建此模板任务");
    const project = requireProject(form.get("project_id"), "game_frames");
    const { start, end, blend } = readOptions({ ...flow.params, ...Object.fromEntries(form) });
    const mode = readMode(form.get("billing_mode") ?? flow.params.billing_mode);
    const service = mode === "comfyui" ? getConnection(form.get("connection_id")) : undefined;
    if (mode === "comfyui" && !service?.enabled) throw new RequestError("请选择启用的 ComfyUI 连接");
    const video = form.get("video");
    const ids = sourceIds(form, "asset_id");
    if (ids.length > 1 || (ids.length && video instanceof File && video.size)) throw new RequestError("请选择一个输入素材");
    const source = ids.length ? await librarySource(ids[0]) : await uploadedSource(video!);
    if (service ? source.kind !== "image" : source.kind !== "video") {
      throw new RequestError(service ? "请选择 PNG 或 JPEG 参考图" : "请选择 MP4 视频");
    }
    const id = randomUUID().replaceAll("-", "");
    const input = join(dataDir, id, "原始视频");
    await mkdir(input, { recursive: true });
    const reference = service ? (source.extension === "png" ? "reference.png" : "reference.jpg") : null;
    await saveSource(source);
    await writeFile(join(input, reference || "source.mp4"), source.buffer);
    const connection = db(); connection.exec("BEGIN IMMEDIATE");
    try {
      requireProject(project?.id, "game_frames");
      connection.prepare(`
      INSERT INTO runs (id, source_name, state, action, in_frame, out_frame, blend, queued_at, history_imported, input_kind, reference_file, project_id)
      VALUES (?, ?, 'awaiting_cost_approval', 'review', ?, ?, ?, ?, 1, ?, ?, ?)
      `).run(id, source.name, start, end, blend, Date.now(), service ? "image" : "video", reference, project?.id || null);
      linkSources(id, [source]);
      connection.exec("COMMIT");
    } catch (error) { connection.exec("ROLLBACK"); throw error; }
    proposeQuote(findRun(id)!, { start, end, blend, reason: "", mode, connectionId: service?.id, flow });
    return Response.json(publicRun(findRun(id)!), { status: 202 });
  });
}
