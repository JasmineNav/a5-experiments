import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { fork } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { Store } from '@a5/desktop/store.ts';
import { loadContent, validateContent, sortedIds, R1_LABELS } from '../src/pilot3sl/content.ts';
import type { Content } from '../src/pilot3sl/content.ts';
import { initial, transition, normalize, score, recordNotices, view } from '../src/pilot3sl/model.ts';
import type { Action } from '../src/pilot3sl/model.ts';
import { Pilot3SlStore } from '../src/pilot3sl/store.ts';
import { createPilot3SlApp } from '../src/pilot3sl/app.ts';
import { progressOf } from '../public/pilot3sl/progress.js';

const content = loadContent();
const [practice, sl01] = [content.practice, content.tasks[0]];
function fakeClock() { const c = { t: 5_000, wall: () => 1_763_190_000_000 + c.t, mono: () => c.t, advance(ms: number) { c.t += ms; } }; return c; }
async function fixture(clock = fakeClock()) {
  const dir = await mkdtemp(join(tmpdir(), 'a5-pilot3sl-'));
  const path = join(dir, 'p.sqlite');
  const f = {
    dir,
    path,
    clock,
    store: new Pilot3SlStore(path, content, clock),
    async cleanup() {
      await f.store.close().catch(() => {});
      await rm(dir, { recursive: true, force: true });
    },
  };
  return f;
}
type F = Awaited<ReturnType<typeof fixture>>;
let seq = 0;
function act(f: F, id: string, action: Action, ms = 1000) {
  f.clock.advance(ms);
  return f.store.command(id, `c${++seq}`, f.store.get(id).revision, action);
}
const ANSWERS = {
  practice: [{ name: '部门周例会', date: '11月17日', time: '15:00—15:30', location: '二楼B203会议室' }],
  SL01: [{ name: '第四季度项目进度复盘会', date: '11月18日', time: '10:00—11:00', location: 'A302会议室' }, { name: '新员工办公系统操作培训', date: '11月20日', time: '09:30—11:30', location: '二楼培训室2' }],
};
function doStage1(f: F, id: string, order: number[], selected: number[], ms = 1000) {
  order.forEach((notice, slot) => act(f, id, { type: 'sort', slot, notice }, ms));
  for (const notice of selected) act(f, id, { type: 'select', notice, checked: true }, ms);
  return act(f, id, { type: 'confirm_stage1' }, ms);
}
function doStage2(f: F, id: string, records: Record<string, string>[], ms = 1000) {
  records.forEach((r, i) => { for (const [field, value] of Object.entries(r)) act(f, id, { type: 'field', record: i, field, value }, ms); });
  return act(f, id, { type: 'submit_stage2' }, ms);
}
const rate = (v: number) => Object.fromEntries(['mental', 'integration', 'effort', 'relaxation'].map(k => [k, v]));
function runAll(f: F, id: string) {
  act(f, id, { type: 'start' }); doStage1(f, id, [3, 1, 2], [1]); doStage2(f, id, ANSWERS.practice); act(f, id, { type: 'continue' });
  act(f, id, { type: 'start' }); doStage1(f, id, [5, 2, 6, 3, 1, 4], [1, 5]); doStage2(f, id, ANSWERS.SL01); act(f, id, { type: 'continue' });
  return act(f, id, { type: 'questionnaire', values: { stage1: rate(5), stage2: { ...rate(2), relaxation: 6 } } });
}
const events = (f: F, id: string, type: string) => f.store.shared.events(id).filter(e => e.event_type === type);

