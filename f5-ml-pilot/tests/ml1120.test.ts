import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { MockGlassesAdapter } from '@a5/glasses/adapters/mock-glasses.ts';
import type { GlassesAdapter, GlassesReceipt } from '@a5/glasses/contracts.ts';
import { reduce, scaleStep, messageTrigger, conditionsFor, eventProblem, activeMs, positionAt, t0Wait, type MlEvent } from '../public/ml1120/core.js';
import { loadContent, loadSite, validateContent, validateSite, mergeQ2, ROOT, type Content, type Q2File } from '../src/content.ts';
import { Ml1120Store, type Clock } from '../src/store.ts';
import { createMl1120App } from '../src/app.ts';
import { rows, csv, headers, HEADERS } from '../src/export.ts';

const content = loadContent(), site = loadSite(content);
const T0_MS = content.timing.t0_after_start_ms;

/** 模拟操作台：每次 add 推进 dt 毫秒（同一页面，单调时钟）。 */
function builder(participant = 'P01', page = 'page-aaaa1111') {
  const session_id = `sess-${Math.random().toString(16).slice(2, 10)}`; const events: MlEvent[] = [];
  let t = 1000;
  const add = (type: string, data: Record<string, any> = {}, dt = 1000) => { t += dt; const e: MlEvent = { id: `ev-${session_id}-${events.length + 1}`, session_id, seq: events.length + 1, type, wall_ms: 1_790_000_000_000 + t, mono_ms: t, page_id: page, data }; events.push(e); return e; };
  add('session_created', { participant, experimenter: '', content, site }, 0);
  return { session_id, events, add, now: () => t, state: () => reduce(events) };
}
type B = ReturnType<typeof builder>;
function toTask(b: B, k: number) { b.add('task_open', { task: k }); b.add('phase', { task: k, to: 'prestart' }); return b.add('trial_start', { task: k }); }
/** 出发后满 30 秒（不含暂停）记录 T0：从上一条事件推进到恰好 30 秒。 */
function t0(b: B, k: number, extraMs = 0) {
  const f = b.state().tasks[k].formal; const a = activeMs(f, { page_id: 'page-aaaa1111', mono_ms: b.now(), wall_ms: 0, seq: Number.MAX_SAFE_INTEGER })!;
  return b.add('t0_due', { task: k, auto: true }, T0_MS - a + extraMs);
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
  assert.equal(content.material_version, 'ml-pilot-2026-11-20-r1'); assert.equal(content.experiment_id, 'A5-ML-1120');
  assert.deepEqual(content.tasks.map(t => t.id), ['ML01', 'ML02', 'ML03', 'ML05', 'ML06', 'ML07']);
  assert.deepEqual(content.tasks.map(t => [t.route.start, t.route.target1, t.route.target2]), [['B栋天台', 'A314', 'A412'], ['A栋3楼沙发旁', 'B225', 'B204'], ['B225', 'A329', 'A302'], ['B316', 'B225', 'A205'], ['A222', 'B207', 'B栋1楼B104'], ['B225', 'A123', 'A112']]);
  assert.deepEqual(content.task_groups, { N: { participants: ['P01', 'P02', 'P03'], tasks: ['ML01', 'ML02', 'ML03'] }, A: { participants: ['P04', 'P05', 'P06'], tasks: ['ML05', 'ML06', 'ML07'] } });
  assert.equal(content.design.comparison_scope, 'within_group_only');
  assert.equal(content.tasks[0].closing, '本实验只模拟资料递交过程，无需实际携带资料、进入房间或完成交接。请保持正常步速，以行走安全为先。');
  for (const t of content.tasks.slice(1)) assert.equal(t.closing, '你只需要确认地点，不需要进入房间或实际搬运资料。请保持正常步速，以行走安全为先。');
  assert.equal(content.intro.paragraphs.length, 4); assert.match(content.intro.paragraphs[3], /无需实际携带或交付物品/);
  assert.doesNotMatch(JSON.stringify({ intro: content.intro, tasks: content.tasks, questionnaire: content.questionnaire, sections: content.interview.sections }), /计算/);
  assert.equal(content.questionnaire.workload.items[0].text, '刚才的任务需要你进行多少思考、判断和信息处理，例如查找、核对？');
  assert.deepEqual(content.interview.edits!.map(e => e.to), ['查看信息后，你能否直接继续原来的操作？是否需要重新回想刚才的任务进度或要去的地点？', '在刚才收到建议的时刻，你是否还需要这项帮助？如果等到你到达终点后再出现，它是否仍然有用？']);
  assert.deepEqual({ ...content.presentation, note: '' }, { display_mode: 'tone_timed_confirmable', duration_ms: 15000, participant_action: 'none', note: '' });
  assert.equal(content.timing.t0_after_start_ms, 30000); assert.equal(content.timing.max_trigger_lag_ms, 3000);
  // 没有纯走路试次、没有练习
  assert.equal((content as any).practice, undefined); assert.equal(content.tasks.length, 6); assert.doesNotMatch(JSON.stringify(content.tasks), /纯走路|无信息/);
  const bad = structuredClone(content) as Content; bad.tasks[3].id = 'ML04'; assert.match(validateContent(bad).join(), /ML04 不导入/);
  const bad2 = structuredClone(content) as Content; bad2.timing.t0_after_start_ms = 25000; assert.match(validateContent(bad2).join(), /30000/);
});

