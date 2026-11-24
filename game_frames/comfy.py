"""通过持久化任务标识提交和取回 ComfyUI 视频。"""

import base64
import copy
import io
import json
import math
import shutil
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from tempfile import NamedTemporaryFile

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from PIL import Image


class RemotePending(Exception):
    pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class ComfyClient:
    def __init__(self, base_url, token):
        self.base = base_url.rstrip("/")
        self.token = token
        self.opener = urllib.request.build_opener(NoRedirect())

    def request(self, path, data=None, content_type=None):
        headers = {"Authorization": "Bearer " + self.token} if self.token else {}
        if content_type:
            headers["Content-Type"] = content_type
        request = urllib.request.Request(self.base + path, data=data, headers=headers)
        return self.opener.open(request, timeout=20)

    def json(self, path, body=None, data=None, content_type=None):
        if body is not None:
            data = json.dumps(body).encode()
            content_type = "application/json"
        with self.request(path, data, content_type) as response:
            content = response.read(8_000_001)
        if len(content) > 8_000_000:
            raise RemotePending("ComfyUI 查询响应过大，请保留任务标识并检查服务。")
        return json.loads(content)

    def upload(self, image, name):
        try:
            with Image.open(image) as source:
                if source.width * source.height > 8_000_000:
                    raise ValueError("参考图不能超过 800 万像素")
                buffer = io.BytesIO()
                source.convert("RGB").save(buffer, format="PNG")
        except (OSError, Image.DecompressionBombError):
            raise ValueError("无法读取参考图，请使用有效的 PNG 或 JPEG") from None
        boundary = "pippali-" + name
        data = (
            f'--{boundary}\r\nContent-Disposition: form-data; name="image"; filename="{name}.png"\r\n'
            "Content-Type: image/png\r\n\r\n"
        ).encode() + buffer.getvalue() + (
            f'\r\n--{boundary}\r\nContent-Disposition: form-data; name="overwrite"\r\n\r\ntrue'
            f'\r\n--{boundary}--\r\n'
        ).encode()
        result = self.json("/upload/image", data=data, content_type="multipart/form-data; boundary=" + boundary)
        filename = result.get("name")
        folder = result.get("subfolder", "")
        if not isinstance(filename, str) or not isinstance(folder, str):
            raise ValueError("ComfyUI 上传结果无效")
        return (folder + "/" if folder else "") + filename

    def recover_id(self, quote_id):
        queue = self.json("/queue")
        items = queue.get("queue_running", []) + queue.get("queue_pending", [])
        history = self.json("/history?max_items=1000")
        items += [entry.get("prompt", []) for entry in history.values()]
        matches = {item[1] for item in items if isinstance(item, list) and len(item) > 3
                   and isinstance(item[3], dict) and item[3].get("client_id") == quote_id}
        if len(matches) != 1:
            raise RemotePending("提交结果尚未确认，正在按任务标识查询远端。")
        return matches.pop()

    def download(self, output, destination):
        query = urllib.parse.urlencode({
            "filename": output["filename"], "subfolder": output.get("subfolder", ""), "type": "output",
        })
        destination.parent.mkdir(exist_ok=True)
        with NamedTemporaryFile(dir=destination.parent, delete=False) as stream:
            temporary = Path(stream.name)
            try:
                with self.request("/view?" + query) as response:
                    size = 0
                    while chunk := response.read(65536):
                        size += len(chunk)
                        if size > 32 * 1024 * 1024:
                            raise ValueError("生成视频超过 32 MB，请使用更短的工作流")
                        stream.write(chunk)
                stream.close()
                temporary.replace(destination)
            finally:
                temporary.unlink(missing_ok=True)


