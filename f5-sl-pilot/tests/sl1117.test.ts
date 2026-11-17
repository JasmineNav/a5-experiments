import './setup.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { MockGlassesAdapter } from '@a5/glasses/adapters/mock-glasses.ts';
import type { GlassesRequest } from '@a5/glasses/contracts.ts';
import { loadContent, validateContent, sortedIds, allTasks, parseCondition, CONDITIONS } from '../src/sl1117/content.ts';
import type { Content, SlTask } from '../src/sl1117/content.ts';
import { conditionsFor, normalize, fieldCorrect, recordNotices, view, taskOf } from '../src/sl1117/model.ts';
import type { Action } from '../src/sl1117/model.ts';
import { Sl1117Store } from '../src/sl1117/store.ts';
import { createSl1117App } from '../src/sl1117/app.ts';
import { progressOf } from '../public/sl1117/progress.js';
import { loadContent as loadPilot3 } from '../src/pilot3sl/content.ts';

const content = loadContent();
const task = (id: string) => allTasks(content).find(t => t.id === id)!;
function fakeClock() { const c = { t: 1_000_000, wall: () => 1_763_200_000_000 + c.t, mono: () => c.t, advance(ms: number) { c.t += ms; } }; return c; }
class CountingMock extends MockGlassesAdapter {
  sent: GlassesRequest[] = []; confirmed: string[] = [];
  override send(request: GlassesRequest) { this.sent.push(request); return super.send(request); }
  override async confirm(request?: { request_id: string }) { if (request) this.confirmed.push(request.request_id); }
}
async function fixture() {
  const adapter = new CountingMock(), clock = fakeClock();
  const dir = await mkdtemp(join(tmpdir(), 'a5-sl1117-'));
  const path = join(dir, 'sl-pilot-1117.sqlite');
  const store = new Sl1117Store(path, content, adapter, clock);
  return { dir, path, store, adapter, clock, async cleanup() { await store.close().catch(() => {}); await rm(dir, { recursive: true, force: true }); } };
}
type F = Awaited<ReturnType<typeof fixture>>;
let seq = 0;
function act(f: F, id: string, action: Action, ms = 100) {
  f.clock.advance(ms);
  return f.store.command(id, `c${++seq}`, f.store.get(id).revision, action) as ReturnType<F['store']['view']> & { rejected: string | null };
}
const cur = (f: F, id: string) => { const s = f.store.get(id); return { s, t: s.trials[s.index], task: taskOf(content, s.trials[s.index]) }; };
function doStage1(f: F, id: string) {
  const { task: tk } = cur(f, id);
  tk.answers.order.forEach((n, slot) => act(f, id, { type: 'sort', slot, notice: n }));
  for (const n of tk.answers.selected) act(f, id, { type: 'select', notice: n, checked: true });
  act(f, id, { type: 'confirm_stage1' });
}
function fillRecords(f: F, id: string, order: 'normal' | 'third_first' = 'normal') {
  const { t, task: tk } = cur(f, id);
  t.records!.forEach((r, record) => {
    const keys = tk.record_fields.map(x => x.key), seqKeys = order === 'third_first' ? [keys[2], keys[0], keys[1], keys[3]] : keys;
    for (const field of seqKeys) act(f, id, { type: 'field', record, field, value: tk.answers.records[String(r.notice)][field] });
  });
}
function doTask(f: F, id: string, stage1Ms = 0) {
  act(f, id, { type: 'start' }); f.clock.advance(stage1Ms); doStage1(f, id); fillRecords(f, id); act(f, id, { type: 'submit_stage2' }); act(f, id, { type: 'continue' });
}
const N_KEYS = ['disrupt_thinking', 'distract_attention', 'interrupt_progress', 'usefulness', 'timing_appropriateness', 'timeliness'];
const A_KEYS = [...N_KEYS.slice(0, 5), 'help_still_needed'];
const ratings = (keys: string[], v = 4) => Object.fromEntries(keys.map(k => [k, v]));
const workload = () => ratings(['mental', 'physical', 'temporal', 'performance', 'effort', 'frustration'], 3);
function doQuestionnaire(f: F, id: string, q1 = 'read_full') {
  const { s, t } = cur(f, id);
  assert.equal(s.stage, 'comprehension');
  act(f, id, { type: 'comprehension', q1, q2: t.task.comprehension_q2!.correct });
  if (q1 !== 'not_noticed') act(f, id, { type: 'interference', values: ratings(t.task.message_type === 'proactive' ? A_KEYS : N_KEYS) });
  assert.equal(f.store.get(id).stage, 'workload');
  act(f, id, { type: 'workload', values: workload() });
}
const events = (f: F, id: string, type: string) => f.store.shared.events(id).filter(e => e.event_type === type);
function doPractice(f: F, id: string) { doTask(f, id); assert.equal(f.store.get(id).stage, 'scenario'); assert.equal(f.store.get(id).index, 1); }
/** 跳到第 n 个正式任务（1 起）的情景页；任务之间留 20 秒，避免上一条消息的 15 秒显示期与下一条重叠。 */
function advanceTo(f: F, id: string, n: number) {
  doPractice(f, id);
  for (let k = 1; k < n; k++) { doTask(f, id, 35_000); doQuestionnaire(f, id); f.clock.advance(20_000); }
  assert.equal(cur(f, id).t.task.formal_number, n);
}

