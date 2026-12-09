import { describe, expect, it } from "vitest";
import { checkScript, maxWords } from "./script-guard";
import { countWords, overlapRatio, shingles } from "./text";

const facts = "Chuồng gà lắp ghép khung sắt, lắp trong 30 phút, mái bạt chống mưa. Giá 1.250.000đ. Bảo hành 12 tháng.";
const check = (spokenLine: string, durationSec = 10, extra: Partial<Parameters<typeof checkScript>[0]> = {}) =>
  checkScript({ scenes: [{ spokenLine, durationSec }], productFacts: facts, ...extra })[0];

describe("đếm từ tiếng Việt", () => {
  it("mỗi âm tiết là một từ, bỏ qua dấu câu", () => {
    expect(countWords("Chuồng gà lắp ghép, ship tận nhà nè!")).toBe(8);
    expect(countWords("  ")).toBe(0);
  });
});

describe("checkScript", () => {
  it("lời vừa nhịp và đúng dữ kiện thì không có cờ", () => {
    expect(check("Chuồng gà lắp ghép khung sắt chắc chắn, cắm khớp là xong, chỉ 30 phút là có chuồng cho đàn gà nhà mình rồi cả nhà ơi.")).toEqual([]);
  });

  it("chặn lời dài hơn mức nói kịp", () => {
    const long = Array.from({ length: maxWords(10) + 1 }, () => "gà").join(" ");
    expect(check(long)).toMatchObject([{ kind: "too_long", severity: "block" }]);
  });

  it("nhắc khi lời quá ngắn so với clip", () => {
    expect(check("Chuồng gà đẹp quá.")).toMatchObject([{ kind: "too_short", severity: "warn" }]);
  });

  it("chặn con số không có trong thông tin sản phẩm, cho qua số có thật", () => {
    const flags = check("Lắp chỉ 30 phút thôi, mà bền tới 20 năm luôn đó cả nhà, khung sắt chắc chắn, mái bạt chống mưa nắng tốt lắm.");
    expect(flags.map((f) => f.detail)).toEqual(['Số "20" không có trong thông tin sản phẩm.']);
  });

  it("nhận giá viết có dấu chấm như trong thông tin sản phẩm", () => {
    expect(check("Giá 1.250.000 thôi cả nhà ơi, chuồng gà lắp ghép khung sắt, mái bạt chống mưa, cắm khớp là xong.")).toEqual([]);
  });

  it("chặn lời khẳng định rủi ro, trừ khi trang sản phẩm ghi đúng như vậy", () => {
    const line = "Chuồng gà này tốt nhất thị trường, cam kết gà khoẻ, cả nhà yên tâm mua về dùng ngay, lắp ghép khung sắt.";
    expect(check(line).map((f) => f.kind)).toEqual(["risky_claim", "risky_claim"]);
    const allowed = checkScript({ scenes: [{ spokenLine: line, durationSec: 10 }], productFacts: `${facts} Shop cam kết đổi trả. Tốt nhất phân khúc.` })[0];
    expect(allowed).toEqual([]);
  });

  it("nhắc khi nói về khuyến mãi có hạn", () => {
    expect(check("Chuồng gà lắp ghép khung sắt đang sale tốt, cả nhà bấm giỏ hàng chốt ngay kẻo lỡ nha, mái bạt chống mưa.")).toMatchObject([
      { kind: "time_sensitive", severity: "warn" },
    ]);
  });

  it("chặn lời chép lại video mẫu", () => {
    const original = "Chuồng gà lắp ghép ship tận nhà nè. Đây là toàn bộ phụ kiện chuồng gà khi chưa lắp nè mọi người.";
    const flags = check(original, 10, { referenceShingles: shingles(original) });
    expect(flags).toMatchObject([{ kind: "too_similar", severity: "block" }]);
    expect(check("Nhà mình nuôi gà mà ngại thuê thợ thì thử chuồng lắp ghép khung sắt này, mái bạt chống mưa, cắm khớp là xong.", 10, { referenceShingles: shingles(original) })).toEqual([]);
  });
});

describe("overlapRatio", () => {
  it("0 khi khác hẳn, 1 khi chép nguyên", () => {
    const a = shingles("một hai ba bốn năm sáu");
    expect(overlapRatio(a, a)).toBe(1);
    expect(overlapRatio(a, shingles("bảy tám chín mười mười một mười hai"))).toBe(0);
    expect(overlapRatio([], a)).toBe(0);
  });
});
