import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import type { Db } from "../db";
import { referenceVideos, type StructureCard } from "../db/schema";
import { enqueue, PermanentJobError } from "../jobs/queue";
import { logEvent } from "../log";
import { probe } from "../media/ffmpeg";
import { detectCuts, extractFrame, samplePoints, toSegments } from "../media/scenes";
import { absPath, mediaRel, removeMedia } from "../media/store";
import { asrInstalled, transcribe } from "../providers/asr/whisper";
import { DownloadError, downloadVideo } from "../providers/download/ytdlp";
import { ClaudeReferenceAnalyzer, type ReferenceAnalysis, type ReferenceAnalyzer } from "../providers/llm/reference-analyzer";
import { countWords, overlapRatio, shingles } from "./text";

/**
 * Tự rút bộ khung từ một video mẫu người dùng đưa vào (tệp hoặc một link).
 *
 * Thứ còn lại sau khi phân tích chỉ là bộ khung (mỗi cảnh làm gì, quay kiểu gì)
 * và dấu vân tay cụm từ của lời gốc. Tệp video, khung hình và lời gốc đều bị
 * xoá; bộ viết kịch bản không bao giờ thấy chúng.
 */

export const MIN_REFERENCE_SECONDS = 5;
export const MAX_REFERENCE_SECONDS = 180;
/** Bộ khung có quá chừng này cụm từ trùng lời gốc thì coi là còn chép lời. */
export const MAX_CARD_OVERLAP = 0.2;
const CLIP_SECONDS = 10;

export const beatsFor = (durationSec: number) => Math.min(5, Math.max(2, Math.round(durationSec / CLIP_SECONDS)));

export type ReferenceDeps = {
  analyzer: ReferenceAnalyzer;
  /** Trả null khi chưa cài nhận dạng giọng nói. */
  transcribe: (file: string) => Promise<string | null>;
  download: (url: URL, destBase: string) => Promise<string>;
  asrInstalled: () => boolean;
};

const defaultDeps = (): ReferenceDeps => ({
  // Tạo client Claude khi thật sự cần gọi, để video hỏng bị loại trước khi đụng tới thông tin đăng nhập.
  analyzer: { analyze: (input, feedback) => new ClaudeReferenceAnalyzer().analyze(input, feedback) },
  transcribe,
  download: downloadVideo,
  asrInstalled,
});

type NewReference = { label: string } & ({ sourceType: "file"; sourcePath: string } | { sourceType: "url"; sourceUrl: string });

/** Ghi nhận một video mẫu và xếp việc phân tích. */
export function queueReference(db: Db, input: NewReference): number {
  const { id } = db
    .insert(referenceVideos)
    .values({
      sourceType: input.sourceType,
      sourceLabel: input.label.slice(0, 80),
      status: "analyzing",
      sourcePath: input.sourceType === "file" ? input.sourcePath : null,
      sourceUrl: input.sourceType === "url" ? input.sourceUrl : null,
    })
    .returning({ id: referenceVideos.id })
    .get();
  enqueue(db, "reference.analyze", { referenceId: id }, { dedupeKey: `reference:${id}` });
  return id;
}