test('标准答案：练习与 SL01—SL03 的排序、应选信息与登记表（按时间先后）', () => {
  const expected: Record<string, { order: number[]; selected: number[]; forms: Record<string, string>[] }> = {
    practice: { order: [3, 1, 2], selected: [1], forms: [{ name: '部门周例会', date: '11月17日', time: '15:00—15:30', location: '二楼B203会议室' }] },
    SL01: { order: [5, 2, 6, 3, 1, 4], selected: [1, 5], forms: [
      { name: '第四季度项目进度复盘会', date: '11月18日', time: '10:00—11:00', location: 'A302会议室' },
      { name: '新员工办公系统操作培训', date: '11月20日', time: '09:30—11:30', location: '二楼培训室2' }] },
    SL02: { order: [6, 3, 5, 2, 4, 1], selected: [1, 3], forms: [
      { name: '年度预算方案', version: 'V1.4', deadline: '11月18日16:00', requirement: '签字后归档' },
      { name: '产品方案', version: 'V2.1', deadline: '11月20日17:00', requirement: '签字后归档' }] },
    SL03: { order: [2, 4, 6, 1, 5, 3], selected: [1, 4], forms: [
      { name: '黑色墨盒', minimum: '10个', actual: '8个', location: '一楼仓库B区' },
      { name: '文件夹', minimum: '15个', actual: '12个', location: '一楼仓库A区' }] },
  };
  for (const [id, e] of Object.entries(expected)) {
    const t = task(id);
    assert.deepEqual(t.answers.order, e.order, id); assert.deepEqual(sortedIds(t), e.order, id);
    assert.deepEqual([...t.answers.selected].sort(), e.selected, id);
    assert.deepEqual(recordNotices(t, t.answers.selected).map(n => t.answers.records[String(n)]), e.forms, id);
    assert.equal(new Set(t.notices.map(n => n.sort_value)).size, t.notices.length, `${id} 没有并列时间`);
  }
  // 由正文独立推出筛选结果，核对恰好 2 条且无歧义。
  const sl02 = task('SL02').notices.filter(n => n.text.includes('待负责人签字') && n.text.includes('完成签字并归档')).map(n => n.id);
  assert.deepEqual(sl02, [1, 3]);
  const sl03 = task('SL03').notices.map(n => { const [, actual, min] = n.text.match(/实盘数量为(\d+)\D+最低库存标准为(\d+)/)!; return { id: n.id, actual: +actual, min: +min }; });
  assert.deepEqual(sl03.filter(x => x.actual < x.min).map(x => x.id), [1, 4]);
  assert.deepEqual(sl03.filter(x => x.actual === x.min).map(x => x.id), [6], 'U 盘相等为边界项，不选');
  // 正文里的时间与排序依据一致
  for (const id of ['SL01', 'SL02', 'SL03']) for (const n of task(id).notices) {
    const [md, hm] = n.sort_value.split(' '), [m, d] = md.split('-').map(Number);
    assert.ok(n.text.includes(`${m}月${d}日${hm}`) || n.text.includes(`${m}月${d}日${hm.replace(/^0/, '')}`), `${id}-${n.id} 正文含 ${m}月${d}日${hm}`);
  }
});

