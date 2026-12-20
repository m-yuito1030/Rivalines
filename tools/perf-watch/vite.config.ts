import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Serves the client from this checkout and forwards the API and WebSocket to a running world (default: the public main world), for tools/perf-watch/run.cjs
const root = fileURLToPath(new URL('../..', import.meta.url));
const { version } = JSON.parse(readFileSync(root + 'package.json', 'utf8')) as { version: string };
const target = process.env.PERF_TARGET ?? 'https://rivalines.com';
const prefix = process.env.PERF_PREFIX ?? '/live';

export default defineConfig({
  root,
  base: './',
  define: { __APP_VERSION__: JSON.stringify(version) },
  server: {
    proxy: {
      '/api': { target, changeOrigin: true, rewrite: (p) => prefix + p },
      '/ws': { target: target.replace(/^http/, 'ws'), ws: true, changeOrigin: true, rewrite: (p) => prefix + p },
    },
  },
});
