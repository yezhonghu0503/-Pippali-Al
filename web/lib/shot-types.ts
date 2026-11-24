import type { ScriptJob, ScriptState } from "./script-types";
import type { StoryboardShot } from "./storyboard-types";

export type ShotState = ScriptState | "queued" | "waiting_remote" | "downloading" | "cancelled";
export type ShotSettings = {
  project_id: string; connection_id: string; topic: string; prompt: string; negative_prompt: string;
  duration_seconds: number; ratio: "16:9" | "9:16" | "1:1"; resolution: "480p" | "720p";
  estimated_tokens: number; price_cents_per_million_tokens: number; parent_shot_id: string | null;
};
export type ShotSource = { board_id: string; version_id: string; title: string; created_at: number; sha256: string; shot: StoryboardShot };
export type ShotVideo = { file_name: string; duration_seconds: number; width: number; height: number; bytes: number; sha256: string; preview_bytes: number; preview_sha256: string };
export type ShotJob = Omit<ScriptJob, "kind" | "state" | "settings" | "result" | "draft_markdown"> & {
  kind: "shot"; state: ShotState; settings: ShotSettings; source: ShotSource; result: ShotVideo | null;
  submitted_at: number | null; remote_id: string | null; remote_status: string; published_asset_id: string | null; batch_id: string | null;
};
export type ShotBatch = {id:string;project_id:string;source_board_id:string;source_version_id:string;source_title:string;created_at:number;approved_at:number|null;jobs:ShotJob[];estimated_cents:number};
export const shotStateLabels: Record<ShotState,string> = { quoted:"待确认费用", queued:"等待提交", generating:"正在提交", waiting_remote:"模型生成中", downloading:"正在取回视频", ready:"可预览", failed:"生成失败", uncertain:"结果待核对", expired:"报价已过期", cancelled:"已取消" };
export const activeShotStates: ShotState[] = ["queued","generating","waiting_remote","downloading"];
