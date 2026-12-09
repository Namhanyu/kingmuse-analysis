import { and, eq, inArray, lte } from "drizzle-orm";
import { decryptSecret } from "../../crypto";
import type { Db } from "../../db";
import { museAccounts, scenes, videos } from "../../db/schema";
import { env } from "../../env";
import { logEvent } from "../../log";
import { FakeVideoProvider } from "./fake";
import { MuseUseapiClient, MuseUseapiProvider } from "./muse-useapi";
import type { ProviderError, VideoProvider } from "./types";

/**
 * Kho tài khoản Muse. Tài khoản là vật tư tiêu hao: cái nào hết hạn mức hoặc bị
 * chặn thì tự cho nghỉ, việc chuyển sang tài khoản khác. Không có bước nào tìm
 * cách dùng tiếp một tài khoản đã bị dịch vụ từ chối.
 */

export type PickedAccount = { id: number; email: string };

/** Số việc đang chạy trên từng tài khoản, đếm từ các cảnh đang chờ kết quả. */
function inFlight(db: Db): Map<number, number> {
  const counts = new Map<number, number>();
  const busy = db.select({ status: scenes.status, keyframeTask: scenes.keyframeTask, clipTask: scenes.clipTask }).from(scenes).where(inArray(scenes.status, ["keyframing", "clipping"])).all();
  for (const s of busy) {
    const id = (s.status === "keyframing" ? s.keyframeTask : s.clipTask)?.accountId;
    if (id != null) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

/** Chọn tài khoản khoẻ đang rảnh nhất. "busy": có tài khoản khoẻ nhưng đều kín việc. "none": không còn tài khoản dùng được. */
export function pickMuseAccount(db: Db, now = Date.now()): PickedAccount | "busy" | "none" {
  // Tài khoản hết hạn mức tạm thời tự quay lại sau mốc nghỉ.
  db.update(museAccounts)
    .set({ status: "healthy", exhaustedUntil: null, lastError: null })
    .where(and(eq(museAccounts.status, "exhausted"), lte(museAccounts.exhaustedUntil, new Date(now))))
    .run();

  const healthy = db.select().from(museAccounts).where(and(eq(museAccounts.status, "healthy"), eq(museAccounts.transport, "useapi"))).all();
  if (healthy.length === 0) return "none";
  const load = inFlight(db);
  const free = healthy
    .filter((a) => a.credentialEnc && (load.get(a.id) ?? 0) < a.maxJobs)
    .sort((a, b) => (load.get(a.id) ?? 0) - (load.get(b.id) ?? 0) || (a.lastUsedAt?.getTime() ?? 0) - (b.lastUsedAt?.getTime() ?? 0));
  const chosen = free[0];
  if (!chosen) return "busy";
  db.update(museAccounts).set({ lastUsedAt: new Date(now) }).where(eq(museAccounts.id, chosen.id)).run();
  return { id: chosen.id, email: decryptSecret(chosen.credentialEnc!) };
}

export function museEmail(db: Db, accountId: number): string | null {
  const row = db.select({ credentialEnc: museAccounts.credentialEnc }).from(museAccounts).where(eq(museAccounts.id, accountId)).get();
  return row?.credentialEnc ? decryptSecret(row.credentialEnc) : null;
}

/** Cho một tài khoản nghỉ sau khi dịch vụ báo lỗi tài khoản. */
export function benchAccount(db: Db, accountId: number, err: Pick<ProviderError, "message" | "retryAt">, now = Date.now()): void {
  const account = db.select().from(museAccounts).where(eq(museAccounts.id, accountId)).get();
  if (!account || account.status === "disabled") return;
  // Hết hạn mức tuần thì tự quay lại; bị chặn hoặc mất đăng nhập thì phải có người xem.
  const temporary = /allowance|limit|hạn mức/i.test(err.message);
  db.update(museAccounts)
    .set(
      temporary
        ? { status: "exhausted", exhaustedUntil: new Date(err.retryAt ?? now + 12 * 3_600_000), lastError: err.message }
        : { status: "disabled", exhaustedUntil: null, lastError: err.message },
    )
    .where(eq(museAccounts.id, accountId))
    .run();
  logEvent(db, "muse", `Tài khoản Muse "${account.label}" ${temporary ? "hết hạn mức, tạm nghỉ" : "bị tắt"}: ${err.message}`, "warn");
}

export function museProvider(email: string): VideoProvider {
  if (!env.useapiToken) throw new Error("Thiếu USEAPI_TOKEN trong .env.local");
  return new MuseUseapiProvider(new MuseUseapiClient(env.useapiToken), email);
}

export const fakeProvider = () => new FakeVideoProvider();

/** Đường dựng mặc định cho video mới: tự động nếu có tài khoản Muse khoẻ, không thì thủ công. */
export function defaultProvider(db: Db): (typeof videos.$inferSelect)["provider"] {
  if (!env.useapiToken) return "manual";
  const n = db.select({ id: museAccounts.id }).from(museAccounts).where(and(eq(museAccounts.status, "healthy"), eq(museAccounts.transport, "useapi"))).all().length;
  return n > 0 ? "muse" : "manual";
}
