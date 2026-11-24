"""Submit an approved Ark video task once; poll and preserve its local video."""
import base64
import hashlib
import http.client
import ipaddress
import json
import math
import os
import re
import socket
import ssl
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from .comfy import NoRedirect

MAX_VIDEO = 32 * 1024 * 1024
REMOTE_ID = re.compile(r"cgt-[a-zA-Z0-9_-]{1,156}\Z")


class ShotFailure(Exception):
    def __init__(self, message, state="uncertain", retry_query=False):
        super().__init__(message)
        self.state = state
        self.retry_query = retry_query


def available(connection):
    return connection.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='shot_remote_tasks'").fetchone() is not None


def now():
    return round(time.time() * 1000)


def persist_json(path, value):
    temporary = path.with_suffix(path.suffix + ".part")
    with temporary.open("w", encoding="utf-8") as output:
        json.dump(value, output, ensure_ascii=False)
        output.flush()
        os.fsync(output.fileno())
    temporary.replace(path)


def secret(remote, data_dir):
    encrypted = base64.b64decode(remote["encrypted_config"])
    key = (data_dir / ".vault-key").read_bytes()
    return json.loads(AESGCM(key).decrypt(encrypted[:12], encrypted[12:], remote["connection_id"].encode()))["api_key"]


def service_json(url, token, payload=None, request_id=None):
    headers = {"Authorization": "Bearer " + token, "Accept": "application/json"}
    if payload is not None:
        headers["Content-Type"] = "application/json"
        headers["Idempotency-Key"] = request_id
    request = urllib.request.Request(url, data=payload.encode() if payload is not None else None, headers=headers)
    timeout = float(os.environ.get("PIPPALI_SHOT_REQUEST_TIMEOUT_SECONDS", "30"))
    try:
        with urllib.request.build_opener(NoRedirect).open(request, timeout=timeout) as response:
            raw = response.read(1000001)
        if len(raw) > 1000000:
            raise ShotFailure("视频服务响应过大，任务结果待核对。")
        result = json.loads(raw)
        if not isinstance(result, dict):
            raise ValueError()
        return result
    except urllib.error.HTTPError as error:
        status = error.code
        error.close()
        message = "视频服务认证失败，请检查密钥和权限。" if status in (401, 403) else "视频服务接口不兼容，请检查地址与模型。" if status in (400, 404, 422) else "视频服务请求受限或暂不可用，请稍后查询。"
        # A known HTTP rejection is terminal for submission; queries may still be resumed.
        raise ShotFailure(message, "failed" if payload is not None and 400 <= status < 500 and status != 408 else "uncertain", payload is None and (status == 429 or status >= 500)) from None
    except (ValueError, UnicodeError):
        raise ShotFailure("视频服务响应格式不兼容，任务结果待核对。") from None


def origin(url):
    return url.scheme, url.hostname, url.port or (443 if url.scheme == "https" else 80)


def safe_video_target(url, base_url):
    """Resolve once, reject private destinations, then connect to the validated IP."""
    if not isinstance(url, str) or len(url) > 8192 or any(ord(char) < 33 for char in url):
        raise ShotFailure("视频下载地址无效，请检查供应商任务。")
    parsed, base = urllib.parse.urlsplit(url), urllib.parse.urlsplit(base_url)
    if not parsed.hostname or parsed.username or parsed.password or parsed.fragment:
        raise ShotFailure("视频下载地址无效，请检查供应商任务。")
    local = (base.scheme == "http" and base.hostname in ("localhost", "127.0.0.1", "::1", "host.docker.internal") and origin(parsed) == origin(base))
    if not local and (parsed.scheme != "https" or (parsed.port or 443) != 443):
        raise ShotFailure("视频下载只接受公开 HTTPS 地址，本机服务只允许同源下载。")
    addresses = socket.getaddrinfo(parsed.hostname, parsed.port or (443 if parsed.scheme == "https" else 80), type=socket.SOCK_STREAM)
    if not addresses or (not local and any(not ipaddress.ip_address(item[4][0]).is_global for item in addresses)):
        raise ShotFailure("视频下载地址不能指向本地或私有网络。")
    return parsed, addresses[0][4][0]


class PinnedHTTPS(http.client.HTTPSConnection):
    def __init__(self, hostname, port, address, timeout):
        super().__init__(hostname, port, timeout=timeout, context=ssl.create_default_context())
        self.address = address

    def connect(self):
        raw = socket.create_connection((self.address, self.port), self.timeout)
        try:
            self.sock = self._context.wrap_socket(raw, server_hostname=self.host)
        except BaseException:
            raw.close()
            raise


