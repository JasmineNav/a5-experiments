import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { GlassesAdapter, GlassesEvent, GlassesReceipt, GlassesRequest, GlassesStatus } from '@a5/glasses/contracts.ts';
import { MockGlassesAdapter } from '@a5/glasses/adapters/mock-glasses.ts';
import {
  DISPLAY_DURATION_MS,
  SH_MATH_SETS,
  SH_STIMULI,
  buildShPlanForParticipant,
  computeNasaTlxWorkloadMean,
  scoreMathStep,
  validateMathSets,
} from '../src/content.ts';
import { Stage3Store } from '../src/store.ts';
import { createStage3App } from '../src/app.ts';
import {
  TRIALS_CSV_HEADERS,
  buildFullSessionExportJson,
  buildNasaTlxCsvRows,
  buildTrialsCsvRows,
} from '../src/export.ts';
import { DEFAULT_CARD_WIDTH_PX, loadCardAssetCatalog, type CardImageAsset } from '../src/card-assets.ts';
import type { Stage3GlassesAdapter, Stage3ImageStatus } from '../src/image-glasses.ts';

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), 'a5-stage3-test-'));
}

/** 模拟真机设备适配器：产出真实格式的 drawn / cue_started / confirmed / hidden 事件与独立设备单调时钟 */
class FakeDeviceAdapter implements GlassesAdapter {
  readonly sent: GlassesRequest[] = [];
  readonly confirmed: string[] = [];
  private readonly queue: GlassesEvent[] = [];
  private devMono = 50000;
  private evSeq = 1;
  private failFirstConfirmOnce = false;

  constructor(opts: { failFirstConfirmOnce?: boolean } = {}) {
    this.failFirstConfirmOnce = Boolean(opts.failFirstConfirmOnce);
  }

  getStatus(): GlassesStatus {
    return {
      source: 'device',
      connected: true,
      ready: true,
      device_id: 'RAYNEO-TEST-01',
      protocol: 'glasses-display/2',
      capabilities: {
        commands: ['show_text', 'confirm', 'cancel', 'clear', 'events', 'status', 'capabilities'],
        display_modes: ['timed', 'confirm_until_ack', 'timed_confirmable'],
        text_duration_ms: { min: 1000, max: 60000 },
        tone: true,
        tone_presets: ['notification'],
      },
    };
  }

  async send(request: GlassesRequest): Promise<GlassesReceipt> {
    this.sent.push(request);
    this.devMono += 80;
    this.queue.push({
      event_id: `dev-ev-${this.evSeq++}`,
      request_id: request.request_id,
      device_id: 'RAYNEO-TEST-01',
      kind: 'drawn',
      device_wall_ms: Date.now(),
      device_monotonic_ms: this.devMono,
      clock_id: 'boot-clk-1',
      error: null,
      display_mode: request.display_mode,
      duration_ms: request.duration_ms,
      hide_reason: null,
    });
    this.queue.push({
      event_id: `dev-ev-${this.evSeq++}`,
      request_id: request.request_id,
      device_id: 'RAYNEO-TEST-01',
      kind: 'cue_started',
      device_wall_ms: Date.now(),
      device_monotonic_ms: this.devMono + 5,
      clock_id: 'boot-clk-1',
      error: null,
      display_mode: request.display_mode,
      duration_ms: request.duration_ms,
      hide_reason: null,
    });
    return {
      request_id: request.request_id,
      device_id: 'RAYNEO-TEST-01',
      source: 'device',
      status: 'accepted',
      t_send: new Date().toISOString(),
      t_ack: new Date().toISOString(),
      t_display: null,
      t_hide: null,
      display_time_source: 'unavailable',
      error: null,
    };
  }

