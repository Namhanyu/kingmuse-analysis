import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { PermanentJobError } from "../../jobs/queue";
import { run } from "../../media/ffmpeg";
import type { Angle } from "../../pipeline/angles";
import { checkScript, hasBlocking, type ScriptFlag } from "../../pipeline/script-guard";
import { countWords } from "../../pipeline/text";

/**
 * Viết kịch bản video từ dữ kiện sản phẩm. Bộ viết KHÔNG bao giờ nhận lời của
 * video mẫu: nó chỉ nhận cấu trúc (mỗi cảnh làm gì) và thông tin sản phẩm, nên
 * lời thoại luôn là lời mới.
 */

export type ScriptRequest = {
  product: { name: string; facts: string; price: string | null };
  character: { name: string; description: string; voice: string; outfit: string } | null;
  /** Mỗi góc cho ra một kịch bản. */
  angles: Angle[];
  clipSeconds: number;
  maxWordsPerScene: number;
  /** Ảnh sản phẩm (đường dẫn thật) để mô tả hình cho đúng. Tối đa 2. */
  productImages: string[];
  /** Cụm từ của lời video mẫu, chỉ để kiểm tra trùng lặp sau khi viết. */
  referenceShingles?: string[];
};

const sceneSchema = z.object({
  spokenLine: z.string().describe("Lời nhân vật nói trong cảnh, tiếng Việt, văn nói tự nhiên."),
  visualPrompt: z.string().describe("Mô tả khung hình đầu của cảnh: bối cảnh, tư thế nhân vật, vị trí sản phẩm."),
  actionPrompt: z.string().describe("Chuyển động trong khoảng 10 giây của cảnh, một hai hành động đơn giản."),
});
const variantSchema = z.object({
  angleId: z.string(),
  title: z.string().describe("Tiêu đề bài đăng, dưới 90 ký tự, không hashtag."),
  scenes: z.array(sceneSchema),
});
const outputSchema = z.object({ variants: z.array(variantSchema) });

export type ScriptVariant = z.infer<typeof variantSchema>;
export type WrittenScript = ScriptVariant & { flags: ScriptFlag[][] };

export interface ScriptWriter {
  readonly id: "claude" | "template";
  write(req: ScriptRequest): Promise<WrittenScript[]>;
}

const factsOf = (req: ScriptRequest) => [req.product.name, req.product.facts, req.product.price ?? ""].join("\n");

function withFlags(req: ScriptRequest, variants: ScriptVariant[]): WrittenScript[] {
  return variants.map((v) => ({
    ...v,
    flags: checkScript({
      scenes: v.scenes.map((s) => ({ spokenLine: s.spokenLine, durationSec: req.clipSeconds })),
      productFacts: factsOf(req),
      referenceShingles: req.referenceShingles,
    }),
  }));
}

// ---------- Claude ----------

const SYSTEM = `Bạn viết kịch bản video ngắn dọc (Facebook Reels) giới thiệu sản phẩm cho một kênh tiếp thị liên kết ở Việt Nam. Video được dựng bằng AI: mỗi cảnh là một clip khoảng 10 giây, bắt đầu từ một khung hình tĩnh có nhân vật và sản phẩm, nhân vật nói một đoạn lời.

Người xem là người mua hàng bình thường, lướt qua rất nhanh. Kịch bản tốt nghe như một người thật đang kể cho hàng xóm: câu ngắn, từ ngữ đời thường, cụ thể, câu đầu tiên đủ để người ta dừng lại.

Ràng buộc bắt buộc, vì kịch bản sẽ được kiểm tra tự động và vì sai ở đây làm kênh mất uy tín hoặc bị phạt:
- Chỉ dùng dữ kiện có trong phần "Thông tin sản phẩm". Không tự thêm công dụng, thông số, giá, thời gian bảo hành, xuất xứ hay chứng nhận. Con số nào nói ra cũng phải có nguyên văn trong thông tin sản phẩm.
- Không dùng lời khẳng định tuyệt đối hoặc so sánh nhất ("tốt nhất", "số 1", "cam kết", "100%"), không nói về chữa bệnh, trừ khi thông tin sản phẩm ghi đúng như vậy.
- Không nhắc khuyến mãi có hạn ("đang sale", "hôm nay giảm giá", "sắp hết hàng"): video nằm trên page rất lâu sau khi khuyến mãi hết.
- Mỗi cảnh có giới hạn số từ được nêu trong yêu cầu (đếm theo âm tiết tiếng Việt). Vượt giới hạn thì nhân vật không nói kịp và bị cụt lời. Nên viết gần đủ giới hạn để cảnh không có khoảng lặng dài.
- Lời mời hành động ở cảnh cuối là mời xem link ở phần bình luận. Không nói "giỏ hàng", "góc trái video" hay "bấm vào link bên dưới".
- Không đặt dấu ngoặc kép trong lời thoại.

Về hình:
- visualPrompt tả khung hình đầu của cảnh như tả một bức ảnh chụp thật, khổ dọc: ở đâu, ánh sáng thế nào, nhân vật đang ở tư thế gì, sản phẩm nằm ở đâu trong khung. Gọi nhân vật là "nhân vật", gọi sản phẩm bằng tên thường gọi của nó. Không tả khuôn mặt hay quần áo của nhân vật (ảnh tham chiếu lo việc đó).
- Sản phẩm phải nhìn thấy rõ trong mọi cảnh và đúng như ảnh sản phẩm được gửi kèm.
- actionPrompt chỉ gồm một hai chuyển động đơn giản mà clip AI làm tốt: giơ sản phẩm lên, xoay nhẹ, chỉ tay, gật đầu, bước một bước. Tránh thao tác tay phức tạp, chữ viết xuất hiện trong hình, nhiều người.

Khi được yêu cầu nhiều kịch bản cho cùng một sản phẩm, mỗi kịch bản phải mở bằng một ý khác nhau và nhấn vào dữ kiện khác nhau, để năm video đăng liền nhau không giống nhau.`;

