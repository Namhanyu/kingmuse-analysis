import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildClipPrompt, buildKeyframePrompt, classify, MuseUseapiClient, MuseUseapiProvider } from "./muse-useapi";
import { ProviderError } from "./types";

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

function fakeFetch(routes: (call: Call) => { status?: number; json?: unknown; bytes?: Uint8Array<ArrayBuffer> }) {
  const calls: Call[] = [];
  const impl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const raw = init.body;
    const call: Call = {
      url: String(input),
      method: init.method ?? "GET",
      headers: (init.headers ?? {}) as Record<string, string>,
      body: typeof raw === "string" ? JSON.parse(raw) : raw,
    };
    calls.push(call);
    const r = routes(call);
    return new Response(r.bytes ?? JSON.stringify(r.json ?? {}), { status: r.status ?? 200 });
  }) as typeof fetch;
  return { impl, calls };
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aff-muse-"));
const keyframe = path.join(tmp, "k.jpg");
fs.writeFileSync(keyframe, "jpeg-bytes");

describe("prompt gửi Muse", () => {
  it("đặt lời thoại trong ngoặc kép và bỏ ngoặc kép lẫn trong câu", () => {
    const p = buildClipPrompt({ actionPrompt: "cầm bếp lên", spokenLine: 'Bếp "không khói" nha', voice: "nam trầm ấm" });
    expect(p).toContain('bằng giọng nam trầm ấm: "Bếp không khói nha"');
    expect(p.match(/"/g)).toHaveLength(2);
    expect(p).toContain("9:16");
  });

  it("cảnh không lời thì nói rõ là không có lời thoại", () => {
    expect(buildClipPrompt({ actionPrompt: "xoay sản phẩm", spokenLine: "  " })).toContain("Không có lời thoại.");
  });

  it("khung hình nhắc tên các ảnh tham chiếu", () => {
    const p = buildKeyframePrompt({ prompt: "Anh thợ cầm thùng sơn", referenceImages: ["a.jpg", "b.jpg"], aspect: "9:16" });
    expect(p).toContain("image_1, image_2");
  });
});

describe("MuseUseapiProvider", () => {
  it("tải khung đầu lên rồi gửi job video đúng tài khoản, chạy bất đồng bộ", async () => {
    const { impl, calls } = fakeFetch((c) =>
      c.url.includes("/assets") ? { json: { assetId: "asset-1" } } : { status: 201, json: { jobid: "job:1", status: "started" } },
    );
    const provider = new MuseUseapiProvider(new MuseUseapiClient("tok", impl), "muse@example.com");
    const ref = await provider.submitClip({ keyframePath: keyframe, actionPrompt: "giơ sản phẩm", spokenLine: "Chào cả nhà", seconds: 8 });

    expect(ref).toEqual({ provider: "muse-useapi", jobId: "job:1" });
    expect(calls[0].url).toBe("https://api.useapi.net/v1/muse/assets?email=muse%40example.com");
    expect(calls[0].headers).toMatchObject({ Authorization: "Bearer tok", "Content-Type": "image/jpeg" });
    expect(calls[1].url).toBe("https://api.useapi.net/v1/muse/jobs/video");
    expect(calls[1].body).toMatchObject({ image_1: "asset-1", email: "muse@example.com", async: true });
  });

  it("chuyển trạng thái job của Muse sang trạng thái chung", async () => {
    const jobs: Record<string, { status?: number; json: unknown }> = {
      a: { json: { jobid: "a", status: "started" } },
      b: { json: { jobid: "b", status: "completed", result: { assets: [] } } },
      c: { json: { jobid: "c", status: "failed", error: { code: 403, message: "Muse refused the request" } } },
      d: { json: { jobid: "d", status: "failed", error: { code: 412, message: "Allowance used up" } } },
      e: { json: { jobid: "e", status: "failed", error: { code: 429, message: "24-hour video limit", retryAt: "2026-12-10T02:00:00.000Z" } } },
      f: { json: { jobid: "f", status: "queued_somewhere_new" } },
      gone: { status: 404, json: { error: "Job not found", code: 404 } },
      down: { status: 503, json: { error: "Muse could not be reached", code: 503 } },
    };
    const { impl } = fakeFetch((c) => jobs[c.url.split("/").pop()!]);
    const provider = new MuseUseapiProvider(new MuseUseapiClient("tok", impl), "m@e.com");
    const status = (id: string) => provider.getStatus({ provider: "muse-useapi", jobId: id });

    expect(await status("a")).toEqual({ state: "pending" });
    expect(await status("b")).toEqual({ state: "done" });
    expect(await status("c")).toMatchObject({ state: "failed", reason: "refused" });
    expect(await status("d")).toMatchObject({ state: "failed", reason: "account" });
    expect(await status("e")).toMatchObject({ state: "failed", reason: "busy", retryAt: Date.parse("2026-12-10T02:00:00.000Z") });
    // Trạng thái lạ và lỗi mạng tạm thời không được làm bỏ một việc đang chạy.
    expect(await status("f")).toEqual({ state: "pending" });
    expect(await status("down")).toEqual({ state: "pending" });
    // Việc không còn trên useapi.net là lỗi của việc đó, không phải lỗi tài khoản.
    expect(await status("gone")).toMatchObject({ state: "failed", reason: "other" });
  });

  it("phân loại lỗi lúc gửi việc để dây chuyền phản ứng đúng", async () => {
    const submit = async (status: number, error: string) => {
      const { impl } = fakeFetch(() => ({ status, json: { error, code: status } }));
      const provider = new MuseUseapiProvider(new MuseUseapiClient("tok", impl), "m@e.com");
      return provider.submitClip({ keyframePath: keyframe, actionPrompt: "x", spokenLine: "", seconds: 5 }).catch((e) => e);
    };
    for (const [status, message, reason] of [
      [596, "No healthy Muse account configured", "account"],
      [412, "used up their Muse allowance", "account"],
      [404, "Account m@e.com is not configured", "account"],
      [403, "Meta has switched off video for account m@e.com in its country or region", "account"],
      [403, "Muse refused the request", "refused"],
      [429, "Account is running 2 of 2 jobs (maxJobs)", "busy"],
      [402, "Your account has no subscription", "config"],
      [401, "Unauthorized", "config"],
      [503, "Could not create the job (id clash), please retry", "other"],
    ] as const) {
      const err = await submit(status, message);
      expect(err, `${status} ${message}`).toBeInstanceOf(ProviderError);
      expect(err.reason, `${status} ${message}`).toBe(reason);
    }
    expect(classify(404, "x", "status")).toBe("other");
  });

  it("gửi tệp không kèm Content-Length tự đặt và mọi lệnh đều có giới hạn thời gian", async () => {
    let seen: RequestInit | undefined;
    const impl = (async (_url: RequestInfo | URL, init: RequestInit = {}) => {
      seen = init;
      return Response.json({ assetId: "a" });
    }) as typeof fetch;
    await new MuseUseapiClient("tok", impl).uploadAsset(keyframe, "m@e.com");
    expect(Object.keys(seen!.headers as object).map((h) => h.toLowerCase())).not.toContain("content-length");
    expect(seen!.signal).toBeInstanceOf(AbortSignal);
  });

  it("gỡ tài khoản khỏi useapi.net bằng DELETE", async () => {
    const { impl, calls } = fakeFetch(() => ({ json: {} }));
    await new MuseUseapiClient("tok", impl).deleteAccount("m@e.com");
    expect(calls[0]).toMatchObject({ method: "DELETE", url: "https://api.useapi.net/v1/muse/accounts/m%40e.com" });
  });

  it("tải về tệp hoàn chỉnh (đứng đầu danh sách) và đặt đuôi tệp theo loại thật", async () => {
    const { impl, calls } = fakeFetch((c) =>
      c.url.includes("/jobs/")
        ? { json: { jobid: "j", type: "image", status: "completed", result: { assets: [{ assetId: "final", type: "image", mime: "image/webp" }, { assetId: "raw", type: "image", mime: "image/png" }] } } }
        : { bytes: new Uint8Array([1, 2, 3]) },
    );
    const dest = await new MuseUseapiProvider(new MuseUseapiClient("tok", impl), "m@e.com").download({ provider: "muse-useapi", jobId: "j" }, path.join(tmp, "out", "keyframe"));
    expect(calls[1].url).toBe("https://api.useapi.net/v1/muse/assets/final");
    expect(dest).toBe(path.join(tmp, "out", "keyframe.webp"));
    expect([...fs.readFileSync(dest)]).toEqual([1, 2, 3]);
  });
});
