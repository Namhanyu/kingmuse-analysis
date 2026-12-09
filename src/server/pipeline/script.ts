import { asc, eq, inArray } from "drizzle-orm";
import type { Db } from "../db";
import { characters, outfits, products, referenceVideos, scenes, videoProviders, videos } from "../db/schema";
import { enqueue, PermanentJobError } from "../jobs/queue";
import { logEvent } from "../log";
import { absPath, removeMedia } from "../media/store";
import { pickScriptWriter, type ScriptRequest } from "../providers/llm/script-writer";
import { angleById, type Angle } from "./angles";
import { startBuild } from "./build";
import { checkScript } from "./script-guard";

/** Muse luôn trả clip khoảng 10 giây, nên mỗi cảnh trong kịch bản dài đúng một clip. */
export const CLIP_SECONDS = 10;
/** Khoảng 3,4 từ mỗi giây: nói thong thả, còn dư một nhịp ở cuối cảnh. */
export const WORDS_PER_SCENE = Math.floor(CLIP_SECONDS * 3.4);
export const MAX_VARIANTS = 6;

export const formatPrice = (p: { priceMin: number | null; priceMax: number | null }): string | null => {
  const vnd = (n: number) => `${n.toLocaleString("vi-VN")} đồng`;
  if (!p.priceMin) return null;
  return p.priceMax && p.priceMax !== p.priceMin ? `${vnd(p.priceMin)} đến ${vnd(p.priceMax)}` : vnd(p.priceMin);
};

/** Dữ kiện mà bộ kiểm tra coi là "có trong thông tin sản phẩm". */
export const productFacts = (p: typeof products.$inferSelect) => [p.name, p.facts, formatPrice(p) ?? "", p.priceMin ?? "", p.priceMax ?? ""].join("\n");

function resolveAngle(db: Db, code: string): { angle: Angle; shingles: string[] } | null {
  const builtIn = angleById(code);
  if (builtIn) return { angle: builtIn, shingles: [] };
  const refId = /^ref:(\d+)$/.exec(code)?.[1];
  if (!refId) return null;
  const ref = db.select().from(referenceVideos).where(eq(referenceVideos.id, Number(refId))).get();
  if (!ref?.structureCard || ref.status !== "ready") return null;
  return { angle: { id: code, name: ref.sourceLabel, ...ref.structureCard }, shingles: ref.shingles };
}

export const angleName = (db: Db, code: string) => resolveAngle(db, code)?.angle.name ?? "";

export type NewVideos = {
  productId: number;
  characterId: number | null;
  outfitId: number | null;
  angles: string[];
  provider: (typeof videoProviders)[number];
  reviewKeyframes: boolean;
  /** Dựng ngay sau khi viết xong, nếu kịch bản không có lỗi chặn. */
  autoBuild?: boolean;
};

/** Tạo các video nháp (mỗi góc một video) và xếp việc viết kịch bản cho cả nhóm trong một lần gọi. */
export function createVideos(db: Db, input: NewVideos): number[] {
  const angles = [...new Set(input.angles)].filter((a) => resolveAngle(db, a));
  if (angles.length === 0) throw new Error("Chọn ít nhất một góc nội dung.");
  if (angles.length > MAX_VARIANTS) throw new Error(`Mỗi lần tạo tối đa ${MAX_VARIANTS} video.`);
  const product = db.select().from(products).where(eq(products.id, input.productId)).get();
  if (!product) throw new Error("Sản phẩm không tồn tại.");
  if (product.facts.trim().length < 20) throw new Error("Sản phẩm chưa có thông tin. Thêm vài dòng mô tả để kịch bản có dữ kiện mà viết.");

  const ids = db.transaction((tx) =>
    angles.map(
      (angle) =>
        tx
          .insert(videos)
          .values({ productId: input.productId, characterId: input.characterId, outfitId: input.outfitId, angle, provider: input.provider, reviewKeyframes: input.reviewKeyframes })
          .returning({ id: videos.id })
          .get().id,
    ),
  );
  enqueue(db, "video.script", { videoIds: ids, autoBuild: Boolean(input.autoBuild) }, { priority: 5 });
  logEvent(db, "video", `Tạo ${ids.length} video nháp cho "${product.name}"`);
  return ids;
}

