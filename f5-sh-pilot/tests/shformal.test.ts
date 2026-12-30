import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { MockGlassesAdapter } from '@a5/glasses/adapters/mock-glasses.ts';
import type { GlassesRequest } from '@a5/glasses/contracts.ts';
import { loadContent, validateContent, passesCheck, deadlineMinutes, parseCondition, CONDITIONS } from '../src/shformal/content.ts';
import type { Content } from '../src/shformal/content.ts';
import { standard, score, configNumber, conditionsFor, taskSequence, FIELDS, view } from '../src/shformal/model.ts';
import type { Action } from '../src/shformal/model.ts';
import { ShFormalStore } from '../src/shformal/store.ts';
import { createShFormalApp } from '../src/shformal/app.ts';
import { feeFilled, progressOf } from '../public/shformal/rules.js';
import { loadContent as loadPilot3 } from '../src/pilot3/content.ts';
import { fileURLToPath } from 'node:url';

const content = loadContent();
function fakeClock() { const c = { t: 1_000_000, wall: () => 1_763_200_000_000 + c.t, mono: () => c.t, advance(ms: number) { c.t += ms; } }; return c; }
class CountingMock extends MockGlassesAdapter {
  sent: GlassesRequest[] = []; confirmed: string[] = [];
  override send(request: GlassesRequest) { this.sent.push(request); return super.send(request); }
  override async confirm(request?: { request_id: string }) { if (request) this.confirmed.push(request.request_id); }
}
async function fixture() {
  const adapter = new CountingMock(), clock = fakeClock();
  const dir = await mkdtemp(join(tmpdir(), 'a5-shformal-'));
  const store = new ShFormalStore(join(dir, 'sh-formal.sqlite'), content, adapter, clock);
  return { dir, store, adapter, clock, async cleanup() { await store.close().catch(() => {}); await rm(dir, { recursive: true, force: true }); } };
}
type F = Awaited<ReturnType<typeof fixture>>;
let seq = 0;
function act(f: F, id: string, action: Action, ms = 100) {
  f.clock.advance(ms);
  return f.store.command(id, `c${++seq}`, f.store.get(id).revision, action);
}
function fill(f: F, id: string) {
  const s = f.store.get(id); const a = standard(s.trials[s.index].task);
  for (const field of FIELDS) act(f, id, { type: 'input', field, value: a[field] });
}
function doPractice(f: F, id: string) {
  act(f, id, { type: 'compute' }); fill(f, id); act(f, id, { type: 'next' }); fill(f, id); act(f, id, { type: 'next' }); act(f, id, { type: 'continue' });
  assert.equal(f.store.get(id).stage, 'scenario');
}
/** 正式任务主体：情景 → 要求 → 计算（停留 computeMs）→ 2 秒过渡 → 表单 → 已提交 → 继续。 */
function doMainTask(f: F, id: string, computeMs = 95_000) {
  act(f, id, { type: 'requirements' }); act(f, id, { type: 'compute' });
  f.clock.advance(computeMs); fill(f, id); act(f, id, { type: 'next' });
  f.clock.advance(2000); act(f, id, { type: 'transcribe' }); fill(f, id); act(f, id, { type: 'next' }); act(f, id, { type: 'continue' });
}
const N_KEYS = ['disrupt_thinking', 'distract_attention', 'interrupt_progress', 'usefulness', 'timing_appropriateness', 'timeliness'];
const A_KEYS = [...N_KEYS.slice(0, 5), 'help_still_needed'];
const ratings = (keys: string[], v = 4) => Object.fromEntries(keys.map(k => [k, v]));
const workload = () => ratings(['mental', 'physical', 'temporal', 'performance', 'effort', 'frustration'], 3);
function doQuestionnaire(f: F, id: string) {
  const s = f.store.get(id), t = s.trials[s.index];
  if (s.stage === 'comprehension') {
    act(f, id, { type: 'comprehension', q1: 'read_full', q2: t.task.comprehension_q2!.correct });
    act(f, id, { type: 'interference', values: ratings(t.task.message_type === 'proactive' ? A_KEYS : N_KEYS) });
  }
  assert.equal(f.store.get(id).stage, 'workload');
  act(f, id, { type: 'workload', values: workload() });
}
const events = (f: F, id: string, type: string) => f.store.shared.events(id).filter(e => e.event_type === type);
const sessionFor = (f: F, p: string) => f.store.create(p).id;
/** 跳到第 n 个正式任务（1 起）的情景页。 */
function advanceTo(f: F, id: string, n: number) {
  doPractice(f, id);
  // 任务之间留 20 秒，避免上一条消息的 15 秒显示期与下一条重叠。
  for (let k = 1; k < n; k++) { doMainTask(f, id); doQuestionnaire(f, id); f.clock.advance(20_000); }
  assert.equal(f.store.get(id).trials[f.store.get(id).index].task.formal_number, n);
}

