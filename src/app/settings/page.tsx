import { Suspense } from "react";
import { deleteMuseAccount, setMuseAccountStatus } from "@/app/actions";
import { ActionButton } from "@/components/action";
import { Badge, Loading, PageHeader, Section, formatTime, type Tone } from "@/components/ui";
import { getSetupStatus, listMuseAccounts } from "@/server/queries";
import { MuseAccountForm } from "./muse-account-form";

async function Connections() {
  const s = await getSetupStatus();
  const rows: { name: string; ok: boolean; detail: string }[] = [
    { name: "ffmpeg", ok: Boolean(s.ffmpeg), detail: s.ffmpeg ? `Phiên bản ${s.ffmpeg}` : "Chưa cài. Chạy: brew install ffmpeg" },
    { name: "Worker", ok: s.worker, detail: s.worker ? "Đang chạy" : "Chưa chạy. Mở terminal khác và chạy: pnpm worker" },
    { name: "Claude API", ok: s.claude, detail: s.claude ? "Đã có thông tin đăng nhập. Kịch bản viết bằng claude-opus-5-5." : "Chạy ant auth login, hoặc thêm ANTHROPIC_API_KEY vào .env.local. Chưa có thì kịch bản ghép từ mẫu." },
    { name: "useapi.net (Muse)", ok: s.useapi, detail: s.useapi ? "Đã có khoá" : "Thiếu USEAPI_TOKEN trong .env.local. Chưa có thì dựng thủ công." },
    { name: "Nghe lại lời trong clip", ok: s.asr, detail: s.asr ? "Đã cài Whisper chạy trên máy" : "Chạy: pnpm asr:setup (lần chạy đầu tải model khoảng 1,6 GB). Chưa có thì bạn tự nghe lại từng cảnh." },
    { name: "Shopee Affiliate Open API", ok: s.shopee, detail: s.shopee ? "Đã có AppID và Secret" : "Thiếu SHOPEE_APP_ID, SHOPEE_APP_SECRET trong .env.local" },
  ];
  return (
    <ul className="border-line bg-surface divide-line divide-y rounded-lg border">
      {rows.map((row) => (
        <li key={row.name} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-3">
          <span className="font-medium">{row.name}</span>
          <span className="flex items-center gap-3">
            <span className="text-muted text-sm">{row.detail}</span>
            <Badge tone={row.ok ? "ok" : "wait"}>{row.ok ? "Sẵn sàng" : "Chưa có"}</Badge>
          </span>
        </li>
      ))}
    </ul>
  );
}

const accountStatus: Record<string, { label: string; tone: Tone }> = {
  healthy: { label: "Dùng được", tone: "ok" },
  disabled: { label: "Đã tắt", tone: "idle" },
  exhausted: { label: "Hết hạn mức", tone: "wait" },
};

async function MuseAccounts() {
  const [accounts, setup] = await Promise.all([listMuseAccounts(), getSetupStatus()]);
  return (
    <div className="space-y-4">
      {accounts.length === 0 ? (
        <p className="text-muted">Chưa có tài khoản Muse nào. Không có tài khoản thì bạn vẫn dựng thủ công được: chọn “Dựng thủ công” khi tạo video.</p>
      ) : (
        <ul className="border-line bg-surface divide-line divide-y rounded-lg border">
          {accounts.map((a) => {
            const s = accountStatus[a.status];
            const next = a.status === "healthy" ? "disabled" : "healthy";
            return (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3">
                <div>
                  <p className="font-medium">{a.label}</p>
                  <p className="text-muted text-sm">
                    {a.transport === "useapi" ? "Tự động qua useapi.net" : "Thủ công"}
                    {a.lastUsedAt ? `, dùng lần cuối ${formatTime(a.lastUsedAt)}` : ""}
                    {a.status === "exhausted" && a.exhaustedUntil ? `, tự dùng lại sau ${formatTime(a.exhaustedUntil)}` : ""}
                  </p>
                  {a.lastError ? <p className="text-danger text-sm">{a.lastError}</p> : null}
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={s.tone}>{s.label}</Badge>
                  <ActionButton action={setMuseAccountStatus} fields={{ id: a.id, status: next }} label={`${next === "disabled" ? "Tắt" : "Bật lại"} tài khoản ${a.label}`}>
                    {next === "disabled" ? "Tắt" : "Bật lại"}
                  </ActionButton>
                  <ActionButton
                    action={deleteMuseAccount}
                    fields={{ id: a.id }}
                    variant="danger"
                    confirm={a.transport === "useapi" ? "Xoá và gỡ khỏi useapi.net?" : "Xoá tài khoản?"}
                    label={`Xoá tài khoản ${a.label}`}
                  >
                    Xoá
                  </ActionButton>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <MuseAccountForm useapiReady={setup.useapi} />
    </div>
  );
}

export default function SettingsPage() {
  return (
    <>
      <PageHeader title="Cài đặt" lead="Các kết nối app cần để chạy. Khoá API nằm trong tệp .env.local trên máy bạn, không hiển thị ở đây." />
      <Section title="Kết nối">
        <Suspense fallback={<Loading />}>
          <Connections />
        </Suspense>
      </Section>
      <Section title="Tài khoản Muse để dựng tự động">
        <Suspense fallback={<Loading />}>
          <MuseAccounts />
        </Suspense>
      </Section>
    </>
  );
}
