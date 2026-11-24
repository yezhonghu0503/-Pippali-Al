import { checkOrigin, handle } from "../../../../../lib/runs";
import { cancelVoiceBatch } from "../../../../../lib/voices";
export function POST(request: Request, context: { params: Promise<{ id: string }> }) { return handle(async () => { checkOrigin(request); return Response.json({ batch: cancelVoiceBatch((await context.params).id) }); }); }