function userPrompt(req: ScriptRequest): string {
  const character = req.character
    ? `Nhân vật: ${req.character.name}. ${req.character.description}\nCách nói: ${req.character.voice || "tự nhiên, thân thiện"}\nTrang phục trong video: ${req.character.outfit || "theo ảnh nhân vật"}`
    : "Nhân vật: một người bán hàng thân thiện (chưa có hồ sơ nhân vật).";
  const angles = req.angles
    .map((a) => `- angleId "${a.id}" — ${a.name}: ${a.summary}\n${a.scenes.map((s, i) => `    Cảnh ${i + 1}: ${s.purpose} Gợi ý hình: ${s.shot}`).join("\n")}`)
    .join("\n");
  return `Thông tin sản phẩm (nguồn dữ kiện duy nhất):
Tên: ${req.product.name}
Giá: ${req.product.price ?? "không nêu, đừng nhắc giá"}
${req.product.facts}

${character}

Viết ${req.angles.length} kịch bản, mỗi kịch bản theo một góc dưới đây, giữ đúng số cảnh và thứ tự cảnh của góc đó. Mỗi cảnh dài ${req.clipSeconds} giây, lời thoại tối đa ${req.maxWordsPerScene} từ.
${angles}`;
}

async function imageBlocks(files: string[]): Promise<Anthropic.Beta.BetaImageBlockParam[]> {
  const blocks: Anthropic.Beta.BetaImageBlockParam[] = [];
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "aff-script-"));
  try {
    for (const [i, file] of files.slice(0, 2).entries()) {
      // Thu nhỏ trước khi gửi: đủ để nhận ra sản phẩm, không tốn token và không vượt giới hạn kích thước ảnh.
      const small = path.join(dir, `${i}.jpg`);
      await run("ffmpeg", ["-v", "error", "-i", path.resolve(file), "-vf", "scale='min(1024,iw)':-2", "-frames:v", "1", "-q:v", "4", "-y", small]);
      blocks.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: (await fs.readFile(small)).toString("base64") } });
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
  return blocks;
}

export class ClaudeScriptWriter implements ScriptWriter {
  readonly id = "claude" as const;

  constructor(private readonly client: Anthropic = new Anthropic()) {}

  private async ask(messages: Anthropic.Beta.BetaMessageParam[]): Promise<{ variants: ScriptVariant[]; raw: Anthropic.Beta.BetaContentBlock[] }> {
    try {
      const response = await this.client.beta.messages.parse({
        model: "claude-opus-5-5",
        max_tokens: 16000,
        // Nếu model chính từ chối vì lý do chính sách, API tự chạy lại trên model dự phòng trong cùng lần gọi.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        thinking: { type: "adaptive" },
        output_config: { effort: "medium", format: betaZodOutputFormat(outputSchema) },
        system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
        messages,
      });
      if (response.stop_reason === "refusal") throw new PermanentJobError("Claude từ chối viết kịch bản cho sản phẩm này. Xem lại thông tin sản phẩm.");
      if (response.stop_reason === "max_tokens" || !response.parsed_output) throw new Error("Claude trả kịch bản không đầy đủ.");
      return { variants: response.parsed_output.variants, raw: response.content };
    } catch (err) {
      if (err instanceof Anthropic.AuthenticationError) throw new PermanentJobError("Khoá Claude API không hợp lệ. Kiểm tra ANTHROPIC_API_KEY trong .env.local.");
      if (err instanceof Anthropic.PermissionDeniedError || err instanceof Anthropic.BadRequestError) {
        throw new PermanentJobError(`Claude API từ chối yêu cầu: ${err.message}`);
      }
      throw err; // 429, 5xx, mất mạng: SDK đã tự thử lại, phần còn lại để hàng đợi thử lại sau.
    }
  }

