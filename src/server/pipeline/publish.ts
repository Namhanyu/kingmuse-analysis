import fs from "node:fs/promises";
import path from "node:path";
import { and, asc, eq, gte, inArray, ne } from "drizzle-orm";
import { decryptSecret } from "../crypto";
import type { Db } from "../db";
import { pages, posts, products, scenes, videos } from "../db/schema";
import { env } from "../env";
import { DeferJob, enqueue, PermanentJobError } from "../jobs/queue";
import { logEvent } from "../log";
import { fingerprintDistance, NEAR_DUPLICATE } from "../media/analyze";
import { absPath } from "../media/store";
import { FacebookPageClient, GraphApiError } from "../providers/facebook/graph";
import { sanitizeSubId, ShopeeAffiliateClient } from "../providers/shopee/openapi";
import { MIN_LEAD_MS, planSchedule, vnDayStart, type PageRule } from "./scheduler";

/**
 * Từ video đã ghép tới bài trên page: cổng duyệt, xếp lịch, đăng Reel, comment
 * link. Không video nào tới được bước đăng nếu chưa qua `approveVideo`.
 */

const DAY_MS = 86_400_000;
/** Quá giờ đăng chừng này mà chưa đăng được thì không đăng bù, để bài không dồn cục. */
const LATE_LIMIT_MS = 45 * 60_000;
const MAX_REEL_SECONDS = 90;
const MIN_REEL_SECONDS = 4;

type Video = typeof videos.$inferSelect;
type Page = typeof pages.$inferSelect;

// ---------- Cổng duyệt ----------

/** Những lý do video chưa duyệt được. Rỗng nghĩa là duyệt được. */
export function reviewBlockers(db: Db, videoId: number): string[] {
  const video = db.select().from(videos).where(eq(videos.id, videoId)).get();
  if (!video) return ["Video không tồn tại."];
  const out: string[] = [];
  if (video.provider === "fake") out.push("Đây là video chạy thử với hình giả, chỉ để kiểm tra dây chuyền. Không duyệt và không đăng được.");
  if (!video.finalPath) out.push("Video chưa ghép xong.");
  if (video.durationSec && (video.durationSec > MAX_REEL_SECONDS || video.durationSec < MIN_REEL_SECONDS)) {
    out.push(`Video dài ${video.durationSec.toFixed(0)} giây. Reels nhận video từ ${MIN_REEL_SECONDS} đến ${MAX_REEL_SECONDS} giây.`);
  }
  const list = db.select().from(scenes).where(eq(scenes.videoId, videoId)).orderBy(asc(scenes.idx)).all();
  for (const s of list) {
    const blocking = [...s.scriptFlags, ...s.qcFlags].filter((f) => f.severity === "block");
    if (blocking.length && !s.flagsAccepted) out.push(`Cảnh ${s.idx + 1} còn ${blocking.length} lỗi chưa xử lý: ${blocking[0].detail}`);
  }
  if (video.phash) {
    const others = db
      .select({ id: videos.id, phash: videos.phash })
      .from(videos)
      .where(and(ne(videos.id, videoId), inArray(videos.status, ["approved", "scheduled", "posted"])))
      .all();
    const twin = others.find((o) => o.phash && fingerprintDistance(o.phash, video.phash!) < NEAR_DUPLICATE);
    if (twin) out.push(`Hình ảnh gần như trùng với video #${twin.id} đã duyệt. Đăng hai video giống nhau dễ bị coi là nội dung lặp.`);
  }
  return out;
}

export function approveVideo(db: Db, videoId: number, confirm: { watched: boolean; linkChecked: boolean }): void {
  const video = db.select().from(videos).where(eq(videos.id, videoId)).get();
  if (!video) throw new Error("Video không tồn tại.");
  if (video.status !== "qc") throw new Error("Chỉ duyệt được video đang chờ duyệt.");
  const blockers = reviewBlockers(db, videoId);
  if (blockers.length) throw new Error(blockers[0]);
  if (!confirm.watched) throw new Error("Xác nhận bạn đã xem hết video.");
  if (!confirm.linkChecked) throw new Error("Xác nhận link tiếp thị đúng với sản phẩm trong video.");
  db.update(videos).set({ status: "approved", approvedAt: new Date() }).where(eq(videos.id, videoId)).run();
  logEvent(db, "video", `Duyệt video #${videoId}`);
}

