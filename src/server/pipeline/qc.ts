import type { MediaInfo } from "../media/ffmpeg";
import { words } from "./text";

/**
 * QC một clip sau khi dựng: nghe lại bằng nhận dạng giọng nói rồi so với lời
 * mong muốn. Muse hay nuốt chữ ở cuối câu khi lời dài, nên thiếu từ là lỗi
 * thường gặp nhất và phải báo trước khi video tới tay người duyệt.
 */

export type QcFlag = {
  kind: "missing_words" | "wrong_words" | "duration" | "no_audio" | "not_checked";
  severity: "block" | "warn";
  detail: string;
};

export type SpokenDiff = { expected: number; matched: number; missing: string[]; extra: string[] };

/** So hai chuỗi từ bằng dãy con chung dài nhất: từ nào trong lời mong muốn không được nói ra. */
export function diffSpoken(expected: string, heard: string): SpokenDiff {
  const a = words(expected);
  const b = words(heard);
  const lcs = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const missing: string[] = [];
  const extra: string[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      missing.push(a[i++]);
    } else {
      extra.push(b[j++]);
    }
  }
  missing.push(...a.slice(i));
  extra.push(...b.slice(j));
  return { expected: a.length, matched: a.length - missing.length, missing, extra };
}

export type QcInput = {
  spokenLine: string;
  /** Lời nghe được từ clip; null nếu chưa cài nhận dạng giọng nói. */
  transcript: string | null;
  media: MediaInfo;
  /** Thời lượng tối thiểu chấp nhận được cho cảnh (giây). */
  minSeconds?: number;
};

export function checkClip({ spokenLine, transcript, media, minSeconds = 2 }: QcInput): QcFlag[] {
  const flags: QcFlag[] = [];
  const expected = words(spokenLine).length;

  if (media.durationSec < minSeconds) {
    flags.push({ kind: "duration", severity: "block", detail: `Clip chỉ dài ${media.durationSec.toFixed(1)} giây.` });
  }
  if (!expected) return flags;

  if (!media.hasAudio) {
    flags.push({ kind: "no_audio", severity: "block", detail: "Clip không có tiếng dù cảnh có lời thoại." });
    return flags;
  }
  if (transcript === null) {
    flags.push({ kind: "not_checked", severity: "warn", detail: "Chưa kiểm tra lời tự động. Nghe lại cảnh này trước khi duyệt." });
    return flags;
  }

  const diff = diffSpoken(spokenLine, transcript);
  if (diff.missing.length) {
    const ratio = diff.missing.length / diff.expected;
    const shown = diff.missing.slice(0, 8).map((w) => `"${w}"`).join(", ");
    flags.push({
      kind: "missing_words",
      // Sai lệch nhỏ thường do máy nghe nhầm; thiếu nhiều thì gần như chắc clip bị cụt lời.
      severity: ratio > 0.15 ? "block" : "warn",
      detail: `Nghe thiếu ${diff.missing.length}/${diff.expected} từ: ${shown}${diff.missing.length > 8 ? "…" : ""}`,
    });
  }
  if (diff.extra.length > Math.max(3, diff.expected * 0.3)) {
    flags.push({ kind: "wrong_words", severity: "warn", detail: `Clip có ${diff.extra.length} từ ngoài kịch bản.` });
  }
  return flags;
}
