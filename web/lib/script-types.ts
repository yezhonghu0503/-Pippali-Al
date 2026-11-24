export type ScriptState = "quoted" | "generating" | "ready" | "failed" | "uncertain" | "expired";

export type ScriptSettings = {
  project_id: string;
  connection_id: string;
  topic: string;
  duration_seconds: number;
  style: string;
  audience: string;
  input_price_cents: number;
  output_price_cents: number;
  max_tokens: number;
};

export type ScriptContent = {
  title: string;
  logline: string;
  scenes: { heading: string; duration_seconds: number; visual: string; narration: string; dialogue: string }[];
};

export type ScriptJob = {
  origin?: "generated" | "external";
  kind: "script";
  id: string;
  project_id: string;
  connection_id: string;
  service_name: string;
  model: string;
  settings: ScriptSettings;
  state: ScriptState;
  input_budget: number;
  estimated_cents: number;
  usage_estimated_cents: number | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  actual_cents: number | null;
  settlement_note: string | null;
  created_at: number;
  approved_at: number | null;
  finished_at: number | null;
  current_version_id: string | null;
  error: string | null;
  title: string;
  draft_markdown?: string | null;
  result?: ScriptContent | null;
};

export type ScriptVersion = { id: string; title: string; content: string; created_at: number; parent_version_id: string | null };

export const scriptStateLabels: Record<ScriptState, string> = {
  quoted: "待确认费用", generating: "正在生成", ready: "已生成", failed: "生成失败", uncertain: "结果未确认", expired: "报价已过期",
};