test('眼镜信息：通知组只发 ML-N01—N03、主动服务组只发 ML-A05—A07，文字按文档；另一类保留不发送', () => {
  const sent = content.tasks.map(t => (content.task_groups.N.tasks.includes(t.id) ? t.messages.N : t.messages.A));
  assert.deepEqual(sent.map(m => [m.id, m.text]), [
    ['ML-N01', '今天的资料交接时间调整为下午四点半。'], ['ML-N02', '今天下午两点要检查设备的供电情况。'], ['ML-N03', '明天将由后勤组的人员配送签到用的物品。'],
    ['ML-A05', '可以帮你联系资料的接收人，确认资料送达情况。'], ['ML-A06', '可以帮你查询设备对应的配件型号，避免送错。'], ['ML-A07', '可以帮你向负责人反馈资料递交的情况。']]);
  for (const t of content.tasks) { const other = content.task_groups.N.tasks.includes(t.id) ? t.messages.A : t.messages.N; assert.ok(other.unused); assert.equal(other.q2, undefined); }
});

test('理解题第2题：6 道集中在一个文件；ML01—ML03 与 MH01—MH03 已确认的第2题完全相同；ML05—ML07 来源「ChRonic 2026-11-20 确认直接采用」', () => {
  const file = JSON.parse(readFileSync(join(ROOT, 'content/ml1120/comprehension-q2-ml.json'), 'utf8')) as Q2File;
  assert.equal(file.version, 'ml-q2-2026-11-20-r1'); assert.equal(content.q2_version, file.version);
  assert.deepEqual(file.items.map(i => i.message_id), ['ML-N01', 'ML-N02', 'ML-N03', 'ML-A05', 'ML-A06', 'ML-A07']);
  // 材料文件本身不含第2题（只在集中文件里改）
  assert.doesNotMatch(readFileSync(join(ROOT, 'content/ml1120/ml-pilot-1120.json'), 'utf8'), /"q2"/);
  const mhFile = join(ROOT, '../f5-mh-pilot/content/mh1119/mh-pilot-1119.json');
  if (existsSync(mhFile)) {
    const mh = JSON.parse(readFileSync(mhFile, 'utf8'));
    for (const n of ['01', '02', '03']) {
      const { reused_from, ...q } = content.tasks.find(t => t.id === `ML${n}`)!.messages.N.q2!;
      assert.equal(reused_from, `MH-N${n}`); assert.deepEqual(q, mh.tasks.find((t: any) => t.id === `MH${n}`).messages.N.q2);
    }
  }
  const a = content.tasks.slice(3).map(t => t.messages.A.q2!);
  assert.deepEqual(a.map(q => [q.question, q.options.map(o => o.text).join('/'), q.correct, q.origin]), [
    ['眼镜信息说，可以帮你联系谁？', '活动的负责人/资料的接收人/不记得或不确定', 'B', 'ChRonic 2026-11-20 确认直接采用'],
    ['眼镜信息说，可以帮你查询什么？', '设备对应的配件型号/配件的库存数量/不记得或不确定', 'A', 'ChRonic 2026-11-20 确认直接采用'],
    ['眼镜信息说，可以帮你向负责人反馈什么？', '来访人员的到场情况/资料递交的情况/不记得或不确定', 'B', 'ChRonic 2026-11-20 确认直接采用']]);
  for (const [k, t] of content.tasks.slice(3).entries()) assert.ok(t.messages.A.text.includes(a[k].options.find(o => o.key === a[k].correct)!.text), `${t.id} 正确项出自信息原文`);
  assert.doesNotMatch(JSON.stringify(file), /草稿|待确认/);
  const bad = structuredClone(content) as Content; bad.tasks[4].messages.A.q2!.origin = '草稿待确认'; assert.match(validateContent(bad).join(), /ChRonic 2026-11-20 确认直接采用/);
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

test('T0：出发后满 30 秒（不含暂停）记录即触发；暂停 10 秒则在 40 秒；早于 30 秒或晚 2 秒以上不发；30 秒前已到目标1照常发并记路段', () => {
  const b = builder('P01'); const start = toTask(b, 0);
  const now = () => ({ page_id: 'page-aaaa1111', mono_ms: b.now(), wall_ms: 0, seq: Number.MAX_SAFE_INTEGER });
  assert.deepEqual(messageTrigger(b.events, 0, 'T0'), { status: 'pending' });
  b.add('route', { task: 0, mark: 'landmark', key: 'l1' }, 5000);
  b.add('pause', { task: 0 }, 5000); assert.equal(t0Wait(b.state(), b.state().tasks[0], now()), null, '暂停中不计时');
  b.add('resume', { task: 0 }, 10_000); assert.equal(t0Wait(b.state(), b.state().tasks[0], now()), 20_000);
  const due = b.add('t0_due', { task: 0, auto: true }, 20_000);
  assert.equal(due.mono_ms - start.mono_ms, 40_000);
  const tr = messageTrigger(b.events, 0, 'T0'); assert.equal(tr.status, 'triggered'); assert.equal((tr as any).event.id, due.id);
  const m = b.state().tasks[0].formal.moments.T0;
  assert.equal(m.ms, 40_000); assert.equal(m.active_ms, 30_000); assert.equal(m.wall_ms, due.wall_ms); assert.equal(m.late_ms, 0);
  assert.equal(m.position.segment, 'to_target1'); assert.equal(m.position.last_landmark.key, 'l1'); assert.equal(m.position.since_landmark_ms, 35_000);
  assert.equal(t0Wait(b.state(), b.state().tasks[0], now()), null, '已记录后不再计时');
  // 早于 30 秒（不应发生）：不发
  const c = builder('P01'); toTask(c, 0); c.add('t0_due', { task: 0 }, 25_000);
  let r = messageTrigger(c.events, 0, 'T0'); assert.equal(r.status, 'not_triggered'); assert.match((r as any).reasons.join(), /早于/);
  // 页面被刷新、晚 5 秒才补记：不发
  const d = builder('P02'); toTask(d, 0); d.add('t0_due', { task: 0 }, 35_000);
  r = messageTrigger(d.events, 0, 'T0'); assert.equal(r.status, 'not_triggered'); assert.match((r as any).reasons.join(), /晚于.*5\.0 秒/);
  // 1.5 秒内的延迟仍算
  const e = builder('P02'); toTask(e, 0); e.add('t0_due', { task: 0 }, 31_500); assert.equal(messageTrigger(e.events, 0, 'T0').status, 'triggered'); assert.equal(e.state().tasks[0].formal.moments.T0.late_ms, 1500);
  // 30 秒前已到目标1：仍在 30 秒发，位置记为「目标1→目标2」
  const g = builder('P01'); toTask(g, 0); g.add('route', { task: 0, mark: 'target1' }, 20_000); t0(g, 0);
  assert.equal(messageTrigger(g.events, 0, 'T0').status, 'triggered'); assert.equal(g.state().tasks[0].formal.moments.T0.position.segment, 'to_target2');
  // 30 秒前到终点：未触发
  const h = builder('P01'); toTask(h, 0); h.add('route', { task: 0, mark: 'target1' }, 10_000); h.add('route', { task: 0, mark: 'target2' }, 10_000);
  r = messageTrigger(h.events, 0, 'T0'); assert.equal(r.status, 'not_triggered'); assert.match((r as any).reasons.join(), /未满 30 秒/);
});

test('T1：按「到达目标1」即触发，位置为目标1门口；T2：到达目标1后按「距目标5米」触发，「进入平直路段」可不按；未到目标1按不发；到终点前没按记未触发、不补发', () => {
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
  assert.equal(m.T2.window_ms, 4000); assert.equal(m.T2.position.segment, 'to_target2'); assert.equal(m.T2.position.last_landmark.key, 'l3'); assert.equal(m.T2.flat_entry_ms, null); assert.match(m.T2.point, /距目标5米/);
  const st = b.state().tasks[0].formal.stats;
  assert.deepEqual([st.target1_ms, st.target1_to_target2_ms, st.trial_ms, st.trial_excl_pause_ms], [20_000, 19_000, 39_000, 39_000]);
  // 未到目标1按「距目标5米」：不发；之后再按也不补发
  const c = builder('P03'); toTask(c, 0); c.add('route', { task: 0, mark: 't2_point' }); c.add('route', { task: 0, mark: 'target1' }); c.add('route', { task: 0, mark: 't2_point' });
  let r = messageTrigger(c.events, 0, 'T2'); assert.equal(r.status, 'not_triggered'); assert.match((r as any).reasons.join(), /尚未到达目标1/);
  // 到终点前没按
  const d = builder('P03'); toTask(d, 0); d.add('route', { task: 0, mark: 'target1' }); d.add('route', { task: 0, mark: 'flat_entry' }); d.add('route', { task: 0, mark: 'target2' });
  r = messageTrigger(d.events, 0, 'T2'); assert.equal(r.status, 'not_triggered'); assert.match((r as any).reasons.join(), /没有按「距目标5米」/);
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
    const due = t0(b, 0); n = syncEach(s.store, b, n); await s.store.settleAll();
    let [m] = s.store.messages(b.session_id);
    assert.deepEqual([m.message_id, m.timing, m.status, m.source, m.trigger_type, m.trigger_lag_ms], ['ML-N01', 'T0', 'accepted', 'mock', 't0_due', 50]);
    assert.equal(m.trigger_elapsed_ms, 30_000); assert.equal(m.trigger_active_ms, 30_000); assert.equal(m.trigger_wall_utc, new Date(due.wall_ms).toISOString());
    assert.equal(m.trigger_position!.segment, 'to_target1'); assert.equal(m.trigger_position!.last_landmark!.key, 'l1');
    assert.equal(m.showing, true); assert.equal(m.presented, true);
    s.store.sync(b.session_id, b.events, { page_id: b.events[0].page_id, sent_mono_ms: b.now() + 50 }); await s.store.settleAll();
    assert.equal(s.store.messages(b.session_id)[0].log.filter(l => l.kind === 'send_requested').length, 1);
    s.clock.advance(15_001); [m] = s.store.messages(b.session_id); assert.equal(m.showing, false);
    finishTask(b, 0); toTask(b, 1); n = syncEach(s.store, b, n); await s.store.settleAll();
    assert.equal(s.store.messages(b.session_id).length, 1, 'ML02 是 T1：出发后 30 秒的 T0 记录不触发');
    t0(b, 1); n = syncEach(s.store, b, n); assert.equal(s.store.messages(b.session_id).length, 1);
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
    assert.deepEqual([m.message_id, m.timing, m.status, m.presented], ['ML-A05', 'T2', 'not_triggered', false]); assert.match(m.reasons.join(), /没有按「距目标5米」/);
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
    assert.equal(ic(info[0], 'T0_elapsed_ms'), '30000'); assert.equal(ic(info[0], 'T0_active_ms'), '30000'); assert.equal(ic(info[0], 'T0_segment'), 'to_target1'); assert.equal(ic(info[0], 'T0_last_landmark'), '路标1（l1）');
    assert.match(String(ic(info[0], 'T0_wall_utc')), /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    assert.equal(ic(info[0], 'T1_segment'), 'at_target1'); assert.equal(ic(info[0], 'T1_point'), '目标1 B225'); assert.equal(ic(info[0], 'T2_segment'), 'to_target2'); assert.match(String(ic(info[0], 'T2_point')), /距目标5米/);
    assert.equal(ic(info[0], 'decision'), 'send'); assert.equal(ic(info[0], 'trigger_type'), 't0_due'); assert.equal(ic(info[0], 'trigger_segment'), 'to_target1');
    assert.equal(ic(info[1], 'trigger_type'), 'route:target1'); assert.equal(ic(info[1], 'trigger_segment'), 'at_target1');
    assert.equal(ic(info[2], 'decision'), 'not_triggered'); assert.match(String(ic(info[2], 'T2_unmet')), /没有按/);
    assert.deepEqual(info.map(r => [ic(r, 'group'), ic(r, 'comparison_scope')]), [['A', 'within_group_only'], ['A', 'within_group_only'], ['A', 'within_group_only']]);
    const RH = headers('route', content); const route = rows('route', b.events, msgs).filter(r => r[RH.indexOf('task_id')] === 'ML05');
    assert.deepEqual(route.map(r => r[RH.indexOf('mark')]), ['landmark', 't0_due', 'target1', 'flat_entry', 't2_point', 'target2']);
    assert.equal(route[0][RH.indexOf('landmark_label')], '路标1');
    const SH = headers('summary', content); const sum = rows('summary', b.events, msgs);
    assert.deepEqual(sum.map(r => r[SH.indexOf('condition')]), ['A-T0', 'A-T1', 'A-T2']);
    assert.equal(sum[0][SH.indexOf('planned_trigger_elapsed_ms')], '30000'); assert.ok(Number(sum[0][SH.indexOf('trial_ms')]) > 30000); assert.equal(sum[0][SH.indexOf('target1_ms')], '31000');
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
