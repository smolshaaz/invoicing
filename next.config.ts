import type { NextConfig } from "next";

const isStaticExport = process.env.STATIC_EXPORT === "true";
const basePath = process.env.NEXT_PUBLIC_BASE_PATH?.trim() || "";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  ...(isStaticExport
    ? {
        output: "export",
        ...(basePath ? { basePath } : {}),
        trailingSlash: true,
        images: { unoptimized: true },
      }
    : {
        outputFileTracingRoot: process.cwd(),
        outputFileTracingIncludes: {
          "/api/documents/pdf": ["./lib/fonts/**/*"],
        },
        serverExternalPackages: ["better-sqlite3", "libsql"],
        async headers() {
          return [
            {
              source: "/(.*)",
              headers: [
                { key: "X-Content-Type-Options", value: "nosniff" },
                { key: "X-Frame-Options", value: "DENY" },
                {
                  key: "Referrer-Policy",
                  value: "strict-origin-when-cross-origin",
                },
                {
                  key: "Permissions-Policy",
                  value: "camera=(), microphone=(), geolocation=()",
                },
              ],
            },
          ];
        },
      }),
};

export default nextConfig;
