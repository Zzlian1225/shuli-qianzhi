import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import { createApp } from '../backend/lib/app.js';

// Keep local member records outside the directory served by Vite.
const dataDir = join(homedir(), '.shuli-qianzhi-demo');
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const adminEmail = 'owner@example.test';
const adminPassword = randomBytes(15).toString('base64url');
const api = createApp({
  dataDir, contentDir: process.cwd(), adminEmail, adminPassword,
  // Keep the demo independent from optional cloud services.
  disableExternalAi: true,
  sessionSecret: randomBytes(32).toString('hex'),
});
const runtime = JSON.stringify({
  useApi: true, apiBase: '', deployment: 'local',
  features: { sync: true, magicNotebookAi: false }, ai: { endpoint: '' },
});
const server = await createServer({
  server: { host: '127.0.0.1', port: 5174, strictPort: true, cors: false },
  plugins: [{
    name: 'shuli-local-api',
    configureServer(dev) {
      dev.middlewares.use((req, res, next) => {
        const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
        if (pathname === '/shuli-runtime-config.js') {
          res.writeHead(200, { 'Content-Type':'text/javascript', 'Cache-Control':'no-store' });
          return res.end('window.SHULI_SITE_CONFIG = ' + runtime + ';');
        }
        if (!pathname.startsWith('/api/')) return next();
        if (req.headers.origin && req.headers.origin !== 'http://127.0.0.1:5174') {
          res.writeHead(403);
          return res.end();
        }
        return api(req, res);
      });
    },
  }],
});
async function stop() {
  api.stopWorkbenchStreams();
  await server.close();
  await api.close();
}
try {
  await server.listen();
  server.printUrls();
  console.info('本地站长账号', adminEmail);
  console.info('本次启动的临时密码', adminPassword);
  console.info('仅限本机演示，请勿分享终端截图。重启后需要重新登录。');
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, stop);
} catch (error) {
  await stop();
  throw error;
}
