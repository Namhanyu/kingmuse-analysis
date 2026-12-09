import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { asc, eq } from "drizzle-orm";
import type { Db } from "../db";
import { scenes, videos } from "../db/schema";
import { PermanentJobError } from "../jobs/queue";
import { logEvent } from "../log";
import { speechEndSec, videoFingerprint } from "../media/analyze";
import { probe, run } from "../media/ffmpeg";
import { absPath, ensureDirFor, mediaRel, removeMedia } from "../media/store";

/** Giữ lại một nhịp ngắn sau câu cuối để cảnh không bị cắt cụt. */
const TAIL_SEC = 0.45;
const MIN_SCENE_SEC = 2.5;

/**
 * Ghép các clip cảnh thành video hoàn chỉnh 1080×1920: cắt khoảng lặng ở đuôi
 * mỗi cảnh, đưa về cùng khung hình/âm thanh, nối lại rồi cân âm lượng.
 */
export async function assembleVideo(db: Db, videoId: number): Promise<{ finalPath: string; durationSec: number }> {
  const video = db.select().from(videos).where(eq(videos.id, videoId)).get();
  if (!video) throw new PermanentJobError("Video không còn tồn tại.");
  const list = db.select().from(scenes).where(eq(scenes.videoId, videoId)).orderBy(asc(scenes.idx)).all();
  if (list.length === 0 || list.some((s) => !s.clipPath)) throw new PermanentJobError("Còn cảnh chưa có clip.");

  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "aff-assemble-"));
  try {
    const segments: string[] = [];
    for (const scene of list) {
      const src = absPath(scene.clipPath!);
      const info = await probe(src);
      let keep = info.durationSec;
      if (scene.spokenLine.trim() && info.hasAudio) {
        const end = await speechEndSec(src, info.durationSec);
        if (end !== null) keep = Math.min(info.durationSec, Math.max(MIN_SCENE_SEC, end + TAIL_SEC));
      }
      const seg = path.join(tmp, `seg${segments.length}.mp4`);
      await run("ffmpeg", [
        "-v", "error",
        "-i", src,
        // Clip không có tiếng vẫn cần một rãnh âm thanh để nối được với các cảnh khác.
        ...(info.hasAudio ? [] : ["-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo"]),
        "-t", keep.toFixed(3),
        "-vf", "scale=1080:1920:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:1920,fps=30,format=yuv420p",
        "-af", "aresample=44100,aformat=channel_layouts=stereo",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "19",
        "-c:a", "aac", "-b:a", "160k",
        ...(info.hasAudio ? [] : ["-shortest"]),
        "-y", seg,
      ]);
      segments.push(seg);
    }

    const listFile = path.join(tmp, "list.txt");
    await fs.writeFile(listFile, segments.map((s) => `file '${s.replaceAll("'", "'\\''")}'`).join("\n"));
    const finalRel = mediaRel("videos", videoId, `final-${Date.now().toString(36)}.mp4`);
    const finalAbs = await ensureDirFor(finalRel);
    await run("ffmpeg", [
      "-v", "error",
      "-f", "concat", "-safe", "0", "-i", listFile,
      "-c:v", "copy",
      "-af", "loudnorm=I=-16:TP=-1.5:LRA=11",
      "-c:a", "aac", "-b:a", "160k", "-ar", "44100",
      "-movflags", "+faststart",
      "-y", finalAbs,
    ]);

    const info = await probe(finalAbs);
    const phash = await videoFingerprint(finalAbs, info.durationSec);
    await removeMedia(video.finalPath);
    db.update(videos).set({ finalPath: finalRel, durationSec: info.durationSec, phash, status: "qc", error: null }).where(eq(videos.id, videoId)).run();
    logEvent(db, "video", `Video #${videoId} đã ghép xong (${info.durationSec.toFixed(1)} giây), chờ duyệt`);
    return { finalPath: finalRel, durationSec: info.durationSec };
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}
