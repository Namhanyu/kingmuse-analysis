"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const items = [
  { href: "/", label: "Tổng quan" },
  { href: "/products", label: "Sản phẩm" },
  { href: "/characters", label: "Nhân vật" },
  { href: "/angles", label: "Góc nội dung" },
  { href: "/videos", label: "Video" },
  { href: "/schedule", label: "Lịch đăng" },
  { href: "/activity", label: "Hoạt động" },
  { href: "/settings", label: "Cài đặt" },
];

/** Thanh điều hướng. `pathname` null khi chưa biết đang ở trang nào (lúc dựng sẵn khung trang). */
export function SidebarView({ pathname }: { pathname: string | null }) {
  return (
    <aside className="border-line bg-surface shrink-0 border-b md:min-h-screen md:w-52 md:border-r md:border-b-0">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4 md:block md:py-6">
        <p className="text-jade text-lg font-bold tracking-tight">Aff Studio</p>
        <nav aria-label="Điều hướng chính" className="flex flex-wrap gap-1 md:mt-6 md:flex-col">
          {items.map((item) => {
            const active = pathname !== null && (item.href === "/" ? pathname === "/" : pathname.startsWith(item.href));
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`rounded-md px-3 py-1.5 font-medium ${
                  active ? "bg-jade-soft text-jade" : "text-muted hover:text-ink"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
      </div>
    </aside>
  );
}

export function Sidebar() {
  return <SidebarView pathname={usePathname()} />;
}
