import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Thư mục dữ liệu riêng cho bài test, đặt trước khi các module đọc env.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "aff-e2e-"));
vi.stubEnv("DATA_DIR", dataDir);
vi.stubEnv("ANTHROPIC_API_KEY", "");
vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "");
vi.stubEnv("HOME", dataDir);

const { openDb } = await import("../db");
const { jobs, pages, posts, products, scenes, videos } = await import("../db/schema");
const { claimNext } = await import("../jobs/queue");
const { runJob } = await import("../jobs/worker");
const { probe } = await import("../media/ffmpeg");
const { absPath, mediaRel, ensureDirFor } = await import("../media/store");
const { startBuild } = await import("./build");
const { approveVideo, buildCaption, reviewBlockers, scheduleApproved } = await import("./publish");
const { createVideos } = await import("./script");

const db = openDb(":memory:");

/** Chạy hàng đợi tới khi hết việc, như worker thật nhưng không chờ đồng hồ. */
async function drain(maxSteps = 400): Promise<void> {
  for (let i = 0; i < maxSteps; i++) {
    const job = claimNext(db, "test", Date.now() + 3_600_000);
    if (!job) return;
    await runJob(db, job);
  }
  throw new Error("Hàng đợi không cạn");
}

beforeAll(async () => {
  const img = await ensureDirFor(mediaRel("products", "bep.jpg"));
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=c=orange:s=600x600", "-frames:v", "1", "-y", img]);
});

afterAll(() => fs.rmSync(dataDir, { recursive: true, force: true }));

describe("dây chuyền với provider giả", () => {
  let videoIds: number[] = [];

  it("viết kịch bản theo mẫu khi chưa có Claude, mỗi góc một video khác lời", async () => {
    const productId = db
      .insert(products)
      .values({
        name: "Bếp nướng điện không khói",
        facts: "Công suất 1500W. Khay nướng chống dính tháo rời được. Điều chỉnh 5 mức nhiệt. Bảo hành 12 tháng",
        images: [mediaRel("products", "bep.jpg")],
        affiliateUrl: "https://s.shopee.vn/abc",
        priceMin: 459000,
      })
      .returning()
      .get().id;
    videoIds = createVideos(db, { productId, characterId: null, outfitId: null, angles: ["van-de", "mo-hop"], provider: "fake", reviewKeyframes: false });
    await drain();

    const [a, b] = videoIds.map((id) => db.select().from(scenes).where(eq(scenes.videoId, id)).orderBy(asc(scenes.idx)).all());
    expect(a).toHaveLength(3);
    expect(b).toHaveLength(3);
    expect(a[0].spokenLine).not.toBe(b[0].spokenLine);
    expect(a.at(-1)!.spokenLine).toContain("bình luận");
    expect(db.select().from(videos).where(eq(videos.id, videoIds[0])).get()).toMatchObject({ status: "draft", scriptSource: "template", error: null });
    // Kịch bản mẫu chỉ dùng dữ kiện của sản phẩm nên không có lỗi chặn.
    expect(a.flatMap((s) => s.scriptFlags).filter((f) => f.severity === "block")).toEqual([]);
  }, 60_000);

  it("dựng khung hình, clip, kiểm tra và ghép thành video 1080×1920 có tiếng", async () => {
    const id = videoIds[0];
    expect(startBuild(db, id).queued).toBe(3);
    await drain();

    const video = db.select().from(videos).where(eq(videos.id, id)).get()!;
    expect(video).toMatchObject({ status: "qc", error: null });
    const list = db.select().from(scenes).where(eq(scenes.videoId, id)).all();
    expect(list.every((s) => s.keyframePath && s.clipPath && s.keyframeTask === null && s.clipTask === null)).toBe(true);
    expect(list.map((s) => s.status)).toEqual(["done", "done", "done"]);

    const info = await probe(absPath(video.finalPath!));
    expect(info).toMatchObject({ width: 1080, height: 1920, hasAudio: true });
    // Ba clip 10 giây; khoảng lặng ở đuôi mỗi cảnh được cắt nếu máy có giọng đọc.
    expect(info.durationSec).toBeGreaterThan(7);
    expect(info.durationSec).toBeLessThanOrEqual(30.5);
    expect(video.phash).toMatch(/^[0-9a-f]{48}$/);
    expect(db.select().from(jobs).all().filter((j) => j.status !== "done")).toEqual([]);
  }, 180_000);

  it("video chạy thử không duyệt được và không lên lịch được", async () => {
    const id = videoIds[0];
    expect(reviewBlockers(db, id).join(" ")).toContain("chạy thử");
    expect(() => approveVideo(db, id, { watched: true, linkChecked: true })).toThrow("chạy thử");

    // Kể cả khi trạng thái bị sửa tay trong DB, bộ xếp lịch vẫn từ chối.
    db.insert(pages).values({ fbPageId: "1", name: "Page thử" }).run();
    db.update(videos).set({ status: "approved" }).where(eq(videos.id, id)).run();
    const result = await scheduleApproved(db);
    expect(result.scheduled).toEqual([]);
    expect(result.skipped).toEqual([{ videoId: id, reason: "Video không đăng được." }]);
    expect(db.select().from(posts).all()).toEqual([]);
  });

  it("caption luôn có dòng công bố link tiếp thị và nhãn AI", () => {
    const caption = buildCaption({ title: "Bếp nướng tại nhà", caption: "", aiLabel: true }, { hashtags: ["GiaDungThongMinh", "#bep nuong"] });
    expect(caption).toContain("link tiếp thị liên kết");
    expect(caption).toContain("tạo bằng AI");
    expect(caption).toContain("#GiaDungThongMinh #bepnuong");
  });
});