test('pilot3 SL 材料：标准答案（ChRonic 2026-11-15 确认）、登记表按时间先后、情景与题面逐字、无 SH 照搬说法', async () => {
  assert.equal(content.material_version, 'sl-pilot3-2026-11-15-r2');
  assert.deepEqual(practice.answers.order, [3, 1, 2]); assert.deepEqual(practice.answers.selected, [1]);
  assert.deepEqual(sl01.answers.order, [5, 2, 6, 3, 1, 4]); assert.deepEqual(sortedIds(sl01), [5, 2, 6, 3, 1, 4]);
  assert.deepEqual(sl01.answers.selected, [1, 5]);
  assert.deepEqual(recordNotices(sl01, sl01.answers.selected), [5, 1], '复盘会（11月18日）在前，培训（11月20日）在后');
  assert.deepEqual(recordNotices(sl01, [1, 5]).map(id => sl01.answers.records[String(id)]), ANSWERS.SL01);
  assert.deepEqual(practice.answers.records['1'], ANSWERS.practice[0]);
  assert.equal(sl01.scenario, '当前时间：11月6日10:00\n你是新品体验活动筹备组的工作人员。你现在正在电脑上整理部门近期的工作信息，需要先按时间整理工作安排，再将其中的会议和培训信息登记到部门活动表中。\n另外，你原定明天15:00到一楼前台领取部门资料。');
  assert.equal(practice.scenario, '你正在电脑上整理部门的工作信息，需要完成信息排序和信息登记。');
  assert.equal(sl01.notices.length, 6); assert.equal(practice.notices.length, 3);
  const q = content.questionnaire;
  assert.deepEqual(q.items.map(i => i.name), ['心理需求', '信息整合需求', '需要付出努力', '放松感']);
  assert.deepEqual(q.anchors, ['完全没有', '很低', '较低', '中等', '较高', '很高', '极高']);
  assert.deepEqual(q.items[3].anchors, ['完全不放松', '只有一点点放松', '有些放松', '放松程度中等', '比较放松', '很放松', '极其放松']);
  assert.equal(q.items[3].text, '回想刚刚在作答的过程中，您心里有多放松？');
  assert.deepEqual(q.stages.map(s => s.key), ['stage1', 'stage2']);
  assert.deepEqual(content.progress, { enabled: true, nodes: ['整理信息顺序', '选出会议与培训', '填写登记表'] });
  const raw = await readFile(fileURLToPath(new URL('../content/pilot3sl/pilot3sl.json', import.meta.url)), 'utf8');
  assert.doesNotMatch(raw.replace(/"source": "[^"]*"/, ''), /算费用|A 方案|A方案|高负荷|心有心里|事项时间：/);
  assert.match(content.interview[0], /^刚才一个任务里，第一步整理信息顺序、选出会议和培训，和第二步照着信息填登记表，哪个让你觉得更需要思考？/);
  const tied = structuredClone(content); tied.tasks[0].notices[1].sort_value = tied.tasks[0].notices[0].sort_value;
  assert.throws(() => validateContent(tied), /并列/);
  const wrong = structuredClone(content); wrong.tasks[0].answers.order = [2, 5, 6, 3, 1, 4];
  assert.throws(() => validateContent(wrong), /标准顺序与排序依据不一致/);
  const noRecord = structuredClone(content); delete noRecord.tasks[0].answers.records['5'];
  assert.throws(() => validateContent(noRecord as Content), /登记表答案/);
});

test('pilot3 SL r2 措辞（张雨欣 2026-11-15）：被试页面「通知」改为「信息」，登记表「原始通知」改为「信息」；通知正文与标题不变', async () => {
  const raw = await readFile(fileURLToPath(new URL('../content/pilot3sl/pilot3sl.json', import.meta.url)), 'utf8');
  const r1raw = await readFile(fileURLToPath(new URL('../content/pilot3sl/archive/sl-pilot3-2026-11-15-r1.json', import.meta.url)), 'utf8');
  const r1 = loadContent(fileURLToPath(new URL('../content/pilot3sl/archive/sl-pilot3-2026-11-15-r1.json', import.meta.url)));
  // 被试可见文字里不再出现「通知」（source 是给研究人员看的来源说明，不算）。
  assert.doesNotMatch(raw.replace(/"source": "[^"]*"/, ''), /通知/);
  assert.doesNotMatch(raw, /信息信息/);
  assert.deepEqual(content.labels, { item: '信息', list_title: '信息一览', list_hint: '可查看全部 {n} 条信息内容', select_placeholder: '选择信息', origin_prefix: '信息' });
  assert.equal(sl01.stage1.select_label, '选择会议与培训信息'); assert.equal(practice.stage1.select_label, '选择会议信息');
  assert.deepEqual(sl01.stage1.instruction, ['请查看并阅读左侧6条工作信息，按照各项工作的事项时间，从早到晚在右侧排列信息编号。', '完成排序后，选出其中的会议和培训信息。', '点击“确认完成”，进入下一阶段。']);
  assert.equal(content.record_fields[3].placeholder, '填写信息中的地点');
  // 只改称呼：通知标题、正文、答案与 r1 完全相同。
  for (const [a, b] of [[content.practice, r1.practice], [content.tasks[0], r1.tasks[0]]]) { assert.deepEqual(a.notices, b.notices); assert.deepEqual(a.answers, b.answers); }
  assert.match(r1raw, /选择会议与培训通知/); assert.equal(r1.material_version, 'sl-pilot3-2026-11-15-r1');
  assert.deepEqual(r1.labels, R1_LABELS, 'r1 存档读入时补回 r1 措辞');
  const v = view(initial('x', 'P01', content, 'now'), content);
  assert.equal(v.labels.item, '信息'); assert.equal(v.labels.origin_prefix, '信息');
  // r1 建的会话在 r2 服务下继续用 r1 措辞（快照）。
  const f = await fixture();
  try {
    await f.store.close(); f.store = new Pilot3SlStore(f.path, r1, f.clock);
    const { id } = f.store.create('P09'); await f.store.close();
    f.store = new Pilot3SlStore(f.path, content, f.clock);
    act(f, id, { type: 'start' });
    assert.equal(f.store.view(id).labels.item, '通知'); assert.equal(f.store.view(id).task.stage1.select_label, '选择会议通知');
    assert.match(act(f, id, { type: 'confirm_stage1' }).rejected, /3 条通知都排进右侧/);
    assert.equal(f.store.export(id).material_version, 'sl-pilot3-2026-11-15-r1');
    const { id: fresh } = f.store.create('P10'); act(f, fresh, { type: 'start' });
    assert.match(act(f, fresh, { type: 'confirm_stage1' }).rejected, /3 条信息都排进右侧/);
  } finally { await f.store.close().catch(() => {}); await f.cleanup(); }
  const broken = structuredClone(content); broken.labels.list_hint = '可查看全部信息';
  assert.throws(() => validateContent(broken), /labels 不完整/);
});

test('pilot3 SL 评分：格式宽松（空格、全角、横线、冒号、补零、日期写法）、内容严格；逐位排序、选择、逐格登记', () => {
  assert.equal(normalize('time', ' 9:30 – 11:30 '), '09:30-11:30');
  assert.equal(normalize('time', '０９：３０～１１：３０'), '09:30-11:30');
  assert.equal(normalize('time', '10:00-11:00'), normalize('time', '10:00—11:00'));
  assert.equal(normalize('date', '11/20'), '11月20日'); assert.equal(normalize('date', '１１月２０日'), '11月20日'); assert.equal(normalize('date', '11.18'), '11月18日');
  assert.equal(normalize('location', ' A302 会议室。'), 'A302会议室');
  const s = initial('x', 'P01', content, 'now');
  const t = { ...s.trials[1], order: [5, 2, 6, 1, 3, 4], selected: [1, 6], records: [{ notice: 1, values: { name: '新员工办公系统操作培训', date: '11/20', time: '9:30-11:30', location: '二楼培训室2' } }, { notice: 6, values: { name: '公司食堂满意度调查', date: '11月19日', time: '16:00', location: '无' } }] };
  const r = score(sl01, t);
  assert.equal(r.order.exact, false); assert.equal(r.order.positions_correct, 4);
  assert.equal(r.selection.exact, false); assert.equal(r.selection.hits, 1);
  assert.equal(r.records.items[0].correct_fields, 4); assert.equal(r.records.items[1].target_notice, false); assert.equal(r.records.items[1].correct_fields, 0);
  assert.equal(r.records.total_fields, 8); assert.equal(r.records.correct_fields, 4); assert.equal(r.records.accuracy, 0.5); assert.equal(r.all_correct, false);
  assert.deepEqual(r.records.items.map(x => x.expected_notice_in_position), [5, 1]);
  const exact = score(sl01, { ...t, order: [5, 2, 6, 3, 1, 4], selected: [1, 5], records: [5, 1].map((notice, i) => ({ notice, values: ANSWERS.SL01[i] })) });
  assert.equal(exact.all_correct, true);
  const shortName = score(sl01, { ...t, order: [5, 2, 6, 3, 1, 4], selected: [1, 5], records: [5, 1].map((notice, i) => ({ notice, values: { ...ANSWERS.SL01[i], name: '项目进度复盘会' } })) });
  assert.equal(shortName.records.correct_fields, 6, '名称写简称不算对（内容严格），原始输入照存');
  assert.equal(shortName.records.items[0].fields.name.value, '项目进度复盘会');
});

test('pilot3 SL 门槛：排满不重复且选够才可确认；确认后不能返回；登记表填全才可提交；量表 2×4 题必答 1—7', async () => {
  const f = await fixture();
  try {
    const { id } = f.store.create('P01');
    assert.throws(() => act(f, id, { type: 'sort', slot: 0, notice: 3 }), /不能进行此操作/);
    act(f, id, { type: 'start' });
    act(f, id, { type: 'sort', slot: 0, notice: 3 }); act(f, id, { type: 'sort', slot: 1, notice: 3 });
    let v = act(f, id, { type: 'confirm_stage1' });
    assert.match(v.rejected, /3 条信息都排进右侧（已排 2 条）/); assert.equal(v.stage, 'stage1');
    act(f, id, { type: 'sort', slot: 2, notice: 2 });
    assert.match(act(f, id, { type: 'confirm_stage1' }).rejected, /只能排一次/);
    act(f, id, { type: 'sort', slot: 1, notice: 1 });
    assert.match(act(f, id, { type: 'confirm_stage1' }).rejected, /选出 1 条信息（已选 0 条）/);
    act(f, id, { type: 'select', notice: 2, checked: true }); act(f, id, { type: 'select', notice: 1, checked: true });
    assert.deepEqual(f.store.get(id).trials[0].selected, [1], '只选 1 条时为单选，选新的替换旧的');
    assert.throws(() => act(f, id, { type: 'sort', slot: 9, notice: 1 }), /排序位置无效/);
    assert.throws(() => act(f, id, { type: 'sort', slot: 0, notice: 7 }), /信息编号无效/);
    v = act(f, id, { type: 'confirm_stage1' });
    assert.equal(v.rejected, null); assert.equal(v.stage, 'stage2'); assert.deepEqual(v.records!.map((r: { notice: number }) => r.notice), [1]);
    assert.equal(events(f, id, 'stage1_confirm_rejected').length, 3);
    assert.throws(() => act(f, id, { type: 'sort', slot: 0, notice: 1 }), /不能返回修改/);
    assert.throws(() => act(f, id, { type: 'select', notice: 2, checked: true }), /不能返回修改/);
    act(f, id, { type: 'field', record: 0, field: 'name', value: '部门周例会' });
    assert.throws(() => act(f, id, { type: 'field', record: 1, field: 'name', value: 'x' }), /输入无效/);
    assert.throws(() => act(f, id, { type: 'field', record: 0, field: 'phone', value: 'x' }), /输入无效/);
    act(f, id, { type: 'field', record: 0, field: 'date', value: '   ' });
    assert.match(act(f, id, { type: 'submit_stage2' }).rejected, /每一格都填写完整/);
    doStage2(f, id, ANSWERS.practice);
    assert.equal(f.store.get(id).stage, 'submitted');
    act(f, id, { type: 'continue' });
    assert.equal(f.store.get(id).stage, 'scenario', '练习后不填问卷，直接进入 SL01 情景');
    act(f, id, { type: 'start' }); doStage1(f, id, [5, 2, 6, 3, 1, 4], [1, 5]); doStage2(f, id, ANSWERS.SL01); act(f, id, { type: 'continue' });
    assert.equal(f.store.get(id).stage, 'questionnaire');
    assert.throws(() => act(f, id, { type: 'questionnaire', values: { stage1: rate(4) } }), /两个阶段各完成全部 4 题/);
    assert.throws(() => act(f, id, { type: 'questionnaire', values: { stage1: rate(4), stage2: { ...rate(4), effort: 8 } } }), /1—7/);
    assert.throws(() => act(f, id, { type: 'questionnaire', values: { stage1: rate(4), stage2: { ...rate(4), effort: 0 } } }), /1—7/);
    act(f, id, { type: 'questionnaire', values: { stage1: rate(4), stage2: rate(3) } });
    assert.equal(f.store.get(id).stage, 'done');
    assert.throws(() => act(f, id, { type: 'continue' }), /已全部完成/);
    assert.throws(() => f.store.create('P01'), /已有会话/);
    assert.throws(() => f.store.create('P 01'), /被试编号只能用/);
  } finally { await f.cleanup(); }
});

test('pilot3 SL 候选时刻：T0=排序区第一次放满 3 项；T1=确认完成；T2=第 2 张登记表第一次非空；只记录不发消息', async () => {
  const f = await fixture();
  try {
    const { id } = f.store.create('P02');
    act(f, id, { type: 'start' }); doStage1(f, id, [3, 1, 2], [1]); doStage2(f, id, ANSWERS.practice); act(f, id, { type: 'continue' });
    act(f, id, { type: 'start' }, 4000);
    const start = f.store.get(id).trials[1].times.stage1_started_ms!;
    act(f, id, { type: 'sort', slot: 0, notice: 5 }, 10_000);
    act(f, id, { type: 'sort', slot: 1, notice: 2 }, 10_000);
    act(f, id, { type: 'sort', slot: 1, notice: null }, 1000); // 撤掉一项
    act(f, id, { type: 'sort', slot: 1, notice: 2 }, 1000);
    assert.equal(f.store.get(id).trials[1].candidates.T0, null, '只放了 2 项时没有 T0');
    act(f, id, { type: 'sort', slot: 3, notice: 3 }, 5000); // 第 3 项（放在第 4 格也算）
    const T0 = f.store.get(id).trials[1].candidates.T0!;
    assert.deepEqual(T0, { elapsed_ms: start + 27_000, filled_count: 3, slot: 3, notice: 3 });
    act(f, id, { type: 'sort', slot: 3, notice: null }); act(f, id, { type: 'sort', slot: 2, notice: 6 }); act(f, id, { type: 'sort', slot: 3, notice: 3 });
    assert.deepEqual(f.store.get(id).trials[1].candidates.T0, T0, '之后清空再放不重新计算');
    for (const [slot, notice] of [[4, 1], [5, 4]] as const) act(f, id, { type: 'sort', slot, notice });
    act(f, id, { type: 'select', notice: 1, checked: true }); act(f, id, { type: 'select', notice: 5, checked: true });
    act(f, id, { type: 'confirm_stage1' }, 2000);
    const s1 = f.store.get(id).trials[1];
    assert.deepEqual(s1.candidates.T1, { elapsed_ms: s1.times.stage1_confirmed_ms });
    assert.deepEqual(s1.records!.map(r => r.notice), [5, 1]);
    for (const [field, value] of Object.entries(ANSWERS.SL01[0])) act(f, id, { type: 'field', record: 0, field, value });
    assert.equal(f.store.get(id).trials[1].candidates.T2, null, '第 1 张表不触发 T2');
    act(f, id, { type: 'field', record: 1, field: 'date', value: ' ' }, 3000);
    assert.equal(f.store.get(id).trials[1].candidates.T2, null, '只有空格不算开始');
    act(f, id, { type: 'field', record: 1, field: 'date', value: '1' }, 1500);
    const T2 = f.store.get(id).trials[1].candidates.T2!;
    assert.equal(T2.record, 2); assert.equal(T2.field, 'date'); assert.equal(T2.elapsed_ms, f.store.get(id).elapsed_ms);
    assert.deepEqual(events(f, id, 'candidate_T0').map(e => e.stage_id), ['practice', 'SL01']);
    assert.deepEqual(events(f, id, 'candidate_T2').map(e => e.stage_id), ['SL01'], '练习只有 1 张表，没有 T2');
    assert.ok(['candidate_T0', 'candidate_T1', 'candidate_T2'].flatMap(t => events(f, id, t)).every(e => e.payload.message_sent === false));
    const e = f.store.export(id);
    assert.equal(e.trials[0].candidate_moments.T2, null); assert.match(e.trials[0].candidate_moments.T2_not_applicable!, /只有 1 张登记表/);
    assert.equal(e.messages_sent, 0); assert.equal(e.glasses, 'not_connected');
  } finally { await f.cleanup(); }
});

test('pilot3 SL 导出：两阶段用时与总用时、候选时刻、正确率、两阶段分别的负荷分、事件与状态历史；被试视图不含答案', async () => {
  const f = await fixture();
  try {
    const { id } = f.store.create('P03');
    const v0 = f.store.view(id);
    assert.doesNotMatch(JSON.stringify(v0), /sort_value|"answers"|11-20 09:30/);
    runAll(f, id);
    const e = f.store.export(id);
    assert.equal(e.experiment, 'A5-SL-pilot3'); assert.equal(e.material_version, 'sl-pilot3-2026-11-15-r2'); assert.equal(e.participant, 'P03');
    const [p, t] = e.trials;
    assert.equal(p.practice, true); assert.equal(p.questionnaire, null);
    assert.equal(t.task_id, 'SL01'); assert.equal(t.score.all_correct, true); assert.equal(t.score.records.accuracy, 1);
    // runAll 每步 1 秒：第一阶段 6 次排序 + 2 次选择 + 确认 = 9 秒；第二阶段 8 格 + 提交 = 9 秒。
    assert.equal(t.durations.stage1_ms, 9000); assert.equal(t.durations.stage2_ms, 9000); assert.equal(t.durations.task_ms, 18000);
    assert.equal(t.durations.questionnaire_ms, 1000);
    assert.deepEqual(t.questionnaire, { stage1: rate(5), stage2: { ...rate(2), relaxation: 6 } });
    assert.ok(t.candidate_moments.T0 && t.candidate_moments.T1 && t.candidate_moments.T2);
    assert.ok(t.candidate_moments.T0.elapsed_ms < t.candidate_moments.T1.elapsed_ms && t.candidate_moments.T1.elapsed_ms < t.candidate_moments.T2.elapsed_ms);
    assert.equal(e.questionnaire_items.find(i => i.key === 'relaxation')!.direction, 'higher_is_more_relaxed');
    assert.equal(e.questionnaire_items.find(i => i.key === 'mental')!.direction, 'higher_is_more_load');
    assert.ok(e.events.some(x => x.type === 'session_completed'));
    assert.ok(e.events.every(x => x.data_kind === 'pilot3-sl' || x.data_kind === 'pilot3-sl-practice'));
    assert.ok(e.state_history.length > 10);
    const done = f.store.view(id);
    assert.equal(done.stage, 'done'); assert.equal(done.interview!.length, 2);
  } finally { await f.cleanup(); }
});

test('pilot3 SL 进度条：三段随操作推进（排序、选择、登记表逐格），提交后满格', () => {
  let s = initial('x', 'P01', content, 'now');
  const v = () => view(s, content);
  assert.deepEqual(progressOf(v()).segments, [0, 0, 0]);
  const step = (a: Action) => { s = transition(s, a, 0, content).state; };
  step({ type: 'start' });
  step({ type: 'sort', slot: 0, notice: 3 });
  assert.deepEqual(progressOf(v()).segments.map(x => Math.round(x * 100)), [33, 0, 0]);
  step({ type: 'sort', slot: 1, notice: 1 }); step({ type: 'sort', slot: 2, notice: 2 }); step({ type: 'select', notice: 1, checked: true });
  assert.deepEqual(progressOf(v()).segments, [1, 1, 0]);
  step({ type: 'confirm_stage1' }); step({ type: 'field', record: 0, field: 'name', value: 'a' });
  assert.deepEqual(progressOf(v()).segments, [1, 1, 0.25]);
  for (const k of ['date', 'time', 'location']) step({ type: 'field', record: 0, field: k, value: 'a' });
  step({ type: 'submit_stage2' });
  assert.equal(progressOf(v()).value, 100);
});

test('pilot3 SL 存储：命令幂等、修订号防多窗口、重启续计时（停机不计）、删除恢复；拒绝混用其他实验数据库', async () => {
  const f = await fixture();
  try {
    const { id } = f.store.create('P04');
    const r1 = f.store.command(id, 'same', 0, { type: 'start' });
    assert.deepEqual(f.store.command(id, 'same', 0, { type: 'start' }), r1);
    assert.throws(() => f.store.command(id, 'same', 0, { type: 'confirm_stage1' }), /已用于不同操作/);
    assert.throws(() => f.store.command(id, 'other', 0, { type: 'sort', slot: 0, notice: 1 }), /页面已过期/);
    act(f, id, { type: 'sort', slot: 0, notice: 3 }, 2000);
    const before = f.store.get(id).elapsed_ms;
    await f.store.close();
    f.clock.advance(600_000); // 停机 10 分钟
    f.store = new Pilot3SlStore(f.path, content, f.clock);
    assert.equal(events(f, id, 'server_restarted').length, 1);
    act(f, id, { type: 'sort', slot: 1, notice: 1 }, 1000);
    assert.equal(f.store.get(id).elapsed_ms, before + 1000, '停机时间不计入');
    f.store.delete(id); assert.throws(() => f.store.view(id), /已删除/);
    const { id: again } = f.store.create('P04'); assert.throws(() => f.store.restore(id), /另一条未删除记录/);
    f.store.delete(again); f.store.restore(id); assert.equal(f.store.view(id).stage, 'stage1');
    await f.store.close();
    const raw = new Store(join(f.dir, 'other.sqlite'));
    raw.create({ id: 'x', token_hash: '', state: { schema_version: 3, experiment: 'A5-SH-pilot3' } as never, snapshot: {} as never }); raw.close();
    assert.throws(() => new Pilot3SlStore(join(f.dir, 'other.sqlite'), content, f.clock), /非 pilot3 SL 会话/);
  } finally { await f.cleanup(); }
});

test('pilot3 SL 隔离：正式 SL 入口、端口与材料不变；本入口独立端口 5177 与数据目录', async () => {
  const pkg = JSON.parse(await readFile(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'));
  assert.deepEqual(pkg.a5.launcher, { entry: 'src/server.ts', port: 5174, health_path: '/api/health', admin_path: '/admin' });
  assert.equal(pkg.scripts.test, 'node --test tests/*.test.ts'); assert.equal(pkg.scripts['start:pilot3sl'], 'node src/pilot3sl/server.ts');
  const server = await readFile(fileURLToPath(new URL('../src/pilot3sl/server.ts', import.meta.url)), 'utf8');
  assert.match(server, /PORT \?\? 5177/); assert.match(server, /runtime\/pilot3-sl-1115/);
  assert.doesNotMatch(server + await readFile(fileURLToPath(new URL('../src/pilot3sl/store.ts', import.meta.url)), 'utf8'), /@a5\/glasses/, '不引用眼镜包');
  const tasks = JSON.parse(await readFile(fileURLToPath(new URL('../content/tasks.json', import.meta.url)), 'utf8'));
  assert.ok(!JSON.stringify(tasks).includes('新员工办公系统操作培训'), '正式 SL 材料未混入本 pilot 内容');
});

async function freePort() {
  const server = createServer(); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const port = (server.address() as { port: number }).port; server.close(); await once(server, 'close'); return port;
}
const json = async (r: Response | Promise<Response>): Promise<any> => (await r).json();
test('pilot3 SL HTTP：令牌、建会话、命令、导出、静态文件；实际进程可启动并经 IPC 退出', async () => {
  const f = await fixture();
  const server = createPilot3SlApp(f.store); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    const html = await (await fetch(`${base}/admin`)).text();
    const token = html.match(/content="([a-f0-9]{64})"/)![1];
    const h = { 'X-Pilot-Token': token, 'Content-Type': 'application/json' };
    assert.equal((await fetch(`${base}/api/sessions`)).status, 403);
    const created = await json(fetch(`${base}/api/sessions`, { method: 'POST', headers: h, body: JSON.stringify({ participant: 'P05' }) }));
    assert.equal(created.stage, 'scenario'); assert.equal(created.progress.enabled, true);
    const next = await json(fetch(`${base}/api/sessions/${created.id}/command`, { method: 'POST', headers: h, body: JSON.stringify({ command_id: 'a1', revision: created.revision, action: { type: 'start' } }) }));
    assert.equal(next.stage, 'stage1');
    const list = await json(fetch(`${base}/api/sessions`, { headers: h }));
    assert.equal(list.sessions[0].participant, 'P05'); assert.equal(list.material_version, 'sl-pilot3-2026-11-15-r2');
    const exp = await json(fetch(`${base}/api/sessions/${created.id}/export`, { headers: h }));
    assert.equal(exp.experiment, 'A5-SL-pilot3');
    for (const file of ['pilot3sl.js', 'progress.js', 'pilot3sl.css']) assert.equal((await fetch(`${base}/${file}`)).status, 200, file);
  } finally { server.close(); await f.cleanup(); }
  const dir = await mkdtemp(join(tmpdir(), 'a5-pilot3sl-run-')); const port = await freePort();
  try {
    const child = fork(fileURLToPath(new URL('../src/pilot3sl/server.ts', import.meta.url)), [], { env: { ...process.env, PORT: String(port), A5_PILOT3_SL_RUNTIME_DIR: dir }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    let out = ''; child.stdout!.on('data', d => { out += d; });
    for (let i = 0; i < 50 && !out.includes('pilot 3'); i++) await new Promise(r => setTimeout(r, 100));
    const health = await json(fetch(`http://127.0.0.1:${port}/api/health`));
    assert.deepEqual([health.ok, health.experiment_id, health.glasses], [true, 'A5-SL-pilot3', 'not_connected']);
    child.send({ type: 'a5:shutdown' }); const [code] = await once(child, 'exit'); assert.equal(code, 0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
