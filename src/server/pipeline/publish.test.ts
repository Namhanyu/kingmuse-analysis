import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "aff-publish-"));
vi.stubEnv("DATA_DIR", dataDir);
vi.stubEnv("SHOPEE_APP_ID", "");

const { encryptSecret } = await import("../crypto");
const { openDb } = await import("../db");
const { jobs, pages, posts, products, scenes, videos } = await import("../db/schema");
const { claimNext } = await import("../jobs/queue");
const { runJob } = await import("../jobs/worker");
const { ensureDirFor, mediaRel } = await import("../media/store");
const { approveVideo, commentPost, publishPost, reviewBlockers, scheduleApproved } = await import("./publish");

type Db = ReturnType<typeof openDb>;
let db: Db;
let calls: { method: string; url: string; body: string }[];
let respond: (call: { method: string; url: string; body: string }) => unknown;

const NOW = Date.UTC(2026, 11, 9, 1, 0); // 08:00 giờ Việt Nam
const graphError = (code: number, message: string) => ({ __status: 400, error: { code, message } });

async function seed(over: { token?: boolean; paused?: boolean } = {}) {
  const productId = db.insert(products).values({ name: "Bếp nướng", facts: "Công suất 1500W", affiliateUrl: "https://s.shopee.vn/abc" }).returning().get().id;
  const rel = mediaRel("videos", "1", "final.mp4");
  fs.writeFileSync(await ensureDirFor(rel), "mp4-bytes");
  const videoId = db
    .insert(videos)
    .values({ productId, provider: "manual", status: "approved", title: "Bếp nướng tại nhà", finalPath: rel, durationSec: 28, approvedAt: new Date(NOW) })
    .returning()
    .get().id;
  const pageId = db
    .insert(pages)
    .values({ fbPageId: "p1", name: "Gia dụng", tokenEnc: over.token === false ? null : encryptSecret("PAGE_TOKEN"), paused: over.paused ?? false })
    .returning()
    .get().id;
  return { videoId, pageId };
}

