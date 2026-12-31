import type { NextConfig } from "next";

const config: NextConfig = {
  // A small self-contained build for the Docker image.
  output: "standalone",
  // Kept as a normal package, because scripts/admin.ts uses it too.
  serverExternalPackages: ["qrcode"],
  poweredByHeader: false,
  agentRules: false,
  experimental: { agentUpgrade: false },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          // Install links contain a secret key: never pass them on to other sites.
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
    ];
  },
};

export default config;
