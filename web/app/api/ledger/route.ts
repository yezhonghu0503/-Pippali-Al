import { db, findRun, handle, RequestError } from "../../../lib/runs";
import { requireProject } from "../../../lib/projects";
import { scriptLedger } from "../../../lib/scripts";

export function GET(request: Request) {
  return handle(async () => {
    const runId = new URL(request.url).searchParams.get("run");
    const project = requireProject(new URL(request.url).searchParams.get("project"));
    if (runId && !findRun(runId)) throw new RequestError("找不到这条制作任务", 404);
    const clauses = []; const args: string[] = [];
    if (runId) { clauses.push("q.run_id = ?"); args.push(runId); }
    if (project) { clauses.push("r.project_id = ?"); args.push(project.id); }
    const filter = clauses.length ? "WHERE " + clauses.join(" AND ") : "";
    const entries = db().prepare(`
      SELECT q.*, r.source_name, r.workflow_kind FROM cost_quotes q JOIN runs r ON r.id = q.run_id
      ${filter} ORDER BY q.created_at DESC, q.id DESC LIMIT 100
    `).all(...args);
    const totals = db().prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN mode = 'mock_gpu' THEN actual_cents ELSE 0 END), 0) AS simulated_cents,
        COALESCE(SUM(CASE WHEN mode IN ('local', 'comfyui') THEN actual_cents ELSE 0 END), 0) AS local_cents,
        COALESCE(SUM(CASE WHEN mode = 'comfyui' THEN estimated_usage_cents ELSE 0 END), 0) AS service_estimated_cents,
        COALESCE(SUM(CASE WHEN mode = 'comfyui' AND started_at IS NOT NULL AND actual_cents IS NULL THEN 1 ELSE 0 END), 0) AS unsettled_count,
        COUNT(*) AS quote_count
      FROM cost_quotes q JOIN runs r ON r.id = q.run_id ${filter}
    `).get(...args);
    const scripts = runId ? { entries: [], storyboards: [], voices: [], shots: [], totals: { count: 0, actual: 0, estimated: 0, unsettled: 0 } } : scriptLedger(project?.id);
    return Response.json({ entries, script_entries: scripts.entries, storyboard_entries: scripts.storyboards, voice_entries: scripts.voices, shot_entries: scripts.shots, totals: {
      ...totals,
      quote_count: Number(totals!.quote_count) + scripts.totals.count,
      local_cents: Number(totals!.local_cents) + scripts.totals.actual,
      service_estimated_cents: Number(totals!.service_estimated_cents) + scripts.totals.estimated,
      unsettled_count: Number(totals!.unsettled_count) + scripts.totals.unsettled,
    } }, { headers: { "Cache-Control": "no-store" } });
  });
}
