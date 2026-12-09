import { Suspense } from "react";
import { addReference, analyzeReferences, deleteReference, updateReference } from "@/app/actions";
import { ActionButton, ActionForm } from "@/components/action";
import { AutoRefresh } from "@/components/auto-refresh";
import { Badge, Field, Loading, PageHeader, Section, Time, inputClass } from "@/components/ui";
import { getSetupStatus, listAngles } from "@/server/queries";

const SCENES_HINT = "Mỗi dòng một cảnh (2 đến 5 cảnh, mỗi cảnh khoảng 10 giây). Viết việc cảnh đó làm; nếu muốn gợi ý hình thì thêm sau dấu |.";

async function AnalyzeForm() {
  const setup = await getSetupStatus();
  const blockers = [
    !setup.claude && "Cần Claude để tự rút bộ khung: chạy ant auth login hoặc thêm ANTHROPIC_API_KEY vào .env.local. Trong lúc chưa có, hãy ghi bộ khung bằng tay ở mục bên dưới.",
    !setup.worker && "Worker chưa chạy nên video mẫu sẽ nằm chờ. Mở một cửa sổ terminal khác và chạy: pnpm worker",
  ].filter((x): x is string => Boolean(x));
  const notes = [
    !setup.ytdlp && "Chưa cài yt-dlp nên chưa nhận link (cài bằng: brew install yt-dlp). Chọn tệp thì vẫn được.",
    !setup.asr && "Chưa cài nghe lời (pnpm asr:setup) nên bộ khung chỉ rút từ hình, và app không kiểm tra được kịch bản mới có trùng lời video mẫu không.",
  ].filter((x): x is string => Boolean(x));
  return (
    <div className="border-line bg-surface rounded-lg border p-4">
      {blockers.map((b) => (
        <p key={b} className="text-danger mb-3 text-sm">
          {b}
        </p>
      ))}
      <ActionForm action={analyzeReferences} submit="Rút bộ khung" pendingLabel="Đang gửi…" resetOnOk>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Tệp video mẫu" hint="MP4, MOV hoặc WebM, dài tối đa 3 phút, mỗi tệp dưới 80 MB. Chọn được nhiều tệp, tổng dưới 90 MB mỗi lần gửi.">
            <input type="file" name="videos" multiple accept="video/mp4,video/quicktime,video/webm" className={inputClass} />
          </Field>
          <Field label="Hoặc link video" hint="Mỗi dòng một link tới đúng một video công khai. App không nhận link kênh và không dùng phiên đăng nhập của bạn.">
            <textarea name="links" rows={3} placeholder="https://…" className={inputClass} />
          </Field>
        </div>
        <ul className="text-muted list-disc space-y-1 pl-5 text-sm">
          <li>App gửi vài khung hình và lời nghe được cho Claude một lần để rút bộ khung, rồi xoá video, khung hình và lời.</li>
          <li>Thứ được giữ lại: mỗi cảnh làm việc gì, quay kiểu gì, và dấu vân tay cụm từ để chặn kịch bản mới trùng lời.</li>
          {notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      </ActionForm>
    </div>
  );
}

async function Inbox() {
  const { inbox } = await listAngles();
  if (inbox.length === 0) return null;
  return (
    <>
      <ul className="border-line bg-surface divide-line mt-3 divide-y rounded-lg border">
        {inbox.map((r) => (
          <li key={r.refId} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-2 font-medium">
                <span className="break-all">{r.label}</span>
                {r.status === "analyzing" ? <Badge tone="wait">Đang phân tích</Badge> : <Badge tone="bad">Không rút được</Badge>}
              </p>
              {r.error ? <p className="text-danger text-sm">{r.error}</p> : null}
              <p className="text-muted text-sm">
                Gửi lúc <Time at={r.createdAt} />
                {r.sourceUrl ? (
                  <>
                    {", từ "}
                    <a href={r.sourceUrl} target="_blank" rel="noreferrer" className="break-all underline">
                      {new URL(r.sourceUrl).hostname}
                    </a>
                  </>
                ) : null}
              </p>
            </div>
            <ActionButton action={deleteReference} fields={{ id: r.refId }} variant="danger" confirm={r.status === "analyzing" ? "Huỷ?" : "Xoá?"} label={`Bỏ video mẫu ${r.label}`}>
              {r.status === "analyzing" ? "Huỷ" : "Xoá"}
            </ActionButton>
          </li>
        ))}
      </ul>
      {inbox.some((r) => r.status === "analyzing") ? <AutoRefresh seconds={4} /> : null}
    </>
  );
}

async function Angles() {
  const { builtIn, custom } = await listAngles();
  return (
    <ul className="grid items-start gap-3 sm:grid-cols-2">
      {custom.map((a) => (
        <li key={a.id} className="border-line bg-surface rounded-lg border p-4">
          <div className="flex items-start justify-between gap-3">
            <h3 className="font-semibold">{a.name}</h3>
            <ActionButton action={deleteReference} fields={{ id: a.refId }} variant="danger" confirm="Xoá?" label={`Xoá góc ${a.name}`}>
              Xoá
            </ActionButton>
          </div>
          <p className="text-muted text-sm">{a.summary}</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
            {a.scenes.map((s, i) => (
              <li key={i}>
                {s.purpose}
                <span className="text-muted block">{s.shot}</span>
              </li>
            ))}
          </ol>
          <p className="text-muted mt-2 text-sm">
            {a.auto ? "AI rút từ video mẫu. " : "Bạn tự ghi. "}
            {a.checksOverlap ? "Có kiểm tra trùng lời với video mẫu." : "Không có kiểm tra trùng lời."}
            {a.sourceUrl ? (
              <>
                {" "}
                <a href={a.sourceUrl} target="_blank" rel="noreferrer" className="underline">
                  Video gốc
                </a>
              </>
            ) : null}
          </p>
          {a.note ? <p className="text-muted mt-1 text-sm">{a.note}</p> : null}
          <details className="mt-3">
            <summary className="text-jade cursor-pointer font-medium">Sửa bộ khung</summary>
            <div className="mt-3">
              <ActionForm action={updateReference} submit="Lưu">
                <input type="hidden" name="id" value={a.refId} />
                <Field label="Tên góc">
                  <input name="label" required maxLength={80} defaultValue={a.name} className={inputClass} />
                </Field>
                <Field label="Ý chính trong một câu">
                  <input name="summary" required maxLength={300} defaultValue={a.summary} className={inputClass} />
                </Field>
                <Field label="Các cảnh" hint={SCENES_HINT}>
                  <textarea name="scenes" required rows={5} defaultValue={a.scenes.map((s) => `${s.purpose} | ${s.shot}`).join("\n")} className={inputClass} />
                </Field>
              </ActionForm>
            </div>
          </details>
        </li>
      ))}
      {builtIn.map((a) => (
        <li key={a.id} className="border-line bg-surface rounded-lg border p-4">
          <div className="flex items-start justify-between gap-3">
            <h3 className="font-semibold">{a.name}</h3>
            <span className="text-muted text-sm">Có sẵn</span>
          </div>
          <p className="text-muted text-sm">{a.summary}</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
            {a.scenes.map((s, i) => (
              <li key={i}>{s.purpose}</li>
            ))}
          </ol>
        </li>
      ))}
    </ul>
  );
}

export default function AnglesPage() {
  return (
    <>
      <PageHeader
        title="Góc nội dung"
        lead="Một góc là bộ khung của video: mỗi cảnh làm việc gì. Thấy một video bán hàng hay thì đưa nó vào đây để học cách kể; lời và hình của video mới luôn được viết lại cho sản phẩm của bạn."
      />
      <Section title="Tự rút bộ khung từ video mẫu">
        <Suspense fallback={<Loading />}>
          <AnalyzeForm />
        </Suspense>
        <Suspense fallback={null}>
          <Inbox />
        </Suspense>
      </Section>
      <Section title="Ghi bộ khung bằng tay">
        <div className="border-line bg-surface rounded-lg border p-4">
          <ActionForm action={addReference} submit="Thêm góc" resetOnOk>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Tên góc">
                <input name="label" required maxLength={80} placeholder="Ví dụ: Thử thách chịu lực" className={inputClass} />
              </Field>
              <Field label="Ý chính trong một câu">
                <input name="summary" required maxLength={300} placeholder="Đặt sản phẩm vào một phép thử rồi cho thấy kết quả." className={inputClass} />
              </Field>
            </div>
            <Field label="Các cảnh" hint={SCENES_HINT}>
              <textarea
                name="scenes"
                required
                rows={4}
                placeholder={"Nêu phép thử sẽ làm với sản phẩm | Nhân vật đặt sản phẩm lên bàn, chuẩn bị dụng cụ\nLàm phép thử và nói điều đang thấy | Cận cảnh sản phẩm trong lúc thử\nNói kết quả và mời xem link ở phần bình luận | Nhân vật cầm sản phẩm nhìn máy quay"}
                className={inputClass}
              />
            </Field>
            <Field
              label="Lời của video mẫu (tuỳ chọn)"
              hint="Dán vào để app phát hiện khi kịch bản mới lỡ trùng lời video mẫu. Lời này không được lưu và không gửi cho AI; app chỉ giữ dấu vân tay các cụm từ."
            >
              <textarea name="transcript" rows={3} className={inputClass} />
            </Field>
          </ActionForm>
        </div>
      </Section>
      <Section title="Các góc đang có">
        <Suspense fallback={<Loading />}>
          <Angles />
        </Suspense>
      </Section>
    </>
  );
}
