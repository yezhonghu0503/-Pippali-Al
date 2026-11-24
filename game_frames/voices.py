"""Consume approved speech jobs once; keep audio and receipts on the shared volume."""
import base64
import hashlib
import json
import math
import os
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from .comfy import NoRedirect

MAX_AUDIO = 32 * 1024 * 1024


class VoiceFailure(Exception):
    def __init__(self, message, state="failed"):
        super().__init__(message)
        self.state = state


def available(connection):
    return connection.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='voice_batches'").fetchone() is not None


def check_audio(path, lock_fd):
    size = path.stat().st_size
    with path.open("rb") as stream:
        header = stream.read(12)
    if not 44 <= size <= MAX_AUDIO or header[:4] != b"RIFF" or header[8:12] != b"WAVE":
        raise VoiceFailure("语音服务未返回有效 WAV 音频，文件不能超过 32 MB。")
    probe = subprocess.run(["ffprobe", "-v", "error", "-f", "wav", "-show_entries", "stream=codec_type,codec_name,sample_rate,channels:format=duration", "-of", "json", str(path)],
                           capture_output=True, text=True, timeout=10, pass_fds=(lock_fd,))
    try:
        info = json.loads(probe.stdout)
        stream = info["streams"][0]
        duration = float(info["format"]["duration"])
        rate, channels = int(stream["sample_rate"]), int(stream["channels"])
        if probe.returncode or len(info["streams"]) != 1 or stream["codec_type"] != "audio" or not stream["codec_name"].startswith("pcm_"):
            raise ValueError()
        if not math.isfinite(duration) or not 0 < duration <= 120 or not 8000 <= rate <= 192000 or channels not in (1, 2):
            raise ValueError()
    except (ValueError, KeyError, IndexError, TypeError):
        raise VoiceFailure("WAV 音频须为 120 秒以内、单声道或双声道的 PCM 文件。") from None
    decode = subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-xerror", "-protocol_whitelist", "file,pipe", "-f", "wav", "-i", str(path), "-f", "null", "-"],
                            capture_output=True, timeout=30, pass_fds=(lock_fd,))
    if decode.returncode:
        raise VoiceFailure("配音文件无法完整解码，请检查语音服务返回的格式。")
    return {"duration_seconds": duration, "bytes": size, "sha256": hashlib.sha256(path.read_bytes()).hexdigest(), "sample_rate": rate, "channels": channels}


def recover(connection, data_dir):
    if not available(connection):
        return
    for job in connection.execute("SELECT * FROM script_jobs WHERE kind='voice' AND state='generating'").fetchall():
        audio = data_dir / "voices" / (job["id"] + ".wav")
        receipt = audio.with_suffix(".receipt.json")
        result = None
        try:
            saved = json.loads(receipt.read_text())
            candidate = saved["result"]
            if saved["request_hash"] == job["request_hash"] and audio.stat().st_size == candidate["bytes"] and hashlib.sha256(audio.read_bytes()).hexdigest() == candidate["sha256"]:
                result = candidate
        except (OSError, ValueError, KeyError, TypeError):
            pass
        if result:
            connection.execute("UPDATE script_jobs SET state='ready',result_json=?,finished_at=?,usage_estimated_cents=estimated_cents,error=NULL WHERE id=? AND state='generating'",
                               (json.dumps(result, ensure_ascii=False), round(time.time() * 1000), job["id"]))
        else:
            connection.execute("UPDATE script_jobs SET state='uncertain',finished_at=?,error=? WHERE id=? AND state='generating'",
                               (round(time.time() * 1000), "后台工作进程曾中断，配音结果与费用未确认，不会自动重发。请核对供应商记录。", job["id"]))


