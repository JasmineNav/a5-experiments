import { mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { SharedGlassesAdapter } from '@a5/glasses/adapters/shared-glasses.ts';
import { MockGlassesAdapter } from '@a5/glasses/adapters/mock-glasses.ts';
import type { GlassesAdapter } from '@a5/glasses/contracts.ts';
import { Pilot3Store } from './store.ts';
import { createPilot3App } from './app.ts';
import { loadContent } from './content.ts';

const port = Number(process.env.PORT ?? 5176);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT必须是1—65535的整数。');
const content = loadContent();
const mode = process.env.A5_GLASSES_MODE ?? 'mock';
if (!['mock', 'device'].includes(mode)) throw new Error('A5_GLASSES_MODE 只能是 mock 或 device。');
if (process.env.A5_CARD_STYLE && !['off', 'show_text'].includes(process.env.A5_CARD_STYLE)) throw new Error('本 pilot 固定用 show_text 默认样式，请去掉 A5_CARD_STYLE。');
// 与正式 SH 同一共享显示端适配器与环境变量；本 pilot 只允许 15000ms（内容数据 presentation.duration_ms）。
const serial = process.env.A5_GLASSES_SERIAL ?? '';
const adapter: GlassesAdapter = mode === 'mock' ? new MockGlassesAdapter()
  : new SharedGlassesAdapter(serial, { adb: process.env.A5_ADB_PATH, identity: process.env.A5_DEVICE_IDENTITY === 'hardware' ? 'hardware' : 'adb', durationsMs: [content.presentation.duration_ms] });
const runtime = resolve(process.env.A5_PILOT3_RUNTIME_DIR ?? join(import.meta.dirname, '../../runtime/pilot3-1112'));
await mkdir(runtime, { recursive: true });
const store = new Pilot3Store(join(runtime, 'pilot3.sqlite'), content, adapter);
if (mode === 'device') await adapter.probe?.().catch(error => console.error('眼镜探测失败：', error instanceof Error ? error.message : error));
const server = createPilot3App(store);
const ticker = setInterval(() => { store.pollDevice(); store.tick(); }, 1000); ticker.unref();
const fast = setInterval(() => store.fireDue(), 100); fast.unref();
let stopping = false;
function shutdown() {
  if (stopping) return; stopping = true; clearInterval(ticker); clearInterval(fast);
  server.closeIdleConnections();
  server.close(() => { void store.close().then(() => adapter.close?.()).finally(() => { if (process.connected) process.disconnect?.(); }); });
}
server.on('error', error => { console.error('pilot3启动失败：', error.message); clearInterval(ticker); clearInterval(fast); void store.close(); process.exitCode = 1; });
server.listen(port, '127.0.0.1', () => {
  console.log(`A5 pilot 3（2）：http://127.0.0.1:${port}/admin`);
  console.log(`独立数据库：${join(runtime, 'pilot3.sqlite')}；材料版本 ${content.material_version}`);
  console.log(mode === 'mock' ? '当前为 Mock 模式：只用于开发与流程预演，不产生眼镜呈现证据。' : `共享显示端真机模式，序列号：${serial || '未设置 A5_GLASSES_SERIAL'}；硬件呈现需现场验收。`);
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, shutdown);
process.on('message', message => { if (typeof message === 'object' && message !== null && 'type' in message && message.type === 'a5:shutdown') shutdown(); });
if (process.connected) process.on('disconnect', shutdown);