test('标准答案：练习与 SH01—SH07 的合格方案与总费用（含两位小数与截止时刻含当刻）', () => {
  const expected: Record<string, [string, string[]]> = {
    practice: ['A、D', ['1.50', '2.10', '1.70', '1.90']],
    SH01: ['B、D', ['17.04', '16.97', '16.99', '16.95']],
    SH02: ['A、D', ['8.96', '9.08', '8.90', '8.91']],
    SH03: ['B、C', ['17.12', '16.98', '16.93', '16.88']],
    SH04: ['A、D', ['539.00', '554.00', '524.00', '545.00']],
    SH05: ['A、D', ['550.00', '596.00', '542.00', '575.00']],
    SH06: ['D', ['465.50', '479.50', '450.30', '466.50']],
    SH07: ['A、D', ['239.00', '247.40', '236.20', '243.70']],
  };
  const tasks = taskSequence(content, conditionsFor(content, 'P01'));
  assert.deepEqual(tasks.map(t => t.id), Object.keys(expected));
  for (const t of tasks) {
    const s = standard(t), [q, costs] = expected[t.id];
    assert.equal(s.qualified, q, t.id);
    assert.deepEqual([s.A, s.B, s.C, s.D], costs, t.id);
  }
  // SH07 两处都是 245 元；SH04、SH05 两屏文字都写明含当刻。
  const sh = Object.fromEntries(content.tasks.map(t => [t.id, t]));
  assert.equal(sh.SH07.cost.max, 245); assert.match(sh.SH07.requirements.cost, /≤245元/);
  assert.equal(sh.SH04.requirements.time, '11月19日17:00前（含17:00）送达');
  assert.equal(sh.SH05.requirements.time, '明天12:00前（含12:00）送达');
  assert.equal(sh.SH05.requirements.capacity, '每包≥8套完整物料');
  assert.doesNotMatch(sh.SH06.requirements.cost, /三个月/);
  assert.match(sh.SH06.requirements.context, /^现在的时间是11月19日10:00。/);
  assert.deepEqual(content.tasks.slice(3).map(t => t.title), ['筛选展板制作方案', '筛选物料补充方案', '筛选资料打印方案', '筛选接待用品方案']);
});

test('截止时刻含当刻：正好到点算合格，晚 1 分钟不合格；带日期与不带日期两种写法', () => {
  assert.equal(passesCheck('11月19日17:00', { op: 'by', value: '11月19日17:00' }), true);
  assert.equal(passesCheck('11月19日17:01', { op: 'by', value: '11月19日17:00' }), false);
  assert.equal(passesCheck('11月18日23:59', { op: 'by', value: '11月19日17:00' }), true);
  assert.equal(passesCheck('12:00', { op: 'by', value: '12:00' }), true);
  assert.equal(passesCheck('12:30', { op: 'by', value: '12:00' }), false);
  assert.equal(passesCheck('80×120', { op: 'eq', value: '80×120' }), true);
  assert.equal(passesCheck('60×90', { op: 'eq', value: '80×120' }), false);
  assert.equal(deadlineMinutes('17点'), null);
  // 把 SH04 截止时刻改成 16:59，D（17:00）就不再合格。
  const t = taskSequence(content, conditionsFor(content, 'P01')).find(x => x.id === 'SH04')!;
  assert.equal(standard({ ...t, checks: { ...t.checks, c3: { op: 'by', value: '11月19日16:59' } } }).qualified, 'A');
});

