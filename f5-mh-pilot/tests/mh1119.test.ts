import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { MockGlassesAdapter } from '@a5/glasses/adapters/mock-glasses.ts';
import { reduce, conditionsFor, tasksFor, groupOf, type MhEvent } from '../public/mh1118/core.js';
import { loadContent, loadSite, loadAudio, validateContent, mergeQ2, expectedAnswer, hasCarry, AUDIO_ROOT, CONTENT_FILE, CONTENT_FILE_1118, SITE_FILE_1118, type Content, type Q2File } from '../src/mh1118/content.ts';
import { Mh1118Store, type Clock } from '../src/mh1118/store.ts';
import { createMh1118App } from '../src/mh1118/app.ts';
import { rows, headers, exportJson } from '../src/mh1118/export.ts';

// MH pilot 11.19：P01—P03 做 MH01—MH03（与 11.18 相同），P04—P06 改走 R4/R5/R6、做 MH04—MH06。
const content = loadContent(), site = loadSite(content);
const old = loadContent(CONTENT_FILE_1118), oldSite = loadSite(old, SITE_FILE_1118);
const Q2_FILE = join(CONTENT_FILE, '..', 'comprehension-q2-mh04-mh06.json');
const RAW = JSON.parse(readFileSync(CONTENT_FILE, 'utf8')) as Content;

function builder(participant: string, c: Content = content, s = site, page = 'page-bbbb2222') {
  const session_id = `sess-${Math.random().toString(16).slice(2, 10)}`; const events: MhEvent[] = [];
  let t = 1000;
  const add = (type: string, data: Record<string, any> = {}, dt = 1000) => { t += dt; const e: MhEvent = { id: `ev-${session_id}-${events.length + 1}`, session_id, seq: events.length + 1, type, wall_ms: 1_700_000_000_000 + t, mono_ms: t, page_id: page, data }; events.push(e); return e; };
  add('session_created', { participant, experimenter: '', content: c, site: s, audio: null, voice: null }, 0);
  return { session_id, events, add, now: () => t, state: () => reduce(events) };
}
type B = ReturnType<typeof builder>;
const taskOf = (b: B, k: number) => b.state().tasks[k].meta;
function answer(b: B, k: number, i: number) {
  const id = taskOf(b, k).id;
  b.add('q_play', { kind: 'formal', task: k, i, replay: false, cause: i ? 'auto' : 'start', audio: { source: 'clip', clip_id: `${id}-${String(i + 1).padStart(2, '0')}` } });
  b.add('audio_start', { kind: 'formal', task: k, i, source: 'clip' }, 100); b.add('audio_end', { kind: 'formal', task: k, i, source: 'clip', ok: true }, 5000);
  return b.add('q_mark', { kind: 'formal', task: k, i, result: 'correct', said: taskOf(b, k).bank[i].answer }, 1500);
}
function toTask(b: B, k: number) { if (k === 0) b.add('stage', { to: 'practice' }); b.add('task_open', { task: k }); b.add('phase', { task: k, to: 'prestart' }); b.add('trial_start', { task: k }); }
function finishTask(b: B, k: number, q2 = 'A') {
  const f = () => b.state().tasks[k].formal;
  if (!f().target1) b.add('route', { task: k, mark: 'target1' });
  if (!f().calc_end) b.add('route', { task: k, mark: 'flat_entry' });
  if (!f().t2point) b.add('route', { task: k, mark: 't2_point' });
  b.add('route', { task: k, mark: 'target2' });
  b.add('scale_plan', { task: k, message_presented: true, basis: 'test' });
  b.add('comprehension', { task: k, q1: 'read_full', q2 });
  b.add('interference', { task: k, values: Object.fromEntries(['disrupt_thinking', 'distract_attention', 'interrupt_progress', 'usefulness', 'timing_appropriateness', b.state().message_type === 'A' ? 'help_still_needed' : 'timeliness'].map(x => [x, 4])) });
  b.add('workload', { task: k, values: Object.fromEntries(content.questionnaire.workload.items.map(i => [i.key, 3])) });
}
const memClock = (): Clock => { let mono = 0; const wall0 = Date.UTC(2026, 10, 19, 6); return { wall: () => wall0 + mono, mono: () => (mono += 1) }; };
function tmpStore() {
  const dir = mkdtempSync(join(tmpdir(), 'mh1119-'));
  return { dir, store: new Mh1118Store(join(dir, 'db.sqlite'), content, new MockGlassesAdapter(), memClock()), done: () => rmSync(dir, { recursive: true, force: true }) };
}
function syncEach(store: Mh1118Store, b: B, from = 0) {
  for (const e of b.events.slice(from)) store.sync(b.session_id, [e], { page_id: e.page_id, sent_mono_ms: e.mono_ms + 50 });
  return b.events.length;
}
const col = (rs: unknown[][], h: string[], r: number, name: string) => rs[r][h.indexOf(name)];

