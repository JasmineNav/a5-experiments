import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { reduce, formalNext, practiceNext, eventProblem, type MhEvent } from '../public/pilot4mh/core.js';
import { loadContent, loadSite, validateContent, validateSite, expectedAnswer, knownVersions, type Content, type Site } from '../src/content.ts';
import { Pilot4MhStore } from '../src/store.ts';
import { createPilot4MhApp } from '../src/app.ts';
import { rows, csv, HEADERS } from '../src/export.ts';

const content = loadContent(), site = loadSite();

/** 模拟操作台：每次 add 推进 1 秒（同一页面，单调时钟）。 */
function builder(opts: { participant?: string; page?: string; content?: Content; site?: Site } = {}) {
  const session_id = `sess-${Math.random().toString(16).slice(2, 10)}`; const events: MhEvent[] = [];
  let t = 1000, page = opts.page ?? 'page-aaaa1111';
  const add = (type: string, data: Record<string, any> = {}, dt = 1000) => { t += dt; const e: MhEvent = { id: `ev-${session_id}-${events.length + 1}`, session_id, seq: events.length + 1, type, wall_ms: 1_700_000_000_000 + t, mono_ms: t, page_id: page, data }; events.push(e); return e; };
  add('session_created', { participant: opts.participant ?? 'P01', experimenter: '', content: opts.content ?? content, site: opts.site ?? site, voice: null }, 0);
  return { session_id, events, add, setPage: (p: string) => { page = p; }, state: () => reduce(events) };
}
function answer(b: ReturnType<typeof builder>, i: number, result = 'correct', dt = 1000) {
  b.add('q_play', { kind: 'formal', i, replay: false, cause: i ? 'auto' : 'start' }, dt);
  b.add('tts_start', { kind: 'formal', i }, 100); b.add('tts_end', { kind: 'formal', i, ok: true }, 3000);
  return b.add('q_mark', { kind: 'formal', i, result, said: result === 'correct' ? content.bank.questions[i].answer : 1 }, 2000);
}
function started() { const b = builder(); b.add('stage', { to: 'practice' }); b.add('stage', { to: 'formal' }); b.add('trial_start'); return b; }

test('MH01 材料：15 题答案逐题核对，3 道练习题，6 项 7 点问卷，位置未测量', () => {
  assert.equal(content.material_version, 'mh-pilot4-2026-11-15-r1');
  assert.equal(content.bank.questions.length, 15);
  assert.deepEqual(content.bank.questions.map(q => q.answer), [45, 37, 64, 35, 73, 36, 63, 43, 74, 45, 66, 38, 75, 47, 81]);
  for (const q of [...content.bank.questions, ...content.practice.questions]) assert.equal(expectedAnswer(q.text), q.answer, q.no);
  assert.equal(content.practice.questions.length, 3);
  assert.deepEqual(content.questionnaire.items.map(i => i.name), ['心智需求', '时间需求', '努力程度', '挫败感', '身体需求', '自评绩效']);
  assert.equal(content.questionnaire.scale, 7);
  assert.equal(content.timing.auto_next_ms, 2000);
  assert.equal(content.route.target1.name, 'A314'); assert.equal(content.route.target2.name, 'A412');
  assert.equal(site.measured, false);
  const bad = structuredClone(content); bad.bank.questions[0].answer = 44;
  assert.match(validateContent(bad).join(), /答案应为 45/);
  assert.match(validateSite({ ...site, measured: true }).join(), /待现场测量/);
  assert.deepEqual(validateSite({ ...site, measured: true, t0_spot: { label: 'T0', description: 'A栋3楼楼梯口' }, flat_entry: { label: '平直', description: 'A412 前 5 米' } }), []);
});

test('事件外形校验', () => {
  const b = builder();
  assert.equal(eventProblem(b.events[0]), null);
  assert.match(eventProblem({ ...b.events[0], seq: 2 })!, /session_created/);
  assert.match(eventProblem({ ...b.events[0], type: 'bogus' })!, /未知/);
  assert.match(eventProblem({ ...b.events[0], data: [] })!, /data/);
});

