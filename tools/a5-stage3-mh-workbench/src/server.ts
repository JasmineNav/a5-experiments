import { mkdirSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join, resolve } from 'node:path';
import { MockGlassesAdapter } from '@a5/glasses/adapters/mock-glasses.ts';
import {
  DEFAULT_ET0_DELAY_MS,
  DEFAULT_ET2_DELAY_MS,
  DISPLAY_DURATION_MS,
  EXPERIMENT_ID,
  MATERIAL_VERSION,
  validateMhContent,
} from './content.ts';
import { CARDS_DIR, DEFAULT_CARD_WIDTH_PX, normalizeCardWidthPx } from './card-assets.ts';
import { EXHIBITS_DIR } from './exhibit-assets.ts';
import { Stage3ImageGlassesAdapter, type Stage3GlassesAdapter } from './image-glasses.ts';
import { Stage3MhStore } from './store.ts';
import { createStage3MhApp } from './app.ts';

function collectLanUrls(port: number): { admin: string; mobile: string; exhibit: string }[] {
  const out: { admin: string; mobile: string; exhibit: string }[] = [];
  const seen = new Set<string>();
  const ifaces = networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const info of list ?? []) {
      if (info.family !== 'IPv4' || info.internal) continue;
      if (seen.has(info.address)) continue;
      seen.add(info.address);
      out.push({
        admin: `http://${info.address}:${port}/admin`,
        mobile: `http://${info.address}:${port}/mobile`,
        exhibit: `http://${info.address}:${port}/exhibit`,
      });
    }
  }
  return out;
}

const contentErrors = validateMhContent();
if (contentErrors.length > 0) {
  console.error('[stage3-mh] 材料校验失败：', contentErrors);
  process.exit(1);
}

const repoRoot = resolve(import.meta.dirname, '../../..');
const port = Number(process.env.PORT ?? 5197);
const host = process.env.HOST ?? '0.0.0.0';
const modeRaw = (process.env.A5_GLASSES_MODE ?? 'mock').trim().toLowerCase();
const mode: 'mock' | 'device' = modeRaw === 'device' || modeRaw === 'rayneo' ? 'device' : 'mock';
const renderRaw = (process.env.A5_RENDER_MODE ?? 'image').trim().toLowerCase();
const renderMode: 'image' | 'text' = renderRaw === 'text' ? 'text' : 'image';
const cardWidthPx = normalizeCardWidthPx(process.env.A5_CARD_WIDTH_PX ?? DEFAULT_CARD_WIDTH_PX);
const cardsDir = process.env.A5_CARDS_DIR ? resolve(process.env.A5_CARDS_DIR) : CARDS_DIR;
const exhibitsDir = process.env.A5_EXHIBITS_DIR ? resolve(process.env.A5_EXHIBITS_DIR) : EXHIBITS_DIR;
const et0DelayMs =
  process.env.A5_ET0_DELAY_MS !== undefined && Number.isFinite(Number(process.env.A5_ET0_DELAY_MS))
    ? Math.max(0, Math.round(Number(process.env.A5_ET0_DELAY_MS)))
    : DEFAULT_ET0_DELAY_MS;
const et2DelayMs =
  process.env.A5_ET2_DELAY_MS !== undefined && Number.isFinite(Number(process.env.A5_ET2_DELAY_MS))
    ? Math.max(0, Math.round(Number(process.env.A5_ET2_DELAY_MS)))
    : DEFAULT_ET2_DELAY_MS;
const runtimeDir = process.env.A5_STAGE3_MH_RUNTIME_DIR
  ? resolve(process.env.A5_STAGE3_MH_RUNTIME_DIR)
  : join(repoRoot, '.a5-local/stage3/2026-12-28-mh');
mkdirSync(runtimeDir, { recursive: true });
const dbPath = join(runtimeDir, 'stage3-mh.sqlite');

