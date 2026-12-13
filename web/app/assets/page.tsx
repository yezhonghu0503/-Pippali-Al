"use client";
import { AppFileInput, AppSelect } from "@/app/components/form-controls";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { Asset, AssetList, AssetUsage, VoiceAssetUsage, ShotAssetUsage } from "../../lib/asset-types";
import { fileSize, kindLabels } from "../components/asset-picker";
import { ProjectSelector } from "../components/project-context";
import type { ProjectOption } from "../../lib/project-types";
async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: "no-store" });
  const value = await response.json(); if (!response.ok) throw new Error(value.error || "素材操作失败"); return value;
}
const tagsFrom = (text: string) => text.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean);
export default function AssetsPage() {
  const [data, setData] = useState<AssetList | null>(null);
  const [search, setSearch] = useState(""); const [kind, setKind] = useState(""); const [category, setCategory] = useState("");
  const [trash, setTrash] = useState(false); const [reload, setReload] = useState(0);
  const [projectFilter, setProjectFilter] = useState(""); const [uploadProject, setUploadProject] = useState("");
  const [assetProjects, setAssetProjects] = useState<ProjectOption[]>([]); const [joinProject, setJoinProject] = useState("");
  const [selected, setSelected] = useState<Asset | null>(null); const [usage, setUsage] = useState<AssetUsage[]>([]);
  const [voiceUsage, setVoiceUsage] = useState<VoiceAssetUsage[]>([]);
  const [canvases,setCanvases]=useState<{id:string;title:string}[]>([]);
  const [imports,setImports]=useState<{id:string;script_id:string|null;version_id:string|null;source_note:string;name:string;created_at:number}[]>([]);
  const [shotUsage,setShotUsage]=useState<ShotAssetUsage[]>([]);
  const [editCategory, setEditCategory] = useState(""); const [editTags, setEditTags] = useState("");
  const [files, setFiles] = useState<File[]>([]); const [uploadCategory, setUploadCategory] = useState("未分类"); const [uploadTags, setUploadTags] = useState("");
  const [busy, setBusy] = useState(false); const [listing, setListing] = useState(false); const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState(""); const [detailError, setDetailError] = useState(""); const [message, setMessage] = useState(""); const [confirmDelete, setConfirmDelete] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null); const listRequest = useRef<AbortController | null>(null);
  const params = new URLSearchParams({ q: search, kind, category, trash: trash ? "1" : "0", project: projectFilter });
  const listUrl = "/api/assets?" + params;
  useEffect(() => {
    const query = new URLSearchParams(window.location.search); const project = query.get("project") || "";
    setProjectFilter(project); setUploadProject(project);
    const assetId = query.get("asset"); if (!assetId) return;
    const controller = new AbortController();
    api<{ asset: Asset }>("/api/assets/" + assetId, { signal: controller.signal }).then((value) => { if (!controller.signal.aborted) setSelected(value.asset); })
      .catch((err: Error) => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    const controller = new AbortController(); listRequest.current = controller; setListing(true); setError(""); setData(null);
    const timer = setTimeout(() => {
      api<AssetList>(listUrl, { signal: controller.signal }).then((next) => { if (!controller.signal.aborted) setData(next); })
        .catch((err: Error) => { if (!controller.signal.aborted) setError(err.message); })
        .finally(() => { if (!controller.signal.aborted) setListing(false); });
    }, 150);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [listUrl, reload]);
  const selectedId = selected?.id;
  useEffect(() => {
    setConfirmDelete(false); setUsage([]); setVoiceUsage([]); setShotUsage([]); setImports([]); setCanvases([]); setAssetProjects([]); setDetailError("");
    if (!selectedId) return;
    const controller = new AbortController(); setDetailLoading(true);
    api<{ asset: Asset; usage: AssetUsage[]; voice_usage: VoiceAssetUsage[]; shot_usage:ShotAssetUsage[]; imports:typeof imports;canvases:typeof canvases; projects: ProjectOption[] }>("/api/assets/" + selectedId, { signal: controller.signal }).then((value) => {
      if (!controller.signal.aborted) { setSelected(value.asset); setUsage(value.usage); setVoiceUsage(value.voice_usage || []); setShotUsage(value.shot_usage||[]); setImports(value.imports||[]);setCanvases(value.canvases||[]); setAssetProjects(value.projects); setEditCategory(value.asset.category); setEditTags(value.asset.tags.join(", ")); }
    }).catch((err: Error) => { if (!controller.signal.aborted) setDetailError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setDetailLoading(false); });
    return () => controller.abort();
  }, [selectedId, reload]);
  async function more() {
    const signal = listRequest.current?.signal; if (!data?.next_cursor) return; setListing(true);
    try {
      const next = await api<AssetList>(listUrl + "&before=" + data.next_cursor, { signal });
      if (!signal?.aborted) setData((old) => old ? { ...next, assets: [...old.assets, ...next.assets] } : next);
    } catch (err) { if (!signal?.aborted) setError((err as Error).message); }
    finally { if (!signal?.aborted) setListing(false); }
  }
  async function upload(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setMessage("");
    try {
      const body = new FormData(); files.forEach((file) => body.append("files", file)); body.append("category", uploadCategory); body.append("tags", JSON.stringify(tagsFrom(uploadTags)));
      body.append("project_id", uploadProject);
      const result = await api<{ ids: string[]; count: number }>("/api/assets", { method: "POST", body });
      setFiles([]); if (fileInput.current) fileInput.current.value = "";
      setMessage("已收录 " + result.count + " 个文件，相同内容自动复用已有素材。"); setReload((n) => n + 1);
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }
  async function importHistory() {
    setBusy(true); setError(""); setMessage("");
    try {
      let after: string | null = null; let imported = 0; const skipped: { name: string; reason: string }[] = [];
      do {
        const value: { imported: number; skipped: { name: string; reason: string }[]; next_cursor: string | null } = await api("/api/assets/import", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ after }),
        });
        imported += value.imported; skipped.push(...value.skipped); after = value.next_cursor;
        setMessage("正在收录历史素材，已处理 " + imported + " 个文件…");
      } while (after);
      setMessage("历史素材收录完成，处理 " + imported + " 个文件，相同内容自动去重。" + (skipped.length ? " 跳过 " + skipped.length + " 个任务：" + skipped.slice(0, 3).map((item) => item.name + "（" + item.reason + "）").join("；") : ""));
      setReload((n) => n + 1);
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }
  async function change(action: "save" | "delete" | "restore") {
    if (!selected) return; setBusy(true); setDetailError(""); setMessage("");
    try {
      await api("/api/assets/" + selected.id, { method: action === "delete" ? "DELETE" : "PATCH", headers: { "Content-Type": "application/json" },
        ...(action === "delete" ? {} : { body: JSON.stringify(action === "restore" ? { restore: true } : { category: editCategory, tags: tagsFrom(editTags) }) }) });
      setMessage(action === "save" ? "分类和标签已保存。" : action === "restore" ? "素材已恢复。" : "素材已移入回收站，可以恢复。");
      if (action !== "save") setSelected(null); setReload((n) => n + 1);
    } catch (err) { setDetailError((err as Error).message); }
    finally { setBusy(false); setConfirmDelete(false); }
  }
  async function addToProject() {
    if (!selected || !joinProject) return; setBusy(true); setDetailError("");
    try { await api("/api/projects/" + joinProject + "/links", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ asset_ids: [selected.id] }) }); setMessage("素材已加入项目。"); setJoinProject(""); setReload((n) => n + 1); }
    catch (err) { setDetailError((err as Error).message); } finally { setBusy(false); }
  }
  return <>
    <header className="topbar"><div className="brand"><span className="brand-mark">P</span>Pippali AI</div><nav className="top-actions"><a href="/projects">项目</a><a href="/frames">游戏动作帧</a><a href="/video">视频成片</a><a href="/assets" aria-current="page">素材库</a></nav></header>
    <main>
      <div className="heading"><div><p className="eyebrow">工作室 / 素材管理</p><h1>素材库</h1><p className="subtitle">保存本地素材，分类整理，在制作任务中反复使用。</p></div><span className="status">{data ? data.total + " 个素材" : "载入中"}</span></div>
      <section className="panel asset-upload" aria-label="上传素材">
        <div className="panel-head"><h2>收录素材</h2><button className="text-button" disabled={busy} onClick={importHistory}>收录历史任务素材</button></div>
        <form onSubmit={upload}><fieldset disabled={busy}>
          <div className="asset-upload-fields"><label>选择素材文件<AppFileInput ref={fileInput} multiple accept=".mp4,.png,.jpg,.jpeg,.wav,.mp3,.m4a,.md,.txt,.json" onChange={(event) => setFiles(Array.from(event.target.files || []))} /></label>
            <label>上传分类<input maxLength={40} value={uploadCategory} onChange={(e) => setUploadCategory(e.target.value)} /></label>
            <label>上传标签<input placeholder="用逗号分隔" value={uploadTags} onChange={(e) => setUploadTags(e.target.value)} /></label>
            <ProjectSelector label="上传所属项目" value={uploadProject} onChange={setUploadProject} />
            <button className="primary" type="submit" disabled={busy || !files.length}>{busy ? "正在处理…" : "保存到素材库"}</button></div>
          <p className="hint">支持视频、图片、音频及 MD / TXT / JSON 文档，文档最多 1 MB。每个最多 32 MB，每批最多 24 个、总计 128 MB。新任务上传的素材也会自动收录。</p>
        </fieldset></form>
      </section>
      {message && <p role="status" className="connection-message asset-notice">{message}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="asset-workspace">
        <section className="panel asset-browser" aria-label="素材列表">
          <div className="panel-head"><h2>{trash ? "回收站" : "全部素材"}</h2><button type="button" className="text-button" disabled={busy} onClick={() => { setTrash(!trash); setSelected(null); setCategory(""); }}>{trash ? "返回素材库" : "查看回收站"}</button></div>
          <div className="asset-filters"><label>搜索素材<input type="search" maxLength={120} placeholder="文件名、分类或标签" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
            <label>素材类型<AppSelect aria-label="素材类型" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">全部类型</option><option value="video">视频</option><option value="image">图片</option><option value="audio">音频</option><option value="document">文档 / 剧本</option></AppSelect></label>
            <label>素材分类<AppSelect aria-label="素材分类" value={category} onChange={(e) => setCategory(e.target.value)}><option value="">全部分类</option>{data?.categories.map((value) => <option key={value}>{value}</option>)}</AppSelect></label>
            <ProjectSelector label="按项目筛选素材" value={projectFilter} onChange={setProjectFilter} emptyLabel="全部项目" /></div>
          <div className="asset-grid">{data?.assets.map((asset) => <button type="button" className={"asset-card" + (selectedId === asset.id ? " selected" : "")} key={asset.id} aria-pressed={selectedId === asset.id} onClick={() => setSelected(asset)}>
            <span className="asset-kind">{kindLabels[asset.kind]}</span><strong>{asset.name}</strong><span>{asset.category} · {fileSize(asset.bytes)}</span>
            <span className="asset-tags">{asset.tags.map((tag) => <small key={tag}>{tag}</small>)}</span><span>{asset.project_count} 个项目 · {asset.usage_count} 个任务 · {asset.version_count} 个版本</span>
          </button>)}</div>
          {listing && <p className="empty-tasks" role="status">正在载入素材…</p>}
          {data && !data.total && <p className="empty-tasks">{trash ? "回收站为空。" : "没有匹配的素材。上传文件或收录历史任务素材后，即可在工作台中选用。"}</p>}
          {data?.next_cursor && <button className="text-button more-tasks" onClick={more} disabled={listing}>加载更多素材</button>}
        </section>
        <section className="panel asset-detail" aria-label="素材详情">
          <div className="panel-head"><h2>素材详情</h2>{selected && <span>{kindLabels[selected.kind]}</span>}</div>
          {selected ? <div className="asset-detail-body">
            <h3>{selected.name}</h3>
            {!selected.deleted_at && <div className="asset-preview">
              {selected.kind === "image" ? <img src={"/api/assets/" + selected.id + "/file"} alt={selected.name} /> : selected.kind === "video" ? <video key={selected.id} src={"/api/assets/" + selected.id + "/file"} controls preload="metadata" /> : selected.kind === "audio" ? <audio key={selected.id} src={"/api/assets/" + selected.id + "/file"} controls preload="metadata" /> : <p className="hint">文字素材，可下载原文件；导入剧本可在下方继续编辑或拆分镜。</p>}
            </div>}
            <p className="hint">{fileSize(selected.bytes)} · 收录于 {new Date(selected.created_at).toLocaleString("zh-CN")}</p>
            {detailLoading ? <p className="hint">正在读取使用记录…</p> : <>
              <fieldset disabled={busy || !!selected.deleted_at}><label>素材分类名称<input maxLength={40} value={editCategory} onChange={(e) => setEditCategory(e.target.value)} /></label>
                <label>素材标签<input placeholder="用逗号分隔" value={editTags} onChange={(e) => setEditTags(e.target.value)} /></label>
                <button className="text-button" type="button" onClick={() => change("save")}>保存分类与标签</button></fieldset>
              {!selected.deleted_at && <div className="version-actions"><a href={"/api/assets/" + selected.id + "/file?download=1"}>下载原文件</a>
                {["video","audio"].includes(selected.kind) && <a href={"/video?asset=" + selected.id}>用于视频成片</a>}
                {["video","image"].includes(selected.kind) && <a href={"/?asset=" + selected.id}>{selected.kind === "image" ? "用作游戏帧参考图" : "用于游戏帧"}</a>}</div>}
              <div className="asset-projects"><h3>所属项目</h3><div className="asset-version-links">{assetProjects.map((project) => <a key={project.id} href={"/projects/" + project.id}>{project.name}</a>)}</div>
                {!selected.deleted_at && <><ProjectSelector label="加入制作项目" value={joinProject} onChange={setJoinProject} disabled={busy} /><button type="button" className="text-button" disabled={busy || !joinProject} onClick={addToProject}>将素材加入项目</button></>}
              </div>
              <div className="asset-usage"><h3>使用记录</h3>{canvases.map(item=><article key={item.id}><a href={"/canvas?board="+item.id}>画板 · {item.title}</a></article>)}{imports.map(item=><article key={item.id}><p>{item.source_note||"外部导入"} · {item.name}</p>{item.script_id&&<a href={"/scripts?script="+item.script_id+"&version="+item.version_id}>编辑导入剧本 / 拆分镜</a>}</article>)}
                {!usage.length && !voiceUsage.length && !shotUsage.length && !imports.length && !canvases.length && <p className="hint">暂无任务引用。</p>}
                {shotUsage.map(item=><article key={item.shot_job_id}><a href={"/shots?shot="+item.shot_job_id}>镜头 {item.shot_number} · AI 视频镜头</a><p className="hint">已关联保存的分镜版本</p><a href={"/storyboards?board="+item.source_board_id+"&version="+item.source_version_id}>查看来源分镜</a></article>)}
                {voiceUsage.map((item) => <article key={item.voice_job_id}><a href={"/voices?voice=" + item.voice_job_id}>镜头 {item.shot_number} · {item.role === "narration" ? "旁白" : "对白"} · AI 配音</a><p className="hint">已关联保存的分镜版本</p><a href={"/storyboards?board=" + item.source_board_id + "&version=" + item.source_version_id}>查看来源分镜</a></article>)}
                {usage.map((item) => <article key={item.run_id}><a href={(item.workflow_kind === "video" ? "/video" : "/") + "?run=" + item.run_id}>{item.source_name}</a>
                  <p className="hint">{item.versions.length ? item.versions.length + " 个版本使用此素材" : "已选为任务输入，尚无使用此素材的完成版本"}</p>
                  <div className="asset-version-links">{item.versions.map((version) => <a key={version.revision} href={(item.workflow_kind === "video" ? "/video" : "/") + "?run=" + item.run_id + "&version=" + version.revision}>{new Date(version.created_at).toLocaleString("zh-CN")}{version.approved_at ? " · 已交付" : " · 待审核"}</a>)}</div>
                </article>)}
              </div>
              {selected.deleted_at ? <button className="primary" disabled={busy} onClick={() => change("restore")}>恢复素材</button> : usage.length || voiceUsage.length || shotUsage.length || assetProjects.length || imports.some(item=>item.script_id) || canvases.length ? <p className="hint">该素材已被任务或项目引用，为保留来源，暂不能删除。</p> : confirmDelete ? <div className="asset-delete-confirm"><p>将此素材移入回收站？之后可恢复。</p><button type="button" className="text-button" disabled={busy} onClick={() => change("delete")}>确认移入回收站</button><button type="button" className="text-button" onClick={() => setConfirmDelete(false)}>取消</button></div> : <button type="button" className="text-button asset-delete" disabled={busy} onClick={() => setConfirmDelete(true)}>删除素材</button>}
            </>}
            {detailError && <p className="error" role="alert">{detailError}</p>}
          </div> : <p className="empty-tasks">选择素材，预览文件并查看使用记录。</p>}
        </section>
      </div><footer>本地素材库<span>分类 · 搜索 · 复用 · 来源记录</span></footer>
    </main>
  </>;
}
