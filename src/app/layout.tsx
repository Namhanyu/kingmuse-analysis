import type { Metadata } from "next";
import { Be_Vietnam_Pro } from "next/font/google";
import { Suspense } from "react";
import { Sidebar, SidebarView } from "@/components/sidebar";
import "./globals.css";

const beVietnam = Be_Vietnam_Pro({
  variable: "--font-be-vietnam",
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600", "700"],
});

export const metadata: Metadata = {
  title: "Aff Studio",
  description: "Dựng video tiếp thị liên kết, lên lịch đăng và theo dõi hoa hồng.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="vi" className={`${beVietnam.variable} h-full antialiased`}>
      <body className="min-h-full md:flex">
        <Suspense fallback={<SidebarView pathname={null} />}>
          <Sidebar />
        </Suspense>
        <main className="min-w-0 flex-1 px-5 py-6 md:px-10 md:py-8">
          <div className="max-w-5xl">{children}</div>
        </main>
      </body>
    </html>
  );
}
