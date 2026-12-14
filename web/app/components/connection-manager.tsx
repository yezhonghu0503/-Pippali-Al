"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Check, CircleAlert, KeyRound, LoaderCircle, Pencil, Plus, Power, ShieldCheck, Unplug, Waypoints } from "lucide-react";
import type { ServiceConnection } from "../../lib/connection-types";
import { Connections } from "./connections";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "./ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "./ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";
import { Skeleton } from "./ui/skeleton";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "./ui/select";

async function responseData(response: Response) {
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "操作未完成，请重试");
  return data;
}

function connectionState(item: ServiceConnection) {
  if (!item.enabled) return "已停用";
  if (item.check_status === "ok") return "测试通过";
  if (item.check_status === "error") return "测试失败";
  return "尚未测试";
}

const cents = (value: FormDataEntryValue | null) => { const text = String(value ?? "").trim(); return text ? Math.round(Number(text) * 100) : 0; };

export function ConnectionManager() {
  const [items, setItems] = useState<ServiceConnection[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<ServiceConnection | null>(null);
  const [kind,setKind]=useState<"api_key"|"ark_video">("api_key");
  const [formKey, setFormKey] = useState(0);
  const [busy, setBusy] = useState("");
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);
  const [models, setModels] = useState<Record<string, string[]>>({});
  const formRef = useRef<HTMLFormElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const comfyChanged = useCallback(() => {}, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setLoadError("");
    fetch("/api/connections", { signal: controller.signal, cache: "no-store" })
      .then(responseData).then((data) => { if (!controller.signal.aborted) setItems(data.connections.filter((item:ServiceConnection)=>item.kind!=="comfyui")); })
      .catch((error: Error) => { if (!controller.signal.aborted) setLoadError(error.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [reload]);

  function edit(item: ServiceConnection | null, focus = true) {
    setKind(item?.kind==="ark_video"?"ark_video":"api_key");
    setEditing(item); setFormKey((value) => value + 1); setFormError("");
    if (focus) requestAnimationFrame(() => { formRef.current?.scrollIntoView({ block: "nearest" }); nameRef.current?.focus({ preventScroll: true }); });
  }

  function replace(item: ServiceConnection) {
    setItems((old) => old.some((entry) => entry.id === item.id) ? old.map((entry) => entry.id === item.id ? item : entry) : [item, ...old]);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setBusy("save"); setFormError(""); setNotice(""); setRowError(null);
    try {
      const item: ServiceConnection = await fetch("/api/connections" + (editing ? "/" + editing.id : ""), {
        method: editing ? "PATCH" : "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, name: values.get("name"), base_url: values.get("base_url"),
          model: values.get("model"), api_key: values.get("api_key"), ...(kind === "api_key" ? { input_price_cents: cents(values.get("input_price")), output_price_cents: cents(values.get("output_price")) } : {}), ...(editing ? { updated_at: editing.updated_at } : {}) }),
      }).then(responseData);
      replace(item); setModels((old) => ({ ...old, [item.id]: [] }));
      setNotice(item.name + "已加密保存，可以测试连接。"); edit(null, false);
    } catch (error) { setFormError((error as Error).message); }
    finally { setBusy(""); }
  }

  async function act(item: ServiceConnection, check: boolean) {
    setBusy(item.id); setRowError(null); setNotice("");
    try {
      const result = await fetch("/api/connections/" + item.id + (check ? "/check" : ""), {
        method: check ? "POST" : "PATCH", headers: { "Content-Type": "application/json" },
        ...(check ? {} : { body: JSON.stringify({ enabled: !item.enabled }) }),
      }).then(responseData);
      const next: ServiceConnection = check ? result.connection : result;
      replace(next);
      if (editing?.id === next.id) setEditing(next);
      if (check) {
        setModels((old) => ({ ...old, [item.id]: result.models }));
        setNotice(item.kind==="ark_video"?item.name+"视频接口测试通过；实际模型权限在生成时验证，本次未生成视频。":item.name + "测试通过，已找到模型 " + next.model + "。");
      } else setNotice(item.name + (next.enabled ? "已启用。" : "已停用。"));
    } catch (error) {
      setRowError({ id: item.id, message: (error as Error).message });
      setModels((old) => ({ ...old, [item.id]: [] }));
      // 失败也重新读取持久化测试状态；不覆盖用户正在填写的表单。
      setReload((value) => value + 1);
    } finally { setBusy(""); }
  }

  return <main className="service-workspace">
    <div className="heading"><div><p className="eyebrow">工作室 / 创作资源</p><h1>服务连接</h1>
      <p className="subtitle">保管常用模型的连接信息，为工作室的制作流程准备好创作能力。</p></div>
      <Button variant="outline" disabled={!!busy} onClick={() => edit(null)}><Plus data-icon="inline-start" aria-hidden="true" />新增 API 连接</Button>
    </div>

    {notice && <Alert role="status" className="service-notice"><Check aria-hidden="true" /><AlertTitle>操作完成</AlertTitle><AlertDescription>{notice}</AlertDescription></Alert>}

    <div className="service-layout">
      <section className="service-library" aria-label="API 服务列表" aria-busy={loading}>
        <div className="service-section-heading"><div><h2>模型服务</h2><p>文本与配音 · 方舟视频 · API Key</p></div><Badge variant="secondary">{items.length} 个连接</Badge></div>
        {loadError && <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>连接列表读取失败</AlertTitle><AlertDescription>{loadError}</AlertDescription><Button variant="outline" disabled={loading} onClick={() => setReload((value) => value + 1)}>重新读取</Button></Alert>}
        {loading && !items.length && <div className="service-loading" role="status"><span className="sr-only">正在读取连接…</span><Skeleton className="h-40 w-full rounded-3xl" /><Skeleton className="h-40 w-full rounded-3xl" /></div>}
        {!loading && !loadError && !items.length && <Card className="service-empty"><CardContent><Empty>
          <EmptyHeader><EmptyMedia variant="icon"><Waypoints aria-hidden="true" /></EmptyMedia><EmptyTitle>接入第一个模型服务</EmptyTitle><EmptyDescription>填好服务地址、模型和密钥，再测试是否连通。已有的连接会保存在这里。</EmptyDescription></EmptyHeader>
        </Empty></CardContent></Card>}
        {items.map((item) => <Card className="service-card" key={item.id} role="article" aria-label={"服务连接 " + item.name}>
          <CardHeader><div className="service-card-title"><span className="service-symbol"><KeyRound aria-hidden="true" /></span><CardTitle>{item.name}</CardTitle><Badge variant={!item.enabled ? "secondary" : item.check_status === "error" ? "destructive" : item.check_status === "ok" ? "success" : "pending"}>{connectionState(item)}</Badge></div><CardDescription className="service-address">{item.base_url}</CardDescription></CardHeader>
          <CardContent><p className="service-check-time">{item.kind==="ark_video"?"火山方舟 · 视频生成":"OpenAI 兼容 · 文本 / 配音"}</p><dl className="service-details"><div><dt>默认模型</dt><dd>{item.model}</dd></div><div><dt>密钥</dt><dd>•••• {item.key_suffix}</dd></div></dl>
            <p className="service-check-time">{item.checked_at ? "上次测试 · " + new Date(item.checked_at).toLocaleString("zh-CN", { hour12: false }) : "保存后尚未测试连接"}</p>
            {models[item.id]?.length > 0 && <details className="service-models"><summary>查看服务返回的 {models[item.id].length} 个模型</summary><ul>{models[item.id].map((model) => <li key={model}>{model}</li>)}</ul></details>}
            {rowError?.id === item.id && <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>操作未完成</AlertTitle><AlertDescription>{rowError.message}</AlertDescription></Alert>}
          </CardContent>
          <CardFooter className="service-card-actions"><Button variant="outline" disabled={!!busy || !item.enabled} onClick={() => act(item, true)}>{busy === item.id ? <LoaderCircle data-icon="inline-start" aria-hidden="true" className="animate-spin" /> : <Waypoints data-icon="inline-start" aria-hidden="true" />}{busy === item.id ? "正在处理…" : "测试连接"}</Button>
            <Button variant="ghost" disabled={!!busy} onClick={() => edit(item)}><Pencil data-icon="inline-start" aria-hidden="true" />编辑</Button>
            <Button variant="ghost" disabled={!!busy} onClick={() => act(item, false)}>{item.enabled ? <Unplug data-icon="inline-start" aria-hidden="true" /> : <Power data-icon="inline-start" aria-hidden="true" />}{item.enabled ? "停用" : "启用"}</Button></CardFooter>
        </Card>)}
      </section>

      <Card className="service-editor" role="region" aria-label={editing ? "编辑 API 连接" : "新增 API 连接"}>
        <CardHeader><p className="eyebrow">模型服务 / API KEY</p><CardTitle>{editing ? "编辑连接" : "添加创作能力"}</CardTitle><CardDescription>选择服务用途，填写供应商提供的模型和密钥。</CardDescription></CardHeader>
        <CardContent><form key={formKey} ref={formRef} onSubmit={save} id="api-connection-form" aria-label="API 连接配置">
          <fieldset disabled={!!busy}><FieldGroup>
            <Field><FieldLabel htmlFor="service-kind">连接用途</FieldLabel><Select value={kind} disabled={!!editing||!!busy} onValueChange={value=>setKind(value as "api_key"|"ark_video")}><SelectTrigger id="service-kind"><SelectValue/></SelectTrigger><SelectContent position="popper"><SelectGroup><SelectItem value="api_key">文本 / 配音 · OpenAI 兼容</SelectItem><SelectItem value="ark_video">视频镜头 · 火山方舟</SelectItem></SelectGroup></SelectContent></Select></Field>
            <Field><FieldLabel htmlFor="service-name">连接名称</FieldLabel><Input ref={nameRef} id="service-name" name="name" required maxLength={80} defaultValue={editing?.name || ""} placeholder="例如，工作室文本模型" /></Field>
            <Field><FieldLabel htmlFor="service-url">服务基础地址</FieldLabel><Input id="service-url" name="base_url" required type="url" maxLength={2048} defaultValue={editing?.base_url || ""} placeholder={kind==="ark_video"?"https://ark.cn-beijing.volces.com/api/v3":"https://your-service.com/v1"} aria-describedby="service-url-hint" /><FieldDescription id="service-url-hint">{kind==="ark_video"?"方舟视频接口填写 /api/v3 基础地址。模型 ID 或推理接入点 ID 须已开通视频能力。":"填写供应商提供的基础地址，通常以 /v1 结尾。"} Docker 访问本机服务可用 host.docker.internal。</FieldDescription></Field>
            <Field><FieldLabel htmlFor="service-model">默认模型 ID</FieldLabel><Input id="service-model" name="model" required maxLength={160} defaultValue={editing?.model || ""} placeholder="填写服务提供的准确模型 ID" autoCapitalize="none" spellCheck={false} /></Field>
            {kind === "api_key" && <div className="service-price-row"><Field><FieldLabel htmlFor="service-input-price">输入单价（元 / 百万 token）</FieldLabel><Input id="service-input-price" name="input_price" type="number" min={0} step={0.01} defaultValue={editing?.input_price_cents ? (editing.input_price_cents / 100).toFixed(2) : ""} placeholder="选填" /></Field><Field><FieldLabel htmlFor="service-output-price">输出单价（元 / 百万 token）</FieldLabel><Input id="service-output-price" name="output_price" type="number" min={0} step={0.01} defaultValue={editing?.output_price_cents ? (editing.output_price_cents / 100).toFixed(2) : ""} placeholder="选填" /></Field><FieldDescription className="service-price-hint">填了单价，画板里的生成按钮会直接显示预计费用。</FieldDescription></div>}
            <Field><FieldLabel htmlFor="service-key">API 密钥{editing ? "（留空保留）" : ""}</FieldLabel><Input id="service-key" name="api_key" type="password" required={!editing} maxLength={4096} autoComplete="new-password" spellCheck={false} autoCapitalize="none" placeholder={editing ? "填写新密钥可替换原密钥" : "仅用于这个服务的认证"} aria-describedby="service-key-hint" /><FieldDescription id="service-key-hint">{editing ? "已保存 •••• " + editing.key_suffix + "；原密钥不会回填到表单。" : "密钥加密保存，列表只显示末四位。"}</FieldDescription></Field>
          </FieldGroup></fieldset>
          {formError && <Alert variant="destructive" className="service-form-error"><CircleAlert aria-hidden="true" /><AlertTitle>保存未完成</AlertTitle><AlertDescription>{formError}</AlertDescription></Alert>}
        </form></CardContent>
        <CardFooter className="service-editor-footer"><div className="service-form-actions"><Button type="submit" form="api-connection-form" disabled={!!busy}>{busy === "save" ? <LoaderCircle data-icon="inline-start" aria-hidden="true" className="animate-spin" /> : <ShieldCheck data-icon="inline-start" aria-hidden="true" />}{busy === "save" ? "正在保存…" : editing ? "保存修改" : "加密保存连接"}</Button>{editing && <Button variant="ghost" disabled={!!busy} onClick={() => edit(null)}>取消编辑</Button>}</div>
          <p>{kind==="ark_video"?<>测试仅读取一页视频任务列表，检查接口和认证，不验证模型权限，也不生成视频。之后在 <a href="/shots">AI 镜头</a> 确认报价后生成。</>:<>测试仅读取模型列表，不提交生成任务。测试通过后可在 <a href="/scripts">AI 剧本</a> 中选择服务，确认报价后生成内容。</>}</p></CardFooter>
      </Card>
    </div>

    <div className="service-comfy"><div className="service-section-heading"><div><h2>视频生成服务</h2><p>已有的 ComfyUI 工作流，继续用于游戏动作帧制作。</p></div><Button asChild variant="ghost"><a href="/frames">打开游戏帧工作台</a></Button></div><Connections onChange={comfyChanged} /></div>
  </main>;
}
