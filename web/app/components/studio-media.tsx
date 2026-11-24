"use client";
import { useRef, useState, type RefObject, type VideoHTMLAttributes } from "react";
import { Play, Film } from "lucide-react";
import { Button } from "./ui/button";

export function StudioMedia({ src, label, playerRef, ...props }: VideoHTMLAttributes<HTMLVideoElement> & { label: string; playerRef?: RefObject<HTMLVideoElement | null> }) {
  const player = useRef<HTMLVideoElement>(null);
  const [paused, setPaused] = useState(true);
  const [started, setStarted] = useState(false);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState("");
  async function play() {
    try { await player.current?.play(); setError(""); }
    catch { setError("暂时无法播放，请使用播放器控件重试。"); }
  }
  return <div className="studio-media">
    {failed ? <div className="preview-fallback"><Film aria-hidden="true" /><span>预览暂不可用</span><span>打开任务检查原始文件。</span></div> : <>
      <video {...props} src={src} ref={(node) => { player.current = node; if(playerRef) playerRef.current = node; }} aria-label={label} controls={started} preload="metadata"
        onPlay={() => {setStarted(true);setPaused(false);}} onPause={() => setPaused(true)} onEnded={() => setPaused(true)} onError={() => setFailed(true)} />
      {paused && <Button className="media-play" variant="media" size="icon-lg" aria-label="播放预览" onClick={play}><Play aria-hidden="true" /></Button>}
    </>}
    {error && <p className="media-error" role="status">{error}</p>}
  </div>;
}
