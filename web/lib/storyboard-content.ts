import { RequestError } from "./runs";
import type { StoryboardContent } from "./storyboard-types";

export function validateStoryboard(value: unknown, duration: number, expectedCount?: number, token = ""): StoryboardContent {
  const text = (value: unknown, label: string, maximum: number, required = true) => {
    if (typeof value !== "string" || value.length > maximum || (required && !value.trim())) throw new RequestError(label + "为空或超出长度限制");
    const normalized = (token ? value.replaceAll(token, "[密钥已隐藏]") : value).trim();
    if (normalized.length > maximum) throw new RequestError(label + "超出长度限制");
    return normalized;
  };
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new RequestError("分镜内容格式无效");
  const board = value as { title?: unknown; shots?: unknown };
  if (!Array.isArray(board.shots) || board.shots.length < 1 || board.shots.length > 24 || (expectedCount != null && board.shots.length !== expectedCount)) throw new RequestError("分镜须包含 1–24 个镜头，生成数量须与本轮要求一致");
  const shots = board.shots.map((raw, index) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new RequestError("镜头格式无效");
    const shot = raw as Record<string, unknown>;
    if (shot.number !== index + 1) throw new RequestError("镜头序号须从 1 开始并按顺序排列");
    if (typeof shot.duration_seconds !== "number" || !Number.isFinite(shot.duration_seconds) || shot.duration_seconds <= 0 || shot.duration_seconds > 60) throw new RequestError("镜头时长须大于 0 且不超过 60 秒");
    return { number: index + 1, duration_seconds: shot.duration_seconds,
      scene: text(shot.scene, "场景名称", 200), framing: text(shot.framing, "景别", 120), camera: text(shot.camera, "运镜", 300),
      visual: text(shot.visual, "画面描述", 2000), narration: text(shot.narration, "旁白", 1000, false), dialogue: text(shot.dialogue, "对白", 1000, false),
      prompt: text(shot.prompt, "生成提示词", 2000), negative_prompt: text(shot.negative_prompt ?? "", "反向提示词", 500, false) };
  });
  if (Math.abs(shots.reduce((sum, shot) => sum + shot.duration_seconds, 0) - duration) > 1) throw new RequestError("镜头总时长须与剧本目标时长一致，允许相差 1 秒");
  const result = { title: text(board.title, "分镜标题", 120), shots };
  if (JSON.stringify(result).length > 80_000) throw new RequestError("分镜内容超过 80000 字符，请精简后保存");
  return result;
}

export function storyboardCsv(board: StoryboardContent) {
  const cell = (value: unknown) => {
    let text = String(value);
    if (/^[\s]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  };
  return "\ufeff" + [["镜头", "场景", "时长（秒）", "景别", "运镜", "画面", "旁白", "对白", "生成提示词", "反向提示词"],
    ...board.shots.map((shot) => [shot.number, shot.scene, shot.duration_seconds, shot.framing, shot.camera, shot.visual, shot.narration, shot.dialogue, shot.prompt, shot.negative_prompt])]
    .map((row) => row.map(cell).join(",")).join("\r\n");
}
