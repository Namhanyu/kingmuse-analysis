import { describe, expect, it } from "vitest";
import { absPath, mediaRel, saveUpload, UploadError } from "./store";

describe("media store", () => {
  it("chỉ cho đường dẫn nằm trong data/media", () => {
    expect(absPath(mediaRel("products", 3, "a.jpg"))).toMatch(/data\/media\/products\/3\/a\.jpg$/);
    for (const bad of ["media/../secret.key", "../x", "/etc/passwd", "secret.key", "media/../../x", "mediaevil/x"]) {
      expect(() => absPath(bad), bad).toThrow("không hợp lệ");
    }
  });

  it("từ chối tệp sai loại, rỗng hoặc quá lớn", async () => {
    await expect(saveUpload(new File(["x"], "a.exe"), mediaRel("t"), "image")).rejects.toBeInstanceOf(UploadError);
    await expect(saveUpload(new File([], "a.jpg"), mediaRel("t"), "image")).rejects.toThrow("rỗng");
    const big = new File([new Uint8Array(13 * 1024 * 1024)], "a.jpg");
    await expect(saveUpload(big, mediaRel("t"), "image")).rejects.toThrow("lớn hơn 12 MB");
  });
});
