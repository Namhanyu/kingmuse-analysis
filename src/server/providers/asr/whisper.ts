import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
const PROJECT = path.resolve("sidecar/asr");
const PYTHON = path.join(PROJECT, ".venv", "bin", "python");

/** Đã chạy `pnpm asr:setup` chưa. */
export const asrInstalled = () => fs.existsSync(PYTHON);

// Model chiếm nhiều RAM; chạy lần lượt từng tệp thay vì nhiều tiến trình cùng lúc.
let chain: Promise<unknown> = Promise.resolve();

/**
 * Nghe một clip và trả về lời nghe được. Trả null nếu chưa cài nhận dạng giọng
 * nói, để QC nói rõ là "chưa kiểm tra" thay vì coi như clip đạt.
 */
export function transcribe(file: string): Promise<string | null> {
  if (!asrInstalled()) return Promise.resolve(null);
  const job = chain.then(async () => {
    const { stdout } = await exec(PYTHON, [path.join(PROJECT, "transcribe.py"), path.resolve(file)], {
      timeout: 300_000,
      maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, HF_HUB_DISABLE_PROGRESS_BARS: "1", TOKENIZERS_PARALLELISM: "false" },
    });
    const line = stdout.trim().split("\n").at(-1) ?? "";
    return (JSON.parse(line) as { text: string }).text;
  });
  chain = job.catch(() => undefined);
  return job;
}
