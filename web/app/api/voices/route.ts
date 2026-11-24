import { handle } from "../../../lib/runs";
import { listVoices } from "../../../lib/voices";
export function GET(request: Request) { return handle(async () => { const query = new URL(request.url).searchParams; return Response.json({ voices: listVoices(query.get("project") || undefined, query.get("board") || undefined, query.get("version") || undefined) }, { headers: { "Cache-Control": "no-store" } }); }); }