test('判分宽松：书名号、V 前缀、日期时间写法、数量单位、SL02 归档要求两种写法都算对；内容错仍判错', () => {
  const ok = (id: string, notice: number, key: string, value: string) => fieldCorrect(task(id), notice, key, value);
  assert.ok(ok('practice', 1, 'name', '部门周例会')); assert.ok(ok('practice', 1, 'name', '部门周例会安排'));
  assert.ok(ok('practice', 1, 'time', '15:00-15:30')); assert.ok(ok('practice', 1, 'time', '15：00～15：30')); assert.ok(ok('practice', 1, 'date', '11/17'));
  assert.ok(ok('SL02', 3, 'name', '《年度预算方案》')); assert.ok(!ok('SL02', 3, 'name', '年度预算方案V1.4'));
  for (const v of ['V1.4', 'v1.4', '1.4', 'Ｖ１．４']) assert.ok(ok('SL02', 3, 'version', v), v);
  assert.ok(!ok('SL02', 3, 'version', 'V2.1'));
  for (const v of ['11月18日16:00', '11月18日 16：00', '11/18 16:00', '11月18日16:00前']) assert.ok(ok('SL02', 3, 'deadline', v), v);
  assert.ok(!ok('SL02', 3, 'deadline', '11月18日')); assert.ok(!ok('SL02', 3, 'deadline', '11月18日09:00'));
  assert.ok(ok('SL02', 1, 'requirement', '签字后归档')); assert.ok(ok('SL02', 1, 'requirement', '完成签字并归档')); assert.ok(!ok('SL02', 1, 'requirement', '无需归档'));
  for (const v of ['10个', '10', '10 个']) assert.ok(ok('SL03', 4, 'minimum', v), v);
  assert.ok(ok('SL03', 4, 'actual', '8')); assert.ok(!ok('SL03', 4, 'actual', '6个'));
  assert.ok(ok('SL03', 4, 'name', '黑色墨盒')); assert.ok(!ok('SL03', 4, 'name', '墨盒'));
  assert.equal(normalize('quantity', '12个'), '12'); assert.equal(normalize('version', 'V2.1'), '2.1');
});

test('填写示例不泄露答案：所有提示按同一判分方式都不等于任何任务的任何答案；旧的泄露示例全部换掉', () => {
  const answers = allTasks(content).flatMap(t => Object.values(t.answers.records).flatMap(r => Object.values(r)));
  for (const t of allTasks(content)) for (const f of t.record_fields) {
    const example = f.placeholder.replace(/^如/, '');
    for (const a of answers) assert.notEqual(normalize(f.match, example), normalize(f.match, a), `${t.id}.${f.key} 示例「${f.placeholder}」与答案「${a}」相同`);
    for (const num of example.match(/\d+(?:\.\d+)?/g) ?? []) for (const a of answers) {
      assert.ok(!(a.match(/\d+(?:\.\d+)?/g) ?? []).some(x => Number(x) === Number(num) && /^(?:\d+(?:\.\d+)?)$/.test(normalize(f.match, a))), `${t.id}.${f.key} 示例数字 ${num} 与数量答案相同`);
    }
  }
  const json = JSON.stringify(content);
  for (const leak of ['如11月18日"', '如10:00', '如V1.4', '如11月18日16:00', '如10个', '如8个']) assert.ok(!json.includes(leak), leak);
});

test('3 阶拉丁方与文档逐格一致：P01—P03 只收通知、P04—P06 只收主动服务；表外编号报错', () => {
  const table = { P01: ['N-T0', 'N-T1', 'N-T2'], P02: ['N-T1', 'N-T2', 'N-T0'], P03: ['N-T2', 'N-T0', 'N-T1'], P04: ['A-T0', 'A-T1', 'A-T2'], P05: ['A-T1', 'A-T2', 'A-T0'], P06: ['A-T2', 'A-T0', 'A-T1'] };
  assert.deepEqual(Object.keys(content.participant_conditions), Object.keys(table));
  for (const [p, row] of Object.entries(table)) assert.deepEqual(conditionsFor(content, p), { SL01: row[0], SL02: row[1], SL03: row[2] }, p);
  assert.deepEqual(content.tasks.map(t => t.id), ['SL01', 'SL02', 'SL03'], '任务顺序固定');
  assert.throws(() => conditionsFor(content, 'P07'), /不在分配表内/);
  assert.deepEqual(CONDITIONS.map(c => parseCondition(c).message_type), ['notification', 'notification', 'notification', 'proactive', 'proactive', 'proactive']);
});

