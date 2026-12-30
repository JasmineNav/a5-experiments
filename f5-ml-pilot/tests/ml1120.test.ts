import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { MockGlassesAdapter } from '@a5/glasses/adapters/mock-glasses.ts';
import type { GlassesAdapter, GlassesReceipt } from '@a5/glasses/contracts.ts';
import { reduce, scaleStep, messageTrigger, conditionsFor, eventProblem, activeMs, positionAt, manualT0, t0Wait, t0Prompt, canRecordReadDone, type MlEvent } from '../public/ml1120/core.js';
import { loadContent, loadSite, validateContent, validateSite, mergeQ2, ROOT, type Content, type Q2File } from '../src/content.ts';
import { Ml1120Store, type Clock } from '../src/store.ts';
import { createMl1120App } from '../src/app.ts';
import { rows, csv, headers, HEADERS, exportJson } from '../src/export.ts';

const content = loadContent(), site = loadSite(content);

/** 模拟操作台：每次 add 推进 dt 毫秒（同一页面，单调时钟）。 */
function builder(participant = 'P01', page = 'page-aaaa1111', material = content) {
  const session_id = `sess-${Math.random().toString(16).slice(2, 10)}`; const events: MlEvent[] = [];
  let t = 1000;
  const add = (type: string, data: Record<string, any> = {}, dt = 1000) => { t += dt; const e: MlEvent = { id: `ev-${session_id}-${events.length + 1}`, session_id, seq: events.length + 1, type, wall_ms: 1_790_000_000_000 + t, mono_ms: t, page_id: page, data }; events.push(e); return e; };
  add('session_created', { participant, experimenter: '', content: material, site }, 0);
  return { session_id, events, add, now: () => t, state: () => reduce(events) };
}
type B = ReturnType<typeof builder>;
function toTask(b: B, k: number) { b.add('task_open', { task: k }); b.add('phase', { task: k, to: 'prestart' }); return b.add('trial_start', { task: k }); }
/** 从上一条事件推进到所设 T0 时长（不含暂停）。 */
function t0(b: B, k: number, extraMs = 0) {
  const state = b.state();
  const a = activeMs(state.tasks[k].formal, { page_id: 'page-aaaa1111', mono_ms: b.now(), wall_ms: 0, seq: Number.MAX_SAFE_INTEGER })!;
  const due = b.add('t0_due', { task: k, auto: true }, state.content.timing.t0_after_start_ms - a + extraMs);
  if (manualT0(state.content) && state.tasks[k].condition?.timing === 'T0') b.add('t0_confirmed', { task: k, stair_deferred: false }, 0);
  return due;
}
function legacyContent(revision: number, delay: number): Content {
  return { ...content, material_version: `ml-pilot-2026-11-20-r${revision}`,
    timing: { ...content.timing, t0_after_start_ms: delay, t0_max_late_ms: 2000, t0_max_defer_ms: undefined } };
}
function finishTask(b: B, k: number, opts: { t2?: boolean; presented?: boolean; q1?: string; t0?: boolean } = {}) {
  const f = () => b.state().tasks[k].formal;
  if (opts.t0 !== false && !f().t0_due.length) t0(b, k);
  if (!f().target1) b.add('route', { task: k, mark: 'target1' });
  b.add('route', { task: k, mark: 'flat_entry' });
  if (opts.t2 !== false) b.add('route', { task: k, mark: 't2_point' });
  b.add('route', { task: k, mark: 'target2' }, 4000);
  b.add('scale_plan', { task: k, message_presented: opts.presented ?? true, basis: 'test' });
  if (opts.presented ?? true) {
    b.add('comprehension', { task: k, q1: opts.q1 ?? 'read_full', q2: 'A' });
    if ((opts.q1 ?? 'read_full') !== 'not_noticed') b.add('interference', { task: k, values: Object.fromEntries(['disrupt_thinking', 'distract_attention', 'interrupt_progress', 'usefulness', 'timing_appropriateness', b.state().message_type === 'A' ? 'help_still_needed' : 'timeliness'].map(x => [x, 4])) });
  }
  b.add('workload', { task: k, values: Object.fromEntries(content.questionnaire.workload.items.map(i => [i.key, 3])) });
}
const memClock = (): Clock & { advance(ms: number): void } => { let mono = 0; const wall0 = Date.UTC(2026, 10, 20, 2); return { wall: () => wall0 + mono, mono: () => mono, advance(ms: number) { mono += ms; } }; };
function tmpStore(adapter: GlassesAdapter = new MockGlassesAdapter(), clock = memClock()) {
  const dir = mkdtempSync(join(tmpdir(), 'ml1120-')); const file = join(dir, 'db.sqlite');
  return { dir, file, clock, adapter, store: new Ml1120Store(file, content, adapter, clock), done: () => rmSync(dir, { recursive: true, force: true }) };
}
/** 每条事件按产生顺序即时上传（sent_mono_ms＝事件时刻 + lag）。 */
function syncEach(store: Ml1120Store, b: B, from = 0, lag = 50) {
  for (const e of b.events.slice(from)) store.sync(b.session_id, [e], { page_id: e.page_id, sent_mono_ms: e.mono_ms + lag });
  return b.events.length;
}

