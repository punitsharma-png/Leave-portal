import type { NextConfig } from 'next';

/**
 * The browser talks to /api on the web origin; Next proxies it to NestJS. Auth cookies stay
 * same-origin (no cross-site cookies, no CORS credentials). API_URL is the NestJS base URL; rewrites
 * are resolved at build time, so set it when running `next build` (it defaults to localhost:4000, as in .env.example).
 */
const API_URL = (process.env.API_URL?.trim() || 'http://localhost:4000').replace(/\/+$/, '');

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${API_URL}/api/:path*` }];
  },
};

export default nextConfig;
