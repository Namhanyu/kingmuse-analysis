import Link from "next/link";
import { Suspense } from "react";
import { cancelPostAction, deletePage, exportPost, markPosted, reschedulePostAction, retryComment, scheduleAll, setPagePaused } from "@/app/actions";
import { ActionButton, ActionForm } from "@/components/action";
import { AutoRefresh } from "@/components/auto-refresh";
import { Badge, Empty, Loading, PageHeader, Section, formatDay, formatSlot, inputClass, type Tone } from "@/components/ui";
import { HARD_DAILY_CAP } from "@/server/pipeline/scheduler";
import { listPages, listPosts, listVideos, serverNow } from "@/server/queries";
import { PageForm } from "./page-form";

type Post = Awaited<ReturnType<typeof listPosts>>[number];

function postStatus(p: Post): { label: string; tone: Tone } {
  if (p.status === "error") return { label: "Lỗi", tone: "bad" };
  if (p.status === "commented") return { label: p.manual ? "Đã đăng tay" : "Đã đăng, đã gắn link", tone: "idle" };
  if (p.status === "published") return { label: "Đã đăng, chưa gắn link", tone: p.error ? "bad" : "wait" };
  if (p.status === "scheduled") return { label: "Meta đang giữ lịch", tone: "ok" };
  if (p.status === "uploading") return { label: "Đang tải lên", tone: "wait" };
  return p.manual ? { label: "Chờ bạn đăng tay", tone: "wait" } : { label: "Chờ tải lên", tone: "wait" };
}

async function Waiting() {
  const [videos, pages] = await Promise.all([listVideos(), listPages()]);
  const approved = videos.filter((v) => v.status === "approved");
  if (approved.length === 0) return <p className="text-muted">Không có video đã duyệt nào đang chờ. Video chỉ vào được lịch sau khi bạn duyệt.</p>;
  return (
    <div className="border-marigold bg-marigold-soft rounded-lg border-2 p-4">
      <p className="mb-1 font-medium">{approved.length} video đã duyệt, chưa có giờ đăng</p>
      <ul className="mb-3 list-disc pl-5">
        {approved.slice(0, 8).map((v) => (
          <li key={v.id}>
            <Link href={`/videos/${v.id}`} className="hover:underline">
              {v.title || v.productName}
            </Link>
          </li>
        ))}
        {approved.length > 8 ? <li>và {approved.length - 8} video nữa</li> : null}
      </ul>
      {pages.length === 0 ? (
        <p>Thêm một page ở cuối trang này trước.</p>
      ) : (
        <>
          <p className="mb-3 text-sm">App chia video vào các khung giờ trống sớm nhất, mỗi video một page, không vượt số bài mỗi ngày và khoảng cách của từng page.</p>
          <ActionButton action={scheduleAll} fields={{}} variant="primary" pendingLabel="Đang xếp…">
            Xếp lịch cho {approved.length} video
          </ActionButton>
        </>
      )}
    </div>
  );
}

function PostRow({ p, now }: { p: Post; now: number }) {
  const s = postStatus(p);
  const late = (p.status === "queued" || p.status === "error") && p.scheduledAt.getTime() < now;
  const cancellable = !["published", "commented"].includes(p.status);
  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <time dateTime={p.scheduledAt.toISOString()} className="w-12 font-semibold">
          {formatSlot(p.scheduledAt)}
        </time>
        <Link href={`/videos/${p.videoId}`} className="min-w-0 flex-1 font-medium hover:underline">
          {p.title || p.productName}
        </Link>
        <span className="text-muted text-sm">{p.pageName}</span>
        <Badge tone={s.tone}>{s.label}</Badge>
      </div>
      {p.error ? <p className="text-danger mt-1 text-sm">{p.error}</p> : null}
      {late && !p.error ? <p className="text-danger mt-1 text-sm">Đã quá giờ đăng.</p> : null}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {p.permalink ? (
          <a href={p.permalink} target="_blank" rel="noreferrer" className="text-jade font-medium hover:underline">
            Mở bài đăng
          </a>
        ) : null}
        {p.manual && (p.status === "queued" || p.status === "error") ? (
          <>
            <ActionButton action={exportPost} fields={{ id: p.id }} pendingLabel="Đang xuất…">
              Xuất gói đăng tay
            </ActionButton>
            <ActionForm action={markPosted} submit="Đã đăng" className="flex items-center gap-2" variant="quiet">
              <input type="hidden" name="id" value={p.id} />
              <input name="permalink" type="url" placeholder="Link bài đã đăng (tuỳ chọn)" aria-label="Link bài đã đăng" className={`${inputClass} w-64 py-1.5 text-sm`} />
            </ActionForm>
          </>
        ) : null}
        {!p.manual && (p.status === "published" || (p.status === "scheduled" && p.error)) ? (
          <ActionButton action={retryComment} fields={{ id: p.id }}>
            Thử gắn link lại
          </ActionButton>
        ) : null}
        {cancellable && (late || p.status === "error") ? (
          <ActionButton action={reschedulePostAction} fields={{ id: p.id }} pendingLabel="Đang xếp lại…">
            Xếp lại giờ khác
          </ActionButton>
        ) : null}
        {cancellable ? (
          <ActionButton action={cancelPostAction} fields={{ id: p.id }} variant="danger" confirm={p.status === "scheduled" ? "Huỷ và gỡ khỏi lịch của Meta?" : "Huỷ bài này?"} label={`Huỷ bài ${p.title}`}>
            Huỷ
          </ActionButton>
        ) : null}
      </div>
    </li>
  );
}

