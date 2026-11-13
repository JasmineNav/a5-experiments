import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { fork } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { MockGlassesAdapter } from '@a5/glasses/adapters/mock-glasses.ts';
import { displayPayload, baseDisplayMode, SharedGlassesAdapter } from '@a5/glasses/adapters/shared-glasses.ts';
import type { GlassesReceipt, GlassesRequest, GlassesEvent, GlassesStatus } from '@a5/glasses/contracts.ts';
import { Store } from '@a5/desktop/store.ts';
import { loadContent, validateContent, interferenceItems } from '../src/pilot3/content.ts';
import type { Content } from '../src/pilot3/content.ts';
import { assignment, taskSequence, standard, initial, transition, view, FIELDS } from '../src/pilot3/model.ts';
import type { State, Action } from '../src/pilot3/model.ts';
import { Pilot3Store, evidenceLevel } from '../src/pilot3/store.ts';
import type { Pilot3Message } from '../src/pilot3/store.ts';
import { createPilot3App } from '../src/pilot3/app.ts';
import { PRACTICE, initial as initial1108, configuration as configuration1108 } from '../src/pilot1108/model.ts';

const content = loadContent();
/** 可控单调时钟：测试里手动推进，验证 T0 用单调时钟而非墙钟。 */
function fakeClock() { const c = { t: 1_000_000, wall: () => 1_762_900_000_000 + c.t, mono: () => c.t, advance(ms: number) { c.t += ms; } }; return c; }
class CountingMock extends MockGlassesAdapter {
  sent: GlassesRequest[] = []; confirmed: string[] = [];
  override send(request: GlassesRequest) { this.sent.push(request); return super.send(request); }
  override async confirm(request?: { request_id: string }) { if (request) this.confirmed.push(request.request_id); }
}
async function fixture(adapter = new CountingMock(), clock = fakeClock()) {
  const dir = await mkdtemp(join(tmpdir(), 'a5-pilot3-'));
  const store = new Pilot3Store(join(dir, 'pilot3.sqlite'), content, adapter, clock);
  return { dir, store, adapter, clock, async cleanup() { await store.close().catch(() => {}); await rm(dir, { recursive: true, force: true }); } };
}
type F = Awaited<ReturnType<typeof fixture>>;
let commandSeq = 0;
function act(f: F, id: string, action: Action, ms = 100) {
  f.clock.advance(ms);
  return f.store.command(id, `c${++commandSeq}`, f.store.get(id).revision, action);
}
function fill(f: F, id: string, answers?: Record<string, string>) {
  const s = f.store.get(id); const a = answers ?? standard(s.trials[s.index].task);
  for (const field of FIELDS) act(f, id, { type: 'input', field, value: a[field] });
}
/** 练习：要求 → 计算 → 誊写 → 已提交 → 继续，进入 SH01 情景页。 */
function doPractice(f: F, id: string) {
  act(f, id, { type: 'compute' }); fill(f, id); act(f, id, { type: 'next' }); fill(f, id); act(f, id, { type: 'next' }); act(f, id, { type: 'continue' });
  assert.equal(f.store.get(id).stage, 'scenario');
}
/** 正式任务主体：情景 → 要求 → 计算 → 2 秒过渡 → 誊写 → 已提交 → 继续进入理解题。 */
function doMainTask(f: F, id: string, computeMs = 30000) {
  act(f, id, { type: 'requirements' }); act(f, id, { type: 'compute' });
  f.clock.advance(computeMs); fill(f, id); act(f, id, { type: 'next' });
  f.clock.advance(2000); act(f, id, { type: 'transcribe' }); fill(f, id); act(f, id, { type: 'next' }); act(f, id, { type: 'continue' });
  assert.equal(f.store.get(id).stage, 'comprehension');
}
const NOTIFICATION_KEYS = ['disrupt_thinking', 'distract_attention', 'interrupt_progress', 'usefulness', 'timing_appropriateness', 'timeliness'];
const PROACTIVE_KEYS = [...NOTIFICATION_KEYS.slice(0, 5), 'help_still_needed'];
const interferenceAll = (v = 4, keys = NOTIFICATION_KEYS) => Object.fromEntries(keys.map(k => [k, v]));
const workloadAll = (v = 3) => Object.fromEntries(['mental', 'physical', 'temporal', 'performance', 'effort', 'frustration'].map(k => [k, v]));
function doQuestionnaire(f: F, id: string, q1 = 'read_full') {
  const s = f.store.get(id); const q2 = s.trials[s.index].task.comprehension_q2!.correct;
  act(f, id, { type: 'comprehension', q1, q2 });
  if (q1 !== 'not_noticed') act(f, id, { type: 'interference', values: interferenceAll(4, s.trials[s.index].task.message_type === 'proactive' ? PROACTIVE_KEYS : NOTIFICATION_KEYS) });
  act(f, id, { type: 'workload', values: workloadAll() });
}
const events = (f: F, id: string, type: string) => f.store.shared.events(id).filter(e => e.event_type === type);
const flush = (f: F) => f.store.settleAll();

test('pilot3 分配表：P01—P06 × SH01—SH03 与 03 号文件第 4 节逐格一致，每人每时机恰好 1 次', () => {
  const expected = {
    P01: ['T0', 'T1', 'T2'], P02: ['T1', 'T2', 'T0'], P03: ['T2', 'T0', 'T1'],
    P04: ['T0', 'T1', 'T2'], P05: ['T1', 'T2', 'T0'], P06: ['T2', 'T0', 'T1'],
  };
  assert.deepEqual(Object.keys(content.assignments), Object.keys(expected));
  for (const [p, row] of Object.entries(expected)) {
    const a = assignment(content, p);
    assert.deepEqual([a.SH01, a.SH02, a.SH03], row, p);
    assert.deepEqual([...Object.values(a)].sort(), ['T0', 'T1', 'T2'], `${p} 每个时机恰好一次`);
  }
  for (const task of ['SH01', 'SH02', 'SH03']) for (const timing of ['T0', 'T1', 'T2'])
    assert.equal(Object.values(content.assignments).filter(r => r[task] === timing).length, 2, `${task} ${timing} 在 6 人中出现 2 次`);
});