test('11.19 材料：新版本号；MH01—MH03、练习、情景、量表与 11.18 完全相同；11.18 材料文件原样可用', () => {
  assert.equal(content.material_version, 'mh-pilot-2026-11-19-r1');
  assert.equal(old.material_version, 'mh-pilot-2026-11-18-r1'); assert.deepEqual(validateContent(old), []);
  assert.deepEqual(content.tasks.map(t => t.id), ['MH01', 'MH02', 'MH03', 'MH04', 'MH05', 'MH06']);
  assert.deepEqual(content.tasks.slice(0, 3), old.tasks);
  for (const k of ['intro', 'practice', 'timing', 'presentation', 'timings', 'latin_square', 'message_type_labels', 'questionnaire', 'interview'] as const) assert.deepEqual(content[k], old[k], k);
  assert.equal(site.site_version, 'unmeasured-2026-11-19'); assert.equal(site.measured, false);
  for (const id of ['MH01', 'MH02', 'MH03']) assert.deepEqual(site.tasks[id], oldSite.tasks[id]);
  assert.match(site.tasks.MH06.flat_entry.description, /1楼/);
});

test('MH04—MH06：路线、情景、任务要求（第 3 条按 11.18 先例改为文件/配件）、信息原文；每任务 30 题答案逐题核对；不进位题原样保留', () => {
  const [m4, m5, m6] = content.tasks.slice(3);
  assert.deepEqual([m4, m5, m6].map(t => [t.title, t.route.start, t.route.target1, t.route.target2]), [
    ['整理与归档活动文件', 'A219', 'B325', 'B304'], ['准备讲解会的资料', 'B316', 'B225', 'A205'], ['核对备用配件数量', 'A222', 'B207', 'B104']]);
  assert.match(m4.requirements[2], /逐题与你核对文件数量/); assert.match(m5.requirements[2], /逐题与你核对资料数量/); assert.match(m6.requirements[2], /逐题与你核对配件数量/);
  assert.match(m6.requirements[1], /^继续前往B栋1楼B104/); assert.match(m6.scenario[0], /备用电池/);
  for (const t of [m4, m5, m6]) {
    assert.equal(t.closing, '你只需要确认地点并回答计算题，不需要进入房间或实际搬运资料。请保持正常步速，以行走安全为先。');
    assert.equal(t.bank.length, 30); assert.deepEqual(t.bank.map(q => q.no), Array.from({ length: 30 }, (_, i) => String(i + 1).padStart(2, '0')));
    for (const q of t.bank) assert.equal(expectedAnswer(q.text), q.answer, `${t.id}-${q.no}`);
  }
  assert.deepEqual([m4, m5, m6].map(t => t.bank.filter(q => hasCarry(q.text) === false).map(q => Number(q.no))), [[4, 12, 17, 20, 22, 25, 27, 30], [7, 10, 12, 15, 17, 20, 22, 27, 30], [10, 15, 17, 20, 22, 25, 27, 30]]);
  assert.deepEqual([m4, m5, m6].map(t => [t.bank[2].text, t.bank[2].answer]), [['交接记录表原来有44张，再增加27张，一共多少张？', 71], ['操作说明原来有32份，再增加29份，一共多少份？', 61], ['设备标签原来有46张，再增加16张，一共多少张？', 62]]);
  assert.deepEqual([m4, m5, m6].map(t => t.messages.A.text), ['可以制作文件归档的标签，方便后续整理文件。', '可以帮你整理讲解资料发放的清单，方便会前领取。', '可以提前帮你预约明天领取备用配件的时间。']);
  assert.deepEqual([m4, m5, m6].map(t => [t.messages.N.id, !!t.messages.N.unused, t.messages.N.q2]), [['MH-N04', true, undefined], ['MH-N05', true, undefined], ['MH-N06', true, undefined]]);
});

