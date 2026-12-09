import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import {
  acceptFlags,
  approve,
  buildClips,
  buildVideo,
  deleteVideo,
  regenerateScene,
  reject,
  restoreVideo,
  rewriteScript,
  saveVideoText,
  unapprove,
  uploadSceneFile,
} from "@/app/actions";
import { ActionButton, ActionForm, CopyButton } from "@/components/action";
import { AutoRefresh } from "@/components/auto-refresh";
import { Badge, Field, Frame, Loading, Section, Time, inputClass, providerLabel, videoStatusLabel } from "@/components/ui";
import { MAX_WORDS_PER_SECOND } from "@/server/pipeline/script-guard";
import { WORDS_PER_SCENE } from "@/server/pipeline/script";
import { getVideo, mediaUrl, type VideoDetail } from "@/server/queries";
import { SceneEditor } from "./scene-editor";

type Scene = VideoDetail["scenes"][number];

const sceneStatus: Record<Scene["status"], string> = {
  pending: "Chưa dựng",
  keyframing: "Đang tạo khung hình",
  keyframe_ready: "Có khung hình, chưa có clip",
  clipping: "Đang tạo clip",
  checking: "Đang nghe lại lời",
  done: "Đạt",
  flagged: "Có lỗi cần xem",
  failed: "Dựng lỗi",
};

const working = (s: Scene) => s.status === "keyframing" || s.status === "clipping" || s.status === "checking";

function Flags({ scene }: { scene: Scene }) {
  const flags = [...scene.scriptFlags, ...scene.qcFlags];
  if (flags.length === 0 && !scene.error) return null;
  const blocking = flags.some((f) => f.severity === "block");
  return (
    <div className="space-y-1.5">
      {scene.error ? <p className="bg-danger-soft text-danger rounded-md px-3 py-2 text-sm">{scene.error}</p> : null}
      {flags.length ? (
        <ul className="space-y-1">
          {flags.map((f, i) => (
            <li key={i} className={`rounded-md px-3 py-1.5 text-sm ${f.severity === "block" ? "bg-danger-soft text-danger" : "bg-marigold-soft"}`}>
              {f.detail}
            </li>
          ))}
        </ul>
      ) : null}
      {scene.transcript ? <p className="text-muted text-sm">Máy nghe được: “{scene.transcript}”</p> : null}
      {blocking ? (
        scene.flagsAccepted ? (
          <p className="text-muted text-sm">Bạn đã xem và chấp nhận các lỗi của cảnh này.</p>
        ) : (
          <ActionButton action={acceptFlags} fields={{ id: scene.id }} confirm="Chấp nhận, giữ cảnh như hiện tại">
            Tôi đã kiểm tra, cảnh này ổn
          </ActionButton>
        )
      ) : null}
    </div>
  );
}

function ManualKit({ scene }: { scene: Scene }) {
  return (
    <div className="border-line space-y-3 rounded-md border border-dashed p-3">
      <div>
        <p className="font-medium">Bước 1. Tạo khung hình trên muse.ai</p>
        <p className="text-muted text-sm">
          {scene.keyframeImages
            ? `Đính kèm ${scene.keyframeImages} ảnh theo đúng thứ tự: ảnh nhân vật trước (nếu có), rồi ảnh sản phẩm. Dán prompt, chọn ảnh ưng ý rồi tải lên đây.`
            : "Dán prompt vào muse.ai, chọn ảnh ưng ý rồi tải lên đây."}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <CopyButton text={scene.keyframePrompt}>Chép prompt khung hình</CopyButton>
          <ActionForm action={uploadSceneFile} submit="Tải khung hình lên" pendingLabel="Đang tải…" className="flex flex-wrap items-center gap-2" variant="quiet" resetOnOk>
            <input type="hidden" name="id" value={scene.id} />
            <input type="hidden" name="stage" value="keyframe" />
            <input name="file" type="file" required accept="image/jpeg,image/png,image/webp" aria-label={`Khung hình cảnh ${scene.idx + 1}`} className="max-w-56 text-sm" />
          </ActionForm>
        </div>
      </div>
      <div>
        <p className="font-medium">Bước 2. Tạo clip từ khung hình đó</p>
        <p className="text-muted text-sm">Trên muse.ai, đính kèm đúng khung hình vừa chọn, dán prompt clip, rồi tải clip (MP4) lên đây.</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <CopyButton text={scene.clipPrompt}>Chép prompt clip</CopyButton>
          <ActionForm action={uploadSceneFile} submit="Tải clip lên" pendingLabel="Đang tải…" className="flex flex-wrap items-center gap-2" variant="quiet" resetOnOk>
            <input type="hidden" name="id" value={scene.id} />
            <input type="hidden" name="stage" value="clip" />
            <input name="file" type="file" required accept="video/mp4,video/quicktime,video/webm" aria-label={`Clip cảnh ${scene.idx + 1}`} className="max-w-56 text-sm" />
          </ActionForm>
        </div>
      </div>
    </div>
  );
}

