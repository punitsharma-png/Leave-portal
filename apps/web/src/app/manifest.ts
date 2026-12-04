import type { MetadataRoute } from 'next';

/**
 * Web app manifest (served at /manifest.webmanifest): makes the portal installable on Android,
 * iPhone, iPad and desktop. No service worker: nothing is cached offline, because the app shows
 * private data. Icons come from scripts/generate-icons.mjs.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Leave Portal',
    short_name: 'Leave Portal',
    description: 'Apply for leave or work from home, approve requests and check in.',
    // Signed-out users are sent on to the login page by the proxy.
    start_url: '/dashboard',
    scope: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#DC2626',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
