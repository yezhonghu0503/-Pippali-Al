"""用本地视频准备、审核和交付一组游戏动作帧。"""

import argparse
import fcntl
import hashlib
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

import numpy as np
from PIL import Image

from . import postprocess, flows


PREVIEW = "预览_90px_实际尺寸_原速.gif"


def video_digest(video):
    with video.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def prepare(run_dir, video, digest, force=False, required=False):
    cache = run_dir / "cache" / f"chroma-v1-{digest}.npz"
    if required and not cache.exists():
        raise ValueError("缺少抠像结果，请从抠像步骤重跑")
    if cache.exists() and not force:
        with np.load(cache, allow_pickle=False) as saved:
            rgba, metadata = saved["rgba"], json.loads(saved["metadata"].item())
        print("复用抠像缓存", file=sys.stderr)
        return rgba, metadata

    print("解码视频并抠像", file=sys.stderr)
    rgba, metadata = postprocess.prepare(video)
    if video_digest(video) != digest:
        raise ValueError("视频在处理时发生了变化，请重新运行")
    cache.parent.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=run_dir) as tmp:
        staged = Path(tmp) / "chroma.npz"
        np.savez_compressed(staged, rgba=rgba, metadata=json.dumps(metadata))
        staged.replace(cache)
    return rgba, metadata


def make_review(args):
    root = args.run_dir
    video = args.video.resolve()
    name = args.name or video.stem
    if name in (".", "..") or Path(name).name != name:
        raise ValueError("素材名称须为单个文件名")
    if (args.in_frame is None) != (args.out_frame is None):
        raise ValueError("请同时指定 --in 和 --out")
    if args.seam_blend < 0:
        raise ValueError("--seam-blend 不能为负数")
    definition = flows.validate(json.loads(args.flow_file.read_text())) if args.flow_file else flows.template(args.template)
    if definition.get("kind", "game_frames") != "game_frames":
        raise ValueError("请选择游戏动作帧模板")
    definition = {**definition, "params": {
        **definition["params"], "in_frame": args.in_frame,
        "out_frame": args.out_frame, "blend": args.seam_blend,
    }}
    trace = []
    values = {}
    revision = uuid4().hex
    reviews = root / "reviews"
    reviews.mkdir(exist_ok=True)

    with TemporaryDirectory(dir=root) as tmp:
        staging = Path(tmp) / "review"
        frame_dir = staging / "透明帧" / "循环12fps"
        frame_dir.mkdir(parents=True)

        def source():
            values["digest"] = video_digest(video)
            return args.rerun_from in ("chroma", "loop", "review"), values["digest"]

        def chroma():
            digest = values["digest"]
            cache = root / "cache" / f"chroma-v1-{digest}.npz"
            force = args.rerun_from in ("source", "chroma")
            reused = cache.exists() and not force
            values["rgba"], values["prepared"] = prepare(
                root, video, digest, force=force,
                required=args.rerun_from in ("loop", "review"),
            )
            return reused, str(cache.relative_to(root))

        def loop():
            settings = json.dumps([
                "loop-v1", values["digest"], name, os.path.relpath(video, root),
                args.in_frame, args.out_frame, args.seam_blend,
            ], ensure_ascii=False).encode()
            key = hashlib.sha256(settings).hexdigest()
            cache = root / "cache" / f"loop-v1-{key}.npz"
            if args.rerun_from == "review" and not cache.exists():
                # 升级前的版本已有透明循环帧，可直接补建循环缓存。
                previous = root / "reviews" / current_revision(root)
                draft = json.loads((previous / "draft.json").read_text(encoding="utf-8"))
                meta = draft["frames"]
                manual = args.in_frame is not None
                compatible = (
                    draft["name"] == name and meta["source_sha256"] == values["digest"]
                    and meta["loop"]["manual_override"] == manual
                    and (not manual or (meta["loop"]["in_frame"], meta["loop"]["out_frame"]) == (args.in_frame, args.out_frame))
                    and meta["seam_blend"]["frames"] == args.seam_blend
                )
                if not compatible:
                    raise ValueError("缺少匹配的循环结果，请从选循环步骤重跑")
                restored = []
                for frame in meta["frames"]:
                    frame_path = (previous / frame["png"]).resolve()
                    if not frame_path.is_relative_to(previous.resolve()):
                        raise ValueError("旧版循环帧路径无效")
                    with Image.open(frame_path) as cell:
                        restored.append(np.asarray(cell.convert("RGBA")))
                cached = Path(tmp) / "restored-loop.npz"
                np.savez_compressed(cached, cells=np.stack(restored), metadata=json.dumps(meta, ensure_ascii=False))
                cached.replace(cache)
            reused = cache.exists() and args.rerun_from in ("auto", "review")
            if reused:
                with np.load(cache, allow_pickle=False) as saved:
                    values["cells"] = [Image.fromarray(cell) for cell in saved["cells"]]
                    values["meta"] = json.loads(saved["metadata"].item())
            else:
                values["cells"], values["meta"] = postprocess.make_review(
                    values["rgba"], values["prepared"], os.path.relpath(video, root),
                    values["digest"], name, args.in_frame, args.out_frame, args.seam_blend,
                )
                cached = Path(tmp) / "loop.npz"
                np.savez_compressed(cached, cells=np.stack([np.asarray(cell) for cell in values["cells"]]),
                                    metadata=json.dumps(values["meta"], ensure_ascii=False))
                cached.replace(cache)
            return reused, str(cache.relative_to(root))

        def review():
            cells, meta = values["cells"], values["meta"]
            for cell, frame in zip(cells, meta["frames"], strict=True):
                cell.save(staging / frame["png"])
            preview = [postprocess.on_paper(cell.resize((90, 90), Image.Resampling.LANCZOS)) for cell in cells]
            durations = postprocess.gif_durations(len(cells), meta["loop"]["duration_s"] * 1000)
            postprocess.save_gif(preview, staging / PREVIEW, durations)
            return False, f"reviews/{revision}"

        flows.execute(definition, {"source": source, "chroma": chroma, "loop": loop, "review": review}, trace)
        (staging / "draft.json").write_text(json.dumps({
            "name": name, "frames": values["meta"], "flow": definition, "flow_trace": trace,
        }, ensure_ascii=False, indent=2), encoding="utf-8")
        staging.replace(reviews / revision)
        pointer = Path(tmp) / "current"
        pointer.write_text(revision, encoding="utf-8")
        pointer.replace(root / "current")