export function unapproveVideo(db: Db, videoId: number): void {
  const res = db.update(videos).set({ status: "qc", approvedAt: null }).where(and(eq(videos.id, videoId), eq(videos.status, "approved"))).run();
  if (!res.changes) throw new Error("Chỉ bỏ duyệt được video đã duyệt và chưa lên lịch. Huỷ bài trên lịch trước.");
}

export function rejectVideo(db: Db, videoId: number): void {
  const res = db.update(videos).set({ status: "rejected", approvedAt: null }).where(and(eq(videos.id, videoId), inArray(videos.status, ["draft", "generating", "qc"]))).run();
  if (!res.changes) throw new Error("Không bỏ được video đã duyệt hoặc đã lên lịch.");
}

// ---------- Xếp lịch ----------

const DISCLOSURE = "Bài có link tiếp thị liên kết: mình nhận hoa hồng khi bạn mua qua link, giá bạn trả không đổi.";
const AI_NOTE = "Hình ảnh trong video được tạo bằng AI.";

export function buildCaption(video: Pick<Video, "title" | "caption" | "aiLabel">, page: Pick<Page, "hashtags">): string {
  const tags = page.hashtags.map((t) => `#${t.replace(/^#+/, "").replace(/\s+/g, "")}`).filter((t) => t.length > 1);
  return [video.caption.trim() || video.title.trim(), [DISCLOSURE, video.aiLabel ? AI_NOTE : ""].filter(Boolean).join(" "), tags.join(" ")].filter(Boolean).join("\n\n");
}

export const buildComment = (productName: string, link: string) => `${productName}\nXem giá và đặt hàng tại đây: ${link}`;

const toRule = (p: Page): PageRule => ({
  id: p.id,
  name: p.name,
  dailyCap: p.dailyCap,
  minGapMinutes: p.minGapMinutes,
  slots: p.slots,
  warmupStartedAt: p.warmupStartedAt?.getTime() ?? null,
  paused: p.paused,
});

/** Link tiếp thị cho một bài: tạo link riêng có Sub-ID nếu có Shopee Open API, không thì dùng link dán tay của sản phẩm. */
async function linkFor(product: typeof products.$inferSelect, subIds: string[]): Promise<{ url: string | null; subId: string | null; note?: string }> {
  if (env.shopeeAppId && env.shopeeAppSecret && product.shopeeUrl) {
    try {
      const url = await new ShopeeAffiliateClient(env.shopeeAppId, env.shopeeAppSecret).generateShortLink(product.shopeeUrl, subIds);
      return { url, subId: subIds.map(sanitizeSubId).join("-") };
    } catch (err) {
      if (!product.affiliateUrl) return { url: null, subId: null, note: err instanceof Error ? err.message : String(err) };
    }
  }
  return { url: product.affiliateUrl, subId: null };
}

export type ScheduleResult = { scheduled: { postId: number; videoId: number; pageName: string; at: number }[]; skipped: { videoId: number; reason: string }[]; pageNotes: string[] };

