"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { BookOpenText, CircleAlert, Download, FilePenLine, History, LoaderCircle, Plus, Save, Sparkles } from "lucide-react";
import type { ServiceConnection } from "../../lib/connection-types";
import type { ProjectOption } from "../../lib/project-types";
import { scriptStateLabels, type ScriptJob, type ScriptVersion } from "../../lib/script-types";
import { money } from "./billing";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "./ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "./ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { Skeleton } from "./ui/skeleton";
import { Textarea } from "./ui/textarea";

export async function scriptApi<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "剧本操作未完成，请重试");
  return data;
}

type Detail = { script: ScriptJob; versions: ScriptVersion[] };
type Form = { project_id: string; connection_id: string; topic: string; duration_seconds: string; style: string; audience: string; input_price: string; output_price: string; max_tokens: string };
const initial: Form = { project_id: "", connection_id: "", topic: "", duration_seconds: "30", style: "自然、清晰，有完整的开场和结尾", audience: "", input_price: "", output_price: "", max_tokens: "2048" };
const key = () => crypto.randomUUID().replaceAll("-", "");
const post = (body?: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });

function formFor(job: ScriptJob): Form {
  return { ...job.settings, duration_seconds: String(job.settings.duration_seconds), input_price: (job.settings.input_price_cents / 100).toFixed(2), output_price: (job.settings.output_price_cents / 100).toFixed(2), max_tokens: String(job.settings.max_tokens) };
}

