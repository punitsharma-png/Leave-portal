import type { NextConfig } from 'next';

/**
 * The browser talks to /api on the web origin; Next proxies it to NestJS. Auth cookies stay
 * same-origin (no cross-site cookies, no CORS credentials). API_URL is the NestJS base URL; rewrites
 * are resolved at build time, so set it when running `next build` (it defaults to localhost:4000, as in .env.example).
 */
<<<<<<< HEAD
const API_URL = process.env.API_URL ?? 'http://localhost:4000';
=======
const API_URL = (process.env.API_URL?.trim() || 'http://localhost:3000').replace(/\/+$/, '');
>>>>>>> c092017053d010fabc85977f4430a9c88a0cc1c8

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${API_URL}/api/:path*` }];
  },
};

export default nextConfig;