const clean = (text: string, max: number) => text.replace(/\s+/g, " ").replace(/["“”]/g, "").trim().slice(0, max);

function toCard(a: ReferenceAnalysis): StructureCard {
  return {
    summary: clean(a.summary, 300),
    scenes: a.scenes.map((s) => ({ purpose: clean(s.purpose, 300), shot: clean(s.shot, 300) })),
  };
}

/** Tỉ lệ cụm từ của bộ khung trùng với lời gốc. Bộ khung tốt gần như không trùng. */
export function cardOverlap(card: StructureCard, name: string, transcript: string): number {
  const text = [name, card.summary, ...card.scenes.flatMap((s) => [s.purpose, s.shot])].join(" . ");
  return overlapRatio(shingles(text), shingles(transcript));
}

function validate(a: ReferenceAnalysis): string | null {
  if (a.scenes.length < 2 || a.scenes.length > 5) return `bộ khung có ${a.scenes.length} cảnh, cần từ 2 đến 5 cảnh`;
  if (!clean(a.name, 80) || !clean(a.summary, 300)) return "thiếu tên hoặc ý chính";
  if (a.scenes.some((s) => countWords(s.purpose) < 3)) return "có cảnh chưa nêu rõ việc cảnh đó làm";
  return null;
}

export async function analyzeReference(db: Db, id: number, deps: ReferenceDeps = defaultDeps()): Promise<{ scenes: number } | null> {
  const ref = db.select().from(referenceVideos).where(eq(referenceVideos.id, id)).get();
  if (!ref || ref.status !== "analyzing") return null;

  let rel = ref.sourcePath;
  if (!rel) {
    if (!ref.sourceUrl) throw new PermanentJobError("Video mẫu không còn tệp nguồn.");
    const base = mediaRel("references", `link-${id}`);
    try {
      const file = await deps.download(new URL(ref.sourceUrl), absPath(base));
      rel = path.posix.join(path.posix.dirname(base), path.basename(file));
    } catch (err) {
      await removeLeftovers(base);
      // Link sai, video cần đăng nhập, video quá dài: thử lại cũng không khác.
      if (err instanceof DownloadError) throw new PermanentJobError(err.message);
      throw err;
    }
    // Lưu ngay để lượt chạy lại không tải lần nữa.
    db.update(referenceVideos).set({ sourcePath: rel }).where(eq(referenceVideos.id, id)).run();
  }
  const file = absPath(rel);

  const info = await probe(file).catch(() => null);
  if (!info?.hasVideo) throw new PermanentJobError("Không đọc được tệp này như một video.");
  if (info.durationSec < MIN_REFERENCE_SECONDS) throw new PermanentJobError("Video quá ngắn để rút bộ khung.");
  if (info.durationSec > MAX_REFERENCE_SECONDS) {
    throw new PermanentJobError(`Video dài ${Math.round(info.durationSec)} giây. Chỉ phân tích video ngắn, tối đa ${MAX_REFERENCE_SECONDS / 60} phút.`);
  }

  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "aff-ref-"));
  try {
    const points = samplePoints(toSegments(await detectCuts(file), info.durationSec), info.durationSec);
    const frames = [];
    for (const [i, atSec] of points.entries()) frames.push({ atSec, path: await extractFrame(file, atSec, path.join(tmp, `${i}.jpg`)) });

    let transcript: string | null = null;
    let note = "";
    if (!info.hasAudio) {
      note = "Video mẫu không có tiếng nên bộ khung chỉ rút từ hình.";
    } else if (!deps.asrInstalled()) {
      note = "Chưa cài nghe lời (pnpm asr:setup) nên bộ khung chỉ rút từ hình, và app không kiểm tra được kịch bản mới có trùng lời video mẫu không.";
    } else {
      // Nghe lỗi thì vẫn rút bộ khung từ hình, nhưng nói rõ là không có kiểm tra trùng lời.
      const heard = await deps.transcribe(file).catch(() => null);
      // Vài tiếng ú ớ không đủ để gọi là lời: coi như không có.
      transcript = heard && countWords(heard) >= 8 ? heard : null;
      if (!transcript) note = "Không nghe ra lời nói trong video mẫu nên bộ khung chỉ rút từ hình, và app không kiểm tra được kịch bản mới có trùng lời video mẫu không.";
    }

    const input = { durationSec: info.durationSec, beats: beatsFor(info.durationSec), frames, transcript };
    const problemOf = (a: ReferenceAnalysis) => {
      const invalid = validate(a);
      if (invalid) return invalid;
      if (transcript && cardOverlap(toCard(a), a.name, transcript) > MAX_CARD_OVERLAP) {
        return "bộ khung còn lặp lại lời trong video. Viết lại từng cảnh ở mức chức năng (cảnh này làm việc gì), không dùng lại cụm từ nào của lời video";
      }
      return null;
    };

    let analysis = await deps.analyzer.analyze(input);
    if (!analysis.usable) throw new PermanentJobError(`Không rút được bộ khung: ${clean(analysis.reason, 200) || "video không giống một video giới thiệu sản phẩm"}.`);
    let problem = problemOf(analysis);
    if (problem) {
      analysis = await deps.analyzer.analyze(input, problem);
      problem = analysis.usable ? problemOf(analysis) : "AI không rút được bộ khung";
      if (problem) throw new PermanentJobError(`Bộ khung AI rút ra chưa dùng được (${problem.split(".")[0]}). Hãy ghi bộ khung bằng tay.`);
    }

    const card = toCard(analysis);
    db.update(referenceVideos)
      .set({
        sourceLabel: clean(analysis.name, 80),
        structureCard: card,
        shingles: transcript ? shingles(transcript) : [],
        durationSec: info.durationSec,
        note,
        status: "ready",
        error: null,
        sourcePath: null,
      })
      .where(eq(referenceVideos.id, id))
      .run();
    logEvent(db, "reference", `Đã rút bộ khung "${clean(analysis.name, 80)}" (${card.scenes.length} cảnh) từ video mẫu #${id}`);
    await removeMedia(rel);
    return { scenes: card.scenes.length };
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

/** Tệp tải dở của một link (kể cả .part) khi tải thất bại. */
async function removeLeftovers(base: string): Promise<void> {
  const dir = path.dirname(absPath(base));
  const prefix = `${path.basename(base)}.`;
  for (const name of await fs.readdir(dir).catch(() => [] as string[])) {
    if (name.startsWith(prefix)) await fs.rm(path.join(dir, name), { force: true });
  }
}

/** Bỏ cuộc: ghi lỗi cho người dùng thấy và xoá tệp video mẫu. */
export async function failReference(db: Db, id: number, message: string): Promise<void> {
  const ref = db.select().from(referenceVideos).where(eq(referenceVideos.id, id)).get();
  if (!ref || ref.status !== "analyzing") return;
  db.update(referenceVideos).set({ status: "failed", error: message, sourcePath: null }).where(eq(referenceVideos.id, id)).run();
  await removeMedia(ref.sourcePath);
}

/** Xoá một video mẫu cùng tệp còn sót của nó. */
export async function removeReference(db: Db, id: number): Promise<void> {
  const ref = db.select().from(referenceVideos).where(eq(referenceVideos.id, id)).get();
  if (!ref) return;
  db.delete(referenceVideos).where(eq(referenceVideos.id, id)).run();
  await removeMedia(ref.sourcePath);
  if (ref.sourceType === "url") await removeLeftovers(mediaRel("references", `link-${id}`));
}

