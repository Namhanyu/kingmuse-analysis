import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { archiveProduct, removeProductImage } from "@/app/actions";
import { ActionButton } from "@/components/action";
import { Loading, PageHeader, Section } from "@/components/ui";
import { VideoCard } from "@/components/video-card";
import { getProduct, getSetupStatus, listAngles, listCharacters, listVideos, mediaUrl } from "@/server/queries";
import { ProductForm } from "../product-form";
import { NewVideosForm } from "./new-videos-form";

async function Content({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const product = Number.isInteger(id) ? await getProduct(id) : null;
  if (!product) notFound();
  const [angles, characters, videos, setup] = await Promise.all([listAngles(), listCharacters(), listVideos({ productId: id }), getSetupStatus()]);
  const used = new Set(videos.filter((v) => v.status !== "rejected").map((v) => v.angle));
  const who = characters.flatMap((c) => [
    ...c.outfits.map((o) => ({ value: `${c.id}:${o.id}`, label: `${c.name}, mặc ${o.name}` })),
    { value: String(c.id), label: c.outfits.length ? `${c.name}, trang phục gốc` : c.name },
  ]);

  return (
    <>
      <PageHeader title={product.name} />
      <div className="grid gap-x-10 lg:grid-cols-2">
        <Section title="Tạo video cho sản phẩm này" aside={<Link href="/angles" className="text-jade font-medium hover:underline">Thêm góc riêng</Link>}>
          <div className="border-line bg-surface rounded-lg border p-4">
            <NewVideosForm
              productId={product.id}
              angles={[...angles.builtIn, ...angles.custom].map((a) => ({ id: a.id, name: a.name, summary: a.summary, used: used.has(a.id) }))}
              characters={who}
              museReady={setup.useapi && setup.healthyMuseAccounts > 0}
              hasImages={product.images.length > 0}
            />
          </div>
        </Section>

        <Section title="Thông tin sản phẩm">
          {product.images.length ? (
            <ul className="mb-4 flex flex-wrap gap-3">
              {product.images.map((image) => (
                <li key={image} className="w-28">
                  <img src={mediaUrl(image)!} alt="Ảnh sản phẩm" className="border-line aspect-square w-full rounded-md border object-cover" />
                  <ActionButton action={removeProductImage} fields={{ id: product.id, image }} variant="danger" confirm="Gỡ ảnh?" label="Gỡ ảnh sản phẩm này">
                    Gỡ
                  </ActionButton>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="border-line bg-surface rounded-lg border p-4">
            <ProductForm product={product} />
          </div>
          <div className="mt-3">
            <ActionButton action={archiveProduct} fields={{ id: product.id }} variant="danger" confirm="Cất sản phẩm khỏi danh sách?">
              Cất sản phẩm này đi
            </ActionButton>
          </div>
        </Section>
      </div>

      <Section title={`Video của sản phẩm (${videos.length})`}>
        {videos.length === 0 ? (
          <p className="text-muted">Chưa có video nào.</p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {videos.map((v) => (
              <li key={v.id}>
                <VideoCard v={v} />
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}

export default function ProductPage(props: PageProps<"/products/[id]">) {
  return (
    <Suspense fallback={<Loading />}>
      <Content params={props.params} />
    </Suspense>
  );
}
