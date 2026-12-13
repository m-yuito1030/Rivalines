import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

// The game version comes only from package.json (shown on screen, checked against the server, and used for tags)
const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

export default defineConfig({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(version) },
  // Two pages: the game, and the watch page (no login)
  build: {
    target: 'es2022',
    // Never inline fonts as data: URLs, the content security policy (security-headers.conf) blocks them
    assetsInlineLimit: (file) => (/\.woff2?$/.test(file) ? false : undefined),
    rolldownOptions: { input: { main: 'index.html', watch: 'watch.html' } },
  },
  server: { proxy: { '/api': 'http://localhost:8191', '/ws': { target: 'ws://localhost:8191', ws: true } } },
  worker: { format: 'es' },
  test: { testTimeout: 30000 },
});
