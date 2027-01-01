import type { NextConfig } from 'next';
import { buildSecurityHeaders } from './src/lib/security/headers';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  allowedDevOrigins: ['127.0.0.1'],
  serverExternalPackages: ['pdfkit'],
  async headers() {
    return [{ source: '/(.*)', headers: buildSecurityHeaders(process.env) }];
  },
};

export default nextConfig;
