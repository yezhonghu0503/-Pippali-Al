import { handle, RequestError } from "../../../../../lib/runs";
import { scriptDetail } from "../../../../../lib/scripts";

export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { script, versions } = scriptDetail((await context.params).id);
    const chosen = new URL(request.url).searchParams.get("version") || script.current_version_id;
    const version = versions.find((entry) => entry.id === chosen);
    if (!version) throw new RequestError("请先将剧本保存到项目，再下载对应版本", 404);
    return new Response(version.content, { headers: { "Content-Type": "text/markdown; charset=utf-8", "Content-Disposition": 'attachment; filename="script-' + version.id + '.md"', "Cache-Control": "no-store" } });
  });
}