test('费用格式与计分：万元任务必须两位小数；元任务整数或最多两位小数，465.5 与 465.50 同值', () => {
  assert.equal(feeFilled('16.97', 'two_decimals'), true);
  assert.equal(feeFilled('16.9', 'two_decimals'), false);
  assert.equal(feeFilled('17', 'two_decimals'), false);
  for (const v of ['539', '465.5', '465.50', '239.00']) assert.equal(feeFilled(v, 'up_to_two_decimals'), true, v);
  for (const v of ['465.505', '465.', '', '四百']) assert.equal(feeFilled(v, 'up_to_two_decimals'), false, v);
  const sh06 = taskSequence(content, conditionsFor(content, 'P01')).find(x => x.id === 'SH06')!;
  const exp = standard(sh06);
  const r = score({ qualified: 'D', A: '465.5', B: '479.50', C: '450.3', D: '466.5' }, exp);
  assert.equal(r.correct, 5);
  assert.equal(score({ qualified: 'D', A: '465.51', B: '479.5', C: '450.3', D: '466.5' }, exp).fields.A, false);
  assert.equal(score({ qualified: 'A、D', A: '465.5', B: '479.5', C: '450.3', D: '466.5' }, exp).fields.qualified, false);
  const sh07 = taskSequence(content, conditionsFor(content, 'P01')).find(x => x.id === 'SH07')!;
  assert.equal(score({ qualified: 'D，A', A: '239', B: '247.4', C: '236.2', D: '243.7' }, standard(sh07)).correct, 5);
});

test('轮转表与文档逐格一致；P01—P07 对应配置 1—7，P08 起循环，每配置 3 人；每人 3 条通知、3 条主动服务、1 个无信息', () => {
  const doc: Record<string, string[]> = {
    SH01: ['N-T0', 'N-T1', 'A-T0', 'A-T1', 'N-T2', 'A-T2', 'none'],
    SH02: ['N-T1', 'A-T0', 'A-T1', 'N-T2', 'A-T2', 'none', 'N-T0'],
    SH03: ['A-T0', 'A-T1', 'N-T2', 'A-T2', 'none', 'N-T0', 'N-T1'],
    SH04: ['A-T1', 'N-T2', 'A-T2', 'none', 'N-T0', 'N-T1', 'A-T0'],
    SH05: ['N-T2', 'A-T2', 'none', 'N-T0', 'N-T1', 'A-T0', 'A-T1'],
    SH06: ['A-T2', 'none', 'N-T0', 'N-T1', 'A-T0', 'A-T1', 'N-T2'],
    SH07: ['none', 'N-T0', 'N-T1', 'A-T0', 'A-T1', 'N-T2', 'A-T2'],
  };
  assert.deepEqual(content.rotation, doc);
  const ids = Object.keys(content.participant_config);
  assert.deepEqual(ids, Array.from({ length: 21 }, (_, i) => `P${String(i + 1).padStart(2, '0')}`));
  for (const [i, p] of ids.entries()) assert.equal(configNumber(content, p), (i % 7) + 1, p);
  assert.equal(configNumber(content, 'P08'), 1); assert.equal(configNumber(content, 'P21'), 7);
  for (let k = 1; k <= 7; k++) assert.equal(ids.filter(p => configNumber(content, p) === k).length, 3);
  assert.throws(() => configNumber(content, 'P22'), /不在分配表内/);
  for (const p of ids) {
    const row = conditionsFor(content, p), codes = Object.values(row);
    assert.deepEqual([...codes].sort(), [...CONDITIONS].sort(), p);
    assert.deepEqual(Object.keys(row), ['SH01', 'SH02', 'SH03', 'SH04', 'SH05', 'SH06', 'SH07']);
    assert.equal(codes.filter(c => parseCondition(c).message_type === 'notification').length, 3);
    assert.equal(codes.filter(c => parseCondition(c).message_type === 'proactive').length, 3);
  }
  assert.deepEqual(conditionsFor(content, 'P03'), Object.fromEntries(Object.entries(doc).map(([t, r]) => [t, r[2]])));
});

