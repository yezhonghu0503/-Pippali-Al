import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { linkSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dataDir, db, RequestError } from "./runs";
import type { ServiceConnection } from "./connection-types";

export type { ServiceConnection } from "./connection-types";

export const publicColumns = "id, kind, name, base_url, model, key_suffix, image_node, output_node, price_per_hour_cents, expected_seconds, enabled, created_at, updated_at, checked_at, check_status, input_price_cents, output_price_cents";

export function getConnection(id: unknown) {
  if (typeof id !== "string") return undefined;
  return db().prepare("SELECT " + publicColumns + " FROM connections WHERE id = ?").get(id) as ServiceConnection | undefined;
}

function masterKey() {
  const path = join(dataDir, ".vault-key");
  const temporary = path + "." + randomUUID();
  try {
    writeFileSync(temporary, randomBytes(32), { flag: "wx", mode: 0o600 });
    linkSync(temporary, path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  } finally {
    try { unlinkSync(temporary); } catch {}
  }
  const key = readFileSync(path);
  if (key.length !== 32) throw new Error("密钥保险库配置无效");
  return key;
}

function connectionConfig(id: string) {
  const row = db().prepare("SELECT encrypted_config FROM connections WHERE id = ?").get(id);
  if (!row) throw new RequestError("找不到这个连接", 404);
  const encrypted = Buffer.from(row.encrypted_config as string, "base64");
  const decipher = createDecipheriv("aes-256-gcm", masterKey(), encrypted.subarray(0, 12));
  decipher.setAAD(Buffer.from(id));
  decipher.setAuthTag(encrypted.subarray(-16));
  return JSON.parse(Buffer.concat([decipher.update(encrypted.subarray(12, -16)), decipher.final()]).toString()) as { api_key: string; workflow?: unknown };
}

export function connectionToken(id: string) {
  return connectionConfig(id).api_key;
}

function encryptConfig(id: string, config: { api_key: string; workflow?: unknown }) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", masterKey(), iv);
  cipher.setAAD(Buffer.from(id));
  return Buffer.concat([iv, cipher.update(JSON.stringify(config), "utf8"), cipher.final(), cipher.getAuthTag()]).toString("base64");
}

function connectionAddress(body: Record<string, unknown>) {
  if (typeof body.name !== "string" || !body.name.trim() || body.name.length > 80 ||
      typeof body.base_url !== "string" || body.base_url.length > 2048) throw new RequestError("请填写连接名称和服务地址");
  let url: URL;
  try { url = new URL(body.base_url); } catch { throw new RequestError("服务地址无效"); }
  if (url.username || url.password || url.search || url.hash ||
      !["https:", "http:"].includes(url.protocol)) throw new RequestError("地址须为 HTTP 或 HTTPS，认证信息请填入密钥栏");
  if (url.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]", "host.docker.internal"].includes(url.hostname)) {
    throw new RequestError("远程服务请使用 HTTPS，本机服务可使用 HTTP");
  }
  return url.toString().replace(/\/+$/, "");
}

function validateToken(value: unknown): asserts value is string {
  if (typeof value !== "string" || value.length > 4096 || /[^\x21-\x7e]/.test(value)) {
    throw new RequestError("密钥格式无效，无需认证时请留空");
  }
}

function modelName(value: unknown) {
  if (typeof value !== "string" || !value || value.length > 160 || /[\s\x00-\x1f\x7f]/.test(value)) {
    throw new RequestError("请填写不含空格的模型 ID，最多 160 个字符");
  }
  return value;
}

function keySuffix(token: string) {
  return token.length >= 8 ? token.slice(-4) : token ? "已设置" : "";
}

// Optional model prices (cents per million tokens) so generation buttons can show an estimate.
function tokenPrices(body: Record<string, unknown>) {
  const read = (value: unknown) => {
    if (value == null || value === "") return 0;
    if (!Number.isSafeInteger(value) || Number(value) < 0 || Number(value) > 100_000_000) throw new RequestError("模型单价须为 0 或以上的金额，单位为元 / 百万 token，最多两位小数");
    return Number(value);
  };
  return [read(body.input_price_cents), read(body.output_price_cents)];
}

