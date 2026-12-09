/**
 * Spike C — kiểm chứng Shopee Affiliate Open API.
 *
 * Chuẩn bị: SHOPEE_APP_ID, SHOPEE_APP_SECRET trong .env.local.
 * Chạy:     pnpm spike:shopee <link-sản-phẩm-shopee>
 * Không tốn gì, chỉ tạo một link rút gọn có Sub-ID.
 */
import { env } from "../../src/server/env";
import { ShopeeAffiliateClient } from "../../src/server/providers/shopee/openapi";

const [productUrl] = process.argv.slice(2);
if (!productUrl) {
  console.error("Cách dùng: pnpm spike:shopee <link-sản-phẩm-shopee>");
  process.exit(1);
}
if (!env.shopeeAppId || !env.shopeeAppSecret) {
  console.error("Thiếu SHOPEE_APP_ID hoặc SHOPEE_APP_SECRET trong .env.local");
  process.exit(1);
}

const client = new ShopeeAffiliateClient(env.shopeeAppId, env.shopeeAppSecret);

async function main() {
  console.log("1. Tạo link rút gọn với Sub-ID [affstudio, spike]");
  console.log("  link:", await client.generateShortLink(productUrl, ["affstudio", "spike"]));

  console.log("2. Đọc báo cáo chuyển đổi 7 ngày gần nhất (5 dòng đầu)");
  const end = Math.floor(Date.now() / 1000);
  const report = await client.query<unknown>(
    `query($start: Int64, $end: Int64) {
      conversionReport(purchaseTimeStart: $start, purchaseTimeEnd: $end, limit: 5) {
        nodes { purchaseTime conversionId totalCommission utmContent }
        pageInfo { hasNextPage }
      }
    }`,
    { start: end - 7 * 86400, end },
  );
  console.log(JSON.stringify(report, null, 2));
  console.log("\nNếu bước 2 báo sai tên trường, đối chiếu với affiliate.shopee.vn/open_api/list rồi báo lại để sửa câu truy vấn.");
}

main().catch((err) => {
  console.error(`\nSpike dừng: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
