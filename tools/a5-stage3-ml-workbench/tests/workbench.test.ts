import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { GlassesEvent, GlassesReceipt, GlassesRequest } from '@a5/glasses/contracts.ts';
import { DISPLAY_DURATION_MS, validateMlContent } from '../src/content.ts';
import { loadCardAssetCatalog, type CardImageAsset } from '../src/card-assets.ts';
import { loadExhibitAssetCatalog } from '../src/exhibit-assets.ts';
import type { Stage3GlassesAdapter, Stage3ImageStatus } from '../src/image-glasses.ts';
import { Stage3MlStore } from '../src/store.ts';
import { createStage3MlApp } from '../src/app.ts';

class FakeDeviceAdapter implements Stage3GlassesAdapter {
  readonly supportsImageCards = true;
  ready = true;
  connected = true;
  busy = false;
  failNextConfirmOnce = false;
  sentImages: { request: GlassesRequest; asset: CardImageAsset; widthPx: number }[] = [];
  confirmedIds: string[] = [];
  warmCount = 0;
  private queuedEvents: GlassesEvent[] = [];
  private mono = 100_000;

  getStatus(): Stage3ImageStatus {
    return {
      source: 'device',
      connected: this.connected,
      ready: this.ready,
      busy: this.busy,
      image_protocol: true,
      transport: 'wireless',
      route: '192.168.1.188:5555',
      device_id: 'rayneo-x3-hw-test',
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

  async warmAudioHal(): Promise<void> {
    this.warmCount += 1;
  }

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
    throw new Error('should use sendImage in image mode');
  }

  async sendImage(request: GlassesRequest, asset: CardImageAsset, widthPx: number): Promise<GlassesReceipt> {
    this.sentImages.push({ request, asset, widthPx });
    this.busy = true;
    const now = Date.now();
    this.mono += 500;
    const drawnMono = this.mono;
    const cueMono = drawnMono + 12;
    this.queuedEvents.push(
      {
        event_id: `${request.request_id}-drawn`,
        request_id: request.request_id,
        device_id: 'rayneo-x3-hw-test',
        kind: 'drawn',
        device_wall_ms: now,
        device_monotonic_ms: drawnMono,
        clock_id: 'clk-ml-1',
        display_mode: request.display_mode,
      } as any,
      {
        event_id: `${request.request_id}-cue`,
        request_id: request.request_id,
        device_id: 'rayneo-x3-hw-test',
        kind: 'cue_started',
        device_wall_ms: now + 12,
        device_monotonic_ms: cueMono,
        clock_id: 'clk-ml-1',
        display_mode: request.display_mode,
      } as any,
    );
    return {
      request_id: request.request_id,
      device_id: 'rayneo-x3-hw-test',
      source: 'device',
      status: 'accepted',
      t_send: new Date(now).toISOString(),
      t_ack: new Date(now + 15).toISOString(),
      t_display: null,
      t_hide: null,
      display_time_source: 'unavailable',
      error: null,
      evidence: { render_type: 'image', image_sha256: asset.sha256, image_width_px: widthPx },
    };
  }

  async confirm(request: { request_id: string }): Promise<void> {
    if (this.failNextConfirmOnce) {
      this.failNextConfirmOnce = false;
      throw new Error('device_not_confirmable:drawn_pending');
    }
    this.confirmedIds.push(request.request_id);
    this.busy = false;
    const now = Date.now();
    this.mono += 1800;
    const confMono = this.mono;
    this.queuedEvents.push(
      {
        event_id: `${request.request_id}-confirmed`,
        request_id: request.request_id,
        device_id: 'rayneo-x3-hw-test',
        kind: 'confirmed',
        device_wall_ms: now,
        device_monotonic_ms: confMono,
        clock_id: 'clk-ml-1',
      } as any,
      {
        event_id: `${request.request_id}-hidden`,
        request_id: request.request_id,
        device_id: 'rayneo-x3-hw-test',
        kind: 'hidden',
        device_wall_ms: now + 20,
        device_monotonic_ms: confMono + 20,
        clock_id: 'clk-ml-1',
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

test('ML 内容双重平衡、10 张透明卡与画组 X 展品素材全部通过校验', () => {
  assert.deepEqual(validateMlContent(), []);

  const cards = loadCardAssetCatalog();
  assert.equal(cards.missing.length, 0);
  assert.equal(cards.invalid.length, 0);
  assert.equal(cards.assets.size, 10);
  for (const a of cards.assets.values()) {
    assert.equal(a.has_alpha, true, `${a.stimulus_id} 应为带透明通道 PNG`);
  }

  const exhibits = loadExhibitAssetCatalog();
  assert.equal(exhibits.practice_ready, true);
  assert.equal(exhibits.group_status.X.ready, true);
  assert.equal(exhibits.group_status.X.loaded_files, 20);
  assert.ok(exhibits.byKey.get('X01_target')?.mime === 'image/jpeg');
});

test('端到端全 10 轮流程：方案 B 三端联动、ET0/ET2(自动延时)/ET3、Y键关闭与N键拦截、防剧透锁定与三套时钟导出', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'a5-ml-test-'));
  const dbPath = join(tmpDir, 'stage3-ml.sqlite');
  const adapter = new FakeDeviceAdapter();
  const store = new Stage3MlStore(dbPath, adapter, 'device', undefined, {
    renderMode: 'image',
    cardWidthPx: 295,
    et0DelayMs: 80,
    et2DelayMs: 90,
  });
  const app = createStage3MlApp(store);
  await new Promise<void>((r) => app.listen(0, '127.0.0.1', () => r()));
  const addr = app.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1) 系统弹窗遮挡眼镜（ready=false）时禁止创建会话
    adapter.ready = false;
    const blockedCreate = await httpJson(baseUrl, '/api/sessions', 'POST', { participant_id: 'P01', exhibit_group: 'X' });
    assert.equal(blockedCreate.status, 400);
    adapter.ready = true;

    // 2) 创建 P01 会话（画组 X）
    const created = await httpJson(baseUrl, '/api/sessions', 'POST', { participant_id: 'P01', exhibit_group: 'X' });
    assert.equal(created.status, 201);
    const sid = created.data.session_id as string;
    assert.equal(created.data.exhibit_group, 'X');

    // 平板与手机上报心跳
    const hb = await httpJson(baseUrl, '/api/clients/heartbeat', 'POST', {
      role: 'exhibit',
      page_id: 'tab-1',
      cached_exhibits: 20,
      total_exhibits: 20,
      ready_groups: ['X'],
    });
    assert.equal(hb.status, 200);

    // 3) 完成实验说明 INTRO
    const introRes = await httpJson(baseUrl, `/api/sessions/${sid}/intro-complete`, 'POST', {
      event_id: `${sid}-intro`,
    });
    assert.equal(introRes.status, 200);
    assert.equal(introRes.data.participant.phase, 'TRIAL_CONTEXT');

    // 确认出发前弹窗拦截生效
    adapter.ready = false;
    const blockedDepart = await httpJson(baseUrl, `/api/sessions/${sid}/depart`, 'POST', { trial_index: 0 });
    assert.equal(blockedDepart.status, 400);
    adapter.ready = true;

    // 4) 完整跑完 1 轮练习 + 9 轮正式（10 轮）
    let testedRetry = false;
    let testedCrossedExhibit = false;
    const sessionSnap = store.getSession(sid).snapshot;

    for (let t = 0; t < 10; t += 1) {
      const plan = sessionSnap.plan[t];
      const stim = sessionSnap.stimuli[plan.stimulus_id];
      const ex = sessionSnap.exhibits[plan.exhibit_id];

      // 检查路线严格交替（练习 C→A，试次1 A→C，试次2 C→A ...）
      if (t === 0) assert.equal(plan.direction, 'C_TO_A');
      else assert.equal(plan.direction, t % 2 === 1 ? 'A_TO_C' : 'C_TO_A');

      // 确认 TRIAL_CONTEXT 防剧透（不含 eval_part2_schema）
      const mCtx = await httpJson(baseUrl, '/api/mobile/current');
      assert.equal(mCtx.data.ui_mode, 'participant');
      assert.equal(mCtx.data.participant.eval_part2_schema, null);
      assert.equal(mCtx.data.experimenter, null);

      // 点击出发 → 程序自动开始 ET0 / 虚拟到达计时（无需主试手动点去程过线！）
      const sentBeforeDepart = adapter.sentImages.length;
      const dep = await httpJson(baseUrl, `/api/sessions/${sid}/depart`, 'POST', {
        trial_index: t,
        event_id: `${sid}-dep-${t}`,
      });
      assert.equal(dep.status, 200);
      assert.equal(dep.data.ui_mode, 'experimenter');
      assert.equal(dep.data.experimenter.strategy, plan.strategy);
      assert.ok(store.getPendingEt0Timer(sid, t), `试次 ${t} 出发后应自动建立第一阶段计时器`);

      // 展台进入防偷看遮罩
      const exMask = await httpJson(baseUrl, '/api/exhibit/current');
      assert.equal(exMask.data.exhibit_state, 'STANDBY_MASK');
      assert.equal(exMask.data.choice, null);

      // 等待第一阶段自动定时器触发（不再手动调用 stage1-crossing）
      await new Promise((r) => setTimeout(r, 130));
      await store.flushPending();
      await store.pollDevice();

      if (plan.strategy === 'ET0') {
        assert.equal(adapter.sentImages.length, sentBeforeDepart + 1, `ET0 试次 ${t} 应在出发延时后自动发卡`);
        // 验证 N 键防误触绝不关闭卡片
        const nRes = await httpJson(baseUrl, '/api/active/key-n-ignored', 'POST', { event_id: `${sid}-n-${t}` });
        assert.equal(nRes.status, 200);
        assert.equal(store.getActiveShowingMessage()?.showing, true, 'N 键绝不能关闭正在显示的卡片');

        if (!testedCrossedExhibit && !plan.is_practice) {
          // 故意让本轮 ET0 在尚未关闭时展开 B 点展台，验证跨界标记保留试次
          testedCrossedExhibit = true;
        } else {
          if (!testedRetry) {
            adapter.failNextConfirmOnce = true;
            testedRetry = true;
          }
          const yRes = await httpJson(baseUrl, '/api/active/dismiss', 'POST', {
            key: 'Y',
            event_id: `${sid}-y-${t}`,
          });
          assert.equal(yRes.status, 200);
          assert.equal(yRes.data.action, 'dismissed');
          await store.pollDevice();
        }
      } else {
        assert.equal(adapter.sentImages.length, sentBeforeDepart, `${plan.strategy} 第一阶段自动计时绝不应提前发卡`);
        assert.ok(store.getSession(sid).trials[t].stage1_crossing_server_ms !== null, 'ET2/ET3 仍应自动记录虚拟到达时刻');
      }

      // 展台轻点展开双画 + 编号
      const exOpen = await httpJson(baseUrl, `/api/sessions/${sid}/exhibit-open`, 'POST', {
        trial_index: t,
        event_id: `${sid}-exopen-${t}`,
      });
      assert.equal(exOpen.status, 200);
      assert.equal(exOpen.data.exhibit_state, 'OPEN_CHOICE');
      assert.equal(exOpen.data.choice.paintings.length, 2);
      assert.equal(exOpen.data.choice.numbers.length, 2);

      // 若是故意跨界的那轮 ET0，在展台打开后再按 Y 关闭
      if (plan.strategy === 'ET0' && store.getActiveShowingMessage()?.showing) {
        await httpJson(baseUrl, '/api/active/dismiss', 'POST', { key: 'Y', event_id: `${sid}-y-after-${t}` });
        await store.pollDevice();
      }

      // 展台提交选画 + 选编号
      const sentBeforeSubmit = adapter.sentImages.length;
      const exSub = await httpJson(baseUrl, `/api/sessions/${sid}/exhibit-submit`, 'POST', {
        trial_index: t,
        event_id: `${sid}-exsub-${t}`,
        painting_choice_side: ex.painting_correct_side,
        number_choice_side: ex.number_correct_side,
      });
      assert.equal(exSub.status, 200);
      assert.equal(exSub.data.exhibit_state, 'LOCKED_SUBMITTED');

      // 记录一条减速标记
      if (t === 1) {
        const bm = await httpJson(baseUrl, `/api/sessions/${sid}/behavior-marker`, 'POST', {
          trial_index: t,
          marker: 'slowdown',
          note: '观察卡片减速',
        });
        assert.equal(bm.status, 200);
      }

      // 若是 ET2，等待自动延时触发并按 Y 关闭
      if (plan.strategy === 'ET2') {
        assert.ok(store.getPendingEt2Timer(sid, t), `ET2 试次 ${t} 提交后应自动建立定时触发器`);
        await new Promise((r) => setTimeout(r, 150));
        await store.flushPending();
        await store.pollDevice();
        assert.equal(adapter.sentImages.length, sentBeforeSubmit + 1, `ET2 试次 ${t} 应在固定延时后自动弹出`);
        const yRes = await httpJson(baseUrl, '/api/active/dismiss', 'POST', {
          key: 'Y',
          event_id: `${sid}-y-et2-${t}`,
        });
        assert.equal(yRes.data.action, 'dismissed');
        await store.pollDevice();
      } else if (plan.strategy === 'ET3') {
        await new Promise((r) => setTimeout(r, 120));
        assert.equal(adapter.sentImages.length, sentBeforeSubmit, 'ET3 静默对照全程绝不发卡');
      }

      // 到达终点，切至纯净被试评价第一部分
      const arr = await httpJson(baseUrl, `/api/sessions/${sid}/arrival-end`, 'POST', {
        trial_index: t,
        event_id: `${sid}-arr-${t}`,
      });
      assert.equal(arr.status, 200);
      assert.equal(arr.data.ui_mode, 'participant');
      assert.equal(arr.data.participant.phase, 'EVAL_PART1');
      assert.equal(arr.data.participant.eval_part2_schema, null, '未锁定第一部分前绝不能泄露第二部分揭晓');

      // 尝试跳过第一部分直接提交第二部分 → 必须被服务端拒绝
      const skipPart1 = await httpJson(baseUrl, `/api/sessions/${sid}/eval-part2`, 'POST', {
        trial_index: t,
        q3_acceptability: 4,
        q4_preferred_strategy: 'ET2',
      });
      assert.equal(skipPart1.status, 400);

      // 提交第一部分（ET3 答 not_seen；ET0/ET2 答 seen_clear + 正确项）
      const isSilent = plan.strategy === 'ET3';
      const p1Res = await httpJson(baseUrl, `/api/sessions/${sid}/eval-part1`, 'POST', {
        trial_index: t,
        event_id: `${sid}-eval1-${t}`,
        q1_interference: isSilent ? 1 : 2,
        q2_awareness: isSilent ? 'not_seen' : 'seen_clear',
        q2_1_choice: isSilent ? null : stim.q2_1_correct_option,
      });
      assert.equal(p1Res.status, 200);
      assert.equal(p1Res.data.participant.phase, 'EVAL_PART2');
      assert.equal(p1Res.data.participant.eval_part2_schema.reveal.body, stim.body);

      // 锁定后再次篡改第一部分 → 必须被服务端拒绝
      const reSubmitP1 = await httpJson(baseUrl, `/api/sessions/${sid}/eval-part1`, 'POST', {
        trial_index: t,
        event_id: `${sid}-eval1-tamper-${t}`,
        q1_interference: 5,
        q2_awareness: 'not_seen',
        q2_1_choice: null,
      });
      assert.equal(reSubmitP1.status, 400);

      // 提交第二部分
      const p2Res = await httpJson(baseUrl, `/api/sessions/${sid}/eval-part2`, 'POST', {
        trial_index: t,
        event_id: `${sid}-eval2-${t}`,
        q3_acceptability: isSilent ? 3 : 5,
        q4_preferred_strategy: 'ET2',
      });
      assert.equal(p2Res.status, 200);
    }

    // 5) 提交 NASA-TLX（校验 performance 反向计分 6 - raw）
    const tlxRes = await httpJson(baseUrl, `/api/sessions/${sid}/nasa-tlx`, 'POST', {
      event_id: `${sid}-tlx`,
      scores: { mental: 2, physical: 2, temporal: 2, performance: 5, effort: 2, frustration: 1 },
    });
    assert.equal(tlxRes.status, 200);
    assert.equal(tlxRes.data.participant.phase, 'COMPLETED');
    // workload = (2 + 2 + 2 + (6-5) + 2 + 1) / 6 = 10 / 6 = 1.667
    assert.equal(store.getSession(sid).nasa_tlx?.workload_mean, 1.667);

    // 6) 验证三份 CSV 与 JSON 导出
    const trialsBuf = Buffer.from(await (await fetch(`${baseUrl}/api/sessions/${sid}/export/trials.csv`)).arrayBuffer());
    assert.deepEqual([...trialsBuf.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'CSV 原始字节应带 UTF-8 BOM');
    const trialsCsv = trialsBuf.subarray(3).toString('utf8');
    const lines = trialsCsv.trim().split('\r\n');
    assert.equal(lines.length, 11, '1 表头 + 10 轮试次');
    assert.ok(trialsCsv.includes('et0_crossed_into_exhibit'), '应忠实保留并标记跨界试次');
    assert.ok(trialsCsv.includes('not_applicable'), 'ET3 应将 Q2-1 标为 not_applicable');

    const summaryCsv = await (await fetch(`${baseUrl}/api/export/summary.csv`)).text();
    assert.ok(summaryCsv.includes('strategy,ET3,3,3,0,0.0000,0,,0,0.0000'), 'ET3 整体信息成功获取率应为 0.0000');
    assert.ok(summaryCsv.includes('strategy,ET0,3,3,3,1.0000,3,1.0000,3,1.0000'), 'ET0 三指标应准确为 1.0000');
    assert.ok(summaryCsv.includes('strategy,ET2,3,3,3,1.0000,3,1.0000,3,1.0000'), 'ET2 三指标应准确为 1.0000');

    const fullJson = await httpJson(baseUrl, `/api/sessions/${sid}/export/full.json`);
    assert.equal(fullJson.status, 200);
    assert.equal(fullJson.data.session.trials.length, 10);

    // 7) 验证 SQLite 追加式不可篡改触发器
    assert.throws(() => {
      store.db.prepare("UPDATE ml_events SET kind='hacked' WHERE id=1").run();
    }, /append-only/);
    assert.throws(() => {
      store.db.prepare('DELETE FROM ml_device_events').run();
    }, /append-only/);
  } finally {
    await new Promise<void>((r) => app.close(() => r()));
    await store.close();
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('早到 B 点自动取消未触发的 ET0、早到终点自动取消未触发的 ET2，绝不迟发过期通知', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'a5-ml-cancel-'));
  const dbPath = join(tmpDir, 'stage3-ml.sqlite');
  const adapter = new FakeDeviceAdapter();
  const store = new Stage3MlStore(dbPath, adapter, 'device', undefined, {
    renderMode: 'image',
    cardWidthPx: 295,
    et0DelayMs: 600,
    et2DelayMs: 600,
  });

  try {
    const s = store.createSession('P07', { exhibitGroup: 'X' });
    store.completeIntro(s.session_id, 'i1', null);
    // 练习 (t=0, ET0)：出发后立刻早到 B 点展台 → 必须取消未触发的 ET0 定时器，绝不在展台核对期迟发
    store.markDeparture(s.session_id, 'd0', 0, null);
    assert.ok(store.getPendingEt0Timer(s.session_id, 0), 'ET0 定时器应已排程');
    store.openExhibit(s.session_id, 'eo0', 0, null);
    assert.equal(store.getPendingEt0Timer(s.session_id, 0), null, '点开展台后应立刻取消未触发的 ET0');
    await new Promise((r) => setTimeout(r, 700));
    await store.flushPending();
    assert.equal(adapter.sentImages.length, 0, '进入展台核对后绝不能迟发过期 ET0 通知');
    assert.ok(store.getSession(s.session_id).trials[0].anomalies.includes('et0_cancelled_on_early_exhibit'));

    store.submitExhibit(s.session_id, 'es0', 0, 'left', 'right', null);
    store.markArrivalEnd(s.session_id, 'a0', 0, null);
    store.submitEvalPart1(s.session_id, 'e10', 0, { q1_interference: 1, q2_awareness: 'not_seen', q2_1_choice: null }, null);
    store.submitEvalPart2(s.session_id, 'e20', 0, { q3_acceptability: 4, q4_preferred_strategy: 'ET2' }, null);

    // 试次 1 (H-ET2)
    store.markDeparture(s.session_id, 'd1', 1, null);
    store.openExhibit(s.session_id, 'eo1', 1, null);
    store.submitExhibit(s.session_id, 'es1', 1, 'right', 'left', null);
    assert.ok(store.getPendingEt2Timer(s.session_id, 1), 'ET2 定时器应已排程');

    // 在 600ms 到达前就提前到达终点 → 必须立刻取消 ET2 定时器，绝不在评价期补弹
    store.markArrivalEnd(s.session_id, 'a1', 1, null);
    assert.equal(store.getPendingEt2Timer(s.session_id, 1), null);
    const sentBefore = adapter.sentImages.length;
    await new Promise((r) => setTimeout(r, 700));
    await store.flushPending();
    assert.equal(adapter.sentImages.length, sentBefore, '已进入终点评价后绝不能补弹过期 ET2 通知');
    assert.ok(store.getSession(s.session_id).trials[1].anomalies.includes('et2_cancelled_on_early_arrival'));
    assert.equal(DISPLAY_DURATION_MS, 15000);
  } finally {
    await store.close();
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('行走途中眼镜突然断连：诚实记失败、不卡死终点评价、重连后绝不补弹过期通知，重启未决消息标 unknown', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'a5-ml-disc-'));
  const dbPath = join(tmpDir, 'stage3-ml.sqlite');
  const adapter = new FakeDeviceAdapter();
  const origSendImage = adapter.sendImage.bind(adapter);
  adapter.sendImage = async (req, asset, w) => {
    if (!adapter.connected) {
      return {
        request_id: req.request_id,
        device_id: req.device_id,
        source: 'device',
        status: 'not_sent',
        t_send: new Date().toISOString(),
        t_ack: null,
        t_display: null,
        t_hide: null,
        display_time_source: 'unavailable',
        error: 'device_disconnected',
      };
    }
    return origSendImage(req, asset, w);
  };

  const store = new Stage3MlStore(dbPath, adapter, 'device', undefined, {
    renderMode: 'image',
    cardWidthPx: 295,
    et0DelayMs: 80,
    et2DelayMs: 80,
  });

  try {
    const s = store.createSession('P01', { exhibitGroup: 'X' });
    store.completeIntro(s.session_id, 'i-disc', null);
    store.markDeparture(s.session_id, 'd0-disc', 0, null);

    // 模拟出发后行走途中眼镜无线突然断连
    adapter.connected = false;
    adapter.ready = false;
    await new Promise((r) => setTimeout(r, 150));
    await store.flushPending();

    const msg0 = store.getLatestMessageForTrial(s.session_id, 0);
    assert.ok(msg0, '断连时仍应留下发送记录');
    assert.equal(msg0.delivery_status, 'not_sent');
    assert.equal(msg0.showing, false, '未成功发出的通知绝不应卡死终点评价等待屏');

    // 继续走完 B 点并到达终点评价：mobile-view 应直接允许作答
    store.openExhibit(s.session_id, 'eo0-disc', 0, null);
    store.submitExhibit(s.session_id, 'es0-disc', 0, 'left', 'right', null);
    store.markArrivalEnd(s.session_id, 'a0-disc', 0, null);
    const mv = store.buildMobileView(s.session_id);
    assert.equal(mv.participant?.phase, 'EVAL_PART1');
    assert.equal(mv.participant?.active_card_showing, false);

    // 模拟重连恢复：绝不能自动补发刚才已经过期的练习轮通知
    adapter.connected = true;
    adapter.ready = true;
    const sentBefore = adapter.sentImages.length;
    await new Promise((r) => setTimeout(r, 150));
    await store.flushPending();
    assert.equal(adapter.sentImages.length, sentBefore, '重连后绝不可补发过期试次通知');

    // 模拟进程异常重启：人为写入一条无终态回执的未决消息，重新打开数据库必须标为 unknown 且不重放
    store.db
      .prepare(
        `INSERT INTO ml_messages(
          request_id, session_id, trial_index, is_test, condition_code, strategy, stimulus_id,
          text, duration_ms, display_mode, device_id, server_run_id,
          virtual_arrival_mono, boundary_received_mono, created_wall_utc, created_mono_ms
        ) VALUES ('orphan-req-1', ?, 1, 0, 'H-ET0', 'ET0', 'ML-H1', 't', 15000, 'tone_timed_confirmable', 'rayneo-x3-hw-test', 'old-run', 0, NULL, ?, 0)`,
      )
      .run(s.session_id, new Date().toISOString());
    await store.close();

    const store2 = new Stage3MlStore(dbPath, adapter, 'device', undefined, {
      renderMode: 'image',
      cardWidthPx: 295,
    });
    const orphan = store2.getLatestMessageForTrial(s.session_id, 1);
    assert.equal(orphan?.delivery_status, 'unknown', '重启后未决消息必须标为 unknown 且绝不重放');
    assert.equal(adapter.sentImages.length, sentBefore);
    await store2.close();
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
