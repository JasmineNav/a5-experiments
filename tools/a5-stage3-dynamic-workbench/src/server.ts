import { mkdirSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join, resolve } from 'node:path';
import { MockGlassesAdapter } from '@a5/glasses/adapters/mock-glasses.ts';
import {
  DEFAULT_ET0_DELAY_MS,
  DEFAULT_ET2_DELAY_MS,
  DEFAULT_MH_REVEAL_MS,
  DISPLAY_DURATION_MS,
  EXPERIMENT_ID,
  MATERIAL_VERSION,
  runCollisionAudit,
  validateDynamicContent,
} from './content.ts';
import { DEFAULT_CARD_WIDTH_PX, MH_CARDS_DIR, ML_CARDS_DIR, normalizeCardWidthPx } from './card-assets.ts';
import { EXHIBITS_DIR } from './exhibit-assets.ts';
import { Stage3ImageGlassesAdapter, type Stage3GlassesAdapter } from './image-glasses.ts';
import { Stage3DynamicStore } from './store.ts';
import { createStage3DynamicApp } from './app.ts';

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

const contentErrors = validateDynamicContent();
if (contentErrors.length > 0) {
  console.error('[stage3-dynamic] 材料校验失败：', contentErrors);
  process.exit(1);
}

const repoRoot = resolve(import.meta.dirname, '../../..');
const port = Number(process.env.PORT ?? 5198);
const host = process.env.HOST ?? '0.0.0.0';
const modeRaw = (process.env.A5_GLASSES_MODE ?? 'mock').trim().toLowerCase();
const mode: 'mock' | 'device' = modeRaw === 'device' || modeRaw === 'rayneo' ? 'device' : 'mock';
const renderRaw = (process.env.A5_RENDER_MODE ?? 'image').trim().toLowerCase();
const renderMode: 'image' | 'text' = renderRaw === 'text' ? 'text' : 'image';
const cardWidthPx = normalizeCardWidthPx(process.env.A5_CARD_WIDTH_PX ?? DEFAULT_CARD_WIDTH_PX);
const mlCardsDir = process.env.A5_ML_CARDS_DIR ? resolve(process.env.A5_ML_CARDS_DIR) : ML_CARDS_DIR;
const mhCardsDir = process.env.A5_MH_CARDS_DIR ? resolve(process.env.A5_MH_CARDS_DIR) : MH_CARDS_DIR;
const exhibitsDir = process.env.A5_EXHIBITS_DIR ? resolve(process.env.A5_EXHIBITS_DIR) : EXHIBITS_DIR;
const et0DelayMs =
  process.env.A5_ET0_DELAY_MS !== undefined && Number.isFinite(Number(process.env.A5_ET0_DELAY_MS))
    ? Math.max(0, Math.round(Number(process.env.A5_ET0_DELAY_MS)))
    : DEFAULT_ET0_DELAY_MS;
const et2DelayMs =
  process.env.A5_ET2_DELAY_MS !== undefined && Number.isFinite(Number(process.env.A5_ET2_DELAY_MS))
    ? Math.max(0, Math.round(Number(process.env.A5_ET2_DELAY_MS)))
    : DEFAULT_ET2_DELAY_MS;
const mhRevealMs =
  process.env.A5_MH_REVEAL_MS !== undefined && Number.isFinite(Number(process.env.A5_MH_REVEAL_MS))
    ? Math.max(3000, Math.round(Number(process.env.A5_MH_REVEAL_MS)))
    : DEFAULT_MH_REVEAL_MS;
const mhRuleMode = (process.env.A5_MH_RULE_MODE ?? 'backward').trim().toLowerCase() === 'forward' ? 'forward' : 'backward';

const runtimeDir = process.env.A5_STAGE3_DYNAMIC_RUNTIME_DIR
  ? resolve(process.env.A5_STAGE3_DYNAMIC_RUNTIME_DIR)
  : join(repoRoot, '.a5-local/stage3/2026-12-28-dynamic');
mkdirSync(runtimeDir, { recursive: true });
const dbPath = join(runtimeDir, 'stage3-dynamic.sqlite');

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
const store = new Stage3DynamicStore(dbPath, adapter, mode, undefined, {
  renderMode,
  cardWidthPx,
  mlCardsDir,
  mhCardsDir,
  exhibitsDir,
  et0DelayMs,
  et2DelayMs,
  mhRevealMs,
  mhRuleMode,
});
const app = createStage3DynamicApp(store, { lanUrls });

let pollTimer: NodeJS.Timeout | undefined;
let stopping = false;

const schedulePoll = () => {
  if (stopping) return;
  const showing = Boolean(store.getActiveShowingMessage());
  const active = showing || store.hasActiveFormalTrial();
  const intervalMs = active ? 250 : 1000;
  pollTimer = setTimeout(async () => {
    await store.pollDevice().catch(() => {});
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
  const audit = runCollisionAudit();
  console.log(`[stage3-dynamic] ${EXPERIMENT_ID} (${MATERIAL_VERSION}) running`);
  console.log(`[stage3-dynamic] 本机中控台: http://127.0.0.1:${port}/admin`);
  for (const u of lanUrls) {
    console.log(`[stage3-dynamic] 局域网中控台: ${u.admin}`);
    console.log(`[stage3-dynamic] 随行手机端  : ${u.mobile}`);
    console.log(`[stage3-dynamic] B 点平板展台: ${u.exhibit}`);
  }
  console.log(
    `[stage3-dynamic] mode=${mode}, width=${cards.width_px}px (${cards.scale}x), et0=${store.defaultEt0DelayMs}ms, et2=${store.defaultEt2DelayMs}ms, mh_reveal=${store.defaultMhRevealMs}ms (${store.defaultMhRuleMode})`,
  );
  console.log(
    `[stage3-dynamic] cards=${cards.loaded_count}/${cards.total_cards} (ML+MH), exhibits: X=${exhibits.group_status.X.loaded_files}/${exhibits.group_status.X.expected_files}, Y=${exhibits.group_status.Y.loaded_files}/${exhibits.group_status.Y.expected_files}`,
  );
  console.log(
    `[stage3-dynamic] collision_audit: checked=${audit.checked_trial_pairs}, pool_err=${audit.pool_errors.length}, semantic_err=${audit.semantic_collisions.length}, numeric_notes=${audit.numeric_collisions.length}`,
  );
  console.log(`[stage3-dynamic] db=${dbPath}`);
  if (mode === 'device') {
    const prob = store.deviceProblem();
    console.log(`[stage3-dynamic] device_status=${prob ? `NOT READY (${prob})` : 'READY'}`);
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
