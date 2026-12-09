import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Không in tham số của server action ra console: chúng có thể chứa token page.
  logging: { serverFunctions: false },
  experimental: {
    // Ảnh sản phẩm/nhân vật và clip tải lên ở chế độ thủ công đi qua server action.
    serverActions: { bodySizeLimit: "96mb" },
    proxyClientMaxBodySize: "96mb",
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