test('pilot3 分配：P06 以外的编号创建会话明确报错，不按循环套用', async () => {
  for (const p of ['P07', 'P00', 'p01', 'P1', 'X01']) assert.throws(() => assignment(content, p), /不在分配表内/);
  const f = await fixture();
  try {
    assert.throws(() => f.store.create('P07'), /不在分配表内/);
    assert.equal(f.store.list().length, 0);
    const v = f.store.create('P03');
    assert.deepEqual(f.store.get(v.id).config.assignment, { SH01: 'T2', SH02: 'T0', SH03: 'T1' });
    assert.throws(() => f.store.create('P03'), /已有会话/);
    assert.deepEqual(f.store.list()[0].assignment, { SH01: 'T2', SH02: 'T0', SH03: 'T1' }, '主试首页能看出每个任务的时机');
  } finally { await f.cleanup(); }
});

test('pilot3 材料：练习 + SH01—SH03 总费用与合格集与 03 号文件第 3 节核算表一致；顺序固定', () => {
  const tasks = taskSequence(content);
  assert.deepEqual(tasks.map(t => t.id), ['practice', 'SH01', 'SH02', 'SH03']);
  assert.deepEqual(tasks.map(standard), [
    { qualified: 'A、D', A: '1.50', B: '2.10', C: '1.70', D: '1.90' },
    { qualified: 'B、D', A: '17.04', B: '16.97', C: '16.99', D: '16.95' },
    { qualified: 'A、D', A: '8.96', B: '9.08', C: '8.90', D: '8.91' },
    { qualified: 'B、C', A: '17.12', B: '16.98', C: '16.93', D: '16.88' },
  ]);
  // 练习沿用 pilot1108 现行练习：数值、条件、界面开关一致。
  const practice = tasks[0];
  assert.deepEqual(practice.rows, PRACTICE.rows);
  assert.deepEqual(practice.requirements, PRACTICE.requirements);
  for (const key of ['maxCost', 'maxDays', 'minPeople', 'presentation', 'scratchpad', 'taskProgress', 'taskHeader', 'submissionPage', 'confirmationTitle'] as const) assert.deepEqual(practice[key], PRACTICE[key], key);
  assert.equal(practice.message, undefined); assert.equal(practice.transcriptionDelayMs, undefined); assert.equal(practice.scenarioPage, undefined);
  // 三个正式任务统一同一套界面与进度规则。
  for (const t of tasks.slice(1)) {
    assert.equal(t.taskProgress, 'substeps-v2'); assert.equal(t.transcriptionDelayMs, 2000); assert.equal(t.scenarioPage, true);
    assert.equal(t.submissionPage, true); assert.equal(t.completionFeedback, false); assert.equal(t.scratchpad, true); assert.equal(t.presentation, 'cards');
  }
});

