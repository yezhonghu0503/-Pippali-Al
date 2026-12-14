export type ConnectionKind = "comfyui" | "api_key" | "ark_video";

export type ServiceConnection = {
  id: string;
  kind: ConnectionKind;
  name: string;
  base_url: string;
  model: string;
  key_suffix: string;
  image_node: string;
  output_node: string;
  price_per_hour_cents: number;
  expected_seconds: number;
  enabled: number;
  created_at: number;
  updated_at: number;
  checked_at: number | null;
  check_status: "" | "ok" | "error";
  /** Text models: price per million tokens, in cents. 0 = not set. */
  input_price_cents: number;
  output_price_cents: number;
};
