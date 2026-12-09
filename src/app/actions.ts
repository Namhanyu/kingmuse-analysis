"use server";

import { execFile } from "node:child_process";
import { and, eq, inArray, ne } from "drizzle-orm";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { encryptSecret, fingerprint, decryptSecret } from "@/server/crypto";
import { getDb } from "@/server/db";
import { characters, museAccounts, outfits, pages, posts, products, referenceVideos, scenes, videoProviders, videos } from "@/server/db/schema";
import { env } from "@/server/env";
import { enqueue } from "@/server/jobs/queue";
import { assertLocalRequest } from "@/server/local-only";
import { logEvent } from "@/server/log";
import { run } from "@/server/media/ffmpeg";
import { ensureDirFor, mediaRel, removeMedia, saveUpload, UploadError } from "@/server/media/store";
import { attachUpload, continueToClips, maybeAssemble, regenerate, startBuild } from "@/server/pipeline/build";
import { approveVideo, cancelPost, exportPackage, markPostedManually, rejectVideo, reschedulePost, scheduleApproved, unapproveVideo } from "@/server/pipeline/publish";
import { HARD_DAILY_CAP } from "@/server/pipeline/scheduler";
import { queueReference, removeReference } from "@/server/pipeline/reference";
import { createVideos, editScene } from "@/server/pipeline/script";
import { shingles } from "@/server/pipeline/text";
import { parseVideoUrl, ytdlpAvailable } from "@/server/providers/download/ytdlp";
import { FacebookPageClient, GraphApiError } from "@/server/providers/facebook/graph";
import { claudeConfigured } from "@/server/providers/llm/claude";
import { MuseUseapiClient, UseapiError } from "@/server/providers/video/muse-useapi";

export type FormState = { error?: string; ok?: string };

const idInput = z.coerce.number().int().positive();
const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();
const files = (fd: FormData, key: string) => fd.getAll(key).filter((f): f is File => f instanceof File && f.size > 0);
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Bọc một thao tác: kiểm tra request, chạy, làm mới trang, và đổi lỗi thành thông báo hiển thị cạnh nút. */
async function act(fn: () => Promise<string | void> | string | void): Promise<FormState> {
  try {
    await assertLocalRequest();
    const ok = await fn();
    refresh();
    return { ok: ok ?? undefined };
  } catch (err) {
    if (err instanceof z.ZodError) return { error: err.issues[0].message };
    if (err instanceof UploadError || err instanceof Error) return { error: err.message };
    return { error: String(err) };
  }
}

// ---------- Tài khoản Muse ----------

const museAccountInput = z.object({
  label: z.string().trim().min(1, "Đặt tên gợi nhớ cho tài khoản.").max(60),
  transport: z.enum(["useapi", "manual"]),
  email: z.string().trim().toLowerCase().max(200),
  password: z.string().max(200),
});

