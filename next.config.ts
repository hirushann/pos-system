import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ['@react-pdf/renderer'],
  // A separate build folder (e.g. a test build) can be chosen without touching the dev server's .next
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  experimental: {
    // Room for a 1 MB logo upload plus the form's own bytes
    serverActions: { bodySizeLimit: '2mb' },
  },
  async headers() {
    return [
      {
        // The offline till's service worker must always be fetched fresh so updates reach the counter
        source: '/sw.js',
        headers: [
          { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
    ];
  },
};

export default nextConfig;
