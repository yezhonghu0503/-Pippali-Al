import { randomUUID, createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { checkOrigin, dataDir, db, findRun, handle, publicRun, RequestError } from "../../../lib/runs";
import { proposeQuote } from "../../../lib/billing";
import { resolveFlow } from "../../../lib/flows";
import { validateTimeline } from "../../../lib/timeline";
import { librarySource, linkSources, saveSource, sourceIds, uploadedSource, type MediaSource } from "../../../lib/assets";
import { requireProject } from "../../../lib/projects";

export function POST(request: Request) {
  return handle(async () => {
    checkOrigin(request);
    const length = Number(request.headers.get("content-length"));
    if (!length || length > 128 * 1024 * 1024 + 65536) throw new RequestError("素材总大小不能超过 128 MB", 413);
    const form = await request.formData();
    const project = requireProject(form.get("project_id"), "video");
    const videos = form.getAll("videos");
    const audio = form.getAll("audio");
    const videoIds = sourceIds(form, "video_asset_ids");
    const audioIds = sourceIds(form, "audio_asset_ids");
    if (!videos.length && !videoIds.length || videos.length + videoIds.length > 24 || audio.length + audioIds.length > 24) throw new RequestError("请选择 1–24 段 MP4 视频及最多 24 个音频文件");
    const flow = resolveFlow(form.get("template_id") || "ollie_local");
    if (flow.kind !== "video") throw new RequestError("请选择视频成片模板");
    const id = randomUUID().replaceAll("-", "");
    const folder = join(dataDir, id, "media");
    const manifest: { name: string; stored: string; kind: string; sha256: string }[] = [];
    const content: Buffer[] = [];
    const sources: MediaSource[] = [];
    let total = 0;
    for (const [kind, entries, ids] of [["video", videos, videoIds], ["audio", audio, audioIds]] as const) {
      for (const entry of [...entries.map((file) => ({ file })), ...ids.map((id) => ({ id }))]) {
        const source = "file" in entry ? await uploadedSource(entry.file) : await librarySource(entry.id);
        if (source.kind !== kind || manifest.some((item) => item.name === source.name)) throw new RequestError("素材类型须匹配，文件名须唯一");
        const { buffer, extension, name } = source;
        total += buffer.length;
        if (total > 128 * 1024 * 1024) throw new RequestError("素材总大小不能超过 128 MB", 413);
        manifest.push({ name, stored: "asset_" + manifest.length + "." + extension, kind, sha256: createHash("sha256").update(buffer).digest("hex") });
        content.push(buffer);
        sources.push(source);
      }
    }
    let requested = typeof form.get("timeline") === "string" && String(form.get("timeline")).trim()
      ? JSON.parse(String(form.get("timeline"))) : flow.params.timeline;
    if (!(requested as { shots?: unknown[] })?.shots?.length) {
      requested = { version: 1, shots: manifest.filter((item) => item.kind === "video").map((item) => ({ file: item.name, in: 0, out: null, keep_audio: true })),
        audio: manifest.filter((item) => item.kind === "audio").map((item, index) => ({ file: item.name, start: 0, in: 0, out: null, gain_db: 0, kind: index === 0 ? "voice" : "music" })), subtitles: [] };
    }
    const timeline = validateTimeline(requested, manifest);
    const title = String(form.get("title") || "本地视频成片").trim();
    if (!title || title.length > 80) throw new RequestError("任务名称最多 80 字");
    for (const source of sources) await saveSource(source);
    await mkdir(folder, { recursive: true });
    for (let i = 0; i < manifest.length; i++) await writeFile(join(folder, manifest[i].stored), content[i]);
    await writeFile(join(folder, "manifest.json"), JSON.stringify({ files: manifest }));
    const connection = db(); connection.exec("BEGIN IMMEDIATE");
    try {
      requireProject(project?.id, "video");
      connection.prepare(`
      INSERT INTO runs (id,source_name,state,action,blend,queued_at,history_imported,workflow_kind,project_id)
      VALUES (?,?,'awaiting_cost_approval','review',0,?,1,'video',?)
      `).run(id, title, Date.now(), project?.id || null);
      linkSources(id, sources);
      connection.exec("COMMIT");
    } catch (error) { connection.exec("ROLLBACK"); throw error; }
    proposeQuote(findRun(id)!, { start: null, end: null, blend: 0, reason: "", mode: "local",
      flow: { ...flow, params: { ...flow.params, timeline } } });
    return Response.json(publicRun(findRun(id)!), { status: 202 });
  });
}
