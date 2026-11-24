import { checkOrigin, db, handle, RequestError } from "../../../../lib/runs";
import { requireProject, projectSummary, projectValues } from "../../../../lib/projects";
type Context = { params: Promise<{ id: string }> };
export function GET(_request: Request, context: Context) {
  return handle(async () => { const project = requireProject((await context.params).id)!; return Response.json({ project, summary: projectSummary(project.id) }, { headers: { "Cache-Control": "no-store" } }); });
}
export function PATCH(request: Request, context: Context) {
  return handle(async () => {
    checkOrigin(request); const project = requireProject((await context.params).id)!; const values = projectValues(await request.json());
    const connection = db(); connection.exec("BEGIN IMMEDIATE");
    try {
      if (values.kind === "game_frames" && connection.prepare("SELECT 1 FROM script_jobs WHERE project_id=? LIMIT 1").get(project.id)) throw new RequestError("项目已包含视频剧本，请保留视频或综合制作类型", 409);
      if (values.kind !== "mixed" && connection.prepare("SELECT 1 FROM runs WHERE project_id = ? AND workflow_kind != ? LIMIT 1").get(project.id, values.kind)) throw new RequestError("项目包含其他类型的任务，请保留综合制作类型", 409);
      connection.prepare("UPDATE projects SET name = ?, description = ?, kind = ?, updated_at = ? WHERE id = ?").run(values.name, values.description, values.kind, Date.now(), project.id);
      connection.exec("COMMIT");
    } catch (error) { connection.exec("ROLLBACK"); throw error; }
    return Response.json(requireProject(project.id));
  });
}