/** Chia các video đã duyệt vào khung giờ trống của các page, theo đúng trần và khoảng cách của từng page. */
export async function scheduleApproved(db: Db, opts: { videoIds?: number[]; pageIds?: number[]; now?: number } = {}): Promise<ScheduleResult> {
  const now = opts.now ?? Date.now();
  const ready = db
    .select()
    .from(videos)
    .where(and(eq(videos.status, "approved"), opts.videoIds?.length ? inArray(videos.id, opts.videoIds) : undefined))
    .orderBy(asc(videos.approvedAt))
    .all();
  const result: ScheduleResult = { scheduled: [], skipped: [], pageNotes: [] };

  const productOf = new Map<number, typeof products.$inferSelect>();
  const candidates: Video[] = [];
  for (const v of ready) {
    const product = db.select().from(products).where(eq(products.id, v.productId)).get()!;
    productOf.set(v.id, product);
    if (v.provider === "fake" || !v.finalPath) result.skipped.push({ videoId: v.id, reason: "Video không đăng được." });
    else if (!product.affiliateUrl && !(product.shopeeUrl && env.shopeeAppId && env.shopeeAppSecret)) {
      result.skipped.push({ videoId: v.id, reason: `Sản phẩm "${product.name}" chưa có link tiếp thị.` });
    } else candidates.push(v);
  }

  const allPages = db.select().from(pages).where(opts.pageIds?.length ? inArray(pages.id, opts.pageIds) : undefined).all();
  if (allPages.length === 0) {
    for (const v of candidates) result.skipped.push({ videoId: v.id, reason: "Chưa có page nào." });
    return result;
  }
  const existing = db
    .select({ pageId: posts.pageId, at: posts.scheduledAt })
    .from(posts)
    .where(and(ne(posts.status, "cancelled"), gte(posts.scheduledAt, new Date(vnDayStart(now) - DAY_MS))))
    .all()
    .map((p) => ({ pageId: p.pageId, at: p.at.getTime() }));

  const plan = planSchedule({ videoIds: candidates.map((v) => v.id), pages: allPages.map(toRule), existing, now });
  for (const s of plan.skippedPages) result.pageNotes.push(`${allPages.find((p) => p.id === s.pageId)?.name}: ${s.reason}`);
  for (const id of plan.unassigned) result.skipped.push({ videoId: id, reason: "Không còn khung giờ trống trong 4 tuần tới." });

  for (const a of plan.assignments) {
    const video = candidates.find((v) => v.id === a.videoId)!;
    const page = allPages.find((p) => p.id === a.pageId)!;
    const product = productOf.get(video.id)!;
    const link = await linkFor(product, [page.name, `v${video.id}`]);
    if (!link.url) {
      result.skipped.push({ videoId: video.id, reason: `Không tạo được link tiếp thị: ${link.note ?? "thiếu link"}` });
      continue;
    }
    const postId = db.transaction((tx) => {
      const post = tx
        .insert(posts)
        .values({
          videoId: video.id,
          pageId: page.id,
          scheduledAt: new Date(a.at),
          caption: buildCaption(video, page),
          affiliateUrl: link.url,
          subId: link.subId,
          commentText: buildComment(product.name, link.url!),
          commentImageUrl: product.commentImageUrl,
        })
        .returning({ id: posts.id })
        .get();
      tx.update(videos).set({ status: "scheduled" }).where(eq(videos.id, video.id)).run();
      return post.id;
    });
    // Page có token: tải lên ngay và để Meta giữ lịch, bài vẫn lên dù máy này tắt. Page đăng tay: chờ người dùng.
    if (page.tokenEnc) enqueue(db, "post.publish", { postId }, { dedupeKey: `publish:${postId}`, maxAttempts: 4 });
    result.scheduled.push({ postId, videoId: video.id, pageName: page.name, at: a.at });
  }
  if (result.scheduled.length) logEvent(db, "schedule", `Xếp lịch ${result.scheduled.length} bài`);
  return result;
}

// ---------- Đăng ----------

function clientFor(page: Page): FacebookPageClient {
  if (!page.tokenEnc) throw new PermanentJobError(`Page "${page.name}" đăng tay, không có token.`);
  return new FacebookPageClient(page.fbPageId, decryptSecret(page.tokenEnc), env.fbGraphVersion);
}

function pausePage(db: Db, page: Page, reason: string): void {
  db.update(pages).set({ paused: true, pausedReason: reason }).where(eq(pages.id, page.id)).run();
  logEvent(db, "schedule", `Tạm dừng page "${page.name}": ${reason}`, "error");
}

/** Meta báo hạn chế page/app thì dừng page ngay và không thử lại; lỗi khác để hàng đợi thử lại. */
function onGraphError(db: Db, page: Page, err: unknown): never {
  if (err instanceof GraphApiError && err.shouldPausePage) {
    pausePage(db, page, err.message);
    throw new PermanentJobError(`Meta từ chối, đã tạm dừng page: ${err.message}`);
  }
  throw err;
}

function loadPost(db: Db, postId: number) {
  const post = db.select().from(posts).where(eq(posts.id, postId)).get();
  if (!post) return null;
  const page = db.select().from(pages).where(eq(pages.id, post.pageId)).get()!;
  const video = db.select().from(videos).where(eq(videos.id, post.videoId)).get()!;
  return { post, page, video };
}

/**
 * Tải video lên và lên lịch phía Meta. Chạy lại được: mã Reel được lưu ngay khi
 * Meta cấp, và lần chạy sau hỏi Meta xem Reel đó đã tới bước nào trước khi làm
 * tiếp, để một lần mất mạng không thành hai bài đăng.
 */
