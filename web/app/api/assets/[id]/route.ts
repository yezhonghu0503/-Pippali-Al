import { assetUsage, voiceAssetUsage, shotAssetUsage, findAsset, metadata, publicAsset,canvasAssetUsage } from "../../../../lib/assets";
import { checkOrigin, db, handle, RequestError } from "../../../../lib/runs";
import { assetProjects } from "../../../../lib/projects";
import {assetImports} from "../../../../lib/external-imports";
type Context = { params: Promise<{ id: string }> };
export function GET(_request: Request, context: Context) {
  return handle(async () => {
    const asset = findAsset((await context.params).id, true);
    if (!asset) throw new RequestError("找不到这个素材", 404);
    return Response.json({ canvases:canvasAssetUsage(asset.id), imports:assetImports(asset.id), asset: publicAsset(asset), usage: assetUsage(asset.id), voice_usage: voiceAssetUsage(asset.id), shot_usage: shotAssetUsage(asset.id), projects: assetProjects(asset.id) }, { headers: { "Cache-Control": "no-store" } });
  });
}
export function PATCH(request: Request, context: Context) {
  return handle(async () => {
    checkOrigin(request);
    const asset = findAsset((await context.params).id, true);
    if (!asset) throw new RequestError("找不到这个素材", 404);
    const body = await request.json();
    if (body?.restore === true) db().prepare("UPDATE media_assets SET deleted_at = NULL WHERE id = ?").run(asset.id);
    else {
      if (!body || typeof body !== "object") throw new RequestError("素材分类格式无效");
      const values = metadata(body);
      db().prepare("UPDATE media_assets SET category = ?, tags = ? WHERE id = ?").run(values.category, JSON.stringify(values.tags), asset.id);
    }
    return Response.json({ asset: publicAsset(findAsset(asset.id, true)!) });
  });
}
export function DELETE(request: Request, context: Context) {
  return handle(async () => {
    checkOrigin(request);
    const asset = findAsset((await context.params).id, true);
    if (!asset) throw new RequestError("找不到这个素材", 404);
    const connection = db(); connection.exec("BEGIN IMMEDIATE");
    try {
      const usage = assetUsage(asset.id);
      const projects = assetProjects(asset.id);
      if (usage.length || voiceAssetUsage(asset.id).length || shotAssetUsage(asset.id).length || projects.length || assetImports(asset.id).some(item=>item.script_id) || canvasAssetUsage(asset.id).length) {
        connection.exec("COMMIT");
        return Response.json({ error: "该素材已被任务或项目引用，请查看使用记录；为保留来源，暂不能删除。", usage, projects }, { status: 409 });
      }
      connection.prepare("UPDATE media_assets SET deleted_at = COALESCE(deleted_at, ?) WHERE id = ?").run(Date.now(), asset.id);
      connection.exec("COMMIT");
    } catch (error) { connection.exec("ROLLBACK"); throw error; }
    return Response.json({ deleted: true });
  });
}
