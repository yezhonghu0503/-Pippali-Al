"""游戏帧组件清单与模板执行。模板跟随每次运行保存快照。"""

import json
import time
from pathlib import Path

CATALOG_PATH = Path(__file__).resolve().parent.parent / "web" / "lib" / "flow-catalog.json"


def catalog():
    return json.loads(CATALOG_PATH.read_text(encoding="utf-8"))


def validate(definition):
    definitions = catalog()
    components = {item["id"]: item for item in definitions["components"]}
    if not isinstance(definition, dict) or definition.get("version") != 1:
        raise ValueError("流程模板版本无效")
    steps = definition.get("steps")
    if not isinstance(steps, list) or not 1 <= len(steps) <= 64 or not all(isinstance(step, str) for step in steps) or len(set(steps)) != len(steps):
        raise ValueError("流程步骤无效")
    expected = "request"
    for step in steps:
        if step not in components:
            raise ValueError("流程包含未注册的组件")
        component = components[step]
        accepted = component["input"] if isinstance(component["input"], list) else [component["input"]]
        if expected not in accepted:
            raise ValueError(f"组件类型不兼容：{component['title']} 需要 {component['input']}")
        expected = component["output"]
    if expected != "deliverable":
        raise ValueError("流程需要产生交付物")
    if not isinstance(definition.get("params"), dict):
        raise ValueError("流程模板参数无效")
    params = definition["params"]
    start, end = params.get("in_frame"), params.get("out_frame")
    if (start is None) != (end is None):
        raise ValueError("模板入点和出点需要同时填写")
    if start is not None and (type(start) is not int or type(end) is not int or not 0 <= start < end <= 10000):
        raise ValueError("模板循环区间无效")
    if type(params.get("blend")) is not int or not 0 <= params["blend"] <= 24:
        raise ValueError("模板补帧数无效")
    if params.get("billing_mode") not in ("local", "mock_gpu", "comfyui"):
        raise ValueError("模板费用模式无效")
    return definition


def template(template_id):
    for definition in catalog()["templates"]:
        if definition["id"] == template_id:
            return validate(definition)
    raise ValueError("找不到流程模板")


def execute(definition, handlers, trace):
    """按类型校验后的顺序执行，审核后的导出留待批准。"""
    validate(definition)
    components = {item["id"]: item for item in catalog()["components"]}
    for component_id in definition["steps"]:
        component = components[component_id]
        stage = component["stage"]
        if stage == "export":
            trace.append({**component, "status": "awaiting_approval", "elapsed_ms": 0})
            break
        started = time.perf_counter()
        reused, artifact = handlers[stage]()
        trace.append({
            **component, "status": "reused" if reused else "completed",
            "elapsed_ms": round((time.perf_counter() - started) * 1000),
            "artifact": artifact,
        })
