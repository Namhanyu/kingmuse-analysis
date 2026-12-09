import Link from "next/link";
import { Suspense } from "react";
import { AutoRefresh } from "@/components/auto-refresh";
import { Empty, Loading, PageHeader, Section } from "@/components/ui";
import { VideoCard } from "@/components/video-card";
import { listVideos, type VideoRow } from "@/server/queries";

const groups: { title: string; statuses: VideoRow["status"][]; empty?: string }[] = [
  { title: "Chờ duyệt", statuses: ["qc"] },
  { title: "Đang làm", statuses: ["draft", "generating"] },
  { title: "Đã duyệt, chờ xếp lịch", statuses: ["approved"] },
  { title: "Đã lên lịch và đã đăng", statuses: ["scheduled", "posted"] },
  { title: "Đã bỏ", statuses: ["rejected"] },
];

async function Videos({ searchParams }: { searchParams: Promise<{ product?: string | string[] }> }) {
  const productId = Number((await searchParams).product) || undefined;
  const rows = await listVideos({ productId });
  if (rows.length === 0) {
    return (
      <Empty>
        Chưa có video nào. Vào{" "}
        <Link href="/products" className="text-jade font-medium hover:underline">
          Sản phẩm
        </Link>
        , chọn một sản phẩm rồi tạo video.
      </Empty>
    );
  }
  const busy = rows.some((v) => v.status === "generating" || (v.status === "draft" && v.sceneCount === 0 && !v.error));
  return (
    <>
      {busy ? <AutoRefresh seconds={4} /> : null}
      {productId ? (
        <p className="mb-6">
          Đang xem video của một sản phẩm.{" "}
          <Link href="/videos" className="text-jade font-medium hover:underline">
            Xem tất cả
          </Link>
        </p>
      ) : null}
      {groups.map((g) => {
        const list = rows.filter((v) => g.statuses.includes(v.status));
        if (list.length === 0) return null;
        return (
          <Section key={g.title} title={`${g.title} (${list.length})`}>
            <ul className="grid gap-3 sm:grid-cols-2">
              {list.map((v) => (
                <li key={v.id}>
                  <VideoCard v={v} />
                </li>
              ))}
            </ul>
          </Section>
        );
      })}
    </>
  );
}

export default function VideosPage(props: PageProps<"/videos">) {
  return (
    <>
      <PageHeader title="Video" lead="Mọi video đi qua cùng một đường: kịch bản, dựng cảnh, kiểm tra lời, ghép, rồi chờ bạn duyệt." />
      <Suspense fallback={<Loading />}>
        <Videos searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
