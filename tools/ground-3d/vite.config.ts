import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Serves tools/ground-3d/bench.html from this checkout, and the save file named by SAV (a copy of a world, never the live one) at /world.sav
const root = fileURLToPath(new URL('../..', import.meta.url));
const { version } = JSON.parse(readFileSync(root + 'package.json', 'utf8')) as { version: string };
const sav = process.env.SAV ?? '/tmp/world.sav';

export default defineConfig({
  root,
  base: './',
  define: { __APP_VERSION__: JSON.stringify(version) },
  optimizeDeps: { entries: ['tools/ground-3d/bench.html'] },
  plugins: [
    {
      name: 'world-sav',
      configureServer(server) {
        server.middlewares.use('/world.sav', (_req, res) => res.end(readFileSync(sav)));
      },
    },
  ],
});