test('练习：顺序播放、记录、重新练习不影响正式统计', () => {
  const b = builder(); b.add('stage', { to: 'practice' });
  assert.deepEqual(practiceNext(b.state()), { kind: 'next', i: 0 });
  b.add('q_play', { kind: 'practice', i: 0, replay: false }); assert.deepEqual(practiceNext(b.state()), { kind: 'await', i: 0 });
  b.add('q_mark', { kind: 'practice', i: 0, result: 'wrong', said: 40 });
  b.add('practice_restart');
  const s = b.state(); assert.equal(s.practice.attempt, 2); assert.equal(s.practice.history.length, 1); assert.deepEqual(practiceNext(s), { kind: 'next', i: 0 });
  assert.equal(s.formal, null);
});

test('平直路段先到：立即结束计算，记录剩余题数与被打断的题；T2 在方向确认时触发', () => {
  const b = started();
  b.add('route', { mark: 't0_spot' });
  for (let i = 0; i < 4; i++) answer(b, i);
  b.add('route', { mark: 'target1' });
  for (let i = 4; i < 9; i++) answer(b, i, i === 6 ? 'wrong' : 'correct');
  b.add('q_play', { kind: 'formal', i: 9, replay: false, cause: 'auto' });
  b.add('route', { mark: 'flat_entry' });
  b.add('tts_end', { kind: 'formal', i: 9, ok: false, cancelled: true, error: 'cancelled' }, 0);
  assert.equal(formalNext(b.state()).kind, 'ended');
  b.add('route', { mark: 'direction' }, 3000);
  b.add('route', { mark: 'target2' }, 6000);
  const f = b.state().formal;
  assert.equal(f.calc_end.reason, 'flat_entry');
  assert.equal(f.stats.marked, 9); assert.equal(f.stats.remaining, 6); assert.equal(f.stats.correct, 8); assert.equal(f.stats.wrong, 1);
  assert.equal(f.questions[9].status, 'interrupted'); assert.equal(f.questions[10].status, 'not_reached');
  assert.equal(f.moments.T0.during_calc, true); assert.equal(f.moments.T1.during_calc, true);
  assert.equal(f.moments.T2.last_condition, 'direction'); assert.equal(f.moments.T2.window_ms, 6000);
  assert.equal(f.stats.calc_end_to_target2_ms, 9000);
  assert.equal(f.questions[0].rt_ms, 2000); assert.equal(f.questions[0].rt_basis, 'tts_end');
});

test('15 题先做完：计算在第 15 题记录时结束；平直路段与方向确认后 T2 触发', () => {
  const b = started(); answer(b, 0); b.add('route', { mark: 'target1' });
  for (let i = 1; i < 15; i++) answer(b, i);
  let s = b.state(); assert.equal(s.formal.calc_end.reason, 'all_done'); assert.equal(s.formal.stats.remaining, 0);
  assert.deepEqual(s.formal.moments.T2_unmet, ['未进入平直路段', '目标方向未确认']);
  b.add('route', { mark: 'direction' }); b.add('route', { mark: 'flat_entry' }); b.add('route', { mark: 'target2' }, 4000);
  s = b.state(); assert.equal(s.formal.calc_end.reason, 'all_done'); assert.equal(s.formal.moments.T2.last_condition, 'flat_entry'); assert.equal(s.formal.moments.T2.window_ms, 4000);
});

test('到达目标2时仍未完成：结束并记剩余题数，T2 不触发并保留原因；目标1 之前按的平直路段不算', () => {
  const b = started(); answer(b, 0);
  b.add('route', { mark: 'flat_entry' }); // 目标1 之前：不计
  answer(b, 1); answer(b, 2);
  assert.equal(b.state().formal.calc_end, null);
  b.add('q_play', { kind: 'formal', i: 3, replay: false, cause: 'auto' });
  b.add('route', { mark: 'target2' });
  const f = b.state().formal;
  assert.equal(f.calc_end.reason, 'target2'); assert.equal(f.stats.remaining, 12);
  assert.equal(f.moments.T2, null);
  assert.deepEqual(f.moments.T2_unmet, ['未到达目标1', '到达终点时计算仍未结束', '未进入平直路段', '目标方向未确认']);
  const route = rows('route', b.events); assert.equal(route.find(r => r[4] === 'flat_entry')![11], 0);
});

