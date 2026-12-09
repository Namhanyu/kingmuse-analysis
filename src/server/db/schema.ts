import { sql } from "drizzle-orm";
import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

const id = () => integer("id").primaryKey({ autoIncrement: true });
const createdAt = () =>
  integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`);
const json = <T>(name: string) => text(name, { mode: "json" }).$type<T>();

// ---------- Sản phẩm & nhân vật ----------

export const products = sqliteTable("products", {
  id: id(),
  shopeeUrl: text("shopee_url"),
  shopId: text("shop_id"),
  itemId: text("item_id"),
  name: text("name").notNull(),
  priceMin: integer("price_min"),
  priceMax: integer("price_max"),
  commissionRate: real("commission_rate"),
  /** Đường dẫn ảnh sản phẩm trong data/media/products. */
  images: json<string[]>("images").notNull().default([]),
  /** Dữ kiện lấy từ trang sản phẩm. Kịch bản chỉ được dùng những gì có ở đây. */
  facts: text("facts").notNull().default(""),
  /** Link tiếp thị dán tay. Dùng khi chưa có Shopee Open API để tạo link riêng cho từng bài. */
  affiliateUrl: text("affiliate_url"),
  /** URL ảnh sản phẩm trên Shopee, đính vào comment để tăng lượt bấm. */
  commentImageUrl: text("comment_image_url"),
  archived: integer("archived", { mode: "boolean" }).notNull().default(false),
  createdAt: createdAt(),
});

export const characters = sqliteTable("characters", {
  id: id(),
  name: text("name").notNull(),
  gender: text("gender", { enum: ["male", "female"] }).notNull(),
  ageRange: text("age_range").notNull(),
  description: text("description").notNull().default(""),
  notes: text("notes").notNull().default(""),
  /** Mô tả giọng cố định để mọi video của nhân vật nói cùng một kiểu. */
  voice: text("voice").notNull().default(""),
  sheetImages: json<string[]>("sheet_images").notNull().default([]),
  createdAt: createdAt(),
});

export const outfits = sqliteTable("outfits", {
  id: id(),
  characterId: integer("character_id")
    .notNull()
    .references(() => characters.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  image: text("image"),
  shopeeLink: text("shopee_link"),
  notes: text("notes").notNull().default(""),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(false),
});

// ---------- Video mẫu (chỉ giữ cấu trúc, không giữ nội dung) ----------

/** Cấu trúc của một video: mỗi cảnh làm việc gì và quay thế nào. Không chứa lời hay hình của video gốc. */
export type StructureCard = {
  summary: string;
  scenes: { purpose: string; shot: string }[];
};

export const referenceVideos = sqliteTable("reference_videos", {
  id: id(),
  /** "manual": người dùng tự ghi bộ khung. "file" / "url": app tự rút bộ khung từ một video người dùng đưa vào. */
  sourceType: text("source_type", { enum: ["manual", "file", "url"] }).notNull(),
  sourceLabel: text("source_label").notNull(),
  /** analyzing: đang chờ phân tích. failed: không rút được bộ khung (xem `error`). */
  status: text("status", { enum: ["analyzing", "ready", "failed"] }).notNull().default("ready"),
  error: text("error"),
  /** Điều người dùng nên biết về kết quả, ví dụ "không nghe được lời nên không kiểm tra trùng lời". */
  note: text("note").notNull().default(""),
  /** Tệp video mẫu trong lúc chờ phân tích. Luôn bị xoá khi phân tích xong hoặc bỏ cuộc. */
  sourcePath: text("source_path"),
  /** Link người dùng dán vào, giữ lại để nhớ bộ khung học từ đâu. */
  sourceUrl: text("source_url"),
  structureCard: json<StructureCard>("structure_card"),
  /** Dấu vân tay n-gram của lời gốc, chỉ để kiểm tra kịch bản mới có trùng không. */
  shingles: json<string[]>("shingles").notNull().default([]),
  durationSec: real("duration_sec"),
  createdAt: createdAt(),
});

// ---------- Video & cảnh ----------

export const videoProviders = ["muse", "manual", "fake"] as const;

export const videoStatuses = [
  "draft",
  "generating",
  "qc",
  "approved",
  "scheduled",
  "posted",
  "rejected",
] as const;

export const videos = sqliteTable(
  "videos",
  {
    id: id(),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id),
    characterId: integer("character_id").references(() => characters.id, { onDelete: "set null" }),
    outfitId: integer("outfit_id").references(() => outfits.id, { onDelete: "set null" }),
    referenceId: integer("reference_id").references(() => referenceVideos.id, { onDelete: "set null" }),
    /** Góc nội dung (mã mẫu dựng sẵn hoặc "ref:<id>"), để các video cùng sản phẩm không lặp ý. */
    angle: text("angle").notNull().default(""),
    /** Đường dựng hình: muse = tự động qua tài khoản Muse; manual = tự dán vào muse.ai rồi tải tệp lên; fake = hình thử, không đăng được. */
    provider: text("provider", { enum: videoProviders }).notNull().default("manual"),
    scriptSource: text("script_source", { enum: ["claude", "template", "manual"] }).notNull().default("manual"),
    /** true: dừng sau khi có khung hình để người dùng xem trước khi tốn lượt dựng clip. */
    reviewKeyframes: integer("review_keyframes", { mode: "boolean" }).notNull().default(false),
    title: text("title").notNull().default(""),
    caption: text("caption").notNull().default(""),
    status: text("status", { enum: videoStatuses }).notNull().default("draft"),
    /** Lỗi gần nhất ở cấp video (viết kịch bản, ghép). */
    error: text("error"),
    finalPath: text("final_path"),
    durationSec: real("duration_sec"),
    /** Perceptual hash để chặn đăng video gần trùng nhau. */
    phash: text("phash"),
    aiLabel: integer("ai_label", { mode: "boolean" }).notNull().default(true),
    approvedAt: integer("approved_at", { mode: "timestamp_ms" }),
    createdAt: createdAt(),
  },
  (t) => [index("videos_status_idx").on(t.status)],
);

/** Cờ cảnh báo của một cảnh. "block" phải xử lý (sửa, tạo lại hoặc chủ động chấp nhận) trước khi duyệt video. */
export type SceneFlag = { kind: string; severity: "block" | "warn"; detail: string };

/** Việc đang chờ ở dịch vụ tạo hình. Lưu lại để khởi động lại app không phải tạo (và trả tiền) lần nữa. */
export type ProviderTask = { provider: string; jobId: string; accountId: number | null; submittedAt: number };

export const sceneStatuses = ["pending", "keyframing", "keyframe_ready", "clipping", "checking", "done", "flagged", "failed"] as const;

export const scenes = sqliteTable(
  "scenes",
  {
    id: id(),
    videoId: integer("video_id")
      .notNull()
      .references(() => videos.id, { onDelete: "cascade" }),
    idx: integer("idx").notNull(),
    durationSec: real("duration_sec").notNull(),
    spokenLine: text("spoken_line").notNull().default(""),
    visualPrompt: text("visual_prompt").notNull().default(""),
    actionPrompt: text("action_prompt").notNull().default(""),
    keyframePath: text("keyframe_path"),
    clipPath: text("clip_path"),
    status: text("status", { enum: sceneStatuses }).notNull().default("pending"),
    keyframeTask: json<ProviderTask>("keyframe_task"),
    clipTask: json<ProviderTask>("clip_task"),
    /** Cờ của kịch bản (nhịp nói, dữ kiện, trùng lặp). */
    scriptFlags: json<SceneFlag[]>("script_flags").notNull().default([]),
    /** Cờ của clip sau khi nghe lại. */
    qcFlags: json<SceneFlag[]>("qc_flags").notNull().default([]),
    /** Người dùng đã xem và chấp nhận các cờ hiện có của cảnh này. */
    flagsAccepted: integer("flags_accepted", { mode: "boolean" }).notNull().default(false),
    /** Lời nghe được từ clip. */
    transcript: text("transcript"),
    /** Số lần đã tạo clip cho cảnh này. */
    attempts: integer("attempts").notNull().default(0),
    error: text("error"),
  },
  (t) => [uniqueIndex("scenes_video_idx").on(t.videoId, t.idx)],
);

// ---------- Tài khoản Muse (vật tư tiêu hao, tách khỏi danh tính Facebook) ----------

export const museAccounts = sqliteTable("muse_accounts", {
  id: id(),
  label: text("label").notNull(),
  transport: text("transport", { enum: ["useapi", "manual"] }).notNull(),
  /** Thông tin kết nối, đã mã hoá bằng crypto.encryptSecret. */
  credentialEnc: text("credential_enc"),
  /** Dấu vân tay của email (crypto.fingerprint) để không thêm trùng một tài khoản. */
  identityHash: text("identity_hash").unique(),
  /** Tài khoản hết hạn mức tạm thời: tự dùng lại sau mốc này. */
  exhaustedUntil: integer("exhausted_until", { mode: "timestamp_ms" }),
  status: text("status", { enum: ["healthy", "disabled", "exhausted"] }).notNull().default("healthy"),
  /** Số việc chạy cùng lúc trên tài khoản này. */
  maxJobs: integer("max_jobs").notNull().default(2),
  lastError: text("last_error"),
  lastUsedAt: integer("last_used_at", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
});

// ---------- Page & bài đăng ----------

export const pages = sqliteTable("pages", {
  id: id(),
  fbPageId: text("fb_page_id").notNull().unique(),
  name: text("name").notNull(),
  /** Token page đã mã hoá. null = page đăng tay: app chỉ xếp lịch và xuất gói đăng. */
  tokenEnc: text("token_enc"),
  /** Hashtag nối vào cuối caption của mọi bài trên page này. */
  hashtags: json<string[]>("hashtags").notNull().default([]),
  /** Trần số bài mỗi ngày. Bộ xếp lịch không bao giờ vượt con số này. */
  dailyCap: integer("daily_cap").notNull().default(3),
  minGapMinutes: integer("min_gap_minutes").notNull().default(120),
  /** Khung giờ đăng trong ngày, dạng "HH:MM". */
  slots: json<string[]>("slots").notNull().default(["09:00", "12:00", "16:00", "19:30", "22:00"]),
  /** Mốc bắt đầu lịch khởi động cho page mới (tuần 1: 1 bài/ngày, tuần 2: 2…). */
  warmupStartedAt: integer("warmup_started_at", { mode: "timestamp_ms" }),
  paused: integer("paused", { mode: "boolean" }).notNull().default(false),
  pausedReason: text("paused_reason"),
  createdAt: createdAt(),
});

export const posts = sqliteTable(
  "posts",
  {
    id: id(),
    videoId: integer("video_id")
      .notNull()
      .references(() => videos.id),
    pageId: integer("page_id")
      .notNull()
      .references(() => pages.id),
    scheduledAt: integer("scheduled_at", { mode: "timestamp_ms" }).notNull(),
    status: text("status", {
      enum: ["queued", "uploading", "scheduled", "published", "commented", "error", "cancelled"],
    })
      .notNull()
      .default("queued"),
    /** Caption đã chốt lúc xếp lịch (tiêu đề + hashtag + dòng công bố). */
    caption: text("caption").notNull().default(""),
    reelId: text("reel_id"),
    permalink: text("permalink"),
    affiliateUrl: text("affiliate_url"),
    subId: text("sub_id"),
    commentText: text("comment_text").notNull().default(""),
    commentImageUrl: text("comment_image_url"),
    commentId: text("comment_id"),
    error: text("error"),
    createdAt: createdAt(),
  },
  (t) => [
    index("posts_page_time_idx").on(t.pageId, t.scheduledAt),
    // Một video chỉ lên đúng một page. Bài đã huỷ không tính, để xếp lại được.
    uniqueIndex("posts_video_active_idx").on(t.videoId).where(sql`status <> 'cancelled'`),
  ],
);

// ---------- Hàng đợi job ----------

export const jobs = sqliteTable(
  "jobs",
  {
    id: id(),
    type: text("type").notNull(),
    payload: json<unknown>("payload").notNull(),
    /** Khoá chống trùng: không xếp job mới nếu job cùng khoá còn đang chờ hoặc đang chạy. */
    dedupeKey: text("dedupe_key"),
    status: text("status", { enum: ["queued", "running", "done", "failed"] }).notNull().default("queued"),
    priority: integer("priority").notNull().default(0),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    runAfter: integer("run_after", { mode: "timestamp_ms" }).notNull(),
    lockedAt: integer("locked_at", { mode: "timestamp_ms" }),
    lockedBy: text("locked_by"),
    result: json<unknown>("result"),
    error: text("error"),
    createdAt: createdAt(),
    finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
  },
  (t) => [
    index("jobs_claim_idx").on(t.status, t.runAfter, t.priority),
    uniqueIndex("jobs_dedupe_idx").on(t.dedupeKey).where(sql`dedupe_key is not null and status in ('queued', 'running')`),
  ],
);

// ---------- Báo cáo & nhật ký ----------

export const commissionDaily = sqliteTable(
  "commission_daily",
  {
    id: id(),
    date: text("date").notNull(),
    subId: text("sub_id").notNull(),
    clicks: integer("clicks").notNull().default(0),
    orders: integer("orders").notNull().default(0),
    commission: integer("commission").notNull().default(0),
    gmv: integer("gmv").notNull().default(0),
  },
  (t) => [uniqueIndex("commission_date_sub_idx").on(t.date, t.subId)],
);

export const eventLog = sqliteTable(
  "event_log",
  {
    id: id(),
    at: createdAt(),
    scope: text("scope").notNull(),
    level: text("level", { enum: ["info", "warn", "error"] }).notNull().default("info"),
    message: text("message").notNull(),
    data: json<unknown>("data"),
  },
  (t) => [index("event_log_at_idx").on(t.at)],
);
