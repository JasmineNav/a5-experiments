import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { MockGlassesAdapter } from '@a5/glasses/adapters/mock-glasses.ts';
import { SharedGlassesAdapter } from '@a5/glasses/adapters/shared-glasses.ts';
import {
  DEFAULT_ET0_ROW3_DELAY_MS,
  DISPLAY_DURATION_MS,
  MATERIAL_VERSION,
  validateTaskSets,
} from './content.ts';
import { resolveInitialCardWidthPx, scaleFromWidthPx } from './card-assets.ts';
import { Stage3ImageGlassesAdapter, type Stage3GlassesAdapter } from './image-glasses.ts';
import { Stage3SlStore } from './store.ts';
import { createStage3SlApp } from './app.ts';

validateTaskSets();

const port = Number(process.env.PORT ?? 5195);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error('PORT 必须是 0—65535 的整数。');
}
const host = process.env.HOST ?? '127.0.0.1';
const mode = (process.env.A5_GLASSES_MODE ?? 'mock').trim();
if (mode !== 'mock' && mode !== 'device') {
  throw new Error('A5_GLASSES_MODE 只能是 mock 或 device（真机模式失败不回退 mock）。');
}

const renderModeEnv = (process.env.A5_RENDER_MODE ?? 'image').trim();
if (renderModeEnv !== 'image' && renderModeEnv !== 'text') {
  throw new Error('A5_RENDER_MODE 只能是 image 或 text。');
}
const initialCardWidthPx = resolveInitialCardWidthPx(process.env);
const et0DelayMs =
  process.env.A5_ET0_DELAY_MS !== undefined && process.env.A5_ET0_DELAY_MS.trim() !== ''
    ? Number(process.env.A5_ET0_DELAY_MS.trim())
    : DEFAULT_ET0_ROW3_DELAY_MS;

const serial = (process.env.A5_GLASSES_SERIAL ?? '').trim();
const adapter: Stage3GlassesAdapter =
  mode === 'mock'
    ? new MockGlassesAdapter()
    : renderModeEnv === 'image'
      ? new Stage3ImageGlassesAdapter(serial, {
          adb: process.env.A5_ADB_PATH,
          identity: process.env.A5_DEVICE_IDENTITY === 'hardware' ? 'hardware' : 'adb',
          durationsMs: [DISPLAY_DURATION_MS],
        })
      : new SharedGlassesAdapter(serial, {
          adb: process.env.A5_ADB_PATH,
          identity: process.env.A5_DEVICE_IDENTITY === 'hardware' ? 'hardware' : 'adb',
          durationsMs: [DISPLAY_DURATION_MS],
        });

const runtimeDir = resolve(
  process.env.A5_STAGE3_SL_RUNTIME_DIR ?? join(import.meta.dirname, '../../../.a5-local/stage3/2026-12-27-sl'),
);
await mkdir(runtimeDir, { recursive: true });
const dbPath = join(runtimeDir, 'stage3-sl.sqlite');

const store = new Stage3SlStore(dbPath, adapter, mode, undefined, {
  renderMode: renderModeEnv,
  cardWidthPx: initialCardWidthPx,
  et0DelayMs,
});
if (mode === 'device') {
  await adapter.probe?.().catch((err) => {
    console.error('眼镜初始探测失败（不回退 Mock）：', err instanceof Error ? err.message : err);
  });
}

const server = createStage3SlApp(store);

let pollTimer: NodeJS.Timeout | null = null;
let stopping = false;
function schedulePoll() {
  if (stopping) return;
  const showing = Boolean(store.getActiveShowingMessage());
  const interval = showing ? 250 : 1000;
  pollTimer = setTimeout(async () => {
    await store.pollDevice();
    // 显示端窗口已设置 FLAG_KEEP_SCREEN_ON。轮询只回收事件，不注入按键或拉起应用。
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
  console.error('阶段三 SL 工作台启动失败：', err.message);
  if (pollTimer) clearTimeout(pollTimer);
  void store.close();
  process.exitCode = 1;
});

server.listen(port, host, () => {
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  const cd = store.getCardDisplayConfig();
  console.log(`\nA5 阶段三 · 静态低负荷（SL）实验工作台已启动（材料版本 ${MATERIAL_VERSION}）`);
  console.log(`  被试端入口：http://${host}:${actualPort}/sl`);
  console.log(`  主试总控台：http://${host}:${actualPort}/admin`);
  console.log(`  数据文件：  ${dbPath}`);
  console.log(`  卡片资源：  已载入 ${cd.loaded_count}/${cd.total_cards} 张（目录：${store.cardsDir}）`);
  console.log(
    mode === 'mock'
      ? `  眼镜模式：  Mock 预演模式（卡片规格：${renderModeEnv === 'image' ? `Figma 图片 ${initialCardWidthPx}px / ${scaleFromWidthPx(initialCardWidthPx)}×` : 'show_text'}，ET0 第3行延时 ${et0DelayMs}ms）`
      : `  眼镜模式：  真机模式（${renderModeEnv === 'image' ? `show_image 图片卡片 ${initialCardWidthPx}px / ${scaleFromWidthPx(initialCardWidthPx)}×` : 'show_text'}，ET0 第3行延时 ${et0DelayMs}ms，路由：${serial || '未指定 A5_GLASSES_SERIAL'}）`,
  );
});

for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, shutdown);
process.on('message', (msg) => {
  if (typeof msg === 'object' && msg !== null && 'type' in msg && (msg as { type?: unknown }).type === 'a5:shutdown') {
    shutdown();
  }
});
if (process.connected) process.on('disconnect', shutdown);