def current_revision(root):
    pointer = root / "current"
    if not pointer.exists():
        raise ValueError("尚未生成审核版本，请先运行 run")
    return pointer.read_text(encoding="utf-8")


def approve(root, revision):
    if revision != current_revision(root):
        raise ValueError("该版本已过期，请先查看当前审核版本")

    delivery = root / "deliverables" / revision
    if delivery.exists():
        return

    review = root / "reviews" / revision
    draft = json.loads((review / "draft.json").read_text(encoding="utf-8"))
    meta = draft["frames"]
    spec = meta["atlas"]
    atlas = Image.new("RGBA", (spec["cols"] * spec["cell"], spec["rows"] * spec["cell"]))
    for frame in meta["frames"]:
        with Image.open(review / frame["png"]) as cell:
            atlas.paste(cell, tuple(frame["rect"][:2]))

    delivery.parent.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=root) as tmp:
        staged = Path(tmp)
        atlas.save(staged / spec["file"])
        shutil.copytree(review / "透明帧", staged / "透明帧")
        shutil.copyfile(review / PREVIEW, staged / PREVIEW)
        (staged / f'{draft["name"]}_frames.json').write_text(
            json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8",
        )
        staged.replace(delivery)


def show_status(root):
    revision = current_revision(root)
    delivery = root / "deliverables" / revision
    if delivery.exists():
        status = {"state": "approved", "revision": revision, "delivery": str(delivery)}
    else:
        review = root / "reviews" / revision
        status = {"state": "awaiting_review", "revision": revision, "preview": str(review / PREVIEW)}
    draft = json.loads((root / "reviews" / revision / "draft.json").read_text(encoding="utf-8"))
    status["flow_trace"] = draft.get("flow_trace", [])
    if delivery.exists():
        for component in status["flow_trace"]:
            if component["stage"] == "export":
                component["status"] = "completed"
    print(json.dumps(status, ensure_ascii=False, indent=2))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-dir", required=True, type=Path, help="保存一次制作任务的目录")
    actions = parser.add_subparsers(dest="action", required=True)
    run = actions.add_parser("run", help="生成待审核版本")
    run.add_argument("video", type=Path)
    run.add_argument("--name", help="交付文件的名称前缀，默认使用视频名称")
    run.add_argument("--in", dest="in_frame", type=int)
    run.add_argument("--out", dest="out_frame", type=int)
    run.add_argument("--seam-blend", type=int, default=None)
    run.add_argument("--template", default="game_frames_auto")
    run.add_argument("--flow-file", type=Path)
    run.add_argument("--rerun-from", choices=["auto", "source", "chroma", "loop", "review"], default="auto")
    approval = actions.add_parser("approve", help="批准指定版本并导出")
    approval.add_argument("revision", help="审核时确认的版本号")
    actions.add_parser("status", help="查看当前审核或交付版本")
    args = parser.parse_args()
    if args.action == "run":
        selected = flows.validate(json.loads(args.flow_file.read_text())) if args.flow_file else flows.template(args.template)
        defaults = selected["params"]
        if args.in_frame is None and args.out_frame is None:
            args.in_frame, args.out_frame = defaults.get("in_frame"), defaults.get("out_frame")
        if args.seam_blend is None:
            args.seam_blend = defaults.get("blend", 0)

    try:
        args.run_dir = args.run_dir.resolve()
        args.run_dir.mkdir(parents=True, exist_ok=True)
        with (args.run_dir / ".lock").open("a") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as exc:
                raise ValueError("该任务有操作正在运行，请稍后重试") from exc
            if args.action == "run":
                make_review(args)
            elif args.action == "approve":
                approve(args.run_dir, args.revision)
            show_status(args.run_dir)
    except subprocess.CalledProcessError as exc:
        message = exc.stderr.decode(errors="replace") if isinstance(exc.stderr, bytes) else exc.stderr
        parser.exit(1, f"{exc.cmd[0]} 运行失败：{message}\n")
    except (OSError, ValueError) as exc:
        parser.exit(1, f"{exc}\n")


if __name__ == "__main__":
    main()
