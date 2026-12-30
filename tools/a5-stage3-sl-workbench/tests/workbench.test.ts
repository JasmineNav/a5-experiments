import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import type { GlassesEvent, GlassesReceipt, GlassesRequest } from '@a5/glasses/contracts.ts';
import { createStage3SlApp } from '../src/app.ts';
import { CARDS_DIR, DEFAULT_CARD_WIDTH_PX, loadCardAssetCatalog, type CardImageAsset } from '../src/card-assets.ts';
import {
  EXPERIMENT_ID,
  SL_STIMULI,
  SL_TASK_SETS,
  TASK_SET_BY_ID,
  buildSlPlanForParticipant,
  validateTaskSets,
} from '../src/content.ts';
import type { Stage3GlassesAdapter, Stage3ImageStatus } from '../src/image-glasses.ts';
import { Stage3SlStore, type Clock } from '../src/store.ts';

class FakeClock implements Clock {
  private w: number;
  private m: number;
  constructor(wall = 1_760_000_000_000, mono = 10_000) {
    this.w = wall;
    this.m = mono;
  }
  wall(): number {
    return this.w;
  }
  mono(): number {
    return this.m;
  }
  advance(ms: number): void {
    this.w += ms;
    this.m += ms;
  }
}

class FakeDeviceImageAdapter implements Stage3GlassesAdapter {
  readonly supportsImageCards = true;
  private ready = true;
  private deviceMono = 500_000;
  private pendingEvents: GlassesEvent[] = [];
  readonly sentImages: { request: GlassesRequest; asset: CardImageAsset; widthPx: number }[] = [];
  readonly sentTexts: GlassesRequest[] = [];
  readonly confirmCalls: string[] = [];
  failFirstConfirmWithNotConfirmable = false;
  private failedOnce = false;
  warmCalls = 0;

  setReady(v: boolean): void {
    this.ready = v;
  }

  getStatus(): Stage3ImageStatus {
    return {
      source: 'device',
      device_id: 'fake-rayneo-x3',
      ready: this.ready,
      connected: this.ready,
      busy: false,
      image_protocol: true,
      capabilities: {
        commands: ['show_text', 'show_image', 'prepare_image', 'image_storage', 'confirm', 'cancel', 'play_tone'],
        display_modes: ['timed', 'confirm_until_ack', 'timed_confirmable'],
        tone: true,
        tone_presets: ['notification'],
        text_duration_ms: { min: 1000, max: 60000 },
      } as any,
      error: this.ready ? null : 'fake disconnected',
    };
  }

  async warmAudioHal(): Promise<void> {
    this.warmCalls += 1;
  }

  async send(request: GlassesRequest): Promise<GlassesReceipt> {
    this.sentTexts.push(request);
    return this.emitShownReceipt(request);
  }

  async sendImage(request: GlassesRequest, asset: CardImageAsset, widthPx: number): Promise<GlassesReceipt> {
    this.sentImages.push({ request, asset, widthPx });
    return this.emitShownReceipt(request);
  }

  private emitShownReceipt(request: GlassesRequest): GlassesReceipt {
    const drawnMono = (this.deviceMono += 1000);
    const cueMono = drawnMono + 8;
    const nowWall = Date.now();
    this.pendingEvents.push(
      {
        event_id: `ev-drawn-${request.request_id}`,
        request_id: request.request_id,
        device_id: 'fake-rayneo-x3',
        kind: 'drawn',
        device_wall_ms: nowWall,
        device_monotonic_ms: drawnMono,
        clock_id: 'clk-fake-1',
        error: null,
      },
      {
        event_id: `ev-cue-${request.request_id}`,
        request_id: request.request_id,
        device_id: 'fake-rayneo-x3',
        kind: 'cue_started',
        device_wall_ms: nowWall + 8,
        device_monotonic_ms: cueMono,
        clock_id: 'clk-fake-1',
        error: null,
      },
    );
    return {
      request_id: request.request_id,
      status: 'accepted',
      source: 'device',
      device_id: 'fake-rayneo-x3',
      t_send: new Date(nowWall).toISOString(),
      t_ack: new Date(nowWall + 5).toISOString(),
      t_display: null,
      t_hide: null,
      display_time_source: 'device_reported',
      error: null,
    };
  }

