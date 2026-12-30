import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { GlassesEvent, GlassesReceipt, GlassesRequest, GlassesStatus } from '@a5/glasses/contracts.ts';
import {
  DIGIT_INTERVAL_MS,
  DIGITS_PER_STAGE,
  DISPLAY_DURATION_MS,
  ET0_DISPATCH_MS,
  ET2_DISPATCH_MS,
  HIDE_RECEIPT_TIMEOUT_MS,
  READY_CUE_MS,
  SEQUENCES_BY_ID,
  STAGE1_END_MS,
  STARTUP_LEAD_MS,
  validateMh2BackContent,
} from '../src/content.ts';
import { Stage3Mh2BackStore, type ClientClockMeta, type Clock } from '../src/store.ts';
import type { Stage3GlassesAdapter, Stage3ImageStatus } from '../src/image-glasses.ts';
import {
  buildInfoSummaryRows,
  buildNbackDigitsRows,
  buildPostSessionTlxRows,
  buildRawEventsJsonl,
  buildTrialsSummaryRows,
  TRIALS_SUMMARY_HEADERS,
} from '../src/export.ts';
import { createStage3Mh2BackApp } from '../src/app.ts';

class FakeClock implements Clock {
  nowMono = 10_000;
  nowWall = Date.parse('2026-12-29T01:00:00.000Z');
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

class ControllableGlassesAdapter implements Stage3GlassesAdapter {
  readonly supportsImageCards = false;
  sent: GlassesRequest[] = [];
  confirmed: string[] = [];
  queuedEvents: GlassesEvent[] = [];
  autoConfirmOnDismiss = true;

  getStatus(): Stage3ImageStatus {
    return { source: 'mock', connected: true, ready: true, device_id: 'fake-rayneo-01', transport: 'mock' };
  }

  async send(request: GlassesRequest): Promise<GlassesReceipt> {
    if (request.device_id !== this.getStatus().device_id) {
      throw new Error('device_binding_mismatch');
    }
    this.sent.push(request);
    this.queuedEvents.push(
      {
        event_id: `ev-cue-${request.request_id}`,
        request_id: request.request_id,
        device_id: 'fake-rayneo-01',
        kind: 'cue_started',
        device_wall_ms: 1000,
        device_monotonic_ms: 5000,
        clock_id: 'clk-1',
        error: null,
      },
      {
        event_id: `ev-drawn-${request.request_id}`,
        request_id: request.request_id,
        device_id: 'fake-rayneo-01',
        kind: 'drawn',
        device_wall_ms: 1050,
        device_monotonic_ms: 5050,
        clock_id: 'clk-1',
        error: null,
      },
    );
    return {
      request_id: request.request_id,
      source: 'mock',
      status: 'accepted',
      t_send: new Date().toISOString(),
      t_ack: new Date().toISOString(),
      t_display: null,
      t_hide: null,
      display_time_source: 'mock',
      error: null,
      device_id: 'fake-rayneo-01',
    };
  }

  async confirm(req: { request_id: string }): Promise<void> {
    this.confirmed.push(req.request_id);
    if (this.autoConfirmOnDismiss) {
      this.queuedEvents.push({
        event_id: `ev-conf-${req.request_id}`,
        request_id: req.request_id,
        device_id: 'fake-rayneo-01',
        kind: 'confirmed',
        device_wall_ms: 4500,
        device_monotonic_ms: 8500,
        clock_id: 'clk-1',
        error: null,
        hide_reason: 'confirmed',
      });
    }
  }

  pushHiddenEvent(requestId: string, kind: 'hidden' | 'confirmed', monoMs = 20050) {
    this.queuedEvents.push({
      event_id: `ev-hide-${requestId}-${monoMs}`,
      request_id: requestId,
      device_id: 'fake-rayneo-01',
      kind,
      device_wall_ms: monoMs,
      device_monotonic_ms: monoMs,
      clock_id: 'clk-1',
      error: null,
      hide_reason: kind === 'confirmed' ? 'confirmed' : 'timeout',
    });
  }

