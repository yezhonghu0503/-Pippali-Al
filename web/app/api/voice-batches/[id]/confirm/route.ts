import { checkOrigin, handle } from "../../../../../lib/runs";
import { confirmVoiceBatch } from "../../../../../lib/voices";
export function POST(request: Request, context: { params: Promise<{ id: string }> }) { return handle(async () => { checkOrigin(request); return Response.json({ batch: confirmVoiceBatch((await context.params).id) }); }); }