function SceneRow({ scene, detail, locked }: { scene: Scene; detail: VideoDetail; locked: boolean }) {
  const { video } = detail;
  const manual = video.provider === "manual";
  const canRegenerate = !manual && !locked && !working(scene) && video.status !== "draft";
  return (
    <li className="border-line bg-surface rounded-lg border p-4">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base font-semibold">Cảnh {scene.idx + 1}</h3>
        <Badge tone={scene.status === "failed" || scene.status === "flagged" ? "bad" : scene.status === "done" ? "ok" : working(scene) ? "wait" : "idle"}>{sceneStatus[scene.status]}</Badge>
      </div>
      <div className="grid gap-4 md:grid-cols-[8.5rem_8.5rem_1fr]">
        <div>
          <Frame>{scene.keyframeUrl ? <img src={scene.keyframeUrl} alt={`Khung hình cảnh ${scene.idx + 1}`} className="h-full w-full object-cover" /> : scene.status === "keyframing" ? "Đang tạo…" : "Chưa có khung hình"}</Frame>
          {canRegenerate && scene.keyframeUrl ? (
            <div className="mt-2">
              <ActionButton action={regenerateScene} fields={{ id: scene.id, stage: "keyframe" }} confirm="Tạo lại, bỏ hình và clip cũ">
                Tạo lại hình
              </ActionButton>
            </div>
          ) : null}
        </div>
        <div>
          <Frame>
            {scene.clipUrl ? (
              <video src={scene.clipUrl} controls preload="metadata" poster={scene.keyframeUrl ?? undefined} aria-label={`Clip cảnh ${scene.idx + 1}`} className="h-full w-full object-cover" />
            ) : scene.status === "clipping" ? (
              "Đang tạo clip…"
            ) : (
              "Chưa có clip"
            )}
          </Frame>
          {canRegenerate && (scene.clipUrl || scene.status === "failed") ? (
            <div className="mt-2">
              <ActionButton action={regenerateScene} fields={{ id: scene.id, stage: "clip" }} confirm={scene.clipUrl ? "Tạo lại, bỏ clip cũ" : undefined}>
                {scene.clipUrl ? "Tạo lại clip" : "Dựng lại cảnh"}
              </ActionButton>
            </div>
          ) : null}
        </div>
        <div className="min-w-0 space-y-3">
          <Flags scene={scene} />
          <SceneEditor
            scene={{ id: scene.id, spokenLine: scene.spokenLine, visualPrompt: scene.visualPrompt, actionPrompt: scene.actionPrompt, hasClip: Boolean(scene.clipUrl), hasKeyframe: Boolean(scene.keyframeUrl) }}
            target={WORDS_PER_SCENE}
            limit={Math.floor(scene.durationSec * MAX_WORDS_PER_SECOND)}
            locked={locked || working(scene)}
          />
          {manual && !locked ? <ManualKit scene={scene} /> : null}
        </div>
      </div>
    </li>
  );
}

