import { and, asc, desc, eq, inArray, lt, lte, notInArray } from "drizzle-orm";
import type { Db } from "../db";
import { jobs } from "../db/schema";

export type Job = typeof jobs.$inferSelect;

/** Lỗi không nên thử lại (ví dụ: vi phạm chính sách, tài khoản bị khoá). */
export class PermanentJobError extends Error {
  readonly permanent = true;
}

/**
 * Không phải lỗi: job chưa xong và muốn được gọi lại sau `delayMs` (ví dụ đang
 * chờ dịch vụ tạo hình). Không tính vào số lần thử, và không giữ chỗ của worker
 * trong lúc chờ.
 */
export class DeferJob extends Error {
  constructor(
    readonly delayMs: number,
    reason = "đang chờ",
  ) {
    super(reason);
  }
}

export type EnqueueOptions = {
  priority?: number;
  maxAttempts?: number;
  /** Thời điểm sớm nhất được chạy (ms). Mặc định: ngay. */
  runAfter?: number;
  /** Nếu đã có job cùng khoá đang chờ hoặc đang chạy thì không xếp thêm. */
  dedupeKey?: string;
};

/** Trả về id job mới, hoặc id job đang hoạt động có cùng `dedupeKey`. */
export function enqueue(db: Db, type: string, payload: unknown, opts: EnqueueOptions = {}): number {
  const row = db
    .insert(jobs)
    .values({
      type,
      payload,
      dedupeKey: opts.dedupeKey ?? null,
      priority: opts.priority ?? 0,
      maxAttempts: opts.maxAttempts ?? 3,
      runAfter: new Date(opts.runAfter ?? Date.now()),
    })
    .onConflictDoNothing()
    .returning({ id: jobs.id })
    .get();
  if (row) return row.id;
  return db
    .select({ id: jobs.id })
    .from(jobs)
    .where(and(eq(jobs.dedupeKey, opts.dedupeKey!), inArray(jobs.status, ["queued", "running"])))
    .get()!.id;
}

/** Đưa job đang chạy về hàng đợi để gọi lại sau, không tính là một lần thử. */
export function deferJob(db: Db, job: Pick<Job, "id" | "attempts" | "lockedBy">, delayMs: number, now = Date.now()): void {
  db.update(jobs)
    .set({ status: "queued", attempts: Math.max(0, job.attempts - 1), lockedAt: null, lockedBy: null, runAfter: new Date(now + delayMs) })
    .where(and(eq(jobs.id, job.id), eq(jobs.status, "running"), eq(jobs.attempts, job.attempts), job.lockedBy ? eq(jobs.lockedBy, job.lockedBy) : undefined))
    .run();
}

/**
 * Lấy job kế tiếp và khoá nó cho worker này. Chạy trong transaction IMMEDIATE
 * nên hai worker không bao giờ nhận cùng một job.
 */
export function claimNext(db: Db, workerId: string, now = Date.now(), types?: string[]): Job | null {
  return db.transaction(
    (tx) => {
      const ready = and(
        eq(jobs.status, "queued"),
        lte(jobs.runAfter, new Date(now)),
        types?.length ? inArray(jobs.type, types) : undefined,
      );
      const next = tx.select().from(jobs).where(ready).orderBy(desc(jobs.priority), asc(jobs.id)).limit(1).get();
      if (!next) return null;
      return tx
        .update(jobs)
        .set({ status: "running", lockedAt: new Date(now), lockedBy: workerId, attempts: next.attempts + 1 })
        .where(eq(jobs.id, next.id))
        .returning()
        .get();
    },
    { behavior: "immediate" },
  );
}

/**
 * Mọi thao tác kết thúc một lượt chạy đều kèm "hàng rào": chỉ có hiệu lực nếu
 * job vẫn đang chạy, do đúng worker này giữ, ở đúng lượt này. Nếu job đã bị
 * xếp lại (máy ngủ, mất nhịp tim) thì lượt cũ không được ghi đè lượt mới.
 */
type Lease = Pick<Job, "id" | "attempts" | "lockedBy">;
const held = (job: Lease) =>
  and(eq(jobs.id, job.id), eq(jobs.status, "running"), eq(jobs.attempts, job.attempts), job.lockedBy ? eq(jobs.lockedBy, job.lockedBy) : undefined);

/** false nếu worker này không còn giữ job (đã bị xếp lại cho lượt khác). */
export function completeJob(db: Db, job: Lease, result: unknown, now = Date.now()): boolean {
  let stored: unknown = null;
  try {
    // Kết quả không tuần tự hoá được không được phép làm job đã xong phải chạy lại.
    stored = result === undefined ? null : JSON.parse(JSON.stringify(result));
  } catch {
    stored = { note: "Kết quả không lưu được" };
  }
  const res = db
    .update(jobs)
    .set({ status: "done", result: stored, error: null, lockedAt: null, lockedBy: null, finishedAt: new Date(now) })
    .where(held(job))
    .run();
  return res.changes > 0;
}

/** Giãn cách thử lại: 30 giây, 2 phút, 8 phút… tối đa 1 giờ. */
export function backoffMs(attempt: number): number {
  return Math.min(30_000 * 4 ** Math.max(0, attempt - 1), 3_600_000);
}

/** Trả về "retry" nếu job được xếp lại, "failed" nếu đã hết lượt hoặc lỗi vĩnh viễn, "lost" nếu không còn giữ job. */
export function failJob(
  db: Db,
  job: Lease & Pick<Job, "maxAttempts">,
  error: unknown,
  now = Date.now(),
): "retry" | "failed" | "lost" {
  const message = error instanceof Error ? error.message : String(error);
  const permanent = error instanceof PermanentJobError;
  const retry = !permanent && job.attempts < job.maxAttempts;
  const res = db
    .update(jobs)
    .set(
      retry
        ? { status: "queued", error: message, lockedAt: null, lockedBy: null, runAfter: new Date(now + backoffMs(job.attempts)) }
        : { status: "failed", error: message, lockedAt: null, lockedBy: null, finishedAt: new Date(now) },
    )
    .where(held(job))
    .run();
  if (res.changes === 0) return "lost";
  return retry ? "retry" : "failed";
}

export function heartbeat(db: Db, job: Lease, now = Date.now()): void {
  db.update(jobs).set({ lockedAt: new Date(now) }).where(held(job)).run();
}

/**
 * Job đang "running" nhưng không còn nhịp tim (worker chết, mất điện) được đưa
 * lại hàng đợi. Lượt chạy dở vẫn tính vào attempts để job hỏng không lặp vô hạn.
 * `exceptIds`: job mà chính tiến trình này đang chạy (ví dụ vừa thức dậy sau khi
 * máy ngủ) thì không coi là bỏ dở.
 */
export function requeueStale(db: Db, staleMs: number, now = Date.now(), exceptIds: number[] = []): number {
  const stale = db
    .select()
    .from(jobs)
    .where(and(eq(jobs.status, "running"), lt(jobs.lockedAt, new Date(now - staleMs)), exceptIds.length ? notInArray(jobs.id, exceptIds) : undefined))
    .all();
  let n = 0;
  for (const job of stale) if (failJob(db, job, new Error("Worker dừng giữa chừng"), now) !== "lost") n++;
  return n;
}

/** Trả job đang chạy về hàng đợi khi worker tắt chủ động. Không tính là một lần thử. */
export function releaseJob(db: Db, job: Lease, now = Date.now()): void {
  db.update(jobs)
    .set({ status: "queued", attempts: Math.max(0, job.attempts - 1), lockedAt: null, lockedBy: null, runAfter: new Date(now) })
    .where(held(job))
    .run();
}