test('内容校验：时间并列、标准顺序不符、拉丁方列重复、示例格不是 4 格、练习带信息时拒绝启动', () => {
  const bad = (mutate: (c: Content) => void, re: RegExp) => { const c = structuredClone(content); mutate(c); assert.throws(() => validateContent(c), re); };
  bad(c => { c.tasks[1].notices[0].sort_value = c.tasks[1].notices[1].sort_value; }, /并列/);
  bad(c => { c.tasks[2].answers.order = [1, 2, 3, 4, 5, 6]; }, /标准顺序/);
  bad(c => { c.participant_conditions.P02.SL01 = 'N-T0'; c.participant_conditions.P02.SL03 = 'N-T1'; }, /拉丁方/);
  bad(c => { c.participant_conditions.P01.SL02 = 'A-T1'; }, /一种信息类型/);
  bad(c => { c.tasks[0].record_fields.pop(); }, /4 格/);
  bad(c => { (c.practice as SlTask).messages = c.tasks[0].messages; }, /练习不发/);
  bad(c => { c.tasks[0].notices[0].sort_value = '11-20'; }, /MM-DD HH:MM/);
});

test('信息与理解题第2题：SL-N01—N03、SL-A01—A03 用文档原文；第2题为两项 + 不记得或不确定，来源注明 ChRonic 确认直接采用', () => {
  const ids = content.tasks.flatMap(t => [t.messages!.notification.id, t.messages!.proactive.id]);
  assert.deepEqual(ids, ['SL-N01', 'SL-A01', 'SL-N02', 'SL-A02', 'SL-N03', 'SL-A03']);
  assert.equal(task('SL02').messages!.notification.text, '领取纸质文件的时间延迟到下午4点。');
  for (const t of content.tasks) for (const m of Object.values(t.messages!)) {
    const q = m.comprehension_q2;
    assert.equal(q.options.length, 3); assert.equal(q.options.find(o => o.key === q.unsure)!.text, '不记得或不确定');
    assert.equal(q.origin, 'ChRonic 2026-11-17 确认直接采用'); assert.doesNotMatch(JSON.stringify(q), /待审阅/);
  }
});

test('被试可见文字不出现「通知」：情景、说明、信息、登记表、理解题与量表', () => {
  const texts = allTasks(content).flatMap(t => [t.title, t.scenario, ...t.stage1.instruction, t.stage1.heading, t.stage1.sort_label, t.stage1.select_label, t.stage1.select_hint,
    ...t.stage2.instruction, t.stage2.heading, t.progress_middle, t.record_title, ...t.record_fields.flatMap(f => [f.label, f.placeholder]),
    ...t.notices.flatMap(n => [n.title, n.text, n.department ?? '']), ...Object.values(t.messages ?? {}).flatMap(m => [m.text, m.comprehension_q2.question, ...m.comprehension_q2.options.map(o => o.text)])]);
  texts.push(...Object.values(content.labels), content.progress.first, content.progress.last);
  for (const s of texts) assert.doesNotMatch(s, /通知/, s);
  assert.match(task('SL03').stage1.instruction[0], /排列信息编号/);
});

test('pilot3sl（r2）不受影响：仍是 sl-pilot3-2026-11-15-r2、只有 SL01、不发消息', () => {
  const old = loadPilot3();
  assert.equal(old.material_version, 'sl-pilot3-2026-11-15-r2');
  assert.deepEqual(old.tasks.map(t => t.id), ['SL01']);
  assert.equal(old.record_fields[1].placeholder, '如11月18日', '旧版泄露示例按要求保留未改');
});

