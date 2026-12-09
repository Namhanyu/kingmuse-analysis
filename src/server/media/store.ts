import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { env } from "../env";

/**
 * Tệp media nằm trong data/media. DB chỉ lưu đường dẫn tương đối ("media/…")
 * để chuyển thư mục dữ liệu sang máy khác vẫn dùng được.
 */

const ROOT = "media";

export const mediaRel = (...parts: (string | number)[]) => path.posix.join(ROOT, ...parts.map(String));

/** Đổi đường dẫn tương đối trong DB thành đường dẫn thật; từ chối mọi đường dẫn thoát khỏi data/media. */
export function absPath(rel: string): string {
  const root = path.join(env.dataDir, ROOT);
  const full = path.resolve(env.dataDir, rel);
  if (full !== root && !full.startsWith(root + path.sep)) throw new Error("Đường dẫn media không hợp lệ.");
  return full;
}

export async function ensureDirFor(rel: string): Promise<string> {
  const full = absPath(rel);
  await fs.mkdir(path.dirname(full), { recursive: true });
  return full;
}

const KINDS = {
  image: { ext: [".jpg", ".jpeg", ".png", ".webp"], maxBytes: 12 * 1024 * 1024, label: "ảnh JPG, PNG hoặc WebP" },
  video: { ext: [".mp4", ".mov", ".webm"], maxBytes: 80 * 1024 * 1024, label: "video MP4, MOV hoặc WebM" },
} as const;

export class UploadError extends Error {}

/** Lưu tệp người dùng tải lên vào thư mục `relDir`, đặt tên ngẫu nhiên. Trả về đường dẫn tương đối. */
export async function saveUpload(file: File, relDir: string, kind: keyof typeof KINDS): Promise<string> {
  const rule = KINDS[kind];
  const ext = path.extname(file.name).toLowerCase();
  if (!rule.ext.includes(ext as never)) throw new UploadError(`"${file.name}" không phải ${rule.label}.`);
  if (file.size === 0) throw new UploadError(`"${file.name}" là tệp rỗng.`);
  if (file.size > rule.maxBytes) throw new UploadError(`"${file.name}" lớn hơn ${Math.round(rule.maxBytes / 1024 / 1024)} MB.`);
  const rel = path.posix.join(relDir, `${crypto.randomBytes(8).toString("hex")}${ext}`);
  await fs.writeFile(await ensureDirFor(rel), Buffer.from(await file.arrayBuffer()));
  return rel;
}

export async function removeMedia(rel: string | null | undefined): Promise<void> {
  if (!rel) return;
  await fs.rm(absPath(rel), { force: true, recursive: true });
}

export const CONTENT_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".txt": "text/plain; charset=utf-8",
};