export async function addMuseAccount(_prev: FormState, fd: FormData): Promise<FormState> {
  await assertLocalRequest();
  const parsed = museAccountInput.safeParse({ label: fd.get("label") ?? "", transport: fd.get("transport") ?? "", email: fd.get("email") ?? "", password: fd.get("password") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { label, transport, email, password } = parsed.data;
  const db = getDb();

  if (transport === "manual") {
    db.insert(museAccounts).values({ label, transport }).run();
    logEvent(db, "muse", `Thêm tài khoản thủ công "${label}"`);
    refresh();
    return { ok: `Đã thêm "${label}".` };
  }

  if (!z.email().safeParse(email).success) return { error: "Nhập email đăng nhập muse.ai của tài khoản." };
  if (!password) return { error: "Nhập mật khẩu muse.ai để useapi.net đăng nhập tài khoản." };
  if (!env.useapiToken) return { error: "Chưa có USEAPI_TOKEN trong .env.local. Thêm khoá rồi khởi động lại app." };
  const identityHash = fingerprint(email);
  if (db.select({ id: museAccounts.id }).from(museAccounts).where(eq(museAccounts.identityHash, identityHash)).get()) {
    return { error: "Tài khoản Muse này đã có trong danh sách." };
  }

  try {
    // Mật khẩu chỉ chuyển cho useapi.net, không lưu trên máy này.
    const info = await new MuseUseapiClient(env.useapiToken).addAccount(email, password);
    db.insert(museAccounts).values({ label, transport, credentialEnc: encryptSecret(email), identityHash }).run();
    logEvent(db, "muse", `Kết nối tài khoản Muse "${label}" qua useapi.net`, "info", { videoRegionBlocked: info.videoRegionBlocked ?? null });
    refresh();
    return {
      ok: info.videoRegionBlocked ? `Đã kết nối "${label}", nhưng Muse đang tắt tạo video cho tài khoản này (chặn theo vùng).` : `Đã kết nối "${label}".`,
    };
  } catch (err) {
    if (err instanceof UseapiError) {
      const hint =
        err.status === 596 ? " Meta yêu cầu xác minh: đăng nhập muse.ai bằng trình duyệt một lần rồi thêm lại." : err.status === 402 ? " Tài khoản useapi.net chưa có gói thuê bao." : "";
      return { error: `useapi.net từ chối (${err.status}): ${err.message}.${hint}` };
    }
    return { error: `Không gọi được useapi.net: ${message(err)}` };
  }
}

export async function setMuseAccountStatus(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(() => {
    const status = z.enum(["healthy", "disabled"]).parse(fd.get("status"));
    getDb().update(museAccounts).set({ status, lastError: null, exhaustedUntil: null }).where(eq(museAccounts.id, idInput.parse(fd.get("id")))).run();
  });
}

/** Xoá tài khoản ở cả hai nơi: gỡ phiên đăng nhập khỏi useapi.net trước, rồi mới xoá trên máy. */
export async function deleteMuseAccount(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(async () => {
    const db = getDb();
    const account = db.select().from(museAccounts).where(eq(museAccounts.id, idInput.parse(fd.get("id")))).get();
    if (!account) return;
    if (account.transport === "useapi" && account.credentialEnc && env.useapiToken) {
      try {
        await new MuseUseapiClient(env.useapiToken).deleteAccount(decryptSecret(account.credentialEnc));
      } catch (err) {
        // 404: useapi.net không còn giữ tài khoản này, coi như đã gỡ.
        if (!(err instanceof UseapiError && err.status === 404)) {
          throw new Error(`Chưa gỡ được tài khoản khỏi useapi.net (${message(err)}), nên chưa xoá. Thử lại, hoặc gỡ trên trang useapi.net.`);
        }
      }
    }
    db.delete(museAccounts).where(eq(museAccounts.id, account.id)).run();
    logEvent(db, "muse", `Xoá tài khoản Muse "${account.label}"`);
  });
}

// ---------- Sản phẩm ----------

const productInput = z.object({
  name: z.string().min(3, "Nhập tên sản phẩm.").max(200),
  facts: z.string().max(6000),
  shopeeUrl: z.union([z.literal(""), z.url("Link Shopee không hợp lệ.")]),
  affiliateUrl: z.union([z.literal(""), z.url("Link tiếp thị không hợp lệ.")]),
  commentImageUrl: z.union([z.literal(""), z.url("Link ảnh không hợp lệ.").startsWith("https://", "Link ảnh phải bắt đầu bằng https://")]),
  price: z.union([z.literal(""), z.coerce.number("Giá phải là số.").int().min(0).max(1_000_000_000)]),
});

export async function saveProduct(_prev: FormState, fd: FormData): Promise<FormState> {
  let createdId: number | null = null;
  const state = await act(async () => {
    const input = productInput.parse({
      name: str(fd, "name"),
      facts: str(fd, "facts"),
      shopeeUrl: str(fd, "shopeeUrl"),
      affiliateUrl: str(fd, "affiliateUrl"),
      commentImageUrl: str(fd, "commentImageUrl"),
      price: str(fd, "price").replace(/[.,\sđ]/g, ""),
    });
    const db = getDb();
    const id = fd.get("id") ? idInput.parse(fd.get("id")) : null;
    const existing = id ? db.select().from(products).where(eq(products.id, id)).get() : null;
    const uploaded = files(fd, "images");
    if ((existing?.images.length ?? 0) + uploaded.length > 6) throw new Error("Mỗi sản phẩm tối đa 6 ảnh.");
    const added: string[] = [];
    for (const f of uploaded) added.push(await saveUpload(f, mediaRel("products"), "image"));
    const values = {
      name: input.name,
      facts: input.facts,
      shopeeUrl: input.shopeeUrl || null,
      affiliateUrl: input.affiliateUrl || null,
      commentImageUrl: input.commentImageUrl || null,
      priceMin: input.price === "" ? null : input.price,
      images: [...(existing?.images ?? []), ...added],
    };
    if (existing) {
      db.update(products).set(values).where(eq(products.id, existing.id)).run();
      return "Đã lưu.";
    }
    createdId = db.insert(products).values(values).returning({ id: products.id }).get().id;
    logEvent(db, "product", `Thêm sản phẩm "${input.name}"`);
  });
  if (createdId) redirect(`/products/${createdId}`);
  return state;
}

export async function removeProductImage(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(async () => {
    const db = getDb();
    const product = db.select().from(products).where(eq(products.id, idInput.parse(fd.get("id")))).get();
    const image = str(fd, "image");
    if (!product?.images.includes(image)) return;
    db.update(products).set({ images: product.images.filter((i) => i !== image) }).where(eq(products.id, product.id)).run();
    await removeMedia(image);
  });
}

export async function archiveProduct(_prev: FormState, fd: FormData): Promise<FormState> {
  const state = await act(() => {
    getDb().update(products).set({ archived: true }).where(eq(products.id, idInput.parse(fd.get("id")))).run();
  });
  if (!state.error) redirect("/products");
  return state;
}

// ---------- Nhân vật ----------

const characterInput = z.object({
  name: z.string().min(1, "Đặt tên cho nhân vật.").max(60),
  gender: z.enum(["male", "female"]),
  ageRange: z.string().min(1, "Nhập độ tuổi, ví dụ 30-35.").max(20),
  description: z.string().max(600),
  voice: z.string().max(200),
});

export async function saveCharacter(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(async () => {
    const input = characterInput.parse({ name: str(fd, "name"), gender: str(fd, "gender"), ageRange: str(fd, "ageRange"), description: str(fd, "description"), voice: str(fd, "voice") });
    const db = getDb();
    const id = fd.get("id") ? idInput.parse(fd.get("id")) : null;
    const existing = id ? db.select().from(characters).where(eq(characters.id, id)).get() : null;
    const uploaded = files(fd, "images");
    if ((existing?.sheetImages.length ?? 0) + uploaded.length > 4) throw new Error("Mỗi nhân vật tối đa 4 ảnh.");
    const added: string[] = [];
    for (const f of uploaded) added.push(await saveUpload(f, mediaRel("characters"), "image"));
    if (existing) {
      db.update(characters).set({ ...input, sheetImages: [...existing.sheetImages, ...added] }).where(eq(characters.id, existing.id)).run();
      return "Đã lưu.";
    }
    db.insert(characters).values({ ...input, sheetImages: added }).run();
    return `Đã thêm nhân vật "${input.name}".`;
  });
}

export async function deleteCharacter(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(async () => {
    const db = getDb();
    const id = idInput.parse(fd.get("id"));
    const character = db.select().from(characters).where(eq(characters.id, id)).get();
    if (!character) return;
    const wardrobe = db.select().from(outfits).where(eq(outfits.characterId, id)).all();
    db.delete(characters).where(eq(characters.id, id)).run();
    for (const img of [...character.sheetImages, ...wardrobe.map((o) => o.image)]) await removeMedia(img);
  });
}

export async function addOutfit(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(async () => {
    const characterId = idInput.parse(fd.get("characterId"));
    const name = z.string().min(1, "Đặt tên cho bộ đồ.").max(60).parse(str(fd, "name"));
    const [image] = files(fd, "image");
    if (!image) throw new Error("Chọn ảnh nhân vật mặc bộ đồ này.");
    getDb().insert(outfits).values({ characterId, name, image: await saveUpload(image, mediaRel("characters"), "image") }).run();
  });
}

export async function deleteOutfit(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(async () => {
    const db = getDb();
    const outfit = db.select().from(outfits).where(eq(outfits.id, idInput.parse(fd.get("id")))).get();
    if (!outfit) return;
    db.delete(outfits).where(eq(outfits.id, outfit.id)).run();
    await removeMedia(outfit.image);
  });
}

// ---------- Cấu trúc học từ video mẫu ----------

/** Đọc phần bộ khung từ form: tên, ý chính và các cảnh (mỗi dòng "việc cảnh làm | gợi ý hình"). */
function cardInput(fd: FormData) {
  const label = z.string().min(3, "Đặt tên cho góc.").max(80).parse(str(fd, "label"));
  const summary = z.string().min(10, "Tóm tắt ý chính của góc trong một câu.").max(300).parse(str(fd, "summary"));
  const lines = str(fd, "scenes").split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2 || lines.length > 5) throw new Error("Ghi từ 2 đến 5 cảnh, mỗi cảnh một dòng.");
  const sceneList = lines.map((line) => {
    const [purpose, shot = ""] = line.split("|").map((p) => p.trim());
    return { purpose: purpose.slice(0, 300), shot: (shot || "Nhân vật và sản phẩm trong bối cảnh sử dụng thật.").slice(0, 300) };
  });
  return { label, card: { summary, scenes: sceneList } };
}

export async function addReference(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(() => {
    const { label, card } = cardInput(fd);
    // Lời của video mẫu không được lưu: chỉ giữ dấu vân tay cụm từ để phát hiện kịch bản mới bị trùng.
    const transcript = str(fd, "transcript");
    getDb()
      .insert(referenceVideos)
      .values({ sourceType: "manual", sourceLabel: label, structureCard: card, shingles: transcript ? shingles(transcript) : [] })
      .run();
    return `Đã thêm góc "${label}".`;
  });
}

/** Sửa bộ khung của một góc (kể cả góc do AI rút ra). Dấu vân tay lời gốc giữ nguyên. */
export async function updateReference(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(() => {
    const id = idInput.parse(fd.get("id"));
    const { label, card } = cardInput(fd);
    const db = getDb();
    const ref = db.select().from(referenceVideos).where(eq(referenceVideos.id, id)).get();
    if (!ref || ref.status !== "ready") throw new Error("Góc này chưa sẵn sàng để sửa.");
    db.update(referenceVideos).set({ sourceLabel: label, structureCard: card }).where(eq(referenceVideos.id, id)).run();
    return "Đã lưu.";
  });
}

/** Số video mẫu nhận trong một lần gửi. Mỗi video là một lựa chọn của người dùng; không có chế độ quét cả kênh. */
const MAX_REFERENCES_PER_SUBMIT = 10;

export async function analyzeReferences(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(async () => {
    const db = getDb();
    const uploads = files(fd, "videos");
    const links = [...new Set(str(fd, "links").split(/\s+/).filter(Boolean))];
    const total = uploads.length + links.length;
    if (total === 0) throw new Error("Chọn tệp video hoặc dán ít nhất một link.");
    if (total > MAX_REFERENCES_PER_SUBMIT) throw new Error(`Mỗi lần tối đa ${MAX_REFERENCES_PER_SUBMIT} video mẫu.`);
    if (!(await claudeConfigured())) throw new Error("Tự rút bộ khung cần Claude: chạy ant auth login hoặc thêm ANTHROPIC_API_KEY vào .env.local. Trong lúc chưa có, hãy ghi bộ khung bằng tay ở bên dưới.");
    const urls = links.map(parseVideoUrl);
    if (urls.length && !(await ytdlpAvailable())) throw new Error("Phân tích theo link cần yt-dlp (cài bằng: brew install yt-dlp). Hoặc tải video về máy rồi chọn tệp.");

    // Lưu hết tệp trước; một tệp không hợp lệ thì không nhận tệp nào, để không có việc chạy dở.
    const saved: { rel: string; name: string }[] = [];
    try {
      for (const file of uploads) saved.push({ rel: await saveUpload(file, mediaRel("references"), "video"), name: file.name });
    } catch (err) {
      await Promise.all(saved.map((f) => removeMedia(f.rel)));
      throw err;
    }
    for (const f of saved) queueReference(db, { sourceType: "file", sourcePath: f.rel, label: f.name.replace(/\.[^.]+$/, "") || "Video mẫu" });
    for (const url of urls) queueReference(db, { sourceType: "url", sourceUrl: url.href, label: `Video từ ${url.hostname.replace(/^www\./, "")}` });
    logEvent(db, "reference", `Nhận ${total} video mẫu để rút bộ khung`);
    return `Đã nhận ${total} video mẫu, đang phân tích.`;
  });
}

export async function deleteReference(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(() => removeReference(getDb(), idInput.parse(fd.get("id"))));
}

// ---------- Video ----------

export async function createVideosAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const state = await act(() => {
    const db = getDb();
    const productId = idInput.parse(fd.get("productId"));
    const character = str(fd, "character"); // "", "<characterId>" hoặc "<characterId>:<outfitId>"
    const [characterId, outfitId] = character ? character.split(":").map(Number) : [null, null];
    const ids = createVideos(db, {
      productId,
      characterId: characterId || null,
      outfitId: outfitId || null,
      angles: fd.getAll("angles").map(String),
      provider: z.enum(videoProviders).parse(fd.get("provider")),
      reviewKeyframes: fd.get("reviewKeyframes") === "on",
      autoBuild: fd.get("autoBuild") === "on",
    });
    return `Đã tạo ${ids.length} video nháp. Kịch bản đang được viết.`;
  });
  if (!state.error) redirect(`/videos?product=${idInput.parse(fd.get("productId"))}`);
  return state;
}