test('材料：ML01—ML03、ML05—ML07 路线与文字按文档；ML04 不导入；没有计算题；材料版本与组别', () => {
  assert.equal(content.material_version, 'ml-pilot-2026-11-20-r10'); assert.equal(content.experiment_id, 'A5-ML-1120');
  assert.deepEqual(content.tasks.map(t => t.id), ['ML01', 'ML02', 'ML03', 'ML05', 'ML06', 'ML07']);
  assert.deepEqual(content.tasks.map(t => [t.route.start, t.route.target1, t.route.target2]), [['B栋天台', 'A314', 'A412'], ['A栋3楼沙发旁', 'B225', 'B204'], ['B225', 'A329', 'A302'], ['B316', 'B225', 'A205'], ['A222', 'B207', 'B栋1楼B104'], ['B225', 'A124', 'A112']]);
  const ml07 = content.tasks[5];
  assert.match(ml07.scenario.join(''), /A124和A112/);
  assert.match(ml07.requirements[0], /已找到A124房间/);
  assert.ok(site.tasks.ML07.landmarks.every(landmark => landmark.description.includes('A124')));
  assert.deepEqual(content.task_groups, { N: { participants: ['P01', 'P02', 'P03'], tasks: ['ML01', 'ML02', 'ML03'] }, A: { participants: ['P04', 'P05', 'P06'], tasks: ['ML05', 'ML06', 'ML07'] } });
  assert.equal(content.design.comparison_scope, 'within_group_only');
  assert.equal(content.tasks[0].closing, '本实验只模拟资料递交过程，无需实际携带资料、进入房间或完成交接。请保持正常步速，以行走安全为先。');
  for (const t of content.tasks.slice(1)) assert.equal(t.closing, '你只需要确认地点，不需要进入房间或实际搬运资料。请保持正常步速，以行走安全为先。');
  assert.deepEqual(content.intro.paragraphs, [
    '你是公司新品体验活动筹备组的工作人员。公司将在创新中心一层体验厅举办新品体验活动。',
    '本阶段，你需要将筹备所需的活动资料、签到用品及设备配件分别送往各指定房间，供相关工作人员后续使用。每轮任务中，请按指引依次步行至目标房间完成递交确认。',
    '注：只需要到达房间门口确认地点即可，无需进入房间或实际搬运物品。请保持正常步速，注意行走安全。',
  ]);
  for (const t of content.tasks) {
    const { start, target1, target2 } = t.route;
    assert.ok(t.requirements[0].startsWith(`从${start}出发，先找到${target1}，到达后读出门牌号并报告`));
    assert.ok(t.requirements[1].startsWith(`继续前往${target2}，`));
    assert.match(t.requirements[1], /同样读出门牌号并报告完成/);
  }
  assert.doesNotMatch(JSON.stringify({ intro: content.intro, tasks: content.tasks, questionnaire: content.questionnaire, sections: content.interview.sections }), /计算/);
  assert.equal(content.questionnaire.workload.items[0].text, '刚才的任务需要你进行多少思考、判断和信息处理，例如查找、核对？');
  assert.deepEqual(content.interview.edits!.map(e => e.to), ['查看信息后，你能否直接继续原来的操作？是否需要重新回想刚才的任务进度或要去的地点？', '在刚才收到建议的时刻，你是否还需要这项帮助？如果等到你到达终点后再出现，它是否仍然有用？']);
  assert.deepEqual({ ...content.presentation, note: '' }, { display_mode: 'tone_timed_confirmable', duration_ms: 15000, participant_action: 'confirm_read_done', note: '' });
  assert.equal(content.timing.t0_after_start_ms, 45_000); assert.equal(content.timing.max_trigger_lag_ms, 3000);
  assert.equal(content.timing.t0_max_defer_ms, 30_000); assert.equal(content.timing.t0_max_late_ms, undefined);
  assert.equal(content.timing.t2_distance_before_target_m, 10);
  // 没有纯走路试次、没有练习
  assert.equal((content as any).practice, undefined); assert.equal(content.tasks.length, 6); assert.doesNotMatch(JSON.stringify(content.tasks), /纯走路|无信息/);
  const bad = structuredClone(content) as Content; bad.tasks[3].id = 'ML04'; assert.match(validateContent(bad).join(), /ML04 不导入/);
  const bad2 = structuredClone(content) as Content; bad2.timing.t0_after_start_ms = 30_000; assert.match(validateContent(bad2).join(), /45000/);
});

test('眼镜信息：两类原文与截图一致，仍按被试分组发送', () => {
  assert.deepEqual(content.tasks.map(t => [t.messages.N.text, t.messages.A.text]), [
    ['下午的资料交接对接人已变更为王朋。', '可以帮你向活动负责人同步资料的交接进度。'],
    ['下午设备供电检查需额外测试备用电源。', '检查结束后，可帮你自动汇总设备异常问题。'],
    ['后勤组明天将于早上八点前来领取物资。', '物品送达后，可帮你通知后勤组确认存放位置。'],
    ['明天讲解会的开场时间提前至九点半。', '可以帮你联系资料的接收人，确认资料送达情况。'],
    ['明天的设备联调时间提前至上午十点半。', '配件送达后，可帮你通知调试人员前来核验接口型号。'],
    ['明天上午来访嘉宾的签到处改至大厅南侧。', '资料送达后，可帮你向接待负责人同步递交完成情况。'],
  ]);
  for (const t of content.tasks) { const other = content.task_groups.N.tasks.includes(t.id) ? t.messages.A : t.messages.N; assert.ok(other.unused); assert.equal(other.q2, undefined); }
});

test('理解题第2题：6 道集中在一个文件，每道正确项都来自对应眼镜信息', () => {
  const file = JSON.parse(readFileSync(join(ROOT, 'content/ml1120/comprehension-q2-ml.json'), 'utf8')) as Q2File;
  assert.equal(file.version, 'ml-q2-2026-11-20-r3'); assert.equal(content.q2_version, file.version);
  assert.deepEqual(file.items.map(i => i.message_id), ['ML-N01', 'ML-N02', 'ML-N03', 'ML-A05', 'ML-A06', 'ML-A07']);
  // 材料文件本身不含第2题（只在集中文件里改）
  assert.doesNotMatch(readFileSync(join(ROOT, 'content/ml1120/ml-pilot-1120.json'), 'utf8'), /"q2"/);
  const sent = content.tasks.map(t => t.messages[content.task_groups.N.tasks.includes(t.id) ? 'N' : 'A']);
  const answers = sent.map(m => m.q2!.options.find(o => o.key === m.q2!.correct)!.text);
  assert.deepEqual(answers, ['王朋', '备用电源', '早上八点', '资料的接收人', '接口型号', '递交完成情况']);
  for (const [k, m] of sent.entries()) assert.ok(m.text.includes(answers[k]), `${m.id} 正确项出自信息原文`);
  assert.equal(sent[3].q2!.origin, 'ChRonic 2026-11-20 确认直接采用');
  assert.ok(file.items.every(q => q.reused_from === undefined));
  const bad = structuredClone(content) as Content; bad.tasks[4].messages.A.q2!.origin = '来源有误'; assert.match(validateContent(bad).join(), /依据 2026-11-22 更新的信息编写/);
  const raw = JSON.parse(readFileSync(join(ROOT, 'content/ml1120/ml-pilot-1120.json'), 'utf8')) as Content;
  assert.throws(() => mergeQ2(raw, { version: 'x', items: [{ ...file.items[0], message_id: 'ML-N05' } as any] }), /不发送/);
  assert.throws(() => mergeQ2(raw, { version: 'x', items: [file.items[0], file.items[0]] }), /重复/);
});

