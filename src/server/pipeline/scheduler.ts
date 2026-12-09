/**
 * Xếp video đã duyệt vào khung giờ của các page. Hàm thuần (không đọc DB, không
 * đọc đồng hồ) để mọi giới hạn an toàn đều kiểm thử được:
 * - không vượt trần bài/ngày của page, và trần đó tăng dần với page mới;
 * - giữ khoảng cách tối thiểu giữa hai bài trên cùng một page;
 * - mỗi video chỉ lên đúng một page;
 * - page đang tạm dừng không nhận bài.
 */

/** Meta giới hạn 30 Reels/page/24 giờ; app tự giới hạn thấp hơn nhiều. */
export const HARD_DAILY_CAP = 5;
/** Giờ Việt Nam (UTC+7, không đổi giờ mùa). */
const VN_OFFSET_MS = 7 * 3_600_000;
const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
/** Meta cần thời gian xử lý video trước giờ đăng. */
export const MIN_LEAD_MS = 20 * 60_000;
/** Không xếp quá xa: lịch dài dễ lệch với thực tế và khó dừng khi page gặp sự cố. */
export const HORIZON_DAYS = 28;

export type PageRule = {
  id: number;
  name: string;
  dailyCap: number;
  minGapMinutes: number;
  /** Khung giờ "HH:MM" theo giờ Việt Nam. */
  slots: string[];
  /** Mốc bắt đầu chạy page. null = page đã ổn định, dùng trần đầy đủ. */
  warmupStartedAt: number | null;
  paused: boolean;
};

export type Assignment = { videoId: number; pageId: number; at: number };
export type Plan = { assignments: Assignment[]; unassigned: number[]; skippedPages: { pageId: number; reason: string }[] };

export const vnDayStart = (ts: number) => Math.floor((ts + VN_OFFSET_MS) / DAY_MS) * DAY_MS - VN_OFFSET_MS;

/**
 * Trần bài/ngày của page vào một ngày cụ thể. Page mới tăng dần: tuần đầu 1
 * bài/ngày, tuần hai 2 bài… cho tới trần đã đặt, để page không đột ngột đăng dày.
 */
export function capOn(page: Pick<PageRule, "dailyCap" | "warmupStartedAt">, dayStart: number): number {
  const cap = Math.max(1, Math.min(page.dailyCap, HARD_DAILY_CAP));
  if (page.warmupStartedAt === null) return cap;
  const week = Math.floor(Math.max(0, dayStart - vnDayStart(page.warmupStartedAt)) / WEEK_MS);
  return Math.min(cap, week + 1);
}

function slotOffsetMs(slot: string): number | null {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(slot.trim());
  return m ? (Number(m[1]) * 60 + Number(m[2])) * 60_000 : null;
}

/** Lệch 0–11 phút, cố định theo page + khung giờ, để bài không lên đúng phút tròn và các page không trùng phút. */
function jitterMs(pageId: number, slotStart: number): number {
  let h = (pageId * 2654435761) ^ Math.floor(slotStart / 60_000);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h ^= h >>> 13;
  return ((h >>> 0) % 12) * 60_000;
}

export function planSchedule(input: {
  videoIds: number[];
  pages: PageRule[];
  /** Bài đã có trên lịch hoặc đã đăng (không tính bài đã huỷ). */
  existing: { pageId: number; at: number }[];
  now: number;
}): Plan {
  const skippedPages: Plan["skippedPages"] = [];
  const active = input.pages.filter((p) => {
    if (p.paused) skippedPages.push({ pageId: p.id, reason: "Page đang tạm dừng" });
    else if (!p.slots.some((s) => slotOffsetMs(s) !== null)) skippedPages.push({ pageId: p.id, reason: "Page chưa có khung giờ đăng" });
    else return true;
    return false;
  });

  const taken = new Map<number, number[]>(active.map((p) => [p.id, []]));
  for (const e of input.existing) taken.get(e.pageId)?.push(e.at);

  /** Khung trống sớm nhất của một page, hoặc null nếu hết khung trong tầm xếp lịch. */
  const nextFree = (page: PageRule): number | null => {
    const times = taken.get(page.id)!;
    const gap = Math.max(page.minGapMinutes, 30) * 60_000;
    const offsets = page.slots.map(slotOffsetMs).filter((o): o is number => o !== null).sort((a, b) => a - b);
    const today = vnDayStart(input.now);
    for (let d = 0; d < HORIZON_DAYS; d++) {
      const day = today + d * DAY_MS;
      if (times.filter((t) => t >= day && t < day + DAY_MS).length >= capOn(page, day)) continue;
      for (const offset of offsets) {
        const at = day + offset + jitterMs(page.id, day + offset);
        if (at < input.now + MIN_LEAD_MS) continue;
        if (times.some((t) => Math.abs(t - at) < gap)) continue;
        return at;
      }
    }
    return null;
  };

  const assignments: Assignment[] = [];
  const unassigned: number[] = [];
  for (const videoId of [...new Set(input.videoIds)]) {
    // Chọn page có khung trống sớm nhất; hoà thì page đang ít bài hơn, để chia đều.
    let best: { page: PageRule; at: number } | null = null;
    for (const page of active) {
      const at = nextFree(page);
      if (at === null) continue;
      if (!best || at < best.at || (at === best.at && taken.get(page.id)!.length < taken.get(best.page.id)!.length)) best = { page, at };
    }
    if (!best) {
      unassigned.push(videoId);
      continue;
    }
    taken.get(best.page.id)!.push(best.at);
    assignments.push({ videoId, pageId: best.page.id, at: best.at });
  }
  return { assignments, unassigned, skippedPages };
}
