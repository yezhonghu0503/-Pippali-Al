import { handle, RequestError } from "../../../../../lib/runs";
import { storyboardDetail } from "../../../../../lib/scripts";
import { storyboardCsv } from "../../../../../lib/storyboard-content";
import type { StoryboardContent } from "../../../../../lib/storyboard-types";

export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { storyboard, versions } = storyboardDetail((await context.params).id);
    const query = new URL(request.url).searchParams;
    const selected = query.get("version") || storyboard.current_version_id;
    const version = versions.find((entry) => entry.id === selected);
    if (!version) throw new RequestError("请先保存分镜到项目，再下载对应版本", 404);
    const format = query.get("format") || "json";
    if (format !== "json" && format !== "csv") throw new RequestError("导出格式须为 JSON 或 CSV");
    const board = JSON.parse(version.content) as StoryboardContent;
    const { content: _sourceContent, ...source } = storyboard.source;
    const body = format === "csv" ? storyboardCsv(board) : JSON.stringify({ schema_version: 1, version_id: version.id, created_at: version.created_at, source,
      style: storyboard.settings.style, duration_seconds: storyboard.settings.duration_seconds, ...board }, null, 2);
    return new Response(body, { headers: { "Content-Type": format === "csv" ? "text/csv; charset=utf-8" : "application/json; charset=utf-8",
      "Content-Disposition": 'attachment; filename="storyboard-' + version.id + '.' + format + '"', "Cache-Control": "no-store" } });
  });
}
