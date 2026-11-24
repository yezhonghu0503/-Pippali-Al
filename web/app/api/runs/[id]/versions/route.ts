import { findRun, handle, RequestError } from "../../../../../lib/runs";
import { listVersions } from "../../../../../lib/versions";

export function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const run = findRun((await context.params).id);
    if (!run) throw new RequestError("找不到这条制作任务", 404);
    return Response.json({ versions: listVersions(run) }, { headers: { "Cache-Control": "no-store" } });
  });
}
