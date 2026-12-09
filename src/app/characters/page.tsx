import { Suspense } from "react";
import { addOutfit, deleteCharacter, deleteOutfit, saveCharacter } from "@/app/actions";
import { ActionButton, ActionForm } from "@/components/action";
import { Empty, Field, Loading, PageHeader, Section, inputClass } from "@/components/ui";
import { listCharacters, mediaUrl } from "@/server/queries";

type Character = Awaited<ReturnType<typeof listCharacters>>[number];

function CharacterFields({ c }: { c?: Character }) {
  return (
    <>
      {c ? <input type="hidden" name="id" value={c.id} /> : null}
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Tên nhân vật">
          <input name="name" required maxLength={60} defaultValue={c?.name} placeholder="Ví dụ: Anh Tư thợ điện" className={inputClass} />
        </Field>
        <Field label="Giới tính">
          <select name="gender" defaultValue={c?.gender ?? "female"} className={inputClass}>
            <option value="female">Nữ</option>
            <option value="male">Nam</option>
          </select>
        </Field>
        <Field label="Độ tuổi">
          <input name="ageRange" required maxLength={20} defaultValue={c?.ageRange} placeholder="30-35" className={inputClass} />
        </Field>
      </div>
      <Field label="Ngoại hình" hint="Vài nét ổn định: vóc dáng, kiểu tóc, phong thái. AI dùng mô tả này cùng với ảnh để giữ đúng người qua các video.">
        <textarea name="description" rows={2} maxLength={600} defaultValue={c?.description} className={inputClass} />
      </Field>
      <Field label="Cách nói" hint="Ví dụ: giọng miền Tây, chậm rãi, thân tình. Dùng cho mọi video của nhân vật.">
        <input name="voice" maxLength={200} defaultValue={c?.voice} className={inputClass} />
      </Field>
      <Field label={c ? "Thêm ảnh nhân vật" : "Ảnh nhân vật"} hint="Ảnh chụp rõ mặt, toàn thân hoặc nửa người. Dùng ảnh của chính bạn hoặc ảnh bạn có quyền dùng; không dùng ảnh người khác.">
        <input name="images" type="file" multiple accept="image/jpeg,image/png,image/webp" className="block" />
      </Field>
    </>
  );
}

async function Characters() {
  const rows = await listCharacters();
  if (rows.length === 0) return <Empty>Chưa có nhân vật nào. Video vẫn dựng được, nhưng mỗi video sẽ ra một gương mặt khác nhau.</Empty>;
  return (
    <ul className="space-y-4">
      {rows.map((c) => (
        <li key={c.id} className="border-line bg-surface rounded-lg border p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold">{c.name}</h3>
              <p className="text-muted text-sm">
                {c.gender === "male" ? "Nam" : "Nữ"}, {c.ageRange} tuổi{c.voice ? `, ${c.voice}` : ""}
              </p>
            </div>
            <ActionButton action={deleteCharacter} fields={{ id: c.id }} variant="danger" confirm="Xoá nhân vật và tủ đồ?" label={`Xoá nhân vật ${c.name}`}>
              Xoá
            </ActionButton>
          </div>

          <ul className="mt-3 flex flex-wrap gap-3">
            {c.sheetImages.map((image) => (
              <li key={image} className="w-24">
                <img src={mediaUrl(image)!} alt={`Ảnh gốc của ${c.name}`} className="border-line aspect-[3/4] w-full rounded-md border object-cover" />
                <p className="text-muted mt-1 text-sm">Ảnh gốc</p>
              </li>
            ))}
            {c.outfits.map((o) => (
              <li key={o.id} className="w-24">
                {o.image ? <img src={mediaUrl(o.image)!} alt={`${c.name} mặc ${o.name}`} className="border-line aspect-[3/4] w-full rounded-md border object-cover" /> : null}
                <p className="mt-1 line-clamp-1 text-sm font-medium">{o.name}</p>
                <ActionButton action={deleteOutfit} fields={{ id: o.id }} variant="danger" confirm="Xoá?" label={`Xoá bộ đồ ${o.name}`}>
                  Xoá
                </ActionButton>
              </li>
            ))}
          </ul>

          <details className="mt-3">
            <summary className="text-jade cursor-pointer font-medium">Thêm bộ đồ</summary>
            <div className="mt-3">
              <ActionForm action={addOutfit} submit="Thêm bộ đồ" resetOnOk>
                <input type="hidden" name="characterId" value={c.id} />
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Tên bộ đồ" hint="Ví dụ: đồ bảo hộ, đồ ở nhà, tạp dề bếp.">
                    <input name="name" required maxLength={60} className={inputClass} />
                  </Field>
                  <Field label="Ảnh nhân vật mặc bộ đồ này" hint="Dùng làm ảnh tham chiếu khi chọn bộ đồ cho một nhóm sản phẩm.">
                    <input name="image" type="file" required accept="image/jpeg,image/png,image/webp" className="block" />
                  </Field>
                </div>
              </ActionForm>
            </div>
          </details>
          <details className="mt-2">
            <summary className="text-jade cursor-pointer font-medium">Sửa nhân vật</summary>
            <div className="mt-3">
              <ActionForm action={saveCharacter} submit="Lưu nhân vật">
                <CharacterFields c={c} />
              </ActionForm>
            </div>
          </details>
        </li>
      ))}
    </ul>
  );
}

export default function CharactersPage() {
  return (
    <>
      <PageHeader title="Nhân vật" lead="Gương mặt cố định của kênh. Mỗi page nên dùng một nhân vật, đổi trang phục theo nhóm sản phẩm." />
      <Section title="Danh sách">
        <Suspense fallback={<Loading />}>
          <Characters />
        </Suspense>
      </Section>
      <Section title="Thêm nhân vật">
        <div className="border-line bg-surface rounded-lg border p-4">
          <ActionForm action={saveCharacter} submit="Thêm nhân vật" resetOnOk>
            <CharacterFields />
          </ActionForm>
        </div>
      </Section>
    </>
  );
}
