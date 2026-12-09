import crypto from "node:crypto";
import path from "node:path";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { Db } from "../db";
import { characters, outfits, products, scenes, videos, type ProviderTask } from "../db/schema";
import { env } from "../env";
import { DeferJob, enqueue, PermanentJobError } from "../jobs/queue";
import { logEvent } from "../log";
import { probe } from "../media/ffmpeg";
import { absPath, mediaRel, removeMedia } from "../media/store";
import { asrInstalled, transcribe } from "../providers/asr/whisper";
import { benchAccount, fakeProvider, museEmail, museProvider, pickMuseAccount } from "../providers/video/pool";
import { ProviderError, type FailureReason, type VideoProvider } from "../providers/video/types";
import { checkClip } from "./qc";

/**
 * Dựng từng cảnh: khung hình → clip → nghe lại. Mỗi bước là một job gọi lại
 * nhiều lần: lần đầu gửi việc cho dịch vụ tạo hình và LƯU mã việc vào DB, các
 * lần sau chỉ hỏi kết quả. Nhờ vậy tắt máy giữa chừng không mất việc đang chờ
 * và không gửi (và trả tiền) hai lần cho cùng một cảnh.
 */

const POLL_MS = 8_000;
const MAX_WAIT_MS = 16 * 60_000;
type Stage = "keyframe" | "clip";

export type SceneContext = NonNullable<ReturnType<typeof loadScene>>;

export function loadScene(db: Db, sceneId: number) {
  const scene = db.select().from(scenes).where(eq(scenes.id, sceneId)).get();
  if (!scene) return null;
  const video = db.select().from(videos).where(eq(videos.id, scene.videoId)).get()!;
  const product = db.select().from(products).where(eq(products.id, video.productId)).get()!;
  const character = video.characterId ? (db.select().from(characters).where(eq(characters.id, video.characterId)).get() ?? null) : null;
  const outfit = video.outfitId ? (db.select().from(outfits).where(eq(outfits.id, video.outfitId)).get() ?? null) : null;
  return { scene, video, product, character, outfit };
}

/** Ảnh tham chiếu và prompt cho khung hình. Thứ tự ảnh khớp với image_1, image_2… trong prompt. */
export function keyframeRequest({ scene, product, character, outfit }: SceneContext) {
  const images: string[] = [];
  const notes: string[] = [];
  const characterImage = outfit?.image ?? character?.sheetImages[0];
  if (character && characterImage) {
    images.push(characterImage);
    notes.push(`Nhân vật là người trong image_${images.length}${character.description ? ` (${character.description})` : ""}; giữ đúng khuôn mặt, vóc dáng${outfit ? ` và bộ đồ "${outfit.name}"` : " và trang phục"}.`);
  } else if (character?.description) {
    notes.push(`Nhân vật: ${character.description}.`);
  }
  const first = images.length + 1;
  images.push(...product.images.slice(0, 2));
  if (images.length >= first) {
    const refs = images.length > first ? `image_${first} và image_${images.length}` : `image_${first}`;
    notes.push(`Sản phẩm là "${product.name}" trong ${refs}; giữ đúng hình dáng, màu sắc và nhãn.`);
  } else {
    notes.push(`Sản phẩm: ${product.name}.`);
  }
  return { prompt: [scene.visualPrompt.trim(), ...notes].join(" "), referenceImages: images.map(absPath), aspect: "9:16" as const };
}

function clipRequest({ scene, character }: SceneContext) {
  return {
    keyframePath: absPath(scene.keyframePath!),
    actionPrompt: scene.actionPrompt,
    spokenLine: scene.spokenLine,
    voice: character?.voice || undefined,
    seconds: scene.durationSec,
  };
}