export function createConnection(body: Record<string, unknown>) {
  db();
  const address = connectionAddress(body);
  validateToken(body.api_key);
  const kind = body.kind ?? "comfyui";
  if (kind !== "comfyui" && kind !== "api_key" && kind !== "ark_video") throw new RequestError("请选择支持的连接类型");
  if (kind === "api_key" || kind === "ark_video") {
    const model = modelName(body.model);
    if (!body.api_key) throw new RequestError("请填写 API 密钥");
    const id = randomUUID().replaceAll("-", "");
    const now = Date.now();
    db().prepare(`INSERT INTO connections
      (id,kind,name,base_url,model,encrypted_config,key_suffix,image_node,output_node,price_per_hour_cents,expected_seconds,created_at,updated_at,input_price_cents,output_price_cents)
      VALUES (?,?,?,?,?,?,?, '','',0,1,?,?,?,?)`)
      .run(id, kind, (body.name as string).trim(), address, model, encryptConfig(id, { api_key: body.api_key }), keySuffix(body.api_key), now, now, ...tokenPrices(body));
    return getConnection(id)!;
  }
  if (!Number.isSafeInteger(body.price_per_hour_cents) || Number(body.price_per_hour_cents) < 0 ||
      Number(body.price_per_hour_cents) > 100000 || !Number.isSafeInteger(body.expected_seconds) ||
      Number(body.expected_seconds) < 1 || Number(body.expected_seconds) > 1800) {
    throw new RequestError("请填写每小时价格和预计执行秒数（1–1800 秒）");
  }
  const workflow = body.workflow;
  if (!workflow || typeof workflow !== "object" || Array.isArray(workflow) ||
      JSON.stringify(workflow).length > 2000000) throw new RequestError("请导入 ComfyUI API 格式工作流 JSON");
  const nodes = workflow as Record<string, { class_type?: unknown; inputs?: unknown }>;
  if (!Object.keys(nodes).length || Object.values(nodes).some((node) =>
    !node || typeof node.class_type !== "string" || !node.inputs || typeof node.inputs !== "object")) {
    throw new RequestError("工作流需要使用 API 格式，每个节点须包含 class_type 和 inputs");
  }
  if (typeof body.image_node !== "string" || nodes[body.image_node]?.class_type !== "LoadImage" ||
      typeof body.output_node !== "string" || !nodes[body.output_node]) {
    throw new RequestError("请填写 LoadImage 参考图节点和视频输出节点的 ID");
  }
  const id = randomUUID().replaceAll("-", "");
  const encrypted = encryptConfig(id, { api_key: body.api_key, workflow });
  const now = Date.now();
  db().prepare(`
    INSERT INTO connections
      (id,name,base_url,encrypted_config,key_suffix,image_node,output_node,price_per_hour_cents,expected_seconds,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)
  `).run(id, (body.name as string).trim(), address, encrypted, keySuffix(body.api_key),
    body.image_node, body.output_node, Number(body.price_per_hour_cents), Number(body.expected_seconds), now, now);
  return getConnection(id)!;
}

export function updateConnection(id: string, body: Record<string, unknown>) {
  const current = getConnection(id);
  if (!current) throw new RequestError("找不到这个连接", 404);
  const now = Math.max(Date.now(), current.updated_at + 1);
  if (Object.keys(body).length === 1 && typeof body.enabled === "boolean") {
    db().prepare("UPDATE connections SET enabled = ?, updated_at = ? WHERE id = ?").run(body.enabled ? 1 : 0, now, id);
  } else {
    if (current.kind === "comfyui") throw new RequestError("ComfyUI 工作流请在游戏帧工作台中配置");
    if (body.kind != null && body.kind !== current.kind) throw new RequestError("连接类型不能修改，请新增对应类型的连接");
    if (body.updated_at !== current.updated_at) throw new RequestError("连接已被修改，请刷新后再保存", 409);
    const address = connectionAddress(body);
    const model = modelName(body.model);
    validateToken(body.api_key);
    const token = body.api_key || connectionToken(id);
    const [inputPrice, outputPrice] = tokenPrices(body);
    const changed = db().prepare(`UPDATE connections SET name=?,base_url=?,model=?,encrypted_config=?,key_suffix=?,input_price_cents=?,output_price_cents=?,updated_at=?,checked_at=NULL,check_status='' WHERE id=? AND updated_at=?`)
      .run((body.name as string).trim(), address, model, encryptConfig(id, { api_key: token }), keySuffix(token), inputPrice, outputPrice, now, id, current.updated_at);
    if (!changed.changes) throw new RequestError("连接已被修改，请刷新后再保存", 409);
  }
  return getConnection(id)!;
}

