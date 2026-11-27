import {linkCanvasProduction,productionHashPart} from "./canvas-production-links";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { dataDir, db, idPattern, RequestError } from "./runs";
import { getConnection } from "./connections";
import { requireProject, linkProjectAssets } from "./projects";
import { bufferedSource, saveSource, findAsset, publicAsset } from "./assets";
import { validateStoryboard } from "./storyboard-content";
import { voiceRoleLabels, type VoiceBatch, type VoiceJob, type VoiceLine, type VoiceSettings, type VoiceSource } from "./voice-types";

const uuid = () => randomUUID().replaceAll("-", "");
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
function identifier(value: unknown) { if (typeof value !== "string" || !idPattern.test(value)) throw new RequestError("记录编号无效"); return value; }
function text(value: unknown, label: string, maximum: number) {
  if (typeof value !== "string" || !value.trim() || value.length > maximum || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value)) throw new RequestError(label + "为空或超出长度限制");
  return value.trim();
}
function recover() {
  db().prepare("UPDATE script_jobs SET state='expired' WHERE kind='voice' AND state='quoted' AND created_at<?").run(Date.now() - 30 * 60000);
  db().prepare("UPDATE script_jobs SET state='uncertain',finished_at=?,error=? WHERE kind='voice' AND state='generating' AND approved_at<? AND submitted_at<?")
    .run(Date.now(), "配音响应未确认，请先核对供应商记录，不会自动重发。", Date.now() - 180000, Date.now() - 180000);
}
function row(id: string) {
  const found = db().prepare("SELECT * FROM script_jobs WHERE id=? AND kind='voice'").get(identifier(id));
  if (!found) throw new RequestError("找不到这条配音", 404); return found;
}
function publicVoice(value: Record<string, unknown>): VoiceJob {
  return { kind: "voice", id: value.id, project_id: value.project_id, connection_id: value.connection_id, service_name: value.service_name, model: value.model,
    settings: JSON.parse(value.settings as string), source: JSON.parse(value.source_snapshot as string), state: value.state,
    input_budget: value.input_budget, estimated_cents: value.estimated_cents, usage_estimated_cents: value.usage_estimated_cents,
    prompt_tokens: null, completion_tokens: null, actual_cents: value.actual_cents, settlement_note: value.settlement_note,
    created_at: value.created_at, approved_at: value.approved_at, submitted_at: value.submitted_at, finished_at: value.finished_at,
    current_version_id: null, error: value.error, title: value.title, result: value.result_json ? JSON.parse(value.result_json as string) : null,
    published_asset_id: db().prepare("SELECT asset_id FROM voice_asset_links WHERE voice_job_id=?").get(value.id as string)?.asset_id || null } as VoiceJob;
}
export function voiceDetail(id: string) { recover(); return publicVoice(row(id)); }
export function voicePath(id: string) { return join(dataDir, "voices", identifier(id) + ".wav"); }
export function listVoices(projectId?: string, boardId?: string, versionId?: string) {
  recover(); if (projectId) requireProject(projectId);
  const clauses = ["kind='voice'"]; const args: string[] = [];
  if (projectId) { clauses.push("project_id=?"); args.push(projectId); }
  if (boardId) { clauses.push("json_extract(source_snapshot,'$.board_id')=?"); args.push(identifier(boardId)); }
  if (versionId) { clauses.push("json_extract(source_snapshot,'$.version_id')=?"); args.push(identifier(versionId)); }
  return db().prepare("SELECT * FROM script_jobs WHERE " + clauses.join(" AND ") + " ORDER BY created_at DESC,id DESC LIMIT 500").all(...args).map(publicVoice);
}
function sourceVersion(projectId: string, boardId: unknown, versionId: unknown) {
  const board = db().prepare("SELECT * FROM script_jobs WHERE id=? AND kind='storyboard' AND project_id=? AND state='ready'").get(identifier(boardId), projectId);
  const version = db().prepare("SELECT * FROM script_versions WHERE id=? AND script_id=?").get(identifier(versionId), identifier(boardId));
  if (!board || !version) throw new RequestError("请选择当前项目中已保存的分镜版本", 404);
  const settings = JSON.parse(board.settings as string);
  const content = validateStoryboard(JSON.parse(version.content as string), settings.duration_seconds);
  return { board, version, content, digest: hash(version.content as string) };
}
export function voiceBatchDetail(id: string): VoiceBatch {
  recover(); const batch = db().prepare("SELECT * FROM voice_batches WHERE id=?").get(identifier(id));
  if (!batch) throw new RequestError("找不到这组配音", 404);
  const jobs = (JSON.parse(batch.job_ids as string) as string[]).map((id) => publicVoice(row(id)));
  return { id: batch.id as string, project_id: batch.project_id as string, source_board_id: batch.source_board_id as string, source_version_id: batch.source_version_id as string,
    created_at: Number(batch.created_at), jobs, estimated_cents: jobs.reduce((sum, job) => sum + job.estimated_cents, 0) };
}
export function createVoiceBatch(body: Record<string, unknown>) {
  const project = requireProject(body.project_id, "video"); if (!project) throw new RequestError("请选择视频或综合项目");
  const service = getConnection(body.connection_id);
  if (!service || service.kind !== "api_key" || !service.enabled || service.check_status !== "ok") throw new RequestError("请选择启用且测试通过的语音模型服务");
  const source = sourceVersion(project.id, body.source_board_id, body.source_version_id);
  if (!Number.isSafeInteger(body.price_cents_per_million_characters) || Number(body.price_cents_per_million_characters) < 0 || Number(body.price_cents_per_million_characters) > 100000000) throw new RequestError("请明确填写字符计价单价，最多两位小数");
  if (!Array.isArray(body.lines) || !body.lines.length || body.lines.length > 48) throw new RequestError("每组请选择 1–48 条配音文字");
  const lanes = new Set<string>();
  const records = body.lines.map((item: VoiceLine) => {
    if (!item || !Number.isSafeInteger(item.shot_number) || !["narration", "dialogue"].includes(item.role)) throw new RequestError("配音镜头或用途无效");
    const shot = source.content.shots.find((shot) => shot.number === item.shot_number);
    if (!shot || !shot[item.role].trim()) throw new RequestError("所选分镜中没有这条旁白或对白");
    const lane = item.shot_number + ":" + item.role; if (lanes.has(lane)) throw new RequestError("同一镜头用途不能重复提交"); lanes.add(lane);
    const voice = text(item.voice ?? body.voice, "音色 ID", 160);
    if (/[\s\x7f]/.test(voice)) throw new RequestError("音色 ID 不能包含空格或控制字符");
    const speed = item.speed ?? body.speed;
    if (typeof speed !== "number" || !Number.isFinite(speed) || speed < 0.25 || speed > 4) throw new RequestError("语速须在 0.25–4 之间");
    const spoken = text(item.text, "配音文字", 1000); const parent = item.parent_voice_id ? voiceDetail(identifier(item.parent_voice_id)) : null;
    if (parent && (parent.project_id !== project.id || parent.source.board_id !== body.source_board_id || parent.source.version_id !== body.source_version_id || parent.source.shot_number !== item.shot_number || parent.source.role !== item.role)) throw new RequestError("重做来源与当前镜头不匹配");
    const settings: VoiceSettings = { project_id: project.id, connection_id: service.id, topic: "镜头 " + item.shot_number + " · " + voiceRoleLabels[item.role], voice, speed, text: spoken,
      characters: [...spoken].length, price_cents_per_million_characters: Number(body.price_cents_per_million_characters), parent_voice_id: parent?.id || null };
    const snapshot: VoiceSource = { board_id: source.board.id as string, version_id: source.version.id as string, title: source.version.title as string, created_at: Number(source.version.created_at), sha256: source.digest,
      shot_number: shot.number, role: item.role, original_text: shot[item.role], shot_duration: shot.duration_seconds };
    return { settings, snapshot };
  });
  const requestKey = identifier(body.request_key); const digest = hash(JSON.stringify({ project: project.id, service: service.id, source: source.digest, records, ...productionHashPart(body.canvas_production_id) }));
  const connection = db(); connection.exec("BEGIN IMMEDIATE");
  try {
    const previous = connection.prepare("SELECT * FROM voice_batches WHERE request_key=?").get(requestKey);
    if (previous) { if (previous.request_hash !== digest) throw new RequestError("配音内容已变化，请重新获取报价", 409); connection.exec("COMMIT"); return voiceBatchDetail(previous.id as string); }
    const batchId = uuid(); const ids: string[] = []; const now = Date.now();
    for (const [index, record] of records.entries()) {
      const id = uuid(); ids.push(id); const settings = { ...record.settings, batch_id: batchId };
      connection.prepare(`INSERT INTO script_jobs (id,project_id,connection_id,connection_version,service_name,model,settings,request_json,request_key,request_hash,state,input_budget,estimated_cents,created_at,kind,source_snapshot,title)
        VALUES (?,?,?,?,?,?,?,?,?,?,'quoted',?,?,?,'voice',?,?)`).run(id, project.id, service.id, service.updated_at, service.name, service.model, JSON.stringify(settings),
        JSON.stringify({ model: service.model, input: settings.text, voice: settings.voice, speed: settings.speed, response_format: "wav" }), hash(batchId + ":" + index).slice(0, 32), hash(JSON.stringify(record)),
        settings.characters, Math.ceil(settings.characters * settings.price_cents_per_million_characters / 1000000), now + index, JSON.stringify(record.snapshot), settings.topic);
      linkCanvasProduction(body.canvas_production_id,project.id,"voice",{kind:"storyboard",id:body.source_board_id as string,version_id:body.source_version_id as string},id);
    }
    connection.prepare("INSERT INTO voice_batches (id,project_id,source_board_id,source_version_id,job_ids,request_key,request_hash,created_at) VALUES (?,?,?,?,?,?,?,?)")
      .run(batchId, project.id, body.source_board_id as string, body.source_version_id as string, JSON.stringify(ids), requestKey, digest, now);
    connection.exec("COMMIT"); return voiceBatchDetail(batchId);
  } catch (error) { if (connection.isTransaction) connection.exec("ROLLBACK"); throw error; }
}
export function confirmVoiceBatch(id: string) {
  recover(); const connection = db(); connection.exec("BEGIN IMMEDIATE");
  try {
    const batch = voiceBatchDetail(id);
    if (batch.jobs.every((job) => job.approved_at != null)) { connection.exec("COMMIT"); return batch; }
    for (const job of batch.jobs) {
      if (job.state !== "quoted" || job.approved_at != null) throw new RequestError("报价已变化或过期，请重新获取本组报价", 409);
      requireProject(job.project_id, "video"); const current = row(job.id); const service = getConnection(job.connection_id);
      if (!service || service.kind !== "api_key" || !service.enabled || service.check_status !== "ok" || service.updated_at !== current.connection_version) throw new RequestError("语音服务已变化，请检查连接后重新报价", 409);
      if (sourceVersion(job.project_id, job.source.board_id, job.source.version_id).digest !== job.source.sha256) throw new RequestError("来源分镜已变化，请重新报价", 409);
    }
    for (const job of batch.jobs) connection.prepare("UPDATE script_jobs SET state='queued',approved_at=? WHERE id=? AND state='quoted'").run(Date.now(), job.id);
    connection.exec("COMMIT"); return voiceBatchDetail(id);
  } catch (error) { if (connection.isTransaction) connection.exec("ROLLBACK"); throw error; }
}
export function cancelVoiceBatch(id: string) {
  const connection = db(); connection.exec("BEGIN IMMEDIATE");
  try {
    const batch = voiceBatchDetail(id);
    for (const job of batch.jobs) connection.prepare("UPDATE script_jobs SET state='cancelled',actual_cents=0,finished_at=?,error='已取消，未提交语音服务' WHERE id=? AND state IN ('quoted','queued') AND submitted_at IS NULL").run(Date.now(), job.id);
    connection.exec("COMMIT"); return voiceBatchDetail(id);
  } catch (error) { if (connection.isTransaction) connection.exec("ROLLBACK"); throw error; }
}
export async function publishVoice(id: string) {
  const job = voiceDetail(id); if (job.state !== "ready" || !job.result) throw new RequestError("配音生成完成并试听后才能保存到素材库", 409);
  requireProject(job.project_id, "video"); const content = await readFile(voicePath(id));
  if (content.length !== job.result.bytes || createHash("sha256").update(content).digest("hex") !== job.result.sha256) throw new RequestError("配音文件校验失败，请检查本地文件", 409);
  const assetId = await saveSource(bufferedSource(job.result.file_name, content), { category: "AI 配音", tags: ["镜头 " + job.source.shot_number, voiceRoleLabels[job.source.role]] });
  const connection = db(); connection.exec("BEGIN IMMEDIATE");
  try {
    linkProjectAssets(job.project_id, [assetId]);
    connection.prepare("INSERT OR IGNORE INTO voice_asset_links (voice_job_id,asset_id,project_id,source_board_id,source_version_id,shot_number,role,created_at) VALUES (?,?,?,?,?,?,?,?)")
      .run(id, assetId, job.project_id, job.source.board_id, job.source.version_id, job.source.shot_number, job.source.role, Date.now());
    connection.exec("COMMIT"); return { voice: voiceDetail(id), asset: publicAsset(findAsset(assetId)!) };
  } catch (error) { if (connection.isTransaction) connection.exec("ROLLBACK"); throw error; }
}
