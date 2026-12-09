import type { ReactNode } from "react";

export function PageHeader({ title, lead }: { title: string; lead?: string }) {
  return (
    <header className="mb-8">
      <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
      {lead ? <p className="text-muted mt-1 max-w-2xl">{lead}</p> : null}
    </header>
  );
}

export function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="mb-10">
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <h2 className="text-base font-semibold">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

const tones = {
  ok: "bg-jade-soft text-jade",
  wait: "bg-marigold-soft text-ink",
  bad: "bg-danger-soft text-danger",
  idle: "bg-paper text-muted",
} as const;

export type Tone = keyof typeof tones;

export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`inline-block rounded px-2 py-0.5 text-sm font-medium whitespace-nowrap ${tones[tone]}`}>{children}</span>;
}

export const buttonClass = {
  primary: "bg-jade rounded-md px-3.5 py-2 font-semibold whitespace-nowrap text-white hover:brightness-110 disabled:opacity-50",
  quiet: "border-line hover:border-muted rounded-md border bg-surface px-3 py-1.5 font-medium whitespace-nowrap disabled:opacity-50",
  danger: "text-danger rounded-md px-2 py-1.5 font-medium hover:underline disabled:opacity-50",
  dangerSolid: "bg-danger rounded-md px-3 py-1.5 font-semibold text-white hover:brightness-110 disabled:opacity-50",
};

export const inputClass = "border-line bg-surface w-full rounded-md border px-3 py-2 placeholder:text-muted";

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block font-medium">{label}</span>
      {children}
      {hint ? <span className="text-muted mt-1 block text-sm">{hint}</span> : null}
    </label>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="border-line text-muted rounded-lg border border-dashed px-4 py-6">{children}</p>;
}

/** Khung dọc 9:16 cho ảnh, clip hoặc chỗ trống của một cảnh. */
export function Frame({ children, className = "" }: { children?: ReactNode; className?: string }) {
  return <div className={`bg-paper border-line text-muted flex aspect-[9/16] items-center justify-center overflow-hidden rounded-md border text-center text-sm ${className}`}>{children}</div>;
}

export function Loading({ label = "Đang tải…" }: { label?: string }) {
  return <p className="text-muted">{label}</p>;
}

// Mọi giờ hiển thị theo giờ Việt Nam, kể cả khi máy đặt múi giờ khác.
const timeFormat = new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "medium", timeZone: "Asia/Ho_Chi_Minh" });
const slotFormat = new Intl.DateTimeFormat("vi-VN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Ho_Chi_Minh" });
const dayFormat = new Intl.DateTimeFormat("vi-VN", { weekday: "long", day: "numeric", month: "numeric", timeZone: "Asia/Ho_Chi_Minh" });
export const formatTime = (d: Date | null | undefined) => (d ? timeFormat.format(d) : "");
export const formatSlot = (d: Date) => slotFormat.format(d);
export const formatDay = (d: Date) => dayFormat.format(d);

export function Time({ at, className }: { at: Date | null | undefined; className?: string }) {
  return at ? (
    <time dateTime={at.toISOString()} className={className}>
      {formatTime(at)}
    </time>
  ) : null;
}

export const videoStatusLabel: Record<string, { label: string; tone: Tone }> = {
  draft: { label: "Nháp", tone: "idle" },
  generating: { label: "Đang dựng", tone: "ok" },
  qc: { label: "Chờ duyệt", tone: "wait" },
  approved: { label: "Đã duyệt", tone: "ok" },
  scheduled: { label: "Đã lên lịch", tone: "ok" },
  posted: { label: "Đã đăng", tone: "idle" },
  rejected: { label: "Đã bỏ", tone: "idle" },
};

export const providerLabel: Record<string, string> = {
  muse: "Muse tự động",
  manual: "Dựng thủ công",
  fake: "Chạy thử, hình giả",
};