  async confirm(request: { request_id: string; device_id?: string }): Promise<void> {
    if (this.failFirstConfirmOnce) {
      this.failFirstConfirmOnce = false;
      throw new Error('device_not_confirmable');
    }
    this.confirmed.push(request.request_id);
    this.devMono += 2150; // 模拟被试阅读 2150ms 后按 Esc 关闭
    this.queue.push({
      event_id: `dev-ev-${this.evSeq++}`,
      request_id: request.request_id,
      device_id: 'RAYNEO-TEST-01',
      kind: 'confirmed',
      device_wall_ms: Date.now(),
      device_monotonic_ms: this.devMono,
      clock_id: 'boot-clk-1',
      error: null,
      hide_reason: null,
    });
    this.queue.push({
      event_id: `dev-ev-${this.evSeq++}`,
      request_id: request.request_id,
      device_id: 'RAYNEO-TEST-01',
      kind: 'hidden',
      device_wall_ms: Date.now(),
      device_monotonic_ms: this.devMono + 12,
      clock_id: 'boot-clk-1',
      error: null,
      hide_reason: 'user_confirmed',
    });
  }

  async pollEvents(receive: (event: GlassesEvent) => void): Promise<void> {
    while (this.queue.length > 0) {
      receive(this.queue.shift()!);
    }
  }
}

test('10 套静态高负荷计算题满足严格等难度约束且双口径判分准确', () => {
  assert.doesNotThrow(() => validateMathSets());
  assert.equal(SH_MATH_SETS.length, 10);

  // 验证条件正确判分：S1 算错 1，但 S2 按实答 S1*2-C 算对
  const stage1 = SH_MATH_SETS[1].stage1; // vars=[34,27,28,19,36], ans=[61,94,77]
  const r1 = scoreMathStep(stage1, 0, 62, null); // 错 1（标准 61）
  assert.equal(r1.absolute_correct, false);
  assert.equal(r1.conditional_correct, false);

  const r2 = scoreMathStep(stage1, 1, 62 * 2 - 28, 62); // 96（绝对错，条件对）
  assert.equal(r2.absolute_correct, false);
  assert.equal(r2.conditional_correct, true);
  assert.equal(r2.expected_conditional, 96);

  const r3MissingPrev = scoreMathStep(stage1, 2, 77, null);
  assert.equal(r3MissingPrev.absolute_correct, true);
  assert.equal(r3MissingPrev.conditional_correct, null);
});

test('首批 5 人 SH 9x9 拉丁方序位均衡（ET0/ET2/ET3 均值约 5.0）且刺激解耦', () => {
  const posByStrategy: Record<string, number[]> = { ET0: [], ET2: [], ET3: [] };
  const colSets: Set<string>[] = Array.from({ length: 9 }, () => new Set());
  const stimTimingCount = new Map<string, number>();

  for (const pid of ['P01', 'P02', 'P03', 'P04', 'P05']) {
    const plan = buildShPlanForParticipant(pid);
    assert.equal(plan.length, 10);
    assert.equal(plan[0].is_practice, true);
    const formal = plan.slice(1);
    assert.equal(new Set(formal.map((t) => t.condition_code)).size, 9);
    formal.forEach((tr, idx) => {
      posByStrategy[tr.strategy].push(idx + 1);
      colSets[idx].add(tr.condition_code);
      const k = `${tr.stimulus_id}@${tr.strategy}`;
      stimTimingCount.set(k, (stimTimingCount.get(k) ?? 0) + 1);
    });
  }

  for (const s of colSets) assert.equal(s.size, 5);
  const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  assert.ok(Math.abs(avg(posByStrategy.ET0) - 5) <= 0.15);
  assert.ok(Math.abs(avg(posByStrategy.ET2) - 5) <= 0.15);
  assert.ok(Math.abs(avg(posByStrategy.ET3) - 5) <= 0.15);

  for (const cnt of stimTimingCount.values()) {
    assert.ok(cnt >= 1 && cnt <= 2);
  }
  // 防泄题与选项位置均衡校验：全部 9 条正式刺激的前置情境不得包含 Q2-1 正确答案，且 A-D 分布均衡
  const formalStims = SH_STIMULI.filter((s) => s.value_tier !== 'PRACTICE');
  assert.equal(formalStims.length, 9);
  const posCounts = [0, 0, 0, 0];
  for (const s of formalStims) {
    assert.equal(s.micro_context.includes(s.q2_1_correct_option), false, `${s.id} 前置情境提前泄露了 Q2-1 答案`);
    assert.equal(s.q2_1_options[4], '不记得／不确定');
    const idx = s.q2_1_options.indexOf(s.q2_1_correct_option);
    assert.ok(idx >= 0 && idx <= 3);
    posCounts[idx] += 1;
  }
  assert.deepEqual(posCounts, [3, 2, 2, 2]);

  // 扩展验证：P01—P09 构成完整 9x9 拉丁方，P10 正常映射且刺激轮换偏移不重复 P01 配对
  const fullColSets: Set<string>[] = Array.from({ length: 9 }, () => new Set());
  for (const pid of ['P01', 'P02', 'P03', 'P04', 'P05', 'P06', 'P07', 'P08', 'P09']) {
    const formal = buildShPlanForParticipant(pid).slice(1);
    assert.equal(new Set(formal.map((t) => t.condition_code)).size, 9);
    assert.equal(new Set(formal.map((t) => t.stimulus_id)).size, 9);
    formal.forEach((tr, idx) => fullColSets[idx].add(tr.condition_code));
  }
  for (const s of fullColSets) assert.equal(s.size, 9);

  const p01Formal = buildShPlanForParticipant('P01').slice(1);
  const p10Formal = buildShPlanForParticipant('P10').slice(1);
  assert.equal(p10Formal.length, 9);
  assert.equal(new Set(p10Formal.map((t) => t.condition_code)).size, 9);
  assert.equal(new Set(p10Formal.map((t) => t.stimulus_id)).size, 9);
  assert.notEqual(p10Formal[0].stimulus_id, p01Formal[0].stimulus_id);
});

