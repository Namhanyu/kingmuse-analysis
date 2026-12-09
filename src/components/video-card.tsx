import Link from "next/link";
import type { VideoRow } from "@/server/queries";
import { Badge, Frame, providerLabel, videoStatusLabel } from "./ui";

/** Một dòng nói video đang ở đâu và có cần người dùng làm gì không. */
export function videoNote(v: VideoRow): { text: string; tone: "wait" | "bad" | "idle" } {
  if (v.error) return { text: v.error, tone: "bad" };
  if (v.failedScenes) return { text: `${v.failedScenes} cảnh dựng lỗi`, tone: "bad" };
  if (v.status === "draft") return v.sceneCount ? { text: "Kịch bản đã xong, chờ bạn bấm dựng", tone: "wait" } : { text: "Đang viết kịch bản", tone: "idle" };
  if (v.status === "generating") {
    if (v.keyframesWaiting) return { text: "Chờ bạn xem khung hình", tone: "wait" };
    if (v.provider === "manual" && v.clipsReady < v.sceneCount) return { text: `Chờ bạn tải clip lên (${v.clipsReady}/${v.sceneCount})`, tone: "wait" };
    return { text: `${v.clipsReady}/${v.sceneCount} cảnh đã có clip`, tone: "idle" };
  }
  if (v.status === "qc") return v.blockingFlags ? { text: `${v.blockingFlags} cảnh có lỗi cần xem`, tone: "bad" } : { text: "Chờ bạn xem và duyệt", tone: "wait" };
  return { text: v.durationSec ? `${Math.round(v.durationSec)} giây` : "", tone: "idle" };
}

export function VideoCard({ v }: { v: VideoRow }) {
  const s = videoStatusLabel[v.status];
  const note = videoNote(v);
  return (
    <Link href={`/videos/${v.id}`} className="border-line bg-surface hover:border-jade flex gap-3 rounded-lg border p-3">
      <Frame className="w-16 shrink-0">{v.thumb ? <img src={v.thumb} alt="" className="h-full w-full object-cover" /> : null}</Frame>
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 leading-snug font-semibold">{v.title || v.productName}</p>
        <p className="text-muted mt-0.5 line-clamp-1 text-sm">
          #{v.id}, {v.angleName || "góc tự do"}, {providerLabel[v.provider].toLowerCase()}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Badge tone={s.tone}>{s.label}</Badge>
          {note.text ? <span className={`line-clamp-1 text-sm ${note.tone === "bad" ? "text-danger" : note.tone === "wait" ? "font-medium" : "text-muted"}`}>{note.text}</span> : null}
        </div>
      </div>
    </Link>
  );
}
