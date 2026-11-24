"""用本地素材和时间线渲染视频，复用模板执行与人工审核。"""

import argparse
import fcntl
import hashlib
import json
import math
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

import numpy as np

from . import flows
from .__main__ import current_revision

FPS, WIDTH, HEIGHT, SR = 24, 1920, 1080, 48000


def command(args, **options):
    return subprocess.run(["ffmpeg", "-v", "error", "-y", *args], check=True, capture_output=True, **options)


def probe(path):
    result = subprocess.run([
        "ffprobe", "-v", "error", "-protocol_whitelist", "file,pipe",
        "-show_entries", "format=duration:stream=codec_type,width,height,duration",
        "-of", "json", str(path),
    ], check=True, capture_output=True, text=True, timeout=20)
    data = json.loads(result.stdout)
    duration = float(data["format"]["duration"])
    if not math.isfinite(duration) or not 0 < duration <= 120:
        raise ValueError("每个素材时长须在 120 秒以内")
    if any(max(stream.get("width", 0), stream.get("height", 0)) > 4096 for stream in data["streams"]):
        raise ValueError("视频宽高不能超过 4096 像素")
    return {"duration": duration, "audio": any(stream["codec_type"] == "audio" for stream in data["streams"]),
            "video": any(stream["codec_type"] == "video" for stream in data["streams"])}


def canonicalize(requested, assets):
    if not isinstance(requested, dict) or requested.get("version") != 1:
        raise ValueError("时间线版本无效")
    shots, audio, subtitles = requested.get("shots"), requested.get("audio"), requested.get("subtitles")
    if not isinstance(shots, list) or not 1 <= len(shots) <= 24 or not isinstance(audio, list) or len(audio) > 24 or not isinstance(subtitles, list) or len(subtitles) > 200:
        raise ValueError("时间线轨道数量无效")

    def number(value, limit=600):
        if type(value) not in (int, float) or not math.isfinite(value) or not 0 <= value <= limit:
            raise ValueError("时间线数值无效")
        return float(value)

    def interval(item, kind):
        source = assets.get(item.get("file"))
        if not source or source["kind"] != kind:
            raise ValueError("时间线引用的素材不存在或类型不符")
        start = number(item.get("in"))
        end = source["duration"] if item.get("out") is None else number(item["out"])
        if not start < end <= source["duration"] + 0.04:
            raise ValueError("素材入出点超出时长")
        return start, min(end, source["duration"])

    normalized = []
    frames = 0
    for shot in shots:
        start, end = interval(shot, "video")
        count = math.floor((end - start) * FPS + 1e-6)
        if count < 1:
            raise ValueError("镜头至少需要一帧")
        normalized.append({"file": shot["file"], "in": start, "out": start + count / FPS,
                           "start": frames / FPS, "frames": count, "keep_audio": shot.get("keep_audio", True)})
        frames += count
    total = frames / FPS
    if total > 60:
        raise ValueError("整片时长不能超过 60 秒")
    tracks = []
    for item in audio:
        start, end = interval(item, "audio")
        at = number(item.get("start"), 60)
        gain = item.get("gain_db")
        if type(gain) not in (int, float) or not math.isfinite(gain) or not -60 <= gain <= 12 or item.get("kind") not in ("voice", "music", "effect") or at >= total:
            raise ValueError("音频位置、分类或音量无效")
        tracks.append({**item, "start": at, "in": start, "out": min(end, start + total - at)})
    captions = []
    for item in subtitles:
        start, end = number(item.get("start"), 60), number(item.get("end"), 60)
        if not start < end <= total + 0.001 or any(not isinstance(item.get(key), str) or len(item[key]) > 500 for key in ("en", "zh")):
            raise ValueError("字幕时间或文字无效")
        captions.append({**item, "start": start, "end": min(end, total)})
    return {"version": 1, "total": total, "fps": FPS, "width": WIDTH, "height": HEIGHT,
            "shots": normalized, "audio": tracks, "subtitles": captions}


def timestamp(seconds, ass=False):
    scale = 100 if ass else 1000
    ticks = round(seconds * scale)
    hours, remainder = divmod(ticks, 3600 * scale)
    minutes, remainder = divmod(remainder, 60 * scale)
    whole, fraction = divmod(remainder, scale)
    return f"{hours}:{minutes:02}:{whole:02}.{fraction:02}" if ass else f"{hours:02}:{minutes:02}:{whole:02},{fraction:03}"


def subtitles(timeline, folder):
    header = [
        "[Script Info]", "ScriptType: v4.00+", "PlayResX: 1920", "PlayResY: 1080", "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        "Style: Default,Noto Sans CJK SC,48,&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,3,1,2,60,60,60,1",
        "", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ]
    srt = []
    for index, caption in enumerate(timeline["subtitles"], 1):
        text = "\n".join(part for part in (caption["en"], caption["zh"]) if part)
        safe = text.replace("\\", "＼").replace("{", "｛").replace("}", "｝").replace("\r", "").replace("\n", "\\N")
        header.append(f'Dialogue: 0,{timestamp(caption["start"], True)},{timestamp(caption["end"], True)},Default,,0,0,0,,{safe}')
        srt.append(f'{index}\n{timestamp(caption["start"])} --> {timestamp(caption["end"])}\n{text}\n')
    (folder / "subtitles.ass").write_text("\n".join(header) + "\n", encoding="utf-8")
    (folder / "subtitles.srt").write_text("\n".join(srt), encoding="utf-8")


