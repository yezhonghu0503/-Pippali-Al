import { checkOrigin, handle, RequestError } from "../../../../lib/runs";
import { saveStoryboardVersion, storyboardDetail } from "../../../../lib/scripts";
type Context = { params: Promise<{ id: string }> };

export function GET(_request: Request, context: Context) {
  return handle(async () => Response.json(storyboardDetail((await context.params).id), { headers: { "Cache-Control": "no-store" } }));
}

export function PATCH(request: Request, context: Context) {
  return handle(async () => {
    checkOrigin(request);
    const length = Number(request.headers.get("content-length"));
    if (!length || length > 400000) throw new RequestError("分镜保存请求不能超过 400 KB", 413);
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new RequestError("分镜格式无效");
    return Response.json(saveStoryboardVersion((await context.params).id, body));
  });
}
