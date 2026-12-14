import { randomUUID, createHash } from "node:crypto";
import { mkdir, readFile, writeFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { dataDir, db, idPattern, maxUpload, RequestError } from "./runs";
import type { Asset, AssetKind, AssetUsage } from "./asset-types";

type StoredAsset = Omit<Asset, "tags" | "usage_count" | "version_count"> & { tags: string; extension: string; sha256: string };
export type MediaSource = { name: string; kind: AssetKind; extension: string; mime: string; buffer: Buffer; assetId?: string };
const formats: Record<string, [AssetKind, string]> = {
  mp4: ["video", "video/mp4"], png: ["image", "image/png"], jpg: ["image", "image/jpeg"], jpeg: ["image", "image/jpeg"],
  wav: ["audio", "audio/wav"], mp3: ["audio", "audio/mpeg"], m4a: ["audio", "audio/mp4"],
  md: ["document", "text/plain; charset=utf-8"], txt: ["document", "text/plain; charset=utf-8"], json: ["document", "application/json; charset=utf-8"],
};
export const assetCounts = `((SELECT COUNT(DISTINCT run_id) FROM run_assets WHERE asset_id = a.id)+(SELECT COUNT(*) FROM voice_asset_links WHERE asset_id=a.id)+(SELECT COUNT(*) FROM shot_asset_links WHERE asset_id=a.id)+(SELECT COUNT(DISTINCT script_id) FROM external_imports WHERE asset_id=a.id)) AS usage_count,
  (SELECT COUNT(*) FROM project_assets WHERE asset_id = a.id) AS project_count,
  ((SELECT COUNT(*) FROM version_assets WHERE asset_id = a.id)+(SELECT COUNT(*) FROM voice_asset_links WHERE asset_id=a.id)+(SELECT COUNT(*) FROM shot_asset_links WHERE asset_id=a.id)+(SELECT COUNT(DISTINCT version_id) FROM external_imports WHERE asset_id=a.id)) AS version_count`;
export function publicAsset(row: Record<string, unknown>): Asset {
  const { extension: _extension, sha256: _sha256, ...fields } = row;
  return { ...fields, tags: JSON.parse(row.tags as string) } as Asset;
}
export function findAsset(id: string, includeDeleted = false) {
  if (!idPattern.test(id)) return undefined;
  return db().prepare(`SELECT a.*, ${assetCounts} FROM media_assets a WHERE a.id = ? ${includeDeleted ? "" : "AND a.deleted_at IS NULL"}`)
    .get(id) as (StoredAsset & { usage_count: number; version_count: number }) | undefined;
}
export function assetPath(asset: Pick<StoredAsset, "id" | "extension">) {
  return join(dataDir, "assets", asset.id + "." + asset.extension);
}
export function metadata(value: { category?: unknown; tags?: unknown }) {
  const category = value.category == null ? "未分类" : value.category;
  const tags = value.tags == null ? [] : value.tags;
  if (typeof category !== "string" || !category.trim() || category.length > 40 || /[\x00-\x1f]/.test(category) ||
      !Array.isArray(tags) || tags.length > 12 || tags.some((tag) => typeof tag !== "string" || !tag.trim() || tag.length > 30 || /[\x00-\x1f]/.test(tag))) {
    throw new RequestError("分类最多 40 字，标签最多 12 个、每个 30 字");
  }
  return { category: category.trim(), tags: [...new Set(tags.map((tag: string) => tag.trim()))] };
}
export async function uploadedSource(file: FormDataEntryValue): Promise<MediaSource> {
  if (!(file instanceof File) || !file.size || file.size > maxUpload || !file.name || file.name.length > 160 || /[\x00-\x1f/\\]/.test(file.name)) {
    throw new RequestError("请选择 32 MB 以内的素材，文件名最多 160 字");
  }
  return bufferedSource(file.name, Buffer.from(await file.arrayBuffer()));
}
export function bufferedSource(name: string, buffer: Buffer): MediaSource {
  if(!name||name.length>160||/[\x00-\x1f/\\]/.test(name))throw new RequestError("素材文件名无效，最多 160 字");
  const extension = name.split(".").at(-1)?.toLowerCase() || "";
  const format = formats[extension];
  if (!format || !buffer.length || buffer.length > maxUpload) throw new RequestError("素材支持视频、图片、音频及 MD / TXT / JSON 文档，每个最多 32 MB");
  if(format[0]==="document"){
    if(buffer.length>1024*1024)throw new RequestError("文档最多 1 MB");
    let text:string;try{text=new TextDecoder("utf-8",{fatal:true}).decode(buffer);}catch{throw new RequestError("文档须为 UTF-8 编码");}
    if(!text.trim()||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text))throw new RequestError("文档内容无效");
    if(extension==="json")try{JSON.parse(text);}catch{throw new RequestError("JSON 文档格式无效");}
    return {name,kind:format[0],mime:format[1],extension,buffer};
  }
  const png = buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const jpeg = buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255;
  const mp4 = buffer.subarray(4, 8).toString("ascii") === "ftyp";
  const wav = buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WAVE";
  const mp3 = buffer.subarray(0, 3).toString("ascii") === "ID3" || (buffer[0] === 255 && (buffer[1] & 224) === 224);
  if (!(extension === "png" ? png : ["jpg", "jpeg"].includes(extension) ? jpeg : ["mp4", "m4a"].includes(extension) ? mp4 : extension === "wav" ? wav : mp3)) {
    throw new RequestError("素材内容与扩展名不符，请检查文件格式");
  }
  return { name, kind: format[0], mime: format[1], extension, buffer };
}
export async function librarySource(id: string): Promise<MediaSource> {
  const asset = findAsset(id);
  if (!asset) throw new RequestError("素材不存在或已移入回收站，请重新选择", 404);
  return { name: asset.name, kind: asset.kind, mime: asset.mime, extension: asset.extension,
    buffer: await readFile(assetPath(asset)), assetId: asset.id };
}
export async function saveSource(source: MediaSource, values = { category: "未分类", tags: [] as string[] }) {
  if (source.assetId) return source.assetId;
  const digest = createHash("sha256").update(source.buffer).digest("hex");
  const existing = db().prepare("SELECT id FROM media_assets WHERE sha256 = ?").get(digest);
  if (existing) {
    db().prepare("UPDATE media_assets SET deleted_at = NULL WHERE id = ?").run(existing.id);
    source.assetId = existing.id as string;
    return source.assetId;
  }
  const id = randomUUID().replaceAll("-", "");
  await mkdir(join(dataDir, "assets"), { recursive: true });
  const path = assetPath({ id, extension: source.extension });
  await writeFile(path, source.buffer, { flag: "wx" });
  try {
    const inserted = db().prepare(`INSERT OR IGNORE INTO media_assets
      (id,name,kind,mime,extension,sha256,bytes,category,tags,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .run(id, source.name, source.kind, source.mime, source.extension, digest, source.buffer.length, values.category, JSON.stringify(values.tags), Date.now());
    if (inserted.changes) source.assetId = id;
    else {
      await unlink(path);
      source.assetId = db().prepare("SELECT id FROM media_assets WHERE sha256 = ?").get(digest)!.id as string;
      db().prepare("UPDATE media_assets SET deleted_at = NULL WHERE id = ?").run(source.assetId);
    }
  } catch (error) {
    await unlink(path).catch(() => {});
    throw error;
  }
  return source.assetId!;
}
// 创建任务的事务中调用，防止选择素材后与删除操作交错。
export function linkSources(runId: string, sources: MediaSource[]) {
  for (const source of sources) {
    if (!source.assetId || !findAsset(source.assetId)) throw new RequestError("素材状态已变化，请重新选择", 409);
    db().prepare("INSERT OR IGNORE INTO run_assets (run_id,asset_id,source_name,role) VALUES (?,?,?,?)")
      .run(runId, source.assetId, source.name, source.kind);
  }
  db().prepare(`INSERT OR IGNORE INTO project_assets (project_id,asset_id,created_at)
    SELECT r.project_id,a.asset_id,? FROM run_assets a JOIN runs r ON r.id = a.run_id WHERE r.id = ? AND r.project_id IS NOT NULL`).run(Date.now(), runId);
}
export function assetUsage(id: string): AssetUsage[] {
  const tasks = db().prepare(`SELECT DISTINCT r.id AS run_id, r.source_name, r.state, r.workflow_kind
    FROM run_assets a JOIN runs r ON r.id = a.run_id WHERE a.asset_id = ? ORDER BY r.queued_at DESC, r.id DESC`).all(id);
  return tasks.map((task) => ({ ...task, versions: db().prepare(`
    SELECT v.revision, v.created_at, v.approved_at FROM version_assets a JOIN run_versions v
    ON v.run_id = a.run_id AND v.revision = a.revision WHERE a.asset_id = ? AND a.run_id = ?
    ORDER BY v.created_at DESC, v.revision DESC`).all(id, task.run_id) })) as AssetUsage[];
}
export function canvasAssetUsage(id:string){return db().prepare("SELECT DISTINCT c.id,c.title FROM canvas_references r JOIN canvases c ON c.id=r.canvas_id WHERE c.deleted_at IS NULL AND r.kind='asset' AND r.resource_id=? ORDER BY c.updated_at DESC LIMIT 30").all(id);}
export function voiceAssetUsage(id: string) {
  return db().prepare(`SELECT v.voice_job_id,v.project_id,v.source_board_id,v.source_version_id,v.shot_number,v.role,j.title
    FROM voice_asset_links v JOIN script_jobs j ON j.id=v.voice_job_id WHERE v.asset_id=? ORDER BY v.created_at DESC`).all(id);
}
export function shotAssetUsage(id:string){return db().prepare(`SELECT s.shot_job_id,s.project_id,s.source_board_id,s.source_version_id,s.shot_number,j.title FROM shot_asset_links s JOIN script_jobs j ON j.id=s.shot_job_id WHERE s.asset_id=? ORDER BY s.created_at DESC`).all(id);}
export function sourceIds(form: FormData, key: string) {
  const values = form.getAll(key);
  if (values.length > 24 || values.some((id) => typeof id !== "string" || !idPattern.test(id)) || new Set(values).size !== values.length) {
    throw new RequestError("素材选择无效，请重新选择");
  }
  return values as string[];
}
