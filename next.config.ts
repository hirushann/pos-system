import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ['@react-pdf/renderer'],
  experimental: {
    // Room for a 1 MB logo upload plus the form's own bytes
    serverActions: { bodySizeLimit: '2mb' },
  },
};

export default nextConfig;
