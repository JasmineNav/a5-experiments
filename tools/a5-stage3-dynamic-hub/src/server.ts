import { mkdirSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join, resolve } from 'node:path';
import { MockGlassesAdapter } from '@a5/glasses/adapters/mock-glasses.ts';
import {
  DISPLAY_DURATION_MS as MH_DISPLAY_DURATION_MS,
  validateMh2BackContent,
} from '../../a5-stage3-mh-2back-workbench/src/content.ts';
import {
  MH2_CARDS_DIR,
  normalizeCardWidthPx as normalizeMhCardWidth,
} from '../../a5-stage3-mh-2back-workbench/src/card-assets.ts';
import { Stage3Mh2BackStore } from '../../a5-stage3-mh-2back-workbench/src/store.ts';
import { createStage3Mh2BackApp } from '../../a5-stage3-mh-2back-workbench/src/app.ts';
import {
  DEFAULT_ET0_DELAY_MS,
  DEFAULT_ET2_DELAY_MS,
  DEFAULT_MH_REVEAL_MS,
  validateDynamicContent,
} from '../../a5-stage3-dynamic-workbench/src/content.ts';
import {
  MH_CARDS_DIR,
  ML_CARDS_DIR,
  normalizeCardWidthPx as normalizeMlCardWidth,
} from '../../a5-stage3-dynamic-workbench/src/card-assets.ts';
import { EXHIBITS_DIR } from '../../a5-stage3-dynamic-workbench/src/exhibit-assets.ts';
import { Stage3DynamicStore } from '../../a5-stage3-dynamic-workbench/src/store.ts';
import { createStage3DynamicApp } from '../../a5-stage3-dynamic-workbench/src/app.ts';
import {
  Stage3ImageGlassesAdapter,
  type Stage3GlassesAdapter,
} from '../../a5-stage3-mh-2back-workbench/src/image-glasses.ts';
import { createDynamicHubApp, type HubLanUrls } from './app.ts';
import { saveMhSnapshot, saveMlSnapshot, type HubMode } from './snapshot-saver.ts';

