import { db, RequestError } from "./runs";
import { getConnection } from "./connections";
import { createScriptQuote, generateScript } from "./scripts";

// One-click generation from a canvas card. It reuses the script pipeline (quote row, ledger, provider checks),
// but confirms the quote immediately: the card's button already shows the estimate.
const style = "自然、清晰，有完整的开场和结尾";
const maxTokens = 2048;

function text(value: unknown, label: string, maximum: number) {
  if (value == null) return "";
  if (typeof value !== "string" || value.length > maximum) throw new RequestError(label + "最多 " + maximum + " 字");
  return value.trim();
}

export async function generateCanvasScript(canvasId: string, body: Record<string, unknown>) {
  const canvas = db().prepare("SELECT project_id FROM canvases WHERE id=?").get(canvasId);
  if (!canvas) throw new RequestError("画板不存在", 404);
  const service = getConnection(body.connection_id);
  if (!service || service.kind !== "api_key" || !service.enabled || service.check_status !== "ok") throw new RequestError("请先选择一个已启用、测试通过的文本模型");
  const prompt = text(body.prompt, "生成要求", 1000), context = text(body.context, "参考内容", 6000), current = text(body.current, "当前剧本", 6000);
  if (!prompt && !context && !current) throw new RequestError("写一句要求，或者连上一张便签作为参考");
  const topic = [prompt || "根据参考内容写一个短视频剧本", current && "在这一版基础上修改：\n" + current, context && "参考资料：\n" + context].filter(Boolean).join("\n\n").slice(0, 2000);
  const job = createScriptQuote({
    project_id: canvas.project_id, connection_id: service.id, topic, style, audience: "",
    duration_seconds: body.duration_seconds ?? 30, input_price_cents: service.input_price_cents, output_price_cents: service.output_price_cents,
    max_tokens: maxTokens, request_key: body.request_key,
  });
  const { script } = await generateScript(job.id);
  const priced = service.input_price_cents > 0 || service.output_price_cents > 0;
  return {
    state: script.state, error: script.error, text: script.state === "ready" ? (script as { draft_markdown?: string | null }).draft_markdown || "" : "",
    cents: priced ? script.usage_estimated_cents ?? script.estimated_cents : null, job_id: script.id,
  };
}
