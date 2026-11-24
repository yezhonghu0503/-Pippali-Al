import { checkOrigin, handle, RequestError } from "../../../lib/runs";
import { createStoryboardQuote, listStoryboards } from "../../../lib/scripts";

export function GET(request: Request) {
  return handle(async () => Response.json({ storyboards: listStoryboards(new URL(request.url).searchParams.get("project") || undefined) }, { headers: { "Cache-Control": "no-store" } }));
}

export function POST(request: Request) {
  return handle(async () => {
    checkOrigin(request);
    const length = Number(request.headers.get("content-length"));
    if (!length || length > 32000) throw new RequestError("分镜需求不能超过 32 KB", 413);
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new RequestError("分镜需求格式无效");
    return Response.json({ storyboard: createStoryboardQuote(body) }, { status: 201 });
  });
}
