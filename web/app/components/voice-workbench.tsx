"use client";
import { AppCheckbox } from "@/app/components/form-controls";
import {CanvasOriginNotice,canvasOriginPayload,canvasWorkbenchAddress} from "./canvas-origin";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { CircleAlert, Headphones, LoaderCircle, Mic, Save, Sparkles } from "lucide-react";
import type { ServiceConnection } from "../../lib/connection-types";
import type { ProjectOption } from "../../lib/project-types";
import type { ScriptVersion } from "../../lib/script-types";
import type { StoryboardContent, StoryboardJob } from "../../lib/storyboard-types";
import { voiceRoleLabels, voiceStateLabels, type VoiceBatch, type VoiceJob, type VoiceRole } from "../../lib/voice-types";
import { scriptApi } from "./script-workbench";
import { money } from "./billing";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "./ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "./ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { Textarea } from "./ui/textarea";

type Form = { project_id: string; connection_id: string; source_board_id: string; source_version_id: string; voice: string; speed: string; price: string };
type Line = { shot_number: number; role: VoiceRole; text: string; voice: string; speed: string; enabled: boolean; parent_voice_id?: string | null };
type BoardDetail = { storyboard: StoryboardJob; versions: ScriptVersion[] };
const initial: Form = { project_id: "", connection_id: "", source_board_id: "", source_version_id: "", voice: "", speed: "1", price: "" };
const lane = (line: { shot_number: number; role: VoiceRole }) => line.shot_number + ":" + line.role;
const key = () => crypto.randomUUID().replaceAll("-", "");
const post = (body?: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });

