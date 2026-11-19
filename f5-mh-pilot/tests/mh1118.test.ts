import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { MockGlassesAdapter } from '@a5/glasses/adapters/mock-glasses.ts';
import type { GlassesAdapter, GlassesReceipt } from '@a5/glasses/contracts.ts';
import { reduce, formalNext, practiceNext, scaleStep, messageTrigger, conditionsFor, nextDelay, clipId, eventProblem, type MhEvent } from '../public/mh1118/core.js';
import { loadContent, loadSite, loadAudio, validateContent, expectedAnswer, hasCarry, expectedClips, CONTENT_FILE_1118, SITE_FILE_1118, type Content } from '../src/mh1118/content.ts';
import { Mh1118Store, type Clock } from '../src/mh1118/store.ts';
import { createMh1118App } from '../src/mh1118/app.ts';
import { rows, csv, headers, HEADERS } from '../src/mh1118/export.ts';
import { loadContent as loadOld } from '../src/content.ts';

// 本文件固定检验 11.18 材料（mh-pilot-2026-11-18-r1）；11.19 材料见 tests/mh1119.test.ts。
const content = loadContent(CONTENT_FILE_1118), site = loadSite(content, SITE_FILE_1118);

/** 模拟操作台：每次 add 推进 dt 毫秒（同一页面，单调时钟）。 */
function builder(participant = 'P01', page = 'page-aaaa1111') {
  const session_id = `sess-${Math.random().toString(16).slice(2, 10)}`; const events: MhEvent[] = [];
  let t = 1000;
  const add = (type: string, data: Record<string, any> = {}, dt = 1000) => { t += dt; const e: MhEvent = { id: `ev-${session_id}-${events.length + 1}`, session_id, seq: events.length + 1, type, wall_ms: 1_700_000_000_000 + t, mono_ms: t, page_id: page, data }; events.push(e); return e; };
  add('session_created', { participant, experimenter: '', content, site, audio: null, voice: null }, 0);
  return { session_id, events, add, now: () => t, state: () => reduce(events) };
}
type B = ReturnType<typeof builder>;
function play(b: B, k: number, i: number, extra: Record<string, any> = {}) { return b.add('q_play', { kind: 'formal', task: k, i, replay: false, cause: i ? 'auto' : 'start', audio: { source: 'tts', clip_id: `${content.tasks[k].id}-${String(i + 1).padStart(2, '0')}`, fallback_reason: 'no_manifest' }, ...extra }); }
function answer(b: B, k: number, i: number, result = 'correct') {
  play(b, k, i); b.add('audio_start', { kind: 'formal', task: k, i, source: 'tts' }, 100); b.add('audio_end', { kind: 'formal', task: k, i, source: 'tts', ok: true }, 3000);
  return b.add('q_mark', { kind: 'formal', task: k, i, result, said: content.tasks[k].bank[i].answer }, 1500);
}
function toTask(b: B, k: number) {
  if (k === 0) { b.add('stage', { to: 'practice' }); }
  b.add('task_open', { task: k }); b.add('phase', { task: k, to: 'prestart' }); b.add('trial_start', { task: k });
}
function finishTask(b: B, k: number, opts: { t2?: boolean; flat?: boolean; presented?: boolean; q1?: string } = {}) {
  const f = () => b.state().tasks[k].formal;
  if (!f().target1) b.add('route', { task: k, mark: 'target1' });
  if (opts.flat !== false && !f().calc_end) b.add('route', { task: k, mark: 'flat_entry' });
  if (opts.t2 !== false) b.add('route', { task: k, mark: 't2_point' });
  b.add('route', { task: k, mark: 'target2' });
  b.add('scale_plan', { task: k, message_presented: opts.presented ?? true, basis: 'test' });
  if (opts.presented ?? true) {
    b.add('comprehension', { task: k, q1: opts.q1 ?? 'read_full', q2: 'A' });
    if ((opts.q1 ?? 'read_full') !== 'not_noticed') b.add('interference', { task: k, values: Object.fromEntries(['disrupt_thinking', 'distract_attention', 'interrupt_progress', 'usefulness', 'timing_appropriateness', b.state().message_type === 'A' ? 'help_still_needed' : 'timeliness'].map(x => [x, 4])) });
  }
  b.add('workload', { task: k, values: Object.fromEntries(content.questionnaire.workload.items.map(i => [i.key, 3])) });
}
const memClock = (): Clock & { advance(ms: number): void } => { let mono = 0; const wall0 = Date.UTC(2026, 10, 18, 2); return { wall: () => wall0 + mono, mono: () => mono, advance(ms: number) { mono += ms; } }; };
function tmpStore(adapter: GlassesAdapter = new MockGlassesAdapter(), clock = memClock()) {
  const dir = mkdtempSync(join(tmpdir(), 'mh1118-')); const file = join(dir, 'db.sqlite');
  return { dir, file, clock, adapter, store: new Mh1118Store(file, content, adapter, clock), done: () => rmSync(dir, { recursive: true, force: true }) };
}
/** 每条事件按产生顺序即时上传（sent_mono_ms＝事件时刻 + lag）。 */
function syncEach(store: Mh1118Store, b: B, from = 0, lag = 50) {
  for (const e of b.events.slice(from)) store.sync(b.session_id, [e], { page_id: e.page_id, sent_mono_ms: e.mono_ms + lag });
  return b.events.length;
}

