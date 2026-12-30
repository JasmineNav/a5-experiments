import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { lanAddresses } from '../../scripts/network.mjs';

const root = join(import.meta.dirname, '..');
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const port = Number(process.env.PORT ?? pkg.a5.launcher.port);
const require = createRequire(import.meta.url);
const web = join(root, 'public');
const demo = join(root, 'content', 'demo');
const assets = new Map<string, [string, string]>([
  ...['/', '/admin', '/ipad'].map((url): [string, [string, string]] => [url, [join(web, 'admin.html'), 'text/html; charset=utf-8']]),
  ...['app.js', 'bank.js', 'session.js', 'storage.js', 'subtraction.js', 'media.js'].map((name): [string, [string, string]] => [`/r9/${name}`, [join(web, name), 'text/javascript; charset=utf-8']]),
  ['/sw.js', [join(web, 'sw.js'), 'text/javascript; charset=utf-8']],
  ...['icon-192.png', 'icon-512.png'].map((name): [string, [string, string]] => [`/${name}`, [join(web, name), 'image/png']]),
  ['/r9/admin.css', [join(web, 'admin.css'), 'text/css; charset=utf-8']],
  ['/manifest.webmanifest', [join(web, 'manifest.webmanifest'), 'application/manifest+json; charset=utf-8']],
  ['/demo/bank.json', [join(demo, 'bank.json'), 'application/json; charset=utf-8']],
  ['/vendor/fflate.js', [join(dirname(require.resolve('fflate/package.json')), 'esm', 'browser.js'), 'text/javascript; charset=utf-8']],
]);
const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
  res.setHeader('Cache-Control', 'no-cache');
  const path = req.url?.split('?')[0] ?? '';
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  if (path === '/ipad.html' || path === '/ipad/') {
    res.writeHead(307, { Location: '/ipad' }).end();
    return;
  }
  if (path === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(req.method === 'HEAD' ? undefined : JSON.stringify({ ok: true, experiment_id: pkg.name }));
    return;
  }
  const audio = /^\/demo\/audio\/(M(?:0[1-9]|1[0-5])\.wav)$/.exec(path);
  const archive = /^\/subtraction\/(MH-SUB-0[1-5]\.zip)$/.exec(path);
  const asset = assets.get(path)
    ?? (audio ? [join(demo, 'audio', audio[1]), 'audio/wav'] : null)
    ?? (archive ? [join(root, 'content', 'subtraction', archive[1]), 'application/zip'] : null);
  if (!asset) { res.writeHead(404).end(); return; }
  try {
    const data = await readFile(asset[0]);
    res.writeHead(200, { 'Content-Type': asset[1], 'Content-Length': data.length }).end(req.method === 'HEAD' ? undefined : data);
  } catch (error) {
    console.error('无法读取语音计算程序资源：', error);
    res.writeHead(500).end();
  }
});
let closing = false;
function shutdown() {
  if (closing) return;
  closing = true;
  server.close(error => {
    if (error) { console.error(error); process.exitCode = 1; }
    if (process.connected) process.disconnect?.();
  });
}
process.on('message', message => {
  if (message && typeof message === 'object' && 'type' in message && message.type === 'a5:shutdown') shutdown();
});
process.on('disconnect', shutdown);
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
server.listen(port, '0.0.0.0', () => {
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  console.log(`语音计算控制台：http://127.0.0.1:${actualPort}/admin`);
  for (const item of lanAddresses(actualPort)) console.log(`手机同一局域网入口：${item.base_url}/admin（${item.name}）`);
});