function collectLanUrls(port: number): HubLanUrls[] {
  const out: HubLanUrls[] = [];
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

const mhErrors = validateMh2BackContent();
if (mhErrors.length > 0) {
  console.error('[dynamic-hub] 高负荷 2-back 材料校验失败：', mhErrors);
  process.exit(1);
}
const mlErrors = validateDynamicContent();
if (mlErrors.length > 0) {
  console.error('[dynamic-hub] 低负荷寻访材料校验失败：', mlErrors);
  process.exit(1);
}

const repoRoot = resolve(import.meta.dirname, '../../..');
const port = Number(process.env.PORT ?? 5199);
const host = process.env.HOST ?? '0.0.0.0';
const modeRaw = (process.env.A5_GLASSES_MODE ?? 'mock').trim().toLowerCase();
const glassesMode: 'mock' | 'device' = modeRaw === 'device' || modeRaw === 'rayneo' ? 'device' : 'mock';
const initialMode: HubMode = (process.env.A5_HUB_INITIAL_MODE ?? 'mh').trim().toLowerCase() === 'ml' ? 'ml' : 'mh';
const renderRaw = (process.env.A5_RENDER_MODE ?? 'image').trim().toLowerCase();
const renderMode: 'image' | 'text' = renderRaw === 'text' ? 'text' : 'image';

const mhCardWidthPx = normalizeMhCardWidth(process.env.A5_MH_CARD_WIDTH_PX ?? process.env.A5_CARD_WIDTH_PX ?? 420);
const mlCardWidthPx = normalizeMlCardWidth(process.env.A5_ML_CARD_WIDTH_PX ?? process.env.A5_CARD_WIDTH_PX ?? 422);

const mhRuntimeDir = process.env.A5_STAGE3_MH2_RUNTIME_DIR
  ? resolve(process.env.A5_STAGE3_MH2_RUNTIME_DIR)
  : join(repoRoot, `.a5-local/stage3/2026-12-29-mh-2back${glassesMode === 'mock' ? '-mock' : ''}`);
const mlRuntimeDir = process.env.A5_STAGE3_DYNAMIC_RUNTIME_DIR
  ? resolve(process.env.A5_STAGE3_DYNAMIC_RUNTIME_DIR)
  : join(repoRoot, `.a5-local/stage3/2026-12-28-dynamic${glassesMode === 'mock' ? '-mock' : ''}`);

mkdirSync(mhRuntimeDir, { recursive: true });
mkdirSync(mlRuntimeDir, { recursive: true });
const mhDbPath = join(mhRuntimeDir, 'stage3-mh-2back.sqlite');
const mlDbPath = join(mlRuntimeDir, 'stage3-dynamic.sqlite');
const mhExportsDir = join(mhRuntimeDir, 'exports');
const mlExportsDir = join(mlRuntimeDir, 'exports');

// Single shared glasses adapter eliminates ADB polling conflicts between MH and ML
let adapter: Stage3GlassesAdapter;
if (glassesMode === 'device') {
  const serial = (process.env.A5_GLASSES_SERIAL ?? '').trim();
  const adb = (process.env.A5_ADB_PATH ?? 'adb').trim() || 'adb';
  const identityRaw = (process.env.A5_DEVICE_IDENTITY ?? '').trim().toLowerCase();
  const identity = identityRaw === 'adb' ? 'adb' : identityRaw === 'hardware' ? 'hardware' : undefined;
  adapter = new Stage3ImageGlassesAdapter(serial, {
    adb,
    durationsMs: [MH_DISPLAY_DURATION_MS],
    ...(identity ? { identity } : {}),
  });
} else {
  adapter = new MockGlassesAdapter();
}

const lanUrls = collectLanUrls(port);

const mhStore = new Stage3Mh2BackStore(mhDbPath, adapter, glassesMode, {
  renderMode,
  cardWidthPx: mhCardWidthPx,
  cardsDir: process.env.A5_MH2_CARDS_DIR ? resolve(process.env.A5_MH2_CARDS_DIR) : MH2_CARDS_DIR,
});

const mlStore = new Stage3DynamicStore(mlDbPath, adapter, glassesMode, undefined, {
  renderMode,
  cardWidthPx: mlCardWidthPx,
  mlCardsDir: process.env.A5_ML_CARDS_DIR ? resolve(process.env.A5_ML_CARDS_DIR) : ML_CARDS_DIR,
  mhCardsDir: process.env.A5_MH_CARDS_DIR ? resolve(process.env.A5_MH_CARDS_DIR) : MH_CARDS_DIR,
  exhibitsDir: process.env.A5_EXHIBITS_DIR ? resolve(process.env.A5_EXHIBITS_DIR) : EXHIBITS_DIR,
  et0DelayMs:
    process.env.A5_ET0_DELAY_MS !== undefined && Number.isFinite(Number(process.env.A5_ET0_DELAY_MS))
      ? Math.max(0, Math.round(Number(process.env.A5_ET0_DELAY_MS)))
      : DEFAULT_ET0_DELAY_MS,
  et2DelayMs:
    process.env.A5_ET2_DELAY_MS !== undefined && Number.isFinite(Number(process.env.A5_ET2_DELAY_MS))
      ? Math.max(0, Math.round(Number(process.env.A5_ET2_DELAY_MS)))
      : DEFAULT_ET2_DELAY_MS,
  mhRevealMs:
    process.env.A5_MH_REVEAL_MS !== undefined && Number.isFinite(Number(process.env.A5_MH_REVEAL_MS))
      ? Math.max(3000, Math.round(Number(process.env.A5_MH_REVEAL_MS)))
      : DEFAULT_MH_REVEAL_MS,
  mhRuleMode: (process.env.A5_MH_RULE_MODE ?? 'backward').trim().toLowerCase() === 'forward' ? 'forward' : 'backward',
});

const mhApp = createStage3Mh2BackApp(mhStore, {
  lanUrls: lanUrls.map((u) => ({ admin: u.admin, mobile: u.mobile })),
});
const mlApp = createStage3DynamicApp(mlStore, { lanUrls });

const { server, controller } = createDynamicHubApp({
  mhStore,
  mlStore,
  mhApp,
  mlApp,
  mhExportsDir,
  mlExportsDir,
  lanUrls,
  initialMode,
  onModeChanged: () => {
    if (glassesMode === 'device') {
      void adapter.probe?.().catch(() => {});
    }
  },
});

// Auto-save hook for MH (2-back): triggers whenever any trial eval_part1/part2/correction or NASA-TLX is persisted
const mhLastFingerprint = new Map<string, string>();
const mhFingerprintFor = (sessionId: string): string | null => {
  const s = mhStore.listSessions().find((x) => x.session_id === sessionId);
  if (!s) return null;
  const trialSig = s.trials
    .map((t) =>
      [
        t.eval_part1 ? `${t.eval_part1.q1_interference}${t.eval_part1.q2_notice}${t.eval_part1.q2_1_choice ?? ''}` : '',
        t.eval_part2 ? `${t.eval_part2.q3_acceptability}${t.eval_part2.q4_preference}` : '',
      ].join(':'),
    )
    .join('|');
  const tlxSig = s.nasa_tlx ? `${s.nasa_tlx.submitted_at_utc}:${Object.values(s.nasa_tlx.scores).join('')}` : '';
  return `${s.phase}#${trialSig}#${tlxSig}`;
};

for (const s of mhStore.listSessions()) {
  const fp = mhFingerprintFor(s.session_id);
  if (fp) mhLastFingerprint.set(s.session_id, fp);
}

mhStore.subscribe((sessionId) => {
  const fp = mhFingerprintFor(sessionId);
  if (!fp) return;
  const prev = mhLastFingerprint.get(sessionId);
  if (prev === fp) return;
  mhLastFingerprint.set(sessionId, fp);
  // Only write on actual answer/evaluation/TLX updates (skip pure digit onset/keystroke ticks)
  const s = mhStore.listSessions().find((x) => x.session_id === sessionId);
  const hasAnyAnswer = Boolean(s?.nasa_tlx || s?.trials.some((t) => t.eval_part1 || t.eval_part2));
  if (!hasAnyAnswer) return;
  try {
    const saved = saveMhSnapshot(mhStore, mhExportsDir, sessionId, 'auto');
    controller.setLastSnapshot('mh', saved);
  } catch (err) {
    console.error('[dynamic-hub] MH 自动保存失败:', err);
  }
});

// Startup baseline snapshots for both pools (never modifies DBs)
try {
  const mhInit = saveMhSnapshot(mhStore, mhExportsDir, null, 'startup');
  controller.setLastSnapshot('mh', mhInit);
  const mlInit = saveMlSnapshot(mlStore, mlExportsDir, null, 'startup');
  controller.setLastSnapshot('ml', mlInit);
} catch (err) {
  console.error('[dynamic-hub] 启动快照初始化失败:', err);
}

let tickTimer: NodeJS.Timeout | undefined;
let pollTimer: NodeJS.Timeout | undefined;
let stopping = false;

const scheduleTick = () => {
  if (stopping) return;
  const mhActive = controller.getMode() === 'mh' && (mhStore.hasActiveWalkingSession() || Boolean(mhStore.getActiveShowingMessage()));
  tickTimer = setTimeout(async () => {
    if (controller.getMode() === 'mh') {
      await mhStore.tick().catch(() => {});
    }
    scheduleTick();
  }, mhActive ? 100 : 500);
  tickTimer.unref?.();
};

const schedulePoll = () => {
  if (stopping) return;
  const mode = controller.getMode();
  const showing =
    mode === 'mh' ? Boolean(mhStore.getActiveShowingMessage()) : Boolean(mlStore.getActiveShowingMessage());
  const active =
    showing || (mode === 'mh' ? mhStore.hasActiveWalkingSession() : mlStore.hasActiveFormalTrial());
  pollTimer = setTimeout(async () => {
    if (controller.getMode() === 'mh') {
      await mhStore.pollDevice().catch(() => {});
    } else {
      await mlStore.pollDevice().catch(() => {});
    }
    if (glassesMode === 'device') {
      await adapter.maintainConnection?.({ allowForegroundRecover: !showing }).catch(() => {});
    }
    schedulePoll();
  }, active ? 200 : 1000);
  pollTimer.unref?.();
};

if (glassesMode === 'device') {
  await adapter.probe?.().catch(() => {});
  await adapter.maintainConnection?.({ allowForegroundRecover: true }).catch(() => {});
  if (controller.getMode() === 'mh') {
    await mhStore.pollDevice().catch(() => {});
  } else {
    await mlStore.pollDevice().catch(() => {});
  }
}
scheduleTick();
schedulePoll();

server.listen(port, host, () => {
  const mhCards = mhStore.getCardDisplayConfig();
  const mlCards = mlStore.getCardDisplayConfig();
  console.log(`[dynamic-hub] A5 动态高低负荷统一整合工作台启动成功 (initial_mode=${controller.getMode()})`);
  console.log(`[dynamic-hub] 电脑统一中控台: http://127.0.0.1:${port}/admin`);
  for (const u of lanUrls) {
    console.log(`[dynamic-hub] 局域网中控台  : ${u.admin}`);
    console.log(`[dynamic-hub] 随行手机端    : ${u.mobile}`);
    console.log(`[dynamic-hub] B 点平板展台  : ${u.exhibit}`);
  }
  console.log(
    `[dynamic-hub] glasses_mode=${glassesMode}, MH width=${mhCards.width_px}px (${mhCards.loaded_count}/${mhCards.total_cards}), ML width=${mlCards.width_px}px (${mlCards.loaded_count}/${mlCards.total_cards})`,
  );
  console.log(`[dynamic-hub] MH DB=${mhDbPath}`);
  console.log(`[dynamic-hub] ML DB=${mlDbPath}`);
  if (glassesMode === 'device') {
    const prob = mhStore.deviceProblem();
    console.log(`[dynamic-hub] device_status=${prob ? `NOT READY (${prob})` : 'READY'}`);
  }
});

const shutdown = async () => {
  if (stopping) return;
  stopping = true;
  if (tickTimer) clearTimeout(tickTimer);
  if (pollTimer) clearTimeout(pollTimer);
  await new Promise<void>((r) => server.close(() => r()));
  await mhStore.close();
  await mlStore.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('message', (msg: any) => {
  if (msg && typeof msg === 'object' && msg.type === 'a5:shutdown') void shutdown();
});
