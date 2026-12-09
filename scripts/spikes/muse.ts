/**
 * Spike A — kiểm chứng Muse qua useapi.net bằng một tài khoản thật.
 *
 * Chuẩn bị: USEAPI_TOKEN trong .env.local; thêm tài khoản Muse ở trang Cài đặt.
 * Chạy:     pnpm spike:muse <email-muse> <ảnh-nhân-vật> <ảnh-sản-phẩm>
 * Kết quả:  data/spikes/muse/keyframe.* và clip.mp4, kèm thời gian từng bước.
 * Tốn:      1 ảnh + 1 video trong hạn mức của tài khoản Muse đó.
 */
import path from "node:path";
import { env, paths } from "../../src/server/env";
import { probe } from "../../src/server/media/ffmpeg";
import { MuseUseapiClient, MuseUseapiProvider } from "../../src/server/providers/video/muse-useapi";
import type { ProviderJobRef, VideoProvider } from "../../src/server/providers/video/types";

const [email, characterImage, productImage] = process.argv.slice(2);
if (!email || !characterImage || !productImage) {
  console.error("Cách dùng: pnpm spike:muse <email-muse> <ảnh-nhân-vật> <ảnh-sản-phẩm>");
  process.exit(1);
}
if (!env.useapiToken) {
  console.error("Thiếu USEAPI_TOKEN trong .env.local");
  process.exit(1);
}

const client = new MuseUseapiClient(env.useapiToken);
const provider: VideoProvider = new MuseUseapiProvider(client, email);
const outDir = path.join(paths.media, "..", "spikes", "muse");

async function waitFor(ref: ProviderJobRef, label: string): Promise<void> {
  const started = Date.now();
  for (;;) {
    const status = await provider.getStatus(ref);
    const secs = Math.round((Date.now() - started) / 1000);
    if (status.state === "done") return console.log(`  ${label}: xong sau ${secs} giây`);
    if (status.state === "failed") {
      throw new Error(`${label} thất bại${status.reason === "account" ? " (lỗi tài khoản)" : ""}: ${status.message}`);
    }
    if (secs > 900) throw new Error(`${label}: quá 15 phút chưa xong`);
    await new Promise((r) => setTimeout(r, 10_000));
  }
}

async function main() {
  console.log("1. Kiểm tra tài khoản");
  const account = await client.getAccount(email);
  console.log(`  sức khoẻ: ${account.health ?? "?"}, chặn video theo vùng: ${account.videoRegionBlocked ? "CÓ" : "không"}`);
  if (account.videoRegionBlocked) throw new Error("Muse đang tắt tạo video cho tài khoản này. Dừng spike.");

  console.log("2. Tạo khung hình đầu (nhân vật + sản phẩm)");
  const keyframe = await provider.submitKeyframe({
    prompt: "Người trong image_1 đứng trong sân nhà, hai tay cầm sản phẩm trong image_2 đưa về phía máy quay, mỉm cười.",
    referenceImages: [characterImage, productImage],
    aspect: "9:16",
  });
  await waitFor(keyframe, "khung hình");
  const keyframePath = await provider.download(keyframe, path.join(outDir, "keyframe"));
  console.log(`  lưu: ${keyframePath}`, await probe(keyframePath));

  console.log("3. Tạo clip có lời thoại tiếng Việt");
  const clip = await provider.submitClip({
    keyframePath,
    actionPrompt: "Nhân vật nhìn vào máy quay, giơ sản phẩm lên ngang ngực rồi gật đầu nhẹ.",
    spokenLine: "Cả nhà ơi, món này nhà em đang dùng, bền mà giá lại rất mềm.",
    voice: "tự nhiên, thân thiện, giọng miền Bắc",
    seconds: 10,
  });
  await waitFor(clip, "clip");
  const clipPath = await provider.download(clip, path.join(outDir, "clip"));
  console.log(`  lưu: ${clipPath}`, await probe(clipPath));

  const after = await client.getAccount(email);
  console.log("4. Hạn mức sau khi chạy:", JSON.stringify(after.quota ?? "(useapi không trả)"));
  console.log("\nTự kiểm tra bằng mắt và tai: mặt có giống nhân vật không, sản phẩm có đúng không, giọng Việt có tự nhiên và đủ lời không.");
}

main().catch((err) => {
  console.error(`\nSpike dừng: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
