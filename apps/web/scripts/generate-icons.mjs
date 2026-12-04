/**
 * Builds the in-app logo, the favicon and the installable-app (PWA) icons from the Joulewise logo
 * (scripts/assets/joulewise-logo.png, the joulewise.com favicon), recoloured to the portal's red.
 * Run from apps/web:
 *
 *   node scripts/generate-icons.mjs
 *
 * Uses `sharp`, which Next.js already installs. Re-run it whenever the logo or the colour changes.
 */
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const SOURCE = fileURLToPath(new URL('./assets/joulewise-logo.png', import.meta.url));
const at = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));

/** The brand colour (Tailwind `primary`, theme_color). The "JW" letters stay see-through. */
const BRAND = { r: 220, g: 38, b: 38 }; // #DC2626
const CLEAR = { r: 0, g: 0, b: 0, alpha: 0 };
const WHITE = { r: 255, g: 255, b: 255, alpha: 1 };

/** The logo's shape (its alpha channel) filled with the brand colour. */
async function redLogo() {
  const { width, height } = await sharp(SOURCE).metadata();
  const shape = await sharp(SOURCE).ensureAlpha().extractChannel(3).toBuffer();
  return sharp({ create: { width, height, channels: 3, background: BRAND } })
    .joinChannel(shape)
    .png()
    .toBuffer();
}

const LOGO = await redLogo();

/** The logo centred on a square canvas, at `scale` of its side. */
async function icon(path, size, { background, scale }) {
  const side = Math.round(size * scale);
  const logo = await sharp(LOGO)
    .resize(side, side, { fit: 'contain', background: CLEAR })
    .toBuffer();
  await sharp({ create: { width: size, height: size, channels: 4, background } })
    .composite([{ input: logo, gravity: 'center' }])
    .png()
    .toFile(at(path));
  console.log(`wrote ${path} (${size}x${size})`);
}

// Android status-bar icon for push notifications: a white silhouette (Android uses only the shape).
{
  const { width, height } = await sharp(SOURCE).metadata();
  const shape = await sharp(SOURCE).ensureAlpha().extractChannel(3).toBuffer();
  const white = await sharp({ create: { width, height, channels: 3, background: '#ffffff' } })
    .joinChannel(shape)
    .png()
    .toBuffer();
  const side = 84;
  const mark = await sharp(white)
    .resize(side, side, { fit: 'contain', background: CLEAR })
    .toBuffer();
  await sharp({ create: { width: 96, height: 96, channels: 4, background: CLEAR } })
    .composite([{ input: mark, gravity: 'center' }])
    .png()
    .toFile(at('public/badge-96.png'));
  console.log('wrote public/badge-96.png (96x96)');
}

// In-app logo (sidebar, top bar, login page): shown at 32-40px, sharp on 3x screens.
await icon('public/logo.png', 128, { background: CLEAR, scale: 1 });
// Browser tab favicon (Next.js serves app/icon.png and adds the <link> itself).
await icon('src/app/icon.png', 512, { background: CLEAR, scale: 1 });
// Manifest icons, "any" purpose: transparent, edge to edge.
await icon('public/icon-192.png', 192, { background: CLEAR, scale: 0.94 });
await icon('public/icon-512.png', 512, { background: CLEAR, scale: 0.94 });
// Maskable: Android crops it to a circle or squircle, so the logo stays inside the central
// safe zone (a circle of 80% of the side) on an opaque background.
await icon('public/icon-maskable-512.png', 512, { background: WHITE, scale: 0.62 });
// iPhone / iPad home screen: iOS fills transparency with black, so these are opaque.
// app/apple-icon.png gets the <link rel="apple-touch-icon"> tag; the copy in public/ answers
// the /apple-touch-icon.png path that iOS also tries on its own.
await icon('src/app/apple-icon.png', 180, { background: WHITE, scale: 0.8 });
await icon('public/apple-touch-icon.png', 180, { background: WHITE, scale: 0.8 });