test('练习：不发消息、不记 T0/T1/T2、不填量表；正式任务右上角显示「任务 k/3」，练习不显示', async () => {
  const f = await fixture();
  try {
    const id = f.store.create('P01').id;
    assert.equal(f.store.view(id).task_label, null);
    act(f, id, { type: 'start' }); f.clock.advance(60_000); f.store.fireDue();
    doStage1(f, id); fillRecords(f, id, 'third_first'); act(f, id, { type: 'submit_stage2' });
    act(f, id, { type: 'continue' }); await f.store.settleAll();
    assert.equal(f.adapter.sent.length, 0);
    const p = f.store.get(id).trials[0];
    assert.equal(p.t0_point_ms, null); assert.equal(p.t1_point_ms, null); assert.equal(p.t2_point_ms, null); assert.equal(p.message, null);
    assert.equal(f.store.get(id).stage, 'scenario');
    assert.equal(f.store.view(id).task_label, '任务 1/3');
  } finally { await f.cleanup(); }
});

test('T0：第一步页面首次打开满 30 秒才发送（29.999 秒不发），在第一步时记 stage1；不重发', async () => {
  const f = await fixture();
  try {
    const id = f.store.create('P01').id; // SL01 = N-T0
    doPractice(f, id); act(f, id, { type: 'start' });
    const opened = f.store.get(id).trials[1].times.stage1_started_ms!;
    f.clock.advance(29_999); f.store.fireDue(); assert.equal(f.adapter.sent.length, 0);
    f.clock.advance(1); f.store.fireDue(); await f.store.settleAll();
    assert.equal(f.adapter.sent.length, 1);
    assert.equal(f.adapter.sent[0].message_id, 'SL-N01'); assert.equal(f.adapter.sent[0].text, '明日资料领取的取件码已发送至手机。');
    assert.equal(f.adapter.sent[0].display_mode, 'tone_timed_confirmable'); assert.equal(f.adapter.sent[0].duration_ms, 15000);
    const m = f.store.get(id).trials[1].message!;
    assert.equal(m.reference_ms, opened + 30_000); assert.equal(m.triggered_ms, opened + 30_000); assert.equal(m.trigger_stage, 'stage1');
    f.clock.advance(60_000); f.store.fireDue(); doStage1(f, id); await f.store.settleAll();
    assert.equal(f.adapter.sent.length, 1, '不重发');
  } finally { await f.cleanup(); }
});

test('T0 边界：30 秒前已确认第一步、正在填登记表时仍发送并记 stage2；30 秒前已提交则不发送、记未触发', async () => {
  let f = await fixture();
  try {
    const id = f.store.create('P01').id; doPractice(f, id);
    act(f, id, { type: 'start' }); const opened = f.store.get(id).trials[1].times.stage1_started_ms!;
    doStage1(f, id); act(f, id, { type: 'field', record: 0, field: 'name', value: '第四季度' });
    assert.equal(f.store.get(id).stage, 'stage2'); assert.ok(f.store.get(id).elapsed_ms < opened + 30_000);
    f.clock.t = 1_000_000 + opened + 30_000; f.store.fireDue(); await f.store.settleAll();
    assert.equal(f.adapter.sent.length, 1); assert.equal(f.store.get(id).trials[1].message!.trigger_stage, 'stage2');
    assert.equal(events(f, id, 'glasses_triggered')[0].payload.stage_at_trigger, 'stage2');
  } finally { await f.cleanup(); }
  f = await fixture();
  try {
    const id = f.store.create('P01').id; doPractice(f, id);
    doTask(f, id, 0); // 约 2 秒内已提交
    f.clock.advance(60_000); f.store.fireDue(); await f.store.settleAll();
    assert.equal(f.adapter.sent.length, 0);
    const m = f.store.get(id).trials[1].message!;
    assert.equal(m.not_triggered!.reason, 'task_submitted_before_t0_due');
    assert.equal(events(f, id, 'glasses_not_triggered').length, 1);
    assert.equal(f.store.export(id).trials[1].delivery!.status, 'not_triggered');
  } finally { await f.cleanup(); }
});

test('T1：「确认完成」被接受时发送（被拒绝的确认不发送）；触发页面记 stage1', async () => {
  const f = await fixture();
  try {
    const id = f.store.create('P02').id; // SL01 = N-T1
    doPractice(f, id); act(f, id, { type: 'start' });
    act(f, id, { type: 'sort', slot: 0, notice: 5 });
    const r = act(f, id, { type: 'confirm_stage1' }); await f.store.settleAll();
    assert.match(r.rejected!, /都排进右侧/); assert.equal(f.adapter.sent.length, 0); assert.equal(f.store.get(id).trials[1].t1_point_ms, null);
    doStage1(f, id); await f.store.settleAll();
    assert.equal(f.adapter.sent.length, 1); assert.equal(f.adapter.sent[0].message_id, 'SL-N01');
    const t = f.store.get(id).trials[1];
    assert.equal(t.message!.triggered_ms, t.times.stage1_confirmed_ms); assert.equal(t.message!.trigger_stage, 'stage1'); assert.equal(f.store.get(id).stage, 'stage2');
  } finally { await f.cleanup(); }
});

