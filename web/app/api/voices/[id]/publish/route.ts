import { checkOrigin, handle } from "../../../../../lib/runs";
import { publishVoice } from "../../../../../lib/voices";
export function POST(request: Request, context: { params: Promise<{ id: string }> }) { return handle(async () => { checkOrigin(request); return Response.json(await publishVoice((await context.params).id)); }); }