def generate(connection, data_dir, job, quote):
    service = connection.execute("SELECT * FROM connections WHERE id = ?", (quote["connection_id"],)).fetchone()
    if service is None:
        raise ValueError("生成连接不存在")
    encrypted = base64.b64decode(service["encrypted_config"])
    key = (data_dir / ".vault-key").read_bytes()
    try:
        config = json.loads(AESGCM(key).decrypt(encrypted[:12], encrypted[12:], service["id"].encode()))
    except Exception:
        raise ValueError("无法解密生成连接，请检查密钥保险库") from None
    client = ComfyClient(service["base_url"], config["api_key"])
    root = data_dir / job["id"]
    saved_video = root / "remote" / (quote["id"] + ".mp4")
    remote = connection.execute("SELECT * FROM remote_jobs WHERE quote_id = ?", (quote["id"],)).fetchone()
    if remote is None:
        if not service["enabled"]:
            raise ValueError("生成连接已停用")
        connection.execute(
            "INSERT INTO remote_jobs (quote_id,connection_id,created_at) VALUES (?,?,?)",
            (quote["id"], service["id"], round(time.time() * 1000)),
        )
        remote = connection.execute("SELECT * FROM remote_jobs WHERE quote_id = ?", (quote["id"],)).fetchone()
    if remote["state"] == "failed":
        raise ValueError("远端任务已失败，请先核对服务账单，再重新报价")

    try:
        if remote["state"] == "ready":
            if not service["enabled"]:
                raise ValueError("生成连接已停用")
            uploaded = remote["uploaded_name"]
            if not uploaded:
                image = root / "原始视频" / job["reference_file"]
                uploaded = client.upload(image, quote["id"])
                connection.execute("UPDATE remote_jobs SET uploaded_name = ? WHERE quote_id = ?", (uploaded, quote["id"]))
            workflow = copy.deepcopy(config["workflow"])
            workflow[service["image_node"]]["inputs"]["image"] = uploaded
            connection.execute("UPDATE remote_jobs SET state = 'submitting' WHERE quote_id = ?", (quote["id"],))
            try:
                response = client.json("/prompt", body={"prompt": workflow, "client_id": quote["id"]})
            except urllib.error.HTTPError as error:
                if error.code in (400, 401, 403, 422):
                    connection.execute("UPDATE remote_jobs SET state = 'failed' WHERE quote_id = ?", (quote["id"],))
                    raise ValueError(f"ComfyUI 拒绝生成请求（HTTP {error.code}），请检查工作流和认证") from None
                raise
            prompt_id = response.get("prompt_id")
            if not isinstance(prompt_id, str) or not prompt_id:
                connection.execute("UPDATE remote_jobs SET state = 'failed' WHERE quote_id = ?", (quote["id"],))
                raise ValueError("ComfyUI 未接受工作流，请检查节点配置")
            connection.execute(
                "UPDATE remote_jobs SET state = 'submitted', prompt_id = ? WHERE quote_id = ?",
                (prompt_id, quote["id"]),
            )
        remote = connection.execute("SELECT * FROM remote_jobs WHERE quote_id = ?", (quote["id"],)).fetchone()
        prompt_id = remote["prompt_id"]
        if not prompt_id:
            prompt_id = client.recover_id(quote["id"])
            connection.execute("UPDATE remote_jobs SET state = 'submitted', prompt_id = ? WHERE quote_id = ?", (prompt_id, quote["id"]))
        if not saved_video.exists():
            history = client.json("/history/" + urllib.parse.quote(prompt_id, safe=""))
            completed = history.get(prompt_id)
            if not completed:
                raise RemotePending("远端正在排队或生成，任务会继续查询。")
            status = completed.get("status") or {}
            if status.get("status_str") == "error":
                connection.execute("UPDATE remote_jobs SET state = 'failed' WHERE quote_id = ?", (quote["id"],))
                raise ValueError("ComfyUI 任务执行失败，请在服务端按任务 ID 查看详情")
            if not status.get("completed", status.get("status_str") == "success"):
                raise RemotePending("远端任务尚未完成，正在等待结果。")
            output = completed.get("outputs", {}).get(service["output_node"], {})
            videos = [item for group in ("videos", "gifs", "images") for item in output.get(group, [])
                      if isinstance(item, dict) and str(item.get("filename", "")).lower().endswith(".mp4")]
            if len(videos) != 1:
                raise ValueError("配置的输出节点需要产出一个 MP4 视频")
            messages = status.get("messages", [])
            starts = [event[1]["timestamp"] for event in messages if len(event) > 1 and event[0] == "execution_start" and isinstance(event[1].get("timestamp"), (int, float))]
            ends = [event[1]["timestamp"] for event in messages if len(event) > 1 and event[0] == "execution_success" and isinstance(event[1].get("timestamp"), (int, float))]
            if starts and ends:
                seconds = max(0, math.ceil((max(ends) - min(starts)) / 1000))
                usage = (seconds * quote["price_per_hour_cents"] + 3599) // 3600
                connection.execute("UPDATE remote_jobs SET execution_seconds = ? WHERE quote_id = ?", (seconds, quote["id"]))
                connection.execute(
                    "UPDATE cost_quotes SET gpu_seconds = ?, estimated_usage_cents = ? WHERE id = ?",
                    (seconds, usage, quote["id"]),
                )
            client.download(videos[0], saved_video)
            connection.execute("UPDATE remote_jobs SET state = 'downloaded' WHERE quote_id = ?", (quote["id"],))
    except (urllib.error.URLError, TimeoutError, ConnectionError, OSError, json.JSONDecodeError):
        raise RemotePending("远端连接中断，已保留任务标识，将继续查询取回。") from None
    destination = root / "原始视频" / "source.mp4"
    temporary = destination.with_suffix(".part")
    shutil.copyfile(saved_video, temporary)
    temporary.replace(destination)
