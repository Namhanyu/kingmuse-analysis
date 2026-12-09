import type { Db } from "./db";
import { eventLog } from "./db/schema";

type Level = "info" | "warn" | "error";

/** Nhật ký hoạt động hiển thị trên UI. Không bao giờ ghi token hay khoá vào đây. */
export function logEvent(db: Db, scope: string, message: string, level: Level = "info", data?: unknown): void {
  db.insert(eventLog).values({ scope, level, message, data: data ?? null }).run();
}