export function VoiceWorkbench() {
  const [form, setForm] = useState<Form>(initial); const [lines, setLines] = useState<Line[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]); const [services, setServices] = useState<ServiceConnection[]>([]);
  const [boards, setBoards] = useState<StoryboardJob[]>([]); const [versions, setVersions] = useState<ScriptVersion[]>([]);
  const [voices, setVoices] = useState<VoiceJob[]>([]); const [batch, setBatch] = useState<VoiceBatch | null>(null);
  const [loading, setLoading] = useState(true); const [sourceLoading, setSourceLoading] = useState(false);
  const [resourceError, setResourceError] = useState(""); const [sourceError, setSourceError] = useState("");
  const [error, setError] = useState(""); const [notice, setNotice] = useState(""); const [busy, setBusy] = useState("");
  const [reload, setReload] = useState(0); const [refresh, setRefresh] = useState(0); const [quoted, setQuoted] = useState("");
  const initialized = useRef(false); const lineSource = useRef(""); const quoteKey = useRef<{ fingerprint: string; key: string } | null>(null);
  const selected = versions.find((version) => version.id === form.source_version_id);
  const usable = services.filter((service) => service.enabled && service.check_status === "ok");
  const active = !!batch?.jobs.some((job) => ["queued", "generating"].includes(job.state));
  const working = !!busy || active;
  const fingerprint = JSON.stringify({ form, lines });
  const dirty = quoted !== fingerprint;

  function accept(value: VoiceBatch, inputs = false) {
    setBatch(value);
    if (inputs) {
      const first = value.jobs[0];
      const values: Form = { project_id: value.project_id, source_board_id: value.source_board_id, source_version_id: value.source_version_id, connection_id: first.connection_id,
        voice: first.settings.voice, speed: String(first.settings.speed), price: (first.settings.price_cents_per_million_characters / 100).toFixed(2) };
      const textLines = value.jobs.map((job) => ({ shot_number: job.source.shot_number, role: job.source.role, text: job.settings.text,
        voice: job.settings.voice === values.voice ? "" : job.settings.voice, speed: String(job.settings.speed) === values.speed ? "" : String(job.settings.speed), enabled: true, parent_voice_id: job.settings.parent_voice_id }));
      lineSource.current = value.source_board_id + ":" + value.source_version_id; setForm(values); setLines(textLines); setQuoted(JSON.stringify({ form: values, lines: textLines }));
    }
  }
  function extract(version = selected) {
    if (!version) return;
    const board = JSON.parse(version.content) as StoryboardContent;
    const next: Line[] = board.shots.flatMap((shot) => (["narration", "dialogue"] as const).filter((role) => shot[role].trim()).map((role) => ({ shot_number: shot.number, role, text: shot[role], voice: "", speed: "", enabled: true })));
    setLines(next); setBatch(null); setQuoted(""); lineSource.current = form.source_board_id + ":" + version.id;
  }
  function change(name: keyof Form, value: string) {
    if (name === "project_id" || name === "source_board_id" || name === "source_version_id") { setBatch(null); setLines([]); lineSource.current = ""; }
    setForm((old) => ({ ...old, [name]: value, ...(name === "project_id" ? { source_board_id: "", source_version_id: "" } : name === "source_board_id" ? { source_version_id: "" } : {}) }));
  }
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setResourceError("");
    Promise.all([scriptApi<{ projects: ProjectOption[] }>("/api/projects?choices=1&kind=video", { signal: controller.signal }), scriptApi<{ connections: ServiceConnection[] }>("/api/connections?kind=api_key", { signal: controller.signal })])
      .then(async ([available, connections]) => {
        if (controller.signal.aborted) return; setProjects(available.projects); setServices(connections.connections); if (initialized.current) return;
        const query = new URLSearchParams(window.location.search); let batchId = query.get("batch");
        if (query.get("voice")) { const detail = await scriptApi<{ voice: VoiceJob }>("/api/voices/" + query.get("voice"), { signal: controller.signal }); batchId = detail.voice.settings.batch_id || null; }
        if (batchId) { const detail = await scriptApi<{ batch: VoiceBatch }>("/api/voice-batches/" + batchId, { signal: controller.signal }); if (!controller.signal.aborted) accept(detail.batch, true); }
        else {
          const source = query.get("board") ? await scriptApi<BoardDetail>("/api/storyboards/" + query.get("board"), { signal: controller.signal }) : null;
          if (query.get("version") && !source?.versions.some((version) => version.id === query.get("version"))) throw new Error("指定的分镜版本不存在，请重新选择。");
          if (!controller.signal.aborted) setForm((old) => ({ ...old, project_id: source?.storyboard.project_id || (available.projects.some((project) => project.id === query.get("project")) ? query.get("project")! : available.projects[0]?.id || ""),
            source_board_id: source?.storyboard.id || "", source_version_id: query.get("version") || source?.versions[0]?.id || "", connection_id: connections.connections.find((service) => service.enabled && service.check_status === "ok")?.id || "" }));
        }
        initialized.current = true;
      }).catch((failure: Error) => { if (!controller.signal.aborted) setResourceError(failure.message); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [reload]);

  useEffect(() => {
    if (loading || !form.project_id) return; const controller = new AbortController(); setSourceError("");
    scriptApi<{ storyboards: StoryboardJob[] }>("/api/storyboards?project=" + form.project_id, { signal: controller.signal }).then(async (data) => {
      const saved = data.storyboards.filter((job) => job.current_version_id);
      if (form.source_board_id && !saved.some((job) => job.id === form.source_board_id)) { const detail = await scriptApi<BoardDetail>("/api/storyboards/" + form.source_board_id, { signal: controller.signal }); if (detail.storyboard.project_id !== form.project_id || !detail.versions.length) throw new Error("分镜尚未保存或不属于当前项目。"); saved.unshift(detail.storyboard); }
      if (controller.signal.aborted) return; setBoards(saved); if (!form.source_board_id && saved.length) setForm((old) => ({ ...old, source_board_id: saved[0].id, source_version_id: "" }));
    }).catch((failure: Error) => { if (!controller.signal.aborted) setSourceError(failure.message); }); return () => controller.abort();
  }, [loading, form.project_id, form.source_board_id, reload]);

  useEffect(() => {
    setVersions([]); if (loading || !form.source_board_id) return; const controller = new AbortController(); setSourceLoading(true); setSourceError("");
    scriptApi<BoardDetail>("/api/storyboards/" + form.source_board_id, { signal: controller.signal }).then((data) => {
      if (controller.signal.aborted) return; if (data.storyboard.project_id !== form.project_id) throw new Error("分镜与当前项目不匹配。"); setVersions(data.versions); setForm((old) => ({ ...old, source_version_id: old.source_version_id || data.versions[0]?.id || "" }));
    }).catch((failure: Error) => { if (!controller.signal.aborted) setSourceError(failure.message); }).finally(() => { if (!controller.signal.aborted) setSourceLoading(false); }); return () => controller.abort();
  }, [loading, form.project_id, form.source_board_id, reload]);
  useEffect(() => { if (selected && lineSource.current !== form.source_board_id + ":" + selected.id) extract(selected); }, [selected, form.source_board_id]);

  useEffect(() => {
    if (loading || !form.source_version_id) return; const controller = new AbortController();
    scriptApi<{ voices: VoiceJob[] }>("/api/voices?" + new URLSearchParams({ project: form.project_id, board: form.source_board_id, version: form.source_version_id }), { signal: controller.signal }).then((data) => { if (!controller.signal.aborted) setVoices(data.voices); }).catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message); }); return () => controller.abort();
  }, [loading, form.project_id, form.source_board_id, form.source_version_id, refresh]);
  useEffect(() => {
    if (!batch || !active) return; const controller = new AbortController(); const timer = setInterval(() => {
      scriptApi<{ batch: VoiceBatch }>("/api/voice-batches/" + batch.id, { signal: controller.signal }).then((data) => { if (!controller.signal.aborted) { accept(data.batch); setRefresh((old) => old + 1); } }).catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message); });
    }, 1500); return () => { clearInterval(timer); controller.abort(); };
  }, [batch?.id, active]);

  async function quote(single?: Line, parent?: VoiceJob) {
    setBusy("quote"); setError(""); setNotice("");
    try {
      if (!form.voice.trim()) throw new Error("请填写语音服务提供的音色 ID。");
      if (!/^\d+(\.\d{1,2})?$/.test(form.price)) throw new Error("请明确填写每百万字符单价，免费本地服务可填 0。");
      const chosen = single ? [{ ...single, enabled: true, parent_voice_id: parent?.id || single.parent_voice_id }] : lines.filter((line) => line.enabled);
      if (!chosen.length) throw new Error("请至少选择一条配音文字。");
      const requestFingerprint = JSON.stringify({ form, chosen }); if (quoteKey.current?.fingerprint !== requestFingerprint) quoteKey.current = { fingerprint: requestFingerprint, key: key() };
      const data = await scriptApi<{ batch: VoiceBatch }>("/api/voice-batches", post({ ...canvasOriginPayload(), project_id: form.project_id, connection_id: form.connection_id, source_board_id: form.source_board_id, source_version_id: form.source_version_id, voice: form.voice, speed: Number(form.speed), price_cents_per_million_characters: Math.round(Number(form.price) * 100), request_key: quoteKey.current!.key,
        lines: chosen.map((line) => ({ shot_number: line.shot_number, role: line.role, text: line.text, voice: line.voice || form.voice, speed: Number(line.speed || form.speed), parent_voice_id: line.parent_voice_id || null })) }));
      if (single) accept(data.batch, true); else { accept(data.batch); setQuoted(fingerprint); }
      quoteKey.current = null; window.history.replaceState(null,"",canvasWorkbenchAddress("/voices?batch=" + data.batch.id)); setRefresh((old) => old + 1);
      requestAnimationFrame(() => document.getElementById("voice-quote")?.scrollIntoView({ block: "nearest" }));
    } catch (failure) { setError((failure as Error).message); } finally { setBusy(""); }
  }
  async function action(action: "confirm" | "cancel") {
    if (!batch) return; setBusy(action); setError(""); setNotice("");
    try { const data = await scriptApi<{ batch: VoiceBatch }>("/api/voice-batches/" + batch.id + "/" + action, post()); accept(data.batch); setNotice(action === "confirm" ? "费用已确认，后台将依次生成；关闭页面后仍会继续。" : "未开始的配音已取消，正在生成的条目会继续完成。"); setRefresh((old) => old + 1); }
    catch (failure) { setError((failure as Error).message); } finally { setBusy(""); }
  }
  async function publish(job: VoiceJob) {
    setBusy(job.id); setError(""); setNotice("");
    try { await scriptApi("/api/voices/" + job.id + "/publish", post()); if (batch) accept((await scriptApi<{ batch: VoiceBatch }>("/api/voice-batches/" + batch.id)).batch); setNotice(job.title + "已保存到素材库，并关联对应分镜。"); setRefresh((old) => old + 1); }
    catch (failure) { setError((failure as Error).message); } finally { setBusy(""); }
  }
  function updateLine(index: number, change: Partial<Line>) { setLines((old) => old.map((line, position) => position === index ? { ...line, ...change } : line)); }
  function audio(job: VoiceJob, history = false) { return job.state === "ready" && job.result ? <div className="voice-audio"><audio controls preload={history ? "none" : "metadata"} aria-label={job.title + "试听"} src={"/api/voices/" + job.id + "/audio"} /><p>{job.result.duration_seconds.toFixed(2)} 秒 · 镜头 {job.source.shot_duration} 秒 · AI 合成语音{job.result.duration_seconds > job.source.shot_duration + 0.1 ? " · 配音长于镜头，可调整语速或后续剪辑。" : ""}</p></div> : null; }

  return <main className="script-workspace voice-workspace" data-has-script={!!batch?.jobs.some((job) => job.state === "ready") || voices.some((job) => job.state === "ready")}>
    <div className="heading"><div><p className="eyebrow">工作室 / 声音制作</p><h1>AI 配音</h1><p className="subtitle">把分镜里的旁白与对白变成声音，逐条试听，再保存到素材库。</p></div><Button asChild variant="outline"><a href="/storyboards">查看分镜</a></Button></div>
    {resourceError && <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>创作资源读取失败</AlertTitle><AlertDescription>{resourceError}</AlertDescription><Button variant="outline" onClick={() => setReload((old) => old + 1)}>重新读取</Button></Alert>}
    {error && <Alert variant="destructive" className="script-feedback"><CircleAlert aria-hidden="true" /><AlertTitle>操作未完成</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
    <CanvasOriginNotice action="voice" jobIds={batch?.jobs.map(job=>job.id)||[]}/>
    {notice && <Alert role="status" className="script-feedback"><Save aria-hidden="true" /><AlertTitle>配音记录已更新</AlertTitle><AlertDescription>{notice}</AlertDescription></Alert>}
    <div className="script-layout"><Card className="script-brief"><CardHeader><p className="eyebrow">01 / 来源与声音</p><CardTitle>为故事选一个声音</CardTitle><CardDescription>先整理要朗读的文字，再确认本组生成费用。</CardDescription></CardHeader><CardContent><form id="voice-form" aria-label="配音制作参数" onSubmit={(event: FormEvent) => { event.preventDefault(); quote(); }}><fieldset disabled={working || loading}><FieldGroup>
      <Field><FieldLabel htmlFor="voice-project">所属项目</FieldLabel><Select value={form.project_id} disabled={working || loading || !projects.length} onValueChange={(value) => change("project_id", value)}><SelectTrigger id="voice-project"><SelectValue placeholder="选择视频或综合项目" /></SelectTrigger><SelectContent position="popper"><SelectGroup>{projects.map((project) => <SelectItem key={project.id} value={project.id}>{project.name}</SelectItem>)}</SelectGroup></SelectContent></Select>{!loading && !projects.length && <FieldDescription><a href="/projects">先创建制作项目</a></FieldDescription>}</Field>
      <Field><FieldLabel htmlFor="voice-board">来源分镜</FieldLabel><Select value={form.source_board_id} disabled={working || loading || !boards.length} onValueChange={(value) => change("source_board_id", value)}><SelectTrigger id="voice-board"><SelectValue placeholder="选择已保存的分镜" /></SelectTrigger><SelectContent position="popper"><SelectGroup>{boards.map((board) => <SelectItem key={board.id} value={board.id}>{board.title}</SelectItem>)}</SelectGroup></SelectContent></Select>{!loading && !boards.length && <FieldDescription><a href={"/storyboards?project=" + form.project_id}>先生成并保存一版分镜</a></FieldDescription>}</Field>
      <Field><FieldLabel htmlFor="voice-source-version">分镜版本</FieldLabel><Select value={form.source_version_id} disabled={working || sourceLoading || !versions.length} onValueChange={(value) => change("source_version_id", value)}><SelectTrigger id="voice-source-version"><SelectValue placeholder="选择保存版本" /></SelectTrigger><SelectContent position="popper"><SelectGroup>{versions.map((version, index) => <SelectItem key={version.id} value={version.id}>版本 {versions.length - index} · {new Date(version.created_at).toLocaleString("zh-CN")}</SelectItem>)}</SelectGroup></SelectContent></Select>{selected && <FieldDescription>本版标题：{selected.title}</FieldDescription>}</Field>
      {sourceError && <p className="storyboard-duration-error" role="alert">{sourceError}</p>}
      <Field><FieldLabel htmlFor="voice-service">语音模型服务</FieldLabel><Select value={form.connection_id} disabled={working || !usable.length} onValueChange={(value) => change("connection_id", value)}><SelectTrigger id="voice-service"><SelectValue placeholder="选择测试通过的语音模型" /></SelectTrigger><SelectContent position="popper"><SelectGroup>{usable.map((service) => <SelectItem key={service.id} value={service.id}>{service.name} · {service.model}</SelectItem>)}</SelectGroup></SelectContent></Select><FieldDescription><a href="/connections">{usable.length ? "管理模型服务" : "先添加并测试语音模型服务"}</a>。服务须支持 WAV 语音合成，文本模型不能代替语音模型。</FieldDescription></Field>
      <Field><FieldLabel htmlFor="voice-id">默认音色 ID</FieldLabel><Input id="voice-id" required maxLength={160} value={form.voice} onChange={(event) => change("voice", event.target.value)} placeholder="填写语音服务提供的音色 ID" /></Field>
      <FieldGroup className="script-price-fields"><Field><FieldLabel htmlFor="voice-speed">默认语速</FieldLabel><Input id="voice-speed" type="number" required min={0.25} max={4} step="any" value={form.speed} onChange={(event) => change("speed", event.target.value)} /></Field><Field><FieldLabel htmlFor="voice-price">每百万字符单价（元）</FieldLabel><Input id="voice-price" required inputMode="decimal" value={form.price} onChange={(event) => change("price", event.target.value)} placeholder="供应商字符单价" /></Field></FieldGroup>
      <p className="script-field-note">按所选文字字符数估算，免费本地服务可明确填 0。此口径适用于按字符计价的服务，按 token 或时长计费的服务暂不适用。</p>
    </FieldGroup></fieldset></form></CardContent><CardFooter><Button type="submit" form="voice-form" disabled={working || loading || sourceLoading || !selected || !form.connection_id || !lines.some((line) => line.enabled) || (!!batch && batch.jobs.every((job) => job.state === "quoted") && !dirty)}><Sparkles data-icon="inline-start" aria-hidden="true" />{busy === "quote" ? "正在获取…" : "获取所选配音报价"}</Button></CardFooter></Card>
    <div className="script-manuscript-column">
      {batch && <Card className="script-quote" role="region" aria-label="配音生成报价" id="voice-quote"><CardHeader><div className="script-quote-heading"><div><p className="eyebrow">02 / 费用确认</p><CardTitle>本组 {batch.jobs.length} 条配音</CardTitle></div><Badge variant={active ? "pending" : "secondary"}>{active ? "后台制作中" : batch.jobs.every((job) => job.state === "quoted") ? "待确认" : "已记录"}</Badge></div><CardDescription>来源：{batch.jobs[0].source.title} · {new Date(batch.jobs[0].source.created_at).toLocaleString("zh-CN")}</CardDescription></CardHeader><CardContent><dl className="script-quote-lines"><div><dt>合计 {batch.jobs.reduce((sum, job) => sum + job.settings.characters, 0)} 字符 · 本组预估</dt><dd>≈{money(batch.estimated_cents)}</dd></div></dl><p className="script-field-note">确认后仅发送所选文字、音色与语速，后台依次处理；关闭页面后仍会继续。中断或失败不会自动重发，实际费用以供应商账单为准。</p>{dirty && batch.jobs.every((job) => job.state === "quoted") && <p className="storyboard-duration-error">参数或文字已修改，请重新获取报价。</p>}</CardContent><CardFooter className="script-editor-actions">{batch.jobs.every((job) => job.state === "quoted") && <Button disabled={working || dirty} onClick={() => action("confirm")}><Mic data-icon="inline-start" aria-hidden="true" />确认费用并生成本组</Button>}{batch.jobs.some((job) => ["quoted", "queued"].includes(job.state)) && <Button variant="outline" disabled={!!busy} onClick={() => action("cancel")}>取消未开始条目</Button>}<Button asChild variant="ghost"><a href={"/projects/" + batch.project_id}>查看项目与账本</a></Button></CardFooter></Card>}
      <Card className="script-manuscript" role="region" aria-label="配音台词与试听"><CardHeader><div className="script-quote-heading"><div><p className="eyebrow">03 / 台词与试听</p><CardTitle>让每句话被听见</CardTitle></div><Headphones aria-hidden="true" /></div><CardDescription>旁白和对白分开制作。对白若包含角色名，可先整理成实际朗读的文字。</CardDescription></CardHeader><CardContent>
        {selected && <><p className="storyboard-source-caption">来源：{selected.title} · {new Date(selected.created_at).toLocaleString("zh-CN")}</p><div className="voice-list-toolbar"><span>{lines.length} 条文字 · 已选 {lines.filter((line) => line.enabled).length} 条</span><Button variant="ghost" disabled={working} onClick={() => extract()}>重新提取整版台词</Button></div></>}
        {!lines.length && <Empty><EmptyHeader><EmptyMedia variant="icon"><Mic aria-hidden="true" /></EmptyMedia><EmptyTitle>{loading || sourceLoading ? "正在读取分镜" : selected ? "本版没有可配音台词" : "先选一版已保存的分镜"}</EmptyTitle><EmptyDescription>将按镜头提取非空旁白和对白；无台词的镜头无需生成配音。</EmptyDescription></EmptyHeader></Empty>}
        <div className="voice-line-list">{lines.map((line, index) => {
          const current = batch?.jobs.find((job) => lane(job.source) === lane(line)) || voices.find((job) => lane(job.source) === lane(line));
          const previous = voices.filter((job) => lane(job.source) === lane(line) && job.id !== current?.id);
          return <article className="voice-line" key={lane(line)} aria-label={"镜头 " + line.shot_number + " " + voiceRoleLabels[line.role]}><div className="voice-line-heading"><label className="voice-selection"><AppCheckbox checked={line.enabled} disabled={working} onChange={(event) => updateLine(index, { enabled: event.target.checked })} />镜头 {line.shot_number} · {voiceRoleLabels[line.role]}</label>{current && <Badge variant={current.state === "ready" ? "success" : current.state === "failed" || current.state === "uncertain" ? "destructive" : "secondary"}>{current.published_asset_id ? "已存素材库" : voiceStateLabels[current.state]}</Badge>}</div>
            <Field><FieldLabel htmlFor={"voice-text-" + index}>朗读文字</FieldLabel><Textarea id={"voice-text-" + index} rows={2} maxLength={1000} disabled={working} value={line.text} onChange={(event) => updateLine(index, { text: event.target.value })} /><FieldDescription>{[...line.text].length} 字符</FieldDescription></Field>
            <details className="voice-override"><summary>本条音色与语速</summary><FieldGroup className="script-paired-fields"><Field><FieldLabel htmlFor={"voice-override-" + index}>本条音色（留空沿用默认）</FieldLabel><Input id={"voice-override-" + index} maxLength={160} disabled={working} value={line.voice} onChange={(event) => updateLine(index, { voice: event.target.value })} placeholder={form.voice || "默认音色"} /></Field><Field><FieldLabel htmlFor={"speed-override-" + index}>本条语速（留空沿用默认）</FieldLabel><Input id={"speed-override-" + index} type="number" min={0.25} max={4} step="any" disabled={working} value={line.speed} onChange={(event) => updateLine(index, { speed: event.target.value })} placeholder={form.speed} /></Field></FieldGroup></details>
            {current?.error && <p role="alert" className="storyboard-duration-error">{current.error}</p>}{current && audio(current)}
            <div className="script-editor-actions">{current?.state === "ready" && !current.published_asset_id && <Button variant="outline" disabled={!!busy} onClick={() => publish(current)}><Save data-icon="inline-start" aria-hidden="true" />保存到素材库</Button>}{current?.published_asset_id && <Button asChild variant="outline"><a href={"/assets?asset=" + current.published_asset_id}>查看音频素材</a></Button>}{current?.state === "ready" && <Button asChild variant="ghost"><a href={"/api/voices/" + current.id + "/audio?download=1"}>下载 WAV</a></Button>}<Button variant="ghost" disabled={working || !form.connection_id || !line.text.trim()} onClick={() => quote(line, current)}>{current ? "重做本条" : "仅制作本条"}</Button></div>
            {previous.length > 0 && <details className="voice-history"><summary>历史配音 · {previous.length} 条</summary>{previous.map((job) => <div key={job.id} className="voice-history-item"><p>{new Date(job.created_at).toLocaleString("zh-CN")} · {job.settings.voice} · {job.settings.speed} 倍速 · {voiceStateLabels[job.state]}</p>{audio(job, true)}{job.state === "ready" && !job.published_asset_id && <Button variant="ghost" disabled={!!busy} onClick={() => publish(job)}>保存这一版到素材库</Button>}{job.published_asset_id && <a href={"/assets?asset=" + job.published_asset_id}>查看这一版素材</a>}{job.settings.batch_id && <Button variant="ghost" disabled={working} onClick={async () => { try { const data = await scriptApi<{ batch: VoiceBatch }>("/api/voice-batches/" + job.settings.batch_id); accept(data.batch, true); window.history.replaceState(null,"",canvasWorkbenchAddress("/voices?batch=" + data.batch.id)); } catch (failure) { setError((failure as Error).message); } }}>查看本组记录</Button>}</div>)}</details>}
          </article>;
        })}</div>
      </CardContent></Card>
    </div></div>
  </main>;
}