test('更正保留原记录；撤销误按的平直路段后计算恢复，统计按恢复后的记录', () => {
  const b = started(); const m0 = answer(b, 0, 'wrong'); b.add('route', { mark: 'target1' });
  answer(b, 1);
  b.add('q_play', { kind: 'formal', i: 2, replay: false, cause: 'auto' });
  const flat = b.add('route', { mark: 'flat_entry' });
  assert.equal(formalNext(b.state()).kind, 'ended');
  b.add('void_route', { target: flat.id, reason: '误按' });
  assert.deepEqual(formalNext(b.state()), { kind: 'await', i: 2 });
  b.add('q_play', { kind: 'formal', i: 2, replay: true, cause: 'resume_after_void' });
  b.add('q_mark', { kind: 'formal', i: 2, result: 'correct', said: 64 });
  b.add('correct_mark', { target: m0.id, result: 'correct', said: 45, reason: '听错了' });
  b.add('q_mark', { kind: 'formal', i: 2, result: 'wrong' }); // 重复记录被忽略
  const s = b.state(), f = s.formal;
  assert.equal(f.calc_end, null);
  assert.equal(f.questions[0].mark.data.result, 'wrong'); assert.equal(f.questions[0].final.result, 'correct');
  assert.equal(f.stats.correct, 3); assert.equal(f.stats.corrections, 1); assert.equal(f.stats.voided_route, 1);
  assert.equal(f.questions[2].resume_replays, 1); assert.equal(f.questions[2].replays, 0);
  assert.match(s.warnings.join(), /重复记录/);
  const q = rows('questions', b.events)[0];
  assert.equal(q[HEADERS.questions.indexOf('result_original')], 'wrong'); assert.equal(q[HEADERS.questions.indexOf('result_final')], 'correct'); assert.equal(q[HEADERS.questions.indexOf('correction_reasons')], '听错了');
});

test('暂停：总时长与扣除暂停时长；跨页面（刷新后）用墙钟并标记', () => {
  const b = started(); answer(b, 0); b.add('route', { mark: 'target1' });
  b.add('pause', {}, 1000); b.add('resume', {}, 10000);
  b.setPage('page-bbbb2222');
  b.add('route', { mark: 'flat_entry' }, 1000); b.add('route', { mark: 'direction' }); b.add('route', { mark: 'target2' });
  const st = b.state().formal.stats;
  assert.equal(st.pause_count, 1); assert.equal(st.pause_total_ms, 10000);
  assert.equal(st.trial_excl_pause_ms, st.trial_ms - 10000);
  assert.equal(st.calc_duration_excl_pause_ms, st.calc_end_ms - 10000);
  assert.equal(st.cross_page_clock, true);
});

