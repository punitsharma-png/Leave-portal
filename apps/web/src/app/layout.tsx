import '@fontsource-variable/inter';
import './globals.css';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { Providers } from './providers';

export const metadata: Metadata = {
  title: 'Leave & WFH Portal',
  description: 'Apply for leave or work from home, approve requests, and see who is in office.',
  applicationName: 'Leave Portal',
  // Installed to the home screen on iPhone / iPad: full screen, with this name under the icon.
  appleWebApp: { capable: true, title: 'Leave Portal', statusBarStyle: 'default' },
  // Icons are files, so Next adds the tags: app/icon.png (browser tab) and app/apple-icon.png
  // (iPhone / iPad home screen). Setting `icons` here would replace those tags.
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#DC2626',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