test('拉丁方与文档逐格一致；P04—P06 走 ML05—ML07；任务顺序固定；表外编号拒绝', () => {
  assert.deepEqual(content.latin_square, { P01: ['N-T0', 'N-T1', 'N-T2'], P02: ['N-T1', 'N-T2', 'N-T0'], P03: ['N-T2', 'N-T0', 'N-T1'], P04: ['A-T0', 'A-T1', 'A-T2'], P05: ['A-T1', 'A-T2', 'A-T0'], P06: ['A-T2', 'A-T0', 'A-T1'] });
  assert.deepEqual(conditionsFor(content, 'P02')!.map(c => `${c.task_id}:${c.timing}:${c.message_id}`), ['ML01:T1:ML-N01', 'ML02:T2:ML-N02', 'ML03:T0:ML-N03']);
  assert.deepEqual(conditionsFor(content, 'P05')!.map(c => `${c.task_id}:${c.timing}:${c.message_id}`), ['ML05:T1:ML-A05', 'ML06:T2:ML-A06', 'ML07:T0:ML-A07']);
  assert.equal(conditionsFor(content, 'P07'), null);
  const bad = structuredClone(content) as Content; bad.latin_square.P02 = ['N-T0', 'N-T2', 'N-T1']; assert.match(validateContent(bad).join(), /第 1 列/);
  const b = builder('P04'); b.add('task_open', { task: 1 }); assert.equal(b.state().tasks[1].opened, null); assert.match(b.state().warnings.join(), /顺序固定/);
  assert.equal(eventProblem(b.events[0]), null); assert.match(eventProblem({ ...b.events[0], type: 'q_play' })!, /未知/);
});

test('r8 及更早会话：T0 依照快照自动发送，仍校验旧版 2 秒窗口', () => {
  const old = legacyContent(8, 45_000);
  const previousBuilder = (participant = 'P01') => builder(participant, 'page-aaaa1111', old);
  const b = previousBuilder(); const start = toTask(b, 0);
  const now = () => ({ page_id: 'page-aaaa1111', mono_ms: b.now(), wall_ms: 0, seq: Number.MAX_SAFE_INTEGER });
  assert.deepEqual(messageTrigger(b.events, 0, 'T0'), { status: 'pending' });
  b.add('route', { task: 0, mark: 'landmark', key: 'l1' }, 5000);
  b.add('pause', { task: 0 }, 5000); assert.equal(t0Wait(b.state(), b.state().tasks[0], now()), null, '暂停中不计时');
  b.add('resume', { task: 0 }, 10_000); assert.equal(t0Wait(b.state(), b.state().tasks[0], now()), 35_000);
  const due = b.add('t0_due', { task: 0, auto: true }, 35_000);
  assert.equal(due.mono_ms - start.mono_ms, 55_000);
  const tr = messageTrigger(b.events, 0, 'T0'); assert.equal(tr.status, 'triggered'); assert.equal((tr as any).event.id, due.id);
  const m = b.state().tasks[0].formal.moments.T0;
  assert.equal(m.ms, 55_000); assert.equal(m.active_ms, 45_000); assert.equal(m.wall_ms, due.wall_ms); assert.equal(m.late_ms, 0);
  assert.equal(m.position.segment, 'to_target1'); assert.equal(m.position.last_landmark.key, 'l1'); assert.equal(m.position.since_landmark_ms, 50_000);
  assert.equal(t0Wait(b.state(), b.state().tasks[0], now()), null, '已记录后不再计时');
  // r6 的 30 秒对新会话过早。
  const c = previousBuilder(); toTask(c, 0); c.add('t0_due', { task: 0 }, 30_000);
  let r = messageTrigger(c.events, 0, 'T0'); assert.equal(r.status, 'not_triggered'); assert.match((r as any).reasons.join(), /早于/);
  // 页面被刷新、晚 5 秒才补记：不发
  const d = previousBuilder('P02'); toTask(d, 0); d.add('t0_due', { task: 0 }, 50_000);
  r = messageTrigger(d.events, 0, 'T0'); assert.equal(r.status, 'not_triggered'); assert.match((r as any).reasons.join(), /晚于.*5\.0 秒/);
  // 延后恰好 2 秒仍可触发。
  const e = previousBuilder('P02'); toTask(e, 0); e.add('t0_due', { task: 0 }, 47_000); assert.equal(messageTrigger(e.events, 0, 'T0').status, 'triggered'); assert.equal(e.state().tasks[0].formal.moments.T0.late_ms, 2000);
  // 45 秒前已到目标1，T0 位置记为「目标1→目标2」。
  const g = previousBuilder(); toTask(g, 0); g.add('route', { task: 0, mark: 'target1' }, 10_000); t0(g, 0);
  assert.equal(messageTrigger(g.events, 0, 'T0').status, 'triggered'); assert.equal(g.state().tasks[0].formal.moments.T0.position.segment, 'to_target2');
  // 45 秒前到终点，未触发。
  const h = previousBuilder(); toTask(h, 0); h.add('route', { task: 0, mark: 'target1' }, 8000); h.add('route', { task: 0, mark: 'target2' }, 9000);
  r = messageTrigger(h.events, 0, 'T0'); assert.equal(r.status, 'not_triggered'); assert.match((r as any).reasons.join(), /未满 45 秒/);

  for (const [revision, delay] of [[5, 20_000], [6, 30_000]]) {
    const previous = builder('P01');
    const snapshot = legacyContent(revision, delay);
    assert.deepEqual(validateContent(snapshot), []);
    previous.events[0].data.content = snapshot;
    toTask(previous, 0); t0(previous, 0);
    assert.equal(messageTrigger(previous.events, 0, 'T0').status, 'triggered');
    assert.equal(previous.state().tasks[0].formal.moments.T0.active_ms, delay);
  }
});

