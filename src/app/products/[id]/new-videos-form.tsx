"use client";

import { useState } from "react";
import { createVideosAction } from "@/app/actions";
import { ActionForm } from "@/components/action";
import { inputClass } from "@/components/ui";

type Angle = { id: string; name: string; summary: string; used: boolean };
type Who = { value: string; label: string };

export function NewVideosForm({
  productId,
  angles,
  characters,
  museReady,
  hasImages,
}: {
  productId: number;
  angles: Angle[];
  characters: Who[];
  museReady: boolean;
  hasImages: boolean;
}) {
  const [picked, setPicked] = useState(0);
  const [provider, setProvider] = useState(museReady ? "muse" : "manual");
  const count = (form: HTMLFormElement | null) => setPicked(form ? form.querySelectorAll<HTMLInputElement>('input[name="angles"]:checked').length : 0);

  return (
    <div onChange={(e) => count((e.target as HTMLElement).closest("form"))}>
      <ActionForm action={createVideosAction} submit={picked > 1 ? `Tạo ${picked} video` : "Tạo video"} pendingLabel="Đang tạo…">
        <input type="hidden" name="productId" value={productId} />

        <fieldset>
          <legend className="mb-1 font-medium">Góc nội dung</legend>
          <p className="text-muted mb-2 text-sm">Mỗi góc cho ra một video riêng với lời và cảnh khác nhau. Chọn nhiều góc để có nhiều video cho cùng sản phẩm mà không lặp ý.</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {angles.map((a) => (
              <label key={a.id} className="border-line has-checked:border-jade has-checked:bg-jade-soft flex gap-2.5 rounded-md border p-2.5">
                <input type="checkbox" name="angles" value={a.id} className="mt-1" />
                <span>
                  <span className="font-medium">{a.name}</span>
                  {a.used ? <span className="text-muted text-sm"> (đã có video)</span> : null}
                  <span className="text-muted block text-sm leading-snug">{a.summary}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <label className="block">
          <span className="mb-1 block font-medium">Nhân vật</span>
          <select name="character" className={inputClass} defaultValue={characters[0]?.value ?? ""}>
            {characters.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
            <option value="">Không dùng nhân vật riêng</option>
          </select>
          <span className="text-muted mt-1 block text-sm">Nên giữ một gương mặt cho mỗi page để người xem nhận ra kênh.</span>
        </label>

        <fieldset>
          <legend className="mb-1 font-medium">Cách dựng hình</legend>
          <div className="space-y-1.5">
            <label className="flex items-start gap-2">
              <input type="radio" name="provider" value="muse" checked={provider === "muse"} disabled={!museReady} onChange={() => setProvider("muse")} className="mt-1" />
              <span>
                Muse tự động
                <span className="text-muted block text-sm">{museReady ? "App gửi việc cho các tài khoản Muse đang khoẻ và tự tải kết quả về." : "Cần khoá useapi.net và ít nhất một tài khoản Muse dùng được (trang Cài đặt)."}</span>
              </span>
            </label>
            <label className="flex items-start gap-2">
              <input type="radio" name="provider" value="manual" checked={provider === "manual"} onChange={() => setProvider("manual")} className="mt-1" />
              <span>
                Dựng thủ công
                <span className="text-muted block text-sm">App soạn sẵn prompt cho từng cảnh. Bạn dán vào muse.ai rồi tải khung hình và clip về app.</span>
              </span>
            </label>
            <label className="flex items-start gap-2">
              <input type="radio" name="provider" value="fake" checked={provider === "fake"} onChange={() => setProvider("fake")} className="mt-1" />
              <span>
                Chạy thử
                <span className="text-muted block text-sm">Hình giả dựng ngay trên máy để xem dây chuyền chạy. Video chạy thử không duyệt và không đăng được.</span>
              </span>
            </label>
          </div>
        </fieldset>

        {provider !== "manual" ? (
          <div className="space-y-1.5">
            <label className="flex items-center gap-2">
              <input type="checkbox" name="autoBuild" defaultChecked />
              Dựng ngay khi kịch bản không có lỗi
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="reviewKeyframes" />
              Dừng lại cho tôi xem khung hình trước khi dựng clip
            </label>
          </div>
        ) : null}
        {!hasImages ? <p className="text-danger text-sm">Sản phẩm chưa có ảnh nên AI sẽ tự tưởng tượng hình sản phẩm. Thêm ảnh ở form bên cạnh trước khi tạo video thật.</p> : null}
      </ActionForm>
    </div>
  );
}