beforeEach(() => {
  db = openDb(":memory:");
  calls = [];
  respond = () => ({});
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const call = { method: init.method ?? "GET", url: String(input), body: init.body instanceof URLSearchParams ? init.body.toString() : "" };
    calls.push(call);
    const r = respond(call) as { __status?: number };
    return new Response(JSON.stringify(r), { status: r.__status ?? 200 });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
afterAll(() => fs.rmSync(dataDir, { recursive: true, force: true }));

const post = (id: number) => db.select().from(posts).where(eq(posts.id, id)).get()!;
const starts = () => calls.filter((c) => c.body.includes("upload_phase=start")).length;

describe("cổng duyệt", () => {
  it("không duyệt được khi cảnh còn lỗi chặn, và phải xác nhận đã xem + đã kiểm link", async () => {
    const { videoId } = await seed();
    db.update(videos).set({ status: "qc" }).where(eq(videos.id, videoId)).run();
    const sceneId = db
      .insert(scenes)
      .values({ videoId, idx: 0, durationSec: 10, status: "flagged", qcFlags: [{ kind: "missing_words", severity: "block", detail: "Nghe thiếu 9/20 từ" }] })
      .returning()
      .get().id;
    expect(reviewBlockers(db, videoId)[0]).toContain("Cảnh 1");
    expect(() => approveVideo(db, videoId, { watched: true, linkChecked: true })).toThrow("Cảnh 1");

    db.update(scenes).set({ flagsAccepted: true }).where(eq(scenes.id, sceneId)).run();
    expect(() => approveVideo(db, videoId, { watched: true, linkChecked: false })).toThrow("link");
    expect(() => approveVideo(db, videoId, { watched: false, linkChecked: true })).toThrow("xem hết");
    approveVideo(db, videoId, { watched: true, linkChecked: true });
    expect(db.select().from(videos).where(eq(videos.id, videoId)).get()!.status).toBe("approved");
  });

  it("chặn video có hình gần trùng với video đã duyệt", async () => {
    const { videoId } = await seed();
    db.update(videos).set({ phash: "a".repeat(48) }).where(eq(videos.id, videoId)).run();
    const twin = db.insert(videos).values({ productId: 1, provider: "manual", status: "qc", finalPath: "media/x.mp4", phash: `${"a".repeat(47)}b` }).returning().get().id;
    expect(reviewBlockers(db, twin).join(" ")).toContain(`trùng với video #${videoId}`);
  });
});

describe("xếp lịch và đăng", () => {
  it("tải lên, lên lịch phía Meta, rồi comment link sau khi Reel lên", async () => {
    const { videoId } = await seed();
    const result = await scheduleApproved(db, { now: NOW });
    expect(result.scheduled).toHaveLength(1);
    const postId = result.scheduled[0].postId;
    expect(post(postId)).toMatchObject({ status: "queued", affiliateUrl: "https://s.shopee.vn/abc" });
    expect(post(postId).caption).toContain("link tiếp thị liên kết");
    expect(db.select().from(videos).where(eq(videos.id, videoId)).get()!.status).toBe("scheduled");

    respond = (c) => (c.body.includes("upload_phase=start") ? { video_id: "reel9", upload_url: "https://rupload.facebook.com/video-upload/v26.0/reel9" } : { success: true });
    await publishPost(db, postId, NOW);
    expect(post(postId)).toMatchObject({ status: "scheduled", reelId: "reel9" });
    const finish = calls.at(-1)!;
    expect(finish.body).toContain("video_state=SCHEDULED");
    expect(finish.body).toContain(`scheduled_publish_time=${Math.floor(post(postId).scheduledAt.getTime() / 1000)}`);
    // Token không bao giờ nằm trên URL.
    expect(calls.every((c) => !c.url.includes("PAGE_TOKEN"))).toBe(true);

    // Chưa tới giờ: Reel còn nằm trên lịch, chưa comment.
    respond = () => ({ status: { video_status: "scheduled", publishing_phase: { status: "not_started" } } });
    await expect(commentPost(db, postId, NOW)).rejects.toThrow("Reel chưa lên");
    expect(calls.some((c) => c.url.endsWith("/reel9/comments"))).toBe(false);

    respond = (c) => (c.method === "GET" ? { status: { video_status: "ready", publishing_phase: { status: "complete" } }, permalink_url: "https://fb.com/reel/9" } : { id: "c1" });
    await commentPost(db, postId, NOW);
    expect(post(postId)).toMatchObject({ status: "commented", commentId: "c1", permalink: "https://fb.com/reel/9" });
    expect(decodeURIComponent(calls.at(-1)!.body)).toContain("https://s.shopee.vn/abc");
    expect(db.select().from(videos).where(eq(videos.id, videoId)).get()!.status).toBe("posted");
  });

  it("chạy lại sau khi mất mạng giữa chừng không tạo bài thứ hai", async () => {
    await seed();
    const postId = (await scheduleApproved(db, { now: NOW })).scheduled[0].postId;

    // Lượt 1: Meta cấp mã Reel, tải lên xong, bước chốt lịch mất mạng.
    respond = (c) => {
      if (c.body.includes("upload_phase=start")) return { video_id: "reel1", upload_url: "https://rupload.facebook.com/video-upload/v26.0/reel1" };
      if (c.body.includes("upload_phase=finish")) return { __status: 500, error: { code: 2, message: "tạm lỗi" } };
      return { success: true };
    };
    await expect(publishPost(db, postId, NOW)).rejects.toThrow("tạm lỗi");
    expect(post(postId)).toMatchObject({ status: "uploading", reelId: "reel1" });

    // Lượt 2: hỏi Meta, thấy đã tải xong nên chỉ chốt lịch với đúng mã cũ.
    respond = (c) => (c.method === "GET" ? { status: { uploading_phase: { status: "complete" }, publishing_phase: { status: "not_started" } } } : { success: true });
    await publishPost(db, postId, NOW);
    expect(starts()).toBe(1);
    expect(post(postId)).toMatchObject({ status: "scheduled", reelId: "reel1" });

    // Lượt 3 (job bị gọi thừa): không gọi Meta nữa.
    const before = calls.length;
    expect(await publishPost(db, postId, NOW)).toEqual({ skipped: "bài đang ở trạng thái scheduled" });
    expect(calls.length).toBe(before);
  });

  it("Meta báo hạn chế thì tạm dừng page, đánh dấu bài lỗi và không thử lại", async () => {
    // Worker đọc đồng hồ thật, nên cố định đồng hồ về lúc xếp lịch.
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    const { pageId } = await seed();
    const postId = (await scheduleApproved(db, { now: NOW })).scheduled[0].postId;
    respond = () => graphError(368, "The action attempted has been deemed abusive");

    const job = claimNext(db, "test")!;
    expect(job.type).toBe("post.publish");
    expect(await runJob(db, job)).toBe("failed");
    expect(db.select().from(pages).where(eq(pages.id, pageId)).get()).toMatchObject({ paused: true });
    expect(post(postId)).toMatchObject({ status: "error" });
    expect(db.select().from(jobs).where(eq(jobs.id, job.id)).get()).toMatchObject({ status: "failed", attempts: 1 });

    // Page đang dừng không nhận thêm bài.
    db.update(posts).set({ status: "cancelled" }).where(eq(posts.id, postId)).run();
    db.update(videos).set({ status: "approved" }).run();
    const again = await scheduleApproved(db, { now: NOW });
    expect(again.scheduled).toEqual([]);
    expect(again.pageNotes[0]).toContain("tạm dừng");
  });

  it("quá giờ đăng thì không đăng bù", async () => {
    await seed();
    const postId = (await scheduleApproved(db, { now: NOW })).scheduled[0].postId;
    await expect(publishPost(db, postId, post(postId).scheduledAt.getTime() + 2 * 3_600_000)).rejects.toThrow("quá giờ đăng");
    expect(calls).toEqual([]);
  });

  it("page đăng tay chỉ xếp lịch, không gọi Meta; sản phẩm thiếu link thì không xếp", async () => {
    const { videoId } = await seed({ token: false });
    const result = await scheduleApproved(db, { now: NOW });
    expect(result.scheduled).toHaveLength(1);
    expect(db.select().from(jobs).all()).toEqual([]);

    db.update(posts).set({ status: "cancelled" }).run();
    db.update(videos).set({ status: "approved" }).where(eq(videos.id, videoId)).run();
    db.update(products).set({ affiliateUrl: null }).run();
    expect((await scheduleApproved(db, { now: NOW })).skipped[0].reason).toContain("chưa có link tiếp thị");
  });
});
