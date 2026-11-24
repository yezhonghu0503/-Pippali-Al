import { join } from "node:path";
import { handle, RequestError } from "../../../../../../../lib/runs";
import { requireProject } from "../../../../../../../lib/projects";
import { deliveryFolder, findDelivery } from "../../../../../../../lib/deliveries";
import { fileResponse } from "../../../../../../../lib/file-response";
export function GET(request: Request, context: { params: Promise<{ id: string; deliveryId: string }> }) {
  return handle(async () => { const { id,deliveryId } = await context.params; requireProject(id); const row = findDelivery(id,deliveryId);
    if (row.state !== "ready") throw new RequestError("交付版本清单尚未生成完成",409);
    return fileResponse(request, join(deliveryFolder(id,deliveryId),"manifest.json"), "application/json; charset=utf-8", 'attachment; filename="pippali-manifest-' + deliveryId.slice(0,8) + '.json"');
  });
}
