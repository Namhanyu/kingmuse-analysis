import Link from "next/link";
import { Suspense } from "react";
import { tryDemo } from "@/app/actions";
import { ActionButton } from "@/components/action";
import { AutoRefresh } from "@/components/auto-refresh";
import { Loading, PageHeader, Section, Time } from "@/components/ui";
import { getPipelineCounts, getSetupStatus, getWaiting, listEvents, type SetupStatus, type VideoStatus } from "@/server/queries";

const stages: { status: VideoStatus; label: string; note: string; href: string }[] = [
  { status: "draft", label: "Nháp", note: "Kịch bản, chưa dựng", href: "/videos" },
  { status: "generating", label: "Đang dựng", note: "Đang tạo cảnh", href: "/videos" },
  { status: "qc", label: "Chờ duyệt", note: "Cần bạn xem", href: "/videos" },
  { status: "approved", label: "Đã duyệt", note: "Chờ xếp lịch", href: "/schedule" },
  { status: "scheduled", label: "Đã lên lịch", note: "Chờ tới giờ", href: "/schedule" },
  { status: "posted", label: "Đã đăng", note: "Trên page", href: "/schedule" },
];

/** Dây chuyền: mỗi công đoạn là một khung dọc 9:16, đúng hình dạng của video đang làm ra. */
async function Pipeline() {
  const counts = await getPipelineCounts();
  return (
    <ol className="grid grid-cols-3 gap-3 sm:grid-cols-6">
      {stages.map((stage) => {
        const n = counts[stage.status];
        const needsYou = (stage.status === "qc" || stage.status === "approved") && n > 0;
        const tone = needsYou ? "border-marigold bg-marigold-soft" : n > 0 ? "border-jade bg-jade-soft" : "border-line border-dashed";
        return (
          <li key={stage.status}>
            <Link href={stage.href} className={`flex aspect-[9/16] flex-col justify-between rounded-lg border-2 p-3 ${tone}`}>
              <span className="leading-tight font-semibold">{stage.label}</span>
              <span>
                <span className={`block text-4xl font-bold ${n === 0 ? "text-muted" : ""}`}>{n}</span>
                <span className="text-muted mt-1 block text-sm leading-snug">{stage.note}</span>
              </span>
            </Link>
          </li>
        );
      })}
    </ol>
  );
}

async function WaitingOnYou() {
  const [items, setup] = await Promise.all([getWaiting(), getSetupStatus()]);
  if (items.length === 0) {
    return setup.products === 0 ? (
      <div className="border-line bg-surface rounded-lg border p-4">
        <p className="mb-1 font-medium">Chưa có gì trong dây chuyền.</p>
        <p className="text-muted mb-3">
          Bắt đầu bằng cách{" "}
          <Link href="/products" className="text-jade font-medium hover:underline">
            thêm một sản phẩm
          </Link>
          . Hoặc chạy thử trước: app tạo một sản phẩm mẫu và dựng một video bằng hình giả, không cần khoá nào, để bạn thấy từng công đoạn.
        </p>
        <ActionButton action={tryDemo} fields={{}} pendingLabel="Đang tạo…">
          Chạy thử dây chuyền
        </ActionButton>
      </div>
    ) : (
      <p className="text-muted">Không có việc nào đang chờ bạn.</p>
    );
  }
  return (
    <ul className="border-line bg-surface divide-line divide-y rounded-lg border">
      {items.map((item, i) => (
        <li key={i}>
          <Link href={item.href} className="hover:bg-paper flex items-start gap-3 px-4 py-2.5">
            <span aria-hidden className={`mt-2 h-2 w-2 shrink-0 rounded-full ${item.tone === "bad" ? "bg-danger" : "bg-marigold"}`} />
            <span className={item.tone === "bad" ? "text-danger" : ""}>{item.text}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function todo(s: SetupStatus): { done: boolean; title: string; how: string }[] {
  return [
    { done: Boolean(s.ffmpeg), title: "ffmpeg để ghép và kiểm tra video", how: "Cài bằng lệnh: brew install ffmpeg" },
    { done: s.worker, title: "Worker chưa chạy nên chưa có việc nền nào được xử lý", how: "Mở một cửa sổ terminal khác và chạy: pnpm worker" },
    { done: s.claude, title: "Claude API để viết kịch bản", how: "Chạy ant auth login, hoặc thêm ANTHROPIC_API_KEY vào .env.local. Khi chưa có, kịch bản được ghép từ mẫu và cần bạn sửa lời." },
    { done: s.useapi && s.healthyMuseAccounts > 0, title: "Muse tự động", how: "Thêm USEAPI_TOKEN vào .env.local và một tài khoản Muse trong Cài đặt. Khi chưa có, bạn vẫn dựng thủ công được." },
    { done: s.asr, title: "Tự nghe lại lời trong clip", how: "Chạy: pnpm asr:setup. Khi chưa có, mỗi cảnh sẽ nhắc bạn tự nghe lại." },
    { done: s.ytdlp, title: "Rút bộ khung từ link video mẫu", how: "Cài bằng lệnh: brew install yt-dlp. Khi chưa có, bạn tải video mẫu về máy rồi chọn tệp ở trang Góc nội dung." },
    { done: s.pages > 0, title: "Page Facebook để đăng", how: "Thêm page trong Lịch đăng. Có token thì đăng tự động, không có thì app xuất gói đăng tay." },
    { done: s.shopee, title: "Shopee Open API để mỗi bài có link riêng", how: "Thêm SHOPEE_APP_ID và SHOPEE_APP_SECRET vào .env.local. Khi chưa có, app dùng link tiếp thị bạn dán ở sản phẩm." },
  ];
}

async function Setup() {
  const missing = todo(await getSetupStatus()).filter((i) => !i.done);
  if (missing.length === 0) return <p className="text-muted">Mọi kết nối đã sẵn sàng.</p>;
  return (
    <ul className="border-line bg-surface divide-line divide-y rounded-lg border">
      {missing.map((item) => (
        <li key={item.title} className="px-4 py-3">
          <p className="font-medium">{item.title}</p>
          <p className="text-muted text-sm">{item.how}</p>
        </li>
      ))}
    </ul>
  );
}

async function RecentEvents() {
  const events = await listEvents(6);
  if (events.length === 0) return <p className="text-muted">Chưa có hoạt động nào.</p>;
  return (
    <ul className="space-y-1.5">
      {events.map((e) => (
        <li key={e.id} className="flex gap-3">
          <Time at={e.at} className="text-muted w-36 shrink-0 text-sm" />
          <span className={e.level === "error" ? "text-danger" : ""}>{e.message}</span>
        </li>
      ))}
    </ul>
  );
}

export default function Home() {
  return (
    <>
      <PageHeader title="Tổng quan" lead="Video đang ở công đoạn nào, và việc gì đang chờ bạn." />
      <AutoRefresh seconds={10} />
      <Section title="Dây chuyền video">
        <Suspense fallback={<Loading />}>
          <Pipeline />
        </Suspense>
      </Section>
      <Section title="Đang chờ bạn">
        <Suspense fallback={<Loading />}>
          <WaitingOnYou />
        </Suspense>
      </Section>
      <Section title="Chưa kết nối">
        <Suspense fallback={<Loading />}>
          <Setup />
        </Suspense>
      </Section>
      <Section title="Hoạt động gần đây" aside={<Link href="/activity" className="text-jade font-medium hover:underline">Xem tất cả</Link>}>
        <Suspense fallback={<Loading />}>
          <RecentEvents />
        </Suspense>
      </Section>
    </>
  );
}