def download(url, base_url, path):
    target, address = safe_video_target(url, base_url)
    timeout = float(os.environ.get("PIPPALI_SHOT_DOWNLOAD_TIMEOUT_SECONDS", "90"))
    started = time.monotonic()
    port = target.port or (443 if target.scheme == "https" else 80)
    client = PinnedHTTPS(target.hostname, port, address, min(timeout, 10)) if target.scheme == "https" else http.client.HTTPConnection(address, port, timeout=min(timeout, 10))
    try:
        # No Bearer token, cookies or redirect handling on media downloads.
        authority = target.hostname if target.port is None else target.netloc
        client.request("GET", urllib.parse.urlunsplit(("", "", target.path or "/", target.query, "")), headers={"Host": authority, "Accept": "video/mp4"})
        response = client.getresponse()
        if response.status != 200:
            raise ShotFailure("视频下载失败或地址已过期，可查询原任务取回，不会重新生成。")
        declared = response.getheader("Content-Length")
        if declared and (not declared.isdigit() or int(declared) > MAX_VIDEO):
            raise ShotFailure("生成视频超过 32 MB，暂不能收录。")
        size = 0
        with path.open("wb") as output:
            while True:
                remaining = timeout - (time.monotonic() - started)
                if remaining <= 0:
                    raise ShotFailure("视频下载超时，可查询原任务取回。")
                if client.sock:
                    client.sock.settimeout(min(remaining, 10))
                part = response.read1(65536)
                if not part:
                    break
                size += len(part)
                if size > MAX_VIDEO:
                    raise ShotFailure("生成视频超过 32 MB，暂不能收录。")
                output.write(part)
            output.flush()
            os.fsync(output.fileno())
        if not size or declared and size != int(declared):
            raise ShotFailure("视频下载不完整，可查询原任务取回。")
    finally:
        client.close()


def validate_video(path, preview, lock_fd):
    with path.open("rb") as source:
        header = source.read(12)
    size = path.stat().st_size
    if not 12 <= size <= MAX_VIDEO or header[4:8] != b"ftyp":
        raise ShotFailure("服务未返回有效 MP4，或视频超过 32 MB。")
    probe = subprocess.run(["ffprobe", "-v", "error", "-protocol_whitelist", "file,pipe", "-f", "mov", "-show_entries", "stream=codec_type,width,height:format=duration", "-of", "json", str(path)], capture_output=True, text=True, timeout=15, pass_fds=(lock_fd,))
    try:
        info = json.loads(probe.stdout)
        video = [stream for stream in info["streams"] if stream["codec_type"] == "video"]
        width, height = int(video[0]["width"]), int(video[0]["height"])
        duration = float(info["format"]["duration"])
        if probe.returncode or len(video) != 1 or not 0 < width <= 4096 or not 0 < height <= 4096 or not math.isfinite(duration) or not 0 < duration <= 120:
            raise ValueError()
    except (ValueError, KeyError, IndexError, TypeError):
        raise ShotFailure("MP4 须在 120 秒以内、宽高不超过 4096 像素，且只包含一个视频画面。") from None
    convert = subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-xerror", "-protocol_whitelist", "file,pipe", "-f", "mov", "-i", str(path), "-map", "0:v:0", "-map", "0:a:0?", "-sn", "-dn", "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2", "-r", "24", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-map_metadata", "-1", "-movflags", "+faststart", "-f", "mp4", "-y", str(preview)], capture_output=True, timeout=90, pass_fds=(lock_fd,))
    if convert.returncode or not preview.exists() or not 12 <= preview.stat().st_size <= MAX_VIDEO:
        raise ShotFailure("镜头无法完整解码或预览文件超过 32 MB，可查询原任务取回。")
    with preview.open("rb") as result:
        os.fsync(result.fileno())
    return {"duration_seconds": duration, "width": width, "height": height, "bytes": size, "sha256": hashlib.sha256(path.read_bytes()).hexdigest(), "preview_bytes": preview.stat().st_size, "preview_sha256": hashlib.sha256(preview.read_bytes()).hexdigest()}