test('理解题第2题：MH04—MH06 集中在一个文件，来源「ChRonic 2026-11-19 确认直接采用」；只改这个文件即可替换；缺文件或编号不符报错', () => {
  const q: Q2File = JSON.parse(readFileSync(Q2_FILE, 'utf8'));
  assert.equal(RAW.q2_file, 'comprehension-q2-mh04-mh06.json'); assert.equal(content.q2_version, q.version);
  assert.deepEqual(q.items.map(i => [i.message_id, i.correct, i.origin]), [['MH-A04', 'A', 'ChRonic 2026-11-19 确认直接采用'], ['MH-A05', 'B', 'ChRonic 2026-11-19 确认直接采用'], ['MH-A06', 'A', 'ChRonic 2026-11-19 确认直接采用']]);
  assert.doesNotMatch(readFileSync(Q2_FILE, 'utf8') + readFileSync(CONTENT_FILE, 'utf8'), /待雨欣确认|待确认|待审阅/);
  for (const [k, it] of q.items.entries()) {
    const m = content.tasks[3 + k].messages.A; assert.deepEqual(m.q2, { question: it.question, options: it.options, correct: it.correct, origin: it.origin });
    assert.equal(m.q2!.options[2].text, '不记得或不确定'); assert.ok(m.text.includes(m.q2!.options.find(o => o.key === m.q2!.correct)!.text), `${m.id} 正确项出自信息原文`);
  }
  // 材料文件本身不含 MH04—MH06 第2题：没并入就不合格
  assert.match(validateContent(RAW).join(), /MH04 A 理解题第2题/);
  // 替换：只改集中文件
  const edited = structuredClone(q); edited.version = 'q2-2026-11-19-r2'; edited.items[1] = { ...edited.items[1], question: '眼镜信息说，可以帮你准备什么？', correct: 'A', options: [{ key: 'A', text: '讲解资料发放的清单' }, { key: 'B', text: '参会人员的名单' }, { key: 'C', text: '不记得或不确定' }] };
  const merged = mergeQ2(RAW, edited); assert.deepEqual(validateContent(merged), []); assert.equal(merged.q2_version, 'q2-2026-11-19-r2'); assert.equal(merged.tasks[4].messages.A.q2!.question, '眼镜信息说，可以帮你准备什么？');
  assert.throws(() => mergeQ2(RAW, { ...q, items: [{ ...q.items[0], message_id: 'MH-A09' }] }), /不存在/);
  assert.throws(() => mergeQ2(RAW, { ...q, items: [q.items[0], q.items[0]] }), /重复/);
  const bad = structuredClone(merged); bad.tasks[3].messages.A.q2!.origin = '待雨欣确认'; assert.match(validateContent(bad).join(), /ChRonic 2026-11-19 确认直接采用/);
  const bad2 = structuredClone(merged); bad2.tasks[3].messages.A.q2!.options[2].text = '不知道'; assert.match(validateContent(bad2).join(), /不记得或不确定/);
});