def pcm(path, start, duration):
    result = command(["-protocol_whitelist", "file,pipe", "-ss", str(start), "-i", str(path), "-t", str(duration),
                      "-vn", "-ar", str(SR), "-ac", "2", "-f", "f32le", "-"], timeout=60)
    return np.frombuffer(result.stdout, dtype=np.float32).reshape(-1, 2)


def render(timeline, assets, folder):
    total = timeline["total"]
    samples = round(total * SR)
    tracks = {kind: np.zeros((samples, 2), np.float32) for kind in ("voice", "music", "effect")}

    def put(kind, data, start, gain=0):
        offset = round(start * SR)
        count = min(len(data), samples - offset)
        if count > 0:
            tracks[kind][offset:offset + count] += data[:count] * (10 ** (gain / 20))

    clip_names = []
    for index, shot in enumerate(timeline["shots"]):
        path = assets[shot["file"]]["path"]
        duration = shot["frames"] / FPS
        name = f"clip_{index:02}.mp4"
        command(["-protocol_whitelist", "file,pipe", "-ss", str(shot["in"]), "-i", str(path), "-t", str(duration),
                 "-vf", f"scale={WIDTH}:{HEIGHT}:force_original_aspect_ratio=decrease,pad={WIDTH}:{HEIGHT}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps={FPS},format=yuv420p",
                 "-an", "-frames:v", str(shot["frames"]), "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", str(folder / name)], timeout=90)
        clip_names.append(name)
        if shot["keep_audio"] and assets[shot["file"]]["audio"]:
            put("voice", pcm(path, shot["in"], duration), shot["start"])
    for item in timeline["audio"]:
        put(item["kind"], pcm(assets[item["file"]]["path"], item["in"], item["out"] - item["in"]), item["start"], item["gain_db"])

    for kind, data in tracks.items():
        command(["-f", "f32le", "-ar", str(SR), "-ac", "2", "-i", "-", "-c:a", "pcm_s16le", str(folder / (kind + ".wav"))],
                input=np.clip(data, -1, 1).astype(np.float32).tobytes(), timeout=30)
    has_voice = np.max(np.abs(tracks["voice"])) > 1e-6
    if has_voice:
        audio_filter = "[0:a]asplit=2[v][key];[1:a][key]sidechaincompress=threshold=0.02:ratio=6:attack=20:release=300[m];[v][m][2:a]amix=inputs=3:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=11[out]"
    else:
        audio_filter = "[0:a][1:a][2:a]amix=inputs=3:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=11[out]"
    command(["-i", str(folder / "voice.wav"), "-i", str(folder / "music.wav"), "-i", str(folder / "effect.wav"),
             "-filter_complex", audio_filter, "-map", "[out]", "-ar", str(SR), "-t", str(total), str(folder / "mix.wav")], timeout=60)
    (folder / "clips.txt").write_text("".join(f"file '{name}'\n" for name in clip_names))
    command(["-f", "concat", "-safe", "1", "-i", "clips.txt", "-i", "mix.wav", "-vf", "subtitles=subtitles.ass",
             "-map", "0:v:0", "-map", "1:a:0", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
             "-c:a", "aac", "-b:a", "192k", "-t", str(total), "-movflags", "+faststart", "preview.mp4"],
            cwd=folder, timeout=120)
    for name in clip_names + ["voice.wav", "music.wav", "effect.wav", "clips.txt"]:
        (folder / name).unlink()


