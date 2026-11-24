export type ProjectKind = "video" | "game_frames" | "mixed";
export type ProjectOption = { id: string; name: string; kind: ProjectKind };
export type Project = ProjectOption & { description: string; created_at: number; updated_at: number };
export type ProjectSummary = { task_count: number; asset_count: number; version_count: number; delivered_version_count: number; states: Record<string, number> };
export type ProjectCard = Project & ProjectSummary;
export type ProjectVersion = {
  run_id: string; source_name: string; workflow_kind: string; revision: string; created_at: number;
  approved_at: number | null; reason: string; result: { duration: number; frames?: number; clip_count?: number };
};
