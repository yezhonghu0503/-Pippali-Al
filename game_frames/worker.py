"""运行本地工作台队列中的游戏帧和视频成片任务。"""

import fcntl
import json
import os
import shutil
import signal
import sqlite3
import subprocess
import sys
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from .comfy import generate, RemotePending
from . import flows
from .deliveries import consume_one as consume_delivery
from .voices import consume_one as consume_voice, recover as recover_voices
from .shots import consume_one as consume_shot, recover as recover_shots


def check_video(video):
    probe = subprocess.run(
        [
            "ffprobe", "-v", "error", "-f", "mov", "-select_streams", "v:0",
            "-count_packets", "-show_entries", "stream=width,height,nb_read_packets,duration",
            "-of", "json", str(video),
        ],
        capture_output=True, text=True, timeout=20,
    )
    try:
        stream = json.loads(probe.stdout)["streams"][0]
        width = int(stream["width"])
        height = int(stream["height"])
        packets = int(stream["nb_read_packets"])
        duration = float(stream["duration"])
    except (IndexError, KeyError, ValueError) as exc:
        raise ValueError("无法读取 MP4 视频，请检查文件后重新上传") from exc
    if probe.returncode or not (0 < width <= 1920 and 0 < height <= 1920 and 0 < duration <= 10):
        raise ValueError("视频须在 10 秒以内，宽高均不超过 1920 像素")
    if not 3 <= packets <= 600 or width * height * packets > 160_000_000:
        raise ValueError("视频帧数或分辨率过高，请缩短片段或降低分辨率")


def process(data_dir, job, lock_fd):
    root = data_dir / job["id"]
    video_flow = job["workflow_kind"] == "video"
    command = [sys.executable, "-m", "game_frames.video" if video_flow else "game_frames", "--run-dir", str(root)]
    if job["action"] == "review":
        video = root / "原始视频" / "source.mp4"
        command += ["run"] if video_flow else ["run", str(video), "--name", "游戏动作帧", "--seam-blend", str(job["blend"])]
        if not video_flow and job["in_frame"] is not None:
            command += ["--in", str(job["in_frame"]), "--out", str(job["out_frame"])]
        # 工作流快照由消费循环传入，避免读取可变模板。
        snapshot = job.get("execution_flow")
        if snapshot:
            folder = root / "flows"
            folder.mkdir(exist_ok=True)
            path = folder / ((job["quote_id"] or job["id"]) + ".json")
            path.write_text(snapshot, encoding="utf-8")
            command += ["--flow-file", str(path)]
        command += ["--rerun-from", job.get("rerun_from", "auto")]
    else:
        command += ["approve", job["revision"]]

    process_result = subprocess.run(
        command, capture_output=True, text=True, timeout=180, pass_fds=(lock_fd,),
    )
    if process_result.returncode:
        message = process_result.stderr.strip().splitlines()
        raise ValueError(message[-1][:300] if message else "素材处理失败")

    status = json.loads(process_result.stdout)
    revision = status["revision"]
    draft = json.loads((root / "reviews" / revision / "draft.json").read_text())
    frames = draft.get("frames", {})
    loop = frames.get("loop", {})
    details = status.get("result") or {
        "in_frame": loop["in_frame"],
        "out_frame": loop["out_frame"],
        "duration": loop["duration_s"],
        "frames": frames["sampling"]["frames"],
        "cols": frames["atlas"]["cols"],
        "rows": frames["atlas"]["rows"],
    }
    if status["state"] == "approved":
        bundles = root / "bundles"
        bundles.mkdir(exist_ok=True)
        started = time.perf_counter()
        with TemporaryDirectory(dir=bundles) as temp:
            archive = shutil.make_archive(str(Path(temp) / "delivery"), "zip", status["delivery"])
            Path(archive).replace(bundles / (revision + ".zip"))
        for step in status.get("flow_trace", []):
            if step["stage"] == "export":
                step["status"] = "completed"
                step["elapsed_ms"] = round((time.perf_counter() - started) * 1000)
    return status["state"], revision, json.dumps(details), json.dumps(status.get("flow_trace", []))


