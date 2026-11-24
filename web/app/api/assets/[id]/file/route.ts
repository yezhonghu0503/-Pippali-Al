import { assetPath, findAsset } from "../../../../../lib/assets";
import { fileResponse } from "../../../../../lib/file-response";
import { handle, RequestError } from "../../../../../lib/runs";
export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const asset = findAsset((await context.params).id);
    if (!asset) throw new RequestError("素材不存在或已移入回收站", 404);
    return fileResponse(request, assetPath(asset), asset.mime, new URL(request.url).searchParams.get("download") === "1"
      ? "attachment; filename*=UTF-8''" + encodeURIComponent(asset.name).replace(/['()*]/g, (char) => "%" + char.charCodeAt(0).toString(16).toUpperCase()) : undefined);
  });
}
