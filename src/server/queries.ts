import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { and, asc, count, desc, eq, inArray, ne } from "drizzle-orm";
import { connection } from "next/server";
import { getDb } from "./db";
import { characters, eventLog, jobs, museAccounts, outfits, pages, posts, products, referenceVideos, scenes, videos, videoStatuses } from "./db/schema";
import { env } from "./env";
import { workerAlive } from "./jobs/heartbeat";
import { BUILT_IN_ANGLES } from "./pipeline/angles";
import { keyframeRequest, loadScene } from "./pipeline/build";
import { reviewBlockers } from "./pipeline/publish";
import { capOn, vnDayStart } from "./pipeline/scheduler";
import { asrInstalled } from "./providers/asr/whisper";
import { ytdlpAvailable } from "./providers/download/ytdlp";
import { claudeConfigured } from "./providers/llm/script-writer";
import { buildClipPrompt } from "./providers/video/muse-useapi";

// Mọi hàm đọc dữ liệu gọi connection() trước: better-sqlite3 chạy đồng bộ nên
// nếu không, Next.js sẽ dựng sẵn trang lúc build với dữ liệu cũ.

export type VideoStatus = (typeof videoStatuses)[number];
/** Đường dẫn "media/…" trong DB cũng chính là URL (thêm dấu / ở đầu). */
export const mediaUrl = (rel: string | null | undefined) => (rel ? `/${rel}` : null);

/** Giờ hiện tại cho các component server (đọc đồng hồ là dữ liệu lúc chạy, không được dựng sẵn). */
export async function serverNow(): Promise<number> {
  await connection();
  return Date.now();
}

export async function getPipelineCounts(): Promise<Record<VideoStatus, number>> {
  await connection();
  const rows = getDb().select({ status: videos.status, n: count() }).from(videos).groupBy(videos.status).all();
  const counts = Object.fromEntries(videoStatuses.map((s) => [s, 0])) as Record<VideoStatus, number>;
  for (const row of rows) counts[row.status] = row.n;
  return counts;
}

async function ffmpegVersion(): Promise<string | null> {
  try {
    const { stdout } = await promisify(execFile)("ffmpeg", ["-version"]);
    return stdout.match(/ffmpeg version (\S+)/)?.[1] ?? "có";
  } catch {
    return null;
  }
}

export async function getSetupStatus() {
  await connection();
  const db = getDb();
  return {
    claude: await claudeConfigured(),
    useapi: Boolean(env.useapiToken),
    shopee: Boolean(env.shopeeAppId && env.shopeeAppSecret),
    ffmpeg: await ffmpegVersion(),
    worker: workerAlive(),
    asr: asrInstalled(),
    ytdlp: await ytdlpAvailable(),
    healthyMuseAccounts: db.select({ n: count() }).from(museAccounts).where(and(eq(museAccounts.status, "healthy"), eq(museAccounts.transport, "useapi"))).get()!.n,
    pages: db.select({ n: count() }).from(pages).get()!.n,
    products: db.select({ n: count() }).from(products).get()!.n,
  };
}

export type SetupStatus = Awaited<ReturnType<typeof getSetupStatus>>;

export async function listMuseAccounts() {
  await connection();
  return getDb()
    .select({
      id: museAccounts.id,
      label: museAccounts.label,
      transport: museAccounts.transport,
      status: museAccounts.status,
      lastError: museAccounts.lastError,
      lastUsedAt: museAccounts.lastUsedAt,
      exhaustedUntil: museAccounts.exhaustedUntil,
    })
    .from(museAccounts)
    .orderBy(museAccounts.id)
    .all();
}

export async function listJobs(limit = 50) {
  await connection();
  return getDb().select().from(jobs).orderBy(desc(jobs.id)).limit(limit).all();
}

export async function listEvents(limit = 50) {
  await connection();
  return getDb().select().from(eventLog).orderBy(desc(eventLog.id)).limit(limit).all();
}

// ---------- Sản phẩm, nhân vật, góc nội dung ----------

export async function listProducts() {
  await connection();
  const db = getDb();
  const rows = db.select().from(products).where(eq(products.archived, false)).orderBy(desc(products.id)).all();
  const counts = new Map(db.select({ id: videos.productId, n: count() }).from(videos).where(ne(videos.status, "rejected")).groupBy(videos.productId).all().map((r) => [r.id, r.n]));
  return rows.map((p) => ({ ...p, videoCount: counts.get(p.id) ?? 0 }));
}

export async function getProduct(id: number) {
  await connection();
  return getDb().select().from(products).where(eq(products.id, id)).get() ?? null;
}

export async function listCharacters() {
  await connection();
  const db = getDb();
  const all = db.select().from(outfits).orderBy(asc(outfits.id)).all();
  return db
    .select()
    .from(characters)
    .orderBy(asc(characters.id))
    .all()
    .map((c) => ({ ...c, outfits: all.filter((o) => o.characterId === c.id) }));
}