def consume(data_dir, lock_fd):
    running = True

    def stop(_signum, _frame):
        nonlocal running
        running = False

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)

    database_path = data_dir / "runs.sqlite"
    connection = None
    try:
        while running:
            if connection is None:
                if not database_path.exists():
                    time.sleep(0.4)
                    continue
                connection = sqlite3.connect(database_path, timeout=5, isolation_level=None)
                connection.row_factory = sqlite3.Row
                table = connection.execute(
                    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'project_deliveries'"
                ).fetchone()
                columns = connection.execute("PRAGMA table_info(runs)").fetchall()
                if table is None or not any(column["name"] == "workflow_kind" for column in columns):
                    connection.close()
                    connection = None
                    time.sleep(0.4)
                    continue
                connection.execute("UPDATE runs SET state = 'queued' WHERE state = 'running'")
                connection.execute("UPDATE project_deliveries SET state = 'queued' WHERE state = 'building'")
                recover_voices(connection, data_dir)
                recover_shots(connection, data_dir)

            consume_delivery(connection, data_dir, lock_fd)
            if not running:
                break
            consume_voice(connection, data_dir, lock_fd)
            if not running:
                break
            consume_shot(connection, data_dir, lock_fd)
            if not running:
                break
            job = connection.execute("""
                UPDATE runs SET state = 'running'
                WHERE id = (SELECT id FROM runs WHERE state = 'queued'
                    OR (state = 'waiting_remote' AND queued_at <= CAST(strftime('%s','now') AS INTEGER) * 1000)
                    ORDER BY queued_at, id LIMIT 1)
                RETURNING *
            """).fetchone()
            if job is None:
                time.sleep(0.4)
                continue
            job = dict(job)
            job["execution_flow"] = job["flow_snapshot"]
            job["rerun_from"] = "auto"

            try:
                if job["action"] == "review" and job["quote_id"]:
                    quote = connection.execute(
                        "SELECT * FROM cost_quotes WHERE id = ? AND run_id = ?",
                        (job["quote_id"], job["id"]),
                    ).fetchone()
                    if quote is None or quote["approved_at"] is None or quote["status"] != "approved":
                        raise ValueError("本次运行尚未获得有效的费用批准")
                    if job["workflow_kind"] == "video" and quote["mode"] != "local":
                        raise ValueError("视频成片仅使用本地处理")
                    job["execution_flow"] = quote["flow_snapshot"] or job["flow_snapshot"]
                    job["rerun_from"] = quote["rerun_from"]
                    if job["execution_flow"]:
                        flows.validate(json.loads(job["execution_flow"]))
                    # 模拟供应商已交付的 GPU 任务以报价 id 为唯一标识。
                    # 先持久化一次结算，进程恢复后复用它和已有视频。
                    if quote["mode"] == "comfyui":
                        connection.execute(
                            "UPDATE cost_quotes SET started_at = COALESCE(started_at, ?) WHERE id = ?",
                            (round(time.time() * 1000), quote["id"]),
                        )
                        generate(connection, data_dir, job, quote)
                    else:
                        if job["workflow_kind"] != "video":
                            check_video(data_dir / job["id"] / "原始视频" / "source.mp4")
                        gpu_seconds = 90 if quote["mode"] == "mock_gpu" else 0
                        actual_cents = (gpu_seconds * 390 + 3599) // 3600
                        connection.execute("""
                            UPDATE cost_quotes SET actual_cents = ?, gpu_seconds = ?,
                                started_at = COALESCE(started_at, ?)
                            WHERE id = ? AND actual_cents IS NULL
                        """, (actual_cents, gpu_seconds, round(time.time() * 1000), job["quote_id"]))
                if job["action"] == "review" and job["workflow_kind"] != "video":
                    check_video(data_dir / job["id"] / "原始视频" / "source.mp4")
                state, revision, result, flow_trace = process(data_dir, job, lock_fd)
            except RemotePending as exc:
                connection.execute(
                    "UPDATE runs SET state = 'waiting_remote', error = ?, queued_at = ? WHERE id = ?",
                    (str(exc), round(time.time() * 1000) + 15000, job["id"]),
                )
            except (OSError, ValueError, subprocess.TimeoutExpired) as exc:
                message = "处理超时，请尝试更短的视频" if isinstance(exc, subprocess.TimeoutExpired) else str(exc)
                connection.execute("BEGIN IMMEDIATE")
                try:
                    connection.execute(
                        "UPDATE runs SET state = 'failed', error = ? WHERE id = ?",
                        (message[:300], job["id"]),
                    )
                    if job["action"] == "review" and job["quote_id"]:
                        finished_at = round(time.time() * 1000)
                        connection.execute("""
                            UPDATE cost_quotes SET status = 'failed', error = ?, finished_at = ?,
                                elapsed_ms = CASE WHEN started_at IS NOT NULL THEN MAX(0, ? - started_at) END
                            WHERE id = ?
                        """, (message[:300], finished_at, finished_at, job["quote_id"]))
                    connection.execute("COMMIT")
                except Exception:
                    connection.execute("ROLLBACK")
                    raise
                print(f'{job["id"]}: {message}', file=sys.stderr, flush=True)
            else:
                draft_path = data_dir / job["id"] / "reviews" / revision / "draft.json"
                review_draft = json.loads(draft_path.read_text())
                draft = review_draft.get("frames", {})
                timeline = review_draft.get("flow", {}).get("params", {}).get("timeline", {})
                used_names = {item["file"] for key in ("shots", "audio") for item in timeline.get(key, [])}
                approved_at = round(time.time() * 1000) if state == "approved" else None
                parent = job["revision"] if job["action"] == "review" else None
                connection.execute("BEGIN IMMEDIATE")
                try:
                    connection.execute("""
                        INSERT INTO run_versions
                            (run_id, revision, created_at, approved_at, parent_revision, reason, blend, result, flow_trace)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                        ON CONFLICT(run_id, revision) DO UPDATE SET
                            approved_at = COALESCE(run_versions.approved_at, excluded.approved_at),
                            flow_trace = excluded.flow_trace
                    """, (job["id"], revision, round(draft_path.stat().st_mtime * 1000),
                          approved_at, parent, job["pending_reason"], draft.get("seam_blend", {}).get("frames", 0), result, flow_trace))
                    for source in connection.execute("SELECT asset_id, source_name FROM run_assets WHERE run_id = ?", (job["id"],)).fetchall():
                        if job["workflow_kind"] != "video" or source["source_name"] in used_names:
                            connection.execute("INSERT OR IGNORE INTO version_assets (run_id, revision, asset_id) VALUES (?, ?, ?)",
                                               (job["id"], revision, source["asset_id"]))
                    connection.execute(
                        "UPDATE runs SET state = ?, revision = ?, result = ?, error = NULL, pending_reason = '' WHERE id = ?",
                        (state, revision, result, job["id"]),
                    )
                    if job["action"] == "review" and job["quote_id"]:
                        finished_at = round(time.time() * 1000)
                        connection.execute("""
                            UPDATE cost_quotes SET status = 'completed', revision = ?, finished_at = ?,
                                elapsed_ms = MAX(0, ? - started_at)
                            WHERE id = ?
                        """, (revision, finished_at, finished_at, job["quote_id"]))
                    connection.execute("COMMIT")
                except Exception:
                    connection.execute("ROLLBACK")
                    raise
                print(f'{job["id"]}: {state}', flush=True)
    finally:
        if connection is not None:
            connection.close()


def main():
    data_dir = Path(os.environ.get("PIPPALI_DATA_DIR", ".pippali-data")).resolve()
    data_dir.mkdir(parents=True, exist_ok=True)
    with (data_dir / ".worker.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            sys.exit("该数据目录已有工作进程")
        print(f"素材工作进程已就绪：{data_dir}", flush=True)
        consume(data_dir, lock.fileno())


if __name__ == "__main__":
    main()