/** Viết kịch bản cho một nhóm video cùng sản phẩm. Viết chung một lần để các kịch bản không lặp ý nhau. */
export async function writeScripts(db: Db, videoIds: number[], autoBuild = false): Promise<{ written: number; writer: string }> {
  const rows = db.select().from(videos).where(inArray(videos.id, videoIds)).all().filter((v) => v.status === "draft");
  if (rows.length === 0) return { written: 0, writer: "none" };
  const first = rows[0];
  const group = rows.filter((v) => v.productId === first.productId);
  const product = db.select().from(products).where(eq(products.id, first.productId)).get()!;
  const character = first.characterId ? db.select().from(characters).where(eq(characters.id, first.characterId)).get() : undefined;
  const outfit = first.outfitId ? db.select().from(outfits).where(eq(outfits.id, first.outfitId)).get() : undefined;

  const resolved = group.map((v) => ({ video: v, ...resolveAngle(db, v.angle) }));
  const usable = resolved.filter((r): r is typeof r & { angle: Angle; shingles: string[] } => Boolean(r.angle));
  if (usable.length === 0) throw new PermanentJobError("Góc nội dung của video không còn tồn tại.");

  const request: ScriptRequest = {
    product: { name: product.name, facts: product.facts, price: formatPrice(product) },
    character: character ? { name: character.name, description: character.description, voice: character.voice, outfit: outfit?.name ?? "" } : null,
    angles: usable.map((r) => r.angle),
    clipSeconds: CLIP_SECONDS,
    maxWordsPerScene: WORDS_PER_SCENE,
    productImages: product.images.slice(0, 2).map(absPath),
    referenceShingles: usable.flatMap((r) => r.shingles),
  };
  const writer = await pickScriptWriter();
  const scripts = await writer.write(request);

  let written = 0;
  for (const { video, angle } of usable) {
    const script = scripts.find((s) => s.angleId === angle.id);
    if (!script || script.scenes.length === 0) {
      db.update(videos).set({ error: "Bộ viết kịch bản không trả kịch bản cho góc này. Bấm viết lại." }).where(eq(videos.id, video.id)).run();
      continue;
    }
    db.transaction((tx) => {
      tx.delete(scenes).where(eq(scenes.videoId, video.id)).run();
      script.scenes.forEach((s, idx) =>
        tx
          .insert(scenes)
          .values({ videoId: video.id, idx, durationSec: CLIP_SECONDS, spokenLine: s.spokenLine.trim(), visualPrompt: s.visualPrompt.trim(), actionPrompt: s.actionPrompt.trim(), scriptFlags: script.flags[idx] ?? [] })
          .run(),
      );
      tx.update(videos).set({ title: script.title.trim(), scriptSource: writer.id, error: null }).where(eq(videos.id, video.id)).run();
    });
    written++;
    // Kịch bản sạch thì dựng luôn; có lỗi chặn thì chờ người dùng sửa. Dựng thủ công luôn cần người dùng.
    if (autoBuild && video.provider !== "manual" && !script.flags.flat().some((f) => f.severity === "block")) startBuild(db, video.id);
  }
  logEvent(db, "video", `Đã viết ${written} kịch bản cho "${product.name}" (${writer.id === "claude" ? "Claude" : "mẫu dựng sẵn, chưa có Claude API"})`);
  return { written, writer: writer.id };
}

/** Kiểm tra lại toàn bộ kịch bản của video sau khi người dùng sửa lời. */
export function recheckScript(db: Db, videoId: number): void {
  const video = db.select().from(videos).where(eq(videos.id, videoId)).get();
  if (!video) return;
  const product = db.select().from(products).where(eq(products.id, video.productId)).get()!;
  const list = db.select().from(scenes).where(eq(scenes.videoId, videoId)).orderBy(asc(scenes.idx)).all();
  const flags = checkScript({
    scenes: list.map((s) => ({ spokenLine: s.spokenLine, durationSec: s.durationSec })),
    productFacts: productFacts(product),
    referenceShingles: resolveAngle(db, video.angle)?.shingles,
  });
  list.forEach((s, i) => db.update(scenes).set({ scriptFlags: flags[i] ?? [] }).where(eq(scenes.id, s.id)).run());
}

export type SceneEdit = { spokenLine: string; visualPrompt: string; actionPrompt: string };

/**
 * Sửa một cảnh. Hình và clip đã dựng theo nội dung cũ thì bỏ: đổi mô tả hình bỏ
 * cả khung hình lẫn clip, đổi lời hoặc hành động chỉ bỏ clip.
 */
export async function editScene(db: Db, sceneId: number, edit: SceneEdit): Promise<void> {
  const scene = db.select().from(scenes).where(eq(scenes.id, sceneId)).get();
  if (!scene) throw new Error("Cảnh không tồn tại.");
  const video = db.select().from(videos).where(eq(videos.id, scene.videoId)).get()!;
  if (["approved", "scheduled", "posted"].includes(video.status)) throw new Error("Video đã duyệt. Bỏ duyệt trước khi sửa kịch bản.");
  if (["keyframing", "clipping", "checking"].includes(scene.status)) throw new Error("Cảnh đang được dựng. Chờ xong rồi sửa.");

  const next = { spokenLine: edit.spokenLine.trim(), visualPrompt: edit.visualPrompt.trim(), actionPrompt: edit.actionPrompt.trim() };
  const visualChanged = next.visualPrompt !== scene.visualPrompt;
  const clipChanged = visualChanged || next.spokenLine !== scene.spokenLine || next.actionPrompt !== scene.actionPrompt;
  if (!clipChanged) return;

  const dropKeyframe = visualChanged && video.provider !== "manual";
  if (scene.clipPath) await removeMedia(scene.clipPath);
  if (dropKeyframe) await removeMedia(scene.keyframePath);
  const keyframePath = dropKeyframe ? null : scene.keyframePath;
  db.update(scenes)
    .set({ ...next, keyframePath, clipPath: null, qcFlags: [], flagsAccepted: false, transcript: null, error: null, status: keyframePath ? "keyframe_ready" : "pending" })
    .where(eq(scenes.id, sceneId))
    .run();
  if (video.finalPath) await removeMedia(video.finalPath);
  db.update(videos)
    .set({ finalPath: null, durationSec: null, phash: null, status: video.status === "qc" || video.status === "rejected" ? "draft" : video.status })
    .where(eq(videos.id, video.id))
    .run();
  recheckScript(db, video.id);
}
