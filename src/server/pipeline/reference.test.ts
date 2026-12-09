import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "aff-ref-test-"));
vi.stubEnv("DATA_DIR", dataDir);
vi.stubEnv("ANTHROPIC_API_KEY", "");
vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "");
vi.stubEnv("HOME", dataDir);

const { openDb } = await import("../db");
const { referenceVideos } = await import("../db/schema");
const { claimNext, PermanentJobError } = await import("../jobs/queue");
const { runJob } = await import("../jobs/worker");
const { detectCuts, samplePoints, toSegments } = await import("../media/scenes");
const { absPath, ensureDirFor, mediaRel } = await import("../media/store");
const { DownloadError, parseVideoUrl, ytdlpArgs } = await import("../providers/download/ytdlp");
const { analyzeReference, beatsFor, cardOverlap, queueReference, removeReference } = await import("./reference");
const { angleName } = await import("./script");
type ReferenceDeps = import("./reference").ReferenceDeps;
type ReferenceInput = import("../providers/llm/reference-analyzer").ReferenceInput;
type ReferenceAnalysis = import("../providers/llm/reference-analyzer").ReferenceAnalysis;

const db = openDb(":memory:");
const SAMPLE = path.join(dataDir, "sample.mp4");
const LONG = path.join(dataDir, "long.mp4");

const HEARD = "Chị em nào hay nướng thịt trong nhà mà sợ khói ám đầy bếp thì xem ngay cái bếp này nhé, nướng xong không thấy một chút khói nào luôn, khay tháo ra rửa cực nhanh";

const GOOD: ReferenceAnalysis = {
  usable: true,
  reason: "",
  name: "Nỗi lo rồi lời giải",
  summary: "Mở bằng một điều người xem ngại, cho thấy sản phẩm xử lý điều đó, rồi mời xem link.",
  scenes: [
    { purpose: "Nêu một điều khó chịu quen thuộc khi làm việc nhà.", shot: "Nhân vật nhìn máy quay, sản phẩm đặt trên bàn phía trước." },
    { purpose: "Cho thấy sản phẩm xử lý điều đó và mời xem link ở phần bình luận.", shot: "Cận sản phẩm trên tay nhân vật." },
  ],
};

/** Bộ khung chép lại lời video: phải bị chặn. */
const COPIED: ReferenceAnalysis = {
  ...GOOD,
  scenes: [
    { purpose: "Chị em nào hay nướng thịt trong nhà mà sợ khói ám đầy bếp thì xem ngay cái bếp này nhé", shot: "Nhân vật nhìn máy quay." },
    { purpose: "Nướng xong không thấy một chút khói nào luôn, khay tháo ra rửa cực nhanh", shot: "Cận sản phẩm." },
  ],
};

function deps(over: Partial<ReferenceDeps> & { answers?: ReferenceAnalysis[] } = {}) {
  const calls: { input: ReferenceInput; feedback?: string; framesExisted: boolean }[] = [];
  const answers = [...(over.answers ?? [GOOD])];
  const d: ReferenceDeps = {
    analyzer: {
      analyze: async (input, feedback) => {
        calls.push({ input, feedback, framesExisted: input.frames.every((f) => fs.existsSync(f.path)) });
        return answers.length > 1 ? answers.shift()! : answers[0];
      },
    },
    transcribe: async () => HEARD,
    download: async () => {
      throw new Error("không dùng trong bài test này");
    },
    asrInstalled: () => true,
    ...over,
  };
  return { d, calls };
}

/** Đặt một bản sao của video mẫu vào data/media như khi người dùng tải lên. */
async function upload(source = SAMPLE): Promise<{ id: number; file: string }> {
  const rel = mediaRel("references", `${Math.random().toString(16).slice(2)}.mp4`);
  const file = await ensureDirFor(rel);
  fs.copyFileSync(source, file);
  return { id: queueReference(db, { sourceType: "file", sourcePath: rel, label: "video-mau" }), file };
}

const row = (id: number) => db.select().from(referenceVideos).where(eq(referenceVideos.id, id)).get()!;

beforeAll(() => {
  // Ba cảnh màu khác nhau, mỗi cảnh 4 giây, có tiếng.
  const color = (c: string) => ["-f", "lavfi", "-i", `color=c=${c}:s=360x640:r=25:d=4`];
  execFileSync("ffmpeg", ["-v", "error", ...color("red"), ...color("blue"), ...color("green"), "-f", "lavfi", "-i", "sine=f=440:d=12", "-filter_complex", "[0][1][2]concat=n=3:v=1:a=0[v]", "-map", "[v]", "-map", "3:a", "-pix_fmt", "yuv420p", "-shortest", "-y", SAMPLE]);
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=c=gray:s=180x320:r=5:d=200", "-pix_fmt", "yuv420p", "-y", LONG]);
});

afterAll(() => fs.rmSync(dataDir, { recursive: true, force: true }));

