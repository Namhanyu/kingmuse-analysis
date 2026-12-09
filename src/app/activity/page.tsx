import { Suspense } from "react";
import { AutoRefresh } from "@/components/auto-refresh";
import { Badge, Loading, PageHeader, Section, Time, formatTime, type Tone } from "@/components/ui";
import { listEvents, listJobs } from "@/server/queries";

const jobStatus: Record<string, { label: string; tone: Tone }> = {
  queued: { label: "Đang chờ", tone: "wait" },
  running: { label: "Đang chạy", tone: "ok" },
  done: { label: "Xong", tone: "idle" },
  failed: { label: "Thất bại", tone: "bad" },
};

const jobName: Record<string, string> = {
  "video.script": "Viết kịch bản",
  "scene.keyframe": "Tạo khung hình",
  "scene.clip": "Tạo clip",
  "scene.qc": "Nghe lại lời",
  "video.assemble": "Ghép video",
  "post.publish": "Tải lên page",
  "post.comment": "Gắn link vào bình luận",
  "media.probe": "Đọc thông tin tệp",
};

async function Jobs() {
  const rows = await listJobs();
  if (rows.length === 0) {
    return <p className="text-muted">Chưa có việc nền nào.</p>;
  }
  return (
    <div className="border-line bg-surface overflow-x-auto rounded-lg border">
      <table className="w-full text-left">
        <thead className="text-muted border-line border-b text-sm">
          <tr>
            <th className="px-4 py-2 font-medium">Số</th>
            <th className="px-4 py-2 font-medium">Việc</th>
            <th className="px-4 py-2 font-medium">Trạng thái</th>
            <th className="px-4 py-2 font-medium">Lần chạy</th>
            <th className="px-4 py-2 font-medium">Tạo lúc</th>
            <th className="px-4 py-2 font-medium">Ghi chú</th>
          </tr>
        </thead>
        <tbody className="divide-line divide-y">
          {rows.map((job) => {
            const s = jobStatus[job.status];
            return (
              <tr key={job.id} className="align-top">
                <td className="px-4 py-2">#{job.id}</td>
                <td className="px-4 py-2">{jobName[job.type] ?? job.type}</td>
                <td className="px-4 py-2">
                  <Badge tone={s.tone}>{s.label}</Badge>
                </td>
                <td className="px-4 py-2">
                  {job.attempts}/{job.maxAttempts}
                </td>
                <td className="text-muted px-4 py-2 text-sm whitespace-nowrap">
                  <Time at={job.createdAt} />
                </td>
                <td className={`max-w-xs px-4 py-2 text-sm break-words ${job.error ? "text-danger" : "text-muted"}`}>
                  {job.error ?? (job.status === "queued" && job.runAfter > new Date() ? `Chạy sau ${formatTime(job.runAfter)}` : "")}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

async function Events() {
  const events = await listEvents();
  if (events.length === 0) return <p className="text-muted">Nhật ký trống.</p>;
  return (
    <ul className="space-y-1.5">
      {events.map((e) => (
        <li key={e.id} className="flex gap-3">
          <Time at={e.at} className="text-muted w-36 shrink-0 text-sm" />
          <span className={e.level === "error" ? "text-danger" : e.level === "warn" ? "font-medium" : ""}>{e.message}</span>
        </li>
      ))}
    </ul>
  );
}

export default function ActivityPage() {
  return (
    <>
      <PageHeader title="Hoạt động" lead="Các việc chạy nền và nhật ký của hệ thống. Trang tự cập nhật mỗi 3 giây." />
      <AutoRefresh seconds={3} />
      <Section title="Việc nền">
        <Suspense fallback={<Loading />}>
          <Jobs />
        </Suspense>
      </Section>
      <Section title="Nhật ký">
        <Suspense fallback={<Loading />}>
          <Events />
        </Suspense>
      </Section>
    </>
  );
}