test('内容校验：轮转表某列重复条件、人数不均或缺信息时拒绝启动', () => {
  const bad = structuredClone(content) as Content;
  bad.rotation.SH01 = ['N-T0', 'N-T0', 'A-T0', 'A-T1', 'N-T2', 'A-T2', 'none'];
  assert.throws(() => validateContent(bad), /轮转行/);
  const bad2 = structuredClone(content) as Content; bad2.participant_config.P21 = 1;
  assert.throws(() => validateContent(bad2), /人数/);
  const bad3 = structuredClone(content) as Content; bad3.material_version = 'sh-pilot3-x';
  assert.throws(() => validateContent(bad3), /sh-formal-/);
});

test('信息与理解题：SH01—SH03 沿用 pilot3 的 N/A 原文与第2题；N04—N07、A04—A07 为新拟并经确认（两项 + 不记得或不确定）', () => {
  const p3 = loadPilot3();
  for (const t of content.tasks.slice(0, 3)) {
    const old = p3.tasks.find(x => x.id === t.id)!;
    for (const type of ['notification', 'proactive'] as const) {
      assert.equal(t.messages[type].text, old.messages[type].text);
      assert.deepEqual(t.messages[type].comprehension_q2, old.messages[type].comprehension_q2);
    }
  }
  for (const t of content.tasks.slice(3)) for (const type of ['notification', 'proactive'] as const) {
    const q = t.messages[type].comprehension_q2;
    assert.equal(q.options.length, 3); assert.equal(q.options[2].text, '不记得或不确定'); assert.equal(q.unsure, 'C');
    assert.match(q.origin, /ChRonic 2026-11-15 确认采用/);
  }
  assert.deepEqual(content.tasks.map(t => [t.messages.notification.id, t.messages.proactive.id]).flat(),
    ['N01', 'A01', 'N02', 'A02', 'N03', 'A03', 'N04', 'A04', 'N05', 'A05', 'N06', 'A06', 'N07', 'A07']);
});

test('pilot3 不受影响：仍是 r3 材料、T0 60 秒、P01—P06', () => {
  const p3 = loadPilot3();
  assert.equal(p3.material_version, 'sh-pilot3-2026-11-13-r3');
  assert.equal(p3.timings.T0.delay_ms, 60000);
  assert.deepEqual(Object.keys(p3.assignments), ['P01', 'P02', 'P03', 'P04', 'P05', 'P06']);
  assert.equal(content.timings.T0.delay_ms, 90000);
  assert.equal(content.presentation.display_mode, 'tone_timed_confirmable');
  assert.equal(content.presentation.duration_ms, 15000);
});

test('T0：计算页首次打开满 90 秒才发送（89.9 秒不发），记录参照时刻与偏差', async () => {
  const f = await fixture();
  try {
    const id = sessionFor(f, 'P01'); // SH01 = N-T0
    doPractice(f, id);
    act(f, id, { type: 'requirements' }); act(f, id, { type: 'compute' });
    const opened = f.store.get(id).trials[1].first_compute_ms!;
    f.clock.advance(89_899); f.store.fireDue();
    assert.equal(f.adapter.sent.length, 0);
    f.clock.advance(101); f.store.fireDue(); await f.store.settleAll();
    assert.equal(f.adapter.sent.length, 1);
    assert.equal(f.adapter.sent[0].message_id, 'N01');
    assert.equal(f.adapter.sent[0].display_mode, 'tone_timed_confirmable');
    assert.equal(f.adapter.sent[0].duration_ms, 15000);
    const m = f.store.get(id).trials[1].message!;
    assert.equal(m.reference_ms, opened + 90_000); assert.equal(m.triggered_ms! - m.reference_ms!, 0); assert.equal(m.trigger_stage, 'compute');
    f.clock.advance(60_000); f.store.fireDue(); await f.store.settleAll();
    assert.equal(f.adapter.sent.length, 1, '不重发');
  } finally { await f.cleanup(); }
});