test('T2：第二步排第一的登记表第 3 格首次非空输入时发送；第 2 张表、其他格、只敲空格都不触发；跳着填也按第一次输入；只发一次', async () => {
  const f = await fixture();
  try {
    const id = f.store.create('P03').id; // SL01 = N-T2, SL02 = N-T0, SL03 = N-T1
    doPractice(f, id); act(f, id, { type: 'start' }); doStage1(f, id);
    const t = () => f.store.get(id).trials[1];
    assert.deepEqual(t().records!.map(r => r.notice), [5, 1], '复盘会在前');
    act(f, id, { type: 'field', record: 0, field: 'name', value: '第四季度项目进度复盘会' });
    act(f, id, { type: 'field', record: 0, field: 'location', value: 'A302会议室' });
    act(f, id, { type: 'field', record: 1, field: 'time', value: '09:30—11:30' });
    act(f, id, { type: 'field', record: 0, field: 'time', value: '   ' });
    await f.store.settleAll(); assert.equal(f.adapter.sent.length, 0); assert.equal(t().t2_point_ms, null);
    act(f, id, { type: 'field', record: 0, field: 'time', value: '1' }); await f.store.settleAll();
    assert.equal(f.adapter.sent.length, 1); assert.equal(t().message!.trigger_stage, 'stage2');
    assert.deepEqual(t().t2_field, { record: 1, field: 'time', notice: 5 });
    act(f, id, { type: 'field', record: 0, field: 'time', value: '' }); act(f, id, { type: 'field', record: 0, field: 'time', value: '10:00—11:00' }); await f.store.settleAll();
    assert.equal(f.adapter.sent.length, 1, '只在首次非空时触发一次');
  } finally { await f.cleanup(); }
  // 第 3 格因任务而异：SL02 为「归档截止日期时间」，SL03 为「实盘数量」；跳着先填第 3 格也触发。
  for (const [p, n, field, notice] of [['P02', 2, 'deadline', 3], ['P01', 3, 'actual', 4]] as const) {
    const g = await fixture();
    try {
      const id = g.store.create(p).id; advanceTo(g, id, n); await g.store.settleAll(); const before = g.adapter.sent.length;
      act(g, id, { type: 'start' }); doStage1(g, id); fillRecords(g, id, 'third_first'); await g.store.settleAll();
      assert.equal(g.adapter.sent.length, before + 1, `${p} SL0${n}`);
      assert.deepEqual(g.store.get(id).trials[n].t2_field, { record: 1, field, notice });
      const t2 = events(g, id, 't2_point_reached').at(-1)!;
      assert.equal(t2.payload.field, field);
    } finally { await g.cleanup(); }
  }
});

