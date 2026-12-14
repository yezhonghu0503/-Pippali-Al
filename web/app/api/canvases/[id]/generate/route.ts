import { checkOrigin, handle, RequestError } from "../../../../../lib/runs";
import { generateCanvasScript } from "../../../../../lib/canvas-generate";

export const maxDuration = 120;

export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    checkOrigin(request);
    const length = Number(request.headers.get("content-length"));
    if (!length || length > 60000) throw new RequestError("请求内容过大", 413);
    return Response.json(await generateCanvasScript((await context.params).id, await request.json()));
  });
}
