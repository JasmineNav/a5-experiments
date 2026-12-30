import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { GlassesEvent, GlassesReceipt, GlassesRequest } from '@a5/glasses/contracts.ts';
import { DISPLAY_DURATION_MS, validateMhContent } from '../src/content.ts';
import { loadCardAssetCatalog, type CardImageAsset } from '../src/card-assets.ts';
import { loadExhibitAssetCatalog } from '../src/exhibit-assets.ts';
import type { Stage3GlassesAdapter, Stage3ImageStatus } from '../src/image-glasses.ts';
import { Stage3MhStore } from '../src/store.ts';
import { createStage3MhApp } from '../src/app.ts';

class FakeDeviceAdapter implements Stage3GlassesAdapter {
  readonly supportsImageCards = true;
  ready = true;
  connected = true;
  busy = false;
  sentImages: { request: GlassesRequest; asset: CardImageAsset; widthPx: number }[] = [];
  private queuedEvents: GlassesEvent[] = [];
  private mono = 200_000;

  getStatus(): Stage3ImageStatus {
    return {
      source: 'device',
      connected: this.connected,
      ready: this.ready,
      busy: this.busy,
      image_protocol: true,
      transport: 'wireless',
      route: '192.168.1.197:5555',
      device_id: 'rayneo-x3-hw-mh-test',
      capabilities: {
        commands: ['show_text', 'show_image', 'prepare_image', 'confirm', 'cancel'],
        display_modes: ['timed', 'timed_confirmable'],
        text_duration_ms: { min: 1000, max: 60000 },
        tone: true,
        tone_presets: ['notification'],
      } as any,
      error: this.ready ? null : 'system_update_popup_blocking',
      protocol: 'glasses-display/2',
    };
  }

  async warmAudioHal(): Promise<void> {}
  async prepareCardImage(asset: CardImageAsset) {
    return {
      stimulus_id: asset.stimulus_id,
      image_sha256: asset.sha256,
      width: asset.source_width,
      height: asset.source_height,
      cached: true,
    };
  }
  async send(): Promise<GlassesReceipt> {
    throw new Error('should use sendImage');
  }
  async sendImage(request: GlassesRequest, asset: CardImageAsset, widthPx: number): Promise<GlassesReceipt> {
    this.sentImages.push({ request, asset, widthPx });
    this.busy = true;
    const now = Date.now();
    this.mono += 500;
    const drawnMono = this.mono;
    this.queuedEvents.push(
      {
        event_id: `${request.request_id}-drawn`,
        request_id: request.request_id,
        device_id: 'rayneo-x3-hw-mh-test',
        kind: 'drawn',
        device_wall_ms: now,
        device_monotonic_ms: drawnMono,
        clock_id: 'clk-mh-1',
        display_mode: request.display_mode,
      } as any,
      {
        event_id: `${request.request_id}-cue`,
        request_id: request.request_id,
        device_id: 'rayneo-x3-hw-mh-test',
        kind: 'cue_started',
        device_wall_ms: now + 8,
        device_monotonic_ms: drawnMono + 8,
        clock_id: 'clk-mh-1',
        display_mode: request.display_mode,
      } as any,
    );
    return {
      request_id: request.request_id,
      device_id: 'rayneo-x3-hw-mh-test',
      source: 'device',
      status: 'accepted',
      t_send: new Date(now).toISOString(),
      t_ack: new Date(now + 12).toISOString(),
      t_display: null,
      t_hide: null,
      display_time_source: 'unavailable',
      error: null,
      evidence: { render_type: 'image', image_sha256: asset.sha256, image_width_px: widthPx },
    };
  }
  async confirm(request: { request_id: string }): Promise<void> {
    this.busy = false;
    const now = Date.now();
    this.mono += 1500;
    const confMono = this.mono;
    this.queuedEvents.push(
      {
        event_id: `${request.request_id}-confirmed`,
        request_id: request.request_id,
        device_id: 'rayneo-x3-hw-mh-test',
        kind: 'confirmed',
        device_wall_ms: now,
        device_monotonic_ms: confMono,
        clock_id: 'clk-mh-1',
      } as any,
      {
        event_id: `${request.request_id}-hidden`,
        request_id: request.request_id,
        device_id: 'rayneo-x3-hw-mh-test',
        kind: 'hidden',
        device_wall_ms: now + 15,
        device_monotonic_ms: confMono + 15,
        clock_id: 'clk-mh-1',
        hide_reason: 'confirmed',
      } as any,
    );
  }
  async pollEvents(receive: (ev: GlassesEvent) => void): Promise<void> {
    const batch = this.queuedEvents.splice(0);
    for (const ev of batch) receive(ev);
  }
  async probe(): Promise<void> {}
  async reconnect(): Promise<void> {}
  async close(): Promise<void> {}
}

async function httpJson(baseUrl: string, path: string, method = 'GET', body?: unknown) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as any;
  return { status: res.status, data };
}

test('MH 内容双重平衡、6 位防组块编码、10 张透明卡与画组 X/Y 全量 40 张展品素材通过校验', () => {
  assert.deepEqual(validateMhContent(), []);

  const cards = loadCardAssetCatalog();
  assert.equal(cards.missing.length, 0);
  assert.equal(cards.invalid.length, 0);
  assert.equal(cards.assets.size, 10);
  for (const a of cards.assets.values()) {
    assert.equal(a.has_alpha, true, `${a.stimulus_id} 应为透明 PNG`);
  }

  const exhibits = loadExhibitAssetCatalog();
  assert.equal(exhibits.practice_ready, true);
  assert.equal(exhibits.group_status.X.ready, true);
  assert.equal(exhibits.group_status.Y.ready, true);
  assert.equal(exhibits.group_status.X.loaded_files, 20);
  assert.equal(exhibits.group_status.Y.loaded_files, 20);
});

