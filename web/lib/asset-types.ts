export type AssetKind = "video" | "image" | "audio" | "document";
export type Asset = {
  id: string; name: string; kind: AssetKind; mime: string; bytes: number;
  category: string; tags: string[]; created_at: number; deleted_at: number | null;
  usage_count: number; version_count: number; project_count: number;
};
export type AssetUsage = {
  run_id: string; source_name: string; state: string; workflow_kind: string;
  versions: { revision: string; created_at: number; approved_at: number | null }[];
};
export type AssetList = { assets: Asset[]; total: number; next_cursor: string | null; categories: string[] };
export type VoiceAssetUsage = { voice_job_id: string; project_id: string; source_board_id: string; source_version_id: string; shot_number: number; role: "narration" | "dialogue"; title: string };
export type ShotAssetUsage = {shot_job_id:string;project_id:string;source_board_id:string;source_version_id:string;shot_number:number;title:string};
