import { checkOrigin, db, handle, RequestError } from "../../../lib/runs";
import { createConnection, publicColumns } from "../../../lib/connections";

export function GET(request: Request) {
  return handle(async () => {
    const kind = new URL(request.url).searchParams.get("kind");
    if (kind && kind !== "comfyui" && kind !== "api_key" && kind !== "ark_video") throw new RequestError("连接类型无效");
    return Response.json({ connections: db().prepare("SELECT " + publicColumns + " FROM connections" +
      (kind ? " WHERE kind = ?" : "") + " ORDER BY created_at DESC, id DESC").all(...(kind ? [kind] : [])) },
    { headers: { "Cache-Control": "no-store" } });
  });
}

export function POST(request: Request) {
  return handle(async () => {
    checkOrigin(request);
    const length = Number(request.headers.get("content-length"));
    if (!length || length > 2200000) throw new RequestError("连接配置不能超过 2 MB", 413);
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new RequestError("配置格式无效");
    return Response.json(createConnection(body), { status: 201 });
  });
}