/** Thanh trạng thái: video đang ở đâu và bước kế tiếp là gì. */
function NextStep({ detail }: { detail: VideoDetail }) {
  const { video, scenes, post } = detail;
  const id = video.id;
  const withClip = scenes.filter((s) => s.clipUrl).length;
  const waitingKeyframes = video.reviewKeyframes ? scenes.filter((s) => s.status === "keyframe_ready").length : 0;
  const failed = scenes.filter((s) => s.status === "failed").length;
  const box = "border-line bg-surface rounded-lg border p-4";

  if (video.status === "rejected") {
    return (
      <div className={box}>
        <p className="mb-3">Video này đã bị bỏ.</p>
        <div className="flex flex-wrap gap-3">
          <ActionButton action={restoreVideo} fields={{ id }}>
            Lấy lại video
          </ActionButton>
          <ActionButton action={deleteVideo} fields={{ id }} variant="danger" confirm="Xoá hẳn video và các tệp?">
            Xoá hẳn
          </ActionButton>
        </div>
      </div>
    );
  }
  if (video.status === "draft" && scenes.length === 0) {
    return (
      <div className={box}>
        {video.error ? (
          <>
            <p className="text-danger mb-3">Chưa viết được kịch bản: {video.error}</p>
            <ActionButton action={rewriteScript} fields={{ id }} variant="primary">
              Viết lại kịch bản
            </ActionButton>
          </>
        ) : (
          <p>Đang viết kịch bản. Việc này mất chừng một phút và cần worker đang chạy.</p>
        )}
      </div>
    );
  }
  if (video.status === "draft") {
    const blocking = scenes.filter((s) => s.scriptFlags.some((f) => f.severity === "block")).length;
    return (
      <div className={box}>
        <p className="mb-1 font-medium">Đọc lại kịch bản bên dưới rồi bấm dựng.</p>
        <p className="text-muted mb-3 text-sm">
          {video.scriptSource === "template"
            ? "Kịch bản này ghép từ mẫu dựng sẵn vì chưa có Claude API, lời còn cứng. Nên sửa lời từng cảnh trước khi dựng."
            : "Sửa lời ngay trong từng cảnh nếu cần. Sửa bây giờ rẻ hơn nhiều so với dựng lại clip."}
          {blocking ? ` Có ${blocking} cảnh bị bộ kiểm tra báo lỗi.` : ""}
        </p>
        <div className="flex flex-wrap gap-3">
          <ActionButton action={buildVideo} fields={{ id }} variant="primary" pendingLabel="Đang xếp việc…">
            {video.provider === "manual" ? "Bắt đầu dựng thủ công" : "Dựng video"}
          </ActionButton>
          <ActionButton action={rewriteScript} fields={{ id }} confirm="Viết lại, bỏ kịch bản hiện tại">
            Viết lại kịch bản
          </ActionButton>
          <ActionButton action={reject} fields={{ id }} variant="danger" confirm="Bỏ video này?">
            Bỏ video
          </ActionButton>
        </div>
      </div>
    );
  }
  if (video.status === "generating") {
    return (
      <div className={box}>
        <p className="mb-1 font-medium">
          {withClip}/{scenes.length} cảnh đã có clip.
        </p>
        <p className="text-muted mb-3 text-sm">
          {video.provider === "manual"
            ? "Làm lần lượt từng cảnh bên dưới: chép prompt, tạo trên muse.ai, tải tệp về đây. Đủ clip thì app tự ghép."
            : waitingKeyframes
              ? "Xem các khung hình bên dưới. Ưng thì dựng clip; chưa ưng thì tạo lại hình của cảnh đó."
              : failed
                ? "Có cảnh dựng lỗi. Xem lý do ở cảnh đó rồi bấm dựng lại."
                : "Đang dựng. Mỗi cảnh thường mất vài phút; trang tự cập nhật."}
          {video.error ? ` ${video.error}` : ""}
        </p>
        <div className="flex flex-wrap gap-3">
          {waitingKeyframes ? (
            <ActionButton action={buildClips} fields={{ id }} variant="primary">
              Dựng clip cho {waitingKeyframes} cảnh
            </ActionButton>
          ) : null}
          {failed || video.error ? (
            <ActionButton action={buildVideo} fields={{ id }} variant="primary">
              Dựng lại phần còn thiếu
            </ActionButton>
          ) : null}
          <ActionButton action={reject} fields={{ id }} variant="danger" confirm="Bỏ video này?">
            Bỏ video
          </ActionButton>
        </div>
      </div>
    );
  }
  if (video.status === "approved") {
    return (
      <div className={box}>
        <p className="mb-3">
          Video đã duyệt lúc <Time at={video.approvedAt} />. Vào{" "}
          <Link href="/schedule" className="text-jade font-medium hover:underline">
            Lịch đăng
          </Link>{" "}
          để xếp vào khung giờ của page.
        </p>
        <ActionButton action={unapprove} fields={{ id }}>
          Bỏ duyệt để sửa
        </ActionButton>
      </div>
    );
  }
  if (post) {
    return (
      <div className={box}>
        <p>
          {video.status === "posted" ? "Đã đăng" : "Đã xếp lịch"} trên page “{post.pageName}” lúc <Time at={post.post.scheduledAt} />.{" "}
          {post.post.permalink ? (
            <a href={post.post.permalink} target="_blank" rel="noreferrer" className="text-jade font-medium hover:underline">
              Mở bài đăng
            </a>
          ) : (
            <Link href="/schedule" className="text-jade font-medium hover:underline">
              Xem trên lịch
            </Link>
          )}
        </p>
      </div>
    );
  }
  return null;
}

