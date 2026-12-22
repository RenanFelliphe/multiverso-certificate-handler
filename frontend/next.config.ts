import type { NextConfig } from "next";

// Address of the certificates API (backend/). Every /api/* request from
// the browser is forwarded there, so the front and the API share one
// origin (no CORS) both locally and once hosted.
const API_URL = process.env.API_URL ?? "http://localhost:4000";

const nextConfig: NextConfig = {
  reactCompiler: true,
  // Bottom-left (the default) sits on top of the sidebar.
  devIndicators: { position: "bottom-right" },
  // Shared workspace packages (packages/*), compiled to ESM.
  transpilePackages: ["@certificados/page-planner", "@certificados/template-engine"],
  experimental: {
    // Splitting a large signed PDF can take a while; don't cut it off.
    proxyTimeout: 5 * 60 * 1000,
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_URL}/api/:path*` }];
  },
};

export default nextConfig;