async function Calendar() {
  const rows = await listPosts();
  if (rows.length === 0) return <Empty>Lịch đang trống.</Empty>;
  const active = rows.some((p) => p.status === "uploading" || (p.status === "queued" && !p.manual));
  const days = new Map<string, Post[]>();
  for (const p of [...rows].sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime())) {
    const key = formatDay(p.scheduledAt);
    days.set(key, [...(days.get(key) ?? []), p]);
  }
  const now = await serverNow();
  const today = formatDay(new Date(now));
  // Ngày sắp tới lên trước, ngày đã qua xếp sau theo thứ tự mới nhất trước.
  const entries = [...days];
  const isUpcoming = ([, list]: [string, Post[]]) => list.some((p) => p.scheduledAt.getTime() >= now - 86_400_000);
  const ordered = [...entries.filter(isUpcoming), ...entries.filter((e) => !isUpcoming(e)).reverse()];
  return (
    <div className="space-y-5">
      {active ? <AutoRefresh seconds={5} /> : null}
      {ordered.map(([day, list]) => (
        <div key={day}>
          <h3 className="mb-1.5 font-semibold first-letter:uppercase">
            {day}
            {day === today ? " (hôm nay)" : ""}
          </h3>
          <ul className="border-line bg-surface divide-line divide-y rounded-lg border">
            {list.map((p) => (
              <PostRow key={p.id} p={p} now={now} />
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

async function Pages() {
  const rows = await listPages();
  return (
    <div className="space-y-4">
      {rows.length === 0 ? <Empty>Chưa có page nào.</Empty> : null}
      {rows.map((p) => (
        <div key={p.id} className="border-line bg-surface rounded-lg border p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold">{p.name}</h3>
              <p className="text-muted text-sm">
                {p.hasToken ? "Đăng tự động qua Graph API" : "Đăng tay, app xuất gói"}. Hôm nay tối đa {p.capToday} bài
                {p.capToday < p.dailyCap ? ` (page mới, đang tăng dần tới ${p.dailyCap})` : ""}, cách nhau {p.minGapMinutes} phút, khung giờ {p.slots.join(", ")}.
              </p>
              {p.paused ? <p className="text-danger mt-1 text-sm">Đang tạm dừng: {p.pausedReason}. Kiểm tra page trên Facebook trước khi chạy lại.</p> : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={p.paused ? "bad" : "ok"}>{p.paused ? "Tạm dừng" : "Đang chạy"}</Badge>
              <ActionButton action={setPagePaused} fields={{ id: p.id, paused: p.paused ? "0" : "1" }} label={`${p.paused ? "Chạy lại" : "Tạm dừng"} page ${p.name}`}>
                {p.paused ? "Chạy lại" : "Tạm dừng"}
              </ActionButton>
              <ActionButton action={deletePage} fields={{ id: p.id }} variant="danger" confirm="Xoá page khỏi app?" label={`Xoá page ${p.name}`}>
                Xoá
              </ActionButton>
            </div>
          </div>
          <details className="mt-2">
            <summary className="text-jade cursor-pointer font-medium">Sửa page</summary>
            <div className="mt-3">
              <PageForm page={p} maxCap={HARD_DAILY_CAP} />
            </div>
          </details>
        </div>
      ))}
      <details className="border-line bg-surface rounded-lg border p-4" open={rows.length === 0}>
        <summary className="cursor-pointer font-semibold">Thêm page</summary>
        <div className="mt-4">
          <PageForm maxCap={HARD_DAILY_CAP} />
        </div>
      </details>
    </div>
  );
}

export default function SchedulePage() {
  return (
    <>
      <PageHeader title="Lịch đăng" lead="Video đã duyệt được chia vào khung giờ của từng page. Với page có token, video được tải lên ngay và Meta giữ lịch, nên bài vẫn lên đúng giờ khi máy tắt." />
      <Section title="Chờ xếp lịch">
        <Suspense fallback={<Loading />}>
          <Waiting />
        </Suspense>
      </Section>
      <Section title="Lịch">
        <Suspense fallback={<Loading />}>
          <Calendar />
        </Suspense>
      </Section>
      <Section title="Page">
        <Suspense fallback={<Loading />}>
          <Pages />
        </Suspense>
      </Section>
    </>
  );
}
