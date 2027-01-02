import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import { buildJson, makeBuildId } from './scripts/buildId';

// The game version comes only from package.json (shown on screen, checked against the server, and used for tags)
const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

/** Writes build.json next to the built page, so an open page can tell that a newer build is being served (K-app-shell.md 2.3) */
export const buildJsonPlugin = (build: string): Plugin => ({
  name: 'rivalines-build-json',
  apply: 'build',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'build.json', source: buildJson(build, version) });
  },
});

export default defineConfig(({ command }) => {
  // The development server does not compare (dev)
  const build = command === 'build' ? makeBuildId(version, process.env.BUILD_COMMIT) : 'dev';
  return {
    base: './',
    define: { __APP_VERSION__: JSON.stringify(version), __BUILD_ID__: JSON.stringify(build) },
    plugins: [buildJsonPlugin(build)],
    // Two pages: the game, and the watch page (no login)
    build: {
      target: 'es2022',
      // Never inline fonts as data: URLs, the content security policy (security-headers.conf) blocks them
      assetsInlineLimit: (file: string) => (/\.woff2?$/.test(file) ? false : undefined),
      rolldownOptions: { input: { main: 'index.html', watch: 'watch.html' } },
    },
    server: { proxy: { '/api': 'http://localhost:8191', '/ws': { target: 'ws://localhost:8191', ws: true } } },
    test: { testTimeout: 30000 },
  };
});