export async function listAngles() {
  await connection();
  const refs = getDb().select().from(referenceVideos).orderBy(desc(referenceVideos.id)).all();
  return {
    builtIn: BUILT_IN_ANGLES,
    custom: refs
      .filter((r) => r.status === "ready" && r.structureCard)
      .map((r) => ({
        id: `ref:${r.id}`,
        refId: r.id,
        name: r.sourceLabel,
        summary: r.structureCard!.summary,
        scenes: r.structureCard!.scenes,
        checksOverlap: r.shingles.length > 0,
        auto: r.sourceType !== "manual",
        note: r.note,
        sourceUrl: r.sourceUrl,
      })),
    /** Video mẫu đang chờ phân tích hoặc phân tích không được. */
    inbox: refs
      .filter((r) => r.status !== "ready")
      .map((r) => ({ refId: r.id, label: r.sourceLabel, status: r.status as "analyzing" | "failed", error: r.error, sourceUrl: r.sourceUrl, createdAt: r.createdAt })),
  };
}

// ---------- Video ----------

const angleNames = new Map(BUILT_IN_ANGLES.map((a) => [a.id, a.name]));

export async function listVideos(filter: { productId?: number } = {}) {
  await connection();
  const db = getDb();
  const rows = db
    .select({ video: videos, productName: products.name })
    .from(videos)
    .innerJoin(products, eq(products.id, videos.productId))
    .where(filter.productId ? eq(videos.productId, filter.productId) : undefined)
    .orderBy(desc(videos.id))
    .limit(200)
    .all();
  if (rows.length === 0) return [];
  const all = db.select().from(scenes).where(inArray(scenes.videoId, rows.map((r) => r.video.id))).orderBy(asc(scenes.idx)).all();
  const refNames = new Map(db.select({ id: referenceVideos.id, name: referenceVideos.sourceLabel }).from(referenceVideos).all().map((r) => [`ref:${r.id}`, r.name]));
  return rows.map(({ video, productName }) => {
    const mine = all.filter((s) => s.videoId === video.id);
    return {
      ...video,
      productName,
      angleName: angleNames.get(video.angle) ?? refNames.get(video.angle) ?? "",
      thumb: mediaUrl(mine.find((s) => s.keyframePath)?.keyframePath),
      sceneCount: mine.length,
      clipsReady: mine.filter((s) => s.clipPath).length,
      failedScenes: mine.filter((s) => s.status === "failed").length,
      keyframesWaiting: video.reviewKeyframes ? mine.filter((s) => s.status === "keyframe_ready").length : 0,
      blockingFlags: mine.filter((s) => !s.flagsAccepted && [...s.scriptFlags, ...s.qcFlags].some((f) => f.severity === "block")).length,
    };
  });
}

export type VideoRow = Awaited<ReturnType<typeof listVideos>>[number];

export async function getVideo(id: number) {
  await connection();
  const db = getDb();
  const video = db.select().from(videos).where(eq(videos.id, id)).get();
  if (!video) return null;
  const product = db.select().from(products).where(eq(products.id, video.productId)).get()!;
  const character = video.characterId ? (db.select().from(characters).where(eq(characters.id, video.characterId)).get() ?? null) : null;
  const outfit = video.outfitId ? (db.select().from(outfits).where(eq(outfits.id, video.outfitId)).get() ?? null) : null;
  const list = db.select().from(scenes).where(eq(scenes.videoId, id)).orderBy(asc(scenes.idx)).all();
  const post = db
    .select({ post: posts, pageName: pages.name })
    .from(posts)
    .innerJoin(pages, eq(pages.id, posts.pageId))
    .where(and(eq(posts.videoId, id), ne(posts.status, "cancelled")))
    .get();
  const refName = /^ref:(\d+)$/.test(video.angle) ? db.select().from(referenceVideos).where(eq(referenceVideos.id, Number(video.angle.slice(4)))).get()?.sourceLabel : undefined;
  return {
    video,
    product,
    character,
    outfit,
    angleName: angleNames.get(video.angle) ?? refName ?? "",
    blockers: reviewBlockers(db, id),
    post: post ?? null,
    scenes: list.map((s) => {
      const ctx = loadScene(db, s.id)!;
      const request = keyframeRequest(ctx);
      return {
        ...s,
        keyframeUrl: mediaUrl(s.keyframePath),
        clipUrl: mediaUrl(s.clipPath),
        // Prompt đầy đủ để dán vào muse.ai khi dựng thủ công.
        keyframePrompt: `${request.prompt} Ảnh chụp thực tế, in exactly 9:16 aspect ratio.`,
        keyframeImages: request.referenceImages.length,
        clipPrompt: buildClipPrompt({ actionPrompt: s.actionPrompt, spokenLine: s.spokenLine, voice: character?.voice || undefined }),
      };
    }),
  };
}

