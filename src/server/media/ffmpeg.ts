import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export async function run(bin: "ffmpeg" | "ffprobe", args: string[], timeoutMs = 600_000) {
  try {
    return await execFileAsync(bin, args, { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 });
  } catch (err) {
    const e = err as NodeJS.ErrnoException & { stderr?: string };
    if (e.code === "ENOENT") throw new Error(`Không tìm thấy ${bin}. Cài bằng: brew install ffmpeg`);
    const tail = (e.stderr ?? "").trim().split("\n").slice(-3).join(" | ");
    throw new Error(`${bin} lỗi: ${tail || e.message}`);
  }
}

export type MediaInfo = {
  durationSec: number;
  width: number | null;
  height: number | null;
  hasVideo: boolean;
  hasAudio: boolean;
};

export async function probe(file: string): Promise<MediaInfo> {
  const { stdout } = await run("ffprobe", [
    "-v", "error",
    "-show_entries", "format=duration:stream=codec_type,width,height",
    "-of", "json",
    // Đường dẫn tuyệt đối: không thể bị hiểu thành tuỳ chọn ("-x") hay giao thức ("concat:", "http:").
    "-i", path.resolve(file),
  ]);
  const data = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: { codec_type?: string; width?: number; height?: number }[];
  };
  const video = data.streams?.find((s) => s.codec_type === "video");
  return {
    durationSec: Number(data.format?.duration ?? 0),
    width: video?.width ?? null,
    height: video?.height ?? null,
    hasVideo: Boolean(video),
    hasAudio: Boolean(data.streams?.some((s) => s.codec_type === "audio")),
  };
}
