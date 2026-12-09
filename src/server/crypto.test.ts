import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";

beforeAll(() => {
  vi.stubEnv("DATA_DIR", fs.mkdtempSync(path.join(os.tmpdir(), "aff-crypto-")));
});

describe("mã hoá token", () => {
  it("mã hoá rồi giải mã ra đúng chuỗi gốc, mỗi lần mã hoá ra kết quả khác nhau", async () => {
    const { encryptSecret, decryptSecret } = await import("./crypto");
    const a = encryptSecret("EAAG-token-bí-mật");
    const b = encryptSecret("EAAG-token-bí-mật");
    expect(a).not.toBe(b);
    expect(a).not.toContain("EAAG");
    expect(decryptSecret(a)).toBe("EAAG-token-bí-mật");
  });

  it("phát hiện dữ liệu bị sửa", async () => {
    const { encryptSecret, decryptSecret } = await import("./crypto");
    const parts = encryptSecret("abc").split(".");
    parts[3] = Buffer.from("xyz").toString("base64url");
    expect(() => decryptSecret(parts.join("."))).toThrow();
  });

  it("che token khi hiển thị", async () => {
    const { maskSecret } = await import("./crypto");
    expect(maskSecret("EAAG1234567890")).toBe("••••7890");
    expect(maskSecret("abc")).toBe("••••");
  });
});
