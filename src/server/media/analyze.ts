import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);

/**
 * Giây mà lời nói kết thúc trong một clip, hoặc null nếu clip có tiếng tới hết.
 * Clip Muse luôn dài khoảng 10 giây; lời ngắn hơn thì phần đuôi là khoảng lặng
 * và nên cắt đi khi ghép.
 */
export async function speechEndSec(file: string, durationSec: number): Promise<number | null> {
  const { stderr } = await exec("ffmpeg", ["-hide_banner", "-nostats", "-i", path.resolve(file), "-vn", "-af", "silencedetect=noise=-38dB:d=0.35", "-f", "null", "-"], {
    timeout: 120_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  return trailingSilenceStart(stderr, durationSec);
}

/** Đọc log silencedetect: nếu khoảng lặng cuối kéo tới hết clip thì trả về giây nó bắt đầu. */
export function trailingSilenceStart(log: string, durationSec: number): number | null {
  const events = [...log.matchAll(/silence_(start|end): (-?[\d.]+)/g)].map((m) => ({ kind: m[1], t: Number(m[2]) }));
  const last = events.at(-1);
  if (!last) return null;
  if (last.kind === "start") return Math.max(0, last.t);
  // ffmpeg in thêm silence_end ở cuối tệp nếu clip kết thúc trong lúc đang lặng.
  const start = events.at(-2);
  if (start?.kind === "start" && last.t >= durationSec - 0.15) return Math.max(0, start.t);
  return null;
}

/**
 * Dấu vân tay hình ảnh của video: 3 khung ở 15%, 50%, 85%, mỗi khung thu về
 * 9×8 điểm xám rồi so sáng/tối giữa các điểm kề nhau (dHash 64 bit).
 * Hai video gần giống nhau cho dấu vân tay chỉ lệch vài bit.
 */
export async function videoFingerprint(file: string, durationSec: number): Promise<string> {
  const parts: string[] = [];
  for (const at of [0.15, 0.5, 0.85]) {
    const { stdout } = await exec(
      "ffmpeg",
      ["-v", "error", "-ss", (durationSec * at).toFixed(2), "-i", path.resolve(file), "-frames:v", "1", "-vf", "scale=9:8:flags=area,format=gray", "-f", "rawvideo", "-"],
      { encoding: "buffer", timeout: 60_000 },
    );
    parts.push(dhash(stdout));
  }
  return parts.join("");
}

export function dhash(gray9x8: Uint8Array): string {
  if (gray9x8.length < 72) return "0".repeat(16);
  let hex = "";
  for (let row = 0; row < 8; row++) {
    let byte = 0;
    for (let col = 0; col < 8; col++) byte = (byte << 1) | (gray9x8[row * 9 + col] > gray9x8[row * 9 + col + 1] ? 1 : 0);
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

/** Tỉ lệ bit khác nhau giữa hai dấu vân tay (0 = giống hệt, khoảng 0,5 = không liên quan). */
export function fingerprintDistance(a: string, b: string): number {
  if (!a || a.length !== b.length) return 1;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (x) {
      diff += x & 1;
      x >>= 1;
    }
  }
  return diff / (a.length * 4);
}

/** Dưới ngưỡng này coi là cùng một video (đăng lại sẽ bị nền tảng xem là trùng). */
export const NEAR_DUPLICATE = 0.08;