test('已有 r1 会话按 30 秒与 5 米快照计时和导出', () => {
  const b = builder('P01');
  const previous: Content = { ...legacyContent(1, 30_000),
    presentation: { ...content.presentation, participant_action: 'none' } };
  assert.deepEqual(validateContent(previous), []);
  b.events[0].data.content = previous;
  const previousSite = structuredClone(site);
  previousSite.tasks.ML01.t2_point = { label: '距目标5米', description: 'A412 门前 5 米处', distance_before_target_m: 5 };
  b.events[0].data.site = previousSite;
  const start = toTask(b, 0);
  const state = b.state();
  assert.equal(t0Wait(state, state.tasks[0], start), 30_000);
  t0(b, 0);
  assert.equal(messageTrigger(b.events, 0, 'T0').status, 'triggered');
  assert.equal(b.state().tasks[0].formal.moments.T0.active_ms, 30_000);
  assert.match(rows('route', b.events, [])[0].join(), /T0 自动记录（出发后满 30 秒，不含暂停）/);
  b.add('route', { task: 0, mark: 'target1' });
  b.add('route', { task: 0, mark: 't2_point' });
  assert.match(b.state().tasks[0].formal.moments.T2.point, /距目标5米/);
  assert.match(rows('route', b.events, [])[2].join(), /距目标5米（T2）/);
});

test('r9 T0 只确认首次有效点击，安全暂停不计入 45 秒和 30 秒等待窗口', () => {
  const b = builder();
  toTask(b, 0);
  b.add('pause', { task: 0 }, 10_000);
  b.add('resume', { task: 0 }, 10_000);
  b.add('t0_due', { task: 0 }, 35_000);
  assert.deepEqual(messageTrigger(b.events, 0, 'T0'), { status: 'pending' });
  const prompt = (at = b.events.at(-1)!) => { const s = b.state(); return t0Prompt(s, s.tasks[0], at); };
  assert.deepEqual(prompt(), { waitingMs: 0, reason: null });
  b.add('pause', { task: 0 }, 10_000);
  assert.equal(prompt()?.reason, 't0_confirmation_paused');
  b.add('t0_confirmed', { task: 0, stair_deferred: false }, 4_000);
  assert.deepEqual(messageTrigger(b.events, 0, 'T0'), { status: 'pending' });
  b.add('resume', { task: 0 }, 6_000);
  const first = b.add('t0_confirmed', { task: 0, stair_deferred: true }, 20_000);
  b.add('t0_confirmed', { task: 0, stair_deferred: false }, 0);
  assert.deepEqual(messageTrigger(b.events, 0, 'T0'), { status: 'triggered', event: first });
  assert.equal(prompt(), null);
  const m = exportJson(b.events, [], []).tasks[0].moments!.T0;
  assert.deepEqual([m.elapsed_ms, m.due_active_ms, m.sent_active_ms, m.defer_ms, m.stair_deferred, m.trigger_type],
    [55_000, 45_000, 75_000, 30_000, true, 't0_manual_confirm']);

  const expired = builder();
  toTask(expired, 0); expired.add('t0_due', { task: 0 }, 45_000);
  const late = expired.add('t0_confirmed', { task: 0, stair_deferred: false }, 30_001);
  assert.equal(t0Prompt(expired.state(), expired.state().tasks[0], late)?.reason, 't0_confirmation_expired');
  assert.deepEqual(expired.state().tasks[0].formal.moments.T0_unmet, ['t0_confirmation_expired']);
  assert.deepEqual(messageTrigger(expired.events, 0, 'T0'), { status: 'pending' });
});

test('到达目标1永久关闭 T0 确认，T1/T2 到点静默记录', () => {
  for (const first of ['target1', 't0_due']) {
    const b = builder();
    toTask(b, 0);
    let arrival: MlEvent;
    if (first === 'target1') {
      arrival = b.add('route', { task: 0, mark: 'target1' }, 20_000);
      b.add('t0_due', { task: 0 }, 25_000);
    } else {
      b.add('t0_due', { task: 0 }, 45_000);
      arrival = b.add('route', { task: 0, mark: 'target1' });
    }
    b.add('void_route', { task: 0, target: arrival.id });
    const click = b.add('t0_confirmed', { task: 0, stair_deferred: false });
    const s = b.state();
    assert.equal(t0Prompt(s, s.tasks[0], click)?.reason, 'reached_target1_before_t0');
    assert.deepEqual(messageTrigger(b.events, 0, 'T0'), { status: 'not_triggered', event: null, reasons: ['reached_target1_before_t0'] });
    assert.equal(s.tasks[0].formal.moments.T0.due_active_ms, 45_000);
    assert.equal(s.tasks[0].formal.moments.T0.sent_active_ms, null);
  }
  for (const [participant, timing] of [['P02', 'T1'], ['P03', 'T2']]) {
    const b = builder(participant);
    toTask(b, 0);
    const due = b.add('t0_due', { task: 0 }, 45_000);
    const s = b.state();
    assert.equal(s.tasks[0].formal.moments.T0.due_active_ms, 45_000);
    assert.equal(t0Prompt(s, s.tasks[0], due), null);
    assert.deepEqual(messageTrigger(b.events, 0, timing), { status: 'pending' });
  }
});

test('Y 只记录当前信息显示期间首次读完，按键与消息编号一起导出', () => {
  const b = builder('P01');
  const { session_id } = b;
  const id = `${session_id}-ML01-ML-N01`;
  const message = { request_id: id, source: 'mock', showing: true, remaining_ms: 12_000 };
  const allowed = (m: Parameters<typeof canRecordReadDone>[2] = message, age = 0) => {
    const state = b.state();
    return canRecordReadDone(state, state.tasks[0], m, age);
  };
  assert.equal(allowed(), false);
  toTask(b, 0);
  assert.equal(allowed({ ...message, showing: false }), false);
  t0(b, 0);
  assert.equal(allowed({ ...message, request_id: 'other-message' }), false);
  assert.equal(allowed({ ...message, source: 'device' }), false);
  assert.equal(allowed({ ...message, source: 'device', device_events: [{ kind: 'drawn' }] }), true);
  assert.equal(allowed(message, 12_000), false);
  assert.equal(allowed(), true);

  const wrong = b.add('read_done', { task: 0, key: 'N', request_id: id }, 500);
  assert.match(eventProblem(wrong)!, /读完事件/);
  const first = b.add('read_done', { task: 0, key: 'Y', request_id: id }, 1000);
  assert.equal(eventProblem(first), null);
  b.add('read_done', { task: 0, key: 'Y', request_id: id });
  assert.equal(allowed(), false);
  assert.equal(b.state().tasks[0].read_done.id, first.id);
  assert.equal(messageTrigger(b.events, 0, 'T0').status, 'triggered');
  const time = new Date(first.wall_ms).toISOString();
  assert.deepEqual(exportJson(b.events, [], []).tasks[0].read_done,
    { key: 'Y', request_id: id, wall_utc: time, elapsed_ms: 46_500, event_id: first.id });
  const cols = headers('info', content);
  const data = rows('info', b.events, []);
  assert.equal(data[0][cols.indexOf('read_done_wall_utc')], time);
  assert.equal(data[1][cols.indexOf('read_done_wall_utc')], '');
  b.events[0].data.content = { ...content, presentation: { ...content.presentation, participant_action: 'none' } };
  assert.equal(b.state().tasks[0].read_done, null);
});

