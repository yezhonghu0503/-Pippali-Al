import { handle } from "../../../../../../lib/runs";
import { requireProject } from "../../../../../../lib/projects";
import { findDelivery, publicDelivery } from "../../../../../../lib/deliveries";
export function GET(request: Request, context: { params: Promise<{ id: string; deliveryId: string }> }) {
  return handle(async () => {
    const { id,deliveryId } = await context.params; requireProject(id); const row = findDelivery(id,deliveryId);
    return Response.json({ delivery: publicDelivery(row), ...(new URL(request.url).searchParams.get("summary") === "1" ? {} : {
      snapshot: JSON.parse(row.snapshot as string), manifest: row.manifest ? JSON.parse(row.manifest as string) : null,
    }) }, { headers: { "Cache-Control": "no-store" } });
  });
}