export async function rewriteScript(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(() => {
    const db = getDb();
    const id = idInput.parse(fd.get("id"));
    const res = db.update(videos).set({ error: null }).where(and(eq(videos.id, id), eq(videos.status, "draft"))).run();
    if (!res.changes) throw new Error("Chỉ viết lại được kịch bản của video nháp.");
    enqueue(db, "video.script", { videoIds: [id] }, { dedupeKey: `script:${id}`, priority: 5 });
    return "Đang viết lại kịch bản.";
  });
}

export async function saveScene(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(async () => {
    await editScene(getDb(), idInput.parse(fd.get("id")), {
      spokenLine: z.string().max(600).parse(str(fd, "spokenLine")),
      visualPrompt: z.string().min(10, "Mô tả khung hình quá ngắn.").max(1500).parse(str(fd, "visualPrompt")),
      actionPrompt: z.string().min(5, "Mô tả hành động quá ngắn.").max(800).parse(str(fd, "actionPrompt")),
    });
    return "Đã lưu cảnh.";
  });
}

export async function saveVideoText(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(() => {
    const res = getDb()
      .update(videos)
      .set({ title: z.string().min(3, "Nhập tiêu đề.").max(120).parse(str(fd, "title")), caption: z.string().max(1500).parse(str(fd, "caption")), aiLabel: fd.get("aiLabel") === "on" })
      .where(and(eq(videos.id, idInput.parse(fd.get("id"))), inArray(videos.status, ["draft", "generating", "qc", "approved"])))
      .run();
    if (!res.changes) throw new Error("Video đã lên lịch nên không sửa được tiêu đề.");
    return "Đã lưu.";
  });
}

