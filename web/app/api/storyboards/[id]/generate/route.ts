import { checkOrigin, handle } from "../../../../../lib/runs";
import { generateStoryboard } from "../../../../../lib/scripts";
export const maxDuration = 120;
export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => { checkOrigin(request); return Response.json(await generateStoryboard((await context.params).id)); });
}
