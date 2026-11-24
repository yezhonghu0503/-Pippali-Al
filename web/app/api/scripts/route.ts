import { checkOrigin, handle, RequestError } from "../../../lib/runs";
import { createScriptQuote, listScripts } from "../../../lib/scripts";

export function GET(request: Request) {
  return handle(async () => Response.json({ scripts: listScripts(new URL(request.url).searchParams.get("project") || undefined) }, { headers: { "Cache-Control": "no-store" } }));
}

export function POST(request: Request) {
  return handle(async () => {
    checkOrigin(request);
    const length = Number(request.headers.get("content-length"));
    if (!length || length > 32000) throw new RequestError("创作需求不能超过 32 KB", 413);
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new RequestError("创作需求格式无效");
    return Response.json({ script: createScriptQuote(body) }, { status: 201 });
  });
}