def usage(connection, job, response):
    tokens = response.get("usage", {}).get("completion_tokens") if isinstance(response.get("usage"), dict) else None
    if isinstance(tokens, int) and not isinstance(tokens, bool) and 0 <= tokens <= 1000000000:
        price = json.loads(job["settings"])["price_cents_per_million_tokens"]
        connection.execute("UPDATE script_jobs SET completion_tokens=?,usage_estimated_cents=? WHERE id=?", (tokens, (tokens * price + 999999) // 1000000, job["id"]))


def recover(connection, data_dir):
    if not available(connection):
        return
    for job in connection.execute("SELECT * FROM script_jobs WHERE kind='shot' AND state IN ('generating','downloading')").fetchall():
        stem = data_dir / "shots" / job["id"]
        result = None
        try:
            receipt = json.loads(stem.with_suffix(".receipt.json").read_text())
            candidate = receipt["result"]
            original, preview = stem.with_suffix(".mp4"), stem.with_suffix(".preview.mp4")
            if receipt["request_hash"] == job["request_hash"] and original.stat().st_size == candidate["bytes"] and hashlib.sha256(original.read_bytes()).hexdigest() == candidate["sha256"] and preview.stat().st_size == candidate["preview_bytes"] and hashlib.sha256(preview.read_bytes()).hexdigest() == candidate["preview_sha256"]:
                result = candidate
        except (OSError, ValueError, TypeError, KeyError):
            pass
        if result:
            connection.execute("UPDATE script_jobs SET state='ready',result_json=?,finished_at=?,error=NULL WHERE id=?", (json.dumps(result, ensure_ascii=False), now(), job["id"]))
            continue
        remote = connection.execute("SELECT * FROM shot_remote_tasks WHERE job_id=?", (job["id"],)).fetchone()
        remote_id = remote["remote_id"] if remote else None
        if remote and not remote_id:
            try:
                receipt = json.loads(stem.with_suffix(".remote.json").read_text())
                if receipt["request_hash"] == job["request_hash"] and REMOTE_ID.fullmatch(receipt["remote_id"]):
                    remote_id = receipt["remote_id"]
                    connection.execute("UPDATE shot_remote_tasks SET remote_id=? WHERE job_id=?", (remote_id, job["id"]))
            except (OSError, ValueError, KeyError, TypeError):
                pass
        state = "waiting_remote" if remote_id else "uncertain"
        connection.execute("UPDATE script_jobs SET state=?,finished_at=?,error=? WHERE id=?", (state, None if remote_id else now(), None if remote_id else "提交曾中断，任务结果与费用未确认，不会自动重发。请核对供应商任务 ID 后取回。", job["id"]))


def consume_one(connection, data_dir, lock_fd):
    if not available(connection):
        return False
    job = connection.execute("SELECT j.* FROM script_jobs j JOIN shot_remote_tasks r ON r.job_id=j.id WHERE j.kind='shot' AND j.state='waiting_remote' AND r.next_poll_at<=? ORDER BY r.next_poll_at,j.created_at LIMIT 1", (now(),)).fetchone()
    if job is None:
        grouped = connection.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='shot_batch_items'").fetchone() is not None
        group_guard = """AND NOT EXISTS (
            SELECT 1 FROM shot_batch_items mine
            JOIN shot_batch_items sibling ON sibling.batch_id=mine.batch_id
            JOIN script_jobs other ON other.id=sibling.job_id
            WHERE mine.job_id=j.id AND (other.state IN ('generating','waiting_remote','downloading','uncertain')
                OR (sibling.position<mine.position AND other.state='queued'))
        )""" if grouped else ""
        job = connection.execute("UPDATE script_jobs SET state='generating' WHERE id=(SELECT j.id FROM script_jobs j WHERE j.kind='shot' AND j.state='queued' AND j.approved_at IS NOT NULL " + group_guard + " ORDER BY j.approved_at,j.created_at,j.id LIMIT 1) RETURNING *").fetchone()
    if job is None:
        return False
    submitting = job["state"] == "generating"
    submitted = False
    folder = data_dir / "shots"
    folder.mkdir(exist_ok=True)
    stem = folder / job["id"]
    original, preview = stem.with_suffix(".part"), stem.with_suffix(".preview.part")
    remote = connection.execute("SELECT * FROM shot_remote_tasks WHERE job_id=?", (job["id"],)).fetchone()
    try:
        if not remote:
            raise ShotFailure("视频任务配置缺失，请检查后重新报价。", "failed")
        token = secret(remote, data_dir)
        endpoint = remote["base_url"] + "/contents/generations/tasks"
        if submitting:
            source = json.loads(job["source_snapshot"])
            version = connection.execute("SELECT v.content,j.project_id,j.kind FROM script_versions v JOIN script_jobs j ON j.id=v.script_id WHERE v.id=? AND j.id=?", (source["version_id"], source["board_id"])).fetchone()
            project = connection.execute("SELECT kind FROM projects WHERE id=?", (job["project_id"],)).fetchone()
            service = connection.execute("SELECT * FROM connections WHERE id=?", (job["connection_id"],)).fetchone()
            if not version or version["kind"] != "storyboard" or version["project_id"] != job["project_id"] or hashlib.sha256(version["content"].encode()).hexdigest() != source["sha256"] or not project or project["kind"] not in ("video", "mixed"):
                raise ShotFailure("项目或来源分镜版本已变化，请重新报价。", "failed")
            if not service or service["kind"] != "ark_video" or not service["enabled"] or service["updated_at"] != job["connection_version"] or service["check_status"] != "ok":
                raise ShotFailure("视频服务配置已变化，请检查后重新报价。", "failed")
            connection.execute("UPDATE script_jobs SET submitted_at=? WHERE id=?", (now(), job["id"]))
            submitted = True
            response = service_json(endpoint, token, job["request_json"], job["id"])
            remote_id = response.get("id")
            if not isinstance(remote_id, str) or not REMOTE_ID.fullmatch(remote_id) or token and token in remote_id:
                raise ShotFailure("视频服务未返回可识别的任务 ID，请核对供应商记录。")
            persist_json(stem.with_suffix(".remote.json"), {"request_hash": job["request_hash"], "remote_id": remote_id})
            connection.execute("UPDATE shot_remote_tasks SET remote_id=?,next_poll_at=?,remote_status='queued' WHERE job_id=?", (remote_id, now(), job["id"]))
            connection.execute("UPDATE script_jobs SET state='waiting_remote',error=NULL WHERE id=?", (job["id"],))
        else:
            response = service_json(endpoint + "/" + urllib.parse.quote(remote["remote_id"], safe=""), token)
            if response.get("id") != remote["remote_id"] or response.get("status") not in ("queued", "running", "succeeded", "failed", "cancelled", "expired"):
                raise ShotFailure("视频查询响应与原任务不匹配，请核对供应商任务。")
            status = response["status"]
            usage(connection, job, response)
            connection.execute("UPDATE shot_remote_tasks SET remote_status=?,query_failures=0,next_poll_at=? WHERE job_id=?", (status, now() + int(float(os.environ.get("PIPPALI_SHOT_POLL_SECONDS", "10")) * 1000), job["id"]))
            if status in ("queued", "running"):
                # Budget is an estimate, not a server spending limit. Long-running tasks need an explicit refresh.
                if now() - job["submitted_at"] > 3600000:
                    raise ShotFailure("视频生成已等待一小时，可查询原任务继续取回，不会重新生成。")
            elif status in ("failed", "cancelled", "expired"):
                raise ShotFailure("供应商任务未成功（失败、取消或超时），请核对服务记录与费用。", "failed")
            else:
                connection.execute("UPDATE script_jobs SET state='downloading' WHERE id=?", (job["id"],))
                content = response.get("content")
                download(content.get("video_url") if isinstance(content, dict) else None, remote["base_url"], original)
                result = validate_video(original, preview, lock_fd)
                result["file_name"] = "镜头-" + str(json.loads(job["source_snapshot"])["shot"]["number"]) + "-" + job["id"][:8] + ".mp4"
                original.replace(stem.with_suffix(".mp4"))
                preview.replace(stem.with_suffix(".preview.mp4"))
                persist_json(stem.with_suffix(".receipt.json"), {"request_hash": job["request_hash"], "result": result})
                connection.execute("UPDATE script_jobs SET state='ready',result_json=?,finished_at=?,error=NULL WHERE id=?", (json.dumps(result, ensure_ascii=False), now(), job["id"]))
    except Exception as error:
        state = error.state if isinstance(error, ShotFailure) else "uncertain" if submitted or not submitting else "failed"
        message = str(error) if isinstance(error, ShotFailure) else "视频提交或取回中断，请核对供应商记录；不会重新生成。" if submitted or not submitting else "本地视频配置读取失败，请检查连接与来源。"
        # Only safe, read-only GET failures can be retried automatically, never a POST.
        if not submitting and state == "uncertain" and (not isinstance(error, ShotFailure) or error.retry_query) and remote and remote["query_failures"] < 2 and connection.execute("SELECT state FROM script_jobs WHERE id=?", (job["id"],)).fetchone()[0] != "downloading":
            connection.execute("UPDATE shot_remote_tasks SET query_failures=query_failures+1,next_poll_at=? WHERE job_id=?", (now() + 10000, job["id"]))
            connection.execute("UPDATE script_jobs SET error=? WHERE id=?", (message, job["id"]))
        else:
            connection.execute("UPDATE script_jobs SET state=?,finished_at=?,error=? WHERE id=?", (state, now(), message, job["id"]))
    finally:
        original.unlink(missing_ok=True)
        preview.unlink(missing_ok=True)
    return True