test('MH 端到端全 10 轮流程（P01 画组 Y 与 ML 互补、6 位编号核对、ET0/ET2 全自动触发与三指标导出）', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'a5-mh-test-'));
  const dbPath = join(tmpDir, 'stage3-mh.sqlite');
  const adapter = new FakeDeviceAdapter();
  const store = new Stage3MhStore(dbPath, adapter, 'device', undefined, {
    renderMode: 'image',
    cardWidthPx: 295,
    et0DelayMs: 70,
    et2DelayMs: 80,
  });
  const app = createStage3MhApp(store);
  await new Promise<void>((r) => app.listen(0, '127.0.0.1', () => r()));
  const addr = app.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const created = await httpJson(baseUrl, '/api/sessions', 'POST', { participant_id: 'P01' });
    assert.equal(created.status, 201);
    const sid = created.data.session_id as string;
    assert.equal(created.data.exhibit_group, 'Y', 'P01 在 MH 中默认应分配画组 Y（与 ML 画组 X 互补）');

    await httpJson(baseUrl, `/api/sessions/${sid}/intro-complete`, 'POST', { event_id: `${sid}-intro` });
    const snap = store.getSession(sid).snapshot;

    for (let t = 0; t < 10; t += 1) {
      const plan = snap.plan[t];
      const stim = snap.stimuli[plan.stimulus_id];
      const ex = snap.exhibits[plan.exhibit_id];

      // 校验方向与 ML 互补：P01 MH 练习 A→C，试次 1 C→A，试次 2 A→C ...
      if (t === 0) assert.equal(plan.direction, 'A_TO_C');
      else assert.equal(plan.direction, t % 2 === 1 ? 'C_TO_A' : 'A_TO_C');
      assert.equal(ex.correct_number.length, 6, 'MH 藏品编号应为 6 位');

      const sentBeforeDepart = adapter.sentImages.length;
      const dep = await httpJson(baseUrl, `/api/sessions/${sid}/depart`, 'POST', {
        trial_index: t,
        event_id: `${sid}-dep-${t}`,
      });
      assert.equal(dep.status, 200);

      await new Promise((r) => setTimeout(r, 120));
      await store.flushPending();
      await store.pollDevice();

      if (plan.strategy === 'ET0') {
        assert.equal(adapter.sentImages.length, sentBeforeDepart + 1);
        const yRes = await httpJson(baseUrl, '/api/active/dismiss', 'POST', { key: 'Y', event_id: `${sid}-y-${t}` });
        assert.equal(yRes.data.action, 'dismissed');
        await store.pollDevice();
      } else {
        assert.equal(adapter.sentImages.length, sentBeforeDepart);
      }

      const exOpen = await httpJson(baseUrl, `/api/sessions/${sid}/exhibit-open`, 'POST', {
        trial_index: t,
        event_id: `${sid}-exopen-${t}`,
      });
      assert.equal(exOpen.data.exhibit_state, 'OPEN_CHOICE');
      assert.equal(exOpen.data.choice.numbers[0].value.length, 6);

      const sentBeforeSub = adapter.sentImages.length;
      await httpJson(baseUrl, `/api/sessions/${sid}/exhibit-submit`, 'POST', {
        trial_index: t,
        event_id: `${sid}-exsub-${t}`,
        painting_choice_side: ex.painting_correct_side,
        number_choice_side: ex.number_correct_side,
      });

      if (plan.strategy === 'ET2') {
        await new Promise((r) => setTimeout(r, 130));
        await store.flushPending();
        await store.pollDevice();
        assert.equal(adapter.sentImages.length, sentBeforeSub + 1);
        await httpJson(baseUrl, '/api/active/dismiss', 'POST', { key: 'Y', event_id: `${sid}-y2-${t}` });
        await store.pollDevice();
      }

      await httpJson(baseUrl, `/api/sessions/${sid}/arrival-end`, 'POST', {
        trial_index: t,
        event_id: `${sid}-arr-${t}`,
      });

      const isSilent = plan.strategy === 'ET3';
      await httpJson(baseUrl, `/api/sessions/${sid}/eval-part1`, 'POST', {
        trial_index: t,
        event_id: `${sid}-e1-${t}`,
        q1_interference: isSilent ? 1 : 3,
        q2_awareness: isSilent ? 'not_seen' : 'seen_clear',
        q2_1_choice: isSilent ? null : stim.q2_1_correct_option,
      });
      await httpJson(baseUrl, `/api/sessions/${sid}/eval-part2`, 'POST', {
        trial_index: t,
        event_id: `${sid}-e2-${t}`,
        q3_acceptability: isSilent ? 4 : 5,
        q4_preferred_strategy: 'ET2',
      });
    }

    const tlx = await httpJson(baseUrl, `/api/sessions/${sid}/nasa-tlx`, 'POST', {
      event_id: `${sid}-tlx`,
      scores: { mental: 4, physical: 2, temporal: 3, performance: 4, effort: 4, frustration: 2 },
    });
    assert.equal(tlx.data.participant.phase, 'COMPLETED');
    assert.equal(DISPLAY_DURATION_MS, 15000);

    const summaryCsv = await (await fetch(`${baseUrl}/api/export/summary.csv`)).text();
    assert.ok(summaryCsv.includes('strategy,ET3,3,3,0,0.0000,0,,0,0.0000'));
    assert.ok(summaryCsv.includes('strategy,ET0,3,3,3,1.0000,3,1.0000,3,1.0000'));
    assert.ok(summaryCsv.includes('strategy,ET2,3,3,3,1.0000,3,1.0000,3,1.0000'));
  } finally {
    await new Promise<void>((r) => app.close(() => r()));
    await store.close();
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