function tmpStore() {
  const dir = mkdtempSync(join(tmpdir(), 'mh-')); const store = new Pilot4MhStore(join(dir, 'db.sqlite'), knownVersions(content));
  return { store, dir, done: () => { store.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test('服务端收件：按 seq 连续入库，重传幂等，缺号与内容冲突拒收，只追加', () => {
  const { store, done } = tmpStore();
  try {
    const b = started(); answer(b, 0);
    assert.deepEqual(store.sync(b.session_id, b.events.slice(0, 3)), { acked_through: 3, accepted: 3, duplicates: 0 });
    assert.match(store.sync(b.session_id, b.events.slice(5)).error!, /缺少 seq 4/);
    const r = store.sync(b.session_id, b.events); assert.equal(r.acked_through, b.events.length); assert.equal(r.duplicates, 3);
    const changed = { ...b.events[1], data: { to: 'done' } };
    assert.match(store.sync(b.session_id, [changed]).error!, /内容不同/);
    assert.throws(() => store.db.exec('DELETE FROM mh_events'), /只追加/);
    assert.throws(() => store.db.exec("UPDATE mh_events SET type='x'"), /只追加/);
    assert.equal(store.state(b.session_id).formal.stats.marked, 1);
    const bad = builder({ participant: 'P 01' }); assert.match(store.sync(bad.session_id, bad.events).error!, /被试编号/);
    const old = structuredClone(content); old.material_version = 'mh-pilot4-2026-01-01-r9';
    const ob = builder({ content: old }); assert.match(store.sync(ob.session_id, ob.events).error!, /未知材料版本/);
  } finally { done(); }
});

test('HTTP：局域网 Host 可访问（不加登录），同步后可导出 CSV/JSON，拒绝跨站', async () => {
  const { store, done } = tmpStore();
  const server = createPilot4MhApp(store, content, site, { port: () => (server.address() as AddressInfo).port, host: '0.0.0.0' });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const health = await fetch(`${base}/api/health`, { headers: { Host: '192.168.1.23:5178' } });
    assert.equal(health.status, 200); const hj: any = await health.json(); assert.equal(hj.glasses, 'not_connected'); assert.equal(hj.experiment_id, 'f5-mh-pilot', '启动器按目录名核对');
    const html = await fetch(`${base}/`); assert.match(await html.text(), /console\.js/);
    const b = started(); b.add('route', { mark: 't0_spot' }); answer(b, 0); b.add('route', { mark: 'target1' }); answer(b, 1);
    b.add('route', { mark: 'flat_entry' }); b.add('route', { mark: 'direction' }); b.add('route', { mark: 'target2' });
    b.add('stage', { to: 'questionnaire' }); b.add('questionnaire', { scale: 7, answers: { mental: 5, temporal: 4, effort: 5, frustration: 2, physical: 3, performance: 6 } });
    b.add('stage', { to: 'interview' }); b.add('interview', { answers: { best_moment: '直路上' } }); b.add('stage', { to: 'done' });
    const sync = await fetch(`${base}/api/sync`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ session_id: b.session_id, events: b.events }) });
    assert.equal(((await sync.json()) as any).acked_through, b.events.length);
    const cross = await fetch(`${base}/api/sync`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://evil.example' }, body: '{}' });
    assert.equal(cross.status, 403);
    const list: any = await (await fetch(`${base}/api/sessions`)).json();
    assert.equal(list.length, 1); assert.equal(list[0].summary.stage, 'done'); assert.equal(list[0].summary.T2, true);
    for (const kind of ['questions', 'route', 'info', 'summary']) {
      const raw = Buffer.from(await (await fetch(`${base}/api/sessions/${b.session_id}/${kind}.csv`)).arrayBuffer());
      assert.deepEqual([...raw.subarray(0, 3)], [0xef, 0xbb, 0xbf], `${kind} 带 BOM（Excel 识别 UTF-8）`); const text = raw.toString('utf8'); assert.ok(text.includes(HEADERS[kind as keyof typeof HEADERS][0]));
      const all = Buffer.from(await (await fetch(`${base}/api/export/${kind}.csv`)).arrayBuffer()).toString('utf8'); assert.equal(all, text);
    }
    const info = await (await fetch(`${base}/api/sessions/${b.session_id}/info.csv`)).text();
    assert.match(info, /T2,1/); assert.ok(info.split('\r\n').filter(Boolean).every((l, n) => n === 0 || l.endsWith(',0')), '本 pilot 没有发送任何信息');
    const summary = await (await fetch(`${base}/api/sessions/${b.session_id}/summary.csv`)).text();
    assert.match(summary, /"\{""mental"":5/);
    const json: any = await (await fetch(`${base}/api/sessions/${b.session_id}/export.json`)).json();
    assert.equal(json.messages_sent, 0); assert.equal(json.events.length, b.events.length); assert.equal(json.receipts.length, b.events.length);
    assert.equal(json.summary.stats.calc_end_reason, 'flat_entry');
    const c: any = await (await fetch(`${base}/api/content`)).json(); assert.equal(c.content.material_version, content.material_version); assert.ok(c.content_hash);
  } finally { await new Promise(r => server.close(r)); done(); }
});

test('CSV 转义与启动器配置', () => {
  assert.equal(csv(['a'], [['x,"y"']]), '\uFEFFa\r\n"x,""y"""\r\n');
  const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '../package.json'), 'utf8'));
  assert.deepEqual(pkg.a5.launcher, { entry: 'src/server.ts', port: 5178, health_path: '/api/health', admin_path: '/admin' });
});
