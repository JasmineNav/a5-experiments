import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { MockGlassesAdapter } from '@a5/glasses/adapters/mock-glasses.ts';
import {
  ET2_DISPATCH_MS,
  READY_CUE_MS,
  STAGE1_END_MS,
} from '../../a5-stage3-mh-2back-workbench/src/content.ts';
import {
  Stage3Mh2BackStore,
  type ClientClockMeta,
  type Clock,
} from '../../a5-stage3-mh-2back-workbench/src/store.ts';
import { createStage3Mh2BackApp } from '../../a5-stage3-mh-2back-workbench/src/app.ts';
import { Stage3DynamicStore } from '../../a5-stage3-dynamic-workbench/src/store.ts';
import { createStage3DynamicApp } from '../../a5-stage3-dynamic-workbench/src/app.ts';
import { createDynamicHubApp } from '../src/app.ts';
import { saveMhSnapshot } from '../src/snapshot-saver.ts';

class FakeClock implements Clock {
  nowMono = 10_000;
  nowWall = Date.parse('2026-12-29T08:00:00.000Z');
  mono() {
    return this.nowMono;
  }
  wall() {
    return this.nowWall;
  }
  advance(ms: number) {
    this.nowMono += ms;
    this.nowWall += ms;
  }
}

function phoneClk(ms: number, pageId = 'phone-test'): ClientClockMeta {
  return {
    clock_source: 'phone_audio_mono',
    client_page_id: pageId,
    client_mono_ms: ms,
    client_wall_ms: 1_700_000_000_000 + ms,
  };
}

async function getJson(url: string, init?: RequestInit): Promise<{ status: number; data: any }> {
  const res = await fetch(url, init);
  const data = (await res.json()) as any;
  return { status: res.status, data };
}

async function setupHub() {
  const dir = mkdtempSync(join(tmpdir(), 'a5-dynamic-hub-test-'));
  const clock = new FakeClock();
  const adapter = new MockGlassesAdapter();
  const mhStore = new Stage3Mh2BackStore(join(dir, 'mh.sqlite'), adapter, 'mock', {
    renderMode: 'text',
    clock,
  });
  const mlStore = new Stage3DynamicStore(join(dir, 'ml.sqlite'), adapter, 'mock');
  const mhExportsDir = join(dir, 'mh-exports');
  const mlExportsDir = join(dir, 'ml-exports');

  const mhApp = createStage3Mh2BackApp(mhStore, { lanUrls: [] });
  const mlApp = createStage3DynamicApp(mlStore, { lanUrls: [] });
  const { server, controller } = createDynamicHubApp({
    mhStore,
    mlStore,
    mhApp,
    mlApp,
    mhExportsDir,
    mlExportsDir,
    lanUrls: [],
    initialMode: 'mh',
  });

  // Wire MH auto-save listener identical to server.ts
  const seen = new Map<string, string>();
  mhStore.subscribe((sid) => {
    const s = mhStore.listSessions().find((x) => x.session_id === sid);
    if (!s) return;
    const fp = `${s.phase}|${s.trials.map((t) => `${t.eval_part1?.q1_interference ?? ''}:${t.eval_part2?.q3_acceptability ?? ''}`).join(',')}|${s.nasa_tlx ? 'tlx' : ''}`;
    if (seen.get(sid) === fp) return;
    seen.set(sid, fp);
    if (s.nasa_tlx || s.trials.some((t) => t.eval_part1 || t.eval_part2)) {
      const saved = saveMhSnapshot(mhStore, mhExportsDir, sid, 'auto');
      controller.setLastSnapshot('mh', saved);
    }
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const cleanup = async () => {
    await new Promise<void>((r) => server.close(() => r()));
    await mhStore.close();
    await mlStore.close();
    rmSync(dir, { recursive: true, force: true });
  };

  return { dir, clock, baseUrl, mhStore, mlStore, mhExportsDir, mlExportsDir, controller, cleanup };
}

test('Unified Hub switches cleanly between MH (2-back) and ML (5-digit backward) on one port', async () => {
  const { baseUrl, cleanup } = await setupHub();
  try {
    const st1 = await getJson(`${baseUrl}/api/hub/status`);
    assert.equal(st1.status, 200);
    assert.equal(st1.data.active_mode, 'mh');

    const adminMh = await (await fetch(`${baseUrl}/admin`)).text();
    assert.match(adminMh, /<meta name="a5-hub-mode" content="mh" \/>/);
    assert.match(adminMh, /\/hub\/hub-shim\.js/);
    assert.match(adminMh, /\/mh\/public\/admin\.js/);

    const exhibitStandby = await (await fetch(`${baseUrl}/exhibit`)).text();
    assert.match(exhibitStandby, /B 点平板展台当前待机/);

    const mhBoot = await getJson(`${baseUrl}/mh/api/bootstrap`);
    assert.equal(mhBoot.data.experiment_id, 'a5_stage3_mh_2back_v1');

    const mlMeta = await getJson(`${baseUrl}/ml/api/meta`);
    assert.equal(mlMeta.data.experiment_id, 'a5-stage3-dynamic-unified-v1');

    const sw = await getJson(`${baseUrl}/api/hub/mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'ml' }),
    });
    assert.equal(sw.status, 200);
    assert.equal(sw.data.active_mode, 'ml');

    const adminMl = await (await fetch(`${baseUrl}/admin`)).text();
    assert.match(adminMl, /<meta name="a5-hub-mode" content="ml" \/>/);
    assert.match(adminMl, /<option value="MH" selected>动态低负荷/);
    assert.match(adminMl, /\/ml\/admin\.js/);

    const exhibitLive = await (await fetch(`${baseUrl}/exhibit`)).text();
    assert.match(exhibitLive, /\/ml\/exhibit\.js/);
    assert.match(exhibitLive, /exhibit-stage-v2/);

    const swBack = await getJson(`${baseUrl}/api/hub/mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'mh' }),
    });
    assert.equal(swBack.status, 200);
    assert.equal(swBack.data.active_mode, 'mh');
  } finally {
    await cleanup();
  }
});

