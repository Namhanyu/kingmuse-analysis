import { describe, expect, it } from "vitest";
import { sanitizeSubId, ShopeeAffiliateClient, ShopeeApiError, signRequest } from "./openapi";

describe("Shopee Affiliate Open API", () => {
  it("ký đúng công thức SHA256(AppId + Timestamp + Payload + Secret)", () => {
    // Giá trị cố định tính sẵn bằng `printf '%s' '1231700000000{"query":"q"}s3cret' | shasum -a 256`,
    // để test bắt được cả khi công thức trong code bị sửa sai.
    expect(signRequest("123", "s3cret", '{"query":"q"}', 1700000000)).toBe(
      "SHA256 Credential=123, Timestamp=1700000000, Signature=a4ed0439b7141445d7c1bf4bc0834d16706f88d7077ce3a18abb58a650177fc3",
    );
  });

  it("chữ ký khớp với đúng body được gửi đi", async () => {
    let sent: { auth: string; body: string } | undefined;
    const fetchImpl = (async (_url: RequestInfo | URL, init: RequestInit = {}) => {
      sent = { auth: (init.headers as Record<string, string>).Authorization, body: init.body as string };
      return Response.json({ data: { generateShortLink: { shortLink: "https://s.shopee.vn/abc" } } });
    }) as typeof fetch;
    const client = new ShopeeAffiliateClient("123", "s3cret", fetchImpl, () => 1700000000_000);

    expect(await client.generateShortLink("https://shopee.vn/product/1/2", ["Đồ Công Nghệ", "video-42"])).toBe("https://s.shopee.vn/abc");
    expect(sent!.auth).toBe(signRequest("123", "s3cret", sent!.body, 1700000000));
    expect(JSON.parse(sent!.body).variables.input).toEqual({ originUrl: "https://shopee.vn/product/1/2", subIds: ["DoCongNghe", "video42"] });
  });

  it("báo lỗi rõ khi Shopee trả errors", async () => {
    const fetchImpl = (async () => Response.json({ errors: [{ message: "Invalid Signature", extensions: { code: 10020 } }] })) as typeof fetch;
    await expect(new ShopeeAffiliateClient("1", "s", fetchImpl).generateShortLink("https://shopee.vn/x")).rejects.toThrow(
      new ShopeeApiError("Shopee API lỗi 10020: Invalid Signature"),
    );
  });

  it("không cho quá 5 Sub-ID", async () => {
    const client = new ShopeeAffiliateClient("1", "s", (async () => Response.json({})) as typeof fetch);
    await expect(client.generateShortLink("https://shopee.vn/x", ["a", "b", "c", "d", "e", "f"])).rejects.toThrow("tối đa 5");
  });

  it("Sub-ID bỏ dấu tiếng Việt và ký tự lạ", () => {
    expect(sanitizeSubId("Dân Công Nghệ #1")).toBe("DanCongNghe1");
  });
});