test('分组与拉丁方：P01—P03 做 MH01→MH03（通知），P04—P06 做 MH04→MH06（主动服务），时机轮换不变；设计注明只做组内比较', () => {
  assert.deepEqual(content.design?.comparison_scope, 'within_group_only'); assert.match(content.design!.note, /只做组内比较/);
  const rowsOf = (p: string) => conditionsFor(content, p)!.map(c => `${c.task_id}=${c.code}/${c.message_id}`).join(' ');
  assert.equal(rowsOf('P01'), 'MH01=N-T0/MH-N01 MH02=N-T1/MH-N02 MH03=N-T2/MH-N03');
  assert.equal(rowsOf('P03'), 'MH01=N-T2/MH-N01 MH02=N-T0/MH-N02 MH03=N-T1/MH-N03');
  assert.equal(rowsOf('P04'), 'MH04=A-T0/MH-A04 MH05=A-T1/MH-A05 MH06=A-T2/MH-A06');
  assert.equal(rowsOf('P05'), 'MH04=A-T1/MH-A04 MH05=A-T2/MH-A05 MH06=A-T0/MH-A06');
  assert.equal(rowsOf('P06'), 'MH04=A-T2/MH-A04 MH05=A-T0/MH-A05 MH06=A-T1/MH-A06');
  assert.equal(conditionsFor(content, 'P07'), null); assert.deepEqual(tasksFor(content, 'P07'), []);
  assert.equal(groupOf(content, 'P05')!.id, 'A'); assert.equal(groupOf(old, 'P05'), null);
  // 11.18 会话快照照旧：P04 仍是 MH01—MH03
  assert.deepEqual(reduce(builder('P04', old, oldSite).events).tasks.map((t: any) => t.id), ['MH01', 'MH02', 'MH03']);
  const s = builder('P04').state(); assert.deepEqual(s.tasks.map((t: any) => t.id), ['MH04', 'MH05', 'MH06']); assert.equal(s.group, 'A');
  // 分组写错即拒绝
  const bad = structuredClone(content); bad.task_groups!.A.tasks = ['MH01', 'MH05', 'MH06']; assert.match(validateContent(bad).join(), /主动服务组应为/);
  const bad2 = structuredClone(content); delete bad2.design; assert.match(validateContent(bad2).join(), /within_group_only/);
});

test('服务端：P04 走 MH04→MH06，T0（MH04 第05题）、T1（到达 B225）、T2（距 B104 5米）各发一次主动服务信息；量表第2题按集中文件评分；导出含组别与组内比较', async () => {
  const s = tmpStore();
  try {
    const b = builder('P04'); toTask(b, 0); for (let i = 0; i < 4; i++) answer(b, 0, i);
    let n = syncEach(s.store, b); await s.store.settleAll(); assert.equal(s.store.messages(b.session_id).length, 0);
    b.add('q_play', { kind: 'formal', task: 0, i: 4, replay: false, cause: 'auto', audio: { source: 'clip', clip_id: 'MH04-05' } }); n = syncEach(s.store, b, n); await s.store.settleAll();
    finishTask(b, 0, 'A'); toTask(b, 1); answer(b, 1, 0); b.add('route', { task: 1, mark: 'target1' }); finishTask(b, 1, 'A');
    toTask(b, 2); answer(b, 2, 0); b.add('route', { task: 2, mark: 'target1' }); b.add('route', { task: 2, mark: 'flat_entry' }); b.add('route', { task: 2, mark: 't2_point' }); finishTask(b, 2, 'A');
    b.add('stage', { to: 'interview' }); syncEach(s.store, b, n); await s.store.settleAll();
    const ms = s.store.messages(b.session_id);
    assert.deepEqual(ms.map(m => [m.task_id, m.message_id, m.timing, m.status, m.request_id]), [
      ['MH04', 'MH-A04', 'T0', 'accepted', `${b.session_id}-MH04-MH-A04`], ['MH05', 'MH-A05', 'T1', 'accepted', `${b.session_id}-MH05-MH-A05`], ['MH06', 'MH-A06', 'T2', 'accepted', `${b.session_id}-MH06-MH-A06`]]);
    assert.equal(ms[0].trigger_type, 'q_play');
    const ev = s.store.events(b.session_id);
    const h = headers('scales', content); const sc = rows('scales', ev, ms);
    assert.deepEqual(sc.map((_, r) => [col(sc, h, r, 'task_id'), col(sc, h, r, 'q2'), col(sc, h, r, 'q2_correct'), col(sc, h, r, 'q2_is_correct'), col(sc, h, r, 'group'), col(sc, h, r, 'comparison_scope')]), [
      ['MH04', 'A', 'A', 1, 'A', 'within_group_only'], ['MH05', 'A', 'B', 0, 'A', 'within_group_only'], ['MH06', 'A', 'A', 1, 'A', 'within_group_only']]);
    for (const kind of ['questions', 'route', 'info', 'summary'] as const) {
      const hh = headers(kind, content); const rr = rows(kind, ev, ms); assert.deepEqual(hh.slice(-2), ['group', 'comparison_scope']);
      assert.ok(rr.length && rr.every(r => r.length === hh.length && r.at(-2) === 'A' && r.at(-1) === 'within_group_only'), kind);
    }
    const j = exportJson(ev, s.store.receipts(b.session_id), ms);
    assert.deepEqual([j.design.group, j.design.comparison_scope, j.q2_version], ['A', 'within_group_only', 'q2-2026-11-19-r1']); assert.match(j.design.note, /组内比较/);
    // P01：仍是 MH01，T0 发 MH-N01
    const p = builder('P01'); toTask(p, 0); for (let i = 0; i < 4; i++) answer(p, 0, i); p.add('q_play', { kind: 'formal', task: 0, i: 4, replay: false, cause: 'auto', audio: { source: 'clip', clip_id: 'MH01-05' } });
    syncEach(s.store, p); await s.store.settleAll();
    assert.deepEqual(s.store.messages(p.session_id).map(m => [m.task_id, m.message_id, m.status]), [['MH01', 'MH-N01', 'accepted']]);
    const ph = headers('info', content); const pr = rows('info', s.store.events(p.session_id), s.store.messages(p.session_id)); assert.equal(pr[0][ph.indexOf('group')], 'N');
    // 11.18 材料的新会话被拒收（材料版本不符）
    const o = builder('P04', old, oldSite); assert.match(s.store.sync(o.session_id, o.events, { page_id: o.events[0].page_id, sent_mono_ms: o.now() }).error ?? '', /材料版本/);
  } finally { await s.store.close(); s.done(); }
});