test('材料：MH01—MH03 各 30 题答案逐题核对；ChRonic 11-18 的文字修改；12 题不进位原样保留；练习 3 题', () => {
  assert.equal(content.material_version, 'mh-pilot-2026-11-18-r1');
  assert.deepEqual(content.tasks.map(t => t.id), ['MH01', 'MH02', 'MH03']);
  for (const t of content.tasks) {
    assert.equal(t.bank.length, 30);
    for (const q of t.bank) assert.equal(expectedAnswer(q.text), q.answer, `${t.id}-${q.no}`);
    assert.equal(t.bank.filter(q => hasCarry(q.text) === false).length, 12, t.id);
    assert.ok(t.requirements[2].includes('逐题'));
  }
  assert.deepEqual(content.tasks[0].bank.slice(0, 5).map(q => q.answer), [70, 25, 40, 17, 80]);
  assert.equal(content.tasks[1].bank[23].text, '设备说明书原来有73份，发出去了30份，还剩多少份？');
  assert.equal(content.tasks[2].bank[17].text, '签到表原来有83张，发出去了37张，还剩多少张？');
  assert.equal(content.tasks[0].requirements[2], '寻路过程中，同事会通过语音逐题与你核对资料数量，请听清每道题目，心算后口头报告结果。');
  assert.match(content.tasks[1].requirements[2], /逐题与你核对配件数量/);
  assert.match(content.tasks[2].requirements[2], /逐题与你核对物品数量/);
  assert.deepEqual(content.tasks.map(t => [t.route.start, t.route.target1, t.route.target2]), [['B栋天台', 'A314', 'A412'], ['A栋3楼沙发旁', 'B225', 'B204'], ['B225', 'A329', 'A302']]);
  assert.equal(content.practice.questions.length, 3);
  for (const q of content.practice.questions) assert.equal(expectedAnswer(q.text), q.answer);
  assert.equal(content.timing.gap_after_clip_end_ms, 3000); assert.equal(content.timing.t0_question_no, '05');
  assert.deepEqual({ ...content.presentation, note: '' }, { display_mode: 'tone_timed_confirmable', duration_ms: 15000, participant_action: 'none', note: '' });
  const bad = structuredClone(content) as Content; bad.tasks[1].bank[3].answer = 99; assert.match(validateContent(bad).join(), /MH02 题库 04 答案应为 28/);
  const bad2 = structuredClone(content) as Content; bad2.timing.gap_after_clip_end_ms = 2000; assert.match(validateContent(bad2).join(), /3000/);
  // 旧 MH01 pilot 入口不受影响
  assert.equal(loadOld().material_version, 'mh-pilot4-2026-11-15-r1');
});