test('完整跑 P04（主动服务）：3 个任务各发 1 条 SL-A0x；理解题 → 干扰量表（help_still_needed）→ 负荷量表；结束页列出条件与仅 A 条件的访谈', async () => {
  const f = await fixture();
  try {
    const id = f.store.create('P04').id;
    doPractice(f, id);
    for (let k = 1; k <= 3; k++) {
      const v = f.store.view(id); assert.equal(v.task_label, `任务 ${k}/3`);
      doTask(f, id, 35_000); f.store.fireDue();
      const q = f.store.view(id) as Record<string, any>;
      assert.equal(q.stage, 'comprehension'); assert.equal(q.comprehension.q2.options.length, 3); assert.equal(q.comprehension.q2.correct, undefined, '不泄露正确项');
      act(f, id, { type: 'comprehension', q1: 'read_full', q2: cur(f, id).t.task.comprehension_q2!.correct });
      const iv = f.store.view(id) as Record<string, any>;
      assert.deepEqual(iv.interference.sections.flatMap((s: any) => s.items.map((i: any) => i.key)), A_KEYS);
      assert.equal(iv.interference.message_text, content.tasks[k - 1].messages!.proactive.text);
      assert.throws(() => act(f, id, { type: 'interference', values: ratings(N_KEYS) }), /干扰量表/);
      act(f, id, { type: 'interference', values: ratings(A_KEYS) }); act(f, id, { type: 'workload', values: workload() });
      f.clock.advance(20_000);
    }
    await f.store.settleAll();
    assert.deepEqual(f.adapter.sent.map(s => s.message_id), ['SL-A01', 'SL-A02', 'SL-A03']);
    const done = f.store.view(id) as Record<string, any>;
    assert.equal(done.stage, 'done');
    assert.deepEqual(done.experimenter.conditions.map((c: any) => [c.task_id, c.condition, c.delivered]), [['SL01', 'A-T0', 'triggered'], ['SL02', 'A-T1', 'triggered'], ['SL03', 'A-T2', 'triggered']]);
    assert.ok(done.experimenter.interview.sections.some((s: any) => /仅A条件/.test(s.title)));
    const exp = f.store.export(id);
    assert.equal(exp.trials.length, 4);
    for (const tr of exp.trials.slice(1)) {
      assert.equal(tr.score.all_correct, true, tr.task_id);
      assert.equal(tr.questionnaire!.interference!.help_still_needed.value, 4); assert.equal(tr.questionnaire!.interference!.timeliness.value, 'not_applicable');
      assert.equal(tr.delivery!.evidence_level, 'mock_send_accepted_no_display_evidence');
    }
  } finally { await f.cleanup(); }
});

test('理解题第1题选「没有注意到」时跳过干扰量表；P01 结束页不含仅 A 条件访谈；timeliness 与 help_still_needed 分列', async () => {
  const f = await fixture();
  try {
    const id = f.store.create('P01').id;
    doPractice(f, id);
    doTask(f, id, 35_000); doQuestionnaire(f, id, 'not_noticed'); f.clock.advance(20_000);
    for (let k = 2; k <= 3; k++) { doTask(f, id, 35_000); doQuestionnaire(f, id); f.clock.advance(20_000); }
    const exp = f.store.export(id);
    assert.equal(exp.trials[1].questionnaire!.interference!.timeliness.value, 'skipped');
    assert.equal(exp.trials[2].questionnaire!.interference!.timeliness.value, 4);
    assert.equal(exp.trials[2].questionnaire!.interference!.help_still_needed.value, 'not_applicable');
    const done = f.store.view(id) as Record<string, any>;
    assert.ok(!done.experimenter.interview.sections.some((s: any) => /仅A条件/.test(s.title)));
    assert.equal(done.experimenter.message_type, 'notification');
  } finally { await f.cleanup(); }
});

test('空格关闭：消息显示期间空格记关闭并请求眼镜收起；无消息时空格只记录；重启后不重发', async () => {
  const f = await fixture();
  try {
    const id = f.store.create('P02').id; doPractice(f, id); act(f, id, { type: 'start' });
    const idle = await f.store.space(id, { press_id: 'p0' }); assert.equal(idle.disposition, 'ignored_no_active_message');
    doStage1(f, id); await f.store.settleAll();
    assert.equal(f.store.glasses(id).active, true);
    f.clock.advance(3000);
    const r = await f.store.space(id, { press_id: 'p1', request_id: f.store.glasses(id).request_id });
    assert.equal(r.disposition, 'close_requested'); assert.equal(f.adapter.confirmed.length, 1);
    assert.equal(f.store.get(id).trials[1].message!.dismiss!.from_trigger_ms, 3000);
    assert.equal(f.store.glasses(id).active, false);
    await f.store.close();
    const again = new Sl1117Store(f.path, content, f.adapter, f.clock);
    again.fireDue(); await again.settleAll();
    assert.equal(f.adapter.sent.length, 1, '重启后不重发');
    assert.equal(again.shared.events(id).filter(e => e.event_type === 'server_restarted').length, 1);
    await again.close();
  } finally { await f.cleanup(); }
});

