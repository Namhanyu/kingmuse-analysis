import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { encryptSecret } from "../crypto";
import { openDb, type Db } from "../db";
import { museAccounts, products, scenes, videos } from "../db/schema";
import { benchAccount, pickMuseAccount } from "../providers/video/pool";

let db: Db;
const add = (label: string, over: Partial<typeof museAccounts.$inferInsert> = {}) =>
  db.insert(museAccounts).values({ label, transport: "useapi", credentialEnc: encryptSecret(`${label}@example.com`), maxJobs: 1, ...over }).returning().get().id;

beforeEach(() => {
  db = openDb(":memory:");
});

describe("kho tài khoản Muse", () => {
  it("không có tài khoản tự động nào thì trả none (tài khoản thủ công không tính)", () => {
    db.insert(museAccounts).values({ label: "tay", transport: "manual" }).run();
    expect(pickMuseAccount(db)).toBe("none");
  });

  it("chia việc cho tài khoản rảnh, kín việc thì báo busy", () => {
    const a = add("a");
    const b = add("b");
    const productId = db.insert(products).values({ name: "p" }).returning().get().id;
    const videoId = db.insert(videos).values({ productId }).returning().get().id;
    const occupy = (idx: number, accountId: number) =>
      db.insert(scenes).values({ videoId, idx, durationSec: 10, status: "clipping", clipTask: { provider: "muse-useapi", jobId: `j${idx}`, accountId, submittedAt: 0 } }).run();

    const first = pickMuseAccount(db, 1000);
    expect(first).toMatchObject({ id: a, email: "a@example.com" });
    occupy(0, a);
    expect(pickMuseAccount(db, 2000)).toMatchObject({ id: b });
    occupy(1, b);
    expect(pickMuseAccount(db, 3000)).toBe("busy");
  });

  it("hết hạn mức thì nghỉ có thời hạn rồi tự quay lại; bị chặn thì tắt hẳn", () => {
    const a = add("a");
    const b = add("b");
    benchAccount(db, a, { message: "useapi 412: used up their Muse allowance", retryAt: 10_000 }, 1000);
    benchAccount(db, b, { message: "useapi 596: Muse refused sign-in" }, 1000);

    expect(pickMuseAccount(db, 5000)).toBe("none");
    expect(pickMuseAccount(db, 10_001)).toMatchObject({ id: a });
    expect(db.select().from(museAccounts).where(eq(museAccounts.id, b)).get()).toMatchObject({ status: "disabled", lastError: "useapi 596: Muse refused sign-in" });
  });
});