test('预生成音频：仓库 audio/mh-pilot-2026-11-19-r1 共 183 段全部可用；练习与 MH01—MH03 的 93 段与 11.18 文件完全相同', () => {
  const a = loadAudio(content, AUDIO_ROOT);
  assert.equal(a.manifest_found, true); assert.deepEqual(a.problems, []); assert.equal(a.expected, 183); assert.equal(Object.keys(a.clips).length, 183);
  assert.match(a.voice ?? '', /XiaoxiaoNeural/);
  const b = loadAudio(old, AUDIO_ROOT); assert.equal(Object.keys(b.clips).length, 93);
  for (const [id, c] of Object.entries(b.clips)) assert.equal(a.clips[id].sha256, c.sha256, id);
  for (const t of ['MH04', 'MH05', 'MH06']) assert.ok(a.clips[`${t}-01`] && a.clips[`${t}-30`], t);
});

test('HTTP：内容含分组、设计说明与第2题版本；MH04—MH06 音频可取；后台按被试列出任务', async () => {
  const audio = loadAudio(content, AUDIO_ROOT); const s = tmpStore();
  const server = createMh1118App(s.store, content, site, audio, { port: () => (server.address() as AddressInfo).port, host: '127.0.0.1', mode: 'mock' });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const c: any = await (await fetch(`${base}/api/content`)).json();
    assert.deepEqual(c.content.task_groups.A.tasks, ['MH04', 'MH05', 'MH06']); assert.equal(c.content.design.comparison_scope, 'within_group_only'); assert.equal(c.content.q2_version, 'q2-2026-11-19-r1');
    assert.equal(c.content.tasks[5].messages.A.q2.origin, 'ChRonic 2026-11-19 确认直接采用'); assert.equal(Object.keys(c.audio.clips).length, 183);
    const r = await fetch(`${base}/audio/${content.material_version}/MH05-17.mp3`); assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'audio/mpeg');
    assert.match(await (await fetch(`${base}/admin.js`)).text(), /tasksOf/);
  } finally { server.close(); await s.store.close(); s.done(); }
});
