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
  // The app's address before it was called Vayl. API routes are left alone:
  // webhook senders and API clients do not all follow a redirect.
  async redirects() {
    return [{ source: "/:path((?!api/).*)", has: [{ type: "host", value: "citewise.evannawfal.com" }], destination: "https://tryvayl.com/:path", permanent: false }];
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