def make_review(root, definition, rerun):
    flows.validate(definition)
    if definition.get("kind") != "video":
        raise ValueError("请选择视频成片模板")
    request = definition["params"]["timeline"]
    cache = root / "video_cache"
    cache.mkdir(exist_ok=True)
    state = {}
    trace = []
    revision = uuid4().hex
    with TemporaryDirectory(dir=root) as temp:
        staging = Path(temp) / "review"

        def source():
            manifest = json.loads((root / "media" / "manifest.json").read_text())
            assets = {}
            fingerprint = []
            for entry in manifest["files"]:
                path = (root / "media" / entry["stored"]).resolve()
                if not path.is_relative_to((root / "media").resolve()):
                    raise ValueError("素材路径无效")
                digest = hashlib.sha256(path.read_bytes()).hexdigest()
                if digest != entry["sha256"]:
                    raise ValueError("源素材已变化，请创建新任务")
                fingerprint.append(digest)
                assets[entry["name"]] = {**entry, "path": path}
            key = hashlib.sha256(json.dumps(fingerprint).encode()).hexdigest()
            saved = cache / (key + ".media.json")
            reused = saved.exists() and rerun != "source"
            metadata = json.loads(saved.read_text()) if reused else {name: probe(item["path"]) for name, item in assets.items()}
            for name, item in assets.items():
                item.update(metadata[name])
                if not item[item["kind"]]:
                    raise ValueError("素材内容与文件类型不符")
            if not reused:
                saved.write_text(json.dumps(metadata))
            state.update(assets=assets, media_key=key)
            return reused, key

        def timeline_step():
            key = hashlib.sha256(json.dumps([state["media_key"], request], sort_keys=True, ensure_ascii=False).encode()).hexdigest()
            saved = cache / (key + ".timeline.json")
            reused = saved.exists() and rerun in ("auto", "render", "review")
            if rerun in ("render", "review") and not saved.exists():
                raise ValueError("缺少时间线结果，请从时间线步骤重跑")
            timeline = json.loads(saved.read_text()) if reused else canonicalize(request, state["assets"])
            if not reused:
                saved.write_text(json.dumps(timeline, ensure_ascii=False, indent=2))
            state.update(timeline=timeline, key=key)
            return reused, str(saved.relative_to(root))

        def render_step():
            destination = cache / (state["key"] + ".render-v1")
            pointer = cache / (state["key"] + ".render.json")
            if pointer.exists():
                candidate = cache / json.loads(pointer.read_text())
                if candidate.resolve().parent != cache.resolve():
                    raise ValueError("渲染缓存路径无效")
                destination = candidate
            reused = destination.exists() and rerun in ("auto", "review")
            if rerun == "review" and not destination.exists():
                raise ValueError("缺少成片，请从渲染步骤重跑")
            if not reused:
                built = Path(temp) / "render"
                built.mkdir()
                (built / "timeline.json").write_text(json.dumps(state["timeline"], ensure_ascii=False, indent=2))
                subtitles(state["timeline"], built)
                render(state["timeline"], state["assets"], built)
                if destination.exists():
                    # 既有版本已保存独立副本，强制渲染生成新的缓存目录。
                    destination = cache / (state["key"] + ".render-" + revision)
                built.replace(destination)
                saved_pointer = Path(temp) / "render-pointer.json"
                saved_pointer.write_text(json.dumps(destination.name))
                saved_pointer.replace(pointer)
            state["render"] = destination
            return reused, str(destination.relative_to(root))

        def review():
            shutil.copytree(state["render"], staging)
            return False, f"reviews/{revision}"

        flows.execute(definition, {"source": source, "timeline": timeline_step, "render": render_step, "review": review}, trace)
        timeline = state["timeline"]
        result = {"kind": "video", "duration": timeline["total"], "width": WIDTH, "height": HEIGHT,
                  "fps": FPS, "clip_count": len(timeline["shots"]), "subtitle_count": len(timeline["subtitles"])}
        (staging / "draft.json").write_text(json.dumps({"flow": definition, "flow_trace": trace, "result": result}, ensure_ascii=False, indent=2))
        reviews = root / "reviews"
        reviews.mkdir(exist_ok=True)
        staging.replace(reviews / revision)
        pointer = Path(temp) / "current"
        pointer.write_text(revision)
        pointer.replace(root / "current")


def approve(root, revision):
    if revision != current_revision(root):
        raise ValueError("审核版本已变化")
    delivery = root / "deliverables" / revision
    if delivery.exists():
        return
    delivery.parent.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=root) as temp:
        staged = Path(temp) / "delivery"
        staged.mkdir()
        review = root / "reviews" / revision
        for name in ("timeline.json", "subtitles.ass", "subtitles.srt", "mix.wav"):
            shutil.copy2(review / name, staged / name)
        shutil.copy2(review / "preview.mp4", staged / "final.mp4")
        if (root / "assembly-source.json").is_file():
            shutil.copy2(root / "assembly-source.json", staged / "assembly-source.json")
        staged.replace(delivery)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--run-dir", type=Path, required=True)
    actions = parser.add_subparsers(dest="action", required=True)
    run = actions.add_parser("run")
    run.add_argument("--flow-file", type=Path, required=True)
    run.add_argument("--rerun-from", choices=("auto", "source", "timeline", "render", "review"), default="auto")
    approval = actions.add_parser("approve")
    approval.add_argument("revision")
    args = parser.parse_args()
    try:
        root = args.run_dir.resolve()
        with (root / ".lock").open("a") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise ValueError("该任务正在处理") from None
            if args.action == "run":
                make_review(root, json.loads(args.flow_file.read_text()), args.rerun_from)
            else:
                approve(root, args.revision)
            revision = current_revision(root)
            draft = json.loads((root / "reviews" / revision / "draft.json").read_text())
            delivery = root / "deliverables" / revision
            print(json.dumps({"state": "approved" if delivery.exists() else "awaiting_review",
                              "revision": revision, "delivery": str(delivery), "result": draft["result"],
                              "flow_trace": draft["flow_trace"]}))
    except subprocess.CalledProcessError:
        parser.exit(1, "视频处理失败，请检查素材格式和时间线\n")
    except (OSError, ValueError, KeyError) as error:
        parser.exit(1, str(error) + "\n")


if __name__ == "__main__":
    main()
