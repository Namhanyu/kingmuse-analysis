import { addMuseAccount } from "@/app/actions";
import { ActionForm } from "@/components/action";
import { Field, inputClass } from "@/components/ui";

export function MuseAccountForm({ useapiReady }: { useapiReady: boolean }) {
  return (
    <div className="border-line bg-surface rounded-lg border p-4">
      <ActionForm action={addMuseAccount} submit="Thêm tài khoản" pendingLabel="Đang kết nối…" resetOnOk>
        <input type="hidden" name="transport" value="useapi" />
        <Field label="Tên gợi nhớ">
          <input name="label" required maxLength={60} placeholder="Ví dụ: Muse số 1" className={inputClass} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Email đăng nhập muse.ai">
            <input name="email" type="email" required autoComplete="off" className={inputClass} />
          </Field>
          <Field label="Mật khẩu muse.ai">
            <input name="password" type="password" required autoComplete="new-password" className={inputClass} />
          </Field>
        </div>
        <p className="text-muted max-w-2xl text-sm">
          Mật khẩu được gửi cho useapi.net để họ đăng nhập thay bạn và không lưu trên máy này. Chỉ dùng tài khoản Muse riêng. Không dùng tài khoản Facebook đang quản trị page.
        </p>
        {!useapiReady ? <p className="text-danger text-sm">Chưa có USEAPI_TOKEN trong .env.local nên chưa kết nối được. Thêm khoá rồi khởi động lại app.</p> : null}
      </ActionForm>
    </div>
  );
}