function Review({ detail }: { detail: VideoDetail }) {
  const { video, product, blockers } = detail;
  if (!video.finalPath) return null;
  const link = product.affiliateUrl ?? product.shopeeUrl;
  return (
    <Section title="Video hoàn chỉnh">
      <div className="grid gap-6 md:grid-cols-[15rem_1fr]">
        <Frame className="bg-black">
          <video src={mediaUrl(video.finalPath)!} controls preload="metadata" aria-label="Video hoàn chỉnh" className="h-full w-full" />
        </Frame>
        <div className="min-w-0 space-y-4">
          <p className="text-muted">
            Dài {video.durationSec?.toFixed(1)} giây, khổ dọc 1080×1920. Khoảng lặng ở cuối mỗi cảnh đã được cắt và âm lượng đã được cân.
          </p>
          {video.status === "qc" ? (
            blockers.length ? (
              <div>
                <p className="mb-2 font-medium">Chưa duyệt được vì:</p>
                <ul className="space-y-1.5">
                  {blockers.map((b) => (
                    <li key={b} className="bg-danger-soft text-danger rounded-md px-3 py-2">
                      {b}
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="border-marigold bg-marigold-soft rounded-lg border-2 p-4">
                <ActionForm action={approve} submit="Duyệt video" pendingLabel="Đang duyệt…">
                  <input type="hidden" name="id" value={video.id} />
                  <p className="font-medium">Video chỉ được đăng sau khi bạn duyệt.</p>
                  <label className="flex items-start gap-2">
                    <input type="checkbox" name="watched" className="mt-1" />
                    <span>Tôi đã xem hết video: hình đúng sản phẩm, lời nói đủ và không sai thông tin.</span>
                  </label>
                  <label className="flex items-start gap-2">
                    <input type="checkbox" name="linkChecked" className="mt-1" />
                    <span>
                      Link tiếp thị dẫn đúng tới sản phẩm này:{" "}
                      {link ? (
                        <a href={link} target="_blank" rel="noreferrer" className="text-jade font-medium break-all hover:underline">
                          {link}
                        </a>
                      ) : (
                        <span className="text-danger">sản phẩm chưa có link, thêm ở trang sản phẩm trước khi xếp lịch.</span>
                      )}
                    </span>
                  </label>
                </ActionForm>
              </div>
            )
          ) : null}
          {video.status === "qc" ? (
            <ActionButton action={reject} fields={{ id: video.id }} variant="danger" confirm="Bỏ video này?">
              Bỏ video
            </ActionButton>
          ) : null}
        </div>
      </div>
    </Section>
  );
}

async function Content({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const detail = Number.isInteger(id) ? await getVideo(id) : null;
  if (!detail) notFound();
  const { video, product, character, outfit, scenes, angleName } = detail;
  const status = videoStatusLabel[video.status];
  const locked = ["approved", "scheduled", "posted", "rejected"].includes(video.status);
  const busy = video.status === "generating" || (video.status === "draft" && scenes.length === 0 && !video.error) || scenes.some(working);

  return (
    <>
      {busy ? <AutoRefresh seconds={3} /> : null}
      <header className="mb-6">
        <p className="text-muted text-sm">
          <Link href="/videos" className="hover:underline">
            Video
          </Link>{" "}
          / #{video.id}
        </p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">{video.title || product.name}</h1>
        <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          <Badge tone={status.tone}>{status.label}</Badge>
          <Link href={`/products/${product.id}`} className="text-jade font-medium hover:underline">
            {product.name}
          </Link>
          <span className="text-muted text-sm">
            {[angleName, character ? `${character.name}${outfit ? `, ${outfit.name}` : ""}` : "không có nhân vật riêng", providerLabel[video.provider]].filter(Boolean).join(", ")}
          </span>
        </p>
      </header>

      <div className="mb-10">
        <NextStep detail={detail} />
      </div>

      <Review detail={detail} />

      {scenes.length ? (
        <Section title="Các cảnh">
          <ol className="space-y-4">
            {scenes.map((scene) => (
              <SceneRow key={scene.id} scene={scene} detail={detail} locked={locked} />
            ))}
          </ol>
        </Section>
      ) : null}

      {scenes.length && !["scheduled", "posted", "rejected"].includes(video.status) ? (
        <Section title="Bài đăng">
          <div className="border-line bg-surface rounded-lg border p-4">
            <ActionForm action={saveVideoText} submit="Lưu" variant="quiet">
              <input type="hidden" name="id" value={video.id} />
              <Field label="Tiêu đề">
                <input name="title" required maxLength={120} defaultValue={video.title} className={inputClass} />
              </Field>
              <Field label="Mô tả bài đăng" hint="Để trống thì dùng tiêu đề. App tự thêm dòng công bố link tiếp thị và hashtag của page khi xếp lịch.">
                <textarea name="caption" rows={3} maxLength={1500} defaultValue={video.caption} className={inputClass} />
              </Field>
              <label className="flex items-center gap-2">
                <input type="checkbox" name="aiLabel" defaultChecked={video.aiLabel} />
                Ghi rõ trong mô tả rằng hình ảnh được tạo bằng AI
              </label>
            </ActionForm>
          </div>
        </Section>
      ) : null}
    </>
  );
}

export default function VideoPage(props: PageProps<"/videos/[id]">) {
  return (
    <Suspense fallback={<Loading />}>
      <Content params={props.params} />
    </Suspense>
  );
}