test('6 条眼镜信息与理解题第2题：文档原文；两项 + 「不记得或不确定」；来源「ChRonic 2026-11-18 确认直接采用」；正确项 A/B 各 3', () => {
  const all = content.tasks.flatMap(t => [t.messages.N, t.messages.A]);
  assert.deepEqual(all.map(m => m.id), ['MH-N01', 'MH-A01', 'MH-N02', 'MH-A02', 'MH-N03', 'MH-A03']);
  assert.deepEqual(all.map(m => m.text), ['今天的资料交接时间调整为下午四点半。', '核对完资料可以帮你生成转运交接单，发给对接人员。', '今天下午两点要检查设备的供电情况。', '可以帮你联系相关技术人员检查设备的供电情况。', '明天将由后勤组的人员配送签到用的物品。', '可以帮你准备好签到用品的数量清单，方便后续核对。']);
  for (const { id, text, q2 } of all) {
    const m = { id, text, q2: q2! };
    assert.equal(m.q2.origin, 'ChRonic 2026-11-18 确认直接采用'); assert.doesNotMatch(JSON.stringify(m.q2), /待审阅|待确认/);
    assert.equal(m.q2.options[2].text, '不记得或不确定');
    const right = m.q2.options.find(o => o.key === m.q2.correct)!.text; assert.ok(m.text.includes(right.replace('相关', '')) || m.text.includes(right), `${m.id} 正确项应出自信息原文`);
  }
  assert.deepEqual(all.map(m => m.q2!.correct).sort(), ['A', 'A', 'A', 'B', 'B', 'B']);
  const bad = structuredClone(content) as Content; bad.tasks[0].messages.N.q2!.origin = '待审阅'; assert.match(validateContent(bad).join(), /确认直接采用/);
});

test('拉丁方与文档逐格一致：P01—P03 只收通知、P04—P06 只收主动服务；任务顺序固定；表外编号拒绝', () => {
  const doc = { P01: ['N-T0', 'N-T1', 'N-T2'], P02: ['N-T1', 'N-T2', 'N-T0'], P03: ['N-T2', 'N-T0', 'N-T1'], P04: ['A-T0', 'A-T1', 'A-T2'], P05: ['A-T1', 'A-T2', 'A-T0'], P06: ['A-T2', 'A-T0', 'A-T1'] };
  assert.deepEqual(content.latin_square, doc);
  assert.deepEqual(conditionsFor(content, 'P05')!.map(c => `${c.task_id}:${c.timing}:${c.message_id}`), ['MH01:T1:MH-A01', 'MH02:T2:MH-A02', 'MH03:T0:MH-A03']);
  assert.equal(conditionsFor(content, 'P07'), null);
  const bad = structuredClone(content) as Content; bad.latin_square.P02 = ['N-T0', 'N-T2', 'N-T1']; assert.match(validateContent(bad).join(), /第 1 列/);
  const bad2 = structuredClone(content) as Content; bad2.latin_square.P03 = ['N-T2', 'A-T0', 'N-T1']; assert.match(validateContent(bad2).join(), /P03 应只收通知/);
  // 顺序固定：不能跳过 MH01 打开 MH02
  const b = builder('P01'); b.add('task_open', { task: 1 }); assert.equal(b.state().tasks[1].opened, null); assert.match(b.state().warnings.join(), /顺序固定/);
});

test('事件外形与练习：3 题、自动下一题、重新练习', () => {
  const b = builder();
  assert.equal(eventProblem(b.events[0]), null); assert.match(eventProblem({ ...b.events[0], type: 'bogus' })!, /未知/);
  b.add('stage', { to: 'practice' }); assert.deepEqual(practiceNext(b.state()), { kind: 'next', i: 0 });
  b.add('q_play', { kind: 'practice', i: 0, replay: false }); b.add('q_mark', { kind: 'practice', i: 0, result: 'correct' });
  assert.deepEqual(practiceNext(b.state()), { kind: 'next', i: 1 }); b.add('practice_restart'); assert.equal(b.state().practice.attempt, 2);
});

