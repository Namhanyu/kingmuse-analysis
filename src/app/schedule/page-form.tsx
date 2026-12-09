import { savePage } from "@/app/actions";
import { ActionForm } from "@/components/action";
import { Field, inputClass } from "@/components/ui";

type Page = { id: number; name: string; fbPageId: string; hashtags: string[]; dailyCap: number; minGapMinutes: number; slots: string[]; hasToken: boolean };

export function PageForm({ page, maxCap }: { page?: Page; maxCap: number }) {
  return (
    <ActionForm action={savePage} submit={page ? "Lưu page" : "Thêm page"} resetOnOk={!page}>
      {page ? <input type="hidden" name="id" value={page.id} /> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Tên page" hint="Để trống thì lấy tên từ Facebook khi có token.">
          <input name="name" maxLength={80} defaultValue={page?.name} className={inputClass} />
        </Field>
        <Field label="ID page" hint="Dãy số trong phần Giới thiệu của page, mục Tính minh bạch của Trang.">
          <input name="fbPageId" required inputMode="numeric" defaultValue={page?.fbPageId} readOnly={Boolean(page)} className={inputClass} />
        </Field>
      </div>
      <Field
        label={page?.hasToken ? "Token page mới (để trống nếu giữ token cũ)" : "Token page"}
        hint="Để trống nếu bạn tự đăng tay: app vẫn xếp lịch và xuất gói video, caption, comment cho bạn. Token được mã hoá trên máy này và chỉ gửi tới Facebook."
      >
        <input name="token" type="password" autoComplete="off" maxLength={600} className={inputClass} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Số bài mỗi ngày" hint={`Tối đa ${maxCap}.`}>
          <input name="dailyCap" type="number" min={1} max={maxCap} defaultValue={page?.dailyCap ?? 3} className={inputClass} />
        </Field>
        <Field label="Cách nhau ít nhất (phút)">
          <input name="minGapMinutes" type="number" min={60} max={720} step={10} defaultValue={page?.minGapMinutes ?? 120} className={inputClass} />
        </Field>
        <Field label="Khung giờ đăng" hint="Giờ Việt Nam.">
          <input name="slots" required defaultValue={(page?.slots ?? ["09:00", "12:00", "16:00", "19:30", "22:00"]).join(", ")} className={inputClass} />
        </Field>
      </div>
      <Field label="Hashtag của page" hint="Cách nhau bằng dấu cách. Tự nối vào cuối mô tả của mọi bài.">
        <input name="hashtags" maxLength={300} defaultValue={page?.hashtags.map((t) => `#${t}`).join(" ")} placeholder="#GiaDungThongMinh #MeoVatNhaBep" className={inputClass} />
      </Field>
      {!page ? (
        <label className="flex items-start gap-2">
          <input type="checkbox" name="established" className="mt-1" />
          <span>
            Page này đã đăng bài đều từ trước
            <span className="text-muted block text-sm">Không tick thì app coi là page mới: tuần đầu 1 bài mỗi ngày, mỗi tuần thêm 1 bài cho tới số bạn đặt.</span>
          </span>
        </label>
      ) : null}
    </ActionForm>
  );
}