test('pilot3 材料文字（r3）：通知/主动服务信息、情景微调、SH03 每月维护费、无「您的姓名」、理解题跟信息走、6+6 量表与锚点逐字', async () => {
  const [sh01, sh02, sh03] = content.tasks;
  assert.equal(content.material_version, 'sh-pilot3-2026-11-13-r3');
  const msg = (type: string) => content.tasks.map(t => [t.messages[type].id, t.messages[type].text]);
  assert.deepEqual(msg('notification'), [
    ['N01', '线上方案评审会，调整为13:30开始。'], ['N02', '请前往二楼服务台领取工作清单的配套材料。'], ['N03', '项目沟通会，调整到B201会议室举行。']]);
  // 张雨欣 2026-11-13 消息逐字，与她表格「正文（修改后）」列一致。
  assert.deepEqual(msg('proactive'), [
    ['A01', '四套方案的比较内容，可以帮你整理成评审汇报提纲。'], ['A02', '场地布置方案的执行事项，可以帮你整理进工作清单。'], ['A03', '设备租赁方案的主要差异，可以帮你整理成汇报表。']]);
  assert.deepEqual(content.participant_message_type, { P01: 'notification', P02: 'notification', P03: 'notification', P04: 'proactive', P05: 'proactive', P06: 'proactive' });
  assert.deepEqual(content.tasks.map(t => t.requirements.context), [
    '现在的时间是11月6日10:00。你正在筛选活动方案。今天还需要参加14:00的线上评审会。',
    '现在的时间是11月10日14:00。你正在安排场地准备工作。今天还要提交工作清单和配套材料。',
    '现在的时间是11月13日15:30。你正在为体验设备筛选租赁方案。今天16:00有项目沟通会，需要说明设备租赁安排。']);
  assert.match(sh03.requirements.premise, /每月都要收一次维护费/);
  const raw = await readFile(fileURLToPath(new URL('../content/pilot3/pilot3.json', import.meta.url)), 'utf8');
  assert.doesNotMatch(raw.replace(/"source": "[^"]*"/, ''), /每天都要收|打印机坏了/);
  assert.doesNotMatch(raw, /您的姓名/);
  const q2 = (type: string) => content.tasks.map(t => t.messages[type].comprehension_q2);
  assert.equal(sh01.messages.notification.comprehension_q2.correct, 'B');
  assert.deepEqual(sh02.messages.notification.comprehension_q2.options.map(o => o.text), ['二楼服务台', '办公室', '不记得或不确定']);
  assert.deepEqual(sh03.messages.notification.comprehension_q2.options.map(o => o.text), ['B201 会议室', 'A201 会议室', '不记得或不确定']);
  assert.match(sh02.messages.notification.comprehension_q2.origin, /自拟.*确认采用/); assert.match(sh03.messages.notification.comprehension_q2.origin, /自拟.*确认采用/);
  // ChRonic 2026-11-13 确认的 SH02/SH03 情景逐字（无「打印机坏了」「提前5分钟发送会议资料」）。
  assert.equal(sh02.requirements.context, '现在的时间是11月10日14:00。你正在安排场地准备工作。今天还要提交工作清单和配套材料。');
  assert.equal(sh03.requirements.context, '现在的时间是11月13日15:30。你正在为体验设备筛选租赁方案。今天16:00有项目沟通会，需要说明设备租赁安排。');
  assert.doesNotMatch(raw.replace(/"source": "[^"]*"/, ''), /提前5分钟/);
  // 主动服务信息的第2题问的是信息本身，正确项须出现在信息原文里；自拟、ChRonic 2026-11-13 确认采用。
  for (const [i, q] of q2('proactive').entries()) {
    assert.ok(content.tasks[i].messages.proactive.text.includes(q.options.find(o => o.key === q.correct)!.text), `${q.question} 正确项在信息原文中`);
    assert.match(q.origin, /自拟.*ChRonic 2026-11-13 确认采用/);
  }
  for (const type of ['notification', 'proactive']) assert.ok(new Set(q2(type).map(q => q.correct)).size > 1, '正确项不全在同一字母');
  const q = content.questionnaire;
  assert.equal(q.comprehension.q1.options[0].text, '没有注意到任何消息提示');
  const interference = q.interference.sections.flatMap(s => s.items.map(i => i.text));
  assert.equal(interference.length, 6);
  assert.equal(interference[5], '信息及时性：刚才收到这条信息时，我仍有足够时间根据它调整后续的工作安排');
  // 5.2 第6题按组：通知组保持原题；主动服务组换为 ChRonic 2026-11-13 确认的新题，用新 key，前 5 题两组相同。
  const notif = interferenceItems(content, 'notification'), pro = interferenceItems(content, 'proactive');
  assert.deepEqual(notif.map(i => i.key), NOTIFICATION_KEYS); assert.deepEqual(pro.map(i => i.key), PROACTIVE_KEYS);
  assert.equal(notif[5].text, '信息及时性：刚才收到这条信息时，我仍有足够时间根据它调整后续的工作安排');
  assert.equal(pro[5].text, '我认为收到这条服务建议时，我仍然需要这项帮助。');
  assert.deepEqual(pro.slice(0, 5), notif.slice(0, 5));
  const badVariant = structuredClone(content); badVariant.questionnaire.interference.variants!.proactive.replace.timeliness.key = 'usefulness';
  assert.throws(() => validateContent(badVariant), /独立 key/);
  assert.deepEqual(q.interference.anchors, ['强烈不同意', '不同意', '部分不同意', '中立', '部分同意', '同意', '强烈同意']);
  assert.deepEqual(q.workload.anchors, ['完全没有', '很低', '较低', '中立', '较高', '很高', '极高']);
  assert.equal(q.workload.items.length, 6);
  assert.equal(content.presentation.duration_ms, 15000); assert.equal(content.presentation.display_mode, 'tone_timed_confirmable');
  assert.throws(() => validateContent({ ...content, assignments: { P01: { SH01: 'T0', SH02: 'T1' } } } as Content), /覆盖全部任务/);
  assert.throws(() => validateContent({ ...content, participant_message_type: { ...content.participant_message_type, P06: 'other' } }), /P06 必须指定有效的信息类型/);
  const noA02 = structuredClone(content); delete (noA02.tasks[1].messages as Record<string, unknown>).proactive;
  assert.throws(() => validateContent(noA02), /SH02 缺少主动服务信息/);
});

test('pilot3 r3 信息分组：P01—P03 收 N01—N03，P04—P06 收 A01—A03；时机表不变；理解题与 5.2 原文随信息', async () => {
  for (const [participant, ids, type] of [['P01', ['N01', 'N02', 'N03'], 'notification'], ['P03', ['N01', 'N02', 'N03'], 'notification'],
    ['P04', ['A01', 'A02', 'A03'], 'proactive'], ['P06', ['A01', 'A02', 'A03'], 'proactive']] as const) {
    const s = initial('x', participant, content, { source: 'mock', device_id: null }, 'now');
    assert.equal(s.material_version, 'sh-pilot3-2026-11-13-r3');
    assert.equal(s.config.message_type, type);
    assert.deepEqual(s.trials.slice(1).map(t => t.message!.message_id), ids, participant);
    assert.deepEqual(s.trials.slice(1).map(t => t.task.comprehension_q2!.question), content.tasks.map(t => t.messages[type].comprehension_q2.question));
  }
  const f = await fixture();
  try {
    const { id } = f.store.create('P04'); doPractice(f, id); doMainTask(f, id); // SH01 T0（计算 30 秒，未到 60 秒）
    const { id: id1 } = f.store.create('P01'); doPractice(f, id1); doMainTask(f, id1, 61_000); f.store.fireDue();
    await flush(f);
    const v = f.store.view(id) as Record<string, any>;
    assert.equal(v.task.message_type, undefined, '被试视图不出现信息类型');
    assert.equal(v.comprehension.q2.question, '眼镜信息说可以帮你把方案的比较内容整理成什么？');
    assert.doesNotMatch(JSON.stringify(f.store.view(id)), /"correct"/);
    act(f, id, { type: 'comprehension', q1: 'read_full', q2: 'A' });
    const iv = f.store.view(id).interference!;
    assert.equal(iv.message_text, '四套方案的比较内容，可以帮你整理成评审汇报提纲。');
    assert.deepEqual(iv.sections.flatMap(x => x.items.map(i => i.key)), PROACTIVE_KEYS);
    assert.equal(iv.sections[1].items[2].text, '我认为收到这条服务建议时，我仍然需要这项帮助。');
    assert.throws(() => act(f, id, { type: 'interference', values: interferenceAll(5) }), /6 题/, '主动服务组不接受原第6题 key');
    act(f, id, { type: 'interference', values: { ...interferenceAll(5, PROACTIVE_KEYS), help_still_needed: 6 } });
    act(f, id1, { type: 'comprehension', q1: 'read_full', q2: 'B' });
    assert.deepEqual(f.store.view(id1).interference!.sections.flatMap(x => x.items.map(i => i.key)), NOTIFICATION_KEYS);
    act(f, id1, { type: 'interference', values: interferenceAll(3) });
    assert.deepEqual(Object.keys(f.store.export(id1).trials[1].questionnaire!.interference!), NOTIFICATION_KEYS);
    const e = f.store.export(id);
    assert.deepEqual(Object.keys(e.trials[1].questionnaire!.interference!), PROACTIVE_KEYS);
    assert.deepEqual(e.trials[1].questionnaire!.interference!.help_still_needed, { value: 6 });
    assert.equal(e.message_type, 'proactive');
    assert.equal(e.trials[1].message_type, 'proactive'); assert.equal(e.trials[0].message_type, null);
    assert.equal(e.trials[1].message!.message_id, 'A01'); assert.equal(e.trials[1].message!.request_id, `p3-${id}-SH01-A01`);
    assert.deepEqual(e.trials[1].questionnaire!.comprehension, { q1: 'read_full', q2: 'A', q2_correct_key: 'A', q2_correct: true, q2_unsure: false });
    assert.equal(f.store.list().find(x => x.id === id)!.message_type, 'proactive');
    assert.equal(f.store.list().find(x => x.id === id1)!.message_type, 'notification');
  } finally { await f.cleanup(); }
});

test('pilot3 r2 兼容：r2 存档可载入；r2 主动服务组会话升级后仍用原第6题（timeliness），新会话用 help_still_needed', async () => {
  const r2 = loadContent(fileURLToPath(new URL('../content/pilot3/archive/sh-pilot3-2026-11-13-r2.json', import.meta.url)));
  assert.equal(r2.material_version, 'sh-pilot3-2026-11-13-r2');
  assert.deepEqual(interferenceItems(r2, 'proactive').map(i => i.key), NOTIFICATION_KEYS);
  const clock = fakeClock(); const adapter = new CountingMock();
  const dir = await mkdtemp(join(tmpdir(), 'a5-pilot3-'));
  try {
    let store = new Pilot3Store(join(dir, 'p.sqlite'), r2, adapter, clock);
    const f = { dir, store, adapter, clock, cleanup: async () => {} } as F;
    const { id } = store.create('P04'); doPractice(f, id);
    await store.close();
    store = new Pilot3Store(join(dir, 'p.sqlite'), content, adapter, clock); f.store = store;
    doMainTask(f, id); act(f, id, { type: 'comprehension', q1: 'read_full', q2: 'A' });
    assert.deepEqual(store.view(id).interference!.sections.flatMap(x => x.items.map(i => i.key)), NOTIFICATION_KEYS);
    act(f, id, { type: 'interference', values: interferenceAll(4) });
    const e = store.export(id);
    assert.equal(e.material_version, 'sh-pilot3-2026-11-13-r2'); assert.equal(e.message_type, 'proactive');
    assert.deepEqual(Object.keys(e.trials[1].questionnaire!.interference!), NOTIFICATION_KEYS);
    const { id: fresh } = store.create('P05');
    assert.equal(store.export(fresh).material_version, 'sh-pilot3-2026-11-13-r3');
    await store.close();
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('pilot3 r1 兼容：旧版材料存档仍可载入；r1 建的会话在当前服务下继续用自己的快照（N01—N03、旧情景）', async () => {
  const r1Path = fileURLToPath(new URL('../content/pilot3/archive/sh-pilot3-2026-11-12-r1.json', import.meta.url));
  const r1 = loadContent(r1Path);
  assert.equal(r1.material_version, 'sh-pilot3-2026-11-12-r1');
  assert.deepEqual(Object.values(r1.participant_message_type), Array(6).fill('notification'));
  assert.match(r1.tasks[1].requirements.context, /打印机坏了/);
  const clock = fakeClock(); const adapter = new CountingMock();
  const dir = await mkdtemp(join(tmpdir(), 'a5-pilot3-'));
  try {
    let store = new Pilot3Store(join(dir, 'p.sqlite'), r1, adapter, clock);
    const f = { dir, store, adapter, clock, cleanup: async () => {} } as F;
    const { id } = store.create('P05'); doPractice(f, id);
    await store.close();
    store = new Pilot3Store(join(dir, 'p.sqlite'), content, adapter, clock); f.store = store; // 升级到当前版本后重启
    doMainTask(f, id, 65_000); await flush(f);
    assert.deepEqual(adapter.sent.map(r => r.message_id), ['N01']);
    const e = store.export(id);
    assert.equal(e.material_version, 'sh-pilot3-2026-11-12-r1'); assert.equal(e.message_type, 'notification');
    assert.match(e.trials[1].task_id, /SH01/);
    act(f, id, { type: 'comprehension', q1: 'read_full', q2: 'B' });
    assert.match(store.view(id).interference!.scenario, /13:00—13:45/);
    assert.equal(store.export(id).trials[1].questionnaire!.comprehension.q2_correct, true);
    const { id: fresh } = store.create('P04');
    assert.equal(store.export(fresh).material_version, 'sh-pilot3-2026-11-13-r3');
    await store.close();
  } finally { await rm(dir, { recursive: true, force: true }); }
});

for (const [participant, timing] of [['P01', 'T0'], ['P02', 'T1'], ['P03', 'T2']] as const) {
  test(`pilot3 触发（Mock）：${participant} 的 SH01 按 ${timing} 发送 1 条，偏差与阶段有记录`, async () => {
    const f = await fixture();
    try {
      const { id } = f.store.create(participant); doPractice(f, id);
      act(f, id, { type: 'requirements' }); act(f, id, { type: 'compute' });
      const opened = f.store.get(id).trials[1].first_compute_ms!;
      if (timing === 'T0') {
        f.clock.advance(59_000); f.store.fireDue(); assert.equal(f.adapter.sent.length, 0, '59 秒时不发');
        f.clock.advance(1_050); f.store.fireDue();
      }
      fill(f, id); act(f, id, { type: 'next' });
      f.clock.advance(2000); act(f, id, { type: 'transcribe' });
      act(f, id, { type: 'input', field: 'qualified', value: 'B、D' }); act(f, id, { type: 'input', field: 'A', value: '17.04' });
      act(f, id, { type: 'input', field: 'B', value: '1' });
      await flush(f);
      assert.equal(f.adapter.sent.length, 1, '每任务恰好一条');
      const sent = f.adapter.sent[0];
      assert.equal(sent.text, '线上方案评审会，调整为13:30开始。'); assert.equal(sent.duration_ms, 15000); assert.equal(sent.display_mode, 'tone_timed_confirmable');
      const trig = events(f, id, 'glasses_triggered'); assert.equal(trig.length, 1);
      const p = trig[0].payload as { timing: string; deviation_ms: number; stage_at_trigger: string; reference_elapsed_ms: number };
      assert.equal(p.timing, timing);
      assert.equal(p.stage_at_trigger, { T0: 'compute', T1: 'compute', T2: 'transcribe' }[timing]);
      if (timing === 'T0') { assert.equal(p.reference_elapsed_ms, opened + 60000); assert.equal(p.deviation_ms, 50); }
      else assert.equal(p.deviation_ms, 0);
      const exported = f.store.export(id).trials[1];
      assert.equal(exported.assigned_timing, timing);
      assert.equal(exported.delivery!.status, 'accepted'); assert.equal(exported.delivery!.source, 'mock');
      assert.equal(exported.delivery!.evidence_level, 'mock_send_accepted_no_display_evidence');
      assert.equal(exported.message!.deviation_ms, p.deviation_ms);
      // 后续刷新/读取视图不重发；其他时机点到达也不再发送。
      f.store.view(id); f.clock.advance(70_000); f.store.fireDue(); f.store.tick();
      act(f, id, { type: 'input', field: 'B', value: '16.97' });
      await flush(f); assert.equal(f.adapter.sent.length, 1);
    } finally { await f.cleanup(); }
  });
}

test('pilot3 T0：到点时被试已在表单阶段照常发送并记录阶段；任务已提交则记 not_triggered 不发', async () => {
  const f = await fixture();
  try {
    // P02：SH03 为 T0。先完成 SH01、SH02。
    const { id } = f.store.create('P02'); doPractice(f, id);
    doMainTask(f, id); doQuestionnaire(f, id); doMainTask(f, id); doQuestionnaire(f, id);
    await flush(f); const before = f.adapter.sent.length;
    act(f, id, { type: 'requirements' }); act(f, id, { type: 'compute' }); fill(f, id); act(f, id, { type: 'next' });
    f.clock.advance(2000); act(f, id, { type: 'transcribe' });
    f.clock.advance(60_000); f.store.fireDue(); await flush(f);
    assert.equal(f.adapter.sent.length, before + 1);
    const trig = events(f, id, 'glasses_triggered').find(e => e.stage_id === 'SH03')!;
    assert.equal((trig.payload as { stage_at_trigger: string }).stage_at_trigger, 'transcribe');
  } finally { await f.cleanup(); }
  const g = await fixture();
  try {
    // P01：SH01 为 T0，60 秒内就提交 → 不发送。
    const { id } = g.store.create('P01'); doPractice(g, id); doMainTask(g, id, 10_000);
    g.clock.advance(60_000); g.store.fireDue(); await flush(g);
    assert.equal(g.adapter.sent.length, 0);
    const nt = events(g, id, 'glasses_not_triggered'); assert.equal(nt.length, 1);
    assert.equal((nt[0].payload as { reason: string }).reason, 'task_submitted_before_t0_due');
    assert.equal(g.store.export(id).trials[1].delivery!.status, 'not_triggered');
  } finally { await g.cleanup(); }
});

test('pilot3 不重发：重复命令、恢复会话与服务重启后都不重发；在途发送重启后记 unknown', async () => {
  const clock = fakeClock(); const adapter = new CountingMock();
  const dir = await mkdtemp(join(tmpdir(), 'a5-pilot3-'));
  try {
    let store = new Pilot3Store(join(dir, 'p.sqlite'), content, adapter, clock);
    const f = { dir, store, adapter, clock, cleanup: async () => {} } as F;
    const { id } = store.create('P02'); doPractice(f, id);
    act(f, id, { type: 'requirements' }); act(f, id, { type: 'compute' }); fill(f, id);
    const rev = store.get(id).revision;
    store.command(id, 'same-next', rev, { type: 'next' });
    store.command(id, 'same-next', rev, { type: 'next' }); // 网络重试：同一命令编号
    await store.settleAll(); assert.equal(adapter.sent.length, 1);
    store.delete(id); store.restore(id); store.view(id);
    await store.close();
    store = new Pilot3Store(join(dir, 'p.sqlite'), content, adapter, clock); f.store = store;
    store.tick(); store.fireDue(); await store.settleAll();
    assert.equal(adapter.sent.length, 1, '重启后不重放');
    assert.equal(events(f, id, 'server_restarted').length, 1);
    await store.close();
    // 在途：数据库里留一条 send_requested，模拟进程在发送前崩溃。
    const raw = new Store(join(dir, 'p.sqlite'));
    const m = raw.findRequest(`p3-${id}-SH01-N01`)!; raw.intervention({ ...m, status: 'send_requested' }); raw.close();
    store = new Pilot3Store(join(dir, 'p.sqlite'), content, adapter, clock); f.store = store;
    await store.settleAll();
    assert.equal(store.export(id).trials[1].delivery!.status, 'unknown');
    assert.equal(adapter.sent.length, 1);
    await store.close();
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('pilot3 发送失败：记录原因、不排队、不补发', async () => {
  const f = await fixture(new (class extends CountingMock { constructor() { super({ connected: false }); } })());
  try {
    const { id } = f.store.create('P02'); doPractice(f, id);
    act(f, id, { type: 'requirements' }); act(f, id, { type: 'compute' }); fill(f, id); act(f, id, { type: 'next' });
    await flush(f);
    const failed = events(f, id, 'glasses_send_failed'); assert.equal(failed.length, 1);
    assert.equal((failed[0].payload as { retry: boolean }).retry, false);
    const d = f.store.export(id).trials[1].delivery!;
    assert.equal(d.status, 'failed'); assert.equal(d.error, 'mock_disconnected'); assert.equal(d.evidence_level, 'mock_failed');
    f.clock.advance(2000); act(f, id, { type: 'transcribe' }); fill(f, id); f.store.tick(); await flush(f);
    assert.equal(f.adapter.sent.length, 1, '失败后不补发');
    assert.equal(f.store.glasses(id).active, false, '失败消息不占用空格');
  } finally { await f.cleanup(); }
});

test('pilot3 空格关闭：显示中按空格记录关闭与距触发时长并请求提前收起；重复与超时按键只记录不关闭', async () => {
  const f = await fixture();
  try {
    const { id } = f.store.create('P02'); doPractice(f, id);
    act(f, id, { type: 'requirements' }); act(f, id, { type: 'compute' }); fill(f, id);
    assert.equal((await f.store.space(id, { press_id: 'early' })).disposition, 'ignored_no_active_message');
    act(f, id, { type: 'next' }); await flush(f);
    assert.equal(f.store.glasses(id).active, true);
    f.clock.advance(4200);
    const first = await f.store.space(id, { press_id: 'k1', request_id: f.adapter.sent[0].request_id, client: { code: 'Space' } });
    assert.equal(first.disposition, 'close_requested');
    assert.deepEqual(f.adapter.confirmed, [f.adapter.sent[0].request_id]);
    const again = await f.store.space(id, { press_id: 'k1', request_id: f.adapter.sent[0].request_id, client: { code: 'Space' } });
    assert.equal(again.disposition, 'close_requested'); assert.equal(f.adapter.confirmed.length, 1, '同一按键编号幂等');
    assert.equal((await f.store.space(id, { press_id: 'k2' })).disposition, 'ignored_no_active_message');
    const t = f.store.export(id).trials[1];
    assert.equal(t.message!.space_dismiss!.from_trigger_ms, 4200 + 0);
    assert.equal(t.delivery!.end!.by, 'space');
    assert.equal(events(f, id, 'glasses_space_dismissed').length, 1);
    assert.equal(events(f, id, 'glasses_space_ignored').length, 2);
    assert.equal(events(f, id, 'glasses_close_result').length, 1);
  } finally { await f.cleanup(); }
  const g = await fixture();
  try {
    const { id } = g.store.create('P02'); doPractice(g, id);
    act(g, id, { type: 'requirements' }); act(g, id, { type: 'compute' }); fill(g, id); act(g, id, { type: 'next' }); await flush(g);
    g.clock.advance(14_900); assert.equal(g.store.glasses(id).active, true);
    g.clock.advance(200); assert.equal(g.store.glasses(id).active, false, '满 15 秒自动结束');
    assert.equal((await g.store.space(id, { press_id: 'late' })).disposition, 'ignored_no_active_message');
    const d = g.store.export(id).trials[1].delivery!;
    assert.equal(d.end!.by, 'mock_nominal_duration');
  } finally { await g.cleanup(); }
});

test('pilot3 量表：14 题全答才可提交、无默认；5.2 页给情景与消息原文；视图不泄露正确项', async () => {
  const f = await fixture();
  try {
    const { id } = f.store.create('P01'); doPractice(f, id); doMainTask(f, id);
    const v = f.store.view(id);
    assert.equal(v.stage, 'comprehension');
    assert.doesNotMatch(JSON.stringify(v), /"correct"|standard|线上方案评审会，调整为/);
    assert.throws(() => act(f, id, { type: 'comprehension', q1: 'read_full', q2: '' }), /两道理解题/);
    assert.throws(() => act(f, id, { type: 'comprehension', q1: '', q2: 'B' }), /两道理解题/);
    act(f, id, { type: 'comprehension', q1: 'read_full', q2: 'A' });
    const iv = f.store.view(id);
    assert.equal(iv.stage, 'interference');
    assert.equal(iv.interference!.scenario, content.tasks[0].requirements.context); assert.match(iv.interference!.scenario, /^现在的时间是11月6日10:00。你正在筛选活动方案。/);
    assert.equal(iv.interference!.message_text, '线上方案评审会，调整为13:30开始。');
    const partial = interferenceAll(); delete (partial as Record<string, number>).timeliness;
    assert.throws(() => act(f, id, { type: 'interference', values: partial }), /6 题/);
    assert.throws(() => act(f, id, { type: 'interference', values: interferenceAll(8) }), /6 题/);
    act(f, id, { type: 'interference', values: interferenceAll(5) });
    assert.throws(() => act(f, id, { type: 'workload', values: { ...workloadAll(), physical: 0 } }), /6 题/);
    act(f, id, { type: 'workload', values: workloadAll(2) });
    assert.equal(f.store.get(id).stage, 'scenario');
    const q = f.store.export(id).trials[1].questionnaire!;
    assert.deepEqual(q.comprehension, { q1: 'read_full', q2: 'A', q2_correct_key: 'B', q2_correct: false, q2_unsure: false });
    assert.deepEqual(Object.values(q.interference!).map(x => x.value), [5, 5, 5, 5, 5, 5]);
    assert.deepEqual(Object.values(q.workload).map(x => x.value), [2, 2, 2, 2, 2, 2]);
  } finally { await f.cleanup(); }
});

test('pilot3 跳题：第1题选「没有注意到」时 5.2 整节不出现，导出逐题记 skipped 及原因，5.3 仍必答', async () => {
  const f = await fixture();
  try {
    const { id } = f.store.create('P04'); doPractice(f, id); doMainTask(f, id);
    act(f, id, { type: 'comprehension', q1: 'not_noticed', q2: 'C' });
    assert.equal(f.store.get(id).stage, 'workload');
    assert.throws(() => act(f, id, { type: 'interference', values: interferenceAll() }), /不允许/);
    assert.throws(() => act(f, id, { type: 'workload', values: {} }), /6 题/);
    act(f, id, { type: 'workload', values: workloadAll(4) });
    const q = f.store.export(id).trials[1].questionnaire!;
    assert.deepEqual(Object.values(q.interference!), Array(6).fill({ value: 'skipped', reason: 'comprehension_q1_not_noticed' }));
    assert.deepEqual(q.interference_skipped, { reason: 'comprehension_q1_not_noticed' });
    assert.equal(events(f, id, 'interference_skipped').length, 1);
    assert.equal(q.comprehension.q2_unsure, true);
  } finally { await f.cleanup(); }
});

test('pilot3 全流程：P05（主动服务信息）三个任务各一条消息、三个时机各一次，结束页提示访谈；导出含各项字段', async () => {
  const f = await fixture();
  try {
    const { id } = f.store.create('P05'); doPractice(f, id);
    doMainTask(f, id, 65_000); doQuestionnaire(f, id);      // SH01 T1
    doMainTask(f, id); doQuestionnaire(f, id, 'not_noticed'); // SH02 T2
    act(f, id, { type: 'requirements' }); act(f, id, { type: 'compute' }); // SH03 T0
    for (let i = 0; i < 61; i++) { f.clock.advance(1000); f.store.fireDue(); }
    fill(f, id); act(f, id, { type: 'next' }); f.clock.advance(2000); act(f, id, { type: 'transcribe' }); fill(f, id); act(f, id, { type: 'next' }); act(f, id, { type: 'continue' });
    doQuestionnaire(f, id);
    await flush(f);
    assert.equal(f.store.get(id).stage, 'done');
    assert.deepEqual(f.adapter.sent.map(r => r.message_id), ['A01', 'A02', 'A03']);
    assert.deepEqual(f.adapter.sent.map(r => r.text), content.tasks.map(t => t.messages.proactive.text));
    const e = f.store.export(id);
    assert.deepEqual(e.trials.map(t => t.assigned_timing), [null, 'T1', 'T2', 'T0']);
    assert.deepEqual(e.trials.slice(1).map(t => t.delivery!.status), ['accepted', 'accepted', 'accepted']);
    assert.ok(e.trials.slice(1).every(t => t.message!.deviation_ms !== null && t.message!.deviation_ms >= 0 && t.message!.deviation_ms <= 1000));
    assert.ok(e.trials.slice(1).every(t => t.phase1_accuracy!.accuracy === 1 && t.phase2_copy_accuracy!.accuracy === 1));
    assert.ok(e.trials.slice(1).every(t => t.timing_points.t1_point_ms !== null && t.timing_points.t2_point_ms !== null), '三个时机参照点对每个任务都记录');
    assert.equal(e.trials[0].questionnaire, null); assert.equal(e.trials[0].delivery, null);
    assert.equal(e.material_version, 'sh-pilot3-2026-11-13-r3');
    assert.deepEqual(Object.keys(e.trials[1].questionnaire!.interference!), PROACTIVE_KEYS, 'P05 导出 5.2 第6列为 help_still_needed');
    assert.equal(e.intervention_history.length >= 3, true);
    assert.ok(f.store.shared.events(id).every(ev => ev.data_kind === 'pilot3' || ev.data_kind === 'pilot3-practice'));
  } finally { await f.cleanup(); }
});

test('pilot3 设备模式：显示端缺 timed_confirmable/提示音/15 秒时拒绝建会话；回执与事件按 request_id 合并为真机证据', async () => {
  const caps = { commands: ['show_text', 'status', 'events', 'confirm'], display_modes: ['timed', 'confirm_until_ack', 'timed_confirmable'], text_duration_ms: { min: 1000, max: 60000 }, tone: true, tone_presets: ['notification'] };
  class FakeDevice extends CountingMock {
    status: GlassesStatus = { source: 'device', connected: true, ready: true, busy: false, device_id: 'adb:TEST', capabilities: caps as never };
    override getStatus() { return this.status as never; }
    override async send(request: GlassesRequest): Promise<GlassesReceipt> { this.sent.push(request); return { request_id: request.request_id, device_id: request.device_id, source: 'device', status: 'accepted', t_send: new Date().toISOString(), t_ack: new Date().toISOString(), t_display: null, t_hide: null, display_time_source: 'unavailable', error: null }; }
  }
  const adapter = new FakeDevice();
  const f = await fixture(adapter);
  try {
    adapter.status = { ...adapter.status, capabilities: { ...caps, display_modes: ['timed', 'confirm_until_ack'] } as never };
    assert.throws(() => f.store.create('P02'), /timed_confirmable/);
    adapter.status = { ...adapter.status, capabilities: { ...caps, tone: false } as never };
    assert.throws(() => f.store.create('P02'), /提示音/);
    adapter.status = { ...adapter.status, connected: false };
    assert.throws(() => f.store.create('P02'), /未连接/);
    adapter.status = { source: 'device', connected: true, ready: true, busy: false, device_id: 'adb:TEST', capabilities: caps as never };
    const { id } = f.store.create('P02'); doPractice(f, id);
    act(f, id, { type: 'requirements' }); act(f, id, { type: 'compute' }); fill(f, id); act(f, id, { type: 'next' }); await flush(f);
    assert.equal(adapter.sent[0].device_id, 'adb:TEST');
    const rid = adapter.sent[0].request_id;
    const ev = (kind: GlassesEvent['kind'], n: number, extra: Partial<GlassesEvent> = {}): GlassesEvent => ({ event_id: `e${n}`, request_id: rid, device_id: 'adb:TEST', kind, device_wall_ms: n, device_monotonic_ms: n, clock_id: 'c', error: null, display_mode: 'tone_timed_confirmable', duration_ms: 15000, ...extra });
    f.store.receiveDeviceEvent(ev('cue_started', 1)); f.store.receiveDeviceEvent(ev('drawn', 2));
    assert.equal(evidenceLevel(f.store.shared.findRequest(rid) as Pilot3Message), 'device_app_drawn');
    f.clock.advance(3000); const press = await f.store.space(id, { press_id: 'dev1' });
    assert.equal(press.disposition, 'close_requested'); assert.deepEqual(adapter.confirmed, [rid]);
    f.store.receiveDeviceEvent(ev('confirmed', 3)); f.store.receiveDeviceEvent(ev('hidden', 4, { hide_reason: 'user_confirmed' }));
    f.store.receiveDeviceEvent(ev('hidden', 4, { hide_reason: 'user_confirmed' })); // 重复回收：幂等
    const d = f.store.export(id).trials[1].delivery!;
    assert.equal(d.evidence_level, 'device_app_drawn_and_hidden'); assert.equal(d.cue_status, 'started');
    assert.deepEqual(d.end, { by: 'space', elapsed_ms: d.end!.elapsed_ms, from_trigger_ms: 3000, device_hide_reason: 'user_confirmed' });
    assert.equal(d.device_events.length, 4);
  } finally { await f.cleanup(); }
});

test('@a5/glasses tone_timed_confirmable：映射显示端 timed_confirmable + 提示音；旧模式载荷不变；正式 SH/SL 配置仍不接受该值', async () => {
  const base: GlassesRequest = { request_id: 'r', session_id: 's', participant_id: 'p', stage_id: 'x', message_id: 'm', text: '文字', duration_ms: 15000, device_id: 'adb:X' };
  const tone = { preset: 'notification', duration_ms: 983, volume: 1 };
  assert.deepEqual(displayPayload({ ...base, display_mode: 'tone_timed_confirmable' }), { ...base, display_mode: 'timed_confirmable', tone });
  assert.deepEqual(displayPayload({ ...base, display_mode: 'tone_8500' }), { ...base, display_mode: 'timed', tone });
  assert.deepEqual(displayPayload({ ...base, display_mode: 'legacy_8500' }), { ...base, display_mode: 'timed' });
  assert.deepEqual(displayPayload(base), { ...base, display_mode: 'timed' });
  assert.deepEqual(displayPayload({ ...base, display_mode: 'confirm_until_ack' }), { ...base, display_mode: 'confirm_until_ack' });
  assert.equal(baseDisplayMode(undefined), 'timed');
  // 默认允许时长仍为正式 SH 的 8500/11000；pilot3 显式只允许 15000。
  assert.deepEqual(new SharedGlassesAdapter('').durationsMs, [8500, 11000]);
  assert.deepEqual(new SharedGlassesAdapter('', { durationsMs: [15000] }).durationsMs, [15000]);
  for (const file of ['../../packages/a5-desktop/src/config.ts', '../../packages/a5-desktop/src/engine.ts', '../../packages/a5-desktop/src/device-control.ts']) {
    const source = await readFile(fileURLToPath(new URL(file, import.meta.url)), 'utf8');
    assert.doesNotMatch(source, /tone_timed_confirmable/, `${file} 的模式白名单不应包含 pilot3 模式`);
  }
});

test('pilot3 隔离：pilot1108 新会话仍为 R11 快照；pilot3 拒绝混用非 pilot3 数据库', async () => {
  assert.equal(initial1108('x', 'P01', configuration1108('P01'), 'now').material_version, 'sh-pilot-2026-11-09-r11');
  const dir = await mkdtemp(join(tmpdir(), 'a5-pilot3-mix-'));
  try {
    const raw = new Store(join(dir, 'db.sqlite'));
    raw.create({ id: 'old', token_hash: '', state: { schema_version: 2 } as never, snapshot: {} as never }); raw.close();
    assert.throws(() => new Pilot3Store(join(dir, 'db.sqlite'), content, new MockGlassesAdapter()), /非 pilot3/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('pilot3 纯状态机：练习无消息无量表；T0 用单调时钟到点后才触发', () => {
  let s: State = initial('sid', 'P01', content, { source: 'mock', device_id: null }, 'now');
  assert.equal(s.trials[0].message, null);
  const step = (a: Action, now: number) => { const r = transition(s, a, now, content); s = r.state; return r; };
  step({ type: 'compute' }, 10);
  for (const f of FIELDS) step({ type: 'input', field: f, value: standard(s.trials[0].task)[f] }, 20);
  step({ type: 'next' }, 30); assert.equal(s.stage, 'transcribe');
  for (const f of FIELDS) step({ type: 'input', field: f, value: standard(s.trials[0].task)[f] }, 40);
  step({ type: 'next' }, 50); assert.equal(s.stage, 'submitted');
  const r = step({ type: 'continue' }, 60); assert.equal(s.stage, 'scenario'); assert.equal(r.triggered.length, 0);
  step({ type: 'requirements' }, 70); step({ type: 'compute' }, 1000);
  assert.equal(s.trials[1].message!.due_ms, 61_000);
  assert.equal(step({ type: 'scratchpad', value: 'a' }, 60_999).triggered.length, 0);
  assert.deepEqual(step({ type: 'scratchpad', value: 'ab' }, 61_000).triggered, [1]);
  assert.equal(step({ type: 'scratchpad', value: 'abc' }, 70_000).triggered.length, 0, '已触发不再触发');
  assert.equal((view(s, content).task as Record<string, unknown>).message, undefined);
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (r: Response | Promise<Response>): Promise<any> => (await r).json();
async function freePort() {
  const server = createServer(); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const port = (server.address() as { port: number }).port; server.close(); await once(server, 'close'); return port;
}
test('pilot3 HTTP：令牌、首页、表外编号报错、空格接口与导出；实际进程可启动并经 IPC 退出', async () => {
  const f = await fixture();
  const server = createPilot3App(f.store); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    const html = await (await fetch(`${base}/admin`)).text();
    const token = html.match(/content="([a-f0-9]{64})"/)![1];
    const h = { 'X-Pilot-Token': token, 'Content-Type': 'application/json' };
    assert.equal((await fetch(`${base}/api/sessions`)).status, 403);
    const bad = await fetch(`${base}/api/sessions`, { method: 'POST', headers: h, body: JSON.stringify({ participant: 'P07' }) });
    assert.equal(bad.status, 400); assert.match((await json(bad)).error, /不在分配表内/);
    const created = await json(fetch(`${base}/api/sessions`, { method: 'POST', headers: h, body: JSON.stringify({ participant: 'P01' }) }));
    const list = await json(fetch(`${base}/api/sessions`, { headers: h }));
    assert.deepEqual(list.sessions[0].assignment, { SH01: 'T0', SH02: 'T1', SH03: 'T2' });
    assert.equal(list.glasses.source, 'mock');
    const g = await json(fetch(`${base}/api/sessions/${created.id}/glasses`, { headers: h }));
    assert.equal(g.active, false);
    const sp = await json(fetch(`${base}/api/sessions/${created.id}/space`, { method: 'POST', headers: h, body: JSON.stringify({ press_id: 'x1' }) }));
    assert.equal(sp.disposition, 'ignored_no_active_message');
    const exp = await json(fetch(`${base}/api/sessions/${created.id}/export`, { headers: h }));
    assert.equal(exp.experiment, 'A5-SH-pilot3');
    for (const file of ['pilot3.js', 'pilot3.css', 'pilot.css', 'rules.js', 'feedback.js']) assert.equal((await fetch(`${base}/${file}`)).status, 200, file);
  } finally { server.close(); await f.cleanup(); }
  const dir = await mkdtemp(join(tmpdir(), 'a5-pilot3-run-')); const port = await freePort();
  try {
    const child = fork(fileURLToPath(new URL('../src/pilot3/server.ts', import.meta.url)), [], { env: { ...process.env, PORT: String(port), A5_PILOT3_RUNTIME_DIR: dir, A5_GLASSES_MODE: 'mock' }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    let out = ''; child.stdout!.on('data', d => { out += d; });
    for (let i = 0; i < 50 && !out.includes('pilot 3'); i++) await new Promise(r => setTimeout(r, 100));
    const health = await json(fetch(`http://127.0.0.1:${port}/api/health`));
    assert.deepEqual([health.ok, health.experiment_id, health.glasses_source], [true, 'A5-SH-pilot3', 'mock']);
    child.send({ type: 'a5:shutdown' }); const [code] = await once(child, 'exit'); assert.equal(code, 0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