test('T0 边界：已离开计算页（返回任务要求页 / 过渡 / 表单页）仍在 90 秒发送并记录所在页面；90 秒前已提交则不发送、记未触发', async () => {
  for (const [label, setup, stage] of [
    ['返回任务要求页', (f: F, id: string) => { act(f, id, { type: 'requirements' }); }, 'requirements'],
    ['表单页', (f: F, id: string) => { fill(f, id); act(f, id, { type: 'next' }); f.clock.advance(2000); act(f, id, { type: 'transcribe' }); }, 'transcribe'],
    ['过渡', (f: F, id: string) => { fill(f, id); f.clock.advance(87_000); act(f, id, { type: 'next' }); }, 'loading'],
  ] as const) {
    const f = await fixture();
    try {
      const id = sessionFor(f, 'P01'); doPractice(f, id);
      act(f, id, { type: 'requirements' }); act(f, id, { type: 'compute' });
      const opened = f.store.get(id).trials[1].first_compute_ms!;
      setup(f, id);
      const now = f.store.get(id).elapsed_ms;
      f.clock.t = 1_000_000 + opened + 90_000; // 推进到 90 秒点（会话在测试时钟 1_000_000 处创建）
      f.store.fireDue(); await f.store.settleAll();
      assert.ok(now <= opened + 90_000, label);
      assert.equal(f.adapter.sent.length, 1, label);
      assert.equal(f.store.get(id).trials[1].message!.trigger_stage, stage, label);
      assert.equal(events(f, id, 'glasses_triggered')[0].payload.stage_at_trigger, stage, label);
    } finally { await f.cleanup(); }
  }
  const f = await fixture();
  try {
    const id = sessionFor(f, 'P01'); doPractice(f, id);
    doMainTask(f, id, 20_000); // 约 25 秒内已提交
    f.clock.advance(120_000); f.store.fireDue(); await f.store.settleAll();
    assert.equal(f.adapter.sent.length, 0);
    const m = f.store.get(id).trials[1].message!;
    assert.equal(m.not_triggered!.reason, 'task_submitted_before_t0_due');
    assert.equal(events(f, id, 'glasses_not_triggered').length, 1);
    assert.equal(f.store.export(id).trials[1].delivery!.status, 'not_triggered');
  } finally { await f.cleanup(); }
});