describe("tách cảnh", () => {
  it("tìm đúng hai điểm đổi cảnh của video ba cảnh", async () => {
    const cuts = await detectCuts(SAMPLE);
    expect(cuts).toHaveLength(2);
    expect(cuts[0]).toBeCloseTo(4, 0);
    expect(cuts[1]).toBeCloseTo(8, 0);
  });

  it("bỏ đoạn quá ngắn và gộp bớt khi có quá nhiều đoạn", () => {
    expect(toSegments([4, 4.3, 8], 12)).toEqual([{ start: 0, end: 4 }, { start: 4, end: 8 }, { start: 8, end: 12 }]);
    expect(toSegments([11.5], 12)).toEqual([{ start: 0, end: 12 }]);
    const many = toSegments(Array.from({ length: 20 }, (_, i) => (i + 1) * 2), 42, { max: 8 });
    expect(many).toHaveLength(8);
    expect(many[0].start).toBe(0);
    expect(many.at(-1)!.end).toBe(42);
    for (let i = 1; i < many.length; i++) expect(many[i].start).toBe(many[i - 1].end);
  });

  it("video quay một mạch vẫn có ba khung hình cách đều", () => {
    expect(samplePoints([{ start: 0, end: 30 }], 30)).toEqual([5, 15, 25]);
    expect(samplePoints(toSegments([4, 8], 12), 12)).toEqual([2, 6, 10]);
  });

  it("số cảnh của bộ khung theo độ dài video, từ 2 đến 5", () => {
    expect([8, 20, 34, 60, 170].map(beatsFor)).toEqual([2, 2, 3, 5, 5]);
  });
});

