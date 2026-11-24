"use client";
import { useEffect, useState } from "react";
import type { Timeline } from "../../lib/timeline";
import { Film, AudioLines, Languages, Play } from "lucide-react";
import { Button } from "./ui/button";
export function ReviewTimeline({ value, onSeek, currentTime = 0, previewSrc }: { value: Timeline; onSeek?: (time: number) => void; currentTime?: number; previewSrc?: string }) {
  let cursor: number | null = 0;
  const shots = value.shots.map((shot, index) => {
    const start = cursor;
    const length = shot.out === null ? null : shot.out - shot.in;
    cursor = cursor !== null && length !== null ? cursor + length : null;
    return { ...shot, index, start, end: cursor };
  });
  const [thumbnails, setThumbnails] = useState<Record<number,string>>({});
  const positions = JSON.stringify(shots.map(shot => shot.start));
  useEffect(() => {
    setThumbnails({});
    if (!previewSrc) return;
    const video = document.createElement("video");
    video.muted = true; video.preload = "auto"; video.playsInline = true;
    let cancelled = false;
    const pending = new Set<() => void>();
    function waitFor(name: string): Promise<boolean> {
      return new Promise(resolve => {
        const finish = (ok: boolean) => { clearTimeout(timer); video.removeEventListener(name, success); video.removeEventListener("error", failure); pending.delete(cancel); resolve(ok); };
        const success = () => finish(true), failure = () => finish(false), cancel = () => finish(false);
        const timer = setTimeout(failure, 8000);
        video.addEventListener(name, success, {once:true}); video.addEventListener("error", failure, {once:true}); pending.add(cancel);
      });
    }
    async function capture() {
      const ready = waitFor("loadeddata"); video.src = previewSrc!; video.load();
      if (!await ready || cancelled) return;
      const canvas = document.createElement("canvas"); canvas.width = 160; canvas.height = 90;
      const context = canvas.getContext("2d"); if (!context) return;
      const starts = JSON.parse(positions) as (number|null)[];
      for (let index=0; index<starts.length; index++) {
        if (cancelled) return;
        const start = starts[index]; if (start===null) continue;
        const time = Math.max(0,Math.min(start + .05,video.duration - .03));
        if (Math.abs(video.currentTime-time)>.001) {const seeking = waitFor("seeked");video.currentTime=time;if(!await seeking||cancelled)return;}
        context.drawImage(video,0,0,canvas.width,canvas.height);
        const image = canvas.toDataURL("image/jpeg",.7);
        if (!cancelled) setThumbnails(old=>({...old,[index]:image}));
      }
    }
    void capture().catch(()=>{});
    return () => {cancelled=true;for(const cancel of [...pending])cancel();video.pause();video.removeAttribute("src");video.load();};
  },[previewSrc,positions]);
  const active = shots.findLastIndex(shot => shot.start !== null && currentTime >= shot.start && (shot.end === null || currentTime < shot.end));
  return <section className="review-timeline" aria-label="当前版本制作时间线">
    <div className="section-heading"><h2>镜头序列</h2><span className="studio-subtitle">{value.shots.length} 个镜头 / {value.audio.length} 条音轨</span></div>
    <ol className="review-shot-list">{shots.map(shot => <li key={shot.index}>
      <Button variant={active === shot.index ? "secondary" : "outline"} className="review-shot" aria-pressed={active === shot.index} disabled={!onSeek || shot.start === null} aria-label={"定位镜头 " + (shot.index + 1) + "：" + shot.file} onClick={() => shot.start !== null && onSeek?.(shot.start)}>
        <span className="shot-preview">{thumbnails[shot.index]?<img src={thumbnails[shot.index]} alt={"镜头 "+(shot.index+1)+" 真实画面"}/>:<Film aria-hidden="true"/>}</span><span className="shot-counter"><Film aria-hidden="true" /><span>{String(shot.index + 1).padStart(2, "0")}</span><Play aria-hidden="true" /></span><strong>{shot.file}</strong><small>原片 {shot.in}–{shot.out ?? "结尾"} 秒</small><span className="shot-position">{shot.start !== null ? "成片 " + shot.start.toFixed(2) + " 秒起" : "前序完整片段时长待确认"}</span>
      </Button>
    </li>)}</ol>
    {value.audio.length > 0 && <div className="review-track"><span><AudioLines aria-hidden="true" />声音</span><ol>{value.audio.map((track, i) => <li key={i}><strong>{track.file}</strong><small>{{ voice: "配音", music: "配乐", effect: "音效" }[track.kind]} / {track.gain_db} dB</small></li>)}</ol></div>}
    {value.subtitles.length > 0 && <div className="review-track"><span><Languages aria-hidden="true" />字幕</span><ol>{value.subtitles.map((subtitle, i) => <li key={i}><strong>{subtitle.zh || subtitle.en}</strong><small>{subtitle.start}–{subtitle.end} 秒</small></li>)}</ol></div>}
  </section>;
}
