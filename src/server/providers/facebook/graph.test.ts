import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FacebookPageClient, GraphApiError } from "./graph";

const video = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "aff-fb-")), "v.mp4");
fs.writeFileSync(video, "12345");

function recorder(responses: unknown[]) {
  const calls: { url: string; headers: Record<string, string>; params: Record<string, string> }[] = [];
  const impl = (async (url: RequestInfo | URL, init: RequestInit = {}) => {
    calls.push({
      url: String(url),
      headers: (init.headers ?? {}) as Record<string, string>,
      params: init.body instanceof URLSearchParams ? Object.fromEntries(init.body) : {},
    });
    const next = responses.shift() as { status?: number } & Record<string, unknown>;
    return Response.json(next, { status: next.status ?? 200 });
  }) as typeof fetch;
  return { impl, calls };
}

describe("FacebookPageClient", () => {
  it("đăng Reel theo ba bước start → upload → finish, token không nằm trên URL", async () => {
    const { impl, calls } = recorder([{ video_id: "v1", upload_url: "https://rupload.facebook.com/video-upload/v26.0/v1" }, { success: true }, { success: true }]);
    const id = await new FacebookPageClient("p1", "TOKEN", "v26.0", impl).publishReel(video, "Bếp củi không khói #giadung", { mode: "now" });

    expect(id).toBe("v1");
    expect(calls[0]).toMatchObject({ url: "https://graph.facebook.com/v26.0/p1/video_reels", params: { upload_phase: "start", access_token: "TOKEN" } });
    expect(calls[1].headers).toMatchObject({ Authorization: "OAuth TOKEN", offset: "0", file_size: "5" });
    expect(calls[2].params).toMatchObject({ upload_phase: "finish", video_id: "v1", video_state: "PUBLISHED", description: "Bếp củi không khói #giadung" });
    expect(calls.every((c) => !c.url.includes("TOKEN"))).toBe(true);
  });

  it("không gửi token page tới địa chỉ tải lên lạ", async () => {
    const { impl, calls } = recorder([{ video_id: "v9", upload_url: "https://evil.example.com/upload" }]);
    await expect(new FacebookPageClient("p1", "TOKEN", "v26.0", impl).publishReel(video, "d", { mode: "now" })).rejects.toThrow("không phải của Facebook");
    expect(calls).toHaveLength(1);
  });

  it("lên lịch phía Meta với thời điểm tính bằng giây", async () => {
    const { impl, calls } = recorder([{ video_id: "v2", upload_url: "https://rupload.facebook.com/x" }, { success: true }, { success: true }]);
    await new FacebookPageClient("p1", "T", "v26.0", impl).publishReel(video, "d", { mode: "schedule", at: new Date("2026-12-10T09:00:00+07:00") });
    expect(calls[2].params).toMatchObject({ video_state: "SCHEDULED", scheduled_publish_time: "1796868000" });
  });

  it("comment kèm ảnh sản phẩm", async () => {
    const { impl, calls } = recorder([{ id: "c1" }]);
    expect(await new FacebookPageClient("p1", "T", "v26.0", impl).comment("v1", "Mua tại đây: https://s.shopee.vn/abc", "https://cf.shopee.vn/a.jpg")).toBe("c1");
    expect(calls[0]).toMatchObject({ url: "https://graph.facebook.com/v26.0/v1/comments", params: { attachment_url: "https://cf.shopee.vn/a.jpg" } });
  });

  it("lỗi spam/chính sách được đánh dấu để tạm dừng page, lỗi thường thì không", async () => {
    const spam = recorder([{ status: 400, error: { message: "Blocked for spam", code: 368, error_subcode: 1390008 } }]);
    const err = await new FacebookPageClient("p1", "T", "v26.0", spam.impl).getPage().catch((e) => e);
    expect(err).toBeInstanceOf(GraphApiError);
    expect(err.shouldPausePage).toBe(true);
    expect(err.message).toBe("Graph API 368/1390008: Blocked for spam");

    const transient = recorder([{ status: 500, error: { message: "Unknown error", code: 1 } }]);
    const err2 = await new FacebookPageClient("p1", "T", "v26.0", transient.impl).getPage().catch((e) => e);
    expect(err2.shouldPausePage).toBe(false);
  });
});