  async write(req: ScriptRequest): Promise<WrittenScript[]> {
    const first: Anthropic.Beta.BetaMessageParam = {
      role: "user",
      content: [...(await imageBlocks(req.productImages)), { type: "text", text: userPrompt(req) }],
    };
    const draft = await this.ask([first]);
    let written = withFlags(req, draft.variants);

    // Một vòng sửa: đưa đúng các lỗi mà bộ kiểm tra tìm ra, thay vì bắt viết lại từ đầu.
    const problems = written.flatMap((v) =>
      v.flags.flatMap((flags, i) => flags.filter((f) => f.severity === "block").map((f) => `- Kịch bản "${v.angleId}", cảnh ${i + 1} (${countWords(v.scenes[i].spokenLine)} từ): ${f.detail}`)),
    );
    if (problems.length) {
      const fixed = await this.ask([
        first,
        { role: "assistant", content: draft.raw },
        { role: "user", content: `Bộ kiểm tra tự động báo các lỗi sau. Sửa đúng những cảnh đó, giữ nguyên phần còn lại, rồi trả lại toàn bộ kịch bản:\n${problems.join("\n")}` },
      ]);
      written = withFlags(req, fixed.variants);
    }
    return written;
  }
}

// ---------- Viết theo mẫu (khi chưa có Claude API) ----------

/** Cắt một câu cho vừa số từ, không cắt giữa chừng một ý nếu tránh được. */
function fit(text: string, limit: number): string {
  const w = text.trim().split(/\s+/);
  return w.length <= limit ? text.trim() : `${w.slice(0, limit).join(" ").replace(/[,;:]$/, "")}.`;
}

/**
 * Bản nháp ghép từ dữ kiện sản phẩm, không dùng AI. Chỉ để dây chuyền chạy được
 * khi chưa có khoá Claude; người dùng nên sửa lời trước khi dựng.
 */
export class TemplateScriptWriter implements ScriptWriter {
  readonly id = "template" as const;

  async write(req: ScriptRequest): Promise<WrittenScript[]> {
    const facts = req.product.facts
      .split(/[\n.;]+/)
      .map((f) => f.trim())
      .filter((f) => countWords(f) >= 3);
    const who = req.character ? "Nhân vật" : "Một người bán hàng";
    const variants = req.angles.map((angle, v): ScriptVariant => {
      const rotated = facts.length ? [...facts.slice(v % facts.length), ...facts.slice(0, v % facts.length)] : [];
      const scenes = angle.scenes.map((scene, i) => {
        const last = i === angle.scenes.length - 1;
        const fact = rotated[i] ?? rotated[0] ?? "";
        const line =
          i === 0
            ? `Cả nhà ơi, nhà mình đang tìm ${req.product.name} thì xem thử mẫu này nhé. ${fact}.`
            : last
              ? `${fact ? `${fact}. ` : ""}Cả nhà quan tâm thì xem link ở phần bình luận nha.`
              : `${fact || `Đây là ${req.product.name}`}. ${rotated[i + angle.scenes.length - 1] ?? ""}`.trim();
        return {
          spokenLine: fit(line.replace(/\.\.+/g, ".").replace(/\s+\./g, "."), req.maxWordsPerScene),
          visualPrompt: `${who} trong bối cảnh nhà ở Việt Nam, ánh sáng tự nhiên, ${req.product.name} thấy rõ trong khung hình. ${scene.shot}`,
          actionPrompt: last ? "Nhân vật giơ sản phẩm lên ngang ngực, nhìn máy quay và gật đầu nhẹ." : "Nhân vật cầm sản phẩm, xoay nhẹ cho thấy các mặt rồi nhìn máy quay.",
        };
      });
      return { angleId: angle.id, title: fit(`${req.product.name}: ${angle.name.toLowerCase()}`, 16), scenes };
    });
    return withFlags(req, variants);
  }
}

/** Có khoá hoặc hồ sơ đăng nhập Claude thì dùng Claude; không thì viết theo mẫu. */
export async function claudeConfigured(): Promise<boolean> {
  if (process.env.ANTHROPIC_API_KEY?.trim() || process.env.ANTHROPIC_AUTH_TOKEN?.trim()) return true;
  try {
    return (await fs.readdir(path.join(os.homedir(), ".config", "anthropic"))).length > 0;
  } catch {
    return false;
  }
}

export const pickScriptWriter = async (): Promise<ScriptWriter> => ((await claudeConfigured()) ? new ClaudeScriptWriter() : new TemplateScriptWriter());

export { hasBlocking };
