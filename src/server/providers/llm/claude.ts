import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import { PermanentJobError } from "../../jobs/queue";

/** Có khoá hoặc hồ sơ đăng nhập Claude (ant auth login) trên máy này không. */
export async function claudeConfigured(): Promise<boolean> {
  if (process.env.ANTHROPIC_API_KEY?.trim() || process.env.ANTHROPIC_AUTH_TOKEN?.trim()) return true;
  try {
    return (await fs.readdir(path.join(os.homedir(), ".config", "anthropic"))).length > 0;
  } catch {
    return false;
  }
}

/** Đọc một ảnh JPEG thành khối ảnh gửi cho Claude. */
export async function jpegBlock(file: string): Promise<Anthropic.Beta.BetaImageBlockParam> {
  return { type: "image", source: { type: "base64", media_type: "image/jpeg", data: (await fs.readFile(file)).toString("base64") } };
}

/**
 * Một lần gọi Claude trả về dữ liệu đúng `schema`. Lỗi không thể tự hết (từ chối,
 * sai khoá, yêu cầu sai) thành PermanentJobError để hàng đợi không thử lại vô ích.
 */
export async function askStructured<S extends z.ZodType>(
  client: Anthropic,
  opts: { system: string; messages: Anthropic.Beta.BetaMessageParam[]; schema: S; refusal: string },
): Promise<{ parsed: z.infer<S>; raw: Anthropic.Beta.BetaContentBlock[] }> {
  try {
    const response = await client.beta.messages.parse({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      // Nếu model chính từ chối vì lý do chính sách, API tự chạy lại trên model dự phòng trong cùng lần gọi.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      thinking: { type: "adaptive" },
      output_config: { effort: "medium", format: betaZodOutputFormat(opts.schema) },
      system: [{ type: "text", text: opts.system, cache_control: { type: "ephemeral" } }],
      messages: opts.messages,
    });
    if (response.stop_reason === "refusal") throw new PermanentJobError(opts.refusal);
    if (response.stop_reason === "max_tokens" || !response.parsed_output) throw new Error("Claude trả kết quả không đầy đủ.");
    return { parsed: response.parsed_output as z.infer<S>, raw: response.content };
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw new PermanentJobError("Khoá Claude API không hợp lệ. Chạy lại ant auth login hoặc kiểm tra ANTHROPIC_API_KEY trong .env.local.");
    if (err instanceof Anthropic.PermissionDeniedError || err instanceof Anthropic.BadRequestError) {
      throw new PermanentJobError(`Claude API từ chối yêu cầu: ${err.message}`);
    }
    throw err; // 429, 5xx, mất mạng: SDK đã tự thử lại, phần còn lại để hàng đợi thử lại sau.
  }
}
