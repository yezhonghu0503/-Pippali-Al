import { db, idPattern, RequestError } from "./runs";
import type { Project, ProjectKind, ProjectSummary } from "./project-types";
export function findProject(id: string) {
  return idPattern.test(id) ? db().prepare("SELECT * FROM projects WHERE id = ?").get(id) as Project | undefined : undefined;
}
export function requireProject(value: unknown, kind?: string) {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || !idPattern.test(value)) throw new RequestError("项目编号无效");
  const project = findProject(value);
  if (!project) throw new RequestError("找不到这个项目", 404);
  if (kind && project.kind !== "mixed" && project.kind !== kind) throw new RequestError("项目制作类型与任务不匹配，请重新选择项目");
  return project;
}
export function projectValues(value: Record<string, unknown>) {
  if (!value || typeof value.name !== "string" || !value.name.trim() || value.name.length > 80 ||
      typeof value.description !== "string" || value.description.length > 2000 ||
      !["video", "game_frames", "mixed"].includes(value.kind as string)) throw new RequestError("请填写项目名称（最多 80 字）、说明（最多 2000 字）和制作类型");
  return { name: value.name.trim(), description: value.description.trim(), kind: value.kind as ProjectKind };
}
export function projectSummary(id: string): ProjectSummary {
  const counts = db().prepare("SELECT state, COUNT(*) AS count FROM runs WHERE project_id = ? GROUP BY state").all(id);
  const states = Object.fromEntries(counts.map((row) => [row.state, row.count])) as Record<string, number>;
  const versions = db().prepare(`SELECT COUNT(*) AS count, COALESCE(SUM(v.approved_at IS NOT NULL), 0) AS delivered
    FROM run_versions v JOIN runs r ON r.id = v.run_id WHERE r.project_id = ?`).get(id)!;
  const assets = db().prepare(`SELECT COUNT(*) AS count FROM project_assets p JOIN media_assets a ON a.id = p.asset_id
    WHERE p.project_id = ? AND a.deleted_at IS NULL`).get(id)!;
  return { task_count: Object.values(states).reduce((sum, count) => sum + count, 0), states,
    asset_count: Number(assets.count), version_count: Number(versions.count), delivered_version_count: Number(versions.delivered) };
}
export function linkProjectAssets(projectId: string, ids: string[]) {
  requireProject(projectId);
  for (const id of ids) {
    if (!idPattern.test(id) || !db().prepare("SELECT 1 FROM media_assets WHERE id = ? AND deleted_at IS NULL").get(id)) throw new RequestError("素材不存在或已移入回收站，请重新选择", 409);
  }
  for (const id of ids) db().prepare("INSERT OR IGNORE INTO project_assets (project_id,asset_id,created_at) VALUES (?,?,?)").run(projectId, id, Date.now());
}
export function linkTaskAssets(projectId: string, runId: string) {
  db().prepare(`INSERT OR IGNORE INTO project_assets (project_id,asset_id,created_at)
    SELECT ?, asset_id, ? FROM run_assets WHERE run_id = ?`).run(projectId, Date.now(), runId);
}
export function assetProjects(assetId: string) {
  return db().prepare(`SELECT p.id, p.name, p.kind FROM projects p JOIN project_assets a ON a.project_id = p.id
    WHERE a.asset_id = ? ORDER BY p.updated_at DESC, p.id DESC`).all(assetId);
}
export function selectedIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 24 || value.some((id) => typeof id !== "string" || !idPattern.test(id)) || new Set(value).size !== value.length) throw new RequestError("每次请选择最多 24 项");
  return value;
}
