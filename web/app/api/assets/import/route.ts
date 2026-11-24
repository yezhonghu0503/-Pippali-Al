import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { bufferedSource, linkSources, saveSource, type MediaSource } from "../../../../lib/assets";
import { checkOrigin, dataDir, db, findRun, handle, idPattern, RequestError, type Run } from "../../../../lib/runs";
import { listVersions } from "../../../../lib/versions";

export function POST(request: Request) {
  return handle(async () => {
    checkOrigin(request);
    const body = await request.json();
    if (body?.after != null && (typeof body.after !== "string" || !idPattern.test(body.after))) throw new RequestError("历史导入页码无效");
    const rows = db().prepare("SELECT * FROM runs WHERE id > ? ORDER BY id LIMIT 9").all(body?.after || "") as Run[];
    let imported = 0; const skipped: { name: string; reason: string }[] = [];
    for (const run of rows.slice(0, 8)) {
      if (["queued", "running", "waiting_remote"].includes(run.state)) { skipped.push({ name: run.source_name, reason: "任务正在运行，稍后可再次导入" }); continue; }
      try {
        const root = join(dataDir, run.id);
        const sources: MediaSource[] = [];
        if (run.workflow_kind === "video") {
          const manifest = JSON.parse(await readFile(join(root, "media", "manifest.json"), "utf8"));
          for (const item of manifest.files) {
            // 历史任务只读取工作台生成的固定素材文件名。
            if (!/^asset_\d+\.(mp4|wav|mp3|m4a)$/.test(item.stored)) throw new RequestError("历史素材路径无效");
            sources.push(bufferedSource(item.name, await readFile(join(root, "media", item.stored))));
          }
        } else {
          const file = run.input_kind === "image" ? run.reference_file : "source.mp4";
          if (!file || !/^(source\.mp4|reference\.(png|jpg))$/.test(file)) throw new RequestError("历史输入文件无效");
          const name = run.source_name.replace(/[\x00-\x1f/\\]/g, "_").slice(0, 160);
          sources.push(bufferedSource(name, await readFile(join(root, "原始视频", file))));
        }
        for (const source of sources) await saveSource(source);
        const versions = listVersions(run);
        const versionNames = new Map<string, Set<string>>();
        if (run.workflow_kind === "video") for (const version of versions) {
          const draft = JSON.parse(await readFile(join(root, "reviews", version.revision, "draft.json"), "utf8"));
          const timeline = draft.flow?.params?.timeline;
          versionNames.set(version.revision, new Set([...timeline.shots, ...timeline.audio].map((item: { file: string }) => item.file)));
        }
        const connection = db(); connection.exec("BEGIN IMMEDIATE");
        try {
          if (["queued", "running", "waiting_remote"].includes(findRun(run.id)!.state)) throw new RequestError("任务状态已变化，稍后可再次导入");
          linkSources(run.id, sources);
          for (const version of versions) for (const source of sources) {
            if (run.workflow_kind !== "video" || versionNames.get(version.revision)?.has(source.name)) {
              connection.prepare("INSERT OR IGNORE INTO version_assets (run_id,revision,asset_id) VALUES (?,?,?)").run(run.id, version.revision, source.assetId!);
            }
          }
          connection.exec("COMMIT");
        } catch (error) { connection.exec("ROLLBACK"); throw error; }
        imported += sources.length;
      } catch (error) {
        skipped.push({ name: run.source_name, reason: error instanceof RequestError ? error.message : "素材文件缺失或格式不支持" });
      }
    }
    return Response.json({ imported, skipped, next_cursor: rows.length > 8 ? rows[7].id : null });
  });
}