let adapter: Stage3GlassesAdapter;
if (mode === 'device') {
  const serial = (process.env.A5_GLASSES_SERIAL ?? '').trim();
  const adb = (process.env.A5_ADB_PATH ?? 'adb').trim() || 'adb';
  const identityRaw = (process.env.A5_DEVICE_IDENTITY ?? '').trim().toLowerCase();
  const identity = identityRaw === 'adb' ? 'adb' : identityRaw === 'hardware' ? 'hardware' : undefined;
  adapter = new Stage3ImageGlassesAdapter(serial, {
    adb,
    durationsMs: [DISPLAY_DURATION_MS],
    ...(identity ? { identity } : {}),
  });
} else {
  adapter = new MockGlassesAdapter();
}

const lanUrls = collectLanUrls(port);
const store = new Stage3MhStore(dbPath, adapter, mode, undefined, {
  renderMode,
  cardWidthPx,
  cardsDir,
  exhibitsDir,
  et0DelayMs,
  et2DelayMs,
});
const app = createStage3MhApp(store, { lanUrls });

let pollTimer: NodeJS.Timeout | undefined;
let stopping = false;

const schedulePoll = () => {
  if (stopping) return;
  const showing = Boolean(store.getActiveShowingMessage());
  const active = showing || store.hasActiveFormalTrial();
  const intervalMs = active ? 250 : 1000;
  pollTimer = setTimeout(async () => {
    await store.pollDevice().catch(() => {});
    // 非展示期自动续期常亮并执行无线断连自恢复（绝不打断正在显示的卡片、绝不补发过期通知）
    await adapter.maintainConnection?.({ allowForegroundRecover: !showing }).catch(() => {});
    schedulePoll();
  }, intervalMs);
  pollTimer.unref?.();
};

if (mode === 'device') {
  await adapter.probe?.().catch(() => {});
  await adapter.maintainConnection?.({ allowForegroundRecover: true }).catch(() => {});
  await store.pollDevice().catch(() => {});
  schedulePoll();
}

app.listen(port, host, () => {
  const cards = store.getCardDisplayConfig();
  const exhibits = store.getExhibitStatusSummary();
  console.log(`[stage3-mh] ${EXPERIMENT_ID} (${MATERIAL_VERSION}) running`);
  console.log(`[stage3-mh] 本机中控台: http://127.0.0.1:${port}/admin`);
  for (const u of lanUrls) {
    console.log(`[stage3-mh] 局域网中控台: ${u.admin}`);
    console.log(`[stage3-mh] 随行手机端  : ${u.mobile}`);
    console.log(`[stage3-mh] B 点平板展台: ${u.exhibit}`);
  }
  console.log(
    `[stage3-mh] glasses_mode=${mode}, render_mode=${renderMode}, card_width_px=${cards.width_px} (${cards.scale}x), et0_delay_ms=${store.defaultEt0DelayMs}, et2_delay_ms=${store.defaultEt2DelayMs}`,
  );
  console.log(`[stage3-mh] cards=${cards.loaded_count}/${cards.total_cards} (${cards.directory})`);
  console.log(
    `[stage3-mh] exhibits: X=${exhibits.group_status.X.loaded_files}/${exhibits.group_status.X.expected_files} (${exhibits.group_status.X.ready ? 'ready' : 'missing'}), Y=${exhibits.group_status.Y.loaded_files}/${exhibits.group_status.Y.expected_files} (${exhibits.group_status.Y.ready ? 'ready' : 'pending'})`,
  );
  console.log(`[stage3-mh] db=${dbPath}`);
  if (mode === 'device') {
    const prob = store.deviceProblem();
    console.log(`[stage3-mh] device_status=${prob ? `NOT READY (${prob})` : 'READY'}`);
  }
});

const shutdown = async () => {
  if (stopping) return;
  stopping = true;
  if (pollTimer) clearTimeout(pollTimer);
  await new Promise<void>((r) => app.close(() => r()));
  await store.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('message', (msg: any) => {
  if (msg && typeof msg === 'object' && msg.type === 'a5:shutdown') void shutdown();
});
