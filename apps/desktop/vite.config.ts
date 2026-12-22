import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Connect, type Plugin } from 'vite';

/**
 * Dev only: lets the UI find radomed when it runs in a plain browser (pnpm dev:web).
 * Inside Tauri the webview asks the Rust side (`daemon_info`) instead.
 */
function daemonInfo(): Plugin {
  const serve = (server: { middlewares: Connect.Server }) => {
    server.middlewares.use('/__radome/daemon', (_req, res) => {
      const home = process.env['RADOME_HOME'] ?? join(homedir(), '.radome');
      try {
        const info = JSON.parse(readFileSync(join(home, 'daemon.json'), 'utf8')) as {
          port: number;
          token: string;
        };
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ port: info.port, token: info.token }));
      } catch {
        res.statusCode = 503;
        res.end('radomed no está en marcha');
      }
    });
  };
  return {
    name: 'radome-daemon-info',
    apply: 'serve',
    configureServer: serve,
    configurePreviewServer: serve,
  };
}

/** The installed app's content security policy, for `vite preview` (the E2E tests run under it). */
const csp = (
  JSON.parse(readFileSync(new URL('./src-tauri/tauri.conf.json', import.meta.url), 'utf8')) as {
    app: { security: { csp: string } };
  }
).app.security.csp;

export default defineConfig({
  plugins: [react(), daemonInfo()],
  clearScreen: false,
  // The E2E tests run their own Vite next to `pnpm dev`: each keeps its own dependency cache.
  ...(process.env['RADOME_VITE_CACHE'] ? { cacheDir: process.env['RADOME_VITE_CACHE'] } : {}),
  server: { port: 1420, strictPort: true, host: '127.0.0.1', watch: { ignored: ['**/src-tauri/**'] } },
  preview: { host: '127.0.0.1', strictPort: true, headers: { 'Content-Security-Policy': csp } },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: { target: 'es2022', sourcemap: true },
});