test('T1：计算页「下一步」被接受时发送；T2：表单页「方案B总费用」首次非空输入时发送', async () => {
  const f = await fixture();
  try {
    const id = sessionFor(f, 'P01'); // SH01 N-T0, SH02 N-T1
    advanceTo(f, id, 2);
    await f.store.settleAll(); const before = f.adapter.sent.length;
    act(f, id, { type: 'requirements' }); act(f, id, { type: 'compute' }); fill(f, id);
    assert.equal(f.adapter.sent.length, before);
    act(f, id, { type: 'next' }); await f.store.settleAll();
    assert.equal(f.adapter.sent.length, before + 1); assert.equal(f.adapter.sent.at(-1)!.message_id, 'N02');
    assert.equal(f.store.get(id).trials[2].message!.trigger_stage, 'compute', '与「下一步」同一命令内触发');
    f.clock.advance(2000); act(f, id, { type: 'transcribe' }); fill(f, id); act(f, id, { type: 'next' }); act(f, id, { type: 'continue' }); doQuestionnaire(f, id);
    // SH03 A-T0（略过），SH04 A-T1，SH05 N-T2
    f.clock.advance(20_000); doMainTask(f, id); doQuestionnaire(f, id); f.clock.advance(20_000); doMainTask(f, id); doQuestionnaire(f, id); f.clock.advance(20_000);
    await f.store.settleAll(); const n = f.adapter.sent.length;
    act(f, id, { type: 'requirements' }); act(f, id, { type: 'compute' }); fill(f, id); act(f, id, { type: 'next' });
    f.clock.advance(2000); act(f, id, { type: 'transcribe' });
    act(f, id, { type: 'input', field: 'qualified', value: 'A、D' }); act(f, id, { type: 'input', field: 'A', value: '550' });
    await f.store.settleAll(); assert.equal(f.adapter.sent.length, n);
    act(f, id, { type: 'input', field: 'B', value: '5' }); await f.store.settleAll();
    assert.equal(f.adapter.sent.length, n + 1); assert.equal(f.adapter.sent.at(-1)!.message_id, 'N05');
    act(f, id, { type: 'input', field: 'B', value: '' }); act(f, id, { type: 'input', field: 'B', value: '596' }); await f.store.settleAll();
    assert.equal(f.adapter.sent.length, n + 1, 'T2 只在首次非空时触发一次');
  } finally { await f.cleanup(); }
});

test('无信息任务：不发送；提交后直接进入任务负荷量表；导出中理解题与干扰量表记 not_applicable', async () => {
  const f = await fixture();
  try {
    const id = sessionFor(f, 'P01'); // SH07 = none
    advanceTo(f, id, 7);
    await f.store.settleAll(); const n = f.adapter.sent.length;
    assert.equal(n, 6);
    doMainTask(f, id, 120_000); f.store.fireDue(); await f.store.settleAll();
    assert.equal(f.adapter.sent.length, n);
    assert.equal(f.store.get(id).stage, 'workload');
    assert.equal(f.store.view(id).workload!.items.length, 6);
    assert.throws(() => act(f, id, { type: 'comprehension', q1: 'read_full', q2: 'A' }), /不允许/);
    act(f, id, { type: 'workload', values: workload() });
    assert.equal(f.store.get(id).stage, 'done');
    const ex = f.store.export(id), t7 = ex.trials[7];
    assert.equal(t7.condition, 'none'); assert.equal(t7.message, null); assert.equal(t7.delivery, null);
    assert.deepEqual(t7.questionnaire!.comprehension, { not_applicable: 'no_message_condition' });
    assert.equal(t7.questionnaire!.interference!.timeliness.value, 'not_applicable');
    assert.equal(t7.questionnaire!.workload.mental.value, 3);
    assert.ok(t7.timing_points!.t1_point_ms !== null && t7.timing_points!.t2_point_ms !== null, '无信息任务也记录三个时机参照点');
  } finally { await f.cleanup(); }
});

