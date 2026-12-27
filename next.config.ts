import type { NextConfig } from "next";

const desktopBuild = process.env.MAGIC_CUE_STANDALONE === "1";

const nextConfig: NextConfig = {
  experimental: {
    agentUpgrade: "security",
  },
  outputFileTracingExcludes: {
    "*": [
      "desktop/**",
      "desktop/dist/**",
      ".next-standalone/standalone/**",
      ".next-standalone/cache/**",
      "**/*.test.ts",
    ],
  },
  ...(desktopBuild
    ? {
        output: "standalone" as const,
        distDir: ".next-standalone",
      }
    : {}),
};

export default nextConfig;