export async function publishPost(db: Db, postId: number, now = Date.now()): Promise<{ reelId: string } | { skipped: string }> {
  const ctx = loadPost(db, postId);
  if (!ctx) return { skipped: "bài không còn" };
  const { post, page, video } = ctx;
  if (post.status !== "queued" && post.status !== "uploading") return { skipped: `bài đang ở trạng thái ${post.status}` };
  if (video.status !== "scheduled" || video.provider === "fake" || !video.finalPath) throw new PermanentJobError("Video chưa được duyệt để đăng.");
  if (page.paused) throw new PermanentJobError(`Page "${page.name}" đang tạm dừng: ${page.pausedReason ?? ""}`);
  const at = post.scheduledAt.getTime();
  if (at < now - LATE_LIMIT_MS) throw new PermanentJobError("Đã quá giờ đăng. Bấm xếp lại để chọn khung giờ mới.");

  const client = clientFor(page);
  try {
    let reelId = post.reelId;
    let uploaded = false;
    if (reelId) {
      const status = (await client.getReelStatus(reelId).catch(() => null))?.status;
      const publishing = status?.publishing_phase?.status;
      if (publishing && publishing !== "not_started") {
        db.update(posts).set({ status: "scheduled", error: null }).where(eq(posts.id, postId)).run();
        enqueueComment(db, postId, at);
        return { reelId };
      }
      uploaded = status?.uploading_phase?.status === "complete";
      if (!uploaded) reelId = null; // Phiên tải lên dở dang: bỏ, mở phiên mới.
    }
    if (!reelId) {
      const start = await client.startReel();
      reelId = start.video_id;
      db.update(posts).set({ reelId, status: "uploading", error: null }).where(eq(posts.id, postId)).run();
      await client.uploadReel(start.upload_url, absPath(video.finalPath));
    }
    // Meta cần thời gian xử lý trước giờ hẹn; sát giờ quá thì đăng luôn.
    const mode = at - now > MIN_LEAD_MS / 2 ? ({ mode: "schedule", at: post.scheduledAt } as const) : ({ mode: "now" } as const);
    await client.finishReel(reelId, post.caption, mode);
    db.update(posts).set({ status: "scheduled", error: null }).where(eq(posts.id, postId)).run();
    enqueueComment(db, postId, at);
    logEvent(db, "schedule", `Đã gửi video #${video.id} lên page "${page.name}"`);
    return { reelId };
  } catch (err) {
    onGraphError(db, page, err);
  }
}

function enqueueComment(db: Db, postId: number, at: number): void {
  enqueue(db, "post.comment", { postId }, { dedupeKey: `comment:${postId}`, runAfter: Math.max(Date.now(), at) + 3 * 60_000, maxAttempts: 5 });
}

/** Sau giờ đăng: xác nhận Reel đã lên, lấy đường dẫn, rồi comment link tiếp thị. */
export async function commentPost(db: Db, postId: number, now = Date.now()): Promise<{ commentId: string | null } | { skipped: string }> {
  const ctx = loadPost(db, postId);
  if (!ctx) return { skipped: "bài không còn" };
  const { post, page, video } = ctx;
  if (post.status !== "scheduled" && post.status !== "published") return { skipped: `bài đang ở trạng thái ${post.status}` };
  if (!post.reelId) throw new PermanentJobError("Bài chưa có mã Reel.");
  const client = clientFor(page);
  try {
    if (post.status === "scheduled") {
      const info = await client.getReelStatus(post.reelId);
      const failed = info.status?.publishing_phase?.error?.message ?? info.status?.processing_phase?.error?.message;
      if (failed) throw new PermanentJobError(`Meta không đăng được Reel: ${failed}`);
      const live = info.status?.publishing_phase?.status === "complete" && info.status?.video_status !== "scheduled";
      if (!live) {
        if (now - post.scheduledAt.getTime() > 3 * 3_600_000) throw new PermanentJobError("Quá 3 giờ sau giờ hẹn mà Reel chưa lên. Kiểm tra trong Meta Business Suite.");
        throw new DeferJob(3 * 60_000, "Reel chưa lên");
      }
      db.update(posts).set({ status: "published", permalink: info.permalink_url ?? null, error: null }).where(eq(posts.id, postId)).run();
      db.update(videos).set({ status: "posted" }).where(eq(videos.id, video.id)).run();
      logEvent(db, "schedule", `Video #${video.id} đã lên page "${page.name}"`);
    }
    if (!post.affiliateUrl || page.paused) return { commentId: null };
    const commentId = await client.comment(post.reelId, post.commentText, post.commentImageUrl ?? undefined);
    db.update(posts).set({ status: "commented", commentId, error: null }).where(eq(posts.id, postId)).run();
    return { commentId };
  } catch (err) {
    onGraphError(db, page, err);
  }
}

