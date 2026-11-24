import { checkOrigin, db, handle } from "../../../../../../../lib/runs";
import { requireProject } from "../../../../../../../lib/projects";
import { findDelivery, publicDelivery } from "../../../../../../../lib/deliveries";
export function POST(request: Request, context: { params: Promise<{ id: string; deliveryId: string }> }) {
  return handle(async () => { checkOrigin(request); const { id,deliveryId } = await context.params; requireProject(id); findDelivery(id,deliveryId);
    db().prepare("UPDATE project_deliveries SET state = 'queued', error = NULL WHERE project_id = ? AND id = ? AND state = 'failed'").run(id,deliveryId);
    return Response.json({ delivery: publicDelivery(findDelivery(id,deliveryId)) }, { status: 202 });
  });
}
