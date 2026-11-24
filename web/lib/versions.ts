import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { dataDir, db, findRun, idPattern, type Run } from "./runs";

export type VersionResult = {
  in_frame?: number;
  out_frame?: number;
  duration: number;
  frames?: number;
  cols?: number;
  rows?: number;
  kind?: "video";
  width?: number; height?: number; fps?: number; clip_count?: number; subtitle_count?: number;
};

export type Version = {
  revision: string;
  created_at: number;
  approved_at: number | null;
  parent_revision: string | null;
  reason: string;
  blend: number;
  result: VersionResult;
  flow_trace: { id: string; stage: string; title: string; status: string; elapsed_ms: number; artifact?: string }[];
};

// 旧工作台已把完整版本存到磁盘，这里只补建索引。
function importLegacyVersions(run: Run) {
  if (run.history_imported) return;
  const connection = db();
  connection.exec("BEGIN IMMEDIATE");
  try {
    const current = findRun(run.id)!;
    if (!current.history_imported) {
      const reviews = join(dataDir, run.id, "reviews");
      const entries = existsSync(reviews) ? readdirSync(reviews) : [];
      for (const revision of entries.filter((entry) => idPattern.test(entry))) {
        const draftPath = join(reviews, revision, "draft.json");
        const draft = JSON.parse(readFileSync(draftPath, "utf8")).frames;
        const bundle = join(dataDir, run.id, "bundles", revision + ".zip");
        const createdAt = Math.round(statSync(draftPath).mtimeMs);
        const result: VersionResult = {
          in_frame: draft.loop.in_frame,
          out_frame: draft.loop.out_frame,
          duration: draft.loop.duration_s,
          frames: draft.sampling.frames,
          cols: draft.atlas.cols,
          rows: draft.atlas.rows,
        };
        connection.prepare(`
          INSERT OR IGNORE INTO run_versions
            (run_id, revision, created_at, approved_at, reason, blend, result)
          VALUES (?, ?, ?, ?, '', ?, ?)
        `).run(run.id, revision, createdAt, existsSync(bundle) ? Math.round(statSync(bundle).mtimeMs) : null,
          draft.seam_blend.frames, JSON.stringify(result));
      }
      connection.prepare("UPDATE runs SET history_imported = 1 WHERE id = ?").run(run.id);
    }
    connection.exec("COMMIT");
  } catch (error) {
    connection.exec("ROLLBACK");
    throw error;
  }
}

export function listVersions(run: Run): Version[] {
  importLegacyVersions(run);
  const rows = db().prepare(`
    SELECT revision, created_at, approved_at, parent_revision, reason, blend, result, flow_trace
    FROM run_versions WHERE run_id = ? ORDER BY created_at DESC, revision DESC
  `).all(run.id);
  return rows.map((row) => ({
    ...row, result: JSON.parse(row.result as string), flow_trace: JSON.parse(row.flow_trace as string),
  })) as Version[];
}