test('服务端收到首次有效 Y 即确认关闭，重传与旧版按键均不关闭', async () => {
  const s = tmpStore();
  try {
    const b = builder('P01');
    toTask(b, 0); t0(b, 0);
    const acked = syncEach(s.store, b);
    await s.store.settleAll();
    const [shown] = s.store.messages(b.session_id);
    assert.equal(shown.showing, true);
    const key = b.add('read_done', { task: 0, key: 'Y', request_id: shown.request_id });
    syncEach(s.store, b, acked);
    await s.store.settleAll();
    const [closed] = s.store.messages(b.session_id);
    assert.equal(closed.showing, false);
    assert.equal(closed.status, 'accepted');
    assert.deepEqual(closed.log.find(l => l.kind === 'read_done_confirmation_accepted')?.data, { event_id: key.id });
    syncEach(s.store, b, acked);
    assert.equal(s.store.messages(b.session_id)[0].log.filter(l => l.kind === 'read_done_confirmation_requested').length, 1);

    const legacy = builder('P01');
    legacy.events[0].data.content = { ...content, presentation: { ...content.presentation, participant_action: 'record_read_done' } };
    toTask(legacy, 0); t0(legacy, 0);
    const legacyAcked = syncEach(s.store, legacy);
    await s.store.settleAll();
    const [legacyShown] = s.store.messages(legacy.session_id);
    legacy.add('read_done', { task: 0, key: 'Y', request_id: legacyShown.request_id });
    syncEach(s.store, legacy, legacyAcked);
    await s.store.settleAll();
    assert.equal(s.store.messages(legacy.session_id)[0].showing, true);
  } finally { await s.store.close(); s.done(); }
});

test('T1：按「到达目标1」即触发；T2：到达目标1后确认经过 10 米点触发；到终点前未确认则不补发', () => {
  const b = builder('P02'); toTask(b, 0);
  b.add('route', { task: 0, mark: 'landmark', key: 'l1' }, 8000);
  const t1 = b.add('route', { task: 0, mark: 'target1' }, 12_000);
  assert.equal((messageTrigger(b.events, 0, 'T1') as any).event.id, t1.id);
  let m = b.state().tasks[0].formal.moments;
  assert.equal(m.T1.ms, 20_000); assert.equal(m.T1.position.segment, 'at_target1'); assert.equal(m.T1.point, '目标1 A314'); assert.equal(m.T1.position.last_landmark.key, 'l1');
  assert.deepEqual(messageTrigger(b.events, 0, 'T2'), { status: 'pending' });
  b.add('route', { task: 0, mark: 'landmark', key: 'l3' }, 5000);
  const t2 = b.add('route', { task: 0, mark: 't2_point' }, 10_000);
  const tr = messageTrigger(b.events, 0, 'T2'); assert.equal(tr.status, 'triggered'); assert.equal((tr as any).event.id, t2.id);
  b.add('route', { task: 0, mark: 'target2' }, 4000);
  m = b.state().tasks[0].formal.moments;
  assert.equal(m.T2.window_ms, 4000); assert.equal(m.T2.position.segment, 'to_target2'); assert.equal(m.T2.position.last_landmark.key, 'l3'); assert.equal(m.T2.flat_entry_ms, null); assert.match(m.T2.point, /距目标10米/);
  const st = b.state().tasks[0].formal.stats;
  assert.deepEqual([st.target1_ms, st.target1_to_target2_ms, st.trial_ms, st.trial_excl_pause_ms], [20_000, 19_000, 39_000, 39_000]);
  // 未到目标1就记录 T2，之后再记录也不补发。
  const c = builder('P03'); toTask(c, 0); c.add('route', { task: 0, mark: 't2_point' }); c.add('route', { task: 0, mark: 'target1' }); c.add('route', { task: 0, mark: 't2_point' });
  let r = messageTrigger(c.events, 0, 'T2'); assert.equal(r.status, 'not_triggered'); assert.match((r as any).reasons.join(), /尚未到达目标1/);
  // 到终点前没按
  const d = builder('P03'); toTask(d, 0); d.add('route', { task: 0, mark: 'target1' }); d.add('route', { task: 0, mark: 'flat_entry' }); d.add('route', { task: 0, mark: 'target2' });
  r = messageTrigger(d.events, 0, 'T2'); assert.equal(r.status, 'not_triggered'); assert.match((r as any).reasons.join(), /没有按「距目标10米」/);
});

test('位置：路标按现场配置；撤销的路标不算；不在配置里的路标拒收并提醒；暂停扣除', () => {
  const b = builder('P04'); toTask(b, 0);
  const l1 = b.add('route', { task: 0, mark: 'landmark', key: 'l1' }, 3000);
  const l2 = b.add('route', { task: 0, mark: 'landmark', key: 'l2' }, 3000);
  b.add('void_route', { task: 0, target: l2.id, reason: '误按' }, 500);
  b.add('route', { task: 0, mark: 'landmark', key: 'zz' }, 500);
  const probe = b.add('note', { task: 0, text: 'x' }, 1000);
  const s = b.state(); const t = s.tasks[0];
  const p = positionAt(s, t, probe)!; assert.equal(p.last_landmark!.key, 'l1'); assert.equal(p.last_landmark!.label, '路标1'); assert.equal(p.since_landmark_ms, probe.mono_ms - l1.mono_ms);
  assert.match(s.warnings.join(), /路标 zz 不在现场配置中/); assert.equal(t.formal.stats.landmarks_marked, 1);
  assert.equal(site.tasks.ML05.landmarks.length, 4); assert.equal(site.measured, false);
  const bad = structuredClone(site); bad.measured = true; assert.match(validateSite(bad, content).join(), /不应再写「待现场…」/);
  const bad2 = structuredClone(site); bad2.tasks.ML01.landmarks[1].key = 'l1'; assert.match(validateSite(bad2, content).join(), /重复/);
  const bad3 = structuredClone(site); bad3.tasks.ML01.t2_point.distance_before_target_m = 5;
  assert.match(validateSite(bad3, content).join(), /ML01\.t2_point 应设在距目标2房间门口 10 米处/);
});

