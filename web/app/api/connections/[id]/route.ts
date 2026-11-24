import { checkOrigin, handle, RequestError } from "../../../../lib/runs";
import { updateConnection } from "../../../../lib/connections";

export function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    checkOrigin(request);
    const { id } = await context.params;
    const length = Number(request.headers.get("content-length"));
    if (!length || length > 16000) throw new RequestError("连接配置不能超过 16 KB", 413);
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new RequestError("配置格式无效");
    return Response.json(updateConnection(id, body));
  });
}
