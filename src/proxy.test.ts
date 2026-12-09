import { describe, expect, it } from "vitest";
import { isAllowed } from "./proxy";

const req = (over: Partial<Parameters<typeof isAllowed>[0]> = {}) => ({ method: "GET", host: "127.0.0.1:3000", origin: null, fetchSite: null, ...over });

describe("chặn truy cập không phải từ máy này", () => {
  it("nhận địa chỉ nội bộ ở mọi cổng", () => {
    for (const host of ["127.0.0.1:3000", "localhost:3210", "[::1]:3000", "LOCALHOST:3000"]) expect(isAllowed(req({ host })), host).toBe(true);
  });

  it("từ chối tên miền lạ trỏ về máy này (DNS rebinding)", () => {
    for (const host of ["attacker.com:3000", "127.0.0.1.attacker.com", "localhost.attacker.com:3000", null, ""]) {
      expect(isAllowed(req({ host })), String(host)).toBe(false);
    }
    expect(isAllowed(req({ method: "POST", host: "attacker.com:3000", origin: "http://attacker.com:3000" }))).toBe(false);
  });

  it("từ chối request ghi từ trang khác", () => {
    expect(isAllowed(req({ method: "POST", origin: "http://127.0.0.1:3000", fetchSite: "same-origin" }))).toBe(true);
    expect(isAllowed(req({ method: "POST", origin: "https://evil.example" }))).toBe(false);
    expect(isAllowed(req({ method: "POST", origin: "http://127.0.0.1:9999" }))).toBe(false);
    expect(isAllowed(req({ method: "POST", origin: "null" }))).toBe(false);
    expect(isAllowed(req({ method: "POST", fetchSite: "cross-site" }))).toBe(false);
  });
});