test('播报间隔：上一段音频播完满 3 秒且已记录后播下一题；记录晚于 3 秒则记录后立即播；音频未正常结束时从记录起 3 秒', () => {
  assert.equal(nextDelay(10_000, 9_000, 10_000, 3000), 2000);
  assert.equal(nextDelay(13_500, 9_000, 13_500, 3000), 0);
  assert.equal(nextDelay(10_000, null, 10_000, 3000), 3000);
  assert.equal(clipId('practice', null, '02'), 'P-02'); assert.equal(clipId('formal', 'MH03', '30'), 'MH03-30');
  assert.equal(expectedClips(content).size, 93);
});

test('T0：第05题第一次开始播报即触发（重播不算）；第05题前计算已结束则未触发', () => {
  const b = builder('P01'); toTask(b, 0);
  for (let i = 0; i < 4; i++) answer(b, 0, i);
  assert.deepEqual(messageTrigger(b.events, 0, 'T0'), { status: 'pending' });
  const q5 = play(b, 0, 4);
  const tr = messageTrigger(b.events, 0, 'T0'); assert.equal(tr.status, 'triggered'); assert.equal((tr as any).event.id, q5.id);
  b.add('q_play', { kind: 'formal', task: 0, i: 4, replay: true, cause: 'replay' });
  assert.equal((messageTrigger(b.events, 0, 'T0') as any).event.id, q5.id);
  const m = b.state().tasks[0].formal.moments; assert.equal(m.T0.event.id, q5.id);
  // 计算在第05题之前结束（误按平直路段等）
  const c = builder('P01'); toTask(c, 0); for (let i = 0; i < 2; i++) answer(c, 0, i);
  c.add('route', { task: 0, mark: 'target1' }); c.add('route', { task: 0, mark: 'flat_entry' });
  const r = messageTrigger(c.events, 0, 'T0'); assert.equal(r.status, 'not_triggered'); assert.match((r as any).reasons.join(), /没有播报到第05题/);
});

test('T1：按「到达目标1」即触发，计算照常继续；T2：平直路段停止计算后按「距目标5米」触发', () => {
  const b = builder('P02'); toTask(b, 0); answer(b, 0, 0); play(b, 0, 1);
  const t1 = b.add('route', { task: 0, mark: 'target1' });
  assert.equal((messageTrigger(b.events, 0, 'T1') as any).event.id, t1.id);
  assert.deepEqual(formalNext(b.state().tasks[0]), { kind: 'await', i: 1 });
  assert.deepEqual(messageTrigger(b.events, 0, 'T2'), { status: 'pending' });
  b.add('route', { task: 0, mark: 'flat_entry' }); assert.equal(b.state().tasks[0].formal.calc_end.reason, 'flat_entry');
  const t2 = b.add('route', { task: 0, mark: 't2_point' });
  const tr = messageTrigger(b.events, 0, 'T2'); assert.equal(tr.status, 'triggered'); assert.equal((tr as any).event.id, t2.id);
  b.add('route', { task: 0, mark: 'target2' }, 4000);
  assert.equal(b.state().tasks[0].formal.moments.T2.window_ms, 4000);
});

