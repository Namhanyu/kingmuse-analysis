import { saveProduct } from "@/app/actions";
import { ActionForm } from "@/components/action";
import { Field, inputClass } from "@/components/ui";

type Product = { id: number; name: string; facts: string; shopeeUrl: string | null; affiliateUrl: string | null; commentImageUrl: string | null; priceMin: number | null };

export function ProductForm({ product }: { product?: Product }) {
  return (
    <ActionForm action={saveProduct} submit={product ? "Lưu sản phẩm" : "Thêm sản phẩm"}>
      {product ? <input type="hidden" name="id" value={product.id} /> : null}
      <Field label="Tên sản phẩm">
        <input name="name" required maxLength={200} defaultValue={product?.name} placeholder="Ví dụ: Bếp nướng điện không khói 1500W" className={inputClass} />
      </Field>
      <Field
        label="Thông tin sản phẩm"
        hint="Chép từ trang sản phẩm: công dụng, thông số, chất liệu, bảo hành. Kịch bản chỉ được nói những gì có ở đây, và mọi con số trong lời thoại phải có trong phần này."
      >
        <textarea name="facts" rows={6} maxLength={6000} defaultValue={product?.facts} className={inputClass} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Giá bán (đồng)" hint="Để trống nếu không muốn video nhắc giá.">
          <input name="price" inputMode="numeric" defaultValue={product?.priceMin ?? ""} placeholder="459000" className={inputClass} />
        </Field>
        <Field label="Link sản phẩm trên Shopee" hint="Dùng để tạo link riêng cho từng bài khi có Shopee Open API.">
          <input name="shopeeUrl" type="url" defaultValue={product?.shopeeUrl ?? ""} placeholder="https://shopee.vn/…" className={inputClass} />
        </Field>
        <Field label="Link tiếp thị" hint="Link rút gọn lấy từ trang Shopee Affiliate. Đây là link sẽ nằm trong bình luận.">
          <input name="affiliateUrl" type="url" defaultValue={product?.affiliateUrl ?? ""} placeholder="https://s.shopee.vn/…" className={inputClass} />
        </Field>
        <Field label="Link ảnh sản phẩm cho bình luận" hint="Tuỳ chọn. Ảnh công khai (https) đính kèm bình luận chứa link.">
          <input name="commentImageUrl" type="url" defaultValue={product?.commentImageUrl ?? ""} className={inputClass} />
        </Field>
      </div>
      <Field label={product ? "Thêm ảnh sản phẩm" : "Ảnh sản phẩm"} hint="Một đến hai ảnh rõ, nền gọn. AI dựng hình theo đúng ảnh này. JPG, PNG hoặc WebP, tối đa 12 MB mỗi ảnh.">
        <input name="images" type="file" multiple accept="image/jpeg,image/png,image/webp" className="block" />
      </Field>
    </ActionForm>
  );
}
