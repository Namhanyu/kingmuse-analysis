import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import type { NextRequest } from "next/server";
import { absPath, CONTENT_TYPES } from "@/server/media/store";

/** Phục vụ tệp trong data/media cho giao diện. Hỗ trợ Range để tua được video. */
export async function GET(request: NextRequest, ctx: RouteContext<"/media/[...path]">) {
  const { path: parts } = await ctx.params;
  let file: string;
  try {
    file = absPath(path.posix.join("media", ...parts.map(decodeURIComponent)));
  } catch {
    return new Response("Không tìm thấy", { status: 404 });
  }
  const type = CONTENT_TYPES[path.extname(file).toLowerCase()];
  const stat = await fs.stat(file).catch(() => null);
  if (!type || !stat?.isFile()) return new Response("Không tìm thấy", { status: 404 });

  const headers: Record<string, string> = {
    "Content-Type": type,
    "Accept-Ranges": "bytes",
    // Tên tệp ngẫu nhiên và không bao giờ ghi đè, nên trình duyệt giữ lại được lâu.
    "Cache-Control": "private, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
  };
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "");
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, stat.size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), stat.size - 1) : stat.size - 1;
    if (start > end || start >= stat.size) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${stat.size}` } });
    const stream = Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream;
    return new Response(stream, { status: 206, headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${stat.size}`, "Content-Length": String(end - start + 1) } });
  }
  return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, { headers: { ...headers, "Content-Length": String(stat.size) } });
}