export async function buildVideo(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(() => {
    const { queued } = startBuild(getDb(), idInput.parse(fd.get("id")));
    return queued ? `Đang dựng ${queued} cảnh.` : "Tải khung hình và clip lên cho từng cảnh bên dưới.";
  });
}

export async function buildClips(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(() => `Đang dựng clip cho ${continueToClips(getDb(), idInput.parse(fd.get("id")))} cảnh.`);
}

export async function regenerateScene(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(() => regenerate(getDb(), idInput.parse(fd.get("id")), z.enum(["keyframe", "clip"]).parse(fd.get("stage"))));
}

export async function uploadSceneFile(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(async () => {
    const db = getDb();
    const sceneId = idInput.parse(fd.get("id"));
    const stage = z.enum(["keyframe", "clip"]).parse(fd.get("stage"));
    const scene = db.select().from(scenes).where(eq(scenes.id, sceneId)).get();
    const [file] = files(fd, "file");
    if (!scene) throw new Error("Cảnh không tồn tại.");
    if (!file) throw new Error("Chọn tệp trước.");
    const rel = await saveUpload(file, mediaRel("videos", scene.videoId), stage === "keyframe" ? "image" : "video");
    await attachUpload(db, sceneId, stage, rel);
    return stage === "clip" ? "Đã nhận clip, đang kiểm tra." : "Đã nhận khung hình.";
  });
}

