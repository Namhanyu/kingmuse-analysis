import { countWords, normalize, overlapRatio, shingles } from "./text";

/**
 * Kiểm tra kịch bản trước khi tốn token dựng video. Ba nhóm lỗi:
 * - nhịp nói: lời quá dài/ngắn so với thời lượng clip;
 * - dữ kiện: con số không có trong thông tin sản phẩm, lời khẳng định dễ vi phạm
 *   quy định quảng cáo;
 * - trùng lặp: lời quá giống video mẫu.
 * "block" phải sửa (hoặc người dùng chủ động bỏ qua); "warn" chỉ nhắc.
 */

export type ScriptFlag = {
  kind: "too_long" | "too_short" | "unsupported_number" | "risky_claim" | "time_sensitive" | "too_similar";
  severity: "block" | "warn";
  detail: string;
};

/** Tốc độ nói bán hàng tiếng Việt: khoảng 3–4 âm tiết/giây. Trên 4 thì Muse hay nuốt chữ. */
export const MAX_WORDS_PER_SECOND = 4;
export const MIN_WORDS_PER_SECOND = 1.8;

export const maxWords = (seconds: number) => Math.floor(seconds * MAX_WORDS_PER_SECOND);

const RISKY: { pattern: RegExp; why: string }[] = [
  { pattern: /chữa|đặc trị|trị (khỏi|dứt|bệnh)|khỏi bệnh|thần dược|thay thế thuốc/, why: "nói về chữa bệnh" },
  { pattern: /tốt nhất|rẻ nhất|số 1|số một|hàng đầu|duy nhất|bền nhất|mạnh nhất/, why: "so sánh nhất mà không có căn cứ" },
  { pattern: /100 ?%|tuyệt đối|cam kết|bảo đảm|đảm bảo|vĩnh viễn|trọn đời/, why: "cam kết tuyệt đối" },
  { pattern: /chính hãng|kiểm định|chứng nhận|bộ y tế|được cấp phép/, why: "nói về chứng nhận, nguồn gốc" },
];

const TIME_SENSITIVE = /đang sale|đang giảm|giảm giá|khuyến mãi|flash sale|freeship|miễn phí vận chuyển|sắp hết|chỉ còn|hôm nay/;

/** Con số kèm đơn vị trong lời thoại, ví dụ "30 phút", "2 lớp", "50%". */
function numbersIn(text: string): string[] {
  return [...normalize(text).matchAll(/\d+(?:[.,]\d+)*\s?%?/g)].map((m) => m[0].replace(/[\s.,]/g, ""));
}

export type GuardInput = {
  scenes: { spokenLine: string; durationSec: number }[];
  /** Tên + dữ kiện + giá sản phẩm: nguồn duy nhất kịch bản được lấy số liệu. */
  productFacts: string;
  /** Cụm 4 từ của lời video mẫu (nếu có), để chặn chép lại lời người khác. */
  referenceShingles?: string[];
};

export function checkScript(input: GuardInput): ScriptFlag[][] {
  const facts = normalize(input.productFacts);
  const factNumbers = new Set(numbersIn(input.productFacts));
  const reference = new Set(input.referenceShingles ?? []);

  return input.scenes.map((scene) => {
    const flags: ScriptFlag[] = [];
    const line = normalize(scene.spokenLine);
    const n = countWords(scene.spokenLine);
    if (!n) return flags;

    const limit = maxWords(scene.durationSec);
    if (n > limit) {
      flags.push({ kind: "too_long", severity: "block", detail: `${n} từ cho ${scene.durationSec} giây, tối đa ${limit}. Cắt bớt để nhân vật nói kịp.` });
    } else if (n < scene.durationSec * MIN_WORDS_PER_SECOND) {
      flags.push({ kind: "too_short", severity: "warn", detail: `${n} từ cho ${scene.durationSec} giây: cuối cảnh sẽ có khoảng lặng.` });
    }

    for (const num of new Set(numbersIn(scene.spokenLine))) {
      if (!factNumbers.has(num)) {
        flags.push({ kind: "unsupported_number", severity: "block", detail: `Số "${num}" không có trong thông tin sản phẩm.` });
      }
    }

    for (const { pattern, why } of RISKY) {
      const hit = line.match(pattern)?.[0];
      // Lời khẳng định chỉ được dùng khi chính trang sản phẩm ghi như vậy.
      if (hit && !facts.includes(hit)) {
        flags.push({ kind: "risky_claim", severity: "block", detail: `"${hit}": ${why}, mà thông tin sản phẩm không ghi.` });
      }
    }

    const promo = line.match(TIME_SENSITIVE)?.[0];
    if (promo) {
      flags.push({ kind: "time_sensitive", severity: "warn", detail: `"${promo}": khuyến mãi có thể hết khi video vẫn còn trên page.` });
    }

    if (reference.size) {
      const ratio = overlapRatio(shingles(scene.spokenLine), reference);
      if (ratio >= 0.25) {
        flags.push({ kind: "too_similar", severity: "block", detail: `${Math.round(ratio * 100)}% cụm từ trùng với lời video mẫu. Viết lại bằng lời của mình.` });
      }
    }
    return flags;
  });
}

export const hasBlocking = (flags: ScriptFlag[]) => flags.some((f) => f.severity === "block");