  async pollEvents(receive: (event: GlassesEvent) => void): Promise<void> {
    while (this.queuedEvents.length > 0) {
      receive(this.queuedEvents.shift()!);
    }
  }
}

function phoneClk(ms: number, pageId = 'phone-p1'): ClientClockMeta {
  return { clock_source: 'phone_audio_mono', client_page_id: pageId, client_mono_ms: ms, client_wall_ms: 1_700_000_000_000 + ms };
}

function withTempStore() {
  const dir = mkdtempSync(join(tmpdir(), 'a5-mh2-test-'));
  const clock = new FakeClock();
  const adapter = new ControllableGlassesAdapter();
  const store = new Stage3Mh2BackStore(join(dir, 'test.sqlite'), adapter, 'mock', {
    renderMode: 'text',
    clock,
  });
  return {
    dir,
    clock,
    adapter,
    store,
    async cleanup() {
      await store.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('1. 内容、20组受控重复序列与5人排程全量硬约束校验通过', () => {
  const errs = validateMh2BackContent();
  assert.deepEqual(errs, []);
  assert.equal(DIGITS_PER_STAGE, 24);
  assert.equal(DIGIT_INTERVAL_MS, 2500);
  assert.equal(STAGE1_END_MS, 65_000);
  assert.equal(ET0_DISPATCH_MS, 40_600);
  assert.equal(ET2_DISPATCH_MS, 66_200);
  assert.equal(READY_CUE_MS, 68_200);
  for (const pair of SEQUENCES_BY_ID.values()) {
    for (const block of [pair.stage1, pair.stage2]) {
      assert.equal(block.digits.length, 24);
      assert.equal(block.targets.length, 6);
      assert.ok(block.digits.every((n) => Number.isInteger(n) && n >= 1 && n <= 9));
    }
  }
});

test('2. 方案 B 核心锁定：ET2 通知未关闭前按 N 键拦截且不缓存，关闭并语音播毕后方可自主按 N 进第二组', async () => {
  const env = withTempStore();
  try {
    const s = env.store.createSession('P01');
    // Practice trial (index 0) is fixed ET2!
    env.store.enterTrialContext(s.session_id, 0);
    env.store.startCurrentTrial(s.session_id, phoneClk(1000));

    // Advance to 65.0s (Stage 1 ends)
    env.clock.advance(STAGE1_END_MS);
    env.store.markStage1Ended(s.session_id, phoneClk(1000 + STAGE1_END_MS));
    assert.equal(env.store.requireSession(s.session_id).phase, 'STAGE_BOUNDARY');

    // Advance to 66.2s -> ET2 dispatches glasses notification
    env.clock.advance(ET2_DISPATCH_MS - STAGE1_END_MS);
    await env.store.tick();
    await env.store.pollDevice();
    assert.equal(env.adapter.sent.length, 1);

    // 68.2s + 3.67s = ready cue ends, BUT ET2 card is STILL showing!
    env.clock.advance(READY_CUE_MS - ET2_DISPATCH_MS + 3670);
    env.store.markReadyCueEnded(s.session_id, phoneClk(1000 + READY_CUE_MS + 3670));
    let view = env.store.buildView(s.session_id, 'admin');
    assert.equal(view.trial.ready_cue_ended, true);
    assert.equal(view.trial.et2_card_hidden_confirmed, false);
    assert.equal(view.trial.n_unlocked, false, 'Plan B MUST keep N locked while ET2 card is still showing!');

    // Scenario 4: Participant presses N early while card is still visible -> MUST be blocked & counted, NOT buffered!
    const earlyRes = env.store.recordKeypadEvent(s.session_id, {
      key: 'N',
      edge: 'down',
      is_repeat: false,
      phase_at_client: 'STAGE_BOUNDARY',
      stage_at_client: null,
      client: phoneClk(73_500),
    });
    assert.equal(earlyRes.action, 'blocked_locked');
    assert.equal(env.store.requireSession(s.session_id).phase, 'STAGE_BOUNDARY');
    env.store.recordKeypadEvent(s.session_id, {
      key: 'N',
      edge: 'up',
      is_repeat: false,
      phase_at_client: 'STAGE_BOUNDARY',
      stage_at_client: null,
      client: phoneClk(73_600),
    });

    // Now participant presses Y to close glasses notification -> card confirmed hidden -> N unlocks!
    env.clock.advance(1500);
    const yRes = env.store.recordKeypadEvent(s.session_id, {
      key: 'Y',
      edge: 'down',
      is_repeat: false,
      phase_at_client: 'STAGE_BOUNDARY',
      stage_at_client: null,
      client: phoneClk(75_000),
    });
    assert.equal(yRes.action, 'dismiss_glasses');
    // Wait a tick for async dismissActiveGlasses -> pollDevice
    await new Promise((r) => setTimeout(r, 20));
    view = env.store.buildView(s.session_id, 'admin');
    assert.equal(view.trial.et2_card_hidden_confirmed, true);
    assert.equal(view.trial.n_unlocked, true);
    assert.equal(view.trial.n_unlock_trigger, 'card_hidden_user_y');
    assert.equal(view.trial.early_continue_press_count, 1);
    // Early N was NOT buffered -> still in STAGE_BOUNDARY waiting for fresh voluntary N press!
    assert.equal(view.phase, 'STAGE_BOUNDARY');

    // Participant voluntarily presses N after 1200ms -> enters WALK_STAGE2!
    env.clock.advance(1200);
    const goRes = env.store.recordKeypadEvent(s.session_id, {
      key: 'N',
      edge: 'down',
      is_repeat: false,
      phase_at_client: 'STAGE_BOUNDARY',
      stage_at_client: null,
      client: phoneClk(76_200),
    });
    assert.equal(goRes.action, 'start_stage2');
    assert.equal(env.store.requireSession(s.session_id).phase, 'WALK_STAGE2');

    // Check Plan B 6-way transition timing split in exported CSV row!
    const rows = buildTrialsSummaryRows(env.store, [env.store.requireSession(s.session_id)]);
    const idx = (name: string) => TRIALS_SUMMARY_HEADERS.indexOf(name as any);
    assert.equal(rows[0][idx('n_unlock_trigger')], 'card_hidden_user_y');
    assert.equal(rows[0][idx('early_continue_press_count')], 1);
    assert.ok(Number(rows[0][idx('forced_wait_server_ms')]) >= 6000);
    assert.equal(Number(rows[0][idx('voluntary_continue_server_ms')]), 1200);
    assert.equal(
      Number(rows[0][idx('forced_wait_server_ms')]) + Number(rows[0][idx('voluntary_continue_server_ms')]),
      Number(rows[0][idx('transition_total_server_ms')]),
    );
    assert.equal(Number(rows[0][idx('glasses_display_duration_ms')]), 3450); // 8500 - 5050 in device clock!
  } finally {
    await env.cleanup();
  }
});

test('3. 18 秒隐藏回执超时严守方案 B：绝不自动解锁，仅触发异常告警并支持核查后人工放行', async () => {
  const env = withTempStore();
  try {
    env.adapter.autoConfirmOnDismiss = false;
    // Use real-device-like timeout by disabling mock auto-expire before 18s (force device-like message status via manual clock)
    const dir = env.dir;
    await env.store.close();
    const adapter = new ControllableGlassesAdapter();
    adapter.autoConfirmOnDismiss = false;
    const clock = new FakeClock();
    const store = new Stage3Mh2BackStore(join(dir, 'test2.sqlite'), adapter, 'device', {
      renderMode: 'text',
      clock,
    });

    const s = store.createSession('P02');
    store.enterTrialContext(s.session_id, 0);
    store.startCurrentTrial(s.session_id, phoneClk(1000));
    clock.advance(STAGE1_END_MS);
    store.markStage1Ended(s.session_id, phoneClk(1000 + STAGE1_END_MS));
    clock.advance(ET2_DISPATCH_MS - STAGE1_END_MS);
    await store.tick();
    await store.pollDevice();
    clock.advance(5000);
    store.markReadyCueEnded(s.session_id, phoneClk(1000 + ET2_DISPATCH_MS + 5000));

    // Advance past 18,000ms since ET2 dispatch WITHOUT any hidden event arriving
    clock.advance(HIDE_RECEIPT_TIMEOUT_MS);
    await store.tick();

    let view = store.buildView(s.session_id, 'admin');
    assert.equal(view.trial.hide_receipt_timeout_pending, true);
    assert.equal(view.trial.n_unlocked, false, '18s timeout MUST NOT auto-unlock N key under Plan B!');

    // Experimenter visually verifies glasses card disappeared and taps manual override
    store.manualUnlockAfterHideTimeout(s.session_id, '目视确认眼镜已熄屏无卡片');
    view = store.buildView(s.session_id, 'admin');
    assert.equal(view.trial.hide_receipt_timeout_pending, false);
    assert.equal(view.trial.n_unlocked, true);
    assert.equal(view.trial.n_unlock_trigger, 'manual_override_after_hide_timeout');

    const rows = buildTrialsSummaryRows(store, [store.requireSession(s.session_id)]);
    const idx = (name: string) => TRIALS_SUMMARY_HEADERS.indexOf(name as any);
    assert.equal(rows[0][idx('has_anomaly')], 1);
    assert.equal(rows[0][idx('has_manual_override_timeout')], 1);
    await store.close();
  } finally {
    rmSync(env.dir, { recursive: true, force: true });
  }
});

test('4. 2-back 判分窗口 [200ms, 2500ms)、长按/过早/重复过滤、手柄断连排除及空目标留空口径', async () => {
  const env = withTempStore();
  try {
    const s = env.store.createSession('P03');
    // P03 Trial 1 is H-ET3 with SEQ-07 (Pattern B: S1 targets=[5,9,12,17,21,24], L3 lures=[11,14,19]; S2 targets=[3,9,11,16,18,22])
    env.store.enterTrialContext(s.session_id, 1);
    env.store.startCurrentTrial(s.session_id, phoneClk(0));

    const trial = env.store.requireSession(s.session_id).trials[1];
    assert.equal(trial.planned.sequence_id, 'SEQ-07');
    assert.equal(trial.planned.target_pattern, 'B');
    const seq = SEQUENCES_BY_ID.get('SEQ-07')!;

    // Record all 24 Stage 1 digit onsets at exact STARTUP_LEAD_MS + (pos-1)*DIGIT_INTERVAL_MS
    for (let pos = 1; pos <= DIGITS_PER_STAGE; pos += 1) {
      const onset = STARTUP_LEAD_MS + (pos - 1) * DIGIT_INTERVAL_MS;
      env.store.recordDigitOnset(s.session_id, 1, pos, onset, phoneClk(onset));
    }

    // Pos 1 (non-scored, onset 5000): pre-judgement press
    env.store.recordKeypadEvent(s.session_id, {
      key: 'N', edge: 'down', is_repeat: false, phase_at_client: 'WALK_STAGE1', stage_at_client: 1, client: phoneClk(5600),
    });
    // Pos 17 (target in notif_16_21, onset 45000): early +150ms (ignored), valid +650ms (Hit!), dup +1100ms, repeat +1200ms
    const onset17 = STARTUP_LEAD_MS + 16 * DIGIT_INTERVAL_MS;
    env.store.recordKeypadEvent(s.session_id, {
      key: 'N', edge: 'down', is_repeat: false, phase_at_client: 'WALK_STAGE1', stage_at_client: 1, client: phoneClk(onset17 + 150),
    });
    env.store.recordKeypadEvent(s.session_id, {
      key: 'N', edge: 'down', is_repeat: false, phase_at_client: 'WALK_STAGE1', stage_at_client: 1, client: phoneClk(onset17 + 650),
    });
    env.store.recordKeypadEvent(s.session_id, {
      key: 'N', edge: 'down', is_repeat: false, phase_at_client: 'WALK_STAGE1', stage_at_client: 1, client: phoneClk(onset17 + 1100),
    });
    env.store.recordKeypadEvent(s.session_id, {
      key: 'N', edge: 'down', is_repeat: true, phase_at_client: 'WALK_STAGE1', stage_at_client: 1, client: phoneClk(onset17 + 1200),
    });
    // Pos 19 (3-back lure non-target in notif_16_21, onset 50000): false alarm at +800ms
    const onset19 = STARTUP_LEAD_MS + 18 * DIGIT_INTERVAL_MS;
    env.store.recordKeypadEvent(s.session_id, {
      key: 'N', edge: 'down', is_repeat: false, phase_at_client: 'WALK_STAGE1', stage_at_client: 1, client: phoneClk(onset19 + 800),
    });
    // Pos 24 (Pattern B final target in tail_22_24, onset 62500): keypad disconnected during [62000, 65500] -> MUST be anomaly_excluded!
    env.store.setKeypadDisconnected(s.session_id, true, '测试断连', phoneClk(62_000));
    env.store.setKeypadDisconnected(s.session_id, false, '恢复连接', phoneClk(65_500));

    // Stage 2: record all 24 onsets, intentionally miss the first target in #3..#6 (SEQ-07 S2 target is pos 3)
    env.clock.advance(STAGE1_END_MS);
    env.store.markStage1Ended(s.session_id, phoneClk(STAGE1_END_MS));
    env.clock.advance(4000);
    env.store.markReadyCueEnded(s.session_id, phoneClk(STAGE1_END_MS + 4000));
    env.store.recordKeypadEvent(s.session_id, {
      key: 'N', edge: 'down', is_repeat: false, phase_at_client: 'STAGE_BOUNDARY', stage_at_client: null, client: phoneClk(STAGE1_END_MS + 5000),
    });
    for (let pos = 1; pos <= DIGITS_PER_STAGE; pos += 1) {
      const onset = STAGE1_END_MS + 7000 + (pos - 1) * DIGIT_INTERVAL_MS;
      env.store.recordDigitOnset(s.session_id, 2, pos, 2000 + (pos - 1) * DIGIT_INTERVAL_MS, phoneClk(onset));
    }

    const scored = env.store.scoreTrialDigits(s.session_id, trial);
    const p1 = scored.find((d) => d.stage === 1 && d.digit_pos === 1)!;
    const p17 = scored.find((d) => d.stage === 1 && d.digit_pos === 17)!;
    const p19 = scored.find((d) => d.stage === 1 && d.digit_pos === 19)!;
    const p24 = scored.find((d) => d.stage === 1 && d.digit_pos === 24)!;
    assert.equal(p1.outcome, 'non_scored_1_2');
    assert.equal(p1.pre_judgement_press_count, 1);
    assert.equal(p17.outcome, 'hit');
    assert.equal(p17.rt_ms, 650);
    assert.equal(p17.early_press_count, 1);
    assert.equal(p17.duplicate_press_count, 1);
    assert.equal(p17.key_repeat_count, 1);
    assert.equal(p19.outcome, 'fa');
    assert.equal(p19.non_target_repeat_type, 'lag3_lure');
    assert.equal(p24.outcome, 'anomaly_excluded', 'Disconnected keypad window MUST NOT score as miss!');

    // Verify 0-valid-target segment (tail_22_24 after excluding pos 24) hit rate is BLANK (not 100%) and missed S2 first target RT is BLANK!
    const rows = buildTrialsSummaryRows(env.store, [env.store.requireSession(s.session_id)]);
    const idx = (name: string) => TRIALS_SUMMARY_HEADERS.indexOf(name as any);
    assert.equal(seq.stage1.targets.includes(24), true);
    assert.equal(rows[0][idx('s1_pre3_14_targets')], 3);
    assert.equal(rows[0][idx('s1_notif16_21_targets')], 2);
    assert.equal(rows[0][idx('s1_notif16_21_hits')], 1);
    assert.equal(rows[0][idx('s1_notif16_21_fas')], 1);
    assert.equal(rows[0][idx('s1_tail22_24_targets')], 0);
    assert.equal(rows[0][idx('s1_tail22_24_hit_rate')], '', '0-valid-target segment hit rate MUST be blank!');
    assert.equal(rows[0][idx('s2_first_target_hit')], 0);
    assert.equal(rows[0][idx('s2_first_target_rt_ms')], '', 'Missed Stage 2 first target RT MUST be blank!');
  } finally {
    await env.cleanup();
  }
});

test('5. HTTP 端到端链路：ET0 自动触发、问卷、三套信息获取汇总与四表导出', async () => {
  const env = withTempStore();
  const app = createStage3Mh2BackApp(env.store);
  await new Promise<void>((r) => app.listen(0, '127.0.0.1', () => r()));
  const addr = app.address() as { port: number };
  const base = `http://127.0.0.1:${addr.port}`;

  try {
    const health = (await fetch(`${base}/api/health`).then((r) => r.json())) as any;
    assert.equal(health.ok, true);

    const created = (await fetch(`${base}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ participant_id: 'P01' }),
    }).then((r) => r.json())) as any;
    const sid = created.session.session_id;

    // P01 Trial 1 is L-ET0 (MH2-L3)
    await fetch(`${base}/api/sessions/${sid}/enter-context`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trial_index: 1 }),
    });
    const startView = (await fetch(`${base}/api/sessions/${sid}/trial/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clock: phoneClk(0) }),
    }).then((r) => r.json())) as any;
    // Mobile view MUST hide strategy/condition during WALK_STAGE1
    assert.equal(startView.trial.strategy, undefined);

    // 即时通知在第 40.6 秒发出，提前 1 毫秒仍不应发送。
    env.clock.advance(ET0_DISPATCH_MS - 1);
    await env.store.tick();
    assert.equal(env.adapter.sent.length, 0);
    env.clock.advance(1);
    await env.store.tick();
    await env.store.pollDevice();
    assert.equal(env.adapter.sent.length, 1);

    // Complete trial & submit Q1-Q4 (correct answer for MH2-L3 is 'B')
    env.clock.advance(STAGE1_END_MS - ET0_DISPATCH_MS);
    env.store.markStage1Ended(sid, phoneClk(STAGE1_END_MS));
    env.clock.advance(5000);
    env.store.markReadyCueEnded(sid, phoneClk(STAGE1_END_MS + 5000));
    env.store.recordKeypadEvent(sid, {
      key: 'N', edge: 'down', is_repeat: false, phase_at_client: 'STAGE_BOUNDARY', stage_at_client: null, client: phoneClk(STAGE1_END_MS + 6000),
    });
    env.clock.advance(62_000);
    env.store.markStage2Completed(sid, phoneClk(STAGE1_END_MS + 68_000));

    const afterP1 = (await fetch(`${base}/api/sessions/${sid}/eval/part1`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ q1_interference: 4, q2_notice: 'A', q2_1_choice: 'B', clock: phoneClk(140_000) }),
    }).then((r) => r.json())) as any;
    assert.equal(afterP1.phase, 'EVAL_PART2');
    assert.equal(afterP1.trial.strategy, 'ET0');

