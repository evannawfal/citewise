import type { NextConfig } from "next";

// Every page in this app is per-workspace and request-time, so we use the
// standard dynamic rendering model rather than Cache Components.
const nextConfig: NextConfig = {
  cacheComponents: false,
  serverExternalPackages: ["@electric-sql/pglite", "pg"],
  // OAuth discovery documents for MCP clients live under /.well-known
  async rewrites() {
    return [{ source: "/.well-known/:path*", destination: "/api/well-known/:path*" }];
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