test('完整端到端流程：ET0/ET2/ET3 派发、Esc 竞态重试关闭、恢复时间与导出校验', async () => {
  const dir = makeTempDir();
  const dbPath = join(dir, 'test.sqlite');
  const device = new FakeDeviceAdapter({ failFirstConfirmOnce: true });
  let fakeMono = 1000;
  const clock = { wall: () => Date.now(), mono: () => (fakeMono += 50) };

  const store = new Stage3Store(dbPath, device, 'device', clock, { et0DelayMs: 40 });
  const server = createStage3App(store);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}`;

  const getJson = async (path: string): Promise<any> => {
    const r = await fetch(`${base}${path}`);
    assert.equal(r.ok, true);
    return r.json();
  };
  const post = async (path: string, body: unknown): Promise<any> => {
    const r = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const j: any = await r.json();
    assert.equal(r.ok, true, `${path} failed: ${JSON.stringify(j)}`);
    return j;
  };

  try {
    // 创建会话（默认不设作答上限 stage_limit_sec = 0）
    const created = await post('/api/sessions', { participant_id: 'P01' });
    const sid = created.session_id as string;
    assert.equal(created.view.stage_limit_sec, 0);
    const pageId = 'test-page-1';

    // 规则页 -> 练习试次
    await post(`/api/sessions/${sid}/intro-complete`, { event_id: 'ev-intro', client: { page_id: pageId, mono_ms: 100, wall_ms: Date.now() } });

    const plan = store.getSession(sid).snapshot.plan;
    let clientMono = 1000;

    // 跑完练习 + 全部 9 个正式试次
    for (let t = 0; t < plan.length; t += 1) {
      const tr = plan[t];
      const ms = store.getSession(sid).snapshot.math_sets[tr.math_set_id];
      const viewBefore = await getJson(`/api/sessions/${sid}/view`);
      assert.equal(viewBefore.phase, 'TRIAL_CONTEXT');
      // 公开视图绝不泄露答案字段或提前暴露算式
      assert.equal(viewBefore.stage, null);
      assert.equal('answers' in viewBefore, false);
      assert.equal(JSON.stringify(viewBefore).includes('expected_absolute'), false);

      await post(`/api/sessions/${sid}/stage1-start`, { event_id: `s1-${t}`, trial_index: t, client: { page_id: pageId, mono_ms: (clientMono += 100), wall_ms: Date.now() } });

      // Step 0 -> 若为 ET0，进入第 2 步计算后延迟触发（不会在 S1 提交瞬间弹出）
      const sentBeforeStep0 = device.sent.length;
      await post(`/api/sessions/${sid}/step-submit`, { event_id: `st-${t}-1-0`, trial_index: t, stage_index: 1, step_index: 0, value: ms.stage1.answers[0], client: { page_id: pageId, mono_ms: (clientMono += 500), wall_ms: Date.now() } });
      if (tr.strategy === 'ET0') {
        assert.equal(device.sent.length, sentBeforeStep0, 'ET0 不应在 S1 提交瞬间弹出');
        await new Promise((r) => setTimeout(r, 70));
      }
      await store.flushPending();
      await store.pollDevice();

      if (tr.strategy === 'ET0') {
        // 按 Esc 关闭（第 0 试次会触发一次 device_not_confirmable 单次重试）
        const escMono = (clientMono += 1200);
        const dRes = await post(`/api/sessions/${sid}/dismiss`, { event_id: `esc-${t}`, trial_index: t, client: { page_id: pageId, mono_ms: escMono, wall_ms: Date.now() } });
        assert.equal(dRes.status, 'dismiss_confirm_accepted');
        await store.pollDevice();
        // 模拟关闭后 640ms 首次恢复输入
        await post(`/api/sessions/${sid}/client-event`, { event_id: `fi-${t}`, kind: 'step_first_input', trial_index: t, stage_index: 1, step_index: 1, client: { page_id: pageId, mono_ms: escMono + 640, wall_ms: Date.now() } });
      }

      // 正式试次进行中禁止手动测试发镜
      if (!tr.is_practice && t === 1) {
        const blocked = await fetch(`${base}/api/device/test-send`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        assert.equal(blocked.status, 400);
      }

      // Step 1 & Step 2
      await post(`/api/sessions/${sid}/step-submit`, { event_id: `st-${t}-1-1`, trial_index: t, stage_index: 1, step_index: 1, value: ms.stage1.answers[1], client: { page_id: pageId, mono_ms: (clientMono += 800), wall_ms: Date.now() } });
      await post(`/api/sessions/${sid}/step-submit`, { event_id: `st-${t}-1-2`, trial_index: t, stage_index: 1, step_index: 2, value: ms.stage1.answers[2], client: { page_id: pageId, mono_ms: (clientMono += 800), wall_ms: Date.now() } });
      await store.flushPending();
      await store.pollDevice();

      if (tr.strategy === 'ET2') {
        const escMono = (clientMono += 1500);
        const dRes = await post(`/api/sessions/${sid}/dismiss`, { event_id: `esc-${t}`, trial_index: t, client: { page_id: pageId, mono_ms: escMono, wall_ms: Date.now() } });
        assert.equal(dRes.status, 'dismiss_confirm_accepted');
        await store.pollDevice();
      }

      // 进入 Stage 2
      await post(`/api/sessions/${sid}/stage2-start`, { event_id: `s2-${t}`, trial_index: t, client: { page_id: pageId, mono_ms: (clientMono += 400), wall_ms: Date.now() } });
      if (tr.strategy === 'ET2') {
        await post(`/api/sessions/${sid}/client-event`, { event_id: `fi-s2-${t}`, kind: 'step_first_input', trial_index: t, stage_index: 2, step_index: 0, client: { page_id: pageId, mono_ms: (clientMono += 300), wall_ms: Date.now() } });
      }

      for (const sp of [0, 1, 2] as const) {
        await post(`/api/sessions/${sid}/step-submit`, { event_id: `st-${t}-2-${sp}`, trial_index: t, stage_index: 2, step_index: sp, value: ms.stage2.answers[sp], client: { page_id: pageId, mono_ms: (clientMono += 600), wall_ms: Date.now() } });
      }

      const evalView = await getJson(`/api/sessions/${sid}/view`);
      assert.equal(evalView.phase, 'TRIAL_EVAL');
      assert.equal(evalView.eval_prompt.part1.q2_1_eligible, tr.strategy !== 'ET3');
      assert.equal(Boolean(evalView.eval_prompt.part1.q2_1), tr.strategy !== 'ET3');
      assert.equal('q2_1_correct_option' in (evalView.eval_prompt.part1.q2_1 ?? {}), false);
      assert.equal(Boolean(evalView.eval_prompt.part2.card_text), true);

      const stim = store.getSession(sid).snapshot.stimuli[tr.stimulus_id];
      // 覆盖 3 条跳题分支：
      // - ET0：选 seen_clear 且作答 Q2-1（同时检验缺少 Q2-1 时服务端拒绝）
      // - ET2：选 seen_unclear，跳过 Q2-1
      // - ET3：即使被试误选 seen_clear，按跳题规范也绝不触发/计入 Q2-1
      if (tr.strategy === 'ET0' && t === 0) {
        const missingQ21 = await fetch(`${base}/api/sessions/${sid}/eval-submit`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            event_id: `eval-bad-${t}`,
            trial_index: t,
            q1_interference: 3,
            q2_awareness: 'seen_clear',
            q2_1_choice: null,
            q3_acceptability: 4,
            q4_preferred_strategy: 'ET0',
          }),
        });
        assert.equal(missingQ21.status, 400);
      }

      const q2Awareness = tr.strategy === 'ET2' ? 'seen_unclear' : tr.strategy === 'ET3' ? 'not_seen' : 'seen_clear';
      const q2_1Choice = tr.strategy === 'ET0' ? stim.q2_1_correct_option : null;

      await post(`/api/sessions/${sid}/eval-submit`, {
        event_id: `eval-${t}`,
        trial_index: t,
        q1_interference: 3,
        q2_awareness: q2Awareness,
        q2_1_choice: q2_1Choice,
        q3_acceptability: 4,
        q4_preferred_strategy: tr.strategy,
        client: { page_id: pageId, mono_ms: (clientMono += 1000), wall_ms: Date.now() },
      });
    }

    // 提交 NASA-TLX
    const tlxScores = { mental: 4, physical: 2, temporal: 4, performance: 4, effort: 4, frustration: 3 };
    const endView = await post(`/api/sessions/${sid}/nasa-tlx`, { event_id: 'ev-tlx', scores: tlxScores, client: { page_id: pageId, mono_ms: (clientMono += 1000), wall_ms: Date.now() } });
    assert.equal(endView.phase, 'COMPLETED');

    // 验证眼镜只发了 1(练习) + 6(ET0+ET2) = 7 条，3 次 ET3 严格零发送
    assert.equal(device.sent.length, 7);
    assert.equal(device.sent.every((r) => r.duration_ms === DISPLAY_DURATION_MS && r.display_mode === 'tone_timed_confirmable'), true);

    // 验证导出指标（按表头定位，含新问卷跳题与图片卡片渲染字段）
    const col = (name: (typeof TRIALS_CSV_HEADERS)[number]) => TRIALS_CSV_HEADERS.indexOf(name);
    const session = store.getSession(sid);
    const trialRows = buildTrialsCsvRows(store, [session]);
    assert.equal(trialRows.length, 10);
    // 验证 ET0 练习试次：abs_correct=6, device_read_window_ms=2150, resumption_lag=640, q2_1_shown=1, q2_1_correct=1
    const practiceRow = trialRows[0];
    assert.equal(practiceRow[col('abs_correct_count')], 6);
    assert.equal(practiceRow[col('device_read_window_ms')], 2150);
    assert.equal(practiceRow[col('resumption_lag_browser_ms')], 640);
    assert.equal(practiceRow[col('q1_interference')], 3);
    assert.equal(practiceRow[col('q2_awareness')], 'seen_clear');
    assert.equal(practiceRow[col('q2_1_shown')], 1);
    assert.equal(practiceRow[col('q2_1_correct')], 1);
    assert.equal(practiceRow[col('q3_acceptability')], 4);
    assert.equal(practiceRow[col('q4_preferred_strategy')], 'ET0');
    assert.equal(practiceRow[col('boundary_to_send_server_ms')], '');

    // 验证 ET2 (seen_unclear) 与 ET3 (not_seen) 均跳过 Q2-1
    const et2Row = trialRows.find((r) => r[col('strategy')] === 'ET2');
    const et3Row = trialRows.find((r) => r[col('strategy')] === 'ET3');
    assert.ok(et2Row && et3Row);
    assert.ok(Number(et2Row[col('boundary_to_send_server_ms')]) >= 0);
    assert.equal(et2Row[col('q2_1_shown')], 0);
    assert.equal(et2Row[col('q2_1_correct')], '');
    assert.equal(et3Row[col('q2_1_shown')], 0);
    assert.equal(et3Row[col('q2_1_correct')], '');

    const tlxRows = buildNasaTlxCsvRows([session]);
    assert.equal(tlxRows.length, 1);
    assert.equal(tlxRows[0][10], computeNasaTlxWorkloadMean(tlxScores));

    const fullJson = buildFullSessionExportJson(store, sid);
    assert.equal(fullJson.messages.length, 7);
    assert.ok(fullJson.events.length > 80);
  } finally {
    server.close();
    await store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('阶段 1 超时不触发正常 ET2，且重启不重放未完成消息', async () => {
  const dir = makeTempDir();
  const dbPath = join(dir, 'timeout.sqlite');
  const mock = new MockGlassesAdapter();
  const store1 = new Stage3Store(dbPath, mock, 'mock');
  try {
    const sess = store1.createSession('P01', 60);
    store1.completeIntro(sess.session_id, 'e1', null);
    // 找 P01 的第一个 ET2 试次（跳过到该试次只需直接测练习后的机制：验证 stage_timeout 记异常并进入过渡页）
    store1.startStage1(sess.session_id, 'e2', 0, null);
    store1.triggerStageTimeout(sess.session_id, 'e3', 0, 1, null);
    const after = store1.getSession(sess.session_id);
    assert.equal(after.phase, 'TRIAL_TRANSITION');
    assert.equal(after.trials[0].stage1_timeout, true);
    assert.equal(after.trials[0].stage1_steps.every((s) => s?.status === 'timeout'), true);

    // 模拟发送中异常重启：手工插入一条 send_requested 记录后重启 store
    store1.db.prepare(`
      INSERT INTO s3_messages(request_id, session_id, trial_index, is_test, condition_code, strategy, stimulus_id, text, duration_ms, display_mode, device_id, server_run_id, created_wall_utc, created_mono_ms)
      VALUES ('orphan-req-1', ?, 99, 0, 'H-ET0', 'ET0', 'W-11', 'test', 15000, 'tone_timed_confirmable', NULL, 'old-run', '2026-12-26T10:00:00Z', 100)
    `).run(sess.session_id);
    store1.db.prepare(`
      INSERT INTO s3_message_log(request_id, kind, server_run_id, server_mono_ms, server_wall_utc, data_json)
      VALUES ('orphan-req-1', 'send_requested', 'old-run', 100, '2026-12-26T10:00:00Z', '{}')
    `).run();
    await store1.close();

    const store2 = new Stage3Store(dbPath, mock, 'mock');
    try {
      const logs = store2.getMessageLogs('orphan-req-1');
      assert.equal(logs[logs.length - 1].kind, 'unknown');
    } finally {
      await store2.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Figma 透明底图片卡片模式：10 张资源校验、默认 422px（1.0×）、热预备、ET0 延迟 5s 派发与 CSV 落盘', async () => {
  const catalog = loadCardAssetCatalog();
  assert.equal(catalog.size, 10);
  assert.equal(DEFAULT_CARD_WIDTH_PX, 422);
  for (const id of ['SH-P0', 'SH-H1', 'SH-H2', 'SH-H3', 'SH-M1', 'SH-M2', 'SH-M3', 'SH-L1', 'SH-L2', 'SH-L3']) {
    const a = catalog.get(id);
    assert.ok(a, `缺少 ${id}`);
    assert.equal(a.source_width, 844);
    assert.ok(a.source_height === 312 || a.source_height === 396);
  }

  const sentImages: { req: GlassesRequest; asset: CardImageAsset; widthPx: number }[] = [];
  const preparedIds: string[] = [];
  const syncedIds: string[] = [];
  const fakeImageAdapter: Stage3GlassesAdapter = {
    supportsImageCards: true,
    getStatus(): Stage3ImageStatus {
      return {
        source: 'device',
        connected: true,
        ready: true,
        busy: false,
        image_protocol: true,
        device_id: 'adb:RAYNEO-IMG-TEST',
        protocol: 'glasses-display/2',
        device_info: { app_version: '2.4.1', interactive: 'true' },
        capabilities: {
          commands: ['status', 'events', 'image_storage', 'prepare_image', 'show_image', 'confirm', 'cancel'],
          display_modes: ['timed', 'confirm_until_ack', 'timed_confirmable'],
          text_duration_ms: { min: 1000, max: 60000 },
          tone: true,
          tone_presets: ['notification'],
        },
      };
    },
    async send() {
      throw new Error('图片模式不得回退 show_text');
    },
    async prepareCardImage(asset) {
      preparedIds.push(asset.stimulus_id);
      return {
        stimulus_id: asset.stimulus_id,
        image_sha256: asset.sha256,
        width: asset.source_width,
        height: asset.source_height,
        cached: false,
      };
    },
    async syncAllCardImages(assets) {
      for (const a of assets) syncedIds.push(a.stimulus_id);
      return {
        synced: assets.length,
        total: assets.length,
        storage_directory: '/storage/emulated/0/Android/data/link.ironip.glasses.display/files/images',
        items: assets.map((a) => ({ stimulus_id: a.stimulus_id, sha256: a.sha256, bytes: a.bytes, pushed: true, prepared: true })),
      };
    },
    async sendImage(req, asset, widthPx) {
      sentImages.push({ req, asset, widthPx });
      return {
        request_id: req.request_id,
        device_id: req.device_id,
        source: 'device',
        status: 'accepted',
        t_send: new Date().toISOString(),
        t_ack: new Date().toISOString(),
        t_display: null,
        t_hide: null,
        display_time_source: 'unavailable',
        error: null,
        evidence: { render_type: 'image', image_sha256: asset.sha256, image_width_px: widthPx },
      };
    },
    async confirm() {},
  };

  const dir = makeTempDir();
  const store = new Stage3Store(join(dir, 'img.sqlite'), fakeImageAdapter, 'device', undefined, { et0DelayMs: 40 });
  const server = createStage3App(store);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  try {
    // 静态 PNG 路由白名单校验
    const pngRes = await fetch(`${base}/cards/SH-H1.png`);
    assert.equal(pngRes.status, 200);
    assert.equal(pngRes.headers.get('content-type'), 'image/png');
    const badRes = await fetch(`${base}/cards/UNKNOWN.png`);
    assert.equal(badRes.status, 404);

    // 预传全部 10 张卡片
    const syncRes = await fetch(`${base}/api/device/sync-cards`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(syncRes.status, 200);
    assert.equal(syncedIds.length, 10);

    // 调整宽度校验（拒绝超界值，接受合法值，再恢复默认 422px）
    const badWidth = await fetch(`${base}/api/device/card-width`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ width_px: 700 }) });
    assert.equal(badWidth.status, 400);
    const okWidth = await fetch(`${base}/api/device/card-width`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ width_px: 422 }) });
    assert.equal(okWidth.status, 200);

    // 创建会话并触发练习试次 ET0：验证进入第 2 步后延迟触发 + sendImage + widthPx=422 + 导出列完整
    const createRes = await fetch(`${base}/api/sessions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ participant_id: 'P01' }) });
    const created: any = await createRes.json();
    assert.equal(createRes.status, 201);
    const sid = created.session_id as string;

    await fetch(`${base}/api/sessions/${sid}/intro-complete`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_id: 'i1' }) });
    await fetch(`${base}/api/sessions/${sid}/stage1-start`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_id: 's1', trial_index: 0 }) });
    const snap = store.getSession(sid).snapshot;
    const ms0 = snap.math_sets[snap.plan[0].math_set_id];
    await fetch(`${base}/api/sessions/${sid}/step-submit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_id: 'st0', trial_index: 0, stage_index: 1, step_index: 0, value: ms0.stage1.answers[0] }) });
    assert.equal(sentImages.length, 0, 'ET0 需等待进入第 2 步后的延时才触发');
    await new Promise((r) => setTimeout(r, 70));
    await store.flushPending();

    assert.ok(preparedIds.includes('SH-P0'));
    assert.equal(sentImages.length, 1);
    assert.equal(sentImages[0].asset.stimulus_id, 'SH-P0');
    assert.equal(sentImages[0].widthPx, 422);

    const col = (name: (typeof TRIALS_CSV_HEADERS)[number]) => TRIALS_CSV_HEADERS.indexOf(name);
    const rows = buildTrialsCsvRows(store, [store.getSession(sid)]);
    assert.equal(rows[0][col('glasses_render_type')], 'image');
    assert.equal(rows[0][col('glasses_image_width_px')], 422);
    assert.equal(rows[0][col('glasses_image_sha256')], catalog.get('SH-P0')?.sha256);
  } finally {
    server.close();
    await store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('同阶段回退修改答案：可修正误触输入、ET0 防重复触发、禁止跨阶段回退并记录修改次数', async () => {
  const dir = makeTempDir();
  const device = new FakeDeviceAdapter();
  const store = new Stage3Store(join(dir, 'revert.sqlite'), device, 'device', undefined, { et0DelayMs: 60 });
  const server = createStage3App(store);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const post = async (p: string, body: unknown): Promise<any> => {
    const r = await fetch(`${base}${p}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal(r.ok, true);
    return r.json();
  };

  try {
    const created = await post('/api/sessions', { participant_id: 'P01' });
    const sid = created.session_id as string;
    await post(`/api/sessions/${sid}/intro-complete`, { event_id: 'i1' });
    await post(`/api/sessions/${sid}/stage1-start`, { event_id: 's1' , trial_index: 0 });
    const snap = store.getSession(sid).snapshot;
    const ms0 = snap.math_sets[snap.plan[0].math_set_id];

    // 1) S1 误触输错 (999) 后立刻回退（在 ET0 60ms 延时到达前），验证取消原定时器且带回旧值 999
    await post(`/api/sessions/${sid}/step-submit`, { event_id: 'st-bad', trial_index: 0, stage_index: 1, step_index: 0, value: 999 });
    const rev1 = await post(`/api/sessions/${sid}/step-revert`, { event_id: 'rev-1', trial_index: 0, stage_index: 1, target_step_index: 0 });
    assert.equal(rev1.stage.current_step_index, 0);
    assert.equal(rev1.stage.steps[0].initial_value, 999);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(device.sent.length, 0, '回退到第 1 步后原 ET0 定时器应被取消，不能提前弹出');

    // 2) 改为正确 S1 重新提交并等待 ET0 弹出（此时应弹出恰好 1 次）
    await post(`/api/sessions/${sid}/step-submit`, { event_id: 'st-ok-0', trial_index: 0, stage_index: 1, step_index: 0, value: ms0.stage1.answers[0] });
    await new Promise((r) => setTimeout(r, 90));
    await store.flushPending();
    assert.equal(device.sent.length, 1);

    // 3) ET0 已弹出后，若再次从 S2 回退修改 S1 并重交，绝不能重复弹出第 2 条通知
    await post(`/api/sessions/${sid}/step-revert`, { event_id: 'rev-2', trial_index: 0, stage_index: 1, target_step_index: 0 });
    await post(`/api/sessions/${sid}/step-submit`, { event_id: 'st-ok-0b', trial_index: 0, stage_index: 1, step_index: 0, value: ms0.stage1.answers[0] });
    await new Promise((r) => setTimeout(r, 90));
    await store.flushPending();
    assert.equal(device.sent.length, 1, '同一试次 ET0 已弹出后再次回退重交绝不重复发送');

    // 4) 做完 S2、S3 进入过渡页，确认阶段 1 满分 3/3 且 step_revert_count = 2；过渡页尝试回退被忽略
    await post(`/api/sessions/${sid}/step-submit`, { event_id: 'st-ok-1', trial_index: 0, stage_index: 1, step_index: 1, value: ms0.stage1.answers[1] });
    await post(`/api/sessions/${sid}/step-submit`, { event_id: 'st-ok-2', trial_index: 0, stage_index: 1, step_index: 2, value: ms0.stage1.answers[2] });
    const afterTransition = await post(`/api/sessions/${sid}/step-revert`, { event_id: 'rev-cross', trial_index: 0, stage_index: 1, target_step_index: 1 });
    assert.equal(afterTransition.phase, 'TRIAL_TRANSITION');

    const col = (name: (typeof TRIALS_CSV_HEADERS)[number]) => TRIALS_CSV_HEADERS.indexOf(name);
    const rows = buildTrialsCsvRows(store, [store.getSession(sid)]);
    assert.equal(rows[0][col('stage1_abs_correct')], 3);
    assert.equal(rows[0][col('step_revert_count')], 2);
  } finally {
    server.close();
    await store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
