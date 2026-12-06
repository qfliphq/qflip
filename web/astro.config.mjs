import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

export default defineConfig({
  site: 'https://qflip.xyz',
  integrations: [sitemap({ filter: (p) => !p.includes('/card-art') })],
  prefetch: { prefetchAll: true, defaultStrategy: 'hover' },
  build: { inlineStylesheets: 'auto' },
  vite: { server: { proxy: { '/api': 'http://127.0.0.1:4393' } }, preview: { proxy: { '/api': 'http://127.0.0.1:4393' } } },
});
