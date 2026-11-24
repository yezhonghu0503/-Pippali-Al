export type ProjectDelivery = {
  id: string; project_id: string; name: string; notes: string; state: "queued" | "building" | "ready" | "failed";
  created_at: number; completed_at: number | null; item_count: number; bytes: number | null; sha256: string | null; error: string | null;
  review_state: ReviewStatus; review_version: number; review_updated_at: number | null; parent_delivery_id: string | null;
};
export type DeliveryItem = {
  run_id: string; revision: string; source_name: string; workflow_kind: string; approved_at: number;
  created_at: number; reason: string; result: { duration: number; frames?: number; clip_count?: number };
  parameters: unknown; folder: string;
};
export type DeliverySnapshot = {
  schema_version: number; delivery_id: string; name: string; notes: string; created_at: number;
  project: { id: string; name: string; description: string; kind: string }; items: DeliveryItem[];
  parent_delivery?: { id: string; name: string; created_at: number; review_state: ReviewStatus; review_version: number };
  addressed_feedback?: { id: string; run_id: string; source_revision: string; delivered_revision: string; note: string }[];
};
export type DeliveryManifest = DeliverySnapshot & {
  files: { path: string; bytes: number; sha256: string }[];
};
export type DeliveryOption = {
  id: string; source_name: string; workflow_kind: string; state: string;
  versions: { revision: string; created_at: number; approved_at: number; reason: string; result: { duration: number } }[];
};
export type ReviewStatus = "pending" | "accepted" | "changes_requested";
export type FeedbackRework = { quote_id: string; status: string; revision: string | null; created_at: number; approved_at: number | null };
export type DeliveryFeedback = { id: string; review_id: string; delivery_id: string; project_id: string; run_id: string; revision: string; source_name: string; workflow_kind: string; note: string; created_at: number; reworks: FeedbackRework[] };
export type DeliveryReview = { id: string; delivery_id: string; project_id: string; version: number; status: ReviewStatus; note: string; created_at: number; feedback: DeliveryFeedback[] };
export type AcceptanceData = { delivery: ProjectDelivery; items: Pick<DeliveryItem,"run_id"|"revision"|"source_name"|"workflow_kind">[]; reviews: DeliveryReview[]; next_cursor: number | null; successors: ProjectDelivery[] };
export type FeedbackContextData = { feedback: DeliveryFeedback; delivery: ProjectDelivery; can_rework: boolean; message: string; reason: string };
