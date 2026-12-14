import { checkOrigin, handle, RequestError } from "../../../lib/runs";
import { agentTurn } from "../../../lib/agent";

export const maxDuration = 130;

export function POST(request: Request) {
  return handle(async () => {
    checkOrigin(request);
    const length = Number(request.headers.get("content-length"));
    if (!length || length > 500000) throw new RequestError("对话内容过长，请开始新对话", 413);
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new RequestError("请求格式无效");
    return Response.json(await agentTurn(body));
  });
}
