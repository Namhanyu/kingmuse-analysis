import { describe, expect, it } from "vitest";
import { capOn, HARD_DAILY_CAP, MIN_LEAD_MS, planSchedule, vnDayStart, type PageRule } from "./scheduler";

const DAY = 86_400_000;
/** 08:00 giờ Việt Nam, 10/12/2026. */
const now = Date.parse("2026-12-10T08:00:00+07:00");
const page = (over: Partial<PageRule> = {}): PageRule => ({
  id: 1,
  name: "Đồ gia dụng",
  dailyCap: 3,
  minGapMinutes: 180,
  slots: ["09:00", "12:00", "16:00", "19:30", "22:00"],
  warmupStartedAt: null,
  paused: false,
  ...over,
});
const vnDay = (ts: number) => new Date(ts + 7 * 3_600_000).toISOString().slice(0, 10);
const perDay = (times: number[]) => times.reduce<Record<string, number>>((acc, t) => ({ ...acc, [vnDay(t)]: (acc[vnDay(t)] ?? 0) + 1 }), {});

describe("capOn", () => {
  it("page ổn định dùng trần đã đặt, không bao giờ vượt trần cứng", () => {
    expect(capOn(page({ dailyCap: 3 }), vnDayStart(now))).toBe(3);
    expect(capOn(page({ dailyCap: 30 }), vnDayStart(now))).toBe(HARD_DAILY_CAP);
  });

  it("page mới tăng dần mỗi tuần một bài", () => {
    const p = page({ dailyCap: 3, warmupStartedAt: now });
    expect([0, 6, 7, 13, 14, 60].map((d) => capOn(p, vnDayStart(now) + d * DAY))).toEqual([1, 1, 2, 2, 3, 3]);
  });
});

describe("planSchedule", () => {
  it("không vượt trần bài mỗi ngày và giữ khoảng cách tối thiểu", () => {
    const plan = planSchedule({ videoIds: [1, 2, 3, 4, 5, 6, 7], pages: [page()], existing: [], now });
    const times = plan.assignments.map((a) => a.at).sort((a, b) => a - b);
    expect(Object.values(perDay(times))).toEqual([3, 3, 1]);
    for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(180 * 60_000);
    expect(plan.unassigned).toEqual([]);
  });

  it("không xếp vào khung đã qua hoặc quá sát giờ", () => {
    const late = Date.parse("2026-12-10T11:55:00+07:00");
    const [first] = planSchedule({ videoIds: [1], pages: [page()], existing: [], now: late }).assignments;
    expect(first.at).toBeGreaterThanOrEqual(late + MIN_LEAD_MS);
    expect(vnDay(first.at)).toBe("2026-12-10");
    expect(new Date(first.at + 7 * 3_600_000).getUTCHours()).toBe(16);
  });

  it("tính cả bài đã có trên lịch", () => {
    const existing = [9, 12, 16].map((h) => ({ pageId: 1, at: Date.parse(`2026-12-10T${String(h).padStart(2, "0")}:00:00+07:00`) }));
    const [a] = planSchedule({ videoIds: [9], pages: [page()], existing, now }).assignments;
    expect(vnDay(a.at)).toBe("2026-12-11");
  });

  it("chia đều cho nhiều page, mỗi video chỉ lên một page", () => {
    const plan = planSchedule({ videoIds: [1, 2, 3, 4, 5, 6], pages: [page({ id: 1 }), page({ id: 2 })], existing: [], now });
    expect(plan.assignments.filter((a) => a.pageId === 1)).toHaveLength(3);
    expect(plan.assignments.filter((a) => a.pageId === 2)).toHaveLength(3);
    expect(new Set(plan.assignments.map((a) => a.videoId)).size).toBe(6);
  });

  it("video lặp trong danh sách chỉ được xếp một lần", () => {
    expect(planSchedule({ videoIds: [1, 1, 1], pages: [page()], existing: [], now }).assignments).toHaveLength(1);
  });

  it("page mới chỉ nhận 1 bài/ngày trong tuần đầu", () => {
    const plan = planSchedule({ videoIds: [1, 2, 3], pages: [page({ warmupStartedAt: now })], existing: [], now });
    expect(Object.values(perDay(plan.assignments.map((a) => a.at)))).toEqual([1, 1, 1]);
  });

  it("bỏ qua page đang tạm dừng và báo lý do", () => {
    const plan = planSchedule({ videoIds: [1], pages: [page({ paused: true })], existing: [], now });
    expect(plan.assignments).toEqual([]);
    expect(plan.unassigned).toEqual([1]);
    expect(plan.skippedPages).toEqual([{ pageId: 1, reason: "Page đang tạm dừng" }]);
  });

  it("khung giờ sai định dạng bị bỏ qua, không làm hỏng lịch", () => {
    const plan = planSchedule({ videoIds: [1], pages: [page({ slots: ["25:00", "abc", "20:00"] })], existing: [], now });
    expect(new Date(plan.assignments[0].at + 7 * 3_600_000).getUTCHours()).toBe(20);
  });

  it("hết tầm xếp lịch thì trả video về, không dồn ép", () => {
    const plan = planSchedule({ videoIds: Array.from({ length: 40 }, (_, i) => i + 1), pages: [page({ dailyCap: 1 })], existing: [], now });
    expect(plan.assignments).toHaveLength(28);
    expect(plan.unassigned).toHaveLength(12);
  });

  it("cùng đầu vào cho cùng một lịch", () => {
    const input = { videoIds: [1, 2, 3], pages: [page({ id: 1 }), page({ id: 2 })], existing: [], now };
    expect(planSchedule(input)).toEqual(planSchedule(input));
  });
});
