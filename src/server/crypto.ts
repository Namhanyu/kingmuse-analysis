import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { paths } from "./env";

// Khoá mã hoá token (page Facebook, tài khoản Muse) nằm trong data/secret.key,
// quyền 0600, không bao giờ rời máy. Mất tệp này thì phải nhập lại token.
let cachedKey: Buffer | null = null;

function loadKey(): Buffer {
  if (cachedKey) return cachedKey;
  fs.mkdirSync(path.dirname(paths.secretKey), { recursive: true, mode: 0o700 });
  if (!fs.existsSync(paths.secretKey)) {
    // Ghi ra tệp tạm rồi link sang tên thật: tiến trình khác (web/worker) hoặc
    // thấy tệp đầy đủ, hoặc chưa thấy gì, không bao giờ đọc phải tệp đang ghi dở.
    const tmp = `${paths.secretKey}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, crypto.randomBytes(32).toString("hex"), { mode: 0o600 });
    try {
      fs.linkSync(tmp, paths.secretKey);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }
  const key = Buffer.from(fs.readFileSync(paths.secretKey, "utf8").trim(), "hex");
  if (key.length !== 32) {
    throw new Error(`Khoá trong ${paths.secretKey} không hợp lệ (cần 32 byte hex).`);
  }
  cachedKey = key;
  return key;
}

/** Dấu vân tay một chiều của một giá trị bí mật, để phát hiện trùng mà không cần giải mã. */
export function fingerprint(value: string): string {
  return crypto.createHmac("sha256", loadKey()).update(value.trim().toLowerCase()).digest("hex").slice(0, 32);
}

/** AES-256-GCM. Kết quả: v1.<iv>.<tag>.<ciphertext> (base64url). */
export function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", loadKey(), iv, { authTagLength: 16 });
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv, cipher.getAuthTag(), data]
    .map((p) => (typeof p === "string" ? p : p.toString("base64url")))
    .join(".");
}

export function decryptSecret(token: string): string {
  const [version, iv, tag, data] = token.split(".");
  if (version !== "v1" || !iv || !tag || data === undefined) {
    throw new Error("Chuỗi mã hoá không đúng định dạng.");
  }
  const decipher = crypto.createDecipheriv("aes-256-gcm", loadKey(), Buffer.from(iv, "base64url"), { authTagLength: 16 });
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}

/** Hiển thị an toàn trên UI: chỉ lộ 4 ký tự cuối. */
export function maskSecret(plain: string): string {
  return plain.length <= 4 ? "••••" : `••••${plain.slice(-4)}`;
}
