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
  // `next dev` only: let phones and tablets on the office / home Wi-Fi open the dev server by IP
  // (http://192.168.x.x:5173). Without it the page loads but the app never starts there.
  // No effect on production builds.
  allowedDevOrigins: ['192.168.*.*', '10.*.*.*'],
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${API_URL}/api/:path*` }];
  },
  // The push service worker: always fetched fresh (an update reaches phones at once), and it may
  // load nothing but itself.
  async headers() {
    return [
      {
        source: '/sw.js',
        headers: [
          { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Content-Security-Policy', value: "default-src 'self'; script-src 'self'" },
        ],
      },
    ];
  },
};

export default nextConfig;
