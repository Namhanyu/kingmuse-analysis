/** Tiện ích xử lý lời thoại tiếng Việt dùng chung cho kiểm tra kịch bản và QC. */

/** Chuẩn hoá để so sánh: chữ thường, bỏ dấu câu, gộp khoảng trắng. Giữ nguyên dấu thanh. */
export function normalize(text: string): string {
  return text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}%\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Tiếng Việt: mỗi âm tiết là một "từ" khi đếm tốc độ nói. */
export function words(text: string): string[] {
  const n = normalize(text);
  return n ? n.split(" ") : [];
}

export const countWords = (text: string) => words(text).length;

/** Tập các cụm n từ liên tiếp, dùng để đo mức trùng lặp giữa hai đoạn lời. */
export function shingles(text: string, n = 4): string[] {
  const w = words(text);
  const out = new Set<string>();
  for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(" "));
  return [...out];
}

/** Tỉ lệ cụm từ của `candidate` xuất hiện trong `source` (0 = khác hẳn, 1 = chép nguyên). */
export function overlapRatio(candidate: string[], source: Iterable<string>): number {
  if (candidate.length === 0) return 0;
  const set = source instanceof Set ? (source as Set<string>) : new Set(source);
  return candidate.filter((s) => set.has(s)).length / candidate.length;
}
