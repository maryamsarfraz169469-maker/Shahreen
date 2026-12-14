import './globals.css';
import { headers } from 'next/headers';

const title = 'Happy Birthday, Shahreen!! 🎂';
const description = 'A drone show, made just for you. Tap to watch ✨';
const IMG = '/og-birthday.jpg'; // 1200x630, face card (new file name = WhatsApp cannot use an old cached preview)

// The link-preview image MUST be an absolute https:// URL or WhatsApp shows only the plain link.
// It is built from the address the page is opened on, so it is right on any Vercel / custom domain
// (no environment variable needed). NEXT_PUBLIC_SITE_URL can still override it.
export async function generateMetadata() {
  let site = process.env.NEXT_PUBLIC_SITE_URL;
  if (!site) {
    const h = await headers();
    const host = h.get('x-forwarded-host') || h.get('host') || 'localhost:3000';
    const proto = h.get('x-forwarded-proto') || (host.startsWith('localhost') ? 'http' : 'https');
    site = `${proto.split(',')[0]}://${host.split(',')[0]}`;
  }
  const abs = new URL(IMG, site).toString();
  const image = { url: abs, secureUrl: abs, width: 1200, height: 630, alt: 'Happy Birthday Shahreen - drone show', type: 'image/jpeg' };
  return {
    metadataBase: new URL(site),
    title,
    description,
    applicationName: 'Happy Birthday Shahreen',
    manifest: '/manifest.webmanifest',
    appleWebApp: { capable: true, title: 'Happy Birthday Shahreen', statusBarStyle: 'black-translucent' },
    openGraph: {
      title, description, type: 'website', siteName: 'Happy Birthday Shahreen', url: site, locale: 'en_US',
      images: [image],
    },
    twitter: { card: 'summary_large_image', title, description, images: [abs] },
    other: { image: abs },
  };
}

// favicon.ico, icon.png and apple-icon.png in /app are picked up by Next automatically (with a cache-busting hash).
export const viewport = { themeColor: '#07061a', width: 'device-width', initialScale: 1, viewportFit: 'cover' };

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <head>
        <link rel="preload" href="/face.jpg" as="image" />
      </head>
      <body>{children}</body>
    </html>
  );
}
