/**
 * Lớp trừu tượng cho dịch vụ tạo ảnh/video. Muse (qua useapi.net) và provider
 * giả đều cài interface này, nên dây chuyền không phụ thuộc vào một dịch vụ cụ
 * thể và đổi được khi một đường bị chặn.
 */

export type KeyframeRequest = {
  /** Mô tả khung hình: bối cảnh, nhân vật đang làm gì với sản phẩm. */
  prompt: string;
  /** Ảnh tham chiếu (nhân vật, sản phẩm) — đường dẫn tệp trên máy. */
  referenceImages: string[];
  aspect: "9:16";
};

export type ClipRequest = {
  /** Khung hình đầu của cảnh. */
  keyframePath: string;
  /** Mô tả chuyển động/hành động trong cảnh. */
  actionPrompt: string;
  /** Câu nhân vật nói (tiếng Việt). Rỗng nếu cảnh không có lời. */
  spokenLine: string;
  /** Gợi ý giọng cố định của nhân vật. */
  voice?: string;
  seconds: number;
};

export type ProviderJobRef = { provider: string; jobId: string };

/**
 * Vì sao một việc thất bại, để dây chuyền phản ứng đúng:
 * - account: tài khoản hết hạn mức / bị chặn / mất đăng nhập → ngừng dùng tài khoản đó;
 * - busy: tài khoản đang bận hoặc chạm giới hạn tạm thời → chờ rồi thử lại;
 * - refused: dịch vụ từ chối nội dung → thử lại y hệt sẽ lại bị từ chối, phải đổi prompt;
 * - config: khoá API sai hoặc hết gói → dừng, báo người dùng;
 * - other: lỗi tạm thời → thử lại.
 */
export type FailureReason = "account" | "busy" | "refused" | "config" | "other";

export type ProviderJobStatus =
  | { state: "pending" }
  | { state: "done" }
  | { state: "failed"; message: string; reason: FailureReason; retryAt?: number };

export interface VideoProvider {
  readonly id: string;
  /** Thời lượng clip provider tạo ra trong một lần. */
  readonly maxClipSeconds: number;
  submitKeyframe(req: KeyframeRequest): Promise<ProviderJobRef>;
  submitClip(req: ClipRequest): Promise<ProviderJobRef>;
  getStatus(ref: ProviderJobRef): Promise<ProviderJobStatus>;
  /**
   * Tải kết quả về `destBase` + đuôi tệp đúng với loại tệp provider trả về.
   * Trả về đường dẫn đầy đủ. Chỉ gọi khi getStatus trả "done".
   */
  download(ref: ProviderJobRef, destBase: string): Promise<string>;
}

/** Ném ra khi không gửi được việc; `reason` có cùng ý nghĩa như ở ProviderJobStatus. */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly reason: FailureReason,
    /** Thời điểm sớm nhất nên thử lại (ms), nếu dịch vụ cho biết. */
    readonly retryAt?: number,
  ) {
    super(message);
  }
}
