import { createServer } from 'node:http';
import { open, readdir } from 'node:fs/promises';

const fonts = '../../../vendor/glasses-display/android/app/src/main/res/font/';
const assets = new Map([
  ['/', ['./index.html', 'text/html; charset=utf-8']],
  ['/preview.js', ['./preview.js', 'text/javascript; charset=utf-8']],
  ['/swipe.js', ['./swipe.js', 'text/javascript; charset=utf-8']],
  ['/preview.css', ['./preview.css', 'text/css; charset=utf-8']],
  ['/regular.ttf', [`${fonts}picosanssc_regular.ttf`, 'font/ttf']],
  ['/bold.ttf', [`${fonts}picosanssc_bold.ttf`, 'font/ttf']],
]);

const importDirectory = '../../../.a5-local/card-preview/';
const importedCards = [];
try {
  const files = await readdir(new URL(importDirectory, import.meta.url), { withFileTypes: true });
  const imageNames = files.filter(file => file.isFile() && /\.png$/iu.test(file.name)).map(file => file.name).sort();
  for (const name of imageNames) {
    const url = `/images/${encodeURIComponent(name)}`;
    assets.set(url, [`${importDirectory}${encodeURIComponent(name)}`, 'image/png']);
    importedCards.push({ name: name.slice(0, -4), url });
  }
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const server = createServer(async (request, response) => {
  if (request.method !== 'GET') {
    response.writeHead(405, { Allow: 'GET' }).end();
    return;
  }
  if (request.url === '/imported-cards.json') {
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(importedCards));
    return;
  }
  const asset = assets.get(request.url);
  if (!asset) {
    response.writeHead(404).end();
    return;
  }
  const [path, type] = asset;
  try {
    const file = await open(new URL(path, import.meta.url), 'r');
    const stream = file.createReadStream();
    response.writeHead(200, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff' });
    stream.on('error', () => response.destroy());
    response.on('close', () => stream.destroy());
    stream.pipe(response);
  } catch {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('预览资源缺失，请检查仓库和显示端子模块。');
  }
});

server.listen(Number(process.env.A5_CARD_PREVIEW_PORT ?? 5180), '127.0.0.1', () => {
  console.log(`眼镜卡片模拟台 http://127.0.0.1:${server.address().port}`);
});