async function readServiceJson(response: Response) {
  if (!response.ok) {
    const message = [401, 403].includes(response.status) ? "认证失败，请检查密钥和访问权限"
      : response.status === 404 ? "未找到服务接口，请检查基础地址是否包含正确的路径（如 /v1）"
      : response.status === 429 ? "服务请求受限，请稍后重试" : "服务暂时不可用，请稍后重试";
    await response.body?.cancel();
    throw new RequestError(message, 502);
  }
  if (!response.body) throw new RequestError("服务返回了空响应", 502);
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      length += result.value.byteLength;
      if (length > 2_000_000) throw new RequestError("服务响应过大，无法读取连接信息", 502);
      parts.push(result.value);
    }
    try { return JSON.parse(Buffer.concat(parts).toString("utf8")); }
    catch { throw new RequestError("服务响应格式不兼容，请检查接口地址", 502); }
  } finally { await reader.cancel().catch(() => {}); }
}

export async function checkConnection(id: string) {
  const service = getConnection(id);
  if (!service?.enabled) throw new RequestError("连接不存在或已停用", 404);
  let models: string[] = [];
  let failure: RequestError | undefined;
  try {
    const token = connectionToken(id);
    const response = await fetch(service.base_url + (service.kind === "api_key" ? "/models" : service.kind === "ark_video" ? "/contents/generations/tasks?page_size=1" : "/system_stats"), {
      headers: token ? { Authorization: "Bearer " + token } : {},
      signal: AbortSignal.timeout(8000), redirect: "error", cache: "no-store",
    });
    if (service.kind === "api_key") {
      // Some providers (e.g. MiniMax) have no model list, or leave models out of it. In that case a one-line
      // chat request is the test: it proves the address, the key and the model ID together.
      const listed = response.ok ? await readServiceJson(response).catch(() => null) : (await response.body?.cancel(), null);
      if ([401, 403].includes(response.status)) throw new RequestError("认证失败，请检查密钥和访问权限", 502);
      if (response.status === 429) throw new RequestError("服务请求受限，请稍后重试", 502);
      const valid = listed && Array.isArray(listed.data) && listed.data.length <= 2000 && listed.data.every((entry: unknown) =>
        !!entry && typeof entry === "object" && "id" in entry && typeof entry.id === "string" && !!entry.id && entry.id.length <= 160);
      models = valid ? [...new Set<string>(listed.data.map((entry: { id: string }) => entry.id))].filter((model) => !token || !model.includes(token)) : [];
      if (!models.includes(service.model)) {
        const probe = await fetch(service.base_url + "/chat/completions", {
          method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
          body: JSON.stringify({ model: service.model, messages: [{ role: "user", content: "ping" }], max_tokens: 16, stream: false }),
          signal: AbortSignal.timeout(20000), redirect: "error", cache: "no-store",
        });
        // Both endpoints missing means a wrong address, not a wrong model: let readServiceJson say so.
        if (!probe.ok && [400, 404, 422].includes(probe.status) && !(probe.status === 404 && response.status === 404)) {
          await probe.body?.cancel();
          throw new RequestError(valid ? "服务已连通，但模型列表中没有配置的模型 ID，请编辑后重试" : "服务拒绝了这个模型 ID，请检查地址和模型名称", 422);
        }
        const answer = await readServiceJson(probe);
        if (!answer || !Array.isArray(answer.choices)) throw new RequestError("服务响应格式不兼容，请确认支持 OpenAI 兼容接口", 502);
        if (!models.includes(service.model)) models = [...models, service.model];
      }
    } else if (service.kind === "ark_video") {
      const info = await readServiceJson(response);
      if (!info || !Array.isArray(info.items)) throw new RequestError("视频任务列表格式不兼容，请确认使用火山方舟视频接口", 502);
    } else {
      const info = await readServiceJson(response);
      if (!info || !Array.isArray(info.devices)) throw new RequestError("服务响应格式不兼容，请确认地址属于 ComfyUI", 502);
    }
  } catch (error) {
    failure = error instanceof RequestError ? error : new RequestError("连接失败或超时，请检查地址、认证和网络", 502);
  }
  const checkedAt = Date.now();
  const changed = db().prepare("UPDATE connections SET checked_at=?,check_status=? WHERE id=? AND updated_at=? AND enabled=1")
    .run(checkedAt, failure ? "error" : "ok", id, service.updated_at);
  if (!changed.changes) throw new RequestError("测试期间连接配置已变化，请重新测试", 409);
  if (failure) throw failure;
  return { ok: true, connection: getConnection(id)!, models };
}
