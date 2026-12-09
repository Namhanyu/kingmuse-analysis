import Link from "next/link";
import { Suspense } from "react";
import { Empty, Loading, PageHeader, Section } from "@/components/ui";
import { listProducts, mediaUrl } from "@/server/queries";
import { ProductForm } from "./product-form";

async function Products() {
  const rows = await listProducts();
  if (rows.length === 0) return <Empty>Chưa có sản phẩm nào. Thêm sản phẩm đầu tiên ở form bên dưới.</Empty>;
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {rows.map((p) => (
        <li key={p.id}>
          <Link href={`/products/${p.id}`} className="border-line bg-surface hover:border-jade flex gap-3 rounded-lg border p-3">
            <div className="bg-paper h-20 w-20 shrink-0 overflow-hidden rounded-md">
              {p.images[0] ? <img src={mediaUrl(p.images[0])!} alt="" className="h-full w-full object-cover" /> : null}
            </div>
            <div className="min-w-0">
              <p className="line-clamp-2 leading-snug font-semibold">{p.name}</p>
              <p className="text-muted mt-1 text-sm">
                {p.videoCount} video
                {p.affiliateUrl || p.shopeeUrl ? "" : ", chưa có link tiếp thị"}
                {p.images.length ? "" : ", chưa có ảnh"}
              </p>
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default function ProductsPage() {
  return (
    <>
      <PageHeader title="Sản phẩm" lead="Mỗi sản phẩm là nguồn dữ kiện cho kịch bản và nguồn ảnh cho hình dựng. Thông tin càng đúng, video càng ít phải sửa." />
      <Section title="Danh sách">
        <Suspense fallback={<Loading />}>
          <Products />
        </Suspense>
      </Section>
      <Section title="Thêm sản phẩm">
        <div className="border-line bg-surface rounded-lg border p-4">
          <ProductForm />
        </div>
      </Section>
    </>
  );
}
