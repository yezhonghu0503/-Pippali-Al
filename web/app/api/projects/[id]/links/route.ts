import { checkOrigin, db, findRun, handle, RequestError } from "../../../../../lib/runs";
import { linkProjectAssets, linkTaskAssets, requireProject, selectedIds } from "../../../../../lib/projects";
import { listVersions } from "../../../../../lib/versions";
type Context = { params: Promise<{ id: string }> };
export function POST(request: Request, context: Context) {
  return handle(async () => {
    checkOrigin(request); const project = requireProject((await context.params).id)!; const body = await request.json();
    const assets = selectedIds(body?.asset_ids || []); const tasks = selectedIds(body?.run_ids || []);
    if (!assets.length && !tasks.length) throw new RequestError("请先选择素材或任务");
    for (const id of tasks) { const run = findRun(id); if (!run) throw new RequestError("找不到任务", 404); listVersions(run); }
    const connection = db(); connection.exec("BEGIN IMMEDIATE");
    try {
      linkProjectAssets(project.id, assets);
      for (const id of tasks) {
        const run = findRun(id)!; requireProject(project.id, run.workflow_kind);
        if (run.project_id && run.project_id !== project.id) throw new RequestError("任务已归入其他项目，请在该任务工作台中调整归属", 409);
        connection.prepare("UPDATE runs SET project_id = ? WHERE id = ?").run(project.id, id); linkTaskAssets(project.id, id);
      }
      connection.prepare("UPDATE projects SET updated_at = ? WHERE id = ?").run(Date.now(), project.id);
      connection.exec("COMMIT");
    } catch (error) { connection.exec("ROLLBACK"); throw error; }
    return Response.json({ linked: true });
  });
}
export function DELETE(request: Request, context: Context) {
  return handle(async () => {
    checkOrigin(request); const project = requireProject((await context.params).id)!; const body = await request.json(); const ids = selectedIds(body?.asset_ids);
    if (!ids.length) throw new RequestError("请选择要移出的素材");
    const connection = db(); connection.exec("BEGIN IMMEDIATE");
    try {
      for (const id of ids) if (connection.prepare("SELECT 1 FROM run_assets a JOIN runs r ON r.id = a.run_id WHERE r.project_id = ? AND a.asset_id = ? LIMIT 1").get(project.id, id)) throw new RequestError("项目任务仍在引用该素材，请先调整任务归属", 409);
      for (const id of ids) if (connection.prepare("SELECT 1 FROM voice_asset_links WHERE project_id=? AND asset_id=? LIMIT 1").get(project.id, id)) throw new RequestError("该素材仍关联项目中的配音镜头，暂不能移出", 409);
      for (const id of ids) if (connection.prepare("SELECT 1 FROM shot_asset_links WHERE project_id=? AND asset_id=? LIMIT 1").get(project.id, id)) throw new RequestError("该素材仍关联项目中的 AI 镜头，暂不能移出",409);
      for (const id of ids) connection.prepare("DELETE FROM project_assets WHERE project_id = ? AND asset_id = ?").run(project.id, id);
      connection.prepare("UPDATE projects SET updated_at = ? WHERE id = ?").run(Date.now(), project.id);
      connection.exec("COMMIT");
    } catch (error) { connection.exec("ROLLBACK"); throw error; }
    return Response.json({ unlinked: true });
  });
}
