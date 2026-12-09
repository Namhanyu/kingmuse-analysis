import { Suspense } from "react";
import { addReference, deleteReference } from "@/app/actions";
import { ActionButton, ActionForm } from "@/components/action";
import { Field, Loading, PageHeader, Section, inputClass } from "@/components/ui";
import { listAngles } from "@/server/queries";

async function Angles() {
  const { builtIn, custom } = await listAngles();
  const all = [
    ...custom.map((a) => ({ ...a, refId: a.refId as number | null })),
    ...builtIn.map((a) => ({ ...a, refId: null as number | null, checksOverlap: false })),
  ];
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {all.map((a) => (
        <li key={a.id} className="border-line bg-surface rounded-lg border p-4">
          <div className="flex items-start justify-between gap-3">
            <h3 className="font-semibold">{a.name}</h3>
            {a.refId !== null ? (
              <ActionButton action={deleteReference} fields={{ id: a.refId }} variant="danger" confirm="Xoá?" label={`Xoá góc ${a.name}`}>
                Xoá
              </ActionButton>
            ) : (
              <span className="text-muted text-sm">Có sẵn</span>
            )}
          </div>
          <p className="text-muted text-sm">{a.summary}</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
            {a.scenes.map((s, i) => (
              <li key={i}>{s.purpose}</li>
            ))}
          </ol>
          {a.checksOverlap ? <p className="text-muted mt-2 text-sm">Có kiểm tra trùng lời với video mẫu.</p> : null}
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
        lead="Một góc là bộ khung của video: mỗi cảnh làm việc gì. Khi thấy một video bán hàng hay, ghi lại bộ khung của nó ở đây để học cách kể, không chép lời hay hình."
      />
      <Section title="Thêm góc học từ video mẫu">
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
            <Field label="Các cảnh" hint="Mỗi dòng một cảnh (2 đến 5 cảnh, mỗi cảnh khoảng 10 giây). Viết việc cảnh đó làm; nếu muốn gợi ý hình thì thêm sau dấu |.">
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
