import { mkdirSync } from "node:fs";
import { resolve, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import catalog from "./flow-catalog.json";

export const dataDir = resolve(process.env.PIPPALI_DATA_DIR || "../.pippali-data");
export const previewName = "预览_90px_实际尺寸_原速.gif";
export const idPattern = /^[0-9a-f]{32}$/;
export const maxUpload = 32 * 1024 * 1024;

export type Run = {
  id: string;
  source_name: string;
  state: "awaiting_cost_approval" | "queued" | "running" | "waiting_remote" | "awaiting_review" | "approved" | "failed" | "cancelled";
  action: "review" | "approve";
  in_frame: number | null;
  out_frame: number | null;
  blend: number;
  revision: string | null;
  result: string | null;
  error: string | null;
  queued_at: number;
  pending_reason: string;
  history_imported: number;
  quote_id: string | null;
  input_kind: "video" | "image";
  reference_file: string | null;
  flow_snapshot: string | null;
  workflow_kind: "game_frames" | "video";
  project_id: string | null;
};

let database: DatabaseSync | undefined;

export function db() {
  if (!database) {
    mkdirSync(dataDir, { recursive: true });
    const connection = new DatabaseSync(join(dataDir, "runs.sqlite"));
    connection.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
    `);
    connection.exec("BEGIN IMMEDIATE");
    try {
      connection.exec(`
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY,
        source_name TEXT NOT NULL,
        state TEXT NOT NULL,
        action TEXT NOT NULL,
        in_frame INTEGER,
        out_frame INTEGER,
        blend INTEGER NOT NULL,
        revision TEXT,
        result TEXT,
        error TEXT,
        queued_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS run_versions (
        run_id TEXT NOT NULL,
        revision TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        approved_at INTEGER,
        parent_revision TEXT,
        reason TEXT NOT NULL DEFAULT '',
        blend INTEGER NOT NULL,
        result TEXT NOT NULL,
        PRIMARY KEY (run_id, revision)
      );
      CREATE TABLE IF NOT EXISTS cost_quotes (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        base_revision TEXT,
        mode TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        in_frame INTEGER,
        out_frame INTEGER,
        blend INTEGER NOT NULL,
        reason TEXT NOT NULL,
        estimated_cents INTEGER NOT NULL,
        actual_cents INTEGER,
        gpu_seconds INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        approved_at INTEGER,
        approved_by TEXT,
        started_at INTEGER,
        finished_at INTEGER,
        elapsed_ms INTEGER,
        revision TEXT,
        error TEXT
      );
      CREATE INDEX IF NOT EXISTS cost_quotes_run ON cost_quotes(run_id, created_at);
      CREATE TABLE IF NOT EXISTS connections (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        base_url TEXT NOT NULL,
        encrypted_config TEXT NOT NULL,
        key_suffix TEXT NOT NULL,
        image_node TEXT NOT NULL,
        output_node TEXT NOT NULL,
        price_per_hour_cents INTEGER NOT NULL,
        expected_seconds INTEGER NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS remote_jobs (
        quote_id TEXT PRIMARY KEY,
        connection_id TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'ready',
        prompt_id TEXT,
        uploaded_name TEXT,
        execution_seconds INTEGER,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS flow_templates (
        id TEXT PRIMARY KEY,
        definition TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS media_assets (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        mime TEXT NOT NULL,
        extension TEXT NOT NULL,
        sha256 TEXT NOT NULL UNIQUE,
        bytes INTEGER NOT NULL,
        category TEXT NOT NULL DEFAULT '未分类',
        tags TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS run_assets (
        run_id TEXT NOT NULL,
        asset_id TEXT NOT NULL,
        source_name TEXT NOT NULL,
        role TEXT NOT NULL,
        PRIMARY KEY (run_id, source_name, role)
      );
      CREATE INDEX IF NOT EXISTS run_assets_asset ON run_assets(asset_id);
      CREATE TABLE IF NOT EXISTS version_assets (
        run_id TEXT NOT NULL,
        revision TEXT NOT NULL,
        asset_id TEXT NOT NULL,
        PRIMARY KEY (run_id, revision, asset_id)
      );
      CREATE INDEX IF NOT EXISTS version_assets_asset ON version_assets(asset_id);
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS project_assets (
        project_id TEXT NOT NULL,
        asset_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (project_id, asset_id)
      );
      CREATE TABLE IF NOT EXISTS script_jobs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        connection_id TEXT NOT NULL,
        connection_version INTEGER NOT NULL,
        service_name TEXT NOT NULL,
        model TEXT NOT NULL,
        settings TEXT NOT NULL,
        request_json TEXT NOT NULL,
        request_key TEXT NOT NULL UNIQUE,
        request_hash TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'quoted',
        input_budget INTEGER NOT NULL,
        estimated_cents INTEGER NOT NULL,
        usage_estimated_cents INTEGER,
        prompt_tokens INTEGER,
        completion_tokens INTEGER,
        actual_cents INTEGER,
        settlement_note TEXT,
        settled_at INTEGER,
        created_at INTEGER NOT NULL,
        approved_at INTEGER,
        finished_at INTEGER,
        result_json TEXT,
        draft_markdown TEXT,
        title TEXT NOT NULL DEFAULT '',
        current_version_id TEXT,
        error TEXT
      );
      CREATE INDEX IF NOT EXISTS script_jobs_project ON script_jobs(project_id, created_at);
      CREATE TABLE IF NOT EXISTS script_versions (
        id TEXT PRIMARY KEY,
        script_id TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        parent_version_id TEXT,
        request_key TEXT NOT NULL,
        request_hash TEXT NOT NULL,
        UNIQUE(script_id, request_key)
      );
      CREATE INDEX IF NOT EXISTS script_versions_job ON script_versions(script_id, created_at);
      CREATE TABLE IF NOT EXISTS external_imports (
        id TEXT PRIMARY KEY,request_key TEXT NOT NULL UNIQUE,request_hash TEXT NOT NULL,
        asset_id TEXT NOT NULL,project_id TEXT,script_id TEXT,version_id TEXT,
        source_note TEXT NOT NULL,name TEXT NOT NULL,created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS external_imports_asset ON external_imports(asset_id);
      CREATE TABLE IF NOT EXISTS canvases (
        id TEXT PRIMARY KEY,project_id TEXT NOT NULL,title TEXT NOT NULL,current_version_id TEXT,
        created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,request_key TEXT NOT NULL UNIQUE,request_hash TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS canvases_project ON canvases(project_id,updated_at);
      CREATE TABLE IF NOT EXISTS canvas_versions (
        id TEXT PRIMARY KEY,canvas_id TEXT NOT NULL,number INTEGER NOT NULL,title TEXT NOT NULL,graph TEXT NOT NULL,
        created_at INTEGER NOT NULL,request_key TEXT NOT NULL,request_hash TEXT NOT NULL,parent_version_id TEXT,
        UNIQUE(canvas_id,request_key),UNIQUE(canvas_id,number)
      );
      CREATE TABLE IF NOT EXISTS canvas_references (
        canvas_id TEXT NOT NULL,version_id TEXT NOT NULL,node_id TEXT NOT NULL,kind TEXT NOT NULL,
        resource_id TEXT NOT NULL,resource_version_id TEXT,PRIMARY KEY(version_id,node_id)
      );
      CREATE INDEX IF NOT EXISTS canvas_references_resource ON canvas_references(kind,resource_id);
      CREATE TABLE IF NOT EXISTS canvas_productions (
        id TEXT PRIMARY KEY,canvas_id TEXT NOT NULL,node_id TEXT NOT NULL,project_id TEXT NOT NULL,
        action TEXT NOT NULL,source_snapshot TEXT NOT NULL,created_at INTEGER NOT NULL,
        request_key TEXT NOT NULL UNIQUE,request_hash TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS canvas_productions_canvas ON canvas_productions(canvas_id,created_at);
      CREATE TABLE IF NOT EXISTS canvas_production_jobs (
        production_id TEXT NOT NULL,job_id TEXT NOT NULL UNIQUE,PRIMARY KEY(production_id,job_id)
      );
      CREATE TABLE IF NOT EXISTS canvas_production_bindings (
        production_id TEXT NOT NULL,resource_key TEXT NOT NULL,node_id TEXT NOT NULL,version_id TEXT NOT NULL,
        request_key TEXT NOT NULL UNIQUE,request_hash TEXT NOT NULL,created_at INTEGER NOT NULL,
        PRIMARY KEY(production_id,resource_key)
      );
      CREATE TABLE IF NOT EXISTS voice_batches (
        id TEXT PRIMARY KEY,project_id TEXT NOT NULL,source_board_id TEXT NOT NULL,source_version_id TEXT NOT NULL,
        job_ids TEXT NOT NULL,request_key TEXT NOT NULL UNIQUE,request_hash TEXT NOT NULL,created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS shot_remote_tasks (
        job_id TEXT PRIMARY KEY,connection_id TEXT NOT NULL,base_url TEXT NOT NULL,encrypted_config TEXT NOT NULL,
        remote_id TEXT,next_poll_at INTEGER NOT NULL DEFAULT 0,query_failures INTEGER NOT NULL DEFAULT 0,
        remote_status TEXT NOT NULL DEFAULT ''
      );
      CREATE UNIQUE INDEX IF NOT EXISTS shot_remote_unique ON shot_remote_tasks(connection_id,remote_id) WHERE remote_id IS NOT NULL;
      CREATE TABLE IF NOT EXISTS shot_asset_links (
        shot_job_id TEXT PRIMARY KEY,asset_id TEXT NOT NULL,project_id TEXT NOT NULL,source_board_id TEXT NOT NULL,
        source_version_id TEXT NOT NULL,shot_number INTEGER NOT NULL,created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS shot_asset_asset ON shot_asset_links(asset_id);
      CREATE TABLE IF NOT EXISTS shot_batches (
        id TEXT PRIMARY KEY,project_id TEXT NOT NULL,source_board_id TEXT NOT NULL,source_version_id TEXT NOT NULL,
        source_title TEXT NOT NULL,request_key TEXT NOT NULL UNIQUE,request_hash TEXT NOT NULL,created_at INTEGER NOT NULL,approved_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS shot_batch_items (
        batch_id TEXT NOT NULL,job_id TEXT PRIMARY KEY,position INTEGER NOT NULL,UNIQUE(batch_id,position)
      );
      CREATE INDEX IF NOT EXISTS shot_batch_project ON shot_batches(project_id,created_at);
      CREATE TABLE IF NOT EXISTS assembly_drafts (
        id TEXT PRIMARY KEY,project_id TEXT NOT NULL,title TEXT NOT NULL,source_board_id TEXT NOT NULL,source_version_id TEXT NOT NULL,
        plan TEXT NOT NULL,created_at INTEGER NOT NULL,request_key TEXT NOT NULL UNIQUE,request_hash TEXT NOT NULL,
        run_id TEXT UNIQUE,parent_draft_id TEXT
      );
      CREATE INDEX IF NOT EXISTS assembly_project ON assembly_drafts(project_id,created_at);
      CREATE TABLE IF NOT EXISTS voice_asset_links (
        voice_job_id TEXT PRIMARY KEY,asset_id TEXT NOT NULL,project_id TEXT NOT NULL,source_board_id TEXT NOT NULL,
        source_version_id TEXT NOT NULL,shot_number INTEGER NOT NULL,role TEXT NOT NULL,created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS voice_assets_asset ON voice_asset_links(asset_id);
      CREATE INDEX IF NOT EXISTS project_assets_asset ON project_assets(asset_id);
      CREATE TABLE IF NOT EXISTS project_deliveries (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        name TEXT NOT NULL,
        notes TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'queued',
        created_at INTEGER NOT NULL,
        completed_at INTEGER,
        item_count INTEGER NOT NULL,
        bytes INTEGER,
        sha256 TEXT,
        error TEXT,
        request_key TEXT NOT NULL,
        request_hash TEXT NOT NULL,
        snapshot TEXT NOT NULL,
        manifest TEXT,
        UNIQUE(project_id, request_key)
      );
      CREATE INDEX IF NOT EXISTS project_deliveries_queue ON project_deliveries(state,created_at,id);
      CREATE INDEX IF NOT EXISTS project_deliveries_project ON project_deliveries(project_id,created_at,id);
      CREATE TABLE IF NOT EXISTS delivery_reviews (
        id TEXT PRIMARY KEY,
        delivery_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        status TEXT NOT NULL,
        note TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        request_key TEXT NOT NULL,
        request_hash TEXT NOT NULL,
        UNIQUE(delivery_id,version),
        UNIQUE(delivery_id,request_key)
      );
      CREATE TABLE IF NOT EXISTS delivery_feedback (
        id TEXT PRIMARY KEY,
        review_id TEXT NOT NULL,
        delivery_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        run_id TEXT NOT NULL,
        revision TEXT NOT NULL,
        source_name TEXT NOT NULL,
        workflow_kind TEXT NOT NULL,
        note TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        UNIQUE(review_id,run_id)
      );
      CREATE INDEX IF NOT EXISTS delivery_reviews_delivery ON delivery_reviews(delivery_id,version);
      CREATE INDEX IF NOT EXISTS delivery_feedback_review ON delivery_feedback(review_id);
      CREATE TABLE IF NOT EXISTS batches (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        project_id TEXT,
        project_snapshot TEXT,
        flow_snapshot TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        item_count INTEGER NOT NULL,
        request_key TEXT NOT NULL UNIQUE,
        request_hash TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS batch_items (
        batch_id TEXT NOT NULL,
        run_id TEXT NOT NULL UNIQUE,
        position INTEGER NOT NULL,
        asset_id TEXT NOT NULL,
        source_name TEXT NOT NULL,
        PRIMARY KEY (batch_id,run_id)
      );
      CREATE TABLE IF NOT EXISTS batch_rounds (
        id TEXT PRIMARY KEY,
        batch_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        reason TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        request_key TEXT NOT NULL,
        request_hash TEXT NOT NULL,
        UNIQUE(batch_id,request_key)
      );
      CREATE TABLE IF NOT EXISTS batch_round_items (
        round_id TEXT NOT NULL,
        run_id TEXT NOT NULL,
        quote_id TEXT NOT NULL UNIQUE,
        project_id TEXT,
        PRIMARY KEY (round_id,run_id)
      );
      CREATE INDEX IF NOT EXISTS batches_project ON batches(project_id,created_at,id);
      CREATE INDEX IF NOT EXISTS batch_rounds_batch ON batch_rounds(batch_id,created_at,id);
      CREATE TABLE IF NOT EXISTS batch_events (
        id TEXT PRIMARY KEY,
        batch_id TEXT NOT NULL,
        action TEXT NOT NULL,
        detail TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS batch_events_batch ON batch_events(batch_id,created_at,id);
      `);
      const deliveryColumns = connection.prepare("PRAGMA table_info(project_deliveries)").all();
      if (!deliveryColumns.some((column) => column.name === "review_state")) {
        connection.exec("ALTER TABLE project_deliveries ADD COLUMN review_state TEXT NOT NULL DEFAULT 'pending'");
        connection.exec("ALTER TABLE project_deliveries ADD COLUMN review_version INTEGER NOT NULL DEFAULT 0");
        connection.exec("ALTER TABLE project_deliveries ADD COLUMN review_updated_at INTEGER");
        connection.exec("ALTER TABLE project_deliveries ADD COLUMN parent_delivery_id TEXT");
      }
      connection.exec("CREATE INDEX IF NOT EXISTS project_deliveries_parent ON project_deliveries(parent_delivery_id)");
      const connectionColumns = connection.prepare("PRAGMA table_info(connections)").all();
      const canvasColumns = connection.prepare("PRAGMA table_info(canvases)").all();
      if (!canvasColumns.some((column) => column.name === "draft_graph")) {
        connection.exec("ALTER TABLE canvases ADD COLUMN draft_graph TEXT");
        connection.exec("ALTER TABLE canvases ADD COLUMN draft_title TEXT");
        connection.exec("ALTER TABLE canvases ADD COLUMN draft_base_version_id TEXT");
        connection.exec("ALTER TABLE canvases ADD COLUMN draft_updated_at INTEGER");
      }
      // Deleting a board only hides it (deleted_at), so it can be undone and nothing it produced is touched.
      if (!canvasColumns.some((column) => column.name === "deleted_at")) connection.exec("ALTER TABLE canvases ADD COLUMN deleted_at INTEGER");
      const creativeColumns = connection.prepare("PRAGMA table_info(script_jobs)").all();
      if (!creativeColumns.some((column) => column.name === "kind")) connection.exec("ALTER TABLE script_jobs ADD COLUMN kind TEXT NOT NULL DEFAULT 'script'");
      if (!creativeColumns.some((column) => column.name === "origin")) connection.exec("ALTER TABLE script_jobs ADD COLUMN origin TEXT NOT NULL DEFAULT 'generated'");
      if (!creativeColumns.some((column) => column.name === "source_snapshot")) connection.exec("ALTER TABLE script_jobs ADD COLUMN source_snapshot TEXT");
      if (!creativeColumns.some((column) => column.name === "submitted_at")) connection.exec("ALTER TABLE script_jobs ADD COLUMN submitted_at INTEGER");
      for (const [name, definition] of [
        ["kind", "TEXT NOT NULL DEFAULT 'comfyui'"],
        ["model", "TEXT NOT NULL DEFAULT ''"],
        ["updated_at", "INTEGER NOT NULL DEFAULT 0"],
        ["checked_at", "INTEGER"],
        ["check_status", "TEXT NOT NULL DEFAULT ''"],
        ["input_price_cents", "INTEGER NOT NULL DEFAULT 0"],
        ["output_price_cents", "INTEGER NOT NULL DEFAULT 0"],
      ]) {
        if (!connectionColumns.some((column) => column.name === name)) {
          connection.exec("ALTER TABLE connections ADD COLUMN " + name + " " + definition);
        }
      }
      const columns = connection.prepare("PRAGMA table_info(runs)").all();
      if (!columns.some((column) => column.name === "pending_reason")) {
        connection.exec("ALTER TABLE runs ADD COLUMN pending_reason TEXT NOT NULL DEFAULT ''");
      }
      if (!columns.some((column) => column.name === "history_imported")) {
        connection.exec("ALTER TABLE runs ADD COLUMN history_imported INTEGER NOT NULL DEFAULT 0");
      }
      if (!columns.some((column) => column.name === "quote_id")) {
        connection.exec("ALTER TABLE runs ADD COLUMN quote_id TEXT");
      }
      if (!columns.some((column) => column.name === "input_kind")) {
        connection.exec("ALTER TABLE runs ADD COLUMN input_kind TEXT NOT NULL DEFAULT 'video'");
        connection.exec("ALTER TABLE runs ADD COLUMN reference_file TEXT");
      }
      if (!columns.some((column) => column.name === "flow_snapshot")) {
        connection.exec("ALTER TABLE runs ADD COLUMN flow_snapshot TEXT");
      }
      if (!columns.some((column) => column.name === "workflow_kind")) {
        connection.exec("ALTER TABLE runs ADD COLUMN workflow_kind TEXT NOT NULL DEFAULT 'game_frames'");
      }
      if (!columns.some((column) => column.name === "project_id")) {
        connection.exec("ALTER TABLE runs ADD COLUMN project_id TEXT");
      }
      connection.exec("CREATE INDEX IF NOT EXISTS runs_project ON runs(project_id)");
      const quoteColumns = connection.prepare("PRAGMA table_info(cost_quotes)").all();
      if (!quoteColumns.some((column) => column.name === "connection_id")) {
        connection.exec("ALTER TABLE cost_quotes ADD COLUMN connection_id TEXT");
        connection.exec("ALTER TABLE cost_quotes ADD COLUMN price_per_hour_cents INTEGER");
        connection.exec("ALTER TABLE cost_quotes ADD COLUMN expected_seconds INTEGER");
        connection.exec("ALTER TABLE cost_quotes ADD COLUMN estimated_usage_cents INTEGER");
        connection.exec("ALTER TABLE cost_quotes ADD COLUMN settled_at INTEGER");
        connection.exec("ALTER TABLE cost_quotes ADD COLUMN settlement_note TEXT");
      }
      if (!quoteColumns.some((column) => column.name === "flow_snapshot")) {
        connection.exec("ALTER TABLE cost_quotes ADD COLUMN flow_snapshot TEXT");
        connection.exec("ALTER TABLE cost_quotes ADD COLUMN rerun_from TEXT NOT NULL DEFAULT 'auto'");
      }
      if (!quoteColumns.some((column) => column.name === "feedback_id")) {
        connection.exec("ALTER TABLE cost_quotes ADD COLUMN feedback_id TEXT");
      }
      connection.exec("CREATE INDEX IF NOT EXISTS cost_quotes_feedback ON cost_quotes(feedback_id)");
      const versionColumns = connection.prepare("PRAGMA table_info(run_versions)").all();
      if (!versionColumns.some((column) => column.name === "flow_trace")) {
        connection.exec("ALTER TABLE run_versions ADD COLUMN flow_trace TEXT NOT NULL DEFAULT '[]'");
      }
      connection.exec("COMMIT");
    } catch (error) {
      connection.exec("ROLLBACK");
      connection.close();
      throw error;
    }
    database = connection;
  }
  return database;
}

export function findRun(id: string) {
  if (!idPattern.test(id)) return undefined;
  return db().prepare("SELECT * FROM runs WHERE id = ?").get(id) as Run | undefined;
}

export class RequestError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export async function handle(operation: () => Promise<Response>) {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof RequestError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof SyntaxError) {
      return Response.json({ error: "请求格式无效" }, { status: 400 });
    }
    console.error(error);
    return Response.json({ error: "工作台暂时无法完成请求，请重试" }, { status: 500 });
  }
}

export function checkOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && new URL(origin).host !== request.headers.get("host")) {
    throw new RequestError("请从本机工作台提交请求", 403);
  }
}

export function readOptions(fields: Record<string, unknown>) {
  function integer(value: unknown) {
    if (value == null || value === "") return null;
    if (typeof value !== "number" && (typeof value !== "string" || !/^\d+$/.test(value))) {
      throw new RequestError("请输入非负整数帧号");
    }
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < 0 || number > 10_000) {
      throw new RequestError("帧号或补帧数超出范围");
    }
    return number;
  }

  const start = integer(fields.in_frame);
  const end = integer(fields.out_frame);
  if ((start == null) !== (end == null) || (start != null && end != null && start >= end)) {
    throw new RequestError("请同时填写入点和出点，且入点必须小于出点");
  }
  const blend = integer(fields.blend) ?? 0;
  if (blend > 24) throw new RequestError("接缝补帧最多 24 帧");
  return { start, end, blend };
}

export function publicRun(run: Run) {
  const { result, ...details } = run;
  const quote = run.quote_id ? db().prepare("SELECT * FROM cost_quotes WHERE id = ? AND run_id = ?").get(run.quote_id, run.id) : null;
  const remote_job = run.quote_id ? db().prepare("SELECT state, prompt_id FROM remote_jobs WHERE quote_id = ?").get(run.quote_id) : null;
  return { ...details, flow_snapshot: run.flow_snapshot ? JSON.parse(run.flow_snapshot) : catalog.templates[0],
    batch: db().prepare("SELECT b.id,b.name FROM batch_items i JOIN batches b ON b.id=i.batch_id WHERE i.run_id=?").get(run.id) || null,
    assembly: db().prepare("SELECT id,title,source_board_id,source_version_id FROM assembly_drafts WHERE run_id=?").get(run.id) || null,
    project: run.project_id ? db().prepare("SELECT id, name, kind FROM projects WHERE id = ?").get(run.project_id) : null,
    result: result ? JSON.parse(result) : null, quote, remote_job };
}