/** Phản ứng với một lần thất bại từ dịch vụ tạo hình. Luôn ném lỗi (hoặc DeferJob). */
function react(db: Db, reason: FailureReason, message: string, accountId: number | null, retryAt?: number): never {
  const now = Date.now();
  if (reason === "account") {
    if (accountId != null) benchAccount(db, accountId, { message, retryAt });
    throw new Error(`Tài khoản Muse gặp lỗi, chuyển sang tài khoản khác: ${message}`);
  }
  if (reason === "busy") {
    const wait = (retryAt ?? now + 30_000) - now;
    // Giới hạn dài (ví dụ giới hạn video 24 giờ): cho tài khoản nghỉ tới lúc đó và dùng tài khoản khác.
    if (wait > 5 * 60_000 && accountId != null) {
      benchAccount(db, accountId, { message: `limit: ${message}`, retryAt });
      throw new Error(`Tài khoản Muse chạm giới hạn, chuyển sang tài khoản khác: ${message}`);
    }
    throw new DeferJob(Math.max(15_000, Math.min(wait, 5 * 60_000)), "Muse đang bận");
  }
  if (reason === "refused") throw new PermanentJobError(`Muse từ chối nội dung cảnh này: ${message}. Sửa mô tả hình hoặc lời thoại rồi tạo lại.`);
  if (reason === "config") throw new PermanentJobError(`useapi.net từ chối khoá API: ${message}`);
  throw new Error(message);
}

function providerFor(db: Db, ctx: SceneContext, task: ProviderTask | null): { provider: VideoProvider; accountId: number | null } {
  if (ctx.video.provider === "fake") return { provider: fakeProvider(), accountId: null };
  if (ctx.video.provider === "manual") throw new PermanentJobError("Video này dựng thủ công: tải khung hình và clip lên ở trang video.");
  if (task) {
    const email = task.accountId != null ? museEmail(db, task.accountId) : null;
    if (!email) throw new Error("Tài khoản Muse của việc đang chờ đã bị xoá");
    return { provider: museProvider(email), accountId: task.accountId };
  }
  const picked = pickMuseAccount(db);
  if (picked === "none") throw new PermanentJobError("Không còn tài khoản Muse dùng được. Thêm tài khoản ở Cài đặt, hoặc chuyển video sang dựng thủ công.");
  if (picked === "busy") throw new DeferJob(15_000, "các tài khoản Muse đang kín việc");
  return { provider: museProvider(picked.email), accountId: picked.id };
}

export async function runStage(db: Db, sceneId: number, stage: Stage): Promise<{ path: string }> {
  const ctx = loadScene(db, sceneId);
  if (!ctx) throw new PermanentJobError("Cảnh không còn tồn tại.");
  const { scene, video } = ctx;
  const taskKey = stage === "keyframe" ? "keyframeTask" : "clipTask";
  const task = scene[taskKey];
  if (stage === "clip" && !scene.keyframePath) throw new PermanentJobError("Cảnh chưa có khung hình.");

  if (!task) {
    const { provider, accountId } = providerFor(db, ctx, null);
    let ref;
    try {
      ref = stage === "keyframe" ? await provider.submitKeyframe(keyframeRequest(ctx)) : await provider.submitClip(clipRequest(ctx));
    } catch (err) {
      if (err instanceof ProviderError) react(db, err.reason, err.message, accountId, err.retryAt);
      throw err;
    }
    db.update(scenes)
      .set({ [taskKey]: { ...ref, accountId, submittedAt: Date.now() }, status: stage === "keyframe" ? "keyframing" : "clipping", error: null })
      .where(eq(scenes.id, sceneId))
      .run();
    throw new DeferJob(provider.id === "fake" ? 200 : POLL_MS, "đã gửi, chờ kết quả");
  }

  let provider: VideoProvider;
  try {
    provider = providerFor(db, ctx, task).provider;
  } catch (err) {
    if (!(err instanceof PermanentJobError)) db.update(scenes).set({ [taskKey]: null }).where(eq(scenes.id, sceneId)).run();
    throw err;
  }
  const status = await provider.getStatus(task);
  if (status.state === "pending") {
    if (Date.now() - task.submittedAt > MAX_WAIT_MS) {
      db.update(scenes).set({ [taskKey]: null }).where(eq(scenes.id, sceneId)).run();
      throw new Error("Chờ quá 16 phút chưa có kết quả, gửi lại.");
    }
    throw new DeferJob(POLL_MS, "chờ kết quả");
  }
  if (status.state === "failed") {
    db.update(scenes).set({ [taskKey]: null }).where(eq(scenes.id, sceneId)).run();
    react(db, status.reason, status.message, task.accountId, status.retryAt);
  }

  const base = absPath(mediaRel("videos", video.id, `scene${scene.idx + 1}-${stage}-${crypto.randomBytes(4).toString("hex")}`));
  const rel = path.relative(env.dataDir, await provider.download(task, base)).split(path.sep).join("/");
  if (stage === "keyframe") {
    await removeMedia(scene.keyframePath);
    db.update(scenes).set({ keyframePath: rel, keyframeTask: null, status: "keyframe_ready", error: null }).where(eq(scenes.id, sceneId)).run();
    if (!video.reviewKeyframes) enqueueStage(db, sceneId, "clip");
  } else {
    await removeMedia(scene.clipPath);
    db.update(scenes)
      .set({ clipPath: rel, clipTask: null, status: "checking", attempts: scene.attempts + 1, qcFlags: [], flagsAccepted: false, transcript: null, error: null })
      .where(eq(scenes.id, sceneId))
      .run();
    enqueue(db, "scene.qc", { sceneId }, { dedupeKey: `qc:${sceneId}` });
  }
  return { path: rel };
}

