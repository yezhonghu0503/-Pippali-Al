import { RequestError } from "./runs";
import { connectionToken, getConnection } from "./connections";

// One model turn for the board agent. The browser runs the loop and the board tools (so edits show up live
// and stay undoable); the server only holds the key and talks to the provider.
const MAX_RESPONSE = 1_000_000;
const roles = new Set(["system", "user", "assistant", "tool"]);
const toolName = /^[a-z][a-z0-9_]{0,39}$/;

type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
// reasoning_content: thinking models (MiniMax, DeepSeek R-series…) return it and some require it back on the next turn.
type Message = { role: string; content: string | null; reasoning_content?: string; tool_calls?: ToolCall[]; tool_call_id?: string };
const MAX_REASONING = 40000;

function toolCalls(value: unknown): ToolCall[] | undefined {
  if (value == null) return undefined;
  if (!Array.isArray(value) || value.length > 16) throw new RequestError("工具调用记录无效");
  return value.map((call) => {
    const fn = call?.function;
    if (typeof call?.id !== "string" || call.id.length > 100 || typeof fn?.name !== "string" || !toolName.test(fn.name) ||
        typeof fn.arguments !== "string" || fn.arguments.length > 20000) throw new RequestError("工具调用记录无效");
    return { id: call.id, type: "function", function: { name: fn.name, arguments: fn.arguments } };
  });
}

function messages(value: unknown): Message[] {
  if (!Array.isArray(value) || !value.length || value.length > 120) throw new RequestError("对话记录无效");
  return value.map((item) => {
    if (!item || !roles.has(item.role) || !(item.content === null || typeof item.content === "string") || (item.content?.length ?? 0) > 40000) throw new RequestError("对话记录无效");
    if (item.role === "tool" && (typeof item.tool_call_id !== "string" || item.tool_call_id.length > 100)) throw new RequestError("对话记录无效");
    if (item.reasoning_content != null && (item.role !== "assistant" || typeof item.reasoning_content !== "string" || item.reasoning_content.length > MAX_REASONING)) throw new RequestError("对话记录无效");
    return { role: item.role, content: item.content, ...(item.role === "assistant" && item.reasoning_content ? { reasoning_content: item.reasoning_content } : {}), ...(item.role === "assistant" && item.tool_calls ? { tool_calls: toolCalls(item.tool_calls) } : {}), ...(item.role === "tool" ? { tool_call_id: item.tool_call_id } : {}) };
  });
}

function tools(value: unknown) {
  if (!Array.isArray(value) || value.length > 32) throw new RequestError("工具列表无效");
  return value.map((tool) => {
    const fn = tool?.function;
    if (tool?.type !== "function" || typeof fn?.name !== "string" || !toolName.test(fn.name) || typeof fn.description !== "string" || fn.description.length > 2000 ||
        !fn.parameters || typeof fn.parameters !== "object" || JSON.stringify(fn.parameters).length > 8000) throw new RequestError("工具列表无效");
    return { type: "function", function: { name: fn.name, description: fn.description, parameters: fn.parameters } };
  });
}

async function readJson(response: Response) {
  if (!response.ok) {
    await response.body?.cancel();
    throw new RequestError([401, 403].includes(response.status) ? "模型服务认证失败，请检查密钥和权限。"
      : response.status === 429 ? "模型服务限流，请稍后再试。"
      : response.status === 400 ? "模型服务拒绝了请求。这个模型可能不支持工具调用，请换一个支持 function calling 的模型。"
      : "模型服务返回错误，请检查接口地址和模型。", 502);
  }
  if (!response.body) throw new RequestError("模型服务返回了空响应。", 502);
  const reader = response.body.getReader(); const parts: Uint8Array[] = []; let bytes = 0;
  try {
    while (true) {
      const item = await reader.read(); if (item.done) break;
      bytes += item.value.byteLength; if (bytes > MAX_RESPONSE) throw new RequestError("模型响应过大，已停止读取。", 502);
      parts.push(item.value);
    }
    try { return JSON.parse(Buffer.concat(parts).toString("utf8")); } catch { throw new RequestError("模型服务没有返回兼容的 JSON。", 502); }
  } finally { await reader.cancel().catch(() => {}); }
}

export async function agentTurn(body: Record<string, unknown>) {
  const service = getConnection(body.connection_id);
  if (!service || service.kind !== "api_key" || !service.enabled || service.check_status !== "ok") throw new RequestError("请先选择一个已启用、测试通过的文本模型");
  const request = { model: service.model, messages: messages(body.messages), tools: tools(body.tools), tool_choice: "auto", max_tokens: 2048, stream: false };
  const token = connectionToken(service.id);
  const timeout = Math.min(120_000, Math.max(100, Number(process.env.PIPPALI_AGENT_TIMEOUT_MS) || 90_000));
  let answer;
  try {
    const response = await fetch(service.base_url + "/chat/completions", { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(request), redirect: "error", cache: "no-store", signal: AbortSignal.timeout(timeout) });
    answer = await readJson(response);
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError("模型服务没有响应或连接中断，请稍后再试。", 504);
  }
  const choice = answer?.choices?.[0], message = choice?.message;
  if (!message || !(message.content == null || typeof message.content === "string")) throw new RequestError("模型没有返回可用的回复。", 502);
  const clean = (text: string) => text.replaceAll(token, "[密钥已隐藏]");
  let calls: ToolCall[] | undefined;
  try { calls = toolCalls(message.tool_calls?.length ? message.tool_calls : undefined); } catch { throw new RequestError("模型返回的工具调用格式不对。", 502); }
  const usage = answer?.usage;
  const prompt = Number.isSafeInteger(usage?.prompt_tokens) && usage.prompt_tokens >= 0 ? usage.prompt_tokens : null;
  const completion = Number.isSafeInteger(usage?.completion_tokens) && usage.completion_tokens >= 0 ? usage.completion_tokens : null;
  const priced = service.input_price_cents > 0 || service.output_price_cents > 0;
  const cents = priced && prompt != null && completion != null ? (prompt * service.input_price_cents + completion * service.output_price_cents) / 1_000_000 : null;
  const reasoning = typeof message.reasoning_content === "string" && message.reasoning_content ? clean(message.reasoning_content).slice(0, MAX_REASONING) : undefined;
  return { message: { role: "assistant", content: message.content == null ? null : clean(message.content), ...(reasoning ? { reasoning_content: reasoning } : {}), ...(calls ? { tool_calls: calls.map((call) => ({ ...call, function: { ...call.function, arguments: clean(call.function.arguments) } })) } : {}) },
    finish_reason: typeof choice.finish_reason === "string" ? choice.finish_reason : null, cents };
}