describe("rút bộ khung từ video mẫu", () => {
  it("lưu bộ khung và dấu vân tay, xoá video, khung hình và lời", async () => {
    const { id, file } = await upload();
    const { d, calls } = deps();
    await analyzeReference(db, id, d);

    expect(calls).toHaveLength(1);
    expect(calls[0].framesExisted).toBe(true);
    expect(calls[0].input.frames).toHaveLength(3);
    expect(calls[0].input.beats).toBe(2);
    expect(calls[0].input.transcript).toBe(HEARD);

    const ref = row(id);
    expect(ref.status).toBe("ready");
    expect(ref.sourceLabel).toBe("Nỗi lo rồi lời giải");
    expect(ref.structureCard!.scenes).toHaveLength(2);
    expect(ref.shingles.length).toBeGreaterThan(10);
    expect(ref.durationSec).toBeCloseTo(12, 0);
    expect(ref.sourcePath).toBeNull();
    expect(angleName(db, `ref:${id}`)).toBe("Nỗi lo rồi lời giải");

    expect(fs.existsSync(file)).toBe(false);
    expect(calls[0].input.frames.some((f) => fs.existsSync(f.path))).toBe(false);
    // Lời gốc không nằm ở đâu trong bản ghi ngoài dạng cụm 4 từ rời rạc.
    expect(JSON.stringify({ ...ref, shingles: [] })).not.toContain("nướng thịt");
  });

  it("bộ khung chép lời video thì bắt rút lại, lần hai sạch thì nhận", async () => {
    expect(cardOverlap({ summary: COPIED.summary, scenes: COPIED.scenes }, COPIED.name, HEARD)).toBeGreaterThan(0.2);
    expect(cardOverlap({ summary: GOOD.summary, scenes: GOOD.scenes }, GOOD.name, HEARD)).toBe(0);

    const { id } = await upload();
    const { d, calls } = deps({ answers: [COPIED, GOOD] });
    await analyzeReference(db, id, d);
    expect(calls).toHaveLength(2);
    expect(calls[1].feedback).toContain("lặp lại lời");
    expect(row(id).status).toBe("ready");
    expect(JSON.stringify(row(id).structureCard)).not.toContain("nướng thịt");
  });

  it("rút lại vẫn chép lời thì từ chối hẳn", async () => {
    const { id } = await upload();
    const { d } = deps({ answers: [COPIED] });
    await expect(analyzeReference(db, id, d)).rejects.toBeInstanceOf(PermanentJobError);
    expect(row(id).structureCard).toBeNull();
    expect(angleName(db, `ref:${id}`)).toBe("");
  });

  it("video không phải video giới thiệu sản phẩm thì báo lý do", async () => {
    const { id } = await upload();
    const { d } = deps({ answers: [{ ...GOOD, usable: false, reason: "Đây là video ca nhạc" }] });
    await expect(analyzeReference(db, id, d)).rejects.toThrow("Đây là video ca nhạc");
  });

  it("bộ khung sai số cảnh thì bắt rút lại", async () => {
    const { id } = await upload();
    const { d, calls } = deps({ answers: [{ ...GOOD, scenes: [GOOD.scenes[0]] }, GOOD] });
    await analyzeReference(db, id, d);
    expect(calls[1].feedback).toContain("1 cảnh");
    expect(row(id).status).toBe("ready");
  });

  it("chưa cài nghe lời: vẫn rút từ hình, ghi rõ là không kiểm tra trùng lời", async () => {
    const { id } = await upload();
    const transcribe = vi.fn(async () => HEARD);
    const { d, calls } = deps({ asrInstalled: () => false, transcribe });
    await analyzeReference(db, id, d);
    expect(transcribe).not.toHaveBeenCalled();
    expect(calls[0].input.transcript).toBeNull();
    expect(row(id).shingles).toEqual([]);
    expect(row(id).note).toContain("không kiểm tra được");
  });

  it("nghe lời bị lỗi thì không làm hỏng cả việc phân tích", async () => {
    const { id } = await upload();
    const { d } = deps({ transcribe: async () => Promise.reject(new Error("sidecar chết")) });
    await analyzeReference(db, id, d);
    expect(row(id).status).toBe("ready");
    expect(row(id).note).toContain("Không nghe ra lời");
  });

  it("từ chối video dài hơn 3 phút trước khi gọi AI", async () => {
    const { id } = await upload(LONG);
    const { d, calls } = deps();
    await expect(analyzeReference(db, id, d)).rejects.toThrow("tối đa 3 phút");
    expect(calls).toHaveLength(0);
  });

  it("qua worker: tệp không phải video thì ghi lỗi và xoá tệp", async () => {
    const rel = mediaRel("references", "hong.mp4");
    const file = await ensureDirFor(rel);
    fs.writeFileSync(file, "không phải video");
    const id = queueReference(db, { sourceType: "file", sourcePath: rel, label: "hong" });
    for (let job = claimNext(db, "test", Date.now() + 3_600_000); job; job = claimNext(db, "test", Date.now() + 3_600_000)) await runJob(db, job);
    expect(row(id).status).toBe("failed");
    expect(row(id).error).toContain("Không đọc được");
    expect(fs.existsSync(file)).toBe(false);
  });

  it("theo link: tải một video, phân tích, xoá tệp, giữ lại link", async () => {
    const id = queueReference(db, { sourceType: "url", sourceUrl: "https://video.example/reel/1", label: "Video từ video.example" });
    let saved = "";
    const { d } = deps({
      download: async (url, destBase) => {
        expect(url.href).toBe("https://video.example/reel/1");
        saved = `${destBase}.mp4`;
        fs.mkdirSync(path.dirname(saved), { recursive: true });
        fs.copyFileSync(SAMPLE, saved);
        return saved;
      },
    });
    await analyzeReference(db, id, d);
    expect(saved.startsWith(absPath(mediaRel("references")))).toBe(true);
    expect(fs.existsSync(saved)).toBe(false);
    expect(row(id).status).toBe("ready");
    expect(row(id).sourceUrl).toBe("https://video.example/reel/1");
  });

  it("link không tải được thì dừng hẳn, không thử lại", async () => {
    const id = queueReference(db, { sourceType: "url", sourceUrl: "https://video.example/kenh", label: "x" });
    const { d } = deps({ download: async () => Promise.reject(new DownloadError("Link không cho ra video nào tải được")) });
    await expect(analyzeReference(db, id, d)).rejects.toBeInstanceOf(PermanentJobError);
  });

  it("xoá video mẫu đang chờ thì tệp cũng mất và việc phân tích bỏ qua", async () => {
    const { id, file } = await upload();
    await removeReference(db, id);
    expect(fs.existsSync(file)).toBe(false);
    const { d, calls } = deps();
    expect(await analyzeReference(db, id, d)).toBeNull();
    expect(calls).toHaveLength(0);
  });
});

describe("tải theo link", () => {
  it("chỉ nhận link http(s) công khai", () => {
    expect(parseVideoUrl(" https://www.facebook.com/reel/123 ").hostname).toBe("www.facebook.com");
    for (const bad of ["khong-phai-link", "file:///etc/passwd", "ftp://a.vn/x", "http://localhost:3000/x", "http://127.0.0.1/x", "http://[::1]/x", "https://u:p@a.vn/x", "http://may-toi.local/x"]) {
      expect(() => parseVideoUrl(bad), bad).toThrow(DownloadError);
    }
  });

  it("lệnh tải chỉ lấy một video, không dùng cookie, link không thể thành tuỳ chọn", () => {
    const args = ytdlpArgs(new URL("https://a.vn/--exec=rm"), "/tmp/x");
    expect(args).toContain("--no-playlist");
    expect(args.slice(args.indexOf("--playlist-items"), args.indexOf("--playlist-items") + 2)).toEqual(["--playlist-items", "1"]);
    expect(args.join(" ")).not.toMatch(/cookies/);
    expect(args.at(-2)).toBe("--");
    expect(args.at(-1)).toBe("https://a.vn/--exec=rm");
  });
});
