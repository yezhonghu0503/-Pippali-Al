import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { dataDir, db, idPattern, RequestError } from "./runs";
import { requireProject } from "./projects";
import type { DeliveryItem, DeliverySnapshot, ProjectDelivery } from "./delivery-types";
export const deliveryFields = "id,project_id,name,notes,state,created_at,completed_at,item_count,bytes,sha256,error,review_state,review_version,review_updated_at,parent_delivery_id";
export function findDelivery(projectId: string, id: string) {
  if (!idPattern.test(id)) throw new RequestError("交付记录编号无效");
  const row = db().prepare("SELECT * FROM project_deliveries WHERE project_id = ? AND id = ?").get(projectId, id);
  if (!row) throw new RequestError("找不到这次项目交付", 404);
  return row;
}
export function publicDelivery(row: Record<string, unknown>): ProjectDelivery {
  const { request_key: _key, request_hash: _hash, snapshot: _snapshot, manifest: _manifest, ...values } = row;
  return values as ProjectDelivery;
}
export function deliveryFolder(projectId: string, id: string) { return join(dataDir, "project_deliveries", projectId, id); }
export function createDelivery(projectId: string, value: unknown) {
  const body = value as { name: string; notes: string; request_key: string; parent_delivery_id?: string | null; parent_review_version?: number; items: { run_id: string; revision: string }[] };
  if (!body || typeof body.name !== "string" || !body.name.trim() || body.name.length > 80 ||
      typeof body.notes !== "string" || body.notes.length > 2000 || typeof body.request_key !== "string" || !idPattern.test(body.request_key) ||
      !Array.isArray(body.items) || !body.items.length || body.items.length > 48 || body.items.some((item) => !item ||
        typeof item.run_id !== "string" || !idPattern.test(item.run_id) || typeof item.revision !== "string" || !idPattern.test(item.revision)) ||
      new Set(body.items.map((item) => item.run_id)).size !== body.items.length) throw new RequestError("请填写交付名称和说明，并为最多 48 个任务各选择一个已审核版本");
  const parentId = body.parent_delivery_id == null || body.parent_delivery_id === "" ? null : body.parent_delivery_id;
  if (parentId !== null && (typeof parentId !== "string" || !idPattern.test(parentId) || !Number.isSafeInteger(body.parent_review_version) || body.parent_review_version! < 0 || body.parent_review_version! > 1e9)) throw new RequestError("请选择上一份交付并刷新验收结果");
  const name = body.name.trim(), notes = body.notes.trim();
  const selection = body.items.map(({ run_id, revision }) => ({ run_id, revision })).sort((a, b) => a.run_id.localeCompare(b.run_id));
  const requestHash = createHash("sha256").update(JSON.stringify({ name, notes, items: selection, ...(parentId ? { parent_delivery_id: parentId, parent_review_version: body.parent_review_version } : {}) })).digest("hex");
  const connection = db(); connection.exec("BEGIN IMMEDIATE");
  try {
    const project = requireProject(projectId)!;
    const existing = connection.prepare("SELECT * FROM project_deliveries WHERE project_id = ? AND request_key = ?").get(projectId, body.request_key);
    if (existing) {
      if (existing.request_hash !== requestHash) throw new RequestError("提交内容已变化，请刷新交付表单后重试", 409);
      connection.exec("COMMIT"); return publicDelivery(existing);
    }
    const id = randomUUID().replaceAll("-", ""); const now = Date.now(); const items: DeliveryItem[] = [];
    for (const selected of selection) {
      const run = connection.prepare("SELECT id,source_name,workflow_kind,project_id FROM runs WHERE id = ?").get(selected.run_id);
      if (!run || run.project_id !== projectId) throw new RequestError("所选任务已不属于当前项目，请重新选择", 409);
      const version = connection.prepare("SELECT revision,created_at,approved_at,reason,result,blend FROM run_versions WHERE run_id = ? AND revision = ?").get(selected.run_id, selected.revision);
      if (!version || version.approved_at == null) throw new RequestError("只能交付已经审核通过的版本，请重新选择", 409);
      const result = JSON.parse(version.result as string);
      let parameters: unknown;
      if (run.workflow_kind === "video") {
        try {
          const draft = JSON.parse(readFileSync(join(dataDir, selected.run_id, "reviews", selected.revision, "draft.json"), "utf8"));
          parameters = { timeline: draft.flow.params.timeline };
        } catch { throw new RequestError("所选视频版本的时间线记录缺失，请检查版本文件", 409); }
      } else parameters = { in_frame: result.in_frame, out_frame: result.out_frame, blend: version.blend };
      items.push({ ...selected, source_name: run.source_name as string, workflow_kind: run.workflow_kind as string,
        created_at: version.created_at as number, approved_at: version.approved_at as number, reason: version.reason as string,
        result, parameters, folder: "items/" + String(items.length + 1).padStart(2, "0") + "_" + run.workflow_kind + "_" + selected.run_id.slice(0, 8) + "/" + selected.revision });
    }
    const snapshot: DeliverySnapshot = { schema_version: 1, delivery_id: id, name, notes, created_at: now,
      project: { id: project.id, name: project.name, description: project.description, kind: project.kind }, items };
    if (parentId) {
      const parent = findDelivery(projectId, parentId);
      if (parent.state !== "ready") throw new RequestError("上一份交付尚未完成打包",409);
      if (parent.review_version !== body.parent_review_version) throw new RequestError("上一份交付的验收已更新，请刷新后再提交",409);
      snapshot.parent_delivery = { id: parentId, name: parent.name as string, created_at: parent.created_at as number,
        review_state: parent.review_state as ProjectDelivery["review_state"], review_version: parent.review_version as number };
      if (parent.review_state === "changes_requested") {
        const feedback = connection.prepare(`SELECT f.id,f.run_id,f.revision,f.note FROM delivery_feedback f JOIN delivery_reviews r ON r.id=f.review_id
          WHERE f.delivery_id=? AND r.version=? ORDER BY f.run_id`).all(parentId,parent.review_version);
        snapshot.addressed_feedback = feedback.map((item) => {
          const delivered = items.find((candidate) => candidate.run_id === item.run_id);
          if (!delivered || delivered.revision === item.revision) throw new RequestError("修改项尚未选择不同的已审核版本，请先完成返工和审核",409);
          return {id:item.id as string,run_id:item.run_id as string,source_revision:item.revision as string,delivered_revision:delivered.revision,note:item.note as string};
        });
      }
    }
    connection.prepare(`INSERT INTO project_deliveries (id,project_id,name,notes,created_at,item_count,request_key,request_hash,snapshot,parent_delivery_id)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(id, projectId, name, notes, now, items.length, body.request_key, requestHash, JSON.stringify(snapshot),parentId);
    connection.exec("COMMIT"); return publicDelivery(findDelivery(projectId, id));
  } catch (error) { connection.exec("ROLLBACK"); throw error; }
}
