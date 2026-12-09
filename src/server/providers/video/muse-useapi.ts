import fs from "node:fs/promises";
import path from "node:path";
import { ProviderError, type ClipRequest, type FailureReason, type KeyframeRequest, type ProviderJobRef, type ProviderJobStatus, type VideoProvider } from "./types";

/**
 * Muse (muse.ai của Meta) qua useapi.net — dịch vụ bên thứ ba biến tài khoản
 * Muse thành REST API. Viết theo tài liệu https://useapi.net/docs/api-muse-v1
 * (đọc lại 09/12/2026); CHƯA chạy với tài khoản thật — kiểm chứng bằng
 * `pnpm spike:muse` trước khi dùng trong dây chuyền.
 *
 * Lưu ý vận hành:
 * - Mật khẩu tài khoản Muse được gửi cho useapi.net khi thêm tài khoản. Chỉ
 *   dùng tài khoản Muse riêng, không bao giờ dùng nick quản trị page Facebook.
 * - Mọi clip dài khoảng 10 giây, 720×1280; không có tham số chọn thời lượng,
 *   tỉ lệ khung hình phải ghi trong prompt.
 * - Khi Muse từ chối một yêu cầu, gửi lại y hệt sẽ nhận cùng câu trả lời.
 */

const BASE = "https://api.useapi.net/v1/muse";
/** Tải ảnh/clip lên hoặc xuống có thể chậm; các lệnh khác phải trả lời nhanh. */
const TIMEOUT_MS = 30_000;
const TRANSFER_TIMEOUT_MS = 180_000;
const MAX_IMAGES = 9;

const MIME: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
};
const EXT: Record<string, string> = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "video/mp4": ".mp4" };

export type MuseAccountInfo = {
  email: string;
  health?: string;
  videoRegionBlocked?: boolean;
  quota?: unknown;
};

type MuseAsset = { assetId: string; type: "image" | "video" | "audio"; mime: string; origin?: string };
type MuseJob = {
  jobid: string;
  type?: "image" | "video";
  status: string;
  result?: { text?: string | null; assets?: MuseAsset[] };
  error?: { code?: number; message?: string; retryAt?: string };
};

export class UseapiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly retryAt?: number,
  ) {
    super(`useapi ${status}: ${message}`);
  }
}

/**
 * Phân loại mã lỗi theo tài liệu. `where` cần thiết vì 404 có hai nghĩa: lúc gửi
 * việc là "tài khoản chưa cấu hình", lúc hỏi trạng thái chỉ là "không còn việc này".
 */
export function classify(code: number, message: string, where: "submit" | "status"): FailureReason {
  if (code === 401 || code === 402) return "config";
  if (code === 412 || code === 596) return "account";
  if (code === 404) return where === "submit" ? "account" : "other";
  if (code === 429) return "busy";
  if (code === 403) return /switched off video|country or region/i.test(message) ? "account" : "refused";
  return "other";
}