test('MH auto-save triggers on eval submission and manual save button writes full local snapshots', async () => {
  const { baseUrl, clock, mhStore, mhExportsDir, cleanup } = await setupHub();
  try {
    const created = await getJson(`${baseUrl}/mh/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ participant_id: 'P05' }),
    });
    const sid = created.data.session.session_id as string;
    assert.ok(sid.startsWith('P05-'));

    // Walk practice trial (ET2) with Plan B unlock and submit eval_part1 & eval_part2
    mhStore.enterTrialContext(sid, 0);
    mhStore.startCurrentTrial(sid, phoneClk(1000));

    clock.advance(STAGE1_END_MS);
    mhStore.markStage1Ended(sid, phoneClk(1000 + STAGE1_END_MS));

    clock.advance(ET2_DISPATCH_MS - STAGE1_END_MS);
    await mhStore.tick();
    await mhStore.pollDevice();

    clock.advance(READY_CUE_MS - ET2_DISPATCH_MS + 4500);
    mhStore.markReadyCueEnded(sid, phoneClk(1000 + READY_CUE_MS + 4500));
    await mhStore.dismissActiveGlasses(sid, 'user_y_key', phoneClk(1000 + READY_CUE_MS + 4600));
    await mhStore.pollDevice();

    mhStore.recordKeypadEvent(sid, {
      key: 'N',
      edge: 'down',
      is_repeat: false,
      phase_at_client: 'STAGE_BOUNDARY',
      stage_at_client: null,
      client: phoneClk(1000 + READY_CUE_MS + 5000),
    });
    mhStore.markStage2Completed(sid, phoneClk(1000 + READY_CUE_MS + 65000));
    mhStore.submitEvalPart1(sid, { q1_interference: 2, q2_notice: 'A', q2_1_choice: 'A' });
    mhStore.submitEvalPart2(sid, { q3_acceptability: 5, q4_preference: 'ET2' });

    const statusAfterAuto = await getJson(`${baseUrl}/api/hub/status`);
    assert.equal(statusAfterAuto.data.mh.last_snapshot.trigger, 'auto');
    assert.equal(statusAfterAuto.data.mh.last_snapshot.participant_id, 'P05');
    assert.ok(existsSync(join(mhExportsDir, 'latest_all', 'trials_summary.csv')));
    assert.ok(existsSync(join(statusAfterAuto.data.mh.last_snapshot.snapshot_dir, 'participant_summary.md')));
    assert.ok(existsSync(join(statusAfterAuto.data.mh.last_snapshot.snapshot_dir, 'participant_report.json')));

    const md = readFileSync(join(statusAfterAuto.data.mh.last_snapshot.snapshot_dir, 'participant_summary.md'), 'utf8');
    assert.match(md, /动态高负荷（MH · 2-back）被试作答快照：P05/);
    assert.match(md, /\| 0 \(练\) \| PRAC-ET2 \|/);

    const report = await getJson(`${baseUrl}/api/hub/report?mode=mh&session_id=${encodeURIComponent(sid)}`);
    assert.equal(report.data.participant_id, 'P05');
    assert.equal(report.data.trials[0].q1_interference, 2);
    assert.equal(report.data.trials[0].q3_acceptability, 5);
    assert.equal(report.data.trials[0].q4_preference, 'ET2');

    const manualRes = await getJson(`${baseUrl}/api/hub/save-snapshot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'mh', session_id: sid }),
    });
    assert.equal(manualRes.data.ok, true);
    assert.equal(manualRes.data.snapshot.trigger, 'manual');
    assert.ok(manualRes.data.snapshot.files_written.length >= 10);
  } finally {
    await cleanup();
  }
});

test('ML mode manual save & live report work cleanly with 5-digit backward sessions', async () => {
  const { baseUrl, mlExportsDir, cleanup } = await setupHub();
  try {
    await getJson(`${baseUrl}/api/hub/mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'ml' }),
    });

    const created = await getJson(`${baseUrl}/ml/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ participant_id: 'P07', load_condition: 'MH', exhibit_group: 'X' }),
    });
    const sid = created.data.session_id as string;
    assert.ok(sid.startsWith('P07-MH-'));

    const manualRes = await getJson(`${baseUrl}/api/hub/save-snapshot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'ml', session_id: sid }),
    });
    assert.equal(manualRes.data.ok, true);
    assert.equal(manualRes.data.snapshot.mode, 'ml');
    assert.equal(manualRes.data.snapshot.participant_id, 'P07');
    assert.ok(existsSync(join(mlExportsDir, 'latest_all', 'all_trials.csv')));
    assert.ok(existsSync(join(manualRes.data.snapshot.snapshot_dir, 'participant_summary.md')));

    const report = await getJson(`${baseUrl}/api/hub/report?mode=ml&session_id=${encodeURIComponent(sid)}`);
    assert.equal(report.data.participant_id, 'P07');
    assert.equal(report.data.extra_meta.load_condition, 'MH');
  } finally {
    await cleanup();
  }
});