def consume_one(connection, data_dir, lock_fd):
    if not available(connection):
        return False
    job = connection.execute("""UPDATE script_jobs SET state='generating'
        WHERE id=(SELECT id FROM script_jobs WHERE kind='voice' AND state='queued' AND approved_at IS NOT NULL ORDER BY approved_at,created_at,id LIMIT 1)
        RETURNING *""").fetchone()
    if job is None:
        return False
    folder = data_dir / "voices"
    folder.mkdir(exist_ok=True)
    audio = folder / (job["id"] + ".wav")
    temporary = folder / (job["id"] + ".part")
    submitted = False
    try:
        settings = json.loads(job["settings"])
        source = json.loads(job["source_snapshot"])
        version = connection.execute("SELECT v.content,j.project_id,j.kind FROM script_versions v JOIN script_jobs j ON j.id=v.script_id WHERE v.id=? AND j.id=?",
                                     (source["version_id"], source["board_id"])).fetchone()
        if not version or version["kind"] != "storyboard" or version["project_id"] != job["project_id"] or hashlib.sha256(version["content"].encode()).hexdigest() != source["sha256"]:
            raise VoiceFailure("来源分镜版本已变化，请重新获取配音报价。")
        project = connection.execute("SELECT kind FROM projects WHERE id=?", (job["project_id"],)).fetchone()
        service = connection.execute("SELECT * FROM connections WHERE id=?", (job["connection_id"],)).fetchone()
        if not project or project["kind"] not in ("video", "mixed") or not service or service["kind"] != "api_key" or not service["enabled"] or service["updated_at"] != job["connection_version"] or service["check_status"] != "ok":
            raise VoiceFailure("项目或语音服务配置已变化，请检查后重新报价。")
        try:
            encrypted = base64.b64decode(service["encrypted_config"])
            config = json.loads(AESGCM((data_dir / ".vault-key").read_bytes()).decrypt(encrypted[:12], encrypted[12:], service["id"].encode()))
            token = config["api_key"]
        except Exception:
            raise VoiceFailure("无法读取语音服务密钥，请检查连接保险库。") from None
        timeout = min(90.0, max(0.1, float(os.environ.get("PIPPALI_VOICE_TIMEOUT_SECONDS", "90"))))
        request = urllib.request.Request(service["base_url"].rstrip("/") + "/audio/speech", data=job["request_json"].encode(),
                                         headers={"Authorization": "Bearer " + token, "Content-Type": "application/json", "Idempotency-Key": job["id"]}, method="POST")
        connection.execute("UPDATE script_jobs SET submitted_at=? WHERE id=? AND state='generating'", (round(time.time() * 1000), job["id"]))
        submitted = True
        started = time.monotonic()
        try:
            with urllib.request.build_opener(NoRedirect()).open(request, timeout=min(timeout, 10)) as response, temporary.open("wb") as output:
                total = 0
                while True:
                    if time.monotonic() - started > timeout:
                        raise TimeoutError()
                    chunk = response.read(65536)
                    if not chunk:
                        break
                    total += len(chunk)
                    if total > MAX_AUDIO:
                        raise VoiceFailure("语音响应超过 32 MB，已停止读取，请缩短本条文字。")
                    output.write(chunk)
                output.flush()
                os.fsync(output.fileno())
        except urllib.error.HTTPError as error:
            message = "语音服务认证失败，请检查密钥和权限。" if error.code in (401, 403) else "语音服务请求受限，请稍后重新报价。" if error.code == 429 else "语音服务拒绝请求，请检查模型、音色、语速与接口格式。"
            error.close()
            raise VoiceFailure(message) from None
        except (OSError, TimeoutError, urllib.error.URLError):
            raise VoiceFailure("语音响应中断或超时，结果与费用未确认，不会自动重发。请先核对供应商记录。", "uncertain") from None
        result = check_audio(temporary, lock_fd)
        label = "旁白" if source["role"] == "narration" else "对白"
        result["file_name"] = f'镜头{source["shot_number"]:02d}_{label}_{job["id"][:8]}.wav'
        temporary.replace(audio)
        receipt = audio.with_suffix(".receipt.json")
        receipt_temp = audio.with_suffix(".receipt.tmp")
        with receipt_temp.open("w", encoding="utf-8") as output:
            json.dump({"request_hash": job["request_hash"], "result": result}, output, ensure_ascii=False)
            output.flush()
            os.fsync(output.fileno())
        receipt_temp.replace(receipt)
        connection.execute("UPDATE script_jobs SET state='ready',result_json=?,finished_at=?,usage_estimated_cents=estimated_cents,error=NULL WHERE id=? AND state='generating'",
                           (json.dumps(result, ensure_ascii=False), round(time.time() * 1000), job["id"]))
    except Exception as error:
        if isinstance(error, VoiceFailure):
            state, message = error.state, str(error)
        else:
            state, message = ("uncertain", "配音处理未完成，请保留记录并核对供应商费用，不会自动重发。") if submitted else ("failed", "本地配音配置读取失败，请检查服务与来源。")
        connection.execute("UPDATE script_jobs SET state=?,finished_at=?,error=? WHERE id=? AND state='generating'", (state, round(time.time() * 1000), message, job["id"]))
    finally:
        temporary.unlink(missing_ok=True)
    print(f'{job["id"]}: voice job finished', flush=True)
    return True