export function failPost(db: Db, postId: number, message: string): void {
  db.update(posts).set({ error: message, status: "error" }).where(and(eq(posts.id, postId), inArray(posts.status, ["queued", "uploading"]))).run();
  // Reel đã lên mà comment hỏng: giữ trạng thái, chỉ ghi lỗi để người dùng comment tay.
  db.update(posts).set({ error: message }).where(and(eq(posts.id, postId), inArray(posts.status, ["scheduled", "published"]))).run();
}

// ---------- Thao tác của người dùng trên lịch ----------

/** Huỷ một bài. Nếu Reel đã nằm trên lịch của Meta thì gỡ luôn bên đó. Video quay về "đã duyệt". */
export async function cancelPost(db: Db, postId: number): Promise<void> {
  const ctx = loadPost(db, postId);
  if (!ctx) throw new Error("Bài không tồn tại.");
  const { post, page } = ctx;
  if (post.status === "published" || post.status === "commented") throw new Error("Bài đã lên page. Gỡ bài trực tiếp trên Facebook nếu cần.");
  if (post.reelId && page.tokenEnc) await clientFor(page).deleteVideo(post.reelId);
  db.transaction((tx) => {
    tx.update(posts).set({ status: "cancelled" }).where(eq(posts.id, postId)).run();
    tx.update(videos).set({ status: "approved" }).where(and(eq(videos.id, post.videoId), eq(videos.status, "scheduled"))).run();
  });
  logEvent(db, "schedule", `Huỷ bài #${postId}`);
}

/** Bài lỗi hoặc quá giờ: huỷ bài cũ rồi xếp video vào khung giờ trống kế tiếp. */
export async function reschedulePost(db: Db, postId: number): Promise<ScheduleResult> {
  const post = db.select().from(posts).where(eq(posts.id, postId)).get();
  if (!post) throw new Error("Bài không tồn tại.");
  await cancelPost(db, postId);
  return scheduleApproved(db, { videoIds: [post.videoId] });
}

/** Page đăng tay: người dùng báo đã tự đăng bài. */
export function markPostedManually(db: Db, postId: number, permalink: string | null): void {
  const post = db.select().from(posts).where(eq(posts.id, postId)).get();
  if (!post || !["queued", "error"].includes(post.status)) throw new Error("Bài này không ở trạng thái chờ đăng tay.");
  db.transaction((tx) => {
    tx.update(posts).set({ status: "commented", permalink, error: null }).where(eq(posts.id, postId)).run();
    tx.update(videos).set({ status: "posted" }).where(eq(videos.id, post.videoId)).run();
  });
  logEvent(db, "schedule", `Bài #${postId} đã đăng tay`);
}

/** Gói đăng tay: video, caption và comment đặt chung một thư mục để kéo thả vào Meta Business Suite. */
export async function exportPackage(db: Db, postId: number): Promise<string> {
  const ctx = loadPost(db, postId);
  const finalPath = ctx?.video.finalPath;
  if (!ctx || !finalPath) throw new Error("Bài chưa có video.");
  const { post, page, video } = ctx;
  if (video.provider === "fake") throw new Error("Video chạy thử không xuất được.");
  const dir = path.join(env.dataDir, "exports", `bai-${post.id}-video-${video.id}`);
  await fs.mkdir(dir, { recursive: true });
  await fs.copyFile(absPath(finalPath), path.join(dir, "video.mp4"));
  await fs.writeFile(path.join(dir, "caption.txt"), post.caption);
  await fs.writeFile(path.join(dir, "comment.txt"), post.commentText);
  const when = new Intl.DateTimeFormat("vi-VN", { dateStyle: "full", timeStyle: "short", timeZone: "Asia/Ho_Chi_Minh" }).format(post.scheduledAt);
  await fs.writeFile(
    path.join(dir, "huong-dan.txt"),
    [
      `Page: ${page.name}`,
      `Giờ đăng dự kiến: ${when}`,
      "",
      "1. Mở Meta Business Suite, tạo Thước phim (Reel) cho đúng page ở trên và tải video.mp4 lên.",
      "2. Dán nội dung caption.txt vào phần mô tả. Nếu Facebook gợi ý gắn thẻ sản phẩm Shopee, có thể gắn đúng sản phẩm này.",
      "3. Hẹn giờ theo giờ dự kiến hoặc đăng ngay.",
      "4. Khi bài đã lên, dán nội dung comment.txt vào bình luận đầu tiên.",
      "5. Quay lại Aff Studio, bấm \"Đã đăng\" ở bài này.",
    ].join("\n"),
  );
  return dir;
}
