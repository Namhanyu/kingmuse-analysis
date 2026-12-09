import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { openDb, type Db } from "../db";
import { jobs } from "../db/schema";
import { backoffMs, claimNext, completeJob, deferJob, enqueue, failJob, heartbeat, PermanentJobError, releaseJob, requeueStale } from "./queue";

let db: Db;
const get = (id: number) => db.select().from(jobs).where(eq(jobs.id, id)).get()!;

beforeEach(() => {
  db = openDb(":memory:");
});

describe("hàng đợi job", () => {
  it("mỗi job chỉ được một worker nhận", () => {
    const id = enqueue(db, "t", { a: 1 });
    expect(claimNext(db, "w1")?.id).toBe(id);
    expect(claimNext(db, "w2")).toBeNull();
    expect(get(id)).toMatchObject({ status: "running", lockedBy: "w1", attempts: 1 });
  });

  it("ưu tiên cao chạy trước, cùng ưu tiên thì vào trước ra trước", () => {
    const a = enqueue(db, "t", {});
    const b = enqueue(db, "t", {});
    const urgent = enqueue(db, "t", {}, { priority: 10 });
    expect([claimNext(db, "w")?.id, claimNext(db, "w")?.id, claimNext(db, "w")?.id]).toEqual([urgent, a, b]);
  });

  it("job hẹn giờ không chạy trước giờ hẹn", () => {
    const now = 1_000_000;
    const id = enqueue(db, "t", {}, { runAfter: now + 5_000 });
    expect(claimNext(db, "w", now)).toBeNull();
    expect(claimNext(db, "w", now + 5_000)?.id).toBe(id);
  });

  it("lọc theo loại job", () => {
    enqueue(db, "a", {});
    const b = enqueue(db, "b", {});
    expect(claimNext(db, "w", Date.now(), ["b"])?.id).toBe(b);
  });

  it("lỗi tạm thời thì xếp lại có giãn cách, hết lượt thì thất bại", () => {
    const now = 1_000_000;
    const id = enqueue(db, "t", {}, { maxAttempts: 2, runAfter: now });

    const first = claimNext(db, "w", now)!;
    expect(failJob(db, first, new Error("mạng chập chờn"), now)).toBe("retry");
    expect(get(id)).toMatchObject({ status: "queued", error: "mạng chập chờn", lockedBy: null });
    expect(claimNext(db, "w", now + backoffMs(1) - 1)).toBeNull();

    const second = claimNext(db, "w", now + backoffMs(1))!;
    expect(second.attempts).toBe(2);
    expect(failJob(db, second, new Error("vẫn lỗi"), now)).toBe("failed");
    expect(get(id).status).toBe("failed");
  });

  it("lỗi vĩnh viễn không thử lại dù còn lượt", () => {
    const id = enqueue(db, "t", {}, { maxAttempts: 5 });
    expect(failJob(db, claimNext(db, "w")!, new PermanentJobError("vi phạm chính sách"))).toBe("failed");
    expect(get(id)).toMatchObject({ status: "failed", error: "vi phạm chính sách" });
  });

  it("job hoàn tất lưu kết quả và nhả khoá", () => {
    const id = enqueue(db, "t", {});
    expect(completeJob(db, claimNext(db, "w")!, { ok: true })).toBe(true);
    expect(get(id)).toMatchObject({ status: "done", result: { ok: true }, lockedBy: null });
  });

  it("lượt chạy cũ không ghi đè được sau khi job đã bị xếp lại cho lượt khác", () => {
    const now = 10_000_000;
    const id = enqueue(db, "t", {}, { runAfter: 0 });
    const old = claimNext(db, "w1", now - 600_000)!;
    expect(requeueStale(db, 300_000, now)).toBe(1);
    const fresh = claimNext(db, "w2", now + backoffMs(1))!;
    expect(fresh.attempts).toBe(2);

    // Worker cũ tỉnh dậy và báo kết quả muộn: mọi thao tác của nó đều vô hiệu.
    expect(completeJob(db, old, { late: true })).toBe(false);
    expect(failJob(db, old, new Error("muộn"))).toBe("lost");
    heartbeat(db, old, now + 999_999_999);
    expect(get(id)).toMatchObject({ status: "running", lockedBy: "w2", attempts: 2 });

    expect(completeJob(db, fresh, { ok: true })).toBe(true);
    // Job đã xong không bị lượt cũ làm sống lại.
    expect(failJob(db, old, new Error("muộn nữa"))).toBe("lost");
    expect(get(id)).toMatchObject({ status: "done", result: { ok: true } });
  });

  it("hoãn và trả job về hàng đợi không tính là một lần thử", () => {
    const now = 1_000_000;
    const id = enqueue(db, "t", {}, { runAfter: now, maxAttempts: 2 });
    for (let i = 0; i < 5; i++) deferJob(db, claimNext(db, "w", now + i * 10_000)!, 10_000, now + i * 10_000);
    expect(get(id)).toMatchObject({ status: "queued", attempts: 0 });
    expect(claimNext(db, "w", now + 49_999)).toBeNull();
    releaseJob(db, claimNext(db, "w", now + 50_000)!, now + 50_000);
    expect(get(id)).toMatchObject({ status: "queued", attempts: 0, lockedBy: null });
  });

  it("khoá chống trùng: việc đang chờ hoặc đang chạy không bị xếp thêm bản thứ hai", () => {
    const a = enqueue(db, "t", {}, { dedupeKey: "clip:1" });
    expect(enqueue(db, "t", {}, { dedupeKey: "clip:1" })).toBe(a);
    const job = claimNext(db, "w")!;
    expect(enqueue(db, "t", {}, { dedupeKey: "clip:1" })).toBe(a);
    completeJob(db, job, null);
    expect(enqueue(db, "t", {}, { dedupeKey: "clip:1" })).not.toBe(a);
  });

  it("job bị bỏ dở (worker chết) được xếp lại, job còn nhịp tim thì không", () => {
    const now = 10_000_000;
    const dead = enqueue(db, "t", {}, { runAfter: 0 });
    const alive = enqueue(db, "t", {}, { runAfter: 0 });
    claimNext(db, "w", now - 600_000);
    claimNext(db, "w", now - 1_000);
    expect(requeueStale(db, 300_000, now)).toBe(1);
    expect(get(dead).status).toBe("queued");
    expect(get(alive).status).toBe("running");
  });

  it("giãn cách thử lại tăng dần và có trần", () => {
    expect([1, 2, 3].map(backoffMs)).toEqual([30_000, 120_000, 480_000]);
    expect(backoffMs(20)).toBe(3_600_000);
  });
});
