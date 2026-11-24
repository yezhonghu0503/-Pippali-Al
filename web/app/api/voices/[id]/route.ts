import { handle } from "../../../../lib/runs";
import { voiceDetail } from "../../../../lib/voices";
export function GET(_request: Request, context: { params: Promise<{ id: string }> }) { return handle(async () => Response.json({ voice: voiceDetail((await context.params).id) }, { headers: { "Cache-Control": "no-store" } })); }