  async confirm(req: { request_id: string; device_id?: string }): Promise<void> {
    this.confirmCalls.push(req.request_id);
    if (this.failFirstConfirmWithNotConfirmable && !this.failedOnce) {
      this.failedOnce = true;
      throw new Error('device_not_confirmable');
    }
    const confMono = (this.deviceMono += 1800);
    const hideMono = confMono + 2;
    const nowWall = Date.now();
    this.pendingEvents.push(
      {
        event_id: `ev-conf-${req.request_id}`,
        request_id: req.request_id,
        device_id: 'fake-rayneo-x3',
        kind: 'confirmed',
        device_wall_ms: nowWall,
        device_monotonic_ms: confMono,
        clock_id: 'clk-fake-1',
        error: null,
      },
      {
        event_id: `ev-hide-${req.request_id}`,
        request_id: req.request_id,
        device_id: 'fake-rayneo-x3',
        kind: 'hidden',
        hide_reason: 'confirmed',
        device_wall_ms: nowWall + 2,
        device_monotonic_ms: hideMono,
        clock_id: 'clk-fake-1',
        error: null,
      },
    );
  }

  async pollEvents(receive: (event: GlassesEvent) => void): Promise<void> {
    const out = this.pendingEvents;
    this.pendingEvents = [];
    for (const ev of out) receive(ev);
  }

  async close(): Promise<void> {}
}

function makeMockAdapter(): Stage3GlassesAdapter {
  return {
    getStatus: () => ({
      source: 'mock',
      ready: true,
      connected: true,
      error: null,
    }),
    async send(request: GlassesRequest): Promise<GlassesReceipt> {
      const now = Date.now();
      return {
        request_id: request.request_id,
        status: 'accepted',
        source: 'mock',
        t_send: new Date(now).toISOString(),
        t_ack: new Date(now).toISOString(),
        t_display: new Date(now).toISOString(),
        t_hide: new Date(now + 15000).toISOString(),
        display_time_source: 'mock',
        error: null,
      };
    },
    async confirm(): Promise<void> {},
    async pollEvents(): Promise<void> {},
    async close() {},
  };
}

