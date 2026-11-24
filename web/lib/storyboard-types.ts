import type { ScriptJob, ScriptSettings } from "./script-types";

export type StoryboardShot = {
  number: number;
  scene: string;
  duration_seconds: number;
  framing: string;
  camera: string;
  visual: string;
  narration: string;
  dialogue: string;
  prompt: string;
  negative_prompt: string;
};

export type StoryboardContent = { title: string; shots: StoryboardShot[] };
export type StoryboardSettings = ScriptSettings & { source_script_id: string; source_version_id: string; shot_count: number };
export type StoryboardSource = { script_id: string; version_id: string; title: string; created_at: number; sha256: string; content?: string };
export type StoryboardJob = Omit<ScriptJob, "kind" | "settings" | "result" | "draft_markdown"> & {
  kind: "storyboard";
  settings: StoryboardSettings;
  source: StoryboardSource;
  result?: StoryboardContent | null;
};
export type CreativeJob = ScriptJob | StoryboardJob;
export type CreativeKind = CreativeJob["kind"];
