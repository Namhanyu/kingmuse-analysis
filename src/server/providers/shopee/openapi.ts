import crypto from "node:crypto";

/**
 * Shopee Affiliate Open API (Việt Nam) — GraphQL.
 * Tài liệu chính thức: https://affiliate.shopee.vn/open_api/list
 * Cách ký và tên trường viết theo tài liệu cộng đồng (12/2026); CHƯA chạy với
 * AppID thật — kiểm chứng bằng `pnpm spike:shopee`.
 */

const ENDPOINT = "https://open-api.affiliate.shopee.vn/graphql";

/** Chữ ký = SHA256(AppId + Timestamp + Payload + Secret), Timestamp tính bằng giây. */
export function signRequest(appId: string, secret: string, payload: string, timestampSec: number): string {
  const signature = crypto.createHash("sha256").update(`${appId}${timestampSec}${payload}${secret}`).digest("hex");
  return `SHA256 Credential=${appId}, Timestamp=${timestampSec}, Signature=${signature}`;
}

export class ShopeeApiError extends Error {}

export class ShopeeAffiliateClient {
  constructor(
    private readonly appId: string,
    private readonly secret: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  async query<T>(query: string, variables?: Record<string, unknown>): Promise<T> {
    // Chữ ký tính trên đúng chuỗi body gửi đi, nên chỉ stringify một lần.
    const payload = JSON.stringify(variables ? { query, variables } : { query });
    const res = await this.fetchImpl(ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: signRequest(this.appId, this.secret, payload, Math.floor(this.now() / 1000)),
      },
      body: payload,
      signal: AbortSignal.timeout(30_000),
    });
    const body = (await res.json().catch(() => ({}))) as { data?: T; errors?: { message: string; extensions?: { code?: number } }[] };
    if (!res.ok || body.errors?.length) {
      const first = body.errors?.[0];
      throw new ShopeeApiError(`Shopee API lỗi${first?.extensions?.code ? ` ${first.extensions.code}` : ` HTTP ${res.status}`}: ${first?.message ?? res.statusText}`);
    }
    if (!body.data) throw new ShopeeApiError("Shopee API không trả dữ liệu");
    return body.data;
  }

  /** Tạo link rút gọn có gắn Sub-ID (tối đa 5) để biết đơn đến từ page/video nào. */
  async generateShortLink(originUrl: string, subIds: string[] = []): Promise<string> {
    if (subIds.length > 5) throw new Error("Shopee chỉ cho tối đa 5 Sub-ID mỗi link.");
    const data = await this.query<{ generateShortLink: { shortLink: string } }>(
      `mutation($input: ShortLinkInput!) { generateShortLink(input: $input) { shortLink } }`,
      { input: { originUrl, subIds: subIds.map(sanitizeSubId) } },
    );
    return data.generateShortLink.shortLink;
  }
}

/** Sub-ID chỉ nên gồm chữ không dấu và số để Shopee không cắt bỏ. */
export function sanitizeSubId(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/[^a-zA-Z0-9]/g, "")
    .slice(0, 50);
}