export async function acceptFlags(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(() => {
    const db = getDb();
    const scene = db.select().from(scenes).where(eq(scenes.id, idInput.parse(fd.get("id")))).get();
    if (!scene) return;
    db.update(scenes).set({ flagsAccepted: true }).where(eq(scenes.id, scene.id)).run();
    maybeAssemble(db, scene.videoId);
  });
}

export async function approve(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(() => {
    approveVideo(getDb(), idInput.parse(fd.get("id")), { watched: fd.get("watched") === "on", linkChecked: fd.get("linkChecked") === "on" });
    return "Đã duyệt.";
  });
}

export async function unapprove(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(() => unapproveVideo(getDb(), idInput.parse(fd.get("id"))));
}

export async function reject(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(() => rejectVideo(getDb(), idInput.parse(fd.get("id"))));
}

export async function restoreVideo(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(() => {
    const db = getDb();
    const video = db.select().from(videos).where(eq(videos.id, idInput.parse(fd.get("id")))).get();
    if (video?.status !== "rejected") return;
    db.update(videos).set({ status: video.finalPath ? "qc" : "draft" }).where(eq(videos.id, video.id)).run();
  });
}

export async function deleteVideo(_prev: FormState, fd: FormData): Promise<FormState> {
  const state = await act(async () => {
    const db = getDb();
    const id = idInput.parse(fd.get("id"));
    const video = db.select().from(videos).where(eq(videos.id, id)).get();
    if (!video) return;
    if (db.select({ id: posts.id }).from(posts).where(eq(posts.videoId, id)).get()) throw new Error("Video đã từng lên lịch nên được giữ lại để đối chiếu. Dùng nút bỏ video thay vì xoá.");
    db.delete(videos).where(eq(videos.id, id)).run();
    await removeMedia(mediaRel("videos", id));
  });
  if (!state.error) redirect("/videos");
  return state;
}

