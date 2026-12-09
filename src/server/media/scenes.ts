import path from "node:path";
import { run } from "./ffmpeg";

/** Tìm các thời điểm đổi cảnh (giây) trong một video. */
export async function detectCuts(file: string, threshold = 0.3): Promise<number[]> {
  const { stderr } = await run("ffmpeg", [
    "-hide_banner", "-nostats", "-v", "info",
    "-i", path.resolve(file),
    "-an",
    // Thu nhỏ trước cho nhanh; showinfo in một dòng có pts_time cho mỗi khung hình vượt ngưỡng đổi cảnh.
    "-vf", `scale=320:-2,select='gt(scene,${threshold})',showinfo`,
    "-f", "null", "-",
  ]);
  return [...stderr.matchAll(/pts_time:([\d.]+)/g)].map((m) => Number(m[1])).filter(Number.isFinite);
}

export type Segment = { start: number; end: number };

/** Chia video thành các đoạn theo điểm đổi cảnh: bỏ đoạn quá ngắn, gộp bớt khi quá nhiều đoạn. */
export function toSegments(cuts: number[], durationSec: number, { minLen = 1.5, max = 8 } = {}): Segment[] {
  const bounds = [0];
  for (const c of [...cuts].sort((a, b) => a - b)) {
    if (c - bounds.at(-1)! >= minLen && durationSec - c >= minLen) bounds.push(c);
  }
  const segments = bounds.map((start, i) => ({ start, end: bounds[i + 1] ?? durationSec }));
  while (segments.length > max) {
    // Gộp đoạn ngắn nhất vào đoạn kề ngắn hơn.
    let i = 0;
    for (let k = 1; k < segments.length; k++) if (segments[k].end - segments[k].start < segments[i].end - segments[i].start) i = k;
    const prev = segments[i - 1];
    const next = segments[i + 1];
    if (prev && (!next || prev.end - prev.start <= next.end - next.start)) {
      prev.end = segments[i].end;
    } else {
      next.start = segments[i].start;
    }
    segments.splice(i, 1);
  }
  return segments;
}

/** Thời điểm lấy khung hình đại diện: giữa mỗi đoạn; video quay một mạch thì lấy cách đều. */
export function samplePoints(segments: Segment[], durationSec: number, min = 3): number[] {
  if (segments.length >= min) return segments.map((s) => (s.start + s.end) / 2);
  return Array.from({ length: min }, (_, i) => (durationSec * (i + 0.5)) / min);
}

/** Cắt một khung hình nhỏ (JPEG, rộng tối đa 512px) tại thời điểm `atSec`. */
export async function extractFrame(file: string, atSec: number, dest: string): Promise<string> {
  await run("ffmpeg", ["-v", "error", "-ss", atSec.toFixed(2), "-i", path.resolve(file), "-frames:v", "1", "-vf", "scale='min(512,iw)':-2", "-q:v", "5", "-y", dest]);
  return dest;
}
