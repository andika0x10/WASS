import { defineConfig } from 'wxt';

export default defineConfig({
  manifest: ({ browser }) => ({
    name: 'Sound Sticker for WA Web',
    short_name: 'Sound Sticker',
    description:
      'Buat dan kirim stiker bersuara (statis & animasi) langsung di WhatsApp Web tanpa bot.',
    permissions: ['storage'],
    host_permissions: ['https://web.whatsapp.com/*'],
    ...(browser === 'firefox'
      ? {
          browser_specific_settings: {
            gecko: {
              id: 'sound-sticker-wa@andika.dev',
              strict_min_version: '128.0',
              data_collection_permissions: {
                required: ['none'],
              },
            },
          },
        }
      : {}),
  }),
});
