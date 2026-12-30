import { mkdirSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join, resolve } from 'node:path';
import { MockGlassesAdapter } from '@a5/glasses/adapters/mock-glasses.ts';
import {
  DISPLAY_DURATION_MS,
  EXPERIMENT_ID,
  MATERIAL_VERSION,
  validateMh2BackContent,
} from './content.ts';
import { DEFAULT_CARD_WIDTH_PX, MH2_CARDS_DIR, normalizeCardWidthPx } from './card-assets.ts';
import { Stage3ImageGlassesAdapter, type Stage3GlassesAdapter } from './image-glasses.ts';
import { Stage3Mh2BackStore } from './store.ts';
import { createStage3Mh2BackApp } from './app.ts';

function collectLanUrls(port: number): { admin: string; mobile: string }[] {
  const out: { admin: string; mobile: string }[] = [];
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
      });
    }
  }
  return out;
}

const contentErrors = validateMh2BackContent();
if (contentErrors.length > 0) {
  console.error('[stage3-mh-2back] 材料与序列校验失败：', contentErrors);
  process.exit(1);
}

const repoRoot = resolve(import.meta.dirname, '../../..');
const port = Number(process.env.PORT ?? 5199);
const host = process.env.HOST ?? '0.0.0.0';
const modeRaw = (process.env.A5_GLASSES_MODE ?? 'mock').trim().toLowerCase();
const mode: 'mock' | 'device' = modeRaw === 'device' || modeRaw === 'rayneo' ? 'device' : 'mock';
const renderRaw = (process.env.A5_RENDER_MODE ?? 'image').trim().toLowerCase();
const renderMode: 'image' | 'text' = renderRaw === 'text' ? 'text' : 'image';
const cardWidthPx = normalizeCardWidthPx(process.env.A5_CARD_WIDTH_PX ?? DEFAULT_CARD_WIDTH_PX);
const cardsDir = process.env.A5_MH2_CARDS_DIR ? resolve(process.env.A5_MH2_CARDS_DIR) : MH2_CARDS_DIR;

const runtimeDir = process.env.A5_STAGE3_MH2_RUNTIME_DIR
  ? resolve(process.env.A5_STAGE3_MH2_RUNTIME_DIR)
  : join(repoRoot, `.a5-local/stage3/2026-12-29-mh-2back${mode === 'mock' ? '-mock' : ''}`);
mkdirSync(runtimeDir, { recursive: true });
const dbPath = join(runtimeDir, 'stage3-mh-2back.sqlite');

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
const store = new Stage3Mh2BackStore(dbPath, adapter, mode, {
  renderMode,
  cardWidthPx,
  cardsDir,
});
const app = createStage3Mh2BackApp(store, { lanUrls });

let tickTimer: NodeJS.Timeout | undefined;
let pollTimer: NodeJS.Timeout | undefined;
let stopping = false;

const scheduleTick = () => {
  if (stopping) return;
  const active = store.hasActiveWalkingSession() || Boolean(store.getActiveShowingMessage());
  tickTimer = setTimeout(async () => {
    await store.tick().catch(() => {});
    scheduleTick();
  }, active ? 100 : 500);
  tickTimer.unref?.();
};

const schedulePoll = () => {
  if (stopping) return;
  const showing = Boolean(store.getActiveShowingMessage());
  const active = showing || store.hasActiveWalkingSession();
  pollTimer = setTimeout(async () => {
    await store.pollDevice().catch(() => {});
    if (mode === 'device') {
      await adapter.maintainConnection?.({ allowForegroundRecover: !showing }).catch(() => {});
    }
    schedulePoll();
  }, active ? 200 : 1000);
  pollTimer.unref?.();
};

if (mode === 'device') {
  await adapter.probe?.().catch(() => {});
  await adapter.maintainConnection?.({ allowForegroundRecover: true }).catch(() => {});
  await store.pollDevice().catch(() => {});
}
scheduleTick();
schedulePoll();

app.listen(port, host, () => {
  const cards = store.getCardDisplayConfig();
  console.log(`[stage3-mh-2back] ${EXPERIMENT_ID} (${MATERIAL_VERSION}) running`);
  console.log(`[stage3-mh-2back] 电脑中控台: http://127.0.0.1:${port}/admin`);
  for (const u of lanUrls) {
    console.log(`[stage3-mh-2back] 局域网中控台: ${u.admin}`);
    console.log(`[stage3-mh-2back] 主试手机端  : ${u.mobile}`);
  }
  console.log(
    `[stage3-mh-2back] mode=${mode}, render=${cards.render_mode}, width=${cards.width_px}px (${cards.scale}x), cards=${cards.loaded_count}/${cards.total_cards}`,
  );
  console.log(`[stage3-mh-2back] db=${dbPath}`);
  if (mode === 'device') {
    const prob = store.deviceProblem();
    console.log(`[stage3-mh-2back] device_status=${prob ? `NOT READY (${prob})` : 'READY'}`);
  }
});

const shutdown = async () => {
  if (stopping) return;
  stopping = true;
  if (tickTimer) clearTimeout(tickTimer);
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