export type VideoDetail = NonNullable<Awaited<ReturnType<typeof getVideo>>>;

// ---------- Page và lịch đăng ----------

export async function listPages() {
  await connection();
  const db = getDb();
  const today = vnDayStart(Date.now());
  return db
    .select()
    .from(pages)
    .orderBy(asc(pages.id))
    .all()
    .map(({ tokenEnc, ...p }) => ({
      ...p,
      // Token không bao giờ rời server; giao diện chỉ cần biết page có token hay không.
      hasToken: Boolean(tokenEnc),
      capToday: capOn({ dailyCap: p.dailyCap, warmupStartedAt: p.warmupStartedAt?.getTime() ?? null }, today),
    }));
}

export async function listPosts() {
  await connection();
  const db = getDb();
  return db
    .select({ post: posts, pageName: pages.name, hasToken: pages.tokenEnc, title: videos.title, productName: products.name })
    .from(posts)
    .innerJoin(pages, eq(pages.id, posts.pageId))
    .innerJoin(videos, eq(videos.id, posts.videoId))
    .innerJoin(products, eq(products.id, videos.productId))
    .where(ne(posts.status, "cancelled"))
    .orderBy(desc(posts.scheduledAt))
    .limit(120)
    .all()
    .map((r) => ({ ...r.post, pageName: r.pageName, manual: !r.hasToken, title: r.title, productName: r.productName }));
}

/** Những việc đang chờ người dùng, để trang tổng quan chỉ ra đúng chỗ cần bấm. */
export async function getWaiting() {
  await connection();
  const db = getDb();
  const list = await listVideos();
  const items: { href: string; text: string; tone: "wait" | "bad" }[] = [];
  for (const v of list) {
    const name = v.title || `${v.productName} (${v.angleName})`;
    if (v.error) items.push({ href: `/videos/${v.id}`, text: `Video #${v.id} gặp lỗi: ${v.error}`, tone: "bad" });
    else if (v.failedScenes) items.push({ href: `/videos/${v.id}`, text: `Video #${v.id} có ${v.failedScenes} cảnh dựng lỗi`, tone: "bad" });
    else if (v.status === "qc") items.push({ href: `/videos/${v.id}`, text: `Xem và duyệt: ${name}`, tone: "wait" });
    else if (v.status === "draft" && v.sceneCount > 0) items.push({ href: `/videos/${v.id}`, text: `Đọc kịch bản rồi bấm dựng: ${name}`, tone: "wait" });
    else if (v.status === "generating" && v.keyframesWaiting) items.push({ href: `/videos/${v.id}`, text: `Xem khung hình trước khi dựng clip: ${name}`, tone: "wait" });
    else if (v.status === "generating" && v.provider === "manual" && v.clipsReady < v.sceneCount) {
      items.push({ href: `/videos/${v.id}`, text: `Tải clip lên cho ${v.sceneCount - v.clipsReady} cảnh: ${name}`, tone: "wait" });
    }
  }
  const approved = list.filter((v) => v.status === "approved").length;
  if (approved) items.push({ href: "/schedule", text: `${approved} video đã duyệt, chưa xếp lịch`, tone: "wait" });
  for (const p of db.select().from(pages).where(eq(pages.paused, true)).all()) {
    items.push({ href: "/schedule", text: `Page "${p.name}" đang tạm dừng: ${p.pausedReason ?? "do bạn tắt"}`, tone: "bad" });
  }
  const soon = Date.now() + 2 * 3_600_000;
  for (const p of await listPosts()) {
    if (p.status === "error" || (p.error && p.status !== "commented")) items.push({ href: "/schedule", text: `Bài trên "${p.pageName}" cần xử lý: ${p.error}`, tone: "bad" });
    else if (p.manual && p.status === "queued" && p.scheduledAt.getTime() < soon) items.push({ href: "/schedule", text: `Tới giờ đăng tay lên "${p.pageName}": ${p.title}`, tone: "wait" });
  }
  for (const r of db.select().from(referenceVideos).where(eq(referenceVideos.status, "failed")).all()) {
    items.push({ href: "/angles", text: `Video mẫu "${r.sourceLabel}" không rút được bộ khung: ${r.error ?? "lỗi không rõ"}`, tone: "bad" });
  }
  for (const a of db.select().from(museAccounts).where(eq(museAccounts.status, "disabled")).all()) {
    if (a.lastError) items.push({ href: "/settings", text: `Tài khoản Muse "${a.label}" đã bị tắt: ${a.lastError}`, tone: "bad" });
  }
  return items.slice(0, 20);
}