test('T2 边界：计算未结束时按「距目标5米」不发并记原因、之后再按也不补发；到达终点前没按也记原因；全部题完成也算计算结束', () => {
  const b = builder('P03'); toTask(b, 0); answer(b, 0, 0); b.add('route', { task: 0, mark: 'target1' }); play(b, 0, 1);
  b.add('route', { task: 0, mark: 't2_point' });
  let r = messageTrigger(b.events, 0, 'T2'); assert.equal(r.status, 'not_triggered'); assert.match((r as any).reasons.join(), /计算仍未结束/);
  b.add('route', { task: 0, mark: 'flat_entry' }); b.add('route', { task: 0, mark: 't2_point' });
  r = messageTrigger(b.events, 0, 'T2'); assert.equal(r.status, 'not_triggered');
  const c = builder('P03'); toTask(c, 0); answer(c, 0, 0); c.add('route', { task: 0, mark: 'target1' }); c.add('route', { task: 0, mark: 'flat_entry' }); c.add('route', { task: 0, mark: 'target2' });
  r = messageTrigger(c.events, 0, 'T2'); assert.equal(r.status, 'not_triggered'); assert.match((r as any).reasons.join(), /没有按「距目标5米」/);
  const d = builder('P03'); toTask(d, 0); for (let i = 0; i < 30; i++) answer(d, 0, i);
  d.add('route', { task: 0, mark: 'target1' }); assert.equal(d.state().tasks[0].formal.calc_end.reason, 'all_done');
  d.add('route', { task: 0, mark: 't2_point' }); assert.equal(messageTrigger(d.events, 0, 'T2').status, 'triggered');
  // 到达目标1之前按「距目标5米」：不发
  const e = builder('P03'); toTask(e, 0); e.add('route', { task: 0, mark: 't2_point' }); e.add('route', { task: 0, mark: 'target1' });
  r = messageTrigger(e.events, 0, 'T2'); assert.equal(r.status, 'not_triggered'); assert.match((r as any).reasons.join(), /尚未到达目标1/);
});

test('量表流程：信息已出现→理解题→干扰（含价值与时机）→负荷；第1题「没有注意到」跳过干扰；信息未出现只填负荷；3 个任务后才能进访谈', () => {
  const b = builder('P04'); toTask(b, 0); answer(b, 0, 0);
  b.add('scale_plan', { task: 0, message_presented: true, basis: 'test' }); assert.equal(b.state().tasks[0].plan, null, '未到终点不能开始量表');
  finishTask(b, 0);
  assert.equal(b.state().tasks[0].phase, 'done');
  b.add('stage', { to: 'interview' }); assert.equal(b.state().stage, 'task');
  toTask(b, 1); finishTask(b, 1, { q1: 'not_noticed' });
  let t = b.state().tasks[1]; assert.equal(t.interference, null); assert.equal(t.phase, 'done');
  toTask(b, 2); finishTask(b, 2, { presented: false, t2: false });
  t = b.state().tasks[2]; assert.equal(t.comprehension, null); assert.equal(scaleStep(t), 'complete');
  b.add('stage', { to: 'interview' }); assert.equal(b.state().stage, 'interview');
  const step = builder('P01'); toTask(step, 0); finishTask(step, 0, { t2: false }); assert.equal(step.state().tasks[0].phase, 'done');
});

test('服务端发送：P01（N-T0）第05题开始播报时发 MH-N01；Mock 回执 accepted；重复上传不补发；15 秒后不再显示', async () => {
  const s = tmpStore();
  try {
    const b = builder('P01'); toTask(b, 0); for (let i = 0; i < 4; i++) answer(b, 0, i);
    let n = syncEach(s.store, b); assert.equal(s.store.messages(b.session_id).length, 0);
    play(b, 0, 4); n = syncEach(s.store, b, n); await s.store.settleAll();
    let [m] = s.store.messages(b.session_id);
    assert.equal(m.message_id, 'MH-N01'); assert.equal(m.timing, 'T0'); assert.equal(m.status, 'accepted'); assert.equal(m.source, 'mock'); assert.equal(m.trigger_type, 'q_play'); assert.equal(m.trigger_lag_ms, 50);
    assert.equal(m.showing, true); assert.equal(m.presented, true);
    s.store.sync(b.session_id, b.events, { page_id: b.events[0].page_id, sent_mono_ms: b.now() + 50 }); await s.store.settleAll();
    assert.equal(s.store.messages(b.session_id).length, 1);
    assert.equal(s.store.messages(b.session_id)[0].log.filter(l => l.kind === 'send_requested').length, 1);
    s.clock.advance(15_001); [m] = s.store.messages(b.session_id); assert.equal(m.showing, false);
    // 其他任务的时机（MH02 T1、MH03 T2）未到：没有记录
    finishTask(b, 0); toTask(b, 1); answer(b, 1, 0); n = syncEach(s.store, b, n); await s.store.settleAll();
    assert.equal(s.store.messages(b.session_id).length, 1);
    b.add('route', { task: 1, mark: 'target1' }); syncEach(s.store, b, n); await s.store.settleAll();
    const ms = s.store.messages(b.session_id); assert.deepEqual(ms.map(x => [x.task_id, x.message_id, x.timing, x.status]), [['MH01', 'MH-N01', 'T0', 'accepted'], ['MH02', 'MH-N02', 'T1', 'accepted']]);
  } finally { await s.store.close(); s.done(); }
});

