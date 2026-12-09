import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { run } from "../../media/ffmpeg";
import type { ClipRequest, KeyframeRequest, ProviderJobRef, ProviderJobStatus, VideoProvider } from "./types";

const exec = promisify(execFile);
const DIR = path.join(os.tmpdir(), "aff-studio-fake");

/**
 * Provider giả: sinh ảnh/clip thử bằng ffmpeg, không gọi mạng và không tốn
 * token. Dùng để chạy trọn dây chuyền khi chưa có tài khoản Muse và trong test.
 * Khung hình là ảnh sản phẩm đặt trên nền màu; clip đọc lời thoại bằng giọng
 * máy của macOS (nếu có) rồi im lặng tới hết 10 giây, giống một clip Muse thật.
 */
export class FakeVideoProvider implements VideoProvider {
  readonly id = "fake";
  readonly maxClipSeconds = 10;

  private async newFile(ext: string): Promise<{ jobId: string; file: string }> {
    await fs.mkdir(DIR, { recursive: true });
    const jobId = `fake-${crypto.randomBytes(6).toString("hex")}.${ext}`;
    return { jobId, file: path.join(DIR, jobId) };
  }

  private fileOf(ref: ProviderJobRef): string {
    return path.join(DIR, path.basename(ref.jobId));
  }

  async submitKeyframe(req: KeyframeRequest): Promise<ProviderJobRef> {
    const { jobId, file } = await this.newFile("jpg");
    const base = req.referenceImages.at(-1);
    const args = base
      ? ["-f", "lavfi", "-i", "color=c=0x2b4a44:s=1080x1920", "-i", base, "-filter_complex", "[1:v]scale=900:900:force_original_aspect_ratio=decrease[p];[0:v][p]overlay=(W-w)/2:(H-h)/2"]
      : ["-f", "lavfi", "-i", "testsrc2=size=1080x1920:rate=1"];
    await run("ffmpeg", ["-v", "error", ...args, "-frames:v", "1", "-y", file]);
    return { provider: this.id, jobId };
  }

  /** Đọc lời thoại bằng giọng tiếng Việt của macOS. Trả null nếu máy không có lệnh `say`. */
  private async speak(line: string): Promise<string | null> {
    if (!line.trim()) return null;
    const out = path.join(DIR, `say-${crypto.randomBytes(6).toString("hex")}.aiff`);
    try {
      await exec("say", ["-v", "Linh", "-r", "210", "-o", out, line], { timeout: 30_000 });
      return out;
    } catch {
      return null;
    }
  }

  async submitClip(req: ClipRequest): Promise<ProviderJobRef> {
    const { jobId, file } = await this.newFile("mp4");
    const seconds = String(Math.min(req.seconds, this.maxClipSeconds));
    const speech = await this.speak(req.spokenLine);
    const audio = speech ? ["-i", speech] : ["-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo"];
    await run("ffmpeg", [
      "-v", "error",
      "-loop", "1", "-i", req.keyframePath,
      ...audio,
      "-t", seconds,
      "-vf", "scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,fps=24,format=yuv420p",
      "-af", "apad",
      "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-ar", "44100",
      "-y", file,
    ]);
    if (speech) await fs.rm(speech, { force: true });
    return { provider: this.id, jobId };
  }

  async getStatus(ref: ProviderJobRef): Promise<ProviderJobStatus> {
    try {
      await fs.access(this.fileOf(ref));
      return { state: "done" };
    } catch {
      return { state: "failed", message: `Không còn tệp thử ${ref.jobId}`, reason: "other" };
    }
  }

  async download(ref: ProviderJobRef, destBase: string): Promise<string> {
    const dest = `${destBase}${path.extname(ref.jobId)}`;
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.copyFile(this.fileOf(ref), dest);
    // Tệp tạm chỉ cần tới lúc này.
    await fs.rm(this.fileOf(ref), { force: true });
    return dest;
  }
}
