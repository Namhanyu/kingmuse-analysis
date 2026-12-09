import fs from "node:fs/promises";

/**
 * Đăng Reels và comment lên Page qua Graph API chính thức.
 * Tài liệu: https://developers.facebook.com/docs/video-api/guides/reels-publishing
 * CHƯA chạy với page thật — kiểm chứng bằng `pnpm spike:facebook`.
 *
 * Quyền cần có trên token page: pages_manage_posts (đăng), pages_manage_engagement
 * (comment), pages_read_engagement. Giới hạn của Meta: 30 Reels/page/24 giờ.
 */

export class GraphApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: number | undefined,
    readonly subcode: number | undefined,
    message: string,
  ) {
    super(`Graph API ${code ?? status}${subcode ? `/${subcode}` : ""}: ${message}`);
  }

  /**
   * Lỗi cho thấy Meta đang hạn chế page/app (spam, chính sách, giới hạn tần suất,
   * token bị thu hồi). Gặp các lỗi này thì tạm dừng page, không thử lại.
   */
  get shouldPausePage(): boolean {
    return [4, 17, 32, 190, 200, 368, 613].includes(this.code ?? -1);
  }
}

export type PublishOptions =
  | { mode: "now" }
  /** Lên lịch phía Meta: bài vẫn lên đúng giờ dù máy này tắt. */
  | { mode: "schedule"; at: Date };

export class FacebookPageClient {
  private readonly base: string;

  constructor(
    private readonly pageId: string,
    private readonly pageToken: string,
    version = "v26.0",
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.base = `https://graph.facebook.com/${version}`;
  }

  private async call<T>(url: string, init: RequestInit = {}, timeoutMs = 30_000): Promise<T> {
    const res = await this.fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    const body = (await res.json().catch(() => ({}))) as T & { error?: { message: string; code?: number; error_subcode?: number } };
    if (!res.ok || body.error) {
      throw new GraphApiError(res.status, body.error?.code, body.error?.error_subcode, body.error?.message ?? res.statusText);
    }
    return body;
  }

  private post<T>(path: string, params: Record<string, string>): Promise<T> {
    // Token đi trong body, không nằm trên URL (tránh lọt vào log).
    return this.call<T>(`${this.base}${path}`, { method: "POST", body: new URLSearchParams({ ...params, access_token: this.pageToken }) });
  }

  private get<T>(path: string, fields: string): Promise<T> {
    return this.call<T>(`${this.base}${path}?fields=${encodeURIComponent(fields)}`, {
      headers: { Authorization: `Bearer ${this.pageToken}` },
    });
  }

  getPage() {
    return this.get<{ id: string; name: string }>(`/${this.pageId}`, "id,name");
  }

  /**
   * Đăng Reel gồm ba bước tách rời để chạy lại được mà không đăng trùng: người
   * gọi lưu `videoId` ngay sau bước 1, rồi mới sang bước 2 và 3.
   */
  startReel() {
    return this.post<{ video_id: string; upload_url: string }>(`/${this.pageId}/video_reels`, { upload_phase: "start" });
  }

  async uploadReel(uploadUrl: string, file: string): Promise<void> {
    // Token page chỉ được gửi tới máy chủ tải lên của Facebook, không phải bất kỳ địa chỉ nào API trả về.
    const url = new URL(uploadUrl);
    if (url.protocol !== "https:" || url.hostname !== "rupload.facebook.com") {
      throw new Error(`Địa chỉ tải lên không phải của Facebook: ${url.hostname}`);
    }
    const data = await fs.readFile(file);
    await this.call<{ success: boolean }>(
      uploadUrl,
      { method: "POST", headers: { Authorization: `OAuth ${this.pageToken}`, offset: "0", file_size: String(data.byteLength) }, body: new Uint8Array(data) },
      300_000,
    );
  }

  async finishReel(videoId: string, description: string, opts: PublishOptions): Promise<void> {
    const finish: Record<string, string> = { upload_phase: "finish", video_id: videoId, description };
    if (opts.mode === "schedule") {
      finish.video_state = "SCHEDULED";
      finish.scheduled_publish_time = String(Math.floor(opts.at.getTime() / 1000));
    } else {
      finish.video_state = "PUBLISHED";
    }
    await this.post<{ success: boolean }>(`/${this.pageId}/video_reels`, finish);
  }

  /** Cả ba bước liền nhau, cho script spike. Dây chuyền thật gọi từng bước để lưu videoId ở giữa. */
  async publishReel(file: string, description: string, opts: PublishOptions): Promise<string> {
    const start = await this.startReel();
    await this.uploadReel(start.upload_url, file);
    await this.finishReel(start.video_id, description, opts);
    return start.video_id;
  }

  /** Gỡ một Reel (ví dụ bài đã lên lịch nhưng người dùng huỷ). */
  async deleteVideo(videoId: string): Promise<void> {
    await this.call<{ success: boolean }>(`${this.base}/${videoId}`, { method: "DELETE", headers: { Authorization: `Bearer ${this.pageToken}` } });
  }

  getReelStatus(videoId: string) {
    type Phase = { status?: string; error?: { message?: string } };
    return this.get<{
      status?: { video_status?: string; uploading_phase?: Phase; processing_phase?: Phase; publishing_phase?: Phase & { publish_status?: string } };
      permalink_url?: string;
    }>(`/${videoId}`, "status,permalink_url");
  }

  /** Comment link tiếp thị (kèm ảnh sản phẩm nếu có) dưới Reel đã lên. */
  async comment(videoId: string, message: string, imageUrl?: string): Promise<string> {
    const params: Record<string, string> = { message };
    if (imageUrl) params.attachment_url = imageUrl;
    return (await this.post<{ id: string }>(`/${videoId}/comments`, params)).id;
  }
}
