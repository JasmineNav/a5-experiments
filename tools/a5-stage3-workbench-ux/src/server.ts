import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { MockGlassesAdapter } from '@a5/glasses/adapters/mock-glasses.ts';
import { SharedGlassesAdapter } from '@a5/glasses/adapters/shared-glasses.ts';
import type { GlassesAdapter } from '@a5/glasses/contracts.ts';
import { DISPLAY_DURATION_MS, MATERIAL_VERSION, validateMathSets } from './content.ts';
import { Stage3Store } from './store.ts';
import { createStage3App } from './app.ts';

validateMathSets();

const port = Number(process.env.PORT ?? 5194);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error('PORT 必须是 0—65535 的整数。');
}
const host = process.env.HOST ?? '127.0.0.1';
const mode = (process.env.A5_GLASSES_MODE ?? 'mock').trim();
if (mode !== 'mock' && mode !== 'device') {
  throw new Error('A5_GLASSES_MODE 只能是 mock 或 device（真机模式失败不回退 mock）。');
}

const serial = (process.env.A5_GLASSES_SERIAL ?? '').trim();
const adapter: GlassesAdapter =
  mode === 'mock'
    ? new MockGlassesAdapter()
    : new SharedGlassesAdapter(serial, {
        adb: process.env.A5_ADB_PATH,
        identity: process.env.A5_DEVICE_IDENTITY === 'hardware' ? 'hardware' : 'adb',
        durationsMs: [DISPLAY_DURATION_MS],
      });

const runtimeDir = resolve(
  process.env.A5_STAGE3_RUNTIME_DIR ?? join(import.meta.dirname, '../../../.a5-local/stage3/2026-12-27-ux'),
);
await mkdir(runtimeDir, { recursive: true });
const dbPath = join(runtimeDir, 'stage3-sh.sqlite');

const store = new Stage3Store(dbPath, adapter, mode);
if (mode === 'device') {
  await adapter.probe?.().catch((err) => {
    console.error('眼镜初始探测失败（不回退 Mock）：', err instanceof Error ? err.message : err);
  });
}

const server = createStage3App(store);

// 自适应设备事件轮询：在显期间 250ms 快速回收 drawn/confirmed/hidden，空闲时 1000ms
let pollTimer: NodeJS.Timeout | null = null;
let stopping = false;
function schedulePoll() {
  if (stopping) return;
  const interval = store.getActiveShowingMessage() ? 250 : 1000;
  pollTimer = setTimeout(async () => {
    await store.pollDevice();
    schedulePoll();
  }, interval);
  pollTimer.unref?.();
}
if (mode === 'device') schedulePoll();

function shutdown() {
  if (stopping) return;
  stopping = true;
  if (pollTimer) clearTimeout(pollTimer);
  server.closeIdleConnections();
  server.close(() => {
    void store
      .close()
      .then(() => adapter.close?.())
      .finally(() => {
        if (process.connected) process.disconnect?.();
      });
  });
}

server.on('error', (err) => {
  console.error('阶段三 SH 工作台启动失败：', err.message);
  if (pollTimer) clearTimeout(pollTimer);
  void store.close();
  process.exitCode = 1;
});

server.listen(port, host, () => {
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  console.log(`\nA5 阶段三 · 静态高负荷（SH）实验工作台 · Swiss UX 版已启动（材料版本 ${MATERIAL_VERSION}）`);
  console.log(`  被试端入口：http://${host}:${actualPort}/sh`);
  console.log(`  主试总控台：http://${host}:${actualPort}/admin`);
  console.log(`  数据文件：  ${dbPath}`);
  console.log(
    mode === 'mock'
      ? '  眼镜模式：  Mock 预演模式（仅用于开发与流程预演，不产生真机光学/绘制证据）'
      : `  眼镜模式：  真机模式（SharedGlassesAdapter / glasses-display/2，路由：${serial || '未指定 A5_GLASSES_SERIAL'}）`,
  );
});

for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, shutdown);
process.on('message', (msg) => {
  if (typeof msg === 'object' && msg !== null && 'type' in msg && (msg as { type?: unknown }).type === 'a5:shutdown') {
    shutdown();
  }
});
if (process.connected) process.on('disconnect', shutdown);