async function startTestServer(store: Stage3SlStore) {
  const server = createStage3SlApp(store);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    async json(path: string, init?: RequestInit) {
      const res = await fetch(`${baseUrl}${path}`, {
        ...init,
        headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
      });
      const data = (await res.json()) as any;
      return { status: res.status, data };
    },
    async text(path: string) {
      const res = await fetch(`${baseUrl}${path}`);
      const raw = Buffer.from(await res.arrayBuffer());
      return { status: res.status, contentType: res.headers.get('content-type') ?? '', text: raw.toString('utf8'), raw };
    },
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

async function sleep(ms: number) {
  await new Promise((r) => setTimeout(r, ms));
}

describe('A5 Stage 3 SL Workbench — 材料、排班与卡片校验', () => {
  it('10 套物料加总清单与 10 条通知材料全部通过校验，且 10 张透明 PNG 已就位', () => {
    assert.doesNotThrow(() => validateTaskSets());
    assert.equal(SL_TASK_SETS.length, 10);
    assert.equal(SL_STIMULI.length, 10);

    // A-D 答案均衡：A2 / B2 / C2 / D3，且第 5 项固定为 不记得／不确定
    const formal = SL_STIMULI.filter((s) => s.value_tier !== 'PRACTICE');
    assert.equal(formal.length, 9);
    const letters = ['A', 'B', 'C', 'D'] as const;
    const counts: Record<string, number> = { A: 0, B: 0, C: 0, D: 0 };
    for (const s of formal) {
      const idx = s.q2_1_options.indexOf(s.q2_1_correct_option);
      assert.ok(idx >= 0 && idx <= 3, `${s.id} correct option must be in A-D`);
      counts[letters[idx]] += 1;
      assert.equal(s.q2_1_options[4], '不记得／不确定');
    }
    assert.deepEqual(counts, { A: 2, B: 2, C: 2, D: 3 });

    // 核对已采纳修订的 4 条关键文案
    assert.equal(SL_STIMULI.find((s) => s.id === 'SL-H1')?.q2_1_options[3], '东门');
    assert.equal(SL_STIMULI.find((s) => s.id === 'SL-H1')?.q2_1_correct_option, '东门');
    assert.equal(SL_STIMULI.find((s) => s.id === 'SL-H3')?.q2_1_options[2], '14:15');
    assert.equal(SL_STIMULI.find((s) => s.id === 'SL-H3')?.q2_1_correct_option, '14:15');
    assert.match(SL_STIMULI.find((s) => s.id === 'SL-M3')?.glasses_text ?? '', /出票成功/);
    assert.match(SL_STIMULI.find((s) => s.id === 'SL-L2')?.glasses_text ?? '', /神奇海洋/);
    assert.deepEqual(SL_STIMULI.find((s) => s.id === 'SL-L2')?.q2_1_options, [
      '领取海洋拼图',
      '清理海域垃圾',
      '解锁海洋图鉴',
      '查看海洋生物',
      '不记得／不确定',
    ]);

    // 核对 Codex 导出的 10 张 PNG 已在仓库目录就绪
    const catalog = loadCardAssetCatalog(CARDS_DIR);
    assert.equal(catalog.total_expected, 10);
    assert.equal(catalog.assets.size, 10);
    assert.deepEqual(catalog.missing_ids, []);
    assert.deepEqual(catalog.invalid_errors, []);
    for (const asset of catalog.assets.values()) {
      assert.equal(asset.source_width, 844);
      assert.ok(
        asset.source_height === 312 || asset.source_height === 396 || asset.source_height === 398,
        `unexpected height ${asset.source_height}`,
      );
    }
  });

  it('P01—P05 正式排班与单表排班完全一致，且每名被试覆盖全部 9 条件与 9 刺激', () => {
    const expectedP01 = [
      ['L-ET3', 'SL-L2'],
      ['M-ET3', 'SL-M2'],
      ['H-ET2', 'SL-H1'],
      ['L-ET0', 'SL-L3'],
      ['M-ET2', 'SL-M1'],
      ['L-ET2', 'SL-L1'],
      ['H-ET0', 'SL-H3'],
      ['M-ET0', 'SL-M3'],
      ['H-ET3', 'SL-H2'],
    ];
    const p01 = buildSlPlanForParticipant('P01');
    assert.equal(p01.length, 10);
    assert.equal(p01[0].is_practice, true);
    assert.equal(p01[0].stimulus_id, 'SL-P0');
    assert.deepEqual(
      p01.slice(1).map((t) => [t.condition_code, t.stimulus_id]),
      expectedP01,
    );

    const expectedP05First3 = [
      ['H-ET0', 'SL-H1'],
      ['M-ET2', 'SL-M2'],
      ['H-ET3', 'SL-H3'],
    ];
    const p05 = buildSlPlanForParticipant('P05');
    assert.deepEqual(
      p05.slice(1, 4).map((t) => [t.condition_code, t.stimulus_id]),
      expectedP05First3,
    );

    for (const pid of ['P01', 'P02', 'P03', 'P04', 'P05', 'P06', 'P07', 'P08', 'P09', 'P10', 'TEST']) {
      const plan = buildSlPlanForParticipant(pid);
      assert.equal(plan.length, 10);
      const formal = plan.slice(1);
      assert.equal(new Set(formal.map((t) => t.condition_code)).size, 9);
      assert.equal(new Set(formal.map((t) => t.stimulus_id)).size, 9);
      assert.equal(new Set(formal.map((t) => t.task_set_id)).size, 9);
    }
  });
});

describe('A5 Stage 3 SL Workbench — 空卡片目录容错、真机严守与热重载', () => {
  it('空卡片目录时 Mock 可演练，真机模式严格拒绝建会话，导图后热重载立即就绪', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'a5-sl-empty-cards-'));
    const emptyCardsDir = join(dir, 'cards');
    const mockDb = join(dir, 'mock.sqlite');
    const devDb = join(dir, 'dev.sqlite');

    try {
      // 1) Mock 模式下即使卡片目录为空也可启动并建会话预演
      const mockStore = new Stage3SlStore(mockDb, makeMockAdapter(), 'mock', new FakeClock(), {
        cardsDir: emptyCardsDir,
      });
      assert.equal(mockStore.getCardDisplayConfig().loaded_count, 0);
      assert.equal(mockStore.deviceProblem(), null);
      const mockCreated = mockStore.createSession('TEST');
      assert.ok(mockCreated.session_id);
      await mockStore.close();

      // 2) Device 图片模式下缺少 PNG 时严禁建会话或发手动测试，绝不静默降级为文本
      const devAdapter = new FakeDeviceImageAdapter();
      const devStore = new Stage3SlStore(devDb, devAdapter, 'device', new FakeClock(), {
        cardsDir: emptyCardsDir,
      });
      const srv = await startTestServer(devStore);
      try {
        const meta1 = await srv.json('/api/meta');
        assert.equal(meta1.status, 200);
        assert.equal(meta1.data.card_display.ready_all_cards, false);
        assert.equal(meta1.data.card_display.missing_ids.length, 10);
        assert.match(String(meta1.data.device_problem), /尚未齐全/);

        const createBlocked = await srv.json('/api/sessions', {
          method: 'POST',
          body: JSON.stringify({ participant_id: 'P01' }),
        });
        assert.equal(createBlocked.status, 400);
        assert.match(String(createBlocked.data.error), /未就绪/);

        const card404 = await srv.json('/cards/SL-H1.png');
        assert.equal(card404.status, 404);

        // 3) 放入全部 10 张 PNG 后，通过 /api/device/reload-cards 热重载无需重启
        const { mkdirSync } = await import('node:fs');
        mkdirSync(emptyCardsDir, { recursive: true });
        for (const stim of SL_STIMULI) {
          copyFileSync(join(CARDS_DIR, `${stim.id}.png`), join(emptyCardsDir, `${stim.id}.png`));
        }

        const reloaded = await srv.json('/api/device/reload-cards', { method: 'POST', body: '{}' });
        assert.equal(reloaded.status, 200);
        assert.equal(reloaded.data.card_display.ready_all_cards, true);
        assert.equal(reloaded.data.card_display.loaded_count, 10);
        assert.equal(reloaded.data.device_problem, null);

        const card200 = await fetch(`${srv.baseUrl}/cards/SL-H1.png`);
        assert.equal(card200.status, 200);
        assert.equal(card200.headers.get('content-type'), 'image/png');

        const createOk = await srv.json('/api/sessions', {
          method: 'POST',
          body: JSON.stringify({ participant_id: 'P01' }),
        });
        assert.equal(createOk.status, 201);
        assert.equal(createOk.data.participant_id, 'P01');
      } finally {
        await srv.close();
        await devStore.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('A5 Stage 3 SL Workbench — 端到端全流程、时机精确触发、Esc 恢复与导出', () => {
  it('完整跑通 P01（1 练习 + 9 正式试次 + NASA-TLX），验证 ET0/ET2/ET3、Q2-1 门控、反向计分与导出', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'a5-sl-e2e-'));
    const dbPath = join(dir, 'stage3-sl.sqlite');
    const clock = new FakeClock();
    const adapter = new FakeDeviceImageAdapter();
    adapter.failFirstConfirmWithNotConfirmable = true; // 验证单次重试机制
    const store = new Stage3SlStore(dbPath, adapter, 'device', clock, {
      cardsDir: CARDS_DIR,
      et0DelayMs: 50,
    });
    const srv = await startTestServer(store);

    try {
      // 健康与静态路由检查
      const health = await srv.json('/api/health');
      assert.equal(health.status, 200);
      assert.equal(health.data.experiment_id, EXPERIMENT_ID);
      assert.equal(health.data.card_display.ready_all_cards, true);
      for (const route of ['/', '/sl', '/admin', '/style.css', '/sl.js', '/admin.js']) {
        const r = await srv.text(route);
        assert.equal(r.status, 200, `GET ${route} should be 200`);
      }

      // 创建 P01 会话
      const created = await srv.json('/api/sessions', {
        method: 'POST',
        body: JSON.stringify({ participant_id: 'P01' }),
      });
      assert.equal(created.status, 201);
      const sessionId: string = created.data.session_id;
      let view = created.data.view;
      assert.equal(view.phase, 'INTRO');

      let clientMono = 1000;
      const clientTiming = () => {
        clientMono += 400;
        return { page_id: 'page-p01-main', mono_ms: clientMono, wall_ms: clock.wall() };
      };

      // 完成说明页
      const introRes = await srv.json(`/api/sessions/${sessionId}/intro-complete`, {
        method: 'POST',
        body: JSON.stringify({ event_id: 'ev-intro', client: clientTiming() }),
      });
      assert.equal(introRes.status, 200);
      view = introRes.data;
      assert.equal(view.phase, 'TRIAL_CONTEXT');

      let seq = 0;
      let checkedMissingQ21 = false;
      const nextEv = (tag: string) => `ev-${++seq}-${tag}`;

      // 逐轮跑完 10 轮（0=练习 + 1..9=正式）
      for (let t = 0; t < 10; t++) {
        assert.equal(view.phase, 'TRIAL_CONTEXT');
        assert.equal(view.current_trial_index, t);
        const strategy = store.getSession(sessionId).trials[t].plan.strategy;
        const taskSet = TASK_SET_BY_ID.get(view.task_set_id)!;
        assert.ok(taskSet);

        clock.advance(3500);
        const s1Start = await srv.json(`/api/sessions/${sessionId}/stage1-start`, {
          method: 'POST',
          body: JSON.stringify({ event_id: nextEv('s1start'), trial_index: t, client: clientTiming() }),
        });
        assert.equal(s1Start.status, 200);
        view = s1Start.data;
        assert.equal(view.phase, 'TRIAL_STAGE1');

        // 仅在第 0 轮额外验证顺序锁定（跳行提交被幂等忽略不改状态）与提前提交拦截（400）
        if (t === 0) {
          const skipRow = await srv.json(`/api/sessions/${sessionId}/row-submit`, {
            method: 'POST',
            body: JSON.stringify({
              event_id: nextEv('bad-row'),
              trial_index: t,
              stage_index: 1,
              row_index: 2,
              value: 50,
              client: clientTiming(),
            }),
          });
          assert.equal(skipRow.status, 200);
          assert.equal(skipRow.data.stage.current_row_index, 0);
          assert.equal(skipRow.data.stage.rows[2].state, 'upcoming');
          assert.equal(skipRow.data.stage.rows[2].submitted_value, null);

          const earlyComplete = await srv.json(`/api/sessions/${sessionId}/stage-complete`, {
            method: 'POST',
            body: JSON.stringify({
              event_id: nextEv('early-s1'),
              trial_index: t,
              stage_index: 1,
              client: clientTiming(),
            }),
          });
          assert.equal(earlyComplete.status, 400);
        }

        const sentBeforeTrial = adapter.sentImages.length;

        // 逐行提交第一阶段 6 行
        for (let r = 0; r < 6; r++) {
          const rowSpec = taskSet.stage1.rows[r];
          clock.advance(1200);
          await srv.json(`/api/sessions/${sessionId}/client-event`, {
            method: 'POST',
            body: JSON.stringify({
              event_id: nextEv(`s1-fi-${r}`),
              kind: 'row_first_input',
              trial_index: t,
              stage_index: 1,
              row_index: r,
              client: clientTiming(),
            }),
          });
          const rSub = await srv.json(`/api/sessions/${sessionId}/row-submit`, {
            method: 'POST',
            body: JSON.stringify({
              event_id: nextEv(`s1-r${r}`),
              trial_index: t,
              stage_index: 1,
              row_index: r,
              value: rowSpec.answer,
              client: clientTiming(),
            }),
          });
          assert.equal(rSub.status, 200);
          view = rSub.data;

          // ET0：第 2 行 (r===1) 提交后等待 >50ms，验证图片发送并立即按 Esc 关闭
          if (strategy === 'ET0' && r === 1) {
            await sleep(100);
            await store.flushPending();
            await store.pollDevice();
            assert.equal(adapter.sentImages.length, sentBeforeTrial + 1, `ET0 trial ${t} should dispatch image`);
            assert.equal(adapter.sentImages[adapter.sentImages.length - 1].widthPx, DEFAULT_CARD_WIDTH_PX);

            const dis = await srv.json(`/api/sessions/${sessionId}/dismiss`, {
              method: 'POST',
              body: JSON.stringify({
                event_id: nextEv('esc-et0'),
                trial_index: t,
                client: clientTiming(),
              }),
            });
            assert.equal(dis.status, 200);
            assert.equal(dis.data.status, 'dismiss_confirm_accepted');
            await store.pollDevice();
          }
        }

        assert.equal(view.stage.all_rows_locked, true);
        if (strategy === 'ET2' || strategy === 'ET3') {
          assert.equal(adapter.sentImages.length, sentBeforeTrial, `${strategy} must not send during stage 1 rows`);
        }

        // 点击「提交并继续」进入阶段过渡页
        clock.advance(500);
        const s1Done = await srv.json(`/api/sessions/${sessionId}/stage-complete`, {
          method: 'POST',
          body: JSON.stringify({
            event_id: nextEv('s1-done'),
            trial_index: t,
            stage_index: 1,
            client: clientTiming(),
          }),
        });
        assert.equal(s1Done.status, 200);
        view = s1Done.data;
        assert.equal(view.phase, 'TRIAL_TRANSITION');

        await store.flushPending();
        await store.pollDevice();

        if (strategy === 'ET2') {
          assert.equal(adapter.sentImages.length, sentBeforeTrial + 1, `ET2 trial ${t} should send on stage1 complete`);
          clock.advance(1600);
          const dis2 = await srv.json(`/api/sessions/${sessionId}/dismiss`, {
            method: 'POST',
            body: JSON.stringify({
              event_id: nextEv('esc-et2'),
              trial_index: t,
              client: clientTiming(),
            }),
          });
          assert.equal(dis2.status, 200);
          assert.equal(dis2.data.status, 'dismiss_confirm_accepted');
          await store.pollDevice();
        } else if (strategy === 'ET3') {
          assert.equal(adapter.sentImages.length, sentBeforeTrial, 'ET3 must stay completely silent');
        }

        // 主动点击「进入第二阶段」
        clock.advance(2200);
        const s2Start = await srv.json(`/api/sessions/${sessionId}/stage2-start`, {
          method: 'POST',
          body: JSON.stringify({
            event_id: nextEv('s2-start'),
            trial_index: t,
            client: clientTiming(),
          }),
        });
        assert.equal(s2Start.status, 200);
        view = s2Start.data;
        assert.equal(view.phase, 'TRIAL_STAGE2');

        // 逐行提交第二阶段 6 行
        for (let r = 0; r < 6; r++) {
          const rowSpec = taskSet.stage2.rows[r];
          clock.advance(1000);
          await srv.json(`/api/sessions/${sessionId}/client-event`, {
            method: 'POST',
            body: JSON.stringify({
              event_id: nextEv(`s2-fi-${r}`),
              kind: 'row_first_input',
              trial_index: t,
              stage_index: 2,
              row_index: r,
              client: clientTiming(),
            }),
          });
          const rSub = await srv.json(`/api/sessions/${sessionId}/row-submit`, {
            method: 'POST',
            body: JSON.stringify({
              event_id: nextEv(`s2-r${r}`),
              trial_index: t,
              stage_index: 2,
              row_index: r,
              value: rowSpec.answer,
              client: clientTiming(),
            }),
          });
          assert.equal(rSub.status, 200);
          view = rSub.data;
        }

        // 完成第二阶段 -> 进入单试次评价
        const s2Done = await srv.json(`/api/sessions/${sessionId}/stage-complete`, {
          method: 'POST',
          body: JSON.stringify({
            event_id: nextEv('s2-done'),
            trial_index: t,
            stage_index: 2,
            client: clientTiming(),
          }),
        });
        assert.equal(s2Done.status, 200);
        view = s2Done.data;
        assert.equal(view.phase, 'TRIAL_EVAL');

        // 在首个正式 ET0 试次验证 Q2=seen_clear 时漏答 Q2-1 会被服务端拦截
        if (strategy === 'ET0' && t > 0 && !checkedMissingQ21) {
          checkedMissingQ21 = true;
          const missingQ21 = await srv.json(`/api/sessions/${sessionId}/eval-submit`, {
            method: 'POST',
            body: JSON.stringify({
              event_id: nextEv('bad-eval'),
              trial_index: t,
              q1_interference: 3,
              q2_awareness: 'seen_clear',
              q2_1_choice: null,
              q3_acceptability: 4,
              q4_preferred_strategy: 'ET0',
              client: clientTiming(),
            }),
          });
          assert.equal(missingQ21.status, 400);
        }

        const evalRes = await srv.json(`/api/sessions/${sessionId}/eval-submit`, {
          method: 'POST',
          body: JSON.stringify({
            event_id: nextEv('eval'),
            trial_index: t,
            q1_interference: strategy === 'ET3' ? 1 : 2,
            q2_awareness: strategy === 'ET3' ? 'not_seen' : 'seen_clear',
            q2_1_choice: strategy === 'ET3' ? null : view.eval_prompt.part1.q2_1.options[0],
            q3_acceptability: 4,
            q4_preferred_strategy: strategy,
            client: clientTiming(),
          }),
        });
        assert.equal(evalRes.status, 200);
        view = evalRes.data;
      }

      // 第 9 轮正式结束后进入 NASA-TLX
      assert.equal(view.phase, 'NASA_TLX');
      assert.equal(adapter.sentImages.length, 7, '1 practice + 3 ET0 + 3 ET2 = 7 image dispatches');
      assert.equal(adapter.sentTexts.length, 0, 'Zero text fallbacks in device image mode');
      assert.ok(adapter.warmCalls >= 7, 'Audio HAL prewarm called before dispatches');

      // 提交与 SH 完全同构的 NASA-TLX（performance=5 -> 反向为 1 -> 均值 1.5）
      const tlxRes = await srv.json(`/api/sessions/${sessionId}/nasa-tlx`, {
        method: 'POST',
        body: JSON.stringify({
          event_id: 'ev-tlx',
          scores: {
            mental: 2,
            physical: 1,
            temporal: 2,
            performance: 5,
            effort: 2,
            frustration: 1,
          },
          client: clientTiming(),
        }),
      });
      assert.equal(tlxRes.status, 200);
      assert.equal(tlxRes.data.phase, 'COMPLETED');

      // 验证导出 CSV 与 JSON（检查原始字节是否带 UTF-8 BOM EF BB BF）
      const trialsCsv = await srv.text(`/api/sessions/${sessionId}/export/trials.csv`);
      assert.equal(trialsCsv.status, 200);
      assert.deepEqual([...trialsCsv.raw.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'CSV should carry UTF-8 BOM');
      const trialLines = trialsCsv.text.trim().split('\r\n');
      assert.equal(trialLines.length, 11, '1 header + 10 trials');
      assert.match(trialLines[0], /transition_dwell_server_ms/);
      assert.match(trialLines[0], /device_active_dismiss_display_ms/);
      assert.match(trialLines[0], /glasses_image_width_px/);
      // 检查正式 ET0 行（P01 第 4 试次 L-ET0）与正式 ET2 行（P01 第 3 试次 H-ET2）
      const et0Row = trialLines.find((line) => line.includes(',L-ET0,')) ?? '';
      const et2Row = trialLines.find((line) => line.includes(',H-ET2,')) ?? '';
      assert.match(et0Row, /,image,295,/);
      assert.match(et0Row, /et0_in_stage_recovery_s1_r3/);
      assert.match(et2Row, /,image,295,/);
      assert.match(et2Row, /et2_next_stage_start_s2_r1/);

      const tlxCsv = await srv.text(`/api/sessions/${sessionId}/export/nasa-tlx.csv`);
      assert.equal(tlxCsv.status, 200);
      const tlxLines = tlxCsv.text.trim().split('\r\n');
      assert.equal(tlxLines.length, 2);
      assert.match(tlxLines[1], /,2,1,2,5,1,2,1,1\.5$/);

      const fullJson = await srv.json(`/api/sessions/${sessionId}/export/full.json`);
      assert.equal(fullJson.status, 200);
      assert.equal(fullJson.data.session.nasa_tlx.workload_mean, 1.5);
      assert.equal(fullJson.data.messages.length, 7);
    } finally {
      await srv.close();
      await store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('ET0 阶段提前结束时取消延时发送并记录异常；服务重启后未决消息标 unknown 且不重放', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'a5-sl-edge-'));
    const dbPath = join(dir, 'edge.sqlite');
    const clock = new FakeClock();
    const adapter = new FakeDeviceImageAdapter();
    const store = new Stage3SlStore(dbPath, adapter, 'device', clock, {
      cardsDir: CARDS_DIR,
      et0DelayMs: 3000, // 故意拉长，便于快速走完阶段 1 触发取消
    });

    try {
      const created = store.createSession('P01');
      const sid = created.session_id;
      store.completeIntro(sid, 'e-intro', null);
      store.startStage1(sid, 'e-s1', 0, null);
      const taskSet = TASK_SET_BY_ID.get('SL00')!;
      for (let r = 0; r < 6; r++) {
        store.submitRow(sid, `e-r${r}`, 0, 1, r, taskSet.stage1.rows[r].answer, null);
      }
      store.completeStage(sid, 'e-s1-done', 0, 1, null);
      await sleep(80);
      await store.flushPending();

      // 练习试次为 ET0，但第 1 阶段提前提交，应取消延时触发且记录异常
      assert.equal(adapter.sentImages.length, 0);
      const sess = store.getSession(sid);
      assert.ok(sess.trials[0].anomalies.includes('et0_stage1_ended_before_delay'));

      // 模拟孤儿 send_requested 记录后重启服务：应标记为 unknown 且不重放
      store.db
        .prepare(
          `INSERT INTO sl_messages(
            request_id, session_id, trial_index, is_test, condition_code, strategy, stimulus_id,
            text, duration_ms, display_mode, device_id, server_run_id, created_wall_utc, created_mono_ms
          ) VALUES ('orphan-req-1', ?, 1, 0, 'H-ET0', 'ET0', 'SL-H1', 't', 15000, 'tone_timed_confirmable', 'fake-rayneo-x3', 'old-run', ?, 9999999)`,
        )
        .run(sid, new Date().toISOString());
      store.db
        .prepare(
          `INSERT INTO sl_message_log(request_id, kind, server_run_id, server_mono_ms, server_wall_utc, data_json)
           VALUES ('orphan-req-1', 'send_requested', 'old-run', 9999999, ?, '{}')`,
        )
        .run(new Date().toISOString());
      await store.close();

      // 重启新实例（较低的 mono 时钟），验证恢复为 unknown 且未重发
      const restarted = new Stage3SlStore(dbPath, adapter, 'device', new FakeClock(1_760_000_050_000, 100), {
        cardsDir: CARDS_DIR,
      });
      try {
        const msg = restarted.getLatestMessageForTrial(sid, 1);
        assert.ok(msg);
        assert.equal(msg.record.request_id, 'orphan-req-1');
        assert.equal(msg.delivery_status, 'unknown');
        assert.equal(adapter.sentImages.length, 0);
      } finally {
        await restarted.close();
      }
    } finally {
      await store.close().catch(() => {});
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('同阶段内回退修改（row-revise）：保留原始误触值、更新最终正确率、绝不重复触发 ET0、跨阶段严格拦截', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'a5-sl-revise-'));
    const dbPath = join(dir, 'revise.sqlite');
    const clock = new FakeClock();
    const adapter = new FakeDeviceImageAdapter();
    const store = new Stage3SlStore(dbPath, adapter, 'device', clock, {
      cardsDir: CARDS_DIR,
      et0DelayMs: 40,
    });
    const srv = await startTestServer(store);

    try {
      const created = await srv.json('/api/sessions', {
        method: 'POST',
        body: JSON.stringify({ participant_id: 'P01' }),
      });
      assert.equal(created.status, 201);
      const sid: string = created.data.session_id;
      await srv.json(`/api/sessions/${sid}/intro-complete`, { method: 'POST', body: JSON.stringify({ event_id: 'r-intro' }) });
      await srv.json(`/api/sessions/${sid}/stage1-start`, { method: 'POST', body: JSON.stringify({ event_id: 'r-s1', trial_index: 0 }) });

      const taskSet = TASK_SET_BY_ID.get('SL00')!;
      // 第 1 行正确，第 2 行故意误触填错（比标准答案少 1）
      await srv.json(`/api/sessions/${sid}/row-submit`, {
        method: 'POST',
        body: JSON.stringify({ event_id: 'r-0', trial_index: 0, stage_index: 1, row_index: 0, value: taskSet.stage1.rows[0].answer }),
      });
      const wrongVal = taskSet.stage1.rows[1].answer - 1;
      await srv.json(`/api/sessions/${sid}/row-submit`, {
        method: 'POST',
        body: JSON.stringify({ event_id: 'r-1', trial_index: 0, stage_index: 1, row_index: 1, value: wrongVal }),
      });

      // 等待 ET0 触发一次
      await sleep(90);
      await store.flushPending();
      await store.pollDevice();
      assert.equal(adapter.sentImages.length, 1);

      // 拦截：禁止修改尚未填写的未来行（row_index=4）
      const badFuture = await srv.json(`/api/sessions/${sid}/row-revise`, {
        method: 'POST',
        body: JSON.stringify({ event_id: 'r-bad-fut', trial_index: 0, stage_index: 1, row_index: 4, value: 50 }),
      });
      assert.equal(badFuture.status, 400);

      // 回退修改第 2 行（row_index=1）为正确答案
      const rev1 = await srv.json(`/api/sessions/${sid}/row-revise`, {
        method: 'POST',
        body: JSON.stringify({ event_id: 'r-rev-1', trial_index: 0, stage_index: 1, row_index: 1, value: taskSet.stage1.rows[1].answer }),
      });
      assert.equal(rev1.status, 200);
      assert.equal(rev1.data.stage.current_row_index, 2, '回退修改不回退当前待填行进度');
      assert.equal(rev1.data.stage.rows[1].submitted_value, taskSet.stage1.rows[1].answer);

      // 确认 ET0 绝对没有重复触发
      await sleep(80);
      await store.flushPending();
      assert.equal(adapter.sentImages.length, 1);

      // 填完第 3—6 行（第 6 行故意先填错再提交前更正）
      for (let r = 2; r < 5; r++) {
        await srv.json(`/api/sessions/${sid}/row-submit`, {
          method: 'POST',
          body: JSON.stringify({ event_id: `r-${r}`, trial_index: 0, stage_index: 1, row_index: r, value: taskSet.stage1.rows[r].answer }),
        });
      }
      await srv.json(`/api/sessions/${sid}/row-submit`, {
        method: 'POST',
        body: JSON.stringify({ event_id: 'r-5', trial_index: 0, stage_index: 1, row_index: 5, value: 99 }),
      });
      const rev5 = await srv.json(`/api/sessions/${sid}/row-revise`, {
        method: 'POST',
        body: JSON.stringify({ event_id: 'r-rev-5', trial_index: 0, stage_index: 1, row_index: 5, value: taskSet.stage1.rows[5].answer }),
      });
      assert.equal(rev5.status, 200);
      assert.equal(rev5.data.stage.all_rows_locked, true);

      // 提交第 1 阶段进入过渡页
      const s1Done = await srv.json(`/api/sessions/${sid}/stage-complete`, {
        method: 'POST',
        body: JSON.stringify({ event_id: 'r-s1-done', trial_index: 0, stage_index: 1 }),
      });
      assert.equal(s1Done.status, 200);
      assert.equal(s1Done.data.phase, 'TRIAL_TRANSITION');

      // 拦截：第 1 阶段已提交，严禁再修改第 1 阶段任何行
      const afterSubmit = await srv.json(`/api/sessions/${sid}/row-revise`, {
        method: 'POST',
        body: JSON.stringify({ event_id: 'r-after', trial_index: 0, stage_index: 1, row_index: 1, value: 12 }),
      });
      assert.equal(afterSubmit.status, 400);

      // 核对派生状态与 CSV 导出留痕
      const sess = store.getSession(sid);
      const row1 = sess.trials[0].stage1_rows[1]!;
      assert.equal(row1.initial_value, wrongVal);
      assert.equal(row1.submitted_value, taskSet.stage1.rows[1].answer);
      assert.equal(row1.revision_count, 1);
      assert.equal(row1.correct, true);

      const csv = await srv.text(`/api/sessions/${sid}/export/trials.csv`);
      assert.match(csv.text, /row_revision_count/);
      const trial0Line = csv.text.trim().split('\r\n')[1];
      assert.match(trial0Line, /""rev"":1/);
    } finally {
      await srv.close();
      await store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
