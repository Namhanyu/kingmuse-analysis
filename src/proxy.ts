import { NextResponse, type NextRequest } from "next/server";

/**
 * App chỉ dành cho chính máy này. Server đã bind 127.0.0.1, nhưng một trang web
 * lạ vẫn có thể trỏ tên miền của nó về 127.0.0.1 (DNS rebinding) rồi đọc dữ
 * liệu và gọi server action như thể cùng nguồn. Chặn bằng cách chỉ nhận request
 * có Host là địa chỉ nội bộ, và từ chối mọi request ghi đến từ nguồn khác.
 *
 * Không đặt `matcher`: mọi đường dẫn (kể cả server action và /media) đều đi qua đây.
 */

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function hostnameOf(host: string | null): string | null {
  if (!host) return null;
  const h = host.trim().toLowerCase();
  if (h.startsWith("[")) return h.slice(0, h.indexOf("]") + 1) || null;
  return h.split(":")[0] || null;
}

export function isAllowed(req: { method: string; host: string | null; origin: string | null; fetchSite: string | null }): boolean {
  const hostname = hostnameOf(req.host);
  if (!hostname || !LOCAL_HOSTS.has(hostname)) return false;
  if (req.origin) {
    let originHost: string;
    try {
      originHost = new URL(req.origin).host.toLowerCase();
    } catch {
      return false; // "null" hoặc giá trị hỏng
    }
    if (originHost !== req.host!.trim().toLowerCase()) return false;
  }
  const safeMethod = req.method === "GET" || req.method === "HEAD";
  if (!safeMethod && req.fetchSite && req.fetchSite !== "same-origin" && req.fetchSite !== "none") return false;
  return true;
}

export function proxy(request: NextRequest) {
  const ok = isAllowed({
    method: request.method,
    host: request.headers.get("host"),
    origin: request.headers.get("origin"),
    fetchSite: request.headers.get("sec-fetch-site"),
  });
  if (!ok) return new NextResponse("Aff Studio chỉ nhận truy cập từ chính máy này.", { status: 403 });
  return NextResponse.next();
}
