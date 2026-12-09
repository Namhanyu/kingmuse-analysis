// Điểm khởi động của tiến trình worker: `pnpm worker`
import { startWorker } from "./worker";

const controller = new AbortController();
for (const sig of ["SIGINT", "SIGTERM"] as const) process.once(sig, () => controller.abort());

startWorker({ concurrency: Number(process.env.WORKER_CONCURRENCY) || 4, signal: controller.signal }).then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
