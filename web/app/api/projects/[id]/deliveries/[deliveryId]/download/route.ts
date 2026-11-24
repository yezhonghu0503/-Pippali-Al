import { join } from "node:path";
import { handle, RequestError } from "../../../../../../../lib/runs";
import { requireProject } from "../../../../../../../lib/projects";
import { deliveryFolder, findDelivery } from "../../../../../../../lib/deliveries";
import { fileResponse } from "../../../../../../../lib/file-response";
export function GET(request: Request, context: { params: Promise<{ id: string; deliveryId: string }> }) {
  return handle(async () => { const { id,deliveryId } = await context.params; requireProject(id); const row = findDelivery(id,deliveryId);
    if (row.state !== "ready") throw new RequestError("项目交付包尚未生成完成",409);
    return fileResponse(request, join(deliveryFolder(id,deliveryId),"project.zip"), "application/zip", 'attachment; filename="pippali-project-' + deliveryId.slice(0,8) + '.zip"');
  });
}
