import { mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { SharedGlassesAdapter } from '@a5/glasses/adapters/shared-glasses.ts';
import { MockGlassesAdapter } from '@a5/glasses/adapters/mock-glasses.ts';
import type { GlassesAdapter } from '@a5/glasses/contracts.ts';
import { Sl1117Store } from './store.ts';
import { createSl1117App } from './app.ts';
import { loadContent } from './content.ts';

/** A5 SL pilot（11.17）入口：默认本机 5180；独立数据目录 runtime/sl-pilot-1117；眼镜默认 Mock，真机用 A5_GLASSES_MODE=device。 */
const port = Number(process.env.PORT ?? 5180);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT必须是1—65535的整数。');
const content = loadContent();
const mode = process.env.A5_GLASSES_MODE ?? 'mock';
if (!['mock', 'device'].includes(mode)) throw new Error('A5_GLASSES_MODE 只能是 mock 或 device。');
if (process.env.A5_CARD_STYLE && !['off', 'show_text'].includes(process.env.A5_CARD_STYLE)) throw new Error('SL pilot（11.17）固定用 show_text 默认样式，请去掉 A5_CARD_STYLE。');
// 与 SH 正式版同一共享显示端适配器与环境变量；只允许 15000ms（内容数据 presentation.duration_ms）。
const serial = process.env.A5_GLASSES_SERIAL ?? '';
const adapter: GlassesAdapter = mode === 'mock' ? new MockGlassesAdapter()
  : new SharedGlassesAdapter(serial, { adb: process.env.A5_ADB_PATH, identity: process.env.A5_DEVICE_IDENTITY === 'hardware' ? 'hardware' : 'adb', durationsMs: [content.presentation.duration_ms] });
const runtime = resolve(process.env.A5_SL1117_RUNTIME_DIR ?? join(import.meta.dirname, '../../runtime/sl-pilot-1117'));
await mkdir(runtime, { recursive: true });
const store = new Sl1117Store(join(runtime, 'sl-pilot-1117.sqlite'), content, adapter);
if (mode === 'device') await adapter.probe?.().catch(error => console.error('眼镜探测失败：', error instanceof Error ? error.message : error));
const server = createSl1117App(store);
const ticker = setInterval(() => { store.pollDevice(); store.tick(); }, 1000); ticker.unref();
const fast = setInterval(() => store.fireDue(), 100); fast.unref();
let stopping = false;
function shutdown() {
  if (stopping) return; stopping = true; clearInterval(ticker); clearInterval(fast);
  server.closeIdleConnections();
  server.close(() => { void store.close().then(() => adapter.close?.()).finally(() => { if (process.connected) process.disconnect?.(); }); });
}
server.on('error', error => { console.error('SL pilot（11.17）启动失败：', error.message); clearInterval(ticker); clearInterval(fast); void store.close(); process.exitCode = 1; });
server.listen(port, '127.0.0.1', () => {
  console.log(`A5 SL pilot（11.17）：http://127.0.0.1:${port}/admin`);
  console.log(`独立数据库：${join(runtime, 'sl-pilot-1117.sqlite')}；材料版本 ${content.material_version}`);
  console.log(mode === 'mock' ? '当前为 Mock 模式：只用于开发与流程预演，不产生眼镜呈现证据。' : `共享显示端真机模式，序列号：${serial || '未设置 A5_GLASSES_SERIAL'}；硬件呈现需现场验收。`);
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, shutdown);
process.on('message', message => { if (typeof message === 'object' && message !== null && 'type' in message && message.type === 'a5:shutdown') shutdown(); });
if (process.connected) process.on('disconnect', shutdown);
