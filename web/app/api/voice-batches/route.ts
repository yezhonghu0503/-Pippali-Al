import { checkOrigin, handle, RequestError } from "../../../lib/runs";
import { createVoiceBatch } from "../../../lib/voices";
export function POST(request: Request) { return handle(async () => {
  checkOrigin(request); const length = Number(request.headers.get("content-length"));
  if (!length || length > 256000) throw new RequestError("配音需求不能超过 256 KB", 413);
  const body = await request.json(); if (!body || typeof body !== "object" || Array.isArray(body)) throw new RequestError("配音需求格式无效");
  return Response.json({ batch: createVoiceBatch(body) }, { status: 201 });
}); }
