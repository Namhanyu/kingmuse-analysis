"use client";

import { startTransition, useActionState, useEffect, useRef, useState, type ReactNode } from "react";
import { buttonClass } from "./ui";

export type FormState = { error?: string; ok?: string };
export type Action = (prev: FormState, formData: FormData) => Promise<FormState>;

function Message({ state }: { state: FormState }) {
  return (
    <span role="status" aria-live="polite" className={`text-sm ${state.error ? "text-danger" : "text-jade"}`}>
      {state.error ?? state.ok ?? ""}
    </span>
  );
}

/**
 * Một nút chạy một thao tác trên server. Lỗi hiện ngay cạnh nút. Với thao tác
 * khó hoàn tác, truyền `confirm` để hỏi lại bằng một bước bấm thứ hai.
 */
export function ActionButton({
  action,
  fields,
  children,
  variant = "quiet",
  confirm,
  pendingLabel,
  label,
}: {
  action: Action;
  fields: Record<string, string | number>;
  children: ReactNode;
  variant?: keyof typeof buttonClass;
  /** Câu hỏi lại, ví dụ "Xoá hẳn?" */
  confirm?: string;
  pendingLabel?: string;
  /** Tên đầy đủ cho trình đọc màn hình khi chữ trên nút quá ngắn. */
  label?: string;
}) {
  const [armed, setArmed] = useState(false);
  const [state, formAction, pending] = useActionState<FormState, FormData>(async (prev, formData) => {
    const next = await action(prev, formData);
    setArmed(false);
    return next;
  }, {});

  return (
    <form action={formAction} className="inline-flex flex-wrap items-center gap-2">
      {Object.entries(fields).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      {confirm && !armed ? (
        <button type="button" aria-label={label} className={buttonClass[variant]} onClick={() => setArmed(true)}>
          {children}
        </button>
      ) : (
        <>
          <button disabled={pending} aria-label={confirm ? undefined : label} className={confirm ? buttonClass.dangerSolid : buttonClass[variant]}>
            {pending ? (pendingLabel ?? "Đang làm…") : (confirm ?? children)}
          </button>
          {confirm && !pending ? (
            <button type="button" className={buttonClass.quiet} onClick={() => setArmed(false)}>
              Thôi
            </button>
          ) : null}
        </>
      )}
      {state.error || state.ok ? <Message state={state} /> : null}
    </form>
  );
}

/**
 * Form có thông báo kết quả. Khác với form mặc định của React, những gì đã gõ
 * được giữ nguyên khi server báo lỗi; chỉ xoá trắng khi thành công và `resetOnOk`.
 */
export function ActionForm({
  action,
  children,
  submit,
  pendingLabel = "Đang lưu…",
  className = "space-y-4",
  resetOnOk = false,
  variant = "primary",
}: {
  action: Action;
  children: ReactNode;
  submit: string;
  pendingLabel?: string;
  className?: string;
  resetOnOk?: boolean;
  variant?: keyof typeof buttonClass;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (resetOnOk && state.ok) ref.current?.reset();
  }, [state, resetOnOk]);

  return (
    <form
      ref={ref}
      className={className}
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        // Gọi qua transition thay vì thuộc tính action để React không tự xoá các ô đã gõ.
        startTransition(() => formAction(data));
      }}
    >
      {children}
      <div className="flex flex-wrap items-center gap-3">
        <button disabled={pending} className={buttonClass[variant]}>
          {pending ? pendingLabel : submit}
        </button>
        <Message state={state} />
      </div>
    </form>
  );
}

/** Nút chép một đoạn văn bản (prompt để dán vào muse.ai). */
export function CopyButton({ text, children }: { text: string; children: ReactNode }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={buttonClass.quiet}
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? "Đã chép" : children}
    </button>
  );
}
