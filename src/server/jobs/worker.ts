import os from "node:os";
import { getDb, type Db } from "../db";
import { logEvent } from "../log";
import { beat, clearBeat } from "./heartbeat";
import { handlers, isJobType, onGiveUp, timeoutMs, type JobContext } from "./handlers";
import { claimNext, completeJob, DeferJob, deferJob, failJob, heartbeat, PermanentJobError, releaseJob, requeueStale, type Job } from "./queue";

const HEARTBEAT_MS = 30_000;
const STALE_MS = 5 * 60_000;
const IDLE_POLL_MS = 1_000;
/** Khi tắt, chờ job đang chạy tối đa chừng này rồi trả chúng về hàng đợi. */
const SHUTDOWN_GRACE_MS = 20_000;

export type JobOutcome = "done" | "deferred" | "retry" | "failed" | "lost" | "released";

class JobTimeout extends Error {}

/**
 * Chạy một job đã nhận. Không bao giờ ném lỗi ra ngoài: mọi kết cục đều được
 * ghi vào DB, để một job hỏng không kéo sập cả worker.
 */
export async function runJob(db: Db, job: Job, shutdown?: AbortSignal): Promise<JobOutcome> {
  const pulse = setInterval(() => {
    try {
      heartbeat(db, job);
    } catch {
      // DB đang bận: nhịp sau ghi lại.
    }
  }, HEARTBEAT_MS);
  const limit = isJobType(job.type) ? timeoutMs[job.type] : 60_000;
  const timeout = AbortSignal.timeout(limit);
  const signal = shutdown ? AbortSignal.any([timeout, shutdown]) : timeout;
  const ctx: JobContext = { db, jobId: job.id, attempt: job.attempts, signal };

  try {
    let result: unknown;
    try {
      if (!isJobType(job.type)) throw new PermanentJobError(`Loại job không tồn tại: ${job.type}`);
      const handler = handlers[job.type] as (payload: unknown, ctx: JobContext) => Promise<unknown>;
      // Handler không tôn trọng signal vẫn bị cắt ở đây, nên job treo không giữ chỗ mãi.
      result = await Promise.race([
        handler(job.payload, ctx),
        new Promise<never>((_, reject) => {
          const onAbort = () => reject(shutdown?.aborted ? new DeferJob(0, "worker đang tắt") : new JobTimeout(`Quá ${Math.round(limit / 1000)} giây chưa xong`));
          if (signal.aborted) onAbort();
          else signal.addEventListener("abort", onAbort, { once: true });
        }),
      ]);
    } catch (err) {
      if (err instanceof DeferJob) {
        if (shutdown?.aborted) {
          releaseJob(db, job);
          return "released";
        }
        deferJob(db, job, err.delayMs);
        return "deferred";
      }
      const outcome = failJob(db, job, err);
      if (outcome === "lost") return "lost";
      const message = err instanceof Error ? err.message : String(err);
      logEvent(db, "jobs", `Job #${job.id} (${job.type}) ${outcome === "retry" ? "lỗi, sẽ thử lại" : "thất bại"}: ${message}`, outcome === "retry" ? "warn" : "error");
      if (outcome === "failed" && isJobType(job.type)) {
        const hook = onGiveUp[job.type] as ((payload: unknown, message: string, ctx: JobContext) => unknown) | undefined;
        await hook?.(job.payload, message, ctx);
      }
      return outcome;
    }
    // Nằm ngoài khối try ở trên: handler đã xong thì lỗi khi ghi kết quả không được biến thành "chạy lại".
    return completeJob(db, job, result) ? "done" : "lost";
  } catch (err) {
    console.error(`[worker] không ghi được kết cục của job #${job.id}:`, err instanceof Error ? err.message : err);
    return "lost";
  } finally {
    clearInterval(pulse);
  }
}

export async function startWorker(opts: { concurrency?: number; signal?: AbortSignal } = {}): Promise<void> {
  const db = getDb();
  const concurrency = opts.concurrency ?? Math.max(1, Number(process.env.WORKER_CONCURRENCY) || 6);
  const workerId = `${os.hostname()}:${process.pid}`;
  const running = new Map<number, { job: Job; task: Promise<unknown> }>();
  const shutdown = new AbortController();
  let lastStaleCheck = 0;

  console.log(`[worker ${workerId}] bắt đầu, tối đa ${concurrency} job song song`);

  while (!opts.signal?.aborted) {
    let job: Job | null = null;
    try {
      beat();
      if (Date.now() - lastStaleCheck > 60_000) {
        const n = requeueStale(db, STALE_MS, Date.now(), [...running.keys()]);
        if (n) console.log(`[worker] xếp lại ${n} job bị bỏ dở`);
        lastStaleCheck = Date.now();
      }
      job = running.size < concurrency ? claimNext(db, workerId) : null;
    } catch (err) {
      // Thường là SQLITE_BUSY khi web đang ghi. Nghỉ một nhịp rồi thử lại, không thoát vòng lặp.
      console.error("[worker] lỗi khi lấy job:", err instanceof Error ? err.message : err);
    }
    if (job) {
      const claimed = job;
      const task = runJob(db, claimed, shutdown.signal).then((outcome) => {
        if (outcome !== "deferred") console.log(`[worker] job #${claimed.id} ${claimed.type} → ${outcome}`);
        running.delete(claimed.id);
      });
      running.set(claimed.id, { job: claimed, task });
      continue;
    }
    await new Promise((resolve) => setTimeout(resolve, IDLE_POLL_MS));
  }

  if (running.size) console.log(`[worker] đang dừng, chờ ${running.size} job tối đa ${SHUTDOWN_GRACE_MS / 1000} giây…`);
  const all = Promise.allSettled([...running.values()].map((r) => r.task));
  const graceful = await Promise.race([all.then(() => true), new Promise<false>((r) => setTimeout(() => r(false), SHUTDOWN_GRACE_MS))]);
  if (!graceful) {
    // Báo các job còn lại dừng; job nào vẫn chưa nhả thì trả về hàng đợi, không tính lần thử.
    shutdown.abort();
    await Promise.race([all, new Promise((r) => setTimeout(r, 3_000))]);
    for (const { job } of running.values()) {
      try {
        releaseJob(db, job);
      } catch {
        // requeueStale sẽ thu hồi sau.
      }
    }
  }
  clearBeat();
}
