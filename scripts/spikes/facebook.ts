/**
 * Spike B — kiểm chứng đăng Reel + comment qua Graph API trên MỘT page thử.
 *
 * CẢNH BÁO: script này đăng một Reel thật lên page. Chỉ chạy với page thử.
 *
 * Chạy (token truyền qua biến môi trường để không nằm trong lịch sử lệnh):
 *   FB_PAGE_ID=... FB_PAGE_TOKEN=... pnpm spike:facebook <video.mp4> --dang-that
 *
 * Sau khi chạy: mở link Reel bằng một tài khoản Facebook KHÔNG có vai trò trên
 * Meta App để xem bài có hiển thị công khai không. Đó là câu hỏi chính của spike.
 */
import { env } from "../../src/server/env";
import { probe } from "../../src/server/media/ffmpeg";
import { FacebookPageClient } from "../../src/server/providers/facebook/graph";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
const { FB_PAGE_ID: pageId, FB_PAGE_TOKEN: token } = process.env;

if (!file || !pageId || !token) {
  console.error("Cách dùng: FB_PAGE_ID=... FB_PAGE_TOKEN=... pnpm spike:facebook <video.mp4> --dang-that");
  process.exit(1);
}

const client = new FacebookPageClient(pageId, token, env.fbGraphVersion);

async function main() {
  const page = await client.getPage();
  const info = await probe(file!);
  console.log(`Page: ${page.name} (${page.id})`);
  console.log(`Video: ${info.width}×${info.height}, ${info.durationSec.toFixed(1)} giây, ${info.hasAudio ? "có" : "KHÔNG có"} tiếng`);

  if (!args.includes("--dang-that")) {
    console.log("\nToken và page hợp lệ. Chưa đăng gì. Thêm --dang-that để đăng Reel thử lên page này.");
    return;
  }

  console.log("1. Tải lên và đăng Reel");
  const videoId = await client.publishReel(file!, "Bài thử từ Aff Studio (sẽ xoá).", { mode: "now" });
  console.log(`  video id: ${videoId}`);

  console.log("2. Chờ Meta xử lý");
  let permalink: string | undefined;
  for (let i = 0; i < 30; i++) {
    const s = await client.getReelStatus(videoId);
    const phase = s.status?.publishing_phase;
    console.log(`  trạng thái: ${s.status?.video_status ?? "?"} / đăng: ${phase?.status ?? "?"}`);
    if (phase?.error?.message) throw new Error(`Meta từ chối đăng: ${phase.error.message}`);
    if (s.status?.video_status === "ready" && phase?.status === "complete") {
      permalink = s.permalink_url;
      break;
    }
    await new Promise((r) => setTimeout(r, 10_000));
  }
  if (!permalink) throw new Error("Quá 5 phút Reel chưa lên. Kiểm tra trong Meta Business Suite.");

  console.log("3. Comment có link");
  console.log(`  comment id: ${await client.comment(videoId, "Link thử: https://shopee.vn")}`);
  console.log(`\nReel: https://www.facebook.com${permalink}`);
  console.log("Việc cần làm: mở link trên bằng tài khoản không có vai trò trên Meta App. Thấy bài = đạt. Sau đó xoá bài thử.");
}

main().catch((err) => {
  console.error(`\nSpike dừng: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