test('量表流程：信息已出现→理解题→干扰→负荷；「没有注意到」跳过干扰；信息未出现只填负荷；3 个任务后才能进访谈', () => {
  const b = builder('P04'); toTask(b, 0);
  b.add('scale_plan', { task: 0, message_presented: true, basis: 'test' }); assert.equal(b.state().tasks[0].plan, null, '未到终点不能开始量表');
  finishTask(b, 0); assert.equal(b.state().tasks[0].phase, 'done');
  b.add('stage', { to: 'interview' }); assert.equal(b.state().stage, 'task');
  toTask(b, 1); finishTask(b, 1, { q1: 'not_noticed' });
  let t = b.state().tasks[1]; assert.equal(t.interference, null); assert.equal(t.phase, 'done');
  toTask(b, 2); finishTask(b, 2, { presented: false, t2: false });
  t = b.state().tasks[2]; assert.equal(t.comprehension, null); assert.equal(scaleStep(t), 'complete');
  b.add('stage', { to: 'interview' }); assert.equal(b.state().stage, 'interview');
});

test('服务端发送：P01（ML01 N-T0）在 T0 记录时发 ML-N01，记录精确时刻与位置；Mock 回执 accepted；重复上传不补发；15 秒后不再显示', async () => {
  const s = tmpStore();
  try {
    const b = builder('P01'); toTask(b, 0); b.add('route', { task: 0, mark: 'landmark', key: 'l1' }, 6000);
    let n = syncEach(s.store, b); assert.equal(s.store.messages(b.session_id).length, 0);
    const due = b.add('t0_due', { task: 0 }, 39_000);
    n = syncEach(s.store, b, n); await s.store.settleAll();
    assert.equal(s.store.messages(b.session_id).length, 0, '仅到点不发送');
    const confirmed = b.add('t0_confirmed', { task: 0, stair_deferred: true }, 12_000);
    n = syncEach(s.store, b, n); await s.store.settleAll();
    let [m] = s.store.messages(b.session_id);
    assert.deepEqual([m.message_id, m.timing, m.status, m.source, m.trigger_type, m.trigger_lag_ms], ['ML-N01', 'T0', 'accepted', 'mock', 't0_manual_confirm', 50]);
    assert.equal(m.trigger_elapsed_ms, 57_000); assert.equal(m.trigger_active_ms, 57_000); assert.equal(m.trigger_wall_utc, new Date(confirmed.wall_ms).toISOString());
    assert.deepEqual([m.due_active_ms, m.due_wall_utc, m.sent_active_ms, m.defer_ms, m.stair_deferred],
      [45_000, new Date(due.wall_ms).toISOString(), 57_000, 12_000, true]);
    assert.equal(m.trigger_position!.segment, 'to_target1'); assert.equal(m.trigger_position!.last_landmark!.key, 'l1');
    assert.equal(m.showing, true); assert.equal(m.presented, true);
    s.store.sync(b.session_id, b.events, { page_id: b.events[0].page_id, sent_mono_ms: b.now() + 50 }); await s.store.settleAll();
    assert.equal(s.store.messages(b.session_id)[0].log.filter(l => l.kind === 'send_requested').length, 1);
    s.clock.advance(15_001); [m] = s.store.messages(b.session_id); assert.equal(m.showing, false);
    finishTask(b, 0); toTask(b, 1); n = syncEach(s.store, b, n); await s.store.settleAll();
    assert.equal(s.store.messages(b.session_id).length, 1, 'ML02 是 T1，尚未到达目标1');
    t0(b, 1); n = syncEach(s.store, b, n); assert.equal(s.store.messages(b.session_id).length, 1, 'ML02 的 T0 记录不触发发送');
    b.add('route', { task: 1, mark: 'target1' }); syncEach(s.store, b, n); await s.store.settleAll();
    const ms = s.store.messages(b.session_id);
    assert.deepEqual(ms.map(x => [x.task_id, x.message_id, x.timing, x.status, x.trigger_position?.segment]), [['ML01', 'ML-N01', 'T0', 'accepted', 'to_target1'], ['ML02', 'ML-N02', 'T1', 'accepted', 'at_target1']]);
  } finally { await s.store.close(); s.done(); }
});

test('服务端：P04（ML05 A-T0）、P06（ML05 A-T2 未按→未触发）；T0 记录晚到实验电脑（断网）不发送', async () => {
  const s = tmpStore();
  try {
    const a = builder('P04'); toTask(a, 0); t0(a, 0); syncEach(s.store, a); await s.store.settleAll();
    assert.deepEqual(s.store.messages(a.session_id).map(m => [m.message_id, m.text, m.status]), [['ML-A05', '可以帮你联系资料的接收人，确认资料送达情况。', 'accepted']]);
    const b = builder('P06'); toTask(b, 0); t0(b, 0); b.add('route', { task: 0, mark: 'target1' }); b.add('route', { task: 0, mark: 'flat_entry' }); b.add('route', { task: 0, mark: 'target2' });
    syncEach(s.store, b); await s.store.settleAll();
    const [m] = s.store.messages(b.session_id);
    assert.deepEqual([m.message_id, m.timing, m.status, m.presented], ['ML-A05', 'T2', 'not_triggered', false]); assert.match(m.reasons.join(), /没有按「距目标10米」/);
    const c = builder('P05'); toTask(c, 0); c.add('route', { task: 0, mark: 'target1' }); // P05 ML05 = A-T1，晚 4 秒才上传
    s.store.sync(c.session_id, c.events, { page_id: c.events[0].page_id, sent_mono_ms: c.now() + 4000 }); await s.store.settleAll();
    const [x] = s.store.messages(c.session_id); assert.equal(x.status, 'not_sent'); assert.match(x.reasons.join(), /晚 4000 毫秒/);
  } finally { await s.store.close(); s.done(); }
});

