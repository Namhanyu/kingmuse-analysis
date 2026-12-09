import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);

/**
 * Tải MỘT video công khai theo link người dùng dán vào, để phân tích bộ khung.
 *
 * Cố ý giới hạn: không nhận link kênh hay danh sách (chỉ lấy đúng một video),
 * không dùng cookie hay phiên đăng nhập của trình duyệt (video cần đăng nhập
 * thì không tải), và không tải video dài.
 */

export const MAX_DOWNLOAD_SECONDS = 180;

export class DownloadError extends Error {}

/** Chỉ nhận link http(s) tới một trang web công khai. */
export function parseVideoUrl(input: string): URL {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new DownloadError(`"${input.trim().slice(0, 60)}" không phải một đường link.`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new DownloadError("Link phải bắt đầu bằng https://");
  if (url.username || url.password) throw new DownloadError("Link không được chứa tên đăng nhập hay mật khẩu.");
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || /^[\d.]+$/.test(host) || host.includes(":")) throw new DownloadError("Link phải trỏ tới một trang web công khai.");
  return url;
}

export function ytdlpArgs(url: URL, destBase: string): string[] {
  return [
    "--ignore-config",
    "--no-playlist",
    "--playlist-items", "1",
    "--match-filter", `duration<=?${MAX_DOWNLOAD_SECONDS}`,
    "--max-filesize", "200M",
    "-f", "b[height<=720]/bv*[height<=720]+ba/b",
    "--merge-output-format", "mp4",
    "--no-progress",
    "--no-warnings",
    "--no-simulate",
    "--print", "after_move:filepath",
    "-o", `${destBase}.%(ext)s`,
    // Sau "--" mọi thứ đều là link, không thể bị hiểu thành tuỳ chọn.
    "--", url.href,
  ];
}

let availability: { at: number; ok: boolean } | null = null;

/** Máy đã cài yt-dlp chưa. Nhớ kết quả một phút để trang không phải gọi lệnh mỗi lần tải. */
export async function ytdlpAvailable(): Promise<boolean> {
  if (availability && Date.now() - availability.at < 60_000) return availability.ok;
  const ok = await exec("yt-dlp", ["--version"], { timeout: 15_000 }).then(() => true, () => false);
  availability = { at: Date.now(), ok };
  return ok;
}

/** Tải video về `destBase.<đuôi>` và trả về đường dẫn thật của tệp. */
export async function downloadVideo(url: URL, destBase: string): Promise<string> {
  await fs.mkdir(path.dirname(destBase), { recursive: true });
  let stdout: string;
  try {
    ({ stdout } = await exec("yt-dlp", ytdlpArgs(url, destBase), { timeout: 240_000, maxBuffer: 4 * 1024 * 1024 }));
  } catch (err) {
    const e = err as NodeJS.ErrnoException & { stderr?: string };
    if (e.code === "ENOENT") throw new DownloadError("Chưa cài yt-dlp. Cài bằng: brew install yt-dlp. Hoặc tải video về máy rồi chọn tệp.");
    const tail = (e.stderr ?? "").trim().split("\n").at(-1) ?? e.message;
    throw new DownloadError(`Không tải được video từ link: ${tail.replace(/^ERROR:\s*/, "").slice(0, 300)}`);
  }
  const printed = stdout.trim().split("\n").at(-1) ?? "";
  const dir = path.dirname(destBase);
  const found = printed && (await exists(printed)) ? printed : (await fs.readdir(dir)).filter((f) => f.startsWith(`${path.basename(destBase)}.`) && !f.endsWith(".part")).map((f) => path.join(dir, f))[0];
  if (!found) throw new DownloadError(`Link không cho ra video nào tải được: có thể video dài hơn ${MAX_DOWNLOAD_SECONDS / 60} phút, cần đăng nhập, hoặc link trỏ tới cả một kênh.`);
  return found;
}

const exists = (file: string) => fs.access(file).then(() => true, () => false);