    const afterP2 = (await fetch(`${base}/api/sessions/${sid}/eval/part2`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ q3_acceptability: 2, q4_preference: 'ET2', clock: phoneClk(145_000) }),
    }).then((r) => r.json())) as any;
    assert.equal(afterP2.phase, 'TRIAL_CONTEXT');
    assert.equal(afterP2.current_trial_index, 2);

    // Verify all 4 exports return 200 and non-empty data
    const [trialsCsv, digitsCsv, infoCsv, rawJsonl] = await Promise.all([
      fetch(`${base}/api/export/trials.csv`).then((r) => r.text()),
      fetch(`${base}/api/export/digits.csv`).then((r) => r.text()),
      fetch(`${base}/api/export/info-summary.csv`).then((r) => r.text()),
      fetch(`${base}/api/sessions/${sid}/export/raw.jsonl`).then((r) => r.text()),
    ]);
    assert.ok(trialsCsv.includes('MH2-L3'));
    assert.ok(digitsCsv.includes('SEQ-05'));
    assert.ok(infoCsv.includes('ALL_FORMAL'));
    assert.ok(rawJsonl.includes('"record_type":"event"'));

    // Also confirm pure export helpers
    assert.equal(buildNbackDigitsRows(env.store, [env.store.requireSession(sid)]).length, DIGITS_PER_STAGE * 2);
    assert.ok(buildInfoSummaryRows(env.store, [env.store.requireSession(sid)]).length >= 7);
    assert.equal(buildPostSessionTlxRows([env.store.requireSession(sid)]).length, 0);
    assert.ok(buildRawEventsJsonl(env.store, sid).length > 100);
  } finally {
    await new Promise<void>((r) => app.close(() => r()));
    await env.cleanup();
  }
});
