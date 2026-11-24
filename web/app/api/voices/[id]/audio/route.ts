import { handle, RequestError } from "../../../../../lib/runs";
import { voiceDetail, voicePath } from "../../../../../lib/voices";
import { fileResponse } from "../../../../../lib/file-response";
export function GET(request: Request, context: { params: Promise<{ id: string }> }) { return handle(async () => {
  const job = voiceDetail((await context.params).id); if (job.state !== "ready" || !job.result) throw new RequestError("配音尚未生成完成", 404);
  const download = new URL(request.url).searchParams.get("download") === "1";
  return fileResponse(request, voicePath(job.id), "audio/wav", download ? "attachment; filename*=UTF-8''" + encodeURIComponent(job.result.file_name).replace(/['()*]/g, (char) => "%" + char.charCodeAt(0).toString(16).toUpperCase()) : undefined);
}); }
