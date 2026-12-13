"use client";
import { AppCheckbox } from "@/app/components/form-controls";
import { useEffect, useRef, useState } from "react";
import type { Asset, AssetKind, AssetList } from "../../lib/asset-types";
export const kindLabels = { video: "视频", image: "图片", audio: "音频", document: "文档 / 剧本" };
export function fileSize(bytes: number) {
  return bytes < 1024 ? bytes + " B" : bytes < 1024 * 1024 ? (bytes / 1024).toFixed(1) + " KB" : (bytes / 1024 / 1024).toFixed(2) + " MB";
}
export function AssetPicker({ label, kinds, selected, onChange, multiple = true, disabled = false, projectId }: {
  label: string; kinds: AssetKind[]; selected: Asset[]; onChange: (value: Asset[]) => void; multiple?: boolean; disabled?: boolean; projectId?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [data, setData] = useState<AssetList | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [projectOnly, setProjectOnly] = useState(true);
  const request = useRef<AbortController | null>(null);
  const kindKey = kinds.join(",");
  const url = "/api/assets?kind=" + (kinds.length === 1 ? kinds[0] : "") + "&q=" + encodeURIComponent(search) + (projectId && projectOnly ? "&project=" + projectId : "");
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController(); request.current = controller;
    setBusy(true); setError(""); setData(null);
    const timer = setTimeout(() => {
      fetch(url, { signal: controller.signal, cache: "no-store" }).then(async (response) => {
        const value = await response.json(); if (!response.ok) throw new Error(value.error); return value;
      }).then((value) => { if (!controller.signal.aborted) setData(value); })
        .catch((err: Error) => { if (!controller.signal.aborted) setError(err.message); })
        .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    }, 150);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [open, url, kindKey, reload]);
  async function more() {
    const signal = request.current?.signal;
    if (!data?.next_cursor) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(url + "&before=" + data.next_cursor, { signal, cache: "no-store" });
      const next = await response.json(); if (!response.ok) throw new Error(next.error);
      if (!signal?.aborted) setData((old) => old ? { ...next, assets: [...old.assets, ...next.assets] } : next);
    } catch (err) { if (!signal?.aborted) setError((err as Error).message); }
    finally { if (!signal?.aborted) setBusy(false); }
  }
  return <details className="asset-picker" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>{label}<span>{selected.length ? " · 已选 " + selected.length + " 项" : ""}</span></summary>
    <div className="asset-picker-body"><fieldset disabled={disabled}>
      {projectId && <label className="project-only"><AppCheckbox checked={projectOnly} onChange={(e) => setProjectOnly(e.target.checked)} /> 仅显示当前项目素材</label>}
      <div className="asset-picker-toolbar"><input aria-label={label + "搜索"} placeholder="搜索文件名、分类或标签" maxLength={120} value={search} onChange={(e) => setSearch(e.target.value)} />
        <button type="button" className="text-button" onClick={() => setReload((n) => n + 1)}>刷新列表</button></div>
      {selected.length > 0 && <div className="selected-assets">{selected.map((asset) => <button type="button" key={asset.id} onClick={() => onChange(selected.filter((item) => item.id !== asset.id))} aria-label={"移除所选素材 " + asset.name}>{asset.name} ×</button>)}</div>}
      <div className="asset-picker-list">{data?.assets.filter((asset) => kinds.includes(asset.kind)).map((asset) => <label key={asset.id}>
        <AppCheckbox checked={selected.some((item) => item.id === asset.id)} onChange={(event) => onChange(event.target.checked ? multiple ? [...selected, asset] : [asset] : selected.filter((item) => item.id !== asset.id))} />
        <span>{asset.name}<small>{asset.category} · {kindLabels[asset.kind]} · {fileSize(asset.bytes)}</small></span>
      </label>)}</div>
      {busy && <p className="hint" role="status">正在载入素材…</p>}
      {data && !data.total && <p className="hint">没有匹配的素材，可先到<a href="/assets">素材库</a>上传。</p>}
      {data?.next_cursor && <button type="button" className="text-button" onClick={more} disabled={busy}>加载更多素材</button>}
      {error && <p className="error" role="alert">{error}</p>}
    </fieldset></div>
  </details>;
}
