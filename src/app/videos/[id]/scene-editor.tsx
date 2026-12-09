"use client";

import { useState } from "react";
import { saveScene } from "@/app/actions";
import { ActionForm } from "@/components/action";
import { inputClass } from "@/components/ui";

const countWords = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

export function SceneEditor({
  scene,
  target,
  limit,
  locked,
}: {
  scene: { id: number; spokenLine: string; visualPrompt: string; actionPrompt: string; hasClip: boolean; hasKeyframe: boolean };
  /** Số từ nên viết để vừa một cảnh. */
  target: number;
  /** Quá số này nhân vật không nói kịp. */
  limit: number;
  locked: boolean;
}) {
  const [line, setLine] = useState(scene.spokenLine);
  const n = countWords(line);
  const tone = n > limit ? "text-danger font-medium" : n > target ? "font-medium" : "text-muted";

  return (
    <ActionForm action={saveScene} submit="Lưu cảnh" className="space-y-3" variant="quiet">
      <input type="hidden" name="id" value={scene.id} />
      <label className="block">
        <span className="mb-1 flex items-baseline justify-between gap-3">
          <span className="font-medium">Lời thoại</span>
          <span className={`text-sm ${tone}`}>
            {n} từ, nên dưới {target}
            {n > limit ? `, quá ${limit} từ sẽ bị cụt lời` : ""}
          </span>
        </span>
        <textarea name="spokenLine" rows={3} maxLength={600} value={line} onChange={(e) => setLine(e.target.value)} disabled={locked} className={inputClass} />
      </label>
      <label className="block">
        <span className="mb-1 block font-medium">Khung hình đầu</span>
        <textarea name="visualPrompt" rows={3} maxLength={1500} defaultValue={scene.visualPrompt} disabled={locked} className={`${inputClass} text-sm`} />
      </label>
      <label className="block">
        <span className="mb-1 block font-medium">Chuyển động trong cảnh</span>
        <textarea name="actionPrompt" rows={2} maxLength={800} defaultValue={scene.actionPrompt} disabled={locked} className={`${inputClass} text-sm`} />
      </label>
      {scene.hasClip || scene.hasKeyframe ? (
        <p className="text-muted text-sm">Sửa lời hoặc chuyển động sẽ bỏ clip đã dựng của cảnh này. Sửa khung hình đầu sẽ bỏ cả khung hình.</p>
      ) : null}
    </ActionForm>
  );
}
