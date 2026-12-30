import { mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { Pilot4MhStore } from './store.ts';
import { createPilot4MhApp, lanUrls } from './app.ts';
import { knownVersions, loadContent, loadSite } from './content.ts';

/**
 * A5 pilot4（2）MH01 入口：默认端口 5178，监听地址 HOST（默认 0.0.0.0，平板可经局域网访问；只在本机用可设 HOST=127.0.0.1）。
 * 独立数据目录 runtime/pilot4-mh-1115；不连接眼镜、不发信息。按用户的局域网规则不加登录或配对。
 */
const port = Number(process.env.PORT ?? 5178);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT必须是0—65535的整数。');
const host = process.env.HOST ?? '0.0.0.0';
const content = loadContent(), site = loadSite();
// 优先 A5_PILOT4_MH_RUNTIME_DIR；启动器传入的 A5_RUNTIME_DIR（f5-mh-pilot/runtime）下用子目录；默认同一位置
const runtime = resolve(process.env.A5_PILOT4_MH_RUNTIME_DIR ?? join(process.env.A5_RUNTIME_DIR ?? join(import.meta.dirname, '../runtime'), 'pilot4-mh-1115'));
await mkdir(runtime, { recursive: true });
const store = new Pilot4MhStore(join(runtime, 'pilot4mh.sqlite'), knownVersions(content));
const server = createPilot4MhApp(store, content, site, { port: () => { const a = server.address(); return typeof a === 'object' && a ? a.port : port; }, host });
let stopping = false;
function shutdown() {
  if (stopping) return; stopping = true;
  server.closeIdleConnections();
  server.close(() => { store.close(); if (process.connected) process.disconnect?.(); });
}
server.on('error', error => { console.error('pilot4 MH 启动失败：', error.message); store.close(); process.exitCode = 1; });
server.listen(port, host, () => {
  const actual = (server.address() as { port: number }).port;
  console.log(`A5 pilot4（2）MH01：本机操作台 http://127.0.0.1:${actual}/   后台 http://127.0.0.1:${actual}/admin`);
  if (host !== '127.0.0.1' && host !== 'localhost') for (const item of lanUrls(actual)) console.log(`平板（${item.name}）：${item.url}`);
  console.log(`监听 ${host}:${actual}；独立数据库：${join(runtime, 'pilot4mh.sqlite')}；材料 ${content.material_version}；现场位置 ${site.site_version}${site.measured ? '' : '（尚未现场测量）'}`);
  console.log('本 pilot 不连接眼镜、不发信息；只记录 T0/T1/T2 候选时刻。');
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, shutdown);
process.on('message', message => { if (typeof message === 'object' && message !== null && 'type' in message && message.type === 'a5:shutdown') shutdown(); });
if (process.connected) process.on('disconnect', shutdown);
