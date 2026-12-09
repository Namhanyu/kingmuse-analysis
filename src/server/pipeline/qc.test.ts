import { describe, expect, it } from "vitest";
import { checkClip, diffSpoken } from "./qc";

const media = { durationSec: 10, width: 720, height: 1280, hasVideo: true, hasAudio: true };
const line = "Chuồng gà lắp ghép khung sắt chắc chắn, cắm khớp là xong, chỉ ba mươi phút.";

describe("diffSpoken", () => {
  it("khớp hoàn toàn dù khác dấu câu và chữ hoa", () => {
    expect(diffSpoken(line, "chuồng gà lắp ghép khung sắt chắc chắn cắm khớp là xong chỉ ba mươi phút")).toMatchObject({ missing: [], extra: [] });
  });

  it("chỉ ra đúng từ bị nuốt ở giữa và ở cuối câu", () => {
    const d = diffSpoken(line, "Chuồng gà lắp ghép khung sắt, cắm khớp là xong, chỉ ba mươi");
    expect(d.missing).toEqual(["chắc", "chắn", "phút"]);
    expect(d.matched).toBe(d.expected - 3);
  });

  it("tách từ nghe nhầm thành thiếu + thừa", () => {
    expect(diffSpoken("bếp củi không khói", "bếp củi không khỏi")).toMatchObject({ missing: ["khói"], extra: ["khỏi"] });
  });
});

describe("checkClip", () => {
  it("clip nói đủ lời thì không có cờ", () => {
    expect(checkClip({ spokenLine: line, transcript: line, media })).toEqual([]);
  });

  it("thiếu một từ chỉ nhắc, thiếu nhiều thì chặn", () => {
    expect(checkClip({ spokenLine: line, transcript: line.replace("phút", ""), media })).toMatchObject([{ kind: "missing_words", severity: "warn" }]);
    expect(checkClip({ spokenLine: line, transcript: "Chuồng gà lắp ghép khung sắt", media })).toMatchObject([{ kind: "missing_words", severity: "block" }]);
  });

  it("chặn clip không có tiếng khi cảnh có lời", () => {
    expect(checkClip({ spokenLine: line, transcript: null, media: { ...media, hasAudio: false } })).toMatchObject([{ kind: "no_audio", severity: "block" }]);
  });

  it("cảnh không lời thì không cần tiếng", () => {
    expect(checkClip({ spokenLine: "", transcript: null, media: { ...media, hasAudio: false } })).toEqual([]);
  });

  it("nói rõ khi chưa kiểm tra được lời", () => {
    expect(checkClip({ spokenLine: line, transcript: null, media })).toMatchObject([{ kind: "not_checked", severity: "warn" }]);
  });

  it("chặn clip quá ngắn", () => {
    expect(checkClip({ spokenLine: "", transcript: null, media: { ...media, durationSec: 0.4 } })).toMatchObject([{ kind: "duration", severity: "block" }]);
  });
});
