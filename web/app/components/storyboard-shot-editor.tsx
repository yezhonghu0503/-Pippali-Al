"use client";
import { useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import type { StoryboardContent, StoryboardShot } from "../../lib/storyboard-types";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Field, FieldGroup, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";

export function StoryboardShotEditor({ board, targetDuration, disabled, onChange }: {
  board: StoryboardContent; targetDuration: number; disabled: boolean; onChange: (board: StoryboardContent) => void;
}) {
  const [expanded, setExpanded] = useState<number[]>([1]);
  const total = board.shots.reduce((sum, shot) => sum + shot.duration_seconds, 0);
  const validTotal = Number.isFinite(total) && Math.abs(total - targetDuration) <= 1;
  function replace(shots: StoryboardShot[]) { onChange({ ...board, shots: shots.map((shot, index) => ({ ...shot, number: index + 1 })) }); }
  function change(index: number, field: keyof StoryboardShot, value: string | number) { replace(board.shots.map((shot, position) => position === index ? { ...shot, [field]: value } : shot)); }
  function move(index: number, offset: number) {
    const shots = [...board.shots]; [shots[index], shots[index + offset]] = [shots[index + offset], shots[index]]; replace(shots);
    setExpanded((old) => [...new Set([...old, index + offset + 1])]);
    requestAnimationFrame(() => document.getElementById("shot-summary-" + (index + offset + 1))?.focus());
  }
  function remove(index: number) {
    const shots = board.shots.filter((_, position) => position !== index);
    const destination = Math.max(0, index - 1); shots[destination] = { ...shots[destination], duration_seconds: shots[destination].duration_seconds + board.shots[index].duration_seconds };
    replace(shots); setExpanded([destination + 1]);
  }
  function add() {
    const shots = board.shots.map((shot) => ({ ...shot })); const previous = shots[shots.length - 1];
    const duration = previous.duration_seconds / 2; previous.duration_seconds -= duration;
    shots.push({ number: shots.length + 1, scene: previous.scene, duration_seconds: duration, framing: "中景", camera: "固定镜头", visual: "", narration: "", dialogue: "", prompt: "", negative_prompt: "" });
    replace(shots); setExpanded([shots.length]); requestAnimationFrame(() => document.getElementById("shot-summary-" + shots.length)?.focus());
  }
  const textFields = [
    ["visual", "画面描述", 2000], ["narration", "旁白", 1000], ["dialogue", "对白", 1000], ["prompt", "生成提示词", 2000], ["negative_prompt", "反向提示词（可选）", 500],
  ] as const;
  return <div className="storyboard-shot-editor">
    <div className="storyboard-editor-overview"><span>{board.shots.length} 个镜头 · 目标 {targetDuration} 秒</span><Badge variant={validTotal ? "success" : "destructive"}>合计 {Number.isFinite(total) ? Number(total.toFixed(2)) : "—"} 秒</Badge><Button variant="ghost" disabled={disabled} onClick={() => setExpanded(expanded.length ? [] : board.shots.map((shot) => shot.number))}>{expanded.length ? "收起镜头" : "展开全部"}</Button></div>
    {!validTotal && <p className="storyboard-duration-error" role="alert">请调整镜头时长，与剧本目标时长相差不超过 1 秒后保存。</p>}
    {board.shots.map((shot, index) => <details className="storyboard-shot" key={shot.number} open={expanded.includes(shot.number)} onToggle={(event) => {
      const open = event.currentTarget.open; setExpanded((old) => open ? old.includes(shot.number) ? old : [...old, shot.number] : old.filter((number) => number !== shot.number));
    }}><summary id={"shot-summary-" + shot.number}><span className="storyboard-shot-number">{String(shot.number).padStart(2, "0")}</span><span className="storyboard-shot-caption"><strong>{shot.scene || "待填写场景"}</strong><small>{shot.framing} · {shot.camera}</small></span><span className="storyboard-shot-time">{shot.duration_seconds} 秒</span></summary>
      <div className="storyboard-shot-body"><div className="storyboard-shot-actions"><Button variant="ghost" disabled={disabled || index === 0} onClick={() => move(index, -1)} aria-label={"上移镜头 " + shot.number}><ArrowUp data-icon="inline-start" aria-hidden="true" />上移</Button><Button variant="ghost" disabled={disabled || index === board.shots.length - 1} onClick={() => move(index, 1)} aria-label={"下移镜头 " + shot.number}><ArrowDown data-icon="inline-start" aria-hidden="true" />下移</Button><Button variant="ghost" disabled={disabled || board.shots.length === 1} onClick={() => remove(index)} aria-label={"删除镜头 " + shot.number}><Trash2 data-icon="inline-start" aria-hidden="true" />删除</Button></div>
        <fieldset disabled={disabled} aria-label={"镜头 " + shot.number + " 参数"}><FieldGroup>
          <FieldGroup className="storyboard-shot-grid"><Field><FieldLabel htmlFor={"shot-scene-" + shot.number}>场景</FieldLabel><Input id={"shot-scene-" + shot.number} required maxLength={200} value={shot.scene} onChange={(event) => change(index, "scene", event.target.value)} /></Field><Field data-invalid={!Number.isFinite(shot.duration_seconds) || shot.duration_seconds <= 0 || shot.duration_seconds > 60}><FieldLabel htmlFor={"shot-duration-" + shot.number}>时长（秒）</FieldLabel><Input id={"shot-duration-" + shot.number} type="number" min={0.01} max={60} step="any" value={Number.isFinite(shot.duration_seconds) ? shot.duration_seconds : ""} aria-invalid={!Number.isFinite(shot.duration_seconds) || shot.duration_seconds <= 0 || shot.duration_seconds > 60} onChange={(event) => change(index, "duration_seconds", event.target.value === "" ? 0 : Number(event.target.value))} /></Field><Field><FieldLabel htmlFor={"shot-framing-" + shot.number}>景别</FieldLabel><Input id={"shot-framing-" + shot.number} required maxLength={120} value={shot.framing} onChange={(event) => change(index, "framing", event.target.value)} /></Field><Field><FieldLabel htmlFor={"shot-camera-" + shot.number}>运镜</FieldLabel><Input id={"shot-camera-" + shot.number} required maxLength={300} value={shot.camera} onChange={(event) => change(index, "camera", event.target.value)} /></Field></FieldGroup>
          {textFields.map(([field, label, maximum]) => <Field key={field}><FieldLabel htmlFor={"shot-" + field + "-" + shot.number}>{label}</FieldLabel><Textarea id={"shot-" + field + "-" + shot.number} rows={field === "visual" || field === "prompt" ? 3 : 2} required={field === "visual" || field === "prompt"} maxLength={maximum} value={shot[field]} onChange={(event) => change(index, field, event.target.value)} /></Field>)}
        </FieldGroup></fieldset>
      </div>
    </details>)}
    <Button variant="outline" disabled={disabled || board.shots.length >= 24} onClick={add}><Plus data-icon="inline-start" aria-hidden="true" />添加镜头</Button><p className="script-field-note">新增镜头会平分最后一镜的时长；删除镜头会把时长归入相邻镜头。保存不会启动图片或视频生成。</p>
  </div>;
}