/** Tạo một sản phẩm mẫu và một video dựng bằng hình giả, để xem cả dây chuyền chạy mà không cần khoá nào. */
export async function tryDemo(): Promise<FormState> {
  let videoId: number | null = null;
  const state = await act(async () => {
    const db = getDb();
    const rel = mediaRel("products", `mau-thu-${Date.now().toString(36)}.jpg`);
    await run("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "gradients=s=900x900:c0=0xe0a100:c1=0x0e6e5c:x0=0:y0=0:x1=900:y1=900", "-frames:v", "1", "-y", await ensureDirFor(rel)]);
    const productId = db
      .insert(products)
      .values({
        name: "Bếp nướng điện (sản phẩm mẫu để chạy thử)",
        facts: "Công suất 1500W. Khay nướng chống dính, tháo rời để rửa. Điều chỉnh 5 mức nhiệt. Bảo hành 12 tháng.",
        images: [rel],
        priceMin: 459000,
      })
      .returning({ id: products.id })
      .get().id;
    [videoId] = createVideos(db, { productId, characterId: null, outfitId: null, angles: ["van-de"], provider: "fake", reviewKeyframes: false });
  });
  if (videoId) redirect(`/videos/${videoId}`);
  return state;
}

// ---------- Page và lịch đăng ----------

const pageInput = z.object({
  name: z.string().max(80),
  fbPageId: z.string().regex(/^\d{5,25}$/, "ID page là dãy số, xem ở phần Giới thiệu của page."),
  token: z.string().max(600),
  hashtags: z.string().max(300),
  dailyCap: z.coerce.number().int().min(1).max(HARD_DAILY_CAP, `App giới hạn tối đa ${HARD_DAILY_CAP} bài mỗi ngày cho một page.`),
  minGapMinutes: z.coerce.number().int().min(60, "Hai bài cách nhau ít nhất 60 phút.").max(720),
  slots: z.string().max(200),
});

export async function savePage(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(async () => {
    const input = pageInput.parse({
      name: str(fd, "name"),
      fbPageId: str(fd, "fbPageId"),
      token: str(fd, "token"),
      hashtags: str(fd, "hashtags"),
      dailyCap: str(fd, "dailyCap") || "3",
      minGapMinutes: str(fd, "minGapMinutes") || "120",
      slots: str(fd, "slots"),
    });
    const slots = [...new Set(input.slots.split(/[\s,;]+/).filter(Boolean))];
    if (slots.length === 0 || slots.some((s) => !/^([01]?\d|2[0-3]):[0-5]\d$/.test(s))) throw new Error("Khung giờ viết dạng 09:00, 12:00, 19:30.");
    const hashtags = input.hashtags.split(/[\s,;]+/).map((t) => t.replace(/^#+/, "")).filter(Boolean).slice(0, 8);
    const db = getDb();
    const id = fd.get("id") ? idInput.parse(fd.get("id")) : null;
    const existing = id ? db.select().from(pages).where(eq(pages.id, id)).get() : null;

    let name = input.name;
    let tokenEnc = existing?.tokenEnc ?? null;
    if (input.token) {
      try {
        // Thử token ngay để biết nó đúng page và còn hiệu lực.
        const info = await new FacebookPageClient(input.fbPageId, input.token, env.fbGraphVersion).getPage();
        if (info.id !== input.fbPageId) throw new Error("Token này thuộc về page khác.");
        name ||= info.name;
        tokenEnc = encryptSecret(input.token);
      } catch (err) {
        throw new Error(err instanceof GraphApiError ? `Meta không nhận token này: ${err.message}` : message(err));
      }
    }
    if (!name) throw new Error("Nhập tên page.");
    const values = { name, fbPageId: input.fbPageId, tokenEnc, hashtags, dailyCap: input.dailyCap, minGapMinutes: input.minGapMinutes, slots };
    if (existing) {
      db.update(pages).set(values).where(eq(pages.id, existing.id)).run();
      return "Đã lưu.";
    }
    if (db.select({ id: pages.id }).from(pages).where(eq(pages.fbPageId, input.fbPageId)).get()) throw new Error("Page này đã có trong danh sách.");
    // Page mới bắt đầu ở chế độ khởi động: tuần đầu 1 bài mỗi ngày, mỗi tuần thêm 1.
    db.insert(pages).values({ ...values, warmupStartedAt: fd.get("established") === "on" ? null : new Date() }).run();
    logEvent(db, "schedule", `Thêm page "${name}" (${tokenEnc ? "đăng qua Graph API" : "đăng tay"})`);
    return `Đã thêm page "${name}".`;
  });
}

export async function setPagePaused(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(() => {
    const paused = fd.get("paused") === "1";
    getDb().update(pages).set({ paused, pausedReason: paused ? "Bạn tạm dừng" : null }).where(eq(pages.id, idInput.parse(fd.get("id")))).run();
  });
}

export async function deletePage(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(() => {
    const db = getDb();
    const id = idInput.parse(fd.get("id"));
    if (db.select({ id: posts.id }).from(posts).where(eq(posts.pageId, id)).get()) throw new Error("Page đã có bài trên lịch nên được giữ lại để đối chiếu. Tạm dừng page thay vì xoá.");
    db.delete(pages).where(eq(pages.id, id)).run();
  });
}

export async function scheduleAll(): Promise<FormState> {
  return act(async () => {
    const result = await scheduleApproved(getDb());
    const parts = [`Đã xếp ${result.scheduled.length} bài.`];
    if (result.skipped.length) parts.push(`Chưa xếp được ${result.skipped.length}: ${[...new Set(result.skipped.map((s) => s.reason))].join(" ")}`);
    if (result.pageNotes.length) parts.push(result.pageNotes.join(" "));
    if (!result.scheduled.length) throw new Error(parts.slice(1).join(" ") || "Không có video đã duyệt nào đang chờ.");
    return parts.join(" ");
  });
}

export async function cancelPostAction(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(() => cancelPost(getDb(), idInput.parse(fd.get("id"))));
}

export async function reschedulePostAction(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(async () => {
    const result = await reschedulePost(getDb(), idInput.parse(fd.get("id")));
    if (!result.scheduled.length) throw new Error(result.skipped[0]?.reason ?? result.pageNotes[0] ?? "Không còn khung giờ trống.");
  });
}

/** Chạy lại bước comment link cho bài đã lên nhưng comment chưa thành công. */
export async function retryComment(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(() => {
    const db = getDb();
    const id = idInput.parse(fd.get("id"));
    db.update(posts).set({ error: null }).where(and(eq(posts.id, id), ne(posts.status, "commented"))).run();
    enqueue(db, "post.comment", { postId: id }, { dedupeKey: `comment:${id}`, maxAttempts: 3 });
    return "Đang thử lại.";
  });
}

export async function markPosted(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(() => {
    const link = str(fd, "permalink");
    if (link && !/^https:\/\/([a-z0-9-]+\.)?(facebook\.com|fb\.watch)\//i.test(link)) throw new Error("Link bài đăng phải là link facebook.com.");
    markPostedManually(getDb(), idInput.parse(fd.get("id")), link || null);
  });
}

export async function exportPost(_prev: FormState, fd: FormData): Promise<FormState> {
  return act(async () => {
    const dir = await exportPackage(getDb(), idInput.parse(fd.get("id")));
    // Mở thư mục trong Finder; không mở được thì người dùng vẫn có đường dẫn.
    execFile("open", [dir], () => undefined);
    return `Gói đăng tay nằm ở ${dir}`;
  });
}
