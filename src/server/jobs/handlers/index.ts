import { eq, inArray } from "drizzle-orm";
import type { Db } from "../../db";
import { videos } from "../../db/schema";
import { probe } from "../../media/ffmpeg";
import { assembleVideo } from "../../pipeline/assemble";
import { failScene, qcUnavailable, runQc, runStage } from "../../pipeline/build";
import { commentPost, failPost, publishPost } from "../../pipeline/publish";
import { analyzeReference, failReference } from "../../pipeline/reference";
import { writeScripts } from "../../pipeline/script";

/** Kiểu dữ liệu của từng loại job. Thêm loại mới ở đây, ở `handlers` và ở `timeoutMs`. */
export type JobPayloads = {
  /** Đọc thông tin một tệp media bằng ffprobe. */
  "media.probe": { path: string };
  /** Viết kịch bản cho một nhóm video nháp cùng sản phẩm. */
  "video.script": { videoIds: number[]; autoBuild?: boolean };
  "scene.keyframe": { sceneId: number };
  "scene.clip": { sceneId: number };
  /** Nghe lại clip của cảnh và gắn cờ. */
  "scene.qc": { sceneId: number };
  "video.assemble": { videoId: number };
  /** Tải video lên page và lên lịch phía Meta. */
  "post.publish": { postId: number };
  /** Xác nhận Reel đã lên rồi comment link tiếp thị. */
  "post.comment": { postId: number };
  /** Rút bộ khung từ một video mẫu rồi xoá tệp video đó. */
  "reference.analyze": { referenceId: number };
};

export type JobType = keyof JobPayloads;
export type JobContext = {
  db: Db;
  jobId: number;
  /** Lượt chạy thứ mấy của job (tính từ 1). */
  attempt: number;
  /** Báo dừng khi job quá giờ hoặc worker đang tắt. */
  signal: AbortSignal;
};
type Handler<T extends JobType> = (payload: JobPayloads[T], ctx: JobContext) => Promise<unknown>;

export const handlers: { [T in JobType]: Handler<T> } = {
  "media.probe": ({ path: file }) => probe(file),
  "video.script": ({ videoIds, autoBuild }, { db }) => writeScripts(db, videoIds, autoBuild),
  "scene.keyframe": ({ sceneId }, { db }) => runStage(db, sceneId, "keyframe"),
  "scene.clip": ({ sceneId }, { db }) => runStage(db, sceneId, "clip"),
  "scene.qc": ({ sceneId }, { db }) => runQc(db, sceneId),
  "video.assemble": ({ videoId }, { db }) => assembleVideo(db, videoId),
  "post.publish": ({ postId }, { db }) => publishPost(db, postId),
  "post.comment": ({ postId }, { db }) => commentPost(db, postId),
  "reference.analyze": ({ referenceId }, { db }) => analyzeReference(db, referenceId),
};

/** Giới hạn thời gian của một lượt chạy. Việc chờ dịch vụ ngoài dùng DeferJob nên mỗi lượt đều ngắn. */
export const timeoutMs: Record<JobType, number> = {
  "media.probe": 60_000,
  "video.script": 6 * 60_000,
  "scene.keyframe": 5 * 60_000,
  "scene.clip": 5 * 60_000,
  "scene.qc": 8 * 60_000,
  "video.assemble": 10 * 60_000,
  "post.publish": 8 * 60_000,
  "post.comment": 90_000,
  "reference.analyze": 12 * 60_000,
};

/** Khi một job bỏ cuộc hẳn: ghi lỗi vào đúng chỗ người dùng sẽ nhìn (cảnh, video, bài đăng). */
export const onGiveUp: { [T in JobType]?: (payload: JobPayloads[T], message: string, ctx: JobContext) => void | Promise<void> } = {
  "video.script": ({ videoIds }, message, { db }) => {
    db.update(videos).set({ error: message }).where(inArray(videos.id, videoIds)).run();
  },
  "scene.keyframe": ({ sceneId }, message, { db }) => failScene(db, sceneId, message),
  "scene.clip": ({ sceneId }, message, { db }) => failScene(db, sceneId, message),
  "scene.qc": ({ sceneId }, message, { db }) => qcUnavailable(db, sceneId, message),
  "video.assemble": ({ videoId }, message, { db }) => {
    db.update(videos).set({ error: `Không ghép được video: ${message}` }).where(eq(videos.id, videoId)).run();
  },
  "post.publish": ({ postId }, message, { db }) => failPost(db, postId, message),
  "post.comment": ({ postId }, message, { db }) => failPost(db, postId, `Chưa comment được link: ${message}`),
  "reference.analyze": ({ referenceId }, message, { db }) => failReference(db, referenceId, message),
};

export function isJobType(type: string): type is JobType {
  return Object.hasOwn(handlers, type);
}
