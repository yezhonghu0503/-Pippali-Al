"use client";
import { AppSelect } from "@/app/components/form-controls";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { AcceptanceData, DeliveryFeedback, DeliveryManifest, DeliveryOption, DeliverySnapshot, ProjectDelivery } from "../../lib/delivery-types";
import { fileSize } from "./asset-picker";
import { DeliveryAcceptance, reviewLabels } from "./delivery-acceptance";
type History = { deliveries: ProjectDelivery[]; next_cursor: string | null };
type Options = { tasks: DeliveryOption[]; next_cursor: string | null };
type Selected = { run_id: string; revision: string; source_name: string };
const states = { queued: "排队中", building: "正在打包", ready: "可下载", failed: "打包失败" };
async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: "no-store" }); const data = await response.json();
  if (!response.ok) throw new Error(data.error || "交付操作失败"); return data;
}
function DeliveryDetails({ delivery, path }: { delivery: ProjectDelivery; path: string }) {
  const [open, setOpen] = useState(false); const [details, setDetails] = useState<{ snapshot: DeliverySnapshot; manifest: DeliveryManifest | null } | null>(null); const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return; const controller = new AbortController(); setError("");
    api<{ snapshot: DeliverySnapshot; manifest: DeliveryManifest | null }>(path, { signal: controller.signal }).then((data) => { if (!controller.signal.aborted) setDetails(data); })
      .catch((err: Error) => { if (!controller.signal.aborted) setError(err.message); }); return () => controller.abort();
  }, [open, path, delivery.state]);
  return <details className="delivery-details" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}><summary>查看交付快照</summary>
    {details && <div><p>项目名称 · {details.snapshot.project.name}</p><p className="delivery-notes">项目说明 · {details.snapshot.project.description || "未填写"}</p>
      <p className="delivery-notes">交付说明 · {details.snapshot.notes || "未填写"}</p>{details.snapshot.parent_delivery && <p>上一份交付 · {details.snapshot.parent_delivery.name} · 生成时{reviewLabels[details.snapshot.parent_delivery.review_state]}</p>}<ul>{details.snapshot.items.map((item) => <li key={item.run_id}>
        <a href={(item.workflow_kind === "video" ? "/video" : "/") + "?run=" + item.run_id + "&version=" + item.revision}>{item.source_name}</a>
        <span>{item.workflow_kind === "video" ? "视频成片" : "游戏动作帧"} · {item.result.duration.toFixed(2)} 秒 · 版本 {item.revision.slice(0,8)}</span>
      </li>)}</ul>{details.manifest && <p>包含 {details.manifest.files.length} 个成品和说明文件，清单附有文件大小和校验值。</p>}</div>}
    {!details && !error && open && <p>正在载入快照…</p>}{error && <p className="error" role="alert">{error}</p>}
  </details>;
}
export function ProjectDeliveries({ projectId, refreshKey }: { projectId: string; refreshKey: string }) {
  const base = "/api/projects/" + projectId;
  const [options, setOptions] = useState<DeliveryOption[]>([]); const [optionCursor, setOptionCursor] = useState<string | null>(null);
  const [records, setRecords] = useState<ProjectDelivery[]>([]); const [recordCursor, setRecordCursor] = useState<string | null>(null);
  const [selected, setSelected] = useState<Selected[]>([]); const [name, setName] = useState("项目交付"); const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false); const [optionsBusy, setOptionsBusy] = useState(true); const [recordsBusy, setRecordsBusy] = useState(true); const [retrying, setRetrying] = useState("");
  const [error, setError] = useState(""); const [message, setMessage] = useState(""); const [reload, setReload] = useState(0);
  const [parent, setParent] = useState<{delivery:ProjectDelivery;feedback:DeliveryFeedback[]}|null>(null);
  const optionRequest = useRef<AbortController | null>(null); const recordRequest = useRef<AbortController | null>(null);
  const submission = useRef<{ key: string; signature: string } | null>(null);
  useEffect(() => {
    const controller = new AbortController(); optionRequest.current = controller; setOptionsBusy(true);
    api<Options>(base + "/delivery-options", { signal: controller.signal }).then((data) => { if (!controller.signal.aborted) { setOptions(data.tasks); setOptionCursor(data.next_cursor); } })
      .catch((err: Error) => { if (!controller.signal.aborted) setError(err.message); }).finally(() => { if (!controller.signal.aborted) setOptionsBusy(false); }); return () => controller.abort();
  }, [base, refreshKey]);
  useEffect(() => {
    const controller = new AbortController(); recordRequest.current = controller; setRecordsBusy(true);
    api<History>(base + "/deliveries", { signal: controller.signal }).then(async (data) => {
      let rows=data.deliveries;const focused=new URLSearchParams(window.location.search).get("delivery");
      if(focused&&!rows.some(item=>item.id===focused)){try{const value=await api<{delivery:ProjectDelivery}>(base+"/deliveries/"+focused+"?summary=1",{signal:controller.signal});rows=[value.delivery,...rows];}catch(err){if(!controller.signal.aborted)setError((err as Error).message);}}
      if (!controller.signal.aborted) { setRecords(rows); setRecordCursor(data.next_cursor); }
    })
      .catch((err: Error) => { if (!controller.signal.aborted) setError(err.message); }).finally(() => { if (!controller.signal.aborted) setRecordsBusy(false); }); return () => controller.abort();
  }, [base, reload]);
  const activeIds = records.filter((record) => record.state === "queued" || record.state === "building").map((record) => record.id).join(",");
  useEffect(() => {
    if (!activeIds) return; const controller = new AbortController(); let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try { const updates = await Promise.all(activeIds.split(",").map((id) => api<{ delivery: ProjectDelivery }>(base + "/deliveries/" + id + "?summary=1", { signal: controller.signal })));
        if (!controller.signal.aborted) setRecords((old) => old.map((record) => updates.find((update) => update.delivery.id === record.id)?.delivery || record));
      } catch (err) { if (!controller.signal.aborted) setError((err as Error).message); }
      if (!controller.signal.aborted) timer = setTimeout(poll,1000);
    }
    timer = setTimeout(poll,500); return () => { controller.abort(); clearTimeout(timer); };
  }, [activeIds,base]);
  async function moreOptions() {
    const signal = optionRequest.current?.signal; setOptionsBusy(true);
    try { const data = await api<Options>(base + "/delivery-options?before=" + optionCursor, { signal }); if (!signal?.aborted) { setOptions((old) => [...old, ...data.tasks]); setOptionCursor(data.next_cursor); } }
    catch (err) { if (!signal?.aborted) setError((err as Error).message); } finally { if (!signal?.aborted) setOptionsBusy(false); }
  }
  async function moreRecords() {
    const signal = recordRequest.current?.signal; setRecordsBusy(true);
    try { const data = await api<History>(base + "/deliveries?before=" + recordCursor, { signal }); if (!signal?.aborted) { setRecords((old) => [...new Map([...old, ...data.deliveries].map(item=>[item.id,item])).values()]); setRecordCursor(data.next_cursor); } }
    catch (err) { if (!signal?.aborted) setError((err as Error).message); } finally { if (!signal?.aborted) setRecordsBusy(false); }
  }
  function choose(task: DeliveryOption, revision: string) { setSelected((old) => [...old.filter((item) => item.run_id !== task.id), ...(revision ? [{ run_id: task.id, revision, source_name: task.source_name }] : [])]); setMessage(""); }
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setMessage("");
    try {
      const items = selected.map(({ run_id,revision }) => ({ run_id,revision })).sort((a,b) => a.run_id.localeCompare(b.run_id));
      const values = { name: name.trim(), notes: notes.trim(), items, ...(parent ? {parent_delivery_id:parent.delivery.id,parent_review_version:parent.delivery.review_version} : {}) }; const signature = JSON.stringify(values);
      if (!submission.current || submission.current.signature !== signature) submission.current = { signature, key: crypto.randomUUID().replaceAll("-","") };
      const data = await api<{ delivery: ProjectDelivery }>(base + "/deliveries", { method: "POST", headers: { "Content-Type":"application/json" }, body: JSON.stringify({ ...values, request_key: submission.current.key }) });
      setMessage(data.delivery.state === "ready" ? "这次交付已经完成，可在交付记录中下载。" : "已提交本地打包，可在交付记录中查看进度。"); setReload((n) => n + 1);
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  async function retry(record: ProjectDelivery) {
    setRetrying(record.id); setError("");
    try { const data = await api<{ delivery: ProjectDelivery }>(base + "/deliveries/" + record.id + "/retry", { method:"POST" }); setRecords((old) => old.map((item) => item.id === record.id ? data.delivery : item)); }
    catch (err) { setError((err as Error).message); } finally { setRetrying(""); }
  }
  async function loadParent(id:string,inherit=false) {
    setBusy(true);setError("");setMessage("");try {
      const data=await api<AcceptanceData>(base+"/deliveries/"+id+"/acceptance");if(data.delivery.state!=="ready")throw new Error("上一份交付尚未完成");
      const feedback=data.delivery.review_state==="changes_requested" ? data.reviews.find(review=>review.version===data.delivery.review_version)?.feedback||[] : [];
      setParent({delivery:data.delivery,feedback});
      if(inherit){setSelected(data.items.map(item=>({run_id:item.run_id,source_name:item.source_name,revision:feedback.some(value=>value.run_id===item.run_id)?options.find(task=>task.id===item.run_id)?.versions[0]?.revision||item.revision:item.revision})));setName(data.delivery.name.slice(0,60)+" · 修订交付");setNotes("根据《"+data.delivery.name+"》的修改意见重新交付。");document.getElementById("project-deliveries")?.scrollIntoView({block:"start"});}
    }catch(err){setError((err as Error).message);}finally{setBusy(false);}
  }
  const parentStale=parent&&records.some(item=>item.id===parent.delivery.id&&item.review_version!==parent.delivery.review_version);
  const unresolved=parent?.feedback.filter(item=>!selected.some(value=>value.run_id===item.run_id&&value.revision!==item.revision))||[];
  return <section className="panel project-deliveries" aria-label="项目交付" id="project-deliveries">
    <div className="panel-head"><h2>项目一键交付</h2><span>独立版本快照</span></div>
    <form className="delivery-form" onSubmit={submit}><fieldset disabled={busy}>
      <div className="field-row"><label>交付名称<input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label><label>交付说明<textarea aria-label="交付说明" rows={2} maxLength={2000} placeholder="例如，首版交付；包含已确认的镜头和字幕" value={notes} onChange={(e) => setNotes(e.target.value)} /></label></div>
      <label className="delivery-parent">上一份交付（可选）<AppSelect aria-label="上一份交付" value={parent?.delivery.id||""} onChange={e=>{if(e.target.value)loadParent(e.target.value);else setParent(null);}}><option value="">独立交付，不关联上一份</option>{parent&&!records.some(item=>item.id===parent.delivery.id)&&<option value={parent.delivery.id}>{parent.delivery.name}</option>}{records.filter(item=>item.state==="ready").map(item=><option key={item.id} value={item.id}>{item.name} · {reviewLabels[item.review_state]}</option>)}</AppSelect></label>
      {parent&&<div className="delivery-parent-feedback"><p>基于「{parent.delivery.name}」· {reviewLabels[parent.delivery.review_state]}</p>{parent.feedback.map(item=><p className="delivery-notes" key={item.id}>{item.source_name}：{item.note}</p>)}{unresolved.length>0&&<p className="hint">{unresolved.length} 个修改项尚未选择不同的已审核版本，请先完成返工和审核。</p>}{parentStale&&<p className="hint">上一份交付的验收已更新，请刷新后再提交。</p>}<button type="button" className="text-button" onClick={()=>loadParent(parent.delivery.id)}>刷新上一份验收</button></div>}
      <p className="hint">每个任务选择一个已审核通过的版本。成品、版本清单和说明将打包保存，后续返工不影响已有交付。</p>
      <div className="delivery-selection-actions"><button type="button" className="text-button" disabled={optionsBusy || !options.some((task) => task.versions.length)} onClick={() => {
        setSelected((old) => [...old.filter((item) => !options.some((task) => task.id === item.run_id)), ...options.filter((task) => task.versions.length).map((task) => ({ run_id:task.id,revision:task.versions[0].revision,source_name:task.source_name }))]);
      }}>选入当前列表的最新已审核版本</button><button type="button" className="text-button" disabled={!selected.length} onClick={() => setSelected([])}>清空选择</button><span>已选 {selected.length} 个任务</span></div>
      {selected.length > 0 && <div className="selected-assets">{selected.map((item) => <button key={item.run_id} type="button" aria-label={"移除交付任务 " + item.run_id} onClick={() => setSelected((old) => old.filter((value) => value.run_id !== item.run_id))}>{item.source_name} · {item.revision.slice(0,8)} ×</button>)}</div>}
      <div className="delivery-options">{options.map((task) => <label key={task.id}><span>{task.source_name}<small>{task.workflow_kind === "video" ? "视频成片" : "游戏动作帧"} · 任务 {task.id.slice(0,8)}</small></span>
        <AppSelect aria-label={"交付版本 " + task.id} disabled={!task.versions.length} value={selected.find((item) => item.run_id === task.id)?.revision || ""} onChange={(e) => choose(task,e.target.value)}><option value="">{task.versions.length ? "不纳入此次交付" : "尚无已审核通过的版本"}</option>{task.versions.map((version) => <option key={version.revision} value={version.revision}>{new Date(version.created_at).toLocaleString("zh-CN")} · {version.revision.slice(0,8)} · {version.result.duration.toFixed(2)} 秒{version.reason ? " · " + version.reason.slice(0,50) : ""}</option>)}</AppSelect>
      </label>)}</div>
      {optionsBusy && <p className="hint" role="status">正在载入可交付版本…</p>}{!optionsBusy && !options.length && <p className="hint">项目还没有制作任务，完成任务并审核后即可打包。</p>}
      {optionCursor && <button type="button" className="text-button" disabled={optionsBusy} onClick={moreOptions}>加载更多交付任务</button>}
      <div className="delivery-submit"><button type="submit" className="primary" disabled={busy || !!parentStale || unresolved.length>0 || !selected.length || selected.length > 48 || !name.trim()}>{busy ? "正在提交…" : "生成项目交付包"}</button><span className="hint">本地打包 · 每次最多 48 个任务、成品总量 2 GB</span></div>
    </fieldset></form>
    {message && <p className="connection-message" role="status">{message}</p>}{error && <p className="error" role="alert">{error}</p>}
    <div className="panel-head"><h3>交付记录</h3><span>可重新下载</span></div>
    <div className="delivery-records">{records.map((record) => <article key={record.id} aria-label={"交付记录 " + record.name}>
      <div className="delivery-record-title"><strong>{record.name}</strong><div className="delivery-statuses"><span className={"status " + (record.state === "ready" ? "approved" : record.state)}><span />{states[record.state]}</span>{record.state==="ready"&&<span className={"status "+(record.review_state==="accepted"?"approved":record.review_state==="changes_requested"?"failed":"")}><span />{reviewLabels[record.review_state]}</span>}</div></div>
      <p>{new Date(record.created_at).toLocaleString("zh-CN")} · {record.item_count} 个任务{record.bytes != null ? " · " + fileSize(record.bytes) : ""}</p>
      <p className="delivery-notes">{record.notes || "未填写补充说明"}</p>
      {record.error && <p className="error" role="alert">{record.error}</p>}
      <div className="version-actions">{record.state === "ready" && <><a className="button primary" href={base + "/deliveries/" + record.id + "/download"}>下载项目交付 ZIP</a><a href={base + "/deliveries/" + record.id + "/manifest"}>下载版本清单</a></>}{record.state === "failed" && <button className="text-button" type="button" disabled={!!retrying} onClick={() => retry(record)}>{retrying === record.id ? "正在重试…" : "重试打包"}</button>}</div>
      <DeliveryDetails delivery={record} path={base + "/deliveries/" + record.id} />
      {record.parent_delivery_id&&<p><a href={"/projects/"+projectId+"?delivery="+record.parent_delivery_id+"#project-deliveries"}>查看上一份交付</a></p>}
      {record.state==="ready"&&<><div className="version-actions"><button type="button" className="text-button" disabled={busy} onClick={()=>loadParent(record.id,true)}>沿用此交付准备下一版</button></div><DeliveryAcceptance delivery={record} path={base+"/deliveries/"+record.id} onUpdated={value=>setRecords(old=>old.map(item=>item.id===value.id?value:item))} onRevise={value=>loadParent(value.id,true)} /></>}
    </article>)}</div>
    {recordsBusy && <p className="empty-tasks" role="status">正在载入交付记录…</p>}{!recordsBusy && !records.length && <p className="empty-tasks">生成第一份项目交付包后，会在这里保留交付记录。</p>}
    {recordCursor && <button type="button" className="text-button more-tasks" disabled={recordsBusy} onClick={moreRecords}>加载更多交付记录</button>}
  </section>;
}
