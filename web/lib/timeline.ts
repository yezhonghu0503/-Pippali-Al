import { RequestError } from "./runs";

export type Timeline = {
  version: number;
  shots: { file: string; in: number; out: number | null; keep_audio?: boolean; source_shot_number?: number }[];
  audio: { file: string; start: number; in: number; out: number | null; gain_db: number; kind: "voice" | "music" | "effect"; source_shot_number?: number }[];
  subtitles: { start: number; end: number; en: string; zh: string; source_shot_number?: number }[];
};

export function validateTimeline(value: unknown, files?: { name: string; kind: string }[], allowEmpty = false): Timeline {
  const item = value as Timeline;
  const number = (n: unknown, max = 600) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= max;
  const file = (name: unknown, kind: string) => typeof name === "string" && name.length > 0 && name.length <= 160 &&
    (!files || files.some((entry) => entry.name === name && entry.kind === kind));
  if (!item || item.version !== 1 || !Array.isArray(item.shots) || item.shots.length > 24 ||
      (!allowEmpty && !item.shots.length) || !Array.isArray(item.audio) || item.audio.length > 24 ||
      !Array.isArray(item.subtitles) || item.subtitles.length > 200) throw new RequestError("时间线格式无效");
  for (const shot of item.shots) {
    if (!shot || !file(shot.file, "video") || !number(shot.in) ||
        (shot.out !== null && (!number(shot.out) || shot.out <= shot.in)) ||
        (shot.keep_audio != null && typeof shot.keep_audio !== "boolean")) throw new RequestError("镜头文件或入出点无效");
  }
  for (const track of item.audio) {
    if (!track || !file(track.file, "audio") || !number(track.start, 60) || !number(track.in) ||
        (track.out !== null && (!number(track.out) || track.out <= track.in)) ||
        !Number.isFinite(track.gain_db) || track.gain_db < -60 || track.gain_db > 12 ||
        !["voice", "music", "effect"].includes(track.kind)) throw new RequestError("音频文件、位置或音量无效");
  }
  for (const subtitle of item.subtitles) {
    if (!subtitle || !number(subtitle.start, 60) || !number(subtitle.end, 60) || subtitle.end <= subtitle.start ||
        typeof subtitle.en !== "string" || typeof subtitle.zh !== "string" ||
        subtitle.en.length > 500 || subtitle.zh.length > 500) throw new RequestError("字幕时间或文字无效");
  }
  return item;
}