export class MuseUseapiClient {
  constructor(
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async request<T>(pathname: string, init: RequestInit = {}, timeoutMs = TIMEOUT_MS): Promise<T> {
    const res = await this.fetchImpl(`${BASE}${pathname}`, {
      ...init,
      headers: { Authorization: `Bearer ${this.token}`, ...init.headers },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let body: unknown;
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      body = { error: text.slice(0, 300) };
    }
    if (!res.ok) {
      const b = body as { error?: string | { message?: string }; retryAt?: string };
      const message = typeof b.error === "string" ? b.error : (b.error?.message ?? res.statusText);
      const retryAfter = Number(res.headers.get("retry-after"));
      const retryAt = b.retryAt ? Date.parse(b.retryAt) : retryAfter > 0 ? Date.now() + retryAfter * 1000 : undefined;
      throw new UseapiError(res.status, message, Number.isFinite(retryAt) ? retryAt : undefined);
    }
    return body as T;
  }

  private json(body: unknown): RequestInit {
    return { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  }

  /** Thêm (hoặc đăng nhập lại) một tài khoản Muse. Mật khẩu chỉ đi qua, không lưu trên máy. */
  addAccount(email: string, password: string, maxJobs = 2) {
    return this.request<MuseAccountInfo>("/accounts", this.json({ email, password, maxJobs }), 90_000);
  }

  getAccount(email: string) {
    return this.request<MuseAccountInfo>(`/accounts/${encodeURIComponent(email)}`);
  }

  /** Gỡ tài khoản khỏi useapi.net, để dịch vụ đó không còn giữ phiên đăng nhập Muse. */
  deleteAccount(email: string) {
    return this.request<unknown>(`/accounts/${encodeURIComponent(email)}`, { method: "DELETE" });
  }

  async uploadAsset(file: string, email?: string): Promise<string> {
    const mime = MIME[path.extname(file).toLowerCase()];
    if (!mime) throw new Error(`Định dạng tệp không hỗ trợ: ${file}`);
    const data = await fs.readFile(file);
    const query = email ? `?email=${encodeURIComponent(email)}` : "";
    const res = await this.request<{ assetId: string }>(
      `/assets${query}`,
      { method: "POST", headers: { "Content-Type": mime }, body: new Uint8Array(data) },
      TRANSFER_TIMEOUT_MS,
    );
    return res.assetId;
  }

  submitJob(kind: "image" | "video", body: Record<string, unknown>) {
    return this.request<MuseJob>(`/jobs/${kind}`, this.json({ ...body, async: true }));
  }

  getJob(jobid: string) {
    return this.request<MuseJob>(`/jobs/${encodeURIComponent(jobid)}`);
  }

  async downloadAsset(assetId: string, destPath: string): Promise<void> {
    const res = await this.fetchImpl(`${BASE}/assets/${encodeURIComponent(assetId)}`, {
      headers: { Authorization: `Bearer ${this.token}` },
      signal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS),
    });
    if (!res.ok) throw new UseapiError(res.status, await res.text().then((t) => t.slice(0, 300)));
    await fs.mkdir(path.dirname(destPath), { recursive: true });
    await fs.writeFile(destPath, new Uint8Array(await res.arrayBuffer()));
  }
}

/** Ghép prompt tạo clip: khung đầu là image_1, câu trong ngoặc kép sẽ được nói thành lời. */
export function buildClipPrompt(req: Pick<ClipRequest, "actionPrompt" | "spokenLine" | "voice">): string {
  const parts = [`Animate image_1: ${req.actionPrompt.trim()}`];
  if (req.spokenLine.trim()) {
    // Ngoặc kép trong lời thoại sẽ làm Muse hiểu sai chỗ bắt đầu/kết thúc câu nói.
    const line = req.spokenLine.trim().replace(/["“”]/g, "");
    const voice = req.voice?.trim() ? ` bằng giọng ${req.voice.trim()}` : "";
    parts.push(`Nhân vật nói tiếng Việt${voice}: "${line}"`);
  } else {
    parts.push("Không có lời thoại.");
  }
  parts.push("Giữ nguyên khuôn mặt, trang phục và sản phẩm như trong image_1. In exactly 9:16 aspect ratio.");
  return parts.join(" ");
}

export function buildKeyframePrompt(req: KeyframeRequest): string {
  const refs = req.referenceImages.slice(0, MAX_IMAGES).map((_, i) => `image_${i + 1}`).join(", ");
  const useRefs = refs ? ` Dùng đúng người và sản phẩm trong ${refs}.` : "";
  return `${req.prompt.trim()}${useRefs} Ảnh chụp thực tế, in exactly ${req.aspect} aspect ratio.`;
}

/** Provider gắn với MỘT tài khoản Muse (chọn bằng email). Dây chuyền chọn tài khoản khoẻ rồi tạo provider. */
export class MuseUseapiProvider implements VideoProvider {
  readonly id = "muse-useapi";
  readonly maxClipSeconds = 10;

  constructor(
    private readonly client: MuseUseapiClient,
    private readonly email: string,
  ) {}

  private async submit(fn: () => Promise<MuseJob>): Promise<ProviderJobRef> {
    try {
      const job = await fn();
      return { provider: this.id, jobId: job.jobid };
    } catch (err) {
      if (err instanceof UseapiError) throw new ProviderError(err.message, classify(err.status, err.message, "submit"), err.retryAt);
      throw err;
    }
  }

  submitKeyframe(req: KeyframeRequest): Promise<ProviderJobRef> {
    return this.submit(async () => {
      const body: Record<string, unknown> = { prompt: buildKeyframePrompt(req), email: this.email };
      for (const [i, file] of req.referenceImages.slice(0, MAX_IMAGES).entries()) {
        body[`image_${i + 1}`] = await this.client.uploadAsset(file, this.email);
      }
      return this.client.submitJob("image", body);
    });
  }

  submitClip(req: ClipRequest): Promise<ProviderJobRef> {
    return this.submit(async () => {
      const image_1 = await this.client.uploadAsset(req.keyframePath, this.email);
      return this.client.submitJob("video", { prompt: buildClipPrompt(req), image_1, email: this.email });
    });
  }

  async getStatus(ref: ProviderJobRef): Promise<ProviderJobStatus> {
    let job: MuseJob;
    try {
      job = await this.client.getJob(ref.jobId);
    } catch (err) {
      // Không đọc được trạng thái (mạng, 5xx) chưa có nghĩa là việc hỏng: coi như đang chờ.
      if (err instanceof UseapiError && err.status === 404) {
        return { state: "failed", message: "useapi.net không còn giữ việc này", reason: "other" };
      }
      if (err instanceof UseapiError && (err.status === 401 || err.status === 402)) {
        return { state: "failed", message: err.message, reason: "config" };
      }
      return { state: "pending" };
    }
    if (job.status === "completed") return { state: "done" };
    // Trạng thái lạ (API thêm giá trị mới) thì tiếp tục chờ thay vì bỏ việc đang chạy.
    if (job.status !== "failed") return { state: "pending" };
    const code = job.error?.code ?? 0;
    const message = job.error?.message ?? "Muse không trả kết quả";
    const retryAt = job.error?.retryAt ? Date.parse(job.error.retryAt) : undefined;
    return { state: "failed", message, reason: classify(code, message, "status"), retryAt: Number.isFinite(retryAt) ? retryAt : undefined };
  }

  async download(ref: ProviderJobRef, destBase: string): Promise<string> {
    const job = await this.client.getJob(ref.jobId);
    // Theo tài liệu, tệp hoàn chỉnh luôn đứng đầu danh sách.
    const wanted = job.type === "video" ? "video" : job.type === "image" ? "image" : undefined;
    const assets = job.result?.assets ?? [];
    const asset = assets.find((a) => !wanted || a.type === wanted) ?? assets[0];
    if (!asset) throw new Error(`Job ${ref.jobId} không có tệp kết quả`);
    const dest = `${destBase}${EXT[asset.mime] ?? (asset.type === "video" ? ".mp4" : ".jpg")}`;
    await this.client.downloadAsset(asset.assetId, dest);
    return dest;
  }
}
