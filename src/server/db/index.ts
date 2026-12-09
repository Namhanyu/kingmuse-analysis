import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { paths } from "../env";
import * as schema from "./schema";

export type Db = BetterSQLite3Database<typeof schema>;

/** Mở một kết nối và chạy migration. Dùng trực tiếp trong test với ":memory:". */
export function openDb(file: string): Db {
  // Thư mục dữ liệu chứa token đã mã hoá và khoá giải mã: chỉ chủ máy được đọc.
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const sqlite = new Database(file);
  // busy_timeout đặt trước tiên để mọi lệnh sau (kể cả bật WAL) đều biết chờ khi tệp đang bận.
  sqlite.pragma("busy_timeout = 5000");
  // WAL: web server và worker cùng mở một tệp mà không khoá nhau.
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  if (file !== ":memory:") fs.chmodSync(file, 0o600);
  const db = drizzle(sqlite, { schema });
  runMigrations(db);
  return db;
}

/** Web và worker có thể cùng khởi động lần đầu; bên chạy sau gặp "already exists" thì thử lại là thấy migration đã xong. */
function runMigrations(db: Db): void {
  for (let attempt = 1; ; attempt++) {
    try {
      migrate(db, { migrationsFolder: path.resolve("drizzle") });
      return;
    } catch (err) {
      if (attempt >= 3 || !/already exists|SQLITE_BUSY|database is locked/i.test(String(err))) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300 * attempt);
    }
  }
}

// Giữ một kết nối duy nhất qua các lần hot-reload của `next dev`.
const globalForDb = globalThis as unknown as { __affStudioDb?: Db };

export function getDb(): Db {
  globalForDb.__affStudioDb ??= openDb(paths.db);
  return globalForDb.__affStudioDb;
}

export { schema };