export function enqueueStage(db: Db, sceneId: number, stage: Stage): number {
  return enqueue(db, stage === "keyframe" ? "scene.keyframe" : "scene.clip", { sceneId }, { dedupeKey: `${stage}:${sceneId}`, maxAttempts: 4 });
}

/** Nghe lại clip và gắn cờ. Clip có cờ vẫn được giữ để video ghép xong; người duyệt quyết định tạo lại hay chấp nhận. */
export async function runQc(db: Db, sceneId: number): Promise<{ flags: number }> {
  const ctx = loadScene(db, sceneId);
  if (!ctx?.scene.clipPath) throw new PermanentJobError("Cảnh không có clip để kiểm tra.");
  const file = absPath(ctx.scene.clipPath);
  const media = await probe(file);
  const hasLine = ctx.scene.spokenLine.trim().length > 0;
  const transcript = hasLine && media.hasAudio && asrInstalled() ? await transcribe(file) : null;
  const flags = checkClip({ spokenLine: ctx.scene.spokenLine, transcript, media });
  db.update(scenes)
    .set({ qcFlags: flags, transcript, status: flags.some((f) => f.severity === "block") ? "flagged" : "done", flagsAccepted: false })
    .where(eq(scenes.id, sceneId))
    .run();
  maybeAssemble(db, ctx.video.id);
  return { flags: flags.length };
}

/** Khi mọi cảnh đã có clip (đạt hoặc có cờ) thì xếp việc ghép video. */
export function maybeAssemble(db: Db, videoId: number): boolean {
  const all = db.select({ status: scenes.status, clipPath: scenes.clipPath }).from(scenes).where(eq(scenes.videoId, videoId)).all();
  if (all.length === 0 || !all.every((s) => s.clipPath && (s.status === "done" || s.status === "flagged"))) return false;
  enqueue(db, "video.assemble", { videoId }, { dedupeKey: `assemble:${videoId}` });
  return true;
}

/** Không nghe lại được clip (ví dụ bộ nhận dạng giọng nói hỏng): giữ clip, ghi rõ là chưa kiểm tra, và vẫn cho ghép. */
export function qcUnavailable(db: Db, sceneId: number, message: string): void {
  const scene = db.select().from(scenes).where(eq(scenes.id, sceneId)).get();
  if (!scene?.clipPath) return failScene(db, sceneId, message);
  db.update(scenes)
    .set({ status: "done", qcFlags: [{ kind: "not_checked", severity: "warn", detail: `Chưa kiểm tra được lời tự động (${message}). Nghe lại cảnh này trước khi duyệt.` }] })
    .where(eq(scenes.id, sceneId))
    .run();
  maybeAssemble(db, scene.videoId);
}

/** Ghi lỗi cuối cùng vào cảnh khi job bỏ cuộc, để người dùng thấy ngay trên trang video. */
export function failScene(db: Db, sceneId: number, message: string): void {
  db.update(scenes).set({ status: "failed", error: message, keyframeTask: null, clipTask: null }).where(eq(scenes.id, sceneId)).run();
}

// ---------- Thao tác từ giao diện ----------