test('存储：同编号不能重复建会话；命令幂等；乐观锁拒绝过期修订；第一步确认后不能返回', async () => {
  const f = await fixture();
  try {
    const id = f.store.create('P05').id;
    assert.throws(() => f.store.create('P05'), /已有会话/);
    assert.throws(() => f.store.create('P09'), /不在分配表内/);
    const rev = f.store.get(id).revision;
    const a = f.store.command(id, 'same', rev, { type: 'start' }), b = f.store.command(id, 'same', rev, { type: 'start' });
    assert.deepEqual(a, b);
    assert.throws(() => f.store.command(id, 'other', rev, { type: 'start' }), /页面已过期/);
    doStage1(f, id);
    assert.throws(() => act(f, id, { type: 'sort', slot: 0, notice: 1 }), /不能返回/);
    assert.equal(f.store.get(id).config.message_type, 'proactive');
    assert.equal(f.store.get(id).material_version, 'sl-pilot-2026-11-17-r1');
  } finally { await f.cleanup(); }
});

test('进度条：三段、中间一段按任务命名；随排序/选择/填表推进；量表与完成页满格', async () => {
  const f = await fixture();
  try {
    const id = f.store.create('P01').id;
    const names = ['选出会议信息', '选出会议与培训', '选出待签字文件', '选出库存不足物资'];
    assert.deepEqual(allTasks(content).map(t => t.progress_middle), names);
    let v = f.store.view(id) as any;
    assert.deepEqual(v.progress.nodes, ['整理信息顺序', '选出会议信息', '填写登记表']);
    assert.deepEqual(progressOf(v).segments, [0, 0, 0]);
    act(f, id, { type: 'start' }); act(f, id, { type: 'sort', slot: 0, notice: 3 });
    v = f.store.view(id); assert.deepEqual(progressOf(v).segments.map(x => Math.round(x * 100)), [33, 0, 0]);
    act(f, id, { type: 'select', notice: 1, checked: true }); v = f.store.view(id); assert.equal(progressOf(v).segments[1], 1);
  } finally { await f.cleanup(); }
  const g = await fixture();
  try {
    const id = g.store.create('P06').id; doPractice(g, id);
    const v = g.store.view(id) as any; assert.deepEqual(v.progress.nodes[1], '选出会议与培训'); assert.equal(v.progress.enabled, true);
    doTask(g, id, 35_000); assert.deepEqual(progressOf(g.store.view(id) as any).segments, [1, 1, 1]);
  } finally { await g.cleanup(); }
});

test('公开视图不含标准答案、排序依据与条件', async () => {
  const f = await fixture();
  try {
    const id = f.store.create('P01').id; doPractice(f, id); act(f, id, { type: 'start' });
    const s = JSON.stringify(f.store.view(id));
    for (const leak of ['sort_value', '"answers"', 'N-T0', 'SL-N01', 'comprehension_q2', '"accept"']) assert.ok(!s.includes(leak), leak);
    assert.equal(view(f.store.get(id), content).task.notices.length, 6);
  } finally { await f.cleanup(); }
});

test('HTTP：健康检查、页面与脚本可访问；主试接口返回拉丁方；只接受本机', async () => {
  const f = await fixture();
  const server = createSl1117App(f.store).listen(0, '127.0.0.1'); await once(server, 'listening');
  try {
    const port = (server.address() as AddressInfo).port, base = `http://127.0.0.1:${port}`;
    const health = await (await fetch(`${base}/api/health`)).json() as Record<string, unknown>;
    assert.equal(health.experiment_id, 'A5-SL-1117'); assert.equal(health.material_version, 'sl-pilot-2026-11-17-r1');
    const html = await (await fetch(`${base}/admin`)).text(); assert.match(html, /SL pilot（11.17）/);
    const token = html.match(/name="pilot-token" content="([^"]+)"/)![1];
    for (const p of ['/sl1117.js', '/sl1117.css', '/progress.js']) assert.equal((await fetch(`${base}${p}`)).status, 200, p);
    const sessions = await (await fetch(`${base}/api/sessions`, { headers: { 'X-Pilot-Token': token } })).json() as Record<string, any>;
    assert.equal(sessions.participant_conditions.P03.SL01, 'N-T2'); assert.deepEqual(sessions.tasks.map((t: any) => t.id), ['SL01', 'SL02', 'SL03']);
    assert.equal((await fetch(`${base}/api/sessions`)).status, 403, '无令牌拒绝');
  } finally { server.close(); await f.cleanup(); }
});
