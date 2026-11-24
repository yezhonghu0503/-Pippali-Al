import catalog from "./flow-catalog.json";
import { db, readOptions, RequestError } from "./runs";
import { validateTimeline } from "./timeline";

export type FlowDefinition = {
  id: string; name: string; version: number; kind?: "game_frames" | "video"; steps: string[];
  params: { in_frame: number | null; out_frame: number | null; blend: number; billing_mode: string; timeline?: unknown };
};
export const components = catalog.components;
export type RerunStage = "auto" | "source" | "chroma" | "loop" | "review" | "timeline" | "render";

export function validateFlow(value: unknown): FlowDefinition {
  const definition = value as FlowDefinition | null;
  if (!definition || definition.version !== 1 || !Array.isArray(definition.steps) ||
      !definition.steps.length || definition.steps.length > 64 || new Set(definition.steps).size !== definition.steps.length ||
      !definition.params || typeof definition.params !== "object") throw new RequestError("流程模板格式无效");
  let expected = "request";
  for (const id of definition.steps) {
    const component = components.find((item) => item.id === id);
    if (!component || !(Array.isArray(component.input) ? component.input.includes(expected) : component.input === expected)) throw new RequestError("流程组件的输入输出类型不兼容");
    expected = component.output;
  }
  if (expected !== "deliverable") throw new RequestError("流程需要产生交付物");
  readOptions(definition.params);
  if (!["local", "mock_gpu", "comfyui"].includes(definition.params.billing_mode)) throw new RequestError("模板费用模式无效");
  if (definition.kind === "video") {
    if (definition.params.billing_mode !== "local") throw new RequestError("视频模板使用本地处理");
    validateTimeline(definition.params.timeline, undefined, true);
  }
  return definition;
}

export function resolveFlow(id: unknown): FlowDefinition {
  if (id == null || id === "") return catalog.templates[0] as FlowDefinition;
  const builtIn = catalog.templates.find((item) => item.id === id);
  if (builtIn) return builtIn as FlowDefinition;
  if (typeof id !== "string") throw new RequestError("模板编号无效");
  const row = db().prepare("SELECT definition FROM flow_templates WHERE id = ?").get(id);
  if (!row) throw new RequestError("找不到这个流程模板", 404);
  return validateFlow(JSON.parse(row.definition as string));
}

export function readRerun(value: unknown): RerunStage {
  if (value == null) return "auto";
  if (["auto", "source", "chroma", "loop", "review", "timeline", "render"].includes(value as string)) return value as RerunStage;
  throw new RequestError("重跑步骤无效");
}

export function allTemplates(): FlowDefinition[] {
  return [...catalog.templates as FlowDefinition[], ...db().prepare("SELECT definition FROM flow_templates ORDER BY created_at DESC, id DESC")
    .all().map((row) => validateFlow(JSON.parse(row.definition as string)))];
}