test('服务端：发送失败只记录不重发；重启后在途发送记 unknown；表外编号与材料版本不符拒收；表只追加', async () => {
  const failing: GlassesAdapter = { getStatus: () => ({ source: 'mock', connected: true }), send: async r => ({ request_id: r.request_id, source: 'mock', status: 'failed', t_send: '', t_ack: null, t_display: null, t_hide: null, display_time_source: 'unavailable', error: 'mock_fail' } as GlassesReceipt) };
  const s = tmpStore(failing);
  try {
    const b = builder('P02'); toTask(b, 0); b.add('route', { task: 0, mark: 'target1' }); syncEach(s.store, b); await s.store.settleAll();
    const [m] = s.store.messages(b.session_id); assert.equal(m.status, 'failed'); assert.equal(m.presented, false); assert.equal(m.error, 'mock_fail');
    b.add('route', { task: 0, mark: 'target1' }); syncEach(s.store, b, b.events.length - 1); await s.store.settleAll();
    assert.equal(s.store.messages(b.session_id)[0].log.filter(l => l.kind === 'send_requested').length, 1);
    const p7 = builder('P07'); assert.match(s.store.sync(p7.session_id, p7.events).error!, /不在拉丁方/);
    const old = builder('P01'); old.events[0].data.content = { ...content, material_version: 'ml-pilot-2026-11-20-r0' };
    assert.match(s.store.sync(old.session_id, old.events).error!, /不一致/);
    assert.throws(() => s.store.db.exec('DELETE FROM ml1120_message_log'), /只追加/);
    assert.throws(() => s.store.db.exec("UPDATE ml1120_events SET type='x'"), /只追加/);
  } finally { await s.store.close(); s.done(); }
  const hanging: GlassesAdapter = { getStatus: () => ({ source: 'mock', connected: true }), send: () => new Promise(() => {}) };
  const h = tmpStore(hanging);
  const b = builder('P02'); toTask(b, 0); b.add('route', { task: 0, mark: 'target1' }); syncEach(h.store, b);
  assert.equal(h.store.messages(b.session_id)[0].status, 'send_requested');
  h.store.db.close();
  const again = new Ml1120Store(h.file, content, new MockGlassesAdapter(), h.clock);
  const [m] = again.messages(b.session_id); assert.equal(m.status, 'unknown'); assert.equal(m.presented, true);
  again.db.close(); h.done();
});

