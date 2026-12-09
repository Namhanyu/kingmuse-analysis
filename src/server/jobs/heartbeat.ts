import fs from "node:fs";
import { paths } from "../env";

/** Tệp nhịp tim: worker ghi liên tục, trang web đọc để biết worker có đang chạy không. */
const file = () => `${paths.db}.worker`;
const ALIVE_MS = 10_000;

export const beat = () => fs.writeFileSync(file(), String(Date.now()));
export const clearBeat = () => fs.rmSync(file(), { force: true });

export function workerAlive(now = Date.now()): boolean {
  try {
    return now - fs.statSync(file()).mtimeMs < ALIVE_MS;
  } catch {
    return false;
  }
}