test('服务端：P06（MH01 为 A-T2）未按「距目标5米」→ 到终点记未触发、只填负荷量表；触发事件晚到（断网补传、换页面）不发送', async () => {
  const s = tmpStore();
  try {
    const b = builder('P06'); toTask(b, 0); answer(b, 0, 0); b.add('route', { task: 0, mark: 'target1' }); b.add('route', { task: 0, mark: 'flat_entry' }); b.add('route', { task: 0, mark: 'target2' });
    syncEach(s.store, b); await s.store.settleAll();
    const [m] = s.store.messages(b.session_id);
    assert.deepEqual([m.message_id, m.timing, m.status, m.presented], ['MH-A01', 'T2', 'not_triggered', false]); assert.match(m.reasons.join(), /没有按「距目标5米」/);
    // 断网：同一页面但 4 秒后才上传
    const c = builder('P04'); toTask(c, 0); for (let i = 0; i < 4; i++) answer(c, 0, i); play(c, 0, 4);
    s.store.sync(c.session_id, c.events, { page_id: c.events[0].page_id, sent_mono_ms: c.now() + 4000 }); await s.store.settleAll();
    let [x] = s.store.messages(c.session_id); assert.equal(x.status, 'not_sent'); assert.equal(x.trigger_lag_ms, 4000); assert.match(x.reasons.join(), /晚 4000 毫秒/);
    // 换了页面（刷新后补传）：无法确认时刻
    const d = builder('P05'); toTask(d, 0); answer(d, 0, 0); d.add('route', { task: 0, mark: 'target1' });
    s.store.sync(d.session_id, d.events, { page_id: 'page-other-0001', sent_mono_ms: 1 }); await s.store.settleAll();
    [x] = s.store.messages(d.session_id); assert.equal(x.status, 'not_sent'); assert.equal(x.trigger_lag_ms, null);
  } finally { await s.store.close(); s.done(); }
});

test('服务端：发送失败只记录不重发；重启后在途发送记 unknown；表外编号与材料版本不符拒收；表只追加', async () => {
  const failing: GlassesAdapter = { getStatus: () => ({ source: 'mock', connected: true }), send: async r => ({ request_id: r.request_id, source: 'mock', status: 'failed', t_send: '', t_ack: null, t_display: null, t_hide: null, display_time_source: 'unavailable', error: 'mock_fail' } as GlassesReceipt) };
  const s = tmpStore(failing);
  try {
    const b = builder('P02'); toTask(b, 0); answer(b, 0, 0); b.add('route', { task: 0, mark: 'target1' }); syncEach(s.store, b); await s.store.settleAll();
    let [m] = s.store.messages(b.session_id); assert.equal(m.status, 'failed'); assert.equal(m.presented, false); assert.equal(m.error, 'mock_fail');
    b.add('route', { task: 0, mark: 'target1' }); syncEach(s.store, b, b.events.length - 1); await s.store.settleAll();
    assert.equal(s.store.messages(b.session_id)[0].log.filter(l => l.kind === 'send_requested').length, 1);
    const p7 = builder('P07'); assert.match(s.store.sync(p7.session_id, p7.events).error!, /不在拉丁方/);
    const old = builder('P01'); old.events[0].data.content = { ...content, material_version: 'mh-pilot-2026-11-18-r0' };
    assert.match(s.store.sync(old.session_id, old.events).error!, /不一致/);
    assert.throws(() => s.store.db.exec('DELETE FROM mh1118_message_log'), /只追加/);
    assert.throws(() => s.store.db.exec("UPDATE mh1118_events SET type='x'"), /只追加/);
  } finally { await s.store.close(); s.done(); }
  // 在途（永不返回）的发送 → 重启记 unknown，不重发
  const hanging: GlassesAdapter = { getStatus: () => ({ source: 'mock', connected: true }), send: () => new Promise(() => {}) };
  const h = tmpStore(hanging);
  const b = builder('P02'); toTask(b, 0); answer(b, 0, 0); b.add('route', { task: 0, mark: 'target1' }); syncEach(h.store, b);
  assert.equal(h.store.messages(b.session_id)[0].status, 'send_requested');
  h.store.db.close();
  const again = new Mh1118Store(h.file, content, new MockGlassesAdapter(), h.clock);
  const [m] = again.messages(b.session_id); assert.equal(m.status, 'unknown'); assert.equal(m.presented, true);
  assert.equal(m.log.filter(l => l.kind === 'send_requested').length, 1);
  again.db.close(); h.done();
});