export function ScriptWorkbench() {
  const [form, setForm] = useState<Form>(initial);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [connections, setConnections] = useState<ServiceConnection[]>([]);
  const [loading, setLoading] = useState(true);
  const [resourceError, setResourceError] = useState("");
  const [reloadResources, setReloadResources] = useState(0);
  const [jobs, setJobs] = useState<ScriptJob[]>([]);
  const [listError, setListError] = useState("");
  const [listLoading, setListLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [active, setActive] = useState<ScriptJob | null>(null);
  const [versions, setVersions] = useState<ScriptVersion[]>([]);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [selectedVersion, setSelectedVersion] = useState("original");
  const [quotedForm, setQuotedForm] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const quoteRequest = useRef<{ fingerprint: string; key: string } | null>(null);
  const saveRequest = useRef<{ fingerprint: string; key: string } | null>(null);
  const initialized = useRef(false);
  const source = versions.find((version) => version.id === selectedVersion);
  const baseTitle = source?.title ?? active?.result?.title ?? "";
  const baseContent = source?.content ?? active?.draft_markdown ?? "";
  const dirtyEditor = content !== baseContent || title !== baseTitle;
  const dirtyQuote = quotedForm !== JSON.stringify(form);
  const working = !!busy || active?.state === "generating";
  const usable = connections.filter((connection) => connection.enabled && connection.check_status === "ok");

  function accept(data: Detail, setInputs = false) {
    setActive(data.script); setVersions(data.versions);
    const latest = data.versions[0];
    setSelectedVersion(latest?.id || "original");
    setTitle(latest?.title || data.script.result?.title || "");
    setContent(latest?.content || data.script.draft_markdown || "");
    if (setInputs) { const inputs = formFor(data.script); setForm(inputs); setQuotedForm(JSON.stringify(inputs)); }
  }

  function address(id: string) { window.history.replaceState(null, "", "/scripts?script=" + id); }

  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setResourceError("");
    Promise.all([
      scriptApi<{ connections: ServiceConnection[] }>("/api/connections?kind=api_key", { signal: controller.signal }),
      scriptApi<{ projects: ProjectOption[] }>("/api/projects?choices=1&kind=video", { signal: controller.signal }),
    ]).then(async ([services, available]) => {
      if (controller.signal.aborted) return;
      setConnections(services.connections); setProjects(available.projects);
      if (!initialized.current) {
        const query = new URLSearchParams(window.location.search);
        const id = query.get("script");
        if (id) {
          const detail = await scriptApi<Detail>("/api/scripts/" + id, { signal: controller.signal });
          if (!controller.signal.aborted) {
            const chosen = query.get("version");
            if (chosen && !detail.versions.some((version) => version.id === chosen)) throw new Error("指定的剧本版本不存在，请重新选择。");
            accept(detail, true);
            if (chosen) { const saved = detail.versions.find((version) => version.id === chosen)!; setSelectedVersion(saved.id); setTitle(saved.title); setContent(saved.content); }
          }
        } else setForm((old) => ({ ...old, project_id: available.projects.some((project) => project.id === query.get("project")) ? query.get("project")! : available.projects[0]?.id || "",
          connection_id: services.connections.find((service) => service.enabled && service.check_status === "ok")?.id || "" }));
        initialized.current = true;
      }
    }).catch((failure: Error) => { if (!controller.signal.aborted) setResourceError(failure.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [reloadResources]);

  useEffect(() => {
    const controller = new AbortController(); setListError(""); setListLoading(true); setJobs([]);
    scriptApi<{ scripts: ScriptJob[] }>("/api/scripts" + (form.project_id ? "?project=" + form.project_id : ""), { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setJobs(data.scripts); })
      .catch((failure: Error) => { if (!controller.signal.aborted) setListError(failure.message); })
      .finally(() => { if (!controller.signal.aborted) setListLoading(false); });
    return () => controller.abort();
  }, [form.project_id, refresh]);

  useEffect(() => {
    if (active?.state !== "generating" || busy === "generate") return;
    const controller = new AbortController();
    const timer = setInterval(() => {
      scriptApi<Detail>("/api/scripts/" + active.id, { signal: controller.signal }).then((data) => {
        if (!controller.signal.aborted && data.script.state !== "generating") { accept(data); setRefresh((old) => old + 1); }
      }).catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message); });
    }, 2000);
    return () => { clearInterval(timer); controller.abort(); };
  }, [active?.id, active?.state, busy]);

  function change(name: keyof Form, value: string) { setForm((old) => ({ ...old, [name]: value })); }

  async function quote(event: FormEvent) {
    event.preventDefault(); setBusy("quote"); setError(""); setNotice("");
    try {
      if (![form.input_price, form.output_price].every((price) => /^\d+(\.\d{1,2})?$/.test(price))) throw new Error("请填写模型输入和输出单价，最多两位小数；免费本地模型可明确填 0。");
      const fingerprint = JSON.stringify(form);
      if (quoteRequest.current?.fingerprint !== fingerprint) quoteRequest.current = { fingerprint, key: key() };
      const body = { ...form, input_price_cents: Math.round(Number(form.input_price) * 100), output_price_cents: Math.round(Number(form.output_price) * 100), duration_seconds: Number(form.duration_seconds), max_tokens: Number(form.max_tokens), request_key: quoteRequest.current!.key };
      const data = await scriptApi<{ script: ScriptJob }>("/api/scripts", post(body));
      setQuotedForm(fingerprint); accept({ script: data.script, versions: [] }); address(data.script.id);
      quoteRequest.current = null; setRefresh((old) => old + 1);
      if (window.innerWidth <= 800) requestAnimationFrame(() => document.querySelector('[aria-label="剧本生成报价"]')?.scrollIntoView({ block: "start" }));
    } catch (failure) { setError(failure instanceof TypeError ? "连接中断，请重试获取报价。" : (failure as Error).message); }
    finally { setBusy(""); }
  }

  async function generate() {
    if (!active || dirtyQuote) return;
    setBusy("generate"); setError(""); setNotice(""); setActive({ ...active, state: "generating" });
    try {
      const result = await scriptApi<Detail>("/api/scripts/" + active.id + "/generate", post()); accept(result);
      if (result.script.state === "ready") setNotice("剧本已生成。你可以修改内容，确认后保存到项目。");
    } catch (failure) {
      setError(failure instanceof TypeError ? "连接中断，请稍后刷新查看生成记录，不要重复提交。" : (failure as Error).message);
      try { accept(await scriptApi<Detail>("/api/scripts/" + active.id)); } catch {}
    } finally { setBusy(""); setRefresh((old) => old + 1); }
  }

  async function save() {
    if (!active) return;
    setBusy("save"); setError(""); setNotice("");
    try {
      const body = { title, content, base_version_id: active.current_version_id };
      const fingerprint = JSON.stringify(body);
      if (saveRequest.current?.fingerprint !== fingerprint) saveRequest.current = { fingerprint, key: key() };
      const detail = await scriptApi<Detail>("/api/scripts/" + active.id, { ...post({ ...body, request_key: saveRequest.current!.key }), method: "PATCH" });
      accept(detail); saveRequest.current = null; setNotice("已保存到项目，原稿和历史版本均已保留。"); setRefresh((old) => old + 1);
    } catch (failure) { setError(failure instanceof TypeError ? "保存响应中断，请重试保存；相同提交不会创建重复版本。" : (failure as Error).message); }
    finally { setBusy(""); }
  }

  async function open(id: string) {
    setBusy("load"); setError(""); setNotice("");
    try { accept(await scriptApi<Detail>("/api/scripts/" + id), true); address(id); }
    catch (failure) { setError((failure as Error).message); }
    finally { setBusy(""); }
  }

  function version(id: string) {
    const selected = versions.find((entry) => entry.id === id);
    setSelectedVersion(id); setTitle(selected?.title ?? active?.result?.title ?? ""); setContent(selected?.content ?? active?.draft_markdown ?? "");
  }

  function newScript() {
    setActive(null); setVersions([]); setTitle(""); setContent(""); setQuotedForm(""); setError(""); setNotice("");
    window.history.replaceState(null, "", "/scripts" + (form.project_id ? "?project=" + form.project_id : ""));
  }

  return <main className="script-workspace" data-has-script={active?.state === "ready"}>
    <div className="heading"><div><p className="eyebrow">工作室 / 创作准备</p><h1>AI 剧本</h1><p className="subtitle">从一个选题开始，把画面、旁白和对白写成可以继续制作的剧本。</p></div><Button variant="outline" disabled={working || dirtyEditor} onClick={newScript}><Plus data-icon="inline-start" aria-hidden="true" />新建剧本</Button></div>
    {resourceError && <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>创作资源读取失败</AlertTitle><AlertDescription>{resourceError}</AlertDescription><Button variant="outline" onClick={() => setReloadResources((old) => old + 1)}>重新读取</Button></Alert>}
    {error && <Alert variant="destructive" className="script-feedback"><CircleAlert aria-hidden="true" /><AlertTitle>操作未完成</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
    {notice && <Alert role="status" className="script-feedback"><Save aria-hidden="true" /><AlertTitle>创作记录已更新</AlertTitle><AlertDescription>{notice}</AlertDescription></Alert>}

    <div className="script-layout">
      <div className="script-brief-column">
        <Card className="script-brief"><CardHeader><p className="eyebrow">01 / 创作需求</p><CardTitle>这次想讲什么</CardTitle><CardDescription>先确定内容和模型，再确认本次生成费用。</CardDescription></CardHeader><CardContent>
          {loading ? <Skeleton className="h-96 w-full" /> : <form onSubmit={quote} id="script-brief-form" aria-label="剧本创作需求"><fieldset disabled={working}><FieldGroup>
            <Field><FieldLabel htmlFor="script-project">所属项目</FieldLabel><Select value={form.project_id} onValueChange={(value) => change("project_id", value)} disabled={working || !projects.length}><SelectTrigger id="script-project"><SelectValue placeholder="选择视频或综合项目" /></SelectTrigger><SelectContent position="popper"><SelectGroup>{projects.map((project) => <SelectItem value={project.id} key={project.id}>{project.name}</SelectItem>)}</SelectGroup></SelectContent></Select>{!projects.length && <FieldDescription><a href="/projects">先创建一个视频或综合项目</a></FieldDescription>}</Field>
            <Field><FieldLabel htmlFor="script-service">模型服务</FieldLabel><Select value={form.connection_id} onValueChange={(value) => change("connection_id", value)} disabled={working || !usable.length}><SelectTrigger id="script-service"><SelectValue placeholder="选择测试通过的服务" /></SelectTrigger><SelectContent position="popper"><SelectGroup>{usable.map((service) => <SelectItem value={service.id} key={service.id}>{service.name} · {service.model}</SelectItem>)}</SelectGroup></SelectContent></Select><FieldDescription><a href="/connections">{usable.length ? "管理服务与模型" : "先添加并测试模型服务"}</a></FieldDescription></Field>
            <Field><FieldLabel htmlFor="script-topic">选题与内容要求</FieldLabel><Textarea id="script-topic" required maxLength={2000} rows={4} value={form.topic} onChange={(event) => change("topic", event.target.value)} placeholder="例如，一只胆小的小狗第一次独自取快递，结尾有一个温暖的反转。" /></Field>
            <FieldGroup className="script-paired-fields"><Field><FieldLabel htmlFor="script-duration">视频时长（秒）</FieldLabel><Input id="script-duration" type="number" required min={5} max={60} step={1} value={form.duration_seconds} onChange={(event) => change("duration_seconds", event.target.value)} /></Field><Field><FieldLabel htmlFor="script-audience">目标观众（可选）</FieldLabel><Input id="script-audience" maxLength={200} value={form.audience} onChange={(event) => change("audience", event.target.value)} placeholder="例如，亲子观众" /></Field></FieldGroup>
            <Field><FieldLabel htmlFor="script-style">表达风格</FieldLabel><Input id="script-style" required maxLength={200} value={form.style} onChange={(event) => change("style", event.target.value)} /></Field>
            <FieldGroup className="script-price-fields"><Field><FieldLabel htmlFor="script-input-price">输入单价</FieldLabel><Input id="script-input-price" required inputMode="decimal" value={form.input_price} onChange={(event) => change("input_price", event.target.value)} placeholder="请填写供应商价格" /></Field><Field><FieldLabel htmlFor="script-output-price">输出单价</FieldLabel><Input id="script-output-price" required inputMode="decimal" value={form.output_price} onChange={(event) => change("output_price", event.target.value)} placeholder="请填写供应商价格" /></Field></FieldGroup>
            <p className="script-field-note">单价单位：元 / 百万 token。请按供应商价格填写；免费本地模型可填 0。估算采用统一单价，优惠、缓存与其他收费以账单为准。</p>
            <details className="script-token-settings"><summary>生成长度设置</summary><Field><FieldLabel htmlFor="script-tokens">最大生成量（token）</FieldLabel><Input id="script-tokens" type="number" min={512} max={4096} step={1} value={form.max_tokens} onChange={(event) => change("max_tokens", event.target.value)} /><FieldDescription>默认 2048，用于限制输出长度并估算费用。剧本不完整时需重新报价，平台不会自动重试。</FieldDescription></Field></details>
          </FieldGroup></fieldset></form>}
        </CardContent><CardFooter><Button type="submit" form="script-brief-form" disabled={loading || working || dirtyEditor || !form.project_id || !form.connection_id || (active?.state === "quoted" && !dirtyQuote)}>{busy === "quote" ? <LoaderCircle data-icon="inline-start" aria-hidden="true" className="animate-spin" /> : <Sparkles data-icon="inline-start" aria-hidden="true" />}{active ? "获取新报价" : "获取生成报价"}</Button></CardFooter></Card>
        <section className="script-history" aria-label="剧本制作记录"><div className="service-section-heading"><div><h2>制作记录</h2><p>当前项目最近 50 次创作</p></div><History aria-hidden="true" /></div>
          {listError && <p role="alert">{listError}<Button variant="ghost" onClick={() => setRefresh((old) => old + 1)}>重新读取</Button></p>}
          {listLoading && <p className="script-field-note" role="status">正在载入制作记录…</p>}
          {!listLoading && !jobs.length && !listError && <p className="script-field-note">生成报价后，记录会保存在这里。</p>}
          {jobs.map((job) => <Button key={job.id} variant={job.id === active?.id ? "secondary" : "ghost"} className="script-history-item" disabled={working || dirtyEditor} onClick={() => open(job.id)}><span><strong>{job.title || job.settings.topic.slice(0, 40)}</strong><small>{new Date(job.created_at).toLocaleString("zh-CN")}</small></span><Badge variant={job.state === "ready" ? "success" : job.state === "failed" || job.state === "uncertain" ? "destructive" : "pending"}>{job.current_version_id ? "已存项目" : scriptStateLabels[job.state]}</Badge></Button>)}
        </section>
      </div>

      <div className="script-manuscript-column">
        {active && active.origin!=="external" && <Card className="script-quote" role="region" aria-label="剧本生成报价"><CardHeader><div className="script-quote-heading"><div><p className="eyebrow">02 / 费用确认</p><CardTitle>{active.service_name}</CardTitle></div><Badge variant={active.state === "ready" ? "success" : active.state === "failed" || active.state === "uncertain" ? "destructive" : "pending"}>{scriptStateLabels[active.state]}</Badge></div><CardDescription>{active.model} · {active.settings.duration_seconds} 秒剧本</CardDescription></CardHeader><CardContent><dl className="script-quote-lines"><div><dt>预计输入 {active.input_budget} token · 最多输出 {active.settings.max_tokens} token</dt><dd>≈{money(active.estimated_cents)}</dd></div>{active.prompt_tokens != null && <div><dt>服务报告用量：输入 {active.prompt_tokens} / 输出 {active.completion_tokens}</dt><dd>≈{money(active.usage_estimated_cents || 0)}</dd></div>}</dl><p className="script-field-note">按填写的单价和保守输入量估算，最终费用以供应商账单为准。确认后仅提交一次请求。</p>{active.error && <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{scriptStateLabels[active.state]}</AlertTitle><AlertDescription>{active.error}</AlertDescription></Alert>}
          {active.approved_at && active.state !== "generating" && active.prompt_tokens == null && <p className="script-field-note">本轮用量未由服务确认，请核对供应商账单；费用不按零元处理。</p>}
          {active.state === "quoted" && dirtyQuote && <p className="script-field-note">需求或价格已修改，请重新获取报价。</p>}</CardContent>{active.state === "quoted" && <CardFooter><Button disabled={working || dirtyQuote} onClick={generate}><Sparkles data-icon="inline-start" aria-hidden="true" />确认费用并生成</Button></CardFooter>}</Card>}

        <Card className="script-manuscript" role="region" aria-label="剧本编辑"><CardHeader><div className="script-quote-heading"><div><p className="eyebrow">03 / 审阅与修改</p><CardTitle>让故事落到纸上</CardTitle></div><FilePenLine aria-hidden="true" /></div><CardDescription>{active?.state === "ready" ? (active.origin==="external"?"外部导入剧本。当前剧本属于「":"当前剧本属于「") + (projects.find((project) => project.id === active.project_id)?.name || "原项目") + "」；修改后可保存为新版本。" : "生成后在这里查看、修改并保存剧本。"}</CardDescription></CardHeader>
          <CardContent>{active?.state === "ready" ? <FieldGroup>
            <Field><FieldLabel htmlFor="script-version">查看版本</FieldLabel><Select value={selectedVersion} onValueChange={version} disabled={working || dirtyEditor}><SelectTrigger id="script-version"><SelectValue /></SelectTrigger><SelectContent position="popper"><SelectGroup><SelectItem value="original">{active.origin==="external"?"导入原稿":"AI 生成原稿"}</SelectItem>{versions.map((entry, index) => <SelectItem key={entry.id} value={entry.id}>{"版本 " + (versions.length - index) + " · " + new Date(entry.created_at).toLocaleString("zh-CN")}</SelectItem>)}</SelectGroup></SelectContent></Select></Field>
            <Field><FieldLabel htmlFor="script-title">剧本标题</FieldLabel><Input id="script-title" maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} disabled={working} /></Field>
            <Field><FieldLabel htmlFor="script-content">剧本正文</FieldLabel><Textarea id="script-content" className="script-document" maxLength={80000} rows={20} value={content} onChange={(event) => setContent(event.target.value)} disabled={working} /></Field>
            <div className="script-save-state"><span>{dirtyEditor ? "有未保存的修改" : active.current_version_id ? "已保存到项目" : "尚未保存到项目"}</span>{dirtyEditor && <Button variant="ghost" disabled={working} onClick={() => { version(selectedVersion); requestAnimationFrame(() => document.getElementById("script-content")?.focus({ preventScroll: true })); }}>放弃本次修改</Button>}</div>
          </FieldGroup> : <Empty className="script-document-empty"><EmptyHeader><EmptyMedia variant="icon">{active?.state === "generating" ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <BookOpenText aria-hidden="true" />}</EmptyMedia><EmptyTitle>{active?.state === "generating" ? "正在构思你的故事" : "从一个具体的想法开始"}</EmptyTitle><EmptyDescription>{active?.state === "generating" ? "生成记录已保留。刷新页面后仍可查看进度，平台不会重复提交。" : "填写选题和风格，确认报价后，模型会写出包含场景、画面、旁白与对白的剧本。"}</EmptyDescription></EmptyHeader></Empty>}</CardContent>
          {active?.state === "ready" && <CardFooter className="script-editor-actions"><Button disabled={working || !title.trim() || !content.trim() || (!dirtyEditor && selectedVersion === active.current_version_id)} onClick={save}><Save data-icon="inline-start" aria-hidden="true" />{busy === "save" ? "正在保存…" : active.current_version_id ? "保存为新版本" : "保存到项目"}</Button>{selectedVersion !== "original" && !dirtyEditor && <Button asChild variant="outline"><a href={"/api/scripts/" + active.id + "/download?version=" + selectedVersion}><Download data-icon="inline-start" aria-hidden="true" />下载此版本</a></Button>}{selectedVersion !== "original" && !dirtyEditor && <Button asChild variant="outline"><a href={"/storyboards?script=" + active.id + "&version=" + selectedVersion}>拆解此版本</a></Button>}<Button asChild variant="ghost"><a href={"/projects/" + active.project_id}>查看所属项目</a></Button></CardFooter>}
        </Card>
      </div>
    </div>
  </main>;
}
