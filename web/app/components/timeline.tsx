"use client";
import { AppCheckbox, AppSelect } from "@/app/components/form-controls";
import type { Timeline } from "../../lib/timeline";

export function TimelineEditor({ value, onChange, disabled, fileLabels, voiceOnly=false }: {
  value: Timeline; onChange: (timeline: Timeline) => void; disabled: boolean; fileLabels?:Record<string,string>; voiceOnly?:boolean;
}) {
  return <fieldset className="timeline-editor" disabled={disabled}>
    <h3>镜头顺序与剪点</h3>
    {value.shots.map((shot, index) => <div className="timeline-shot" key={index}>
      <strong>{index + 1}. {fileLabels?.[shot.file]||shot.file}</strong>
      <div className="field-row">
        <label>入点（秒）<input type="number" min={0} step="0.01" value={shot.in} onChange={(e) => onChange({ ...value, shots: value.shots.map((item, i) => i === index ? { ...item, in: Number(e.target.value) } : item) })} /></label>
        <label>出点（秒）<input type="number" min={0} step="0.01" placeholder="素材结尾" value={shot.out ?? ""} onChange={(e) => onChange({ ...value, shots: value.shots.map((item, i) => i === index ? { ...item, out: e.target.value === "" ? null : Number(e.target.value) } : item) })} /></label>
      </div>
      <div className="version-actions"><label><AppCheckbox checked={shot.keep_audio !== false} onChange={(e) => onChange({ ...value, shots: value.shots.map((item, i) => i === index ? { ...item, keep_audio: e.target.checked } : item) })} /> 保留原声</label>
        <button type="button" className="text-button" disabled={disabled || index === 0} onClick={() => {
          const shots = [...value.shots]; [shots[index - 1], shots[index]] = [shots[index], shots[index - 1]]; onChange({ ...value, shots });
        }}>上移</button>
        <button type="button" className="text-button" disabled={disabled || index === value.shots.length - 1} onClick={() => {
          const shots = [...value.shots]; [shots[index], shots[index + 1]] = [shots[index + 1], shots[index]]; onChange({ ...value, shots });
        }}>下移</button>
      </div>
    </div>)}
    {!value.shots.length && <p className="hint">选择视频后会按文件顺序建立镜头。</p>}
    <h3>配音、配乐与音效</h3>
    {value.audio.map((track, index) => <div className="timeline-shot" key={index}>
      <strong>{fileLabels?.[track.file]||track.file}</strong>
      <label>音频用途<AppSelect aria-label={"音频用途 " + track.file} value={track.kind} onChange={(e) => onChange({ ...value, audio: value.audio.map((item, i) => i === index ? { ...item, kind: e.target.value as typeof track.kind } : item) })}>
        <option value="voice">配音</option>{!voiceOnly&&<><option value="music">配乐 · 对白期间自动压低</option><option value="effect">音效</option></>}
      </AppSelect></label>
      <div className="field-row">
        <label>放置位置（秒）<input type="number" min={0} max={60} step="0.01" value={track.start} onChange={(e) => onChange({ ...value, audio: value.audio.map((item, i) => i === index ? { ...item, start: Number(e.target.value) } : item) })} /></label>
        <label>音量（dB）<input type="number" min={-60} max={12} value={track.gain_db} onChange={(e) => onChange({ ...value, audio: value.audio.map((item, i) => i === index ? { ...item, gain_db: Number(e.target.value) } : item) })} /></label>
      </div>
      <div className="field-row">
        <label>音频入点（秒）<input type="number" min={0} step="0.01" value={track.in} onChange={(e) => onChange({ ...value, audio: value.audio.map((item, i) => i === index ? { ...item, in: Number(e.target.value) } : item) })} /></label>
        <label>音频出点（秒）<input type="number" min={0} step="0.01" placeholder="素材结尾" value={track.out ?? ""} onChange={(e) => onChange({ ...value, audio: value.audio.map((item, i) => i === index ? { ...item, out: e.target.value === "" ? null : Number(e.target.value) } : item) })} /></label>
      </div>
    </div>)}
    {!value.audio.length && <p className="hint">可上传 WAV、MP3 或 M4A；镜头原声也会参与混音。</p>}
    <div className="panel-head"><h3>中英字幕</h3><button className="text-button" type="button" disabled={disabled || value.subtitles.length >= 200} onClick={() => onChange({ ...value, subtitles: [...value.subtitles, { start: 0, end: 1, en: "", zh: "" }] })}>添加字幕</button></div>
    {value.subtitles.map((caption, index) => <div className="timeline-shot" key={index}>
      <div className="field-row">
        <label>字幕开始（秒）<input type="number" min={0} max={60} step="0.01" value={caption.start} onChange={(e) => onChange({ ...value, subtitles: value.subtitles.map((item, i) => i === index ? { ...item, start: Number(e.target.value) } : item) })} /></label>
        <label>字幕结束（秒）<input type="number" min={0} max={60} step="0.01" value={caption.end} onChange={(e) => onChange({ ...value, subtitles: value.subtitles.map((item, i) => i === index ? { ...item, end: Number(e.target.value) } : item) })} /></label>
      </div>
      <label>英文字幕<input maxLength={500} value={caption.en} onChange={(e) => onChange({ ...value, subtitles: value.subtitles.map((item, i) => i === index ? { ...item, en: e.target.value } : item) })} /></label>
      <label>中文字幕<input maxLength={500} value={caption.zh} onChange={(e) => onChange({ ...value, subtitles: value.subtitles.map((item, i) => i === index ? { ...item, zh: e.target.value } : item) })} /></label>
      <button className="text-button" type="button" onClick={() => onChange({ ...value, subtitles: value.subtitles.filter((_, i) => i !== index) })}>移除字幕</button>
    </div>)}
  </fieldset>;
}
