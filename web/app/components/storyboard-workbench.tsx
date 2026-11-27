"use client";
import {CanvasOriginNotice,canvasOriginPayload,canvasWorkbenchAddress} from "./canvas-origin";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { CircleAlert, Clapperboard, Download, History, LoaderCircle, Plus, Save, Sparkles } from "lucide-react";
import type { ServiceConnection } from "../../lib/connection-types";
import type { ProjectOption } from "../../lib/project-types";
import { scriptStateLabels, type ScriptJob, type ScriptVersion } from "../../lib/script-types";
import type { StoryboardContent, StoryboardJob } from "../../lib/storyboard-types";
import { scriptApi } from "./script-workbench";
import { money } from "./billing";
import { StoryboardShotEditor } from "./storyboard-shot-editor";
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

type Detail = { storyboard: StoryboardJob; versions: ScriptVersion[] };
type ScriptDetail = { script: ScriptJob; versions: ScriptVersion[] };
type Form = { project_id: string; connection_id: string; source_script_id: string; source_version_id: string; shot_count: string; style: string; input_price: string; output_price: string; max_tokens: string };
const initial: Form = { project_id: "", connection_id: "", source_script_id: "", source_version_id: "", shot_count: "6", style: "统一角色外观，自然光线，清晰构图，镜头衔接连贯", input_price: "", output_price: "", max_tokens: "4096" };
const key = () => crypto.randomUUID().replaceAll("-", "");
const post = (body?: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
function formFor(job: StoryboardJob): Form {
  const settings = job.settings;
  return { project_id: settings.project_id, connection_id: settings.connection_id, source_script_id: settings.source_script_id, source_version_id: settings.source_version_id,
    shot_count: String(settings.shot_count), style: settings.style, input_price: (settings.input_price_cents / 100).toFixed(2), output_price: (settings.output_price_cents / 100).toFixed(2), max_tokens: String(settings.max_tokens) };
}

export function StoryboardWorkbench() {
  const [form, setForm] = useState<Form>(initial);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [services, setServices] = useState<ServiceConnection[]>([]);
  const [scripts, setScripts] = useState<ScriptJob[]>([]);
  const [sourceVersions, setSourceVersions] = useState<ScriptVersion[]>([]);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [sourceError, setSourceError] = useState("");
  const [jobs, setJobs] = useState<StoryboardJob[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [loading, setLoading] = useState(true);
  const [resourceError, setResourceError] = useState("");
  const [reload, setReload] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [active, setActive] = useState<StoryboardJob | null>(null);
  const [versions, setVersions] = useState<ScriptVersion[]>([]);
  const [selectedVersion, setSelectedVersion] = useState("original");
  const [board, setBoard] = useState<StoryboardContent | null>(null);
  const [quotedForm, setQuotedForm] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const initialized = useRef(false);
  const quoteKey = useRef<{ fingerprint: string; key: string } | null>(null);
  const saveKey = useRef<{ fingerprint: string; key: string } | null>(null);
  const chosenSource = sourceVersions.find((version) => version.id === form.source_version_id);
  const base = versions.find((version) => version.id === selectedVersion);
  const baseBoard = base ? JSON.parse(base.content) as StoryboardContent : active?.result || null;
  const dirty = JSON.stringify(board) !== JSON.stringify(baseBoard);
  const dirtyQuote = quotedForm !== JSON.stringify(form);
  const working = !!busy || active?.state === "generating";
  const usable = services.filter((service) => service.enabled && service.check_status === "ok");
  const duration = board?.shots.reduce((sum, shot) => sum + shot.duration_seconds, 0) ?? 0;
  const validDuration = !!active && Number.isFinite(duration) && Math.abs(duration - active.settings.duration_seconds) <= 1;

  function accept(data: Detail, inputs = false) {
    setActive(data.storyboard); setVersions(data.versions); setSelectedVersion(data.versions[0]?.id || "original");
    setBoard(data.versions[0] ? JSON.parse(data.versions[0].content) : data.storyboard.result || null);
    if (inputs) { const values = formFor(data.storyboard); setForm(values); setQuotedForm(JSON.stringify(values)); }
  }
  function address(id: string) { window.history.replaceState(null,"",canvasWorkbenchAddress("/storyboards?board=" + id)); }
  function change(name: keyof Form, value: string) {
    setForm((old) => ({ ...old, [name]: value, ...(name === "project_id" ? { source_script_id: "", source_version_id: "" } : name === "source_script_id" ? { source_version_id: "" } : {}) }));
  }
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setResourceError("");
    Promise.all([scriptApi<{ projects: ProjectOption[] }>("/api/projects?choices=1&kind=video", { signal: controller.signal }), scriptApi<{ connections: ServiceConnection[] }>("/api/connections?kind=api_key", { signal: controller.signal })])
      .then(async ([available, connections]) => {
        if (controller.signal.aborted) return; setProjects(available.projects); setServices(connections.connections);
        if (initialized.current) return;
        const query = new URLSearchParams(window.location.search);
        if (query.get("board")) {
          const detail = await scriptApi<Detail>("/api/storyboards/" + query.get("board"), { signal: controller.signal });
          if (!controller.signal.aborted) {
            const chosen = query.get("version"); const saved = chosen ? detail.versions.find((version) => version.id === chosen) : null;
            if (chosen && !saved) throw new Error("指定的分镜版本不存在，请重新选择。");
            accept(detail, true); if (saved) { setSelectedVersion(saved.id); setBoard(JSON.parse(saved.content)); }
          }
        } else {
          let source: ScriptDetail | null = null;
          if (query.get("script")) source = await scriptApi<ScriptDetail>("/api/scripts/" + query.get("script"), { signal: controller.signal });
          if (query.get("version") && !source?.versions.some((version) => version.id === query.get("version"))) throw new Error("指定的剧本版本不存在，请返回剧本工作台重新选择。");
          if (!controller.signal.aborted) setForm((old) => ({ ...old, project_id: source?.script.project_id || (available.projects.some((project) => project.id === query.get("project")) ? query.get("project")! : available.projects[0]?.id || ""),
            source_script_id: source?.script.id || "", source_version_id: query.get("version") || source?.versions[0]?.id || "", connection_id: connections.connections.find((service) => service.enabled && service.check_status === "ok")?.id || "" }));
        }
        initialized.current = true;
      }).catch((failure: Error) => { if (!controller.signal.aborted) setResourceError(failure.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [reload]);

  useEffect(() => {
    if (loading || !form.project_id) return; const controller = new AbortController(); setSourceError("");
    scriptApi<{ scripts: ScriptJob[] }>("/api/scripts?project=" + form.project_id, { signal: controller.signal }).then(async (data) => {
      const saved = data.scripts.filter((script) => script.current_version_id);
      if (form.source_script_id && !saved.some((script) => script.id === form.source_script_id)) {
        const selected = await scriptApi<ScriptDetail>("/api/scripts/" + form.source_script_id, { signal: controller.signal });
        if (selected.script.project_id !== form.project_id || !selected.versions.length) throw new Error("来源剧本尚未保存或不属于当前项目。"); saved.unshift(selected.script);
      }
      if (controller.signal.aborted) return; setScripts(saved);
      if (!form.source_script_id && saved.length) setForm((old) => ({ ...old, source_script_id: saved[0].id, source_version_id: "" }));
    }).catch((failure: Error) => { if (!controller.signal.aborted) { setScripts([]); setSourceError(failure.message); } });
    return () => controller.abort();
  }, [form.project_id, form.source_script_id, loading, reload]);

  useEffect(() => {
    setSourceVersions([]); if (loading || !form.source_script_id) return;
    const controller = new AbortController(); setSourceLoading(true); setSourceError("");
    scriptApi<ScriptDetail>("/api/scripts/" + form.source_script_id, { signal: controller.signal }).then((data) => {
      if (controller.signal.aborted) return;
      if (data.script.project_id !== form.project_id) throw new Error("剧本与所选项目不一致，请重新选择。");
      setSourceVersions(data.versions);
      setForm((old) => ({ ...old, source_version_id: old.source_version_id || data.versions[0]?.id || "" }));
    }).catch((failure: Error) => { if (!controller.signal.aborted) setSourceError(failure.message); })
      .finally(() => { if (!controller.signal.aborted) setSourceLoading(false); });
    return () => controller.abort();
  }, [form.source_script_id, form.project_id, loading, reload]);

  useEffect(() => {
    if (loading) return; const controller = new AbortController(); setListError(""); setListLoading(true); setJobs([]);
    scriptApi<{ storyboards: StoryboardJob[] }>("/api/storyboards" + (form.project_id ? "?project=" + form.project_id : ""), { signal: controller.signal }).then((data) => { if (!controller.signal.aborted) setJobs(data.storyboards); })
      .catch((failure: Error) => { if (!controller.signal.aborted) setListError(failure.message); }).finally(() => { if (!controller.signal.aborted) setListLoading(false); });
    return () => controller.abort();
  }, [form.project_id, refresh, loading]);

  useEffect(() => {
    if (active?.state !== "generating" || busy === "generate") return;
    const controller = new AbortController(); const timer = setInterval(() => {
      scriptApi<Detail>("/api/storyboards/" + active.id, { signal: controller.signal }).then((data) => {
        if (!controller.signal.aborted && data.storyboard.state !== "generating") { accept(data); setRefresh((old) => old + 1); }
      }).catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message); });
    }, 2000);
    return () => { clearInterval(timer); controller.abort(); };
  }, [active?.id, active?.state, busy]);

  async function quote(event: FormEvent) {
    event.preventDefault(); setBusy("quote"); setError(""); setNotice("");
    try {
      if (![form.input_price, form.output_price].every((price) => /^\d+(\.\d{1,2})?$/.test(price))) throw new Error("请填写明确的输入和输出单价，最多两位小数；免费本地模型可填 0。");
      const fingerprint = JSON.stringify(form); if (quoteKey.current?.fingerprint !== fingerprint) quoteKey.current = { fingerprint, key: key() };
      const data = await scriptApi<{ storyboard: StoryboardJob }>("/api/storyboards", post({ ...form, ...canvasOriginPayload(), shot_count: Number(form.shot_count), max_tokens: Number(form.max_tokens), input_price_cents: Math.round(Number(form.input_price) * 100), output_price_cents: Math.round(Number(form.output_price) * 100), request_key: quoteKey.current!.key }));
      accept({ storyboard: data.storyboard, versions: [] }); setQuotedForm(fingerprint); address(data.storyboard.id); quoteKey.current = null; setRefresh((old) => old + 1);
      if (window.innerWidth <= 800) requestAnimationFrame(() => document.getElementById("storyboard-quote")?.scrollIntoView({ block: "start" }));
    } catch (failure) { setError(failure instanceof TypeError ? "连接中断，请重试获取报价。" : (failure as Error).message); }
    finally { setBusy(""); }
  }
  async function generate() {
    if (!active || dirtyQuote) return; setBusy("generate"); setError(""); setNotice(""); setActive({ ...active, state: "generating" });
    try { const data = await scriptApi<Detail>("/api/storyboards/" + active.id + "/generate", post()); accept(data); if (data.storyboard.state === "ready") setNotice("分镜已生成，可以逐镜修改后保存到项目。"); }
    catch (failure) { setError(failure instanceof TypeError ? "连接中断，请刷新查看已有生成记录，不要重复提交。" : (failure as Error).message); try { accept(await scriptApi<Detail>("/api/storyboards/" + active.id)); } catch {} }
    finally { setBusy(""); setRefresh((old) => old + 1); }
  }
  async function save() {
    if (!active || !board) return; setBusy("save"); setError(""); setNotice("");
    try {
      const body = { board, base_version_id: active.current_version_id }; const fingerprint = JSON.stringify(body);
      if (saveKey.current?.fingerprint !== fingerprint) saveKey.current = { fingerprint, key: key() };
      accept(await scriptApi<Detail>("/api/storyboards/" + active.id, { ...post({ ...body, request_key: saveKey.current!.key }), method: "PATCH" }));
      saveKey.current = null; setNotice("分镜已保存到项目，原稿与历史版本均已保留。"); setRefresh((old) => old + 1);
    } catch (failure) { setError(failure instanceof TypeError ? "保存响应中断，请重试；同一次保存不会重复创建版本。" : (failure as Error).message); }
    finally { setBusy(""); }
  }
  async function open(id: string) {
    setBusy("load"); setError(""); setNotice(""); try { accept(await scriptApi<Detail>("/api/storyboards/" + id), true); address(id); } catch (failure) { setError((failure as Error).message); } finally { setBusy(""); }
  }
  function version(id: string) { const selected = versions.find((entry) => entry.id === id); setSelectedVersion(id); setBoard(selected ? JSON.parse(selected.content) : active?.result || null); }
  function reset() { setActive(null); setBoard(null); setVersions([]); setError(""); setNotice(""); setQuotedForm(""); window.history.replaceState(null,"",canvasWorkbenchAddress("/storyboards?project=" + form.project_id)); }

  return <main className="script-workspace storyboard-workspace" data-has-script={active?.state === "ready"}>
    <div className="heading"><div><p className="eyebrow">工作室 / 镜头规划</p><h1>AI 分镜</h1><p className="subtitle">把一版确认过的剧本，拆成可以逐镜制作的画面与提示词。</p></div><Button variant="outline" disabled={working || dirty} onClick={reset}><Plus data-icon="inline-start" aria-hidden="true" />新建分镜</Button></div>
    {resourceError && <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>创作资源读取失败</AlertTitle><AlertDescription>{resourceError}</AlertDescription><Button variant="outline" onClick={() => setReload((old) => old + 1)}>重新读取</Button></Alert>}
    {error && <Alert variant="destructive" className="script-feedback"><CircleAlert aria-hidden="true" /><AlertTitle>操作未完成</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
    <CanvasOriginNotice action="storyboard" jobIds={active?[active.id]:[]}/>
    {notice && <Alert role="status" className="script-feedback"><Save aria-hidden="true" /><AlertTitle>创作记录已更新</AlertTitle><AlertDescription>{notice}</AlertDescription></Alert>}
    <div className="script-layout"><div className="script-brief-column"><Card className="script-brief"><CardHeader><p className="eyebrow">01 / 剧本与画面风格</p><CardTitle>把故事变成镜头</CardTitle><CardDescription>选择明确的保存版本，分镜会一直保留这份来源。</CardDescription></CardHeader><CardContent>
      {loading ? <Skeleton className="h-96 w-full" /> : <form onSubmit={quote} id="storyboard-brief-form" aria-label="分镜创作需求"><fieldset disabled={working}><FieldGroup>
        <Field><FieldLabel htmlFor="board-project">所属项目</FieldLabel><Select value={form.project_id} onValueChange={(value) => change("project_id", value)} disabled={working || !projects.length}><SelectTrigger id="board-project"><SelectValue placeholder="选择视频或综合项目" /></SelectTrigger><SelectContent position="popper"><SelectGroup>{projects.map((project) => <SelectItem value={project.id} key={project.id}>{project.name}</SelectItem>)}</SelectGroup></SelectContent></Select>{!projects.length && <FieldDescription><a href="/projects">先创建一个制作项目</a></FieldDescription>}</Field>
        <Field><FieldLabel htmlFor="board-script">来源剧本</FieldLabel><Select value={form.source_script_id} onValueChange={(value) => change("source_script_id", value)} disabled={working || !scripts.length}><SelectTrigger id="board-script"><SelectValue placeholder="选择已保存的剧本" /></SelectTrigger><SelectContent position="popper"><SelectGroup>{scripts.map((script) => <SelectItem key={script.id} value={script.id}>{script.title || script.settings.topic}</SelectItem>)}</SelectGroup></SelectContent></Select>{!scripts.length && <FieldDescription><a href={"/scripts?project=" + form.project_id}>先生成并保存一版剧本</a></FieldDescription>}</Field>
        <Field><FieldLabel htmlFor="board-source-version">剧本版本</FieldLabel><Select value={form.source_version_id} onValueChange={(value) => change("source_version_id", value)} disabled={working || sourceLoading || !sourceVersions.length}><SelectTrigger id="board-source-version"><SelectValue placeholder={sourceLoading ? "正在读取版本…" : "选择保存版本"} /></SelectTrigger><SelectContent position="popper"><SelectGroup>{sourceVersions.map((source, index) => <SelectItem key={source.id} value={source.id}>版本 {sourceVersions.length - index} · {new Date(source.created_at).toLocaleString("zh-CN")}</SelectItem>)}</SelectGroup></SelectContent></Select>{chosenSource && <FieldDescription>本版标题：{chosenSource.title}</FieldDescription>}{chosenSource && <details className="storyboard-source"><summary>查看所选剧本</summary><pre>{chosenSource.content}</pre></details>}</Field>
        {sourceError && <p className="storyboard-duration-error" role="alert">{sourceError}</p>}
        <Field><FieldLabel htmlFor="board-service">模型服务</FieldLabel><Select value={form.connection_id} onValueChange={(value) => change("connection_id", value)} disabled={working || !usable.length}><SelectTrigger id="board-service"><SelectValue placeholder="选择测试通过的服务" /></SelectTrigger><SelectContent position="popper"><SelectGroup>{usable.map((service) => <SelectItem key={service.id} value={service.id}>{service.name} · {service.model}</SelectItem>)}</SelectGroup></SelectContent></Select><FieldDescription><a href="/connections">{usable.length ? "管理服务与模型" : "先添加并测试模型服务"}</a></FieldDescription></Field>
        <Field><FieldLabel htmlFor="board-style">画面风格与要求</FieldLabel><Textarea id="board-style" required rows={3} maxLength={500} value={form.style} onChange={(event) => change("style", event.target.value)} /></Field>
        <Field><FieldLabel htmlFor="board-shot-count">计划镜头数</FieldLabel><Input id="board-shot-count" type="number" required min={1} max={24} step={1} value={form.shot_count} onChange={(event) => change("shot_count", event.target.value)} /><FieldDescription>总时长沿用来源剧本，生成 1–24 个镜头。</FieldDescription></Field>
        <FieldGroup className="script-price-fields"><Field><FieldLabel htmlFor="board-input-price">输入单价</FieldLabel><Input id="board-input-price" required inputMode="decimal" value={form.input_price} onChange={(event) => change("input_price", event.target.value)} placeholder="供应商价格" /></Field><Field><FieldLabel htmlFor="board-output-price">输出单价</FieldLabel><Input id="board-output-price" required inputMode="decimal" value={form.output_price} onChange={(event) => change("output_price", event.target.value)} placeholder="供应商价格" /></Field></FieldGroup><p className="script-field-note">单位：元 / 百万 token。请填写明确价格，免费本地模型可填 0；实际费用以供应商账单为准。</p>
        <details className="script-token-settings"><summary>生成长度设置</summary><Field><FieldLabel htmlFor="board-tokens">最大生成量（token）</FieldLabel><Input id="board-tokens" type="number" min={512} max={8192} step={1} value={form.max_tokens} onChange={(event) => change("max_tokens", event.target.value)} /><FieldDescription>默认 4096。镜头较多时可调高至 8192，输出不完整不会自动重试。</FieldDescription></Field></details>
      </FieldGroup></fieldset></form>}
    </CardContent><CardFooter><Button form="storyboard-brief-form" type="submit" disabled={loading || working || dirty || sourceLoading || !chosenSource || !form.connection_id || (active?.state === "quoted" && !dirtyQuote)}><Sparkles data-icon="inline-start" aria-hidden="true" />{busy === "quote" ? "正在获取…" : active ? "获取新报价" : "获取分镜报价"}</Button></CardFooter></Card>
      <section className="script-history" aria-label="分镜制作记录"><div className="service-section-heading"><div><h2>制作记录</h2><p>当前项目最近 50 次分镜制作</p></div><History aria-hidden="true" /></div>{listLoading && <p role="status" className="script-field-note">正在读取记录…</p>}{listError && <p role="alert">{listError}<Button variant="ghost" onClick={() => setRefresh((old) => old + 1)}>重新读取</Button></p>}{!listLoading && !jobs.length && !listError && <p className="script-field-note">获取报价后，分镜记录会保存在这里。</p>}{jobs.map((job) => <Button key={job.id} variant={job.id === active?.id ? "secondary" : "ghost"} className="script-history-item" disabled={working || dirty} onClick={() => open(job.id)}><span><strong>{job.title || job.source.title}</strong><small>{new Date(job.created_at).toLocaleString("zh-CN")}</small></span><Badge variant={job.current_version_id ? "success" : "secondary"}>{job.current_version_id ? "已存项目" : scriptStateLabels[job.state]}</Badge></Button>)}</section>
    </div><div className="script-manuscript-column">
      {active && <Card className="script-quote" role="region" aria-label="分镜生成报价" id="storyboard-quote"><CardHeader><div className="script-quote-heading"><div><p className="eyebrow">02 / 费用确认</p><CardTitle>{active.service_name}</CardTitle></div><Badge variant={active.state === "ready" ? "success" : active.state === "failed" || active.state === "uncertain" ? "destructive" : "pending"}>{scriptStateLabels[active.state]}</Badge></div><CardDescription>{active.model} · 本轮计划 {active.settings.shot_count} 镜 · {active.settings.duration_seconds} 秒</CardDescription></CardHeader><CardContent><p className="storyboard-source-caption">来源：{active.source.title} · {new Date(active.source.created_at).toLocaleString("zh-CN")}</p><details className="storyboard-source"><summary>查看本轮剧本快照</summary><pre>{active.source.content}</pre></details><dl className="script-quote-lines"><div><dt>预计输入 {active.input_budget} token · 最多输出 {active.settings.max_tokens} token</dt><dd>≈{money(active.estimated_cents)}</dd></div>{active.prompt_tokens != null && <div><dt>报告用量：输入 {active.prompt_tokens} / 输出 {active.completion_tokens}</dt><dd>≈{money(active.usage_estimated_cents || 0)}</dd></div>}</dl><p className="script-field-note">确认后会把这版剧本和风格发送给所选模型，仅读取模型返回的文本分镜，不生成图片或视频。费用按填写单价估算，以账单为准。</p>{active.error && <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{scriptStateLabels[active.state]}</AlertTitle><AlertDescription>{active.error}</AlertDescription></Alert>}{active.approved_at && active.state !== "generating" && active.prompt_tokens == null && <p className="script-field-note">本轮用量未确认，请核对供应商账单，费用不按零元处理。</p>}{active.state === "quoted" && dirtyQuote && <p className="script-field-note">来源、风格或费用设置已修改，请重新报价。</p>}</CardContent>{active.state === "quoted" && <CardFooter><Button disabled={working || dirtyQuote} onClick={generate}><Sparkles data-icon="inline-start" aria-hidden="true" />确认费用并拆解</Button></CardFooter>}</Card>}
      <Card className="script-manuscript" role="region" aria-label="分镜编辑"><CardHeader><div className="script-quote-heading"><div><p className="eyebrow">03 / 逐镜审阅</p><CardTitle>为每个画面找到位置</CardTitle></div><Clapperboard aria-hidden="true" /></div><CardDescription>修改画面、时长和提示词，保存后供后续镜头制作使用。</CardDescription></CardHeader><CardContent>{active?.state === "ready" && board ? <FieldGroup>
        <Field><FieldLabel htmlFor="board-version">查看分镜版本</FieldLabel><Select value={selectedVersion} onValueChange={version} disabled={working || dirty}><SelectTrigger id="board-version"><SelectValue /></SelectTrigger><SelectContent position="popper"><SelectGroup><SelectItem value="original">AI 分镜原稿</SelectItem>{versions.map((entry, index) => <SelectItem key={entry.id} value={entry.id}>版本 {versions.length - index} · {new Date(entry.created_at).toLocaleString("zh-CN")}</SelectItem>)}</SelectGroup></SelectContent></Select></Field>
        <Field><FieldLabel htmlFor="board-title">分镜标题</FieldLabel><Input id="board-title" maxLength={120} value={board.title} disabled={working} onChange={(event) => setBoard({ ...board, title: event.target.value })} /></Field>
        <StoryboardShotEditor key={active.id + selectedVersion} board={board} targetDuration={active.settings.duration_seconds} disabled={working} onChange={setBoard} />
        <div className="script-save-state"><span>{dirty ? "有未保存的修改" : active.current_version_id ? "已保存到项目" : "尚未保存到项目"}</span>{dirty && <Button variant="ghost" disabled={working} onClick={() => { version(selectedVersion); requestAnimationFrame(() => document.getElementById("board-title")?.focus({ preventScroll: true })); }}>放弃本次修改</Button>}</div>
      </FieldGroup> : <Empty className="script-document-empty"><EmptyHeader><EmptyMedia variant="icon">{active?.state === "generating" ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <Clapperboard aria-hidden="true" />}</EmptyMedia><EmptyTitle>{active?.state === "generating" ? "正在规划镜头" : "让剧本拥有画面"}</EmptyTitle><EmptyDescription>{active?.state === "generating" ? "生成记录已保留。刷新可继续查看，平台不会重复提交。" : "先选一版已保存的剧本，分镜将把故事拆成具体镜头、台词和生成提示词。"}</EmptyDescription></EmptyHeader></Empty>}</CardContent>{active?.state === "ready" && board && <CardFooter className="script-editor-actions"><Button disabled={working || !board.title.trim() || !validDuration || (!dirty && selectedVersion === active.current_version_id)} onClick={save}><Save data-icon="inline-start" aria-hidden="true" />{busy === "save" ? "正在保存…" : active.current_version_id ? "保存为新版本" : "保存分镜到项目"}</Button>{selectedVersion !== "original" && !dirty && <><Button asChild variant="outline"><a href={"/api/storyboards/" + active.id + "/download?version=" + selectedVersion}><Download data-icon="inline-start" aria-hidden="true" />下载 JSON</a></Button><Button asChild variant="outline"><a href={"/api/storyboards/" + active.id + "/download?format=csv&version=" + selectedVersion}>下载 CSV</a></Button><Button asChild variant="outline"><a href={"/voices?board=" + active.id + "&version=" + selectedVersion}>制作配音</a></Button><Button asChild variant="outline"><a href={"/shots?board="+active.id+"&version="+selectedVersion}>生成视频镜头</a></Button><Button asChild variant="outline"><a href={"/shots/batches?board="+active.id+"&version="+selectedVersion}>整组生成镜头</a></Button><Button asChild variant="outline"><a href={"/assemble?board="+active.id+"&version="+selectedVersion}>自动组装成片</a></Button></>}<Button asChild variant="ghost"><a href={"/scripts?script=" + active.source.script_id + "&version=" + active.source.version_id}>查看来源剧本</a></Button><Button asChild variant="ghost"><a href={"/projects/" + active.project_id}>查看所属项目</a></Button></CardFooter>}</Card>
    </div></div>
  </main>;
}
