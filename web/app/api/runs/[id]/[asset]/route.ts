import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { dataDir, findRun, handle, idPattern, previewName, RequestError } from "../../../../../lib/runs";
import { listVersions } from "../../../../../lib/versions";

type Context = { params: Promise<{ id: string; asset: string }> };

export function GET(request: Request, context: Context) {
  return handle(async () => {
    const { id, asset } = await context.params;
    const run = findRun(id);
    const revision = new URL(request.url).searchParams.get("revision");
    if (!run || !revision || !idPattern.test(revision)) {
      throw new RequestError("找不到这个版本的文件", 404);
    }
    const version = listVersions(run).find((entry) => entry.revision === revision);
    if (!version) throw new RequestError("找不到这个版本的文件", 404);
    const root = join(dataDir, id);
    let path: string;
    let type: string;
    const headers = new Headers({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    if (asset === "preview") {
      path = join(root, "reviews", revision, run.workflow_kind === "video" ? "preview.mp4" : previewName);
      type = run.workflow_kind === "video" ? "video/mp4" : "image/gif";
    } else if (asset === "download" && version.approved_at != null) {
      path = join(root, "bundles", revision + ".zip");
      type = "application/zip";
      headers.set("Content-Disposition", run.workflow_kind === "video" ? 'attachment; filename="pippali-video.zip"' : 'attachment; filename="pippali-game-frames.zip"');
    } else if (asset === "movie" && run.workflow_kind === "video" && version.approved_at != null) {
      path = join(root, "deliverables", revision, "final.mp4");
      type = "video/mp4";
      headers.set("Content-Disposition", 'attachment; filename="pippali-final.mp4"');
    } else {
      throw new RequestError("文件尚未生成或批准", 404);
    }
    const file = await stat(path).catch(() => undefined);
    if (!file?.isFile()) throw new RequestError("文件不存在", 404);
    headers.set("Content-Type", type);
    headers.set("Content-Length", String(file.size));
    if (type === "video/mp4") {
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
  });
}
