import { checkOrigin, handle } from "../../../../../lib/runs";
import { checkConnection } from "../../../../../lib/connections";

export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    checkOrigin(request);
    return Response.json(await checkConnection((await context.params).id));
  });
}