/** Bắt đầu (hoặc tiếp tục) dựng một video: xếp việc cho những cảnh còn thiếu khung hình hoặc clip. */
export function startBuild(db: Db, videoId: number): { queued: number } {
  const video = db.select().from(videos).where(eq(videos.id, videoId)).get();
  if (!video) throw new Error("Video không tồn tại.");
  const list = db.select().from(scenes).where(eq(scenes.videoId, videoId)).orderBy(asc(scenes.idx)).all();
  if (list.length === 0) throw new Error("Video chưa có kịch bản.");
  db.update(videos).set({ status: "generating", error: null }).where(eq(videos.id, videoId)).run();
  if (video.provider === "manual") return { queued: 0 };
  let queued = 0;
  for (const scene of list) {
    if (scene.clipPath && scene.status !== "failed") continue;
    if (scene.status === "keyframing" || scene.status === "clipping" || scene.status === "checking") continue;
    const stage: Stage = scene.keyframePath ? "clip" : "keyframe";
    if (stage === "clip" && video.reviewKeyframes && scene.status === "keyframe_ready") continue;
    db.update(scenes).set({ status: scene.keyframePath ? "keyframe_ready" : "pending", error: null }).where(eq(scenes.id, scene.id)).run();
    enqueueStage(db, scene.id, stage);
    queued++;
  }
  logEvent(db, "video", `Bắt đầu dựng video #${videoId} (${queued} cảnh)`);
  return { queued };
}

/** Sau khi xem khung hình: dựng clip cho mọi cảnh đã có khung hình. */
export function continueToClips(db: Db, videoId: number): number {
  const ready = db.select({ id: scenes.id }).from(scenes).where(and(eq(scenes.videoId, videoId), eq(scenes.status, "keyframe_ready"))).all();
  for (const s of ready) enqueueStage(db, s.id, "clip");
  return ready.length;
}

/** Tạo lại khung hình hoặc clip của một cảnh. Tạo lại khung hình thì clip cũ cũng bỏ. */
export async function regenerate(db: Db, sceneId: number, stage: Stage): Promise<void> {
  const ctx = loadScene(db, sceneId);
  if (!ctx) throw new Error("Cảnh không tồn tại.");
  if (ctx.video.provider === "manual") throw new Error("Video dựng thủ công: tải tệp mới lên để thay.");
  if (["approved", "scheduled", "posted"].includes(ctx.video.status)) throw new Error("Video đã duyệt. Bỏ duyệt trước khi sửa cảnh.");
  if (stage === "clip" && !ctx.scene.keyframePath) stage = "keyframe";
  await removeMedia(ctx.scene.clipPath);
  if (stage === "keyframe") await removeMedia(ctx.scene.keyframePath);
  db.update(scenes)
    .set({
      clipPath: null,
      clipTask: null,
      qcFlags: [],
      flagsAccepted: false,
      transcript: null,
      error: null,
      ...(stage === "keyframe" ? { keyframePath: null, keyframeTask: null, status: "pending" as const } : { status: "keyframe_ready" as const }),
    })
    .where(eq(scenes.id, sceneId))
    .run();
  db.update(videos).set({ status: "generating", error: null }).where(eq(videos.id, ctx.video.id)).run();
  enqueueStage(db, sceneId, stage);
}

/** Chế độ thủ công: người dùng tải khung hình hoặc clip tự làm lên cho một cảnh. */
export async function attachUpload(db: Db, sceneId: number, stage: Stage, rel: string): Promise<void> {
  const ctx = loadScene(db, sceneId);
  if (!ctx) throw new Error("Cảnh không tồn tại.");
  if (["approved", "scheduled", "posted"].includes(ctx.video.status)) throw new Error("Video đã duyệt. Bỏ duyệt trước khi thay tệp.");
  if (stage === "keyframe") {
    await removeMedia(ctx.scene.keyframePath);
    db.update(scenes).set({ keyframePath: rel, keyframeTask: null, status: ctx.scene.clipPath ? ctx.scene.status : "keyframe_ready", error: null }).where(eq(scenes.id, sceneId)).run();
    return;
  }
  await removeMedia(ctx.scene.clipPath);
  db.update(scenes)
    .set({ clipPath: rel, clipTask: null, status: "checking", attempts: ctx.scene.attempts + 1, qcFlags: [], flagsAccepted: false, transcript: null, error: null })
    .where(eq(scenes.id, sceneId))
    .run();
  db.update(videos).set({ status: "generating", error: null }).where(and(eq(videos.id, ctx.video.id), inArray(videos.status, ["draft", "qc", "rejected"]))).run();
  enqueue(db, "scene.qc", { sceneId }, { dedupeKey: `qc:${sceneId}` });
}