test('完整跑 P01：7 个任务、6 条信息；timeliness 与 help_still_needed 分两列；结束页给主试列出各任务条件', async () => {
  const f = await fixture();
  try {
    const id = sessionFor(f, 'P01');
    advanceTo(f, id, 7); doMainTask(f, id); doQuestionnaire(f, id);
    await f.store.settleAll();
    assert.deepEqual(f.adapter.sent.map(s => s.message_id), ['N01', 'N02', 'A03', 'A04', 'N05', 'A06']);
    const ex = f.store.export(id);
    assert.equal(ex.experiment, 'A5-SH-formal'); assert.equal(ex.material_version, 'sh-formal-2026-11-15-r2'); assert.equal(ex.config_number, 1);
    const sh01 = ex.trials[1].questionnaire!.interference!, sh03 = ex.trials[3].questionnaire!.interference!;
    assert.equal(sh01.timeliness.value, 4); assert.equal(sh01.help_still_needed.value, 'not_applicable');
    assert.equal(sh03.help_still_needed.value, 4); assert.equal(sh03.timeliness.value, 'not_applicable');
    for (const t of ex.trials.slice(1)) assert.deepEqual(Object.keys(t.questionnaire!.interference!), [...N_KEYS, 'help_still_needed']);
    assert.deepEqual(ex.condition_list.map(c => c.condition), ['N-T0', 'N-T1', 'A-T0', 'A-T1', 'N-T2', 'A-T2', 'none']);
    const done = f.store.view(id);
    assert.equal(done.stage, 'done');
    assert.deepEqual(done.experimenter!.conditions.map(c => `${c.message_type_label}·${c.timing ?? '—'}`),
      ['通知信息·T0', '通知信息·T1', '主动服务信息·T0', '主动服务信息·T1', '通知信息·T2', '主动服务信息·T2', '无信息·—']);
    for (const t of ex.trials.slice(1)) assert.equal(t.phase2_objective_accuracy!.correct, 5, t.task_id);
  } finally { await f.cleanup(); }
});

