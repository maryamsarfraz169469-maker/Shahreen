export default function manifest() {
  return {
    name: 'Happy Birthday, Shahreen!!',
    short_name: 'Shahreen',
    description: 'A drone show, made just for you.',
    start_url: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#07061a',
    theme_color: '#07061a',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    ],
  };
}