test('预生成音频：按清单核对文字、文件与 sha256；不符的段落退回语音合成；材料版本不符整套不用', () => {
  const root = mkdtempSync(join(tmpdir(), 'mh1118-audio-')); const dir = join(root, content.material_version); mkdirSync(dir, { recursive: true });
  try {
    assert.equal(loadAudio(content, root).manifest_found, false);
    const put = (id: string, bytes: string) => { writeFileSync(join(dir, `${id}.mp3`), bytes); return createHash('sha256').update(bytes).digest('hex'); };
    const clips = [
      { id: 'MH01-05', file: 'MH01-05.mp3', text: content.tasks[0].bank[4].text, sha256: put('MH01-05', 'audio-5') },
      { id: 'MH01-06', file: 'MH01-06.mp3', text: '错误文字', sha256: put('MH01-06', 'audio-6') },
      { id: 'MH01-07', file: 'MH01-07.mp3', text: content.tasks[0].bank[6].text, sha256: '0'.repeat(64) },
      { id: 'MH01-08', file: '../x.mp3', text: content.tasks[0].bank[7].text },
      { id: 'P-01', file: 'P-01.mp3', text: content.practice.questions[0].text, sha256: put('P-01', 'audio-p1') },
    ];
    put('MH01-07', 'audio-7');
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ material_version: content.material_version, voice: 'v', clips }));
    const a = loadAudio(content, root);
    assert.deepEqual(Object.keys(a.clips).sort(), ['MH01-05', 'P-01']); assert.equal(a.problems.length, 3);
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ material_version: 'other', clips }));
    assert.deepEqual(Object.keys(loadAudio(content, root).clips), []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('导出：每任务一行；量表 7 列干扰（不适用记 not_applicable、跳过记 skipped）；信息事件含指定时机与发送结果', async () => {
  const s = tmpStore();
  try {
    const b = builder('P04'); toTask(b, 0); for (let i = 0; i < 4; i++) answer(b, 0, i); play(b, 0, 4); finishTask(b, 0);
    toTask(b, 1); answer(b, 1, 0); finishTask(b, 1, { q1: 'not_noticed' });
    toTask(b, 2); answer(b, 2, 0); finishTask(b, 2, { presented: false, t2: false });
    syncEach(s.store, b); await s.store.settleAll();
    const msgs = s.store.messages(b.session_id);
    assert.deepEqual(msgs.map(m => [m.task_id, m.timing, m.status]), [['MH01', 'T0', 'accepted'], ['MH02', 'T1', 'accepted'], ['MH03', 'T2', 'not_triggered']]);
    const sc = rows('scales', b.events, msgs); const H = headers('scales', content);
    const col = (r: unknown[], name: string) => r[H.indexOf(name)];
    assert.equal(sc.length, 3);
    assert.equal(col(sc[0], 'interference_timeliness'), 'not_applicable'); assert.equal(col(sc[0], 'interference_help_still_needed'), 4); assert.equal(col(sc[0], 'scale_mode'), 'full');
    assert.equal(col(sc[1], 'interference_disrupt_thinking'), 'skipped'); assert.equal(col(sc[1], 'interference_skipped'), 1);
    assert.equal(col(sc[2], 'scale_mode'), 'workload_only'); assert.equal(col(sc[2], 'q1'), 'not_applicable'); assert.equal(col(sc[2], 'workload_mental'), 3); assert.equal(col(sc[2], 'q2_is_correct'), 'not_applicable'); assert.equal(col(sc[2], 'interference_skipped'), 'not_applicable');
    const info = rows('info', b.events, msgs); assert.equal(info.length, 3);
    assert.equal(info[0][HEADERS.info.indexOf('message_id')], 'MH-A01'); assert.equal(info[0][HEADERS.info.indexOf('decision')], 'send');
    assert.equal(info[2][HEADERS.info.indexOf('decision')], 'not_triggered');
    const q = rows('questions', b.events, msgs); assert.equal(q.length, 90); assert.equal(q[0][HEADERS.questions.indexOf('audio_source')], 'tts');
    const sum = rows('summary', b.events, msgs); assert.deepEqual(sum.map(r => r[HEADERS.summary.indexOf('condition')]), ['A-T0', 'A-T1', 'A-T2']);
    assert.ok(csv(H, sc).startsWith('\uFEFF'));
  } finally { await s.store.close(); s.done(); }
});

test('HTTP：内容含音频清单；音频只给核对通过的文件；信息状态接口；跨站拒绝；后台含拉丁方', async () => {
  const root = mkdtempSync(join(tmpdir(), 'mh1118-http-')); const dir = join(root, content.material_version); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'MH01-01.mp3'), 'clip-bytes');
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ material_version: content.material_version, clips: [{ id: 'MH01-01', file: 'MH01-01.mp3', text: content.tasks[0].bank[0].text }] }));
  writeFileSync(join(dir, 'secret.mp3'), 'not in manifest');
  const audio = loadAudio(content, root); const s = tmpStore();
  const server = createMh1118App(s.store, content, site, audio, { port: () => (server.address() as AddressInfo).port, host: '0.0.0.0', mode: 'mock' });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const c: any = await (await fetch(`${base}/api/content`)).json();
    assert.equal(c.content.material_version, content.material_version); assert.deepEqual(Object.keys(c.audio.clips), ['MH01-01']); assert.equal(c.audio.base, `/audio/${content.material_version}/`);
    assert.equal(await (await fetch(`${base}/audio/${content.material_version}/MH01-01.mp3`)).text(), 'clip-bytes');
    assert.equal((await fetch(`${base}/audio/${content.material_version}/secret.mp3`)).status, 404);
    assert.equal((await fetch(`${base}/audio/${content.material_version}/..%2Fmanifest.json`)).status, 404);
    const b = builder('P02'); toTask(b, 0); answer(b, 0, 0); b.add('route', { task: 0, mark: 'target1' });
    const r: any = await (await fetch(`${base}/api/sync`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ session_id: b.session_id, events: b.events, page_id: b.events[0].page_id, sent_mono_ms: b.now() + 20 }) })).json();
    assert.equal(r.acked_through, b.events.length); await s.store.settleAll();
    const m: any = await (await fetch(`${base}/api/sessions/${b.session_id}/messages`)).json();
    assert.equal(m.messages[0].message_id, 'MH-N01'); assert.equal(m.messages[0].status, 'accepted'); assert.equal(m.messages[0].log, undefined);
    assert.equal((await fetch(`${base}/api/sync`, { method: 'POST', headers: { Origin: 'http://evil.example' }, body: '{}' })).status, 403);
    assert.match(await (await fetch(`${base}/admin.js`)).text(), /latin-square/);
    for (const kind of ['questions', 'route', 'info', 'scales', 'summary']) assert.equal((await fetch(`${base}/api/sessions/${b.session_id}/${kind}.csv`)).status, 200);
    const info: any = await (await fetch(`${base}/api/info`)).json(); assert.equal(info.glasses.source, 'mock'); assert.equal(info.audio.available, 1);
  } finally { server.close(); await s.store.close(); s.done(); rmSync(root, { recursive: true, force: true }); }
});
