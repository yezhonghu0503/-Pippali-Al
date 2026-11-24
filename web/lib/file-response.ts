import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { RequestError } from "./runs";

export async function fileResponse(request: Request, path: string, type: string, disposition?: string) {
  const file = await stat(path).catch(() => undefined);
  if (!file?.isFile()) throw new RequestError("文件不存在", 404);
  const headers = new Headers({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
    "Content-Type": type, "Content-Length": String(file.size) });
  if (disposition) headers.set("Content-Disposition", disposition);
  if (type.startsWith("video/") || type.startsWith("audio/")) {
    headers.set("Accept-Ranges", "bytes");
    const range = request.headers.get("range");
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      const start = match?.[1] ? Number(match[1]) : match?.[2] ? Math.max(0, file.size - Number(match[2])) : NaN;
      const end = match?.[1] && match[2] ? Math.min(file.size - 1, Number(match[2])) : file.size - 1;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= file.size) {
        return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + file.size } });
      }
      headers.set("Content-Range", "bytes " + start + "-" + end + "/" + file.size);
      headers.set("Content-Length", String(end - start + 1));
      return new Response(Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream, { status: 206, headers });
    }
  }
  return new Response(Readable.toWeb(createReadStream(path)) as ReadableStream, { headers });
}
