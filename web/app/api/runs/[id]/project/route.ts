import { checkOrigin, db, findRun, handle, publicRun, RequestError } from "../../../../../lib/runs";
import { linkTaskAssets, requireProject } from "../../../../../lib/projects";
import { listVersions } from "../../../../../lib/versions";
export function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    checkOrigin(request); const id = (await context.params).id; const run = findRun(id); if (!run) throw new RequestError("找不到任务", 404);
    const body = await request.json(); if (!body || typeof body !== "object" || !("project_id" in body)) throw new RequestError("请选择项目或未归项目");
    listVersions(run); const connection = db(); connection.exec("BEGIN IMMEDIATE");
    try {
      const project = requireProject(body.project_id, run.workflow_kind);
      connection.prepare("UPDATE runs SET project_id = ? WHERE id = ?").run(project?.id || null, id);
      if (project) { linkTaskAssets(project.id, id); connection.prepare("UPDATE projects SET updated_at = ? WHERE id = ?").run(Date.now(), project.id); }
      connection.exec("COMMIT");
    } catch (error) { connection.exec("ROLLBACK"); throw error; }
    return Response.json(publicRun(findRun(id)!));
  });
}
