import { headers } from "next/headers";
import { isAllowed } from "@/proxy";

/**
 * Gọi ở đầu mọi server action. Lặp lại kiểm tra của proxy.ts ngay tại nơi ghi dữ
 * liệu, để một thay đổi cấu hình proxy không vô tình mở cửa cho trang web khác.
 */
export async function assertLocalRequest(): Promise<void> {
  const h = await headers();
  const ok = isAllowed({ method: "POST", host: h.get("host"), origin: h.get("origin"), fetchSite: h.get("sec-fetch-site") });
  if (!ok) throw new Error("Yêu cầu không đến từ chính máy này.");
}
