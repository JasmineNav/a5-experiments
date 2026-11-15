import { mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { Pilot3SlStore } from './store.ts';
import { createPilot3SlApp } from './app.ts';
import { loadContent } from './content.ts';

/** A5 pilot 3（3）SL 入口：默认本机 5177；独立数据目录 runtime/pilot3-sl-1115；不连接眼镜、不发消息。 */
const port = Number(process.env.PORT ?? 5177);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT必须是1—65535的整数。');
const content = loadContent();
const runtime = resolve(process.env.A5_PILOT3_SL_RUNTIME_DIR ?? join(import.meta.dirname, '../../runtime/pilot3-sl-1115'));
await mkdir(runtime, { recursive: true });
const store = new Pilot3SlStore(join(runtime, 'pilot3sl.sqlite'), content);
const server = createPilot3SlApp(store);
const ticker = setInterval(() => store.tick(), 1000); ticker.unref();
let stopping = false;
function shutdown() {
  if (stopping) return; stopping = true; clearInterval(ticker);
  server.closeIdleConnections();
  server.close(() => { void store.close().finally(() => { if (process.connected) process.disconnect?.(); }); });
}
server.on('error', error => { console.error('pilot3 SL 启动失败：', error.message); clearInterval(ticker); void store.close(); process.exitCode = 1; });
server.listen(port, '127.0.0.1', () => {
  console.log(`A5 pilot 3（3）SL：http://127.0.0.1:${port}/admin`);
  console.log(`独立数据库：${join(runtime, 'pilot3sl.sqlite')}；材料版本 ${content.material_version}`);
  console.log('本 pilot 不连接眼镜、不发消息；只记录 T0/T1/T2 候选时刻。');
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, shutdown);
process.on('message', message => { if (typeof message === 'object' && message !== null && 'type' in message && message.type === 'a5:shutdown') shutdown(); });
if (process.connected) process.on('disconnect', shutdown);
