"""把固定的已审核版本打包为独立、可重取的项目交付文件。"""
import argparse
import hashlib
import json
import re
import shutil
import sqlite3
import subprocess
import sys
import time
import zipfile
from pathlib import Path
from tempfile import TemporaryDirectory

ID = re.compile(r"[0-9a-f]{32}\Z")
MAX_BYTES = 2 * 1024 ** 3
MAX_FILES = 20000


def digest_file(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def build(data_dir, delivery_id):
    if not ID.fullmatch(delivery_id):
        raise ValueError("交付编号无效")
    with sqlite3.connect(data_dir / "runs.sqlite", timeout=5) as connection:
        connection.row_factory = sqlite3.Row
        delivery = connection.execute("SELECT * FROM project_deliveries WHERE id = ?", (delivery_id,)).fetchone()
        if not delivery:
            raise ValueError("找不到项目交付记录")
        snapshot = json.loads(delivery["snapshot"])
        project_id = delivery["project_id"]
        if not ID.fullmatch(project_id) or snapshot.get("delivery_id") != delivery_id or snapshot.get("project", {}).get("id") != project_id:
            raise ValueError("交付快照无效")
        snapshot_hash = hashlib.sha256(delivery["snapshot"].encode()).hexdigest()
        parent = data_dir / "project_deliveries" / project_id
        parent.mkdir(parents=True, exist_ok=True)
        final = parent / delivery_id
        if final.exists():
            ready = json.loads((final / "ready.json").read_text())
            if ready["snapshot_hash"] != snapshot_hash or (final / "project.zip").stat().st_size != ready["bytes"] or digest_file(final / "project.zip") != ready["sha256"] or digest_file(final / "manifest.json") != ready["manifest_sha256"]:
                raise ValueError("已有交付文件校验失败，请检查备份")
            return {"bytes": ready["bytes"], "sha256": ready["sha256"], "manifest": json.loads((final / "manifest.json").read_text())}

        items = snapshot.get("items")
        if not isinstance(items, list) or not 1 <= len(items) <= 48 or len({item["run_id"] for item in items}) != len(items):
            raise ValueError("交付任务选择无效")
        files = []
        total_bytes = 0
        for index, item in enumerate(items, 1):
            run_id, revision, kind = item["run_id"], item["revision"], item["workflow_kind"]
            if not ID.fullmatch(run_id) or not ID.fullmatch(revision) or kind not in ("game_frames", "video"):
                raise ValueError("交付版本无效")
            folder = f"items/{index:02}_{kind}_{run_id[:8]}/{revision}"
            if item["folder"] != folder:
                raise ValueError("交付文件夹无效")
            version = connection.execute("SELECT approved_at FROM run_versions WHERE run_id = ? AND revision = ?", (run_id, revision)).fetchone()
            if version is None or version["approved_at"] is None:
                raise ValueError("所选版本尚未审核通过")
            source = data_dir / run_id / "deliverables" / revision
            if not source.is_dir() or source.is_symlink() or source.resolve() != source.absolute():
                raise ValueError(f"任务 {item['source_name']} 的成品目录缺失或无效")
            names = set()
            item_files = []
            for path in sorted(source.rglob("*")):
                if path.is_symlink():
                    raise ValueError("成品中包含无效链接，不能打包")
                if not path.is_file():
                    continue
                if not path.resolve().is_relative_to(source.resolve()):
                    raise ValueError("成品路径无效")
                relative = path.relative_to(source).as_posix()
                names.add(relative)
                size = path.stat().st_size
                total_bytes += size
                if total_bytes > MAX_BYTES:
                    raise ValueError("此次交付成品超过 2 GB，请减少任务后新建交付")
                item_files.append((path, folder + "/" + relative))
                if len(files) + len(item_files) > MAX_FILES:
                    raise ValueError("此次交付文件超过 20000 个，请减少任务后新建交付")
            if kind == "video":
                required = {"final.mp4", "timeline.json", "subtitles.ass", "subtitles.srt", "mix.wav"}
                if not required.issubset(names):
                    raise ValueError(f"任务 {item['source_name']} 的视频成品文件缺失")
            else:
                frames_json = [name for name in names if name.endswith("_frames.json")]
                if len(frames_json) != 1 or not any(name.endswith(".gif") for name in names):
                    raise ValueError(f"任务 {item['source_name']} 的图集成品文件缺失")
                metadata = json.loads((source / frames_json[0]).read_text())
                required = {metadata["atlas"]["file"], *(frame["png"] for frame in metadata["frames"])}
                if not metadata["frames"] or not required.issubset(names):
                    raise ValueError(f"任务 {item['source_name']} 的图集或透明帧缺失")
            files.extend(item_files)

    # 临时文件只属于本次交付。进程中断后下次构建清理尚未发布的残留。
    for abandoned in parent.glob(".build-" + delivery_id + "-*"):
        if abandoned.is_dir() and not abandoned.is_symlink():
            shutil.rmtree(abandoned)
    with TemporaryDirectory(prefix=".build-" + delivery_id + "-", dir=parent) as temp:
        staging = Path(temp) / "published"
        staging.mkdir()
        entries = []
        lines = ["Pippali AI 项目交付说明", "", "交付名称：" + snapshot["name"], "项目名称：" + snapshot["project"]["name"],
                 "项目说明：" + snapshot["project"]["description"], "交付记录：" + delivery_id,
                 "生成请求时间（UTC）：" + time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime(snapshot["created_at"] / 1000)),
                 "", "交付说明：", snapshot["notes"] or "未填写补充说明"]
        if snapshot.get("parent_delivery"):
            previous = snapshot["parent_delivery"]
            lines.extend(["", "上一份交付：" + previous["name"], "上一份交付记录：" + previous["id"],
                          "生成时的上次验收结果：" + {"pending": "待验收", "accepted": "已通过", "changes_requested": "需要修改"}[previous["review_state"]]])
            for feedback in snapshot.get("addressed_feedback", []):
                lines.extend(["修改意见：" + feedback["note"], "   原版本：" + feedback["source_revision"], "   本次版本：" + feedback["delivered_revision"]])
        lines.extend(["", "所选任务和版本："])
        for index, item in enumerate(items, 1):
            lines.extend([f"{index}. {item['source_name']}", "   类型：" + ("视频成片" if item["workflow_kind"] == "video" else "游戏动作帧"),
                          "   版本：" + item["revision"], "   文件夹：" + item["folder"]])
        lines.extend(["", "视频成品目录包含 MP4、时间线、字幕和混音；游戏帧目录包含图集、帧与锚点 JSON、GIF 和透明帧。",
                      "manifest.json 保存项目和版本快照，以及每个成品文件的字节数和 SHA-256，可用于核对交付内容。",
                      "此包保存所选的已审核版本。后续返工、重命名或调整任务归属不会改变此包。"])
        readme = ("\n".join(lines) + "\n").encode("utf-8")
        with zipfile.ZipFile(staging / "project.zip", "w", compression=zipfile.ZIP_DEFLATED, compresslevel=1, allowZip64=True) as archive:
            for path, name in files:
                before = path.stat()
                digest = hashlib.sha256()
                size = 0
                with path.open("rb") as source, archive.open(name, "w", force_zip64=True) as destination:
                    for chunk in iter(lambda: source.read(1024 * 1024), b""):
                        size += len(chunk)
                        if size > before.st_size:
                            raise ValueError("成品文件正在变化，请稍后重试")
                        digest.update(chunk)
                        destination.write(chunk)
                after = path.stat()
                if size != before.st_size or (after.st_size, after.st_mtime_ns, after.st_ino) != (before.st_size, before.st_mtime_ns, before.st_ino):
                    raise ValueError("成品文件正在变化，请稍后重试")
                entries.append({"path": name, "bytes": size, "sha256": digest.hexdigest()})
            archive.writestr("交付说明.txt", readme)
            entries.append({"path": "交付说明.txt", "bytes": len(readme), "sha256": hashlib.sha256(readme).hexdigest()})
            manifest = {**snapshot, "files": entries}
            manifest_bytes = (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
            archive.writestr("manifest.json", manifest_bytes)
        (staging / "manifest.json").write_bytes(manifest_bytes)
        ready = {"snapshot_hash": snapshot_hash, "bytes": (staging / "project.zip").stat().st_size,
                 "sha256": digest_file(staging / "project.zip"), "manifest_sha256": hashlib.sha256(manifest_bytes).hexdigest()}
        (staging / "ready.json").write_text(json.dumps(ready))
        staging.replace(final)
        return {"bytes": ready["bytes"], "sha256": ready["sha256"], "manifest": manifest}


def consume_one(connection, data_dir, lock_fd):
    row = connection.execute("""UPDATE project_deliveries SET state = 'building', error = NULL
        WHERE id = (SELECT id FROM project_deliveries WHERE state = 'queued' ORDER BY created_at,id LIMIT 1)
        RETURNING *""").fetchone()
    if row is None:
        return
    try:
        result = subprocess.run([sys.executable, "-m", "game_frames.deliveries", "--data-dir", str(data_dir), row["id"]],
                                capture_output=True, text=True, timeout=300, pass_fds=(lock_fd,))
        if result.returncode:
            raise ValueError(result.stderr.strip().splitlines()[-1] if result.stderr.strip() else "项目打包失败")
        output = json.loads(result.stdout)
    except (OSError, ValueError, subprocess.TimeoutExpired) as error:
        message = "打包超时，请减少任务后新建交付" if isinstance(error, subprocess.TimeoutExpired) else str(error)
        connection.execute("UPDATE project_deliveries SET state = 'failed', error = ? WHERE id = ? AND state = 'building'", (message[:300], row["id"]))
        print(f"项目交付 {row['id']}: {message}", file=sys.stderr, flush=True)
    else:
        connection.execute("""UPDATE project_deliveries SET state = 'ready', completed_at = ?, bytes = ?, sha256 = ?, manifest = ?, error = NULL
            WHERE id = ? AND state = 'building'""", (round(time.time() * 1000), output["bytes"], output["sha256"], json.dumps(output["manifest"], ensure_ascii=False), row["id"]))
        print(f"项目交付 {row['id']}: ready", flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", type=Path, required=True)
    parser.add_argument("delivery_id")
    args = parser.parse_args()
    try:
        print(json.dumps(build(args.data_dir.resolve(), args.delivery_id), ensure_ascii=False))
    except (OSError, ValueError, KeyError, sqlite3.Error) as error:
        parser.exit(1, str(error) + "\n")


if __name__ == "__main__":
    main()