test('导出：信息事件含 T0/T1/T2 精确时刻（含暂停/不含暂停/墙钟）与位置；路线含路标与 T0 记录；汇总含行走时间；量表 not_applicable；组别列', async () => {
  const s = tmpStore();
  try {
    const b = builder('P04'); toTask(b, 0); b.add('route', { task: 0, mark: 'landmark', key: 'l1' }, 5000); finishTask(b, 0);
    toTask(b, 1); finishTask(b, 1, { q1: 'not_noticed' });
    toTask(b, 2); finishTask(b, 2, { presented: false, t2: false });
    syncEach(s.store, b); await s.store.settleAll();
    const msgs = s.store.messages(b.session_id);
    assert.deepEqual(msgs.map(m => [m.task_id, m.timing, m.status]), [['ML05', 'T0', 'accepted'], ['ML06', 'T1', 'accepted'], ['ML07', 'T2', 'not_triggered']]);
    const IH = headers('info', content); const info = rows('info', b.events, msgs); const ic = (r: unknown[], k: string) => r[IH.indexOf(k)];
    assert.equal(info.length, 3);
    for (const k of ['T0', 'T1', 'T2']) for (const c of ['elapsed_ms', 'active_ms', 'wall_utc', 'segment', 'last_landmark', 'since_landmark_ms', 'point']) assert.ok(IH.includes(`${k}_${c}`), `${k}_${c}`);
    assert.equal(ic(info[0], 'T0_elapsed_ms'), '45000'); assert.equal(ic(info[0], 'T0_active_ms'), '45000'); assert.equal(ic(info[0], 'T0_segment'), 'to_target1'); assert.equal(ic(info[0], 'T0_last_landmark'), '路标1（l1）');
    assert.match(String(ic(info[0], 'T0_wall_utc')), /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    assert.equal(ic(info[0], 'T1_segment'), 'at_target1'); assert.equal(ic(info[0], 'T1_point'), '目标1 B225'); assert.equal(ic(info[0], 'T2_segment'), 'to_target2'); assert.match(String(ic(info[0], 'T2_point')), /距目标10米/);
    assert.equal(ic(info[0], 'decision'), 'send'); assert.equal(ic(info[0], 'trigger_type'), 't0_manual_confirm'); assert.equal(ic(info[0], 'trigger_segment'), 'to_target1');
    assert.deepEqual(['due_active_ms', 'sent_active_ms', 'defer_ms', 'stair_deferred'].map(k => ic(info[0], k)), ['45000', '45000', '0', false]);
    assert.equal(ic(info[1], 'trigger_type'), 'route:target1'); assert.equal(ic(info[1], 'trigger_segment'), 'at_target1');
    assert.equal(ic(info[2], 'decision'), 'not_triggered'); assert.match(String(ic(info[2], 'T2_unmet')), /没有按/);
    assert.deepEqual(info.map(r => [ic(r, 'group'), ic(r, 'comparison_scope')]), [['A', 'within_group_only'], ['A', 'within_group_only'], ['A', 'within_group_only']]);
    const RH = headers('route', content); const route = rows('route', b.events, msgs).filter(r => r[RH.indexOf('task_id')] === 'ML05');
    assert.deepEqual(route.map(r => r[RH.indexOf('mark')]), ['landmark', 't0_due', 't0_confirmed', 'target1', 'flat_entry', 't2_point', 'target2']);
    assert.match(route[1].join(), /T0 自动记录（出发后满 45 秒，不含暂停）/);
    assert.equal(route[0][RH.indexOf('landmark_label')], '路标1');
    assert.match(route[5].join(), /距目标10米（T2）/);
    const SH = headers('summary', content); const sum = rows('summary', b.events, msgs);
    assert.deepEqual(sum.map(r => r[SH.indexOf('condition')]), ['A-T0', 'A-T1', 'A-T2']);
    assert.equal(sum[0][SH.indexOf('planned_trigger_elapsed_ms')], '45000'); assert.ok(Number(sum[0][SH.indexOf('trial_ms')]) > 45_000); assert.equal(sum[0][SH.indexOf('target1_ms')], '46000');
    const CH = headers('scales', content); const sc = rows('scales', b.events, msgs); const col = (r: unknown[], name: string) => r[CH.indexOf(name)];
    assert.equal(col(sc[0], 'interference_timeliness'), 'not_applicable'); assert.equal(col(sc[0], 'interference_help_still_needed'), 4);
    assert.equal(col(sc[1], 'interference_disrupt_thinking'), 'skipped');
    assert.equal(col(sc[2], 'scale_mode'), 'workload_only'); assert.equal(col(sc[2], 'q1'), 'not_applicable'); assert.equal(col(sc[2], 'workload_mental'), 3);
    assert.ok(csv(CH, sc).startsWith('\uFEFF')); assert.equal((HEADERS as any).questions, undefined);
  } finally { await s.store.close(); s.done(); }
});

test('HTTP：内容、同步、信息状态、导出；没有逐题导出；跨站拒绝；后台含拉丁方', async () => {
  const s = tmpStore();
  const server = createMl1120App(s.store, content, site, { port: () => (server.address() as AddressInfo).port, host: '0.0.0.0', mode: 'mock' });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const c: any = await (await fetch(`${base}/api/content`)).json(); assert.equal(c.content.material_version, content.material_version); assert.equal(c.site.site_version, site.site_version);
    const health: any = await (await fetch(`${base}/api/health`)).json(); assert.equal(health.experiment_id, 'f5-ml-pilot');
    const b = builder('P02'); toTask(b, 0); b.add('route', { task: 0, mark: 'target1' });
    const r: any = await (await fetch(`${base}/api/sync`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ session_id: b.session_id, events: b.events, page_id: b.events[0].page_id, sent_mono_ms: b.now() + 20 }) })).json();
    assert.equal(r.acked_through, b.events.length); await s.store.settleAll();
    const m: any = await (await fetch(`${base}/api/sessions/${b.session_id}/messages`)).json();
    assert.equal(m.messages[0].message_id, 'ML-N01'); assert.equal(m.messages[0].status, 'accepted'); assert.equal(m.messages[0].log, undefined); assert.equal(m.messages[0].trigger_position.segment, 'at_target1');
    assert.equal((await fetch(`${base}/api/sync`, { method: 'POST', headers: { Origin: 'http://evil.example' }, body: '{}' })).status, 403);
    assert.match(await (await fetch(`${base}/admin.js`)).text(), /latin-square/);
    for (const kind of ['route', 'info', 'scales', 'summary']) { assert.equal((await fetch(`${base}/api/sessions/${b.session_id}/${kind}.csv`)).status, 200); assert.equal((await fetch(`${base}/api/export/${kind}.csv`)).status, 200); }
    assert.equal((await fetch(`${base}/api/export/questions.csv`)).status, 404);
    const json: any = await (await fetch(`${base}/api/sessions/${b.session_id}/export.json`)).json(); assert.equal(json.tasks[0].moments.T1.position.segment, 'at_target1'); assert.equal(json.design.comparison_scope, 'within_group_only');
    const info: any = await (await fetch(`${base}/api/info`)).json(); assert.equal(info.glasses.source, 'mock');
    const keep = builder('P03');
    syncEach(s.store, keep);
    const deleteOptions = { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ session_id: b.session_id }) };
    for (let i = 0; i < 2; i++) {
      const deletion = await fetch(`${base}/api/sessions/delete`, deleteOptions);
      assert.equal(deletion.status, 200);
      assert.deepEqual(await deletion.json(), { deleted: true });
    }
    const listed = await (await fetch(`${base}/api/sessions`)).json() as { session_id: string }[];
    assert.deepEqual(listed.map(session => session.session_id), [keep.session_id]);
    assert.equal((await fetch(`${base}/api/sessions/${b.session_id}/export.json`)).status, 404);
    assert.doesNotMatch(await (await fetch(`${base}/api/export/route.csv`)).text(), new RegExp(b.session_id));
    const count = b.events.length;
    b.add('note', { task: 0, text: '已删除会话的离线补传' });
    assert.deepEqual(s.store.sync(b.session_id, b.events), { acked_through: count, accepted: 0, duplicates: 0, deleted: true });
    assert.equal(s.store.events(b.session_id).length, count);
    const unsynced = builder('P04');
    s.store.deleteSession(unsynced.session_id);
    assert.equal(s.store.sync(unsynced.session_id, unsynced.events).deleted, true);
    assert.equal(s.store.events(unsynced.session_id).length, 0);
  } finally { server.close(); await s.store.close(); s.done(); }
});

test('独立入口：端口 5182 与其他实验不冲突；独立数据目录与材料版本；启动脚本', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.a5.launcher.port, 5182); assert.equal(pkg.scripts['start:ml1120'], 'node src/server.ts');
  const repo = join(ROOT, '..'); const ports = new Map<number, string>();
  for (const d of readdirSync(repo).filter(x => /^f5-/.test(x) && x !== 'f5-ml-pilot')) {
    const p = join(repo, d, 'package.json'); if (!existsSync(p)) continue;
    const other = JSON.parse(readFileSync(p, 'utf8')); if (other.a5?.launcher?.port) ports.set(other.a5.launcher.port, d);
    // 其他入口源码里的默认端口
    const src = join(repo, d, 'src'); if (!existsSync(src)) continue;
    for (const f of readdirSync(src, { recursive: true }) as string[]) if (f.endsWith('server.ts')) assert.doesNotMatch(readFileSync(join(src, f), 'utf8'), /\?\? 5182\)/, `${d}/${f}`);
  }
  assert.equal(ports.has(5182), false);
  const server = readFileSync(join(ROOT, 'src/server.ts'), 'utf8'); assert.match(server, /'ml-pilot-1120'/); assert.match(server, /\?\? 5182\)/);
});