test('进度：三段式（计算总费用 / 选出合格方案 / 填写并提交表单）随操作推进；任务 k/7 标签只在正式任务出现', async () => {
  const empty = { qualified: '', A: '', B: '', C: '', D: '' };
  assert.deepEqual(progressOf('scenario', empty, null).segments, [0, 0, 0]);
  assert.deepEqual(progressOf('compute', { ...empty, A: '17.04', B: '16.9' }, null, 'two_decimals').segments, [0.25, 0, 0]);
  assert.deepEqual(progressOf('compute', { qualified: 'B', A: '17.04', B: '16.97', C: '16.99', D: '16.95' }, null).segments, [1, 1, 0]);
  assert.deepEqual(progressOf('compute', { ...empty, A: '539' }, null, 'up_to_two_decimals').segments, [0.25, 0, 0]);
  assert.deepEqual(progressOf('loading', empty, null).segments, [1, 1, 0]);
  assert.deepEqual(progressOf('transcribe', null, { ...empty, qualified: 'A', A: '1.50' }).segments, [1, 1, 0.4]);
  for (const s of ['submitted', 'comprehension', 'interference', 'workload']) assert.equal(progressOf(s, empty, empty).value, 100);
  assert.equal(progressOf('compute', { qualified: 'B', A: '17.04', B: '16.97', C: '16.99', D: '16.95' }, null).value, 66.7);
  const f = await fixture();
  try {
    const id = sessionFor(f, 'P02');
    let v = f.store.view(id);
    assert.equal(v.task_label, null, '练习不显示任务序号');
    assert.deepEqual(v.progress.nodes, ['计算总费用', '选出合格方案', '填写并提交表单']);
    doPractice(f, id);
    v = f.store.view(id); assert.equal(v.task_label, '任务 1/7'); assert.equal(v.progress.value, 0);
    act(f, id, { type: 'requirements' }); act(f, id, { type: 'compute' });
    act(f, id, { type: 'input', field: 'A', value: '17.04' });
    v = f.store.view(id); assert.deepEqual(v.progress.segments, [0.25, 0, 0]);
    assert.ok(events(f, id, 'task_progress_state').some(e => e.stage_id === 'SH01' && (e.payload.segments as number[])[0] === 0.25));
    assert.equal((v as Record<string, unknown>).standard, undefined);
    assert.equal(JSON.stringify(v).includes('N-T'), false, '被试页面不出现条件编码');
    doMainTask(f, id);
  } finally { await f.cleanup(); }
  const views = taskSequence(content, conditionsFor(content, 'P01')).filter(t => !t.practice).map(t => t.formal_number);
  assert.deepEqual(views, [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(typeof view, 'function');
});

test('存储：同编号不能重复建会话；命令幂等；乐观锁拒绝过期修订；与 pilot3 数据库隔离', async () => {
  const f = await fixture();
  try {
    const id = sessionFor(f, 'P05');
    assert.throws(() => f.store.create('P05'), /已有会话/);
    const rev = f.store.get(id).revision;
    const a = f.store.command(id, 'same', rev, { type: 'compute' });
    const b = f.store.command(id, 'same', rev, { type: 'compute' });
    assert.deepEqual(a, b);
    assert.throws(() => f.store.command(id, 'other', rev, { type: 'requirements' }), /页面已过期/);
    assert.equal(f.store.get(id).config.config_number, 5);
  } finally { await f.cleanup(); }
});

test('HTTP：健康检查、页面与共用规则脚本可访问；只接受本机', async () => {
  const f = await fixture();
  const server = createShFormalApp(f.store).listen(0, '127.0.0.1'); await once(server, 'listening');
  try {
    const port = (server.address() as AddressInfo).port, base = `http://127.0.0.1:${port}`;
    const health = await (await fetch(`${base}/api/health`)).json() as Record<string, unknown>;
    assert.equal(health.experiment_id, 'A5-SH-formal'); assert.equal(health.material_version, 'sh-formal-2026-11-15-r2');
    const html = await (await fetch(`${base}/admin`)).text(); assert.match(html, /A5 SH 正式实验/);
    const rules = await (await fetch(`${base}/rules.js`)).text(); assert.match(rules, /progressOf/);
    for (const p of ['/shformal.js', '/shformal.css', '/pilot.css']) assert.equal((await fetch(`${base}${p}`)).status, 200, p);
  } finally { server.close(); await f.cleanup(); }
});

test('r2：SH07 表头改为「每组可提供人份」；r1 存档仍可载入；r1 建的会话按自己的快照继续', async () => {
  const sh07 = content.tasks.find(t => t.id === 'SH07')!;
  assert.deepEqual(sh07.tableHeaders, ['每组用品费（元）', '配送费（元）', '送达时间', '每组可提供人份']);
  assert.equal(JSON.stringify(content.tasks).includes('每组人数'), false);
  const r1 = loadContent(fileURLToPath(new URL('../content/shformal/archive/sh-formal-2026-11-15-r1.json', import.meta.url)));
  assert.equal(r1.material_version, 'sh-formal-2026-11-15-r1');
  assert.equal(r1.tasks.find(t => t.id === 'SH07')!.tableHeaders[3], '每组人数');
  // 除表头、版本、来源说明与新拟理解题来源外，r1 与 r2 材料相同。
  const strip = (c: Content) => JSON.stringify({ ...c, material_version: '', source: '', tasks: c.tasks.map(t => ({ ...t, tableHeaders: t.tableHeaders.slice(0, 3),
    messages: Object.fromEntries(Object.entries(t.messages).map(([k, m]) => [k, { ...m, comprehension_q2: { ...m.comprehension_q2, origin: '' } }])) })) });
  assert.equal(strip(r1), strip(content));
  const dir = await mkdtemp(join(tmpdir(), 'a5-shformal-r1-'));
  try {
    const path = join(dir, 'sh-formal.sqlite');
    const old = new ShFormalStore(path, r1, new MockGlassesAdapter(), fakeClock());
    const id = old.create('P01').id; await old.close();
    const current = new ShFormalStore(path, content, new MockGlassesAdapter(), fakeClock());
    try {
      assert.equal(current.get(id).material_version, 'sh-formal-2026-11-15-r1');
      assert.equal(current.get(id).trials.find(t => t.task.id === 'SH07')!.task.tableHeaders[3], '每组人数');
      const fresh = current.create('P02').id;
      assert.equal(current.get(fresh).material_version, 'sh-formal-2026-11-15-r2');
      assert.equal(current.get(fresh).trials.find(t => t.task.id === 'SH07')!.task.tableHeaders[3], '每组可提供人份');
      assert.equal(current.export(id).material_version, 'sh-formal-2026-11-15-r1');
    } finally { await current.close(); }
  } finally { await rm(dir, { recursive: true, force: true }); }
});
