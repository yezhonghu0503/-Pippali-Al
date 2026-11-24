import { handle } from "../../../../lib/runs";
import { voiceBatchDetail } from "../../../../lib/voices";
export function GET(_request: Request, context: { params: Promise<{ id: string }> }) { return handle(async () => Response.json({ batch: voiceBatchDetail((await context.params).id) }, { headers: { "Cache-Control": "no-store" } })); }
