import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchAudio, parseBank } from '../public/bank.js';
import { buildExports, elapsed, nextState, startSession, summary } from '../public/session.js';

const rows = 'id,expression,answer,type,audio\r\n"M,01",47+28,75,carry_add,a/M01.wav\r\nM02,72-38,34,退位减法,M02.wav\r\n';
const questions = parseBank(rows, 'csv').questions;
const clock = tick => ({ tick, at: new Date(1800000000000 + tick).toISOString() });
function fixture() {
  let state = startSession({ id: 's01', participantId: '=P01', routeId: 'R01', bankId: 'B01', plan: 2, delayMs: 1500 }, { key: 'b01', questions }, clock(0));
  return { get s() { return state; }, do(type, t, data) { state = nextState(state, { type, ...data }, clock(t)); } };
}

test('CSV/JSON 按顺序导入，校验算式、题号和本地音频', () => {
  assert.deepEqual(parseBank(`\uFEFF${rows}`, 'csv').questions, questions);
  assert.deepEqual(parseBank(JSON.stringify({ bank_id: 'A', questions }), 'json'), { bankId: 'A', questions });
  assert.throws(() => parseBank(rows.replace('47+28,75', '47+28,74'), 'csv'), /标准答案/);
  assert.throws(() => parseBank(rows.replace('47+28,75', '43+22,65'), 'csv'), /须进位/);
  assert.throws(() => parseBank(rows.replace('a/M01.wav', '../M01.wav'), 'csv'), /本地文件名/);
  assert.throws(() => parseBank(rows.replace('M02,72', '"M,01",72'), 'csv'), /重复/);
  assert.throws(() => parseBank(rows.replace('M02,72', '"M02,72'), 'csv'), /未闭合/);
  assert.throws(() => matchAudio(questions, [{ name: 'M01.wav' }]), /缺少音频：M02/);
  assert.equal(matchAudio(questions, [{ name: 'M01.wav' }, { name: 'M02.wav' }]).size, 2);
});

test('播完才能评分；暂停冻结计时，重播不重复计题，复核保留原评分', () => {
  const f = fixture();
  f.do('request_play', 10);
  f.do('play_started', 20, { attempt: 1 });
  assert.throws(() => f.do('request_play', 30), /当前状态/);
  assert.throws(() => f.do('score', 35, { result: 'correct' }), /当前状态/);
  f.do('pause', 60, { reason: '现场暂停' });
  assert.equal(elapsed(f.s, 5000), 60);
  f.do('pause_reason', 5001, { reason: '等候楼梯通行' });
  assert.equal(f.s.events.at(-1).related_seq, f.s.events.find(event => event.type === 'task_paused').seq);
  f.do('stair_start', 6000);
  f.do('resume', 8000, { reason: '继续' });
  f.do('request_play', 8001);
  f.do('play_started', 8002, { attempt: 2 });
  assert.throws(() => f.do('play_ended', 8100, { attempt: 1 }), /当前状态/);
  f.do('play_ended', 8500, { attempt: 2 });
  f.do('score', 9000, { result: 'incorrect' });
  f.do('skip', 9001, { reason: '本题跳过' });
  f.do('stair_end', 9002);
  f.do('target', 9003);
  f.do('finish', 9004, { early: false });
  assert.deepEqual(summary(f.s), { presented: 1, correct: 0, denominator: 1, rate: 0 });
  f.do('review', 10000, { questionId: 'M,01', result: 'correct', reason: '复听后修订' });
  f.do('review', 10001, { questionId: 'M,01', result: 'undetermined', reason: '再次复核' });
  assert.equal(f.s.trials[0].original.result, 'incorrect');
  assert.equal(f.s.trials[0].firstPlayAt, clock(20).at);
  assert.equal(f.s.trials[0].lastPlayAt, clock(8002).at);
  assert.equal(f.s.trials[0].playEndAt, clock(8500).at);
  assert.deepEqual(summary(f.s), { presented: 1, correct: 0, denominator: 0, rate: null });
  const { trials, events } = buildExports(f.s);
  assert.match(trials, /,'=P01,R01/);
  assert.match(trials, /,"M,01",47\+28/);
  assert.match(trials, /incorrect,.*undetermined,再次复核,undetermined/);
  assert.match(events, /play_interrupted/);
  assert.match(events, /pause_reason_recorded/);
  assert.match(events, /task_completed/);
  assert.match(events, /,1064,/);
  assert.equal((events.match(/score_reviewed/g) ?? []).length, 2);
});

test('页面恢复和提前结束不补造播放结束、作答和路线时间', () => {
  const f = fixture();
  f.do('request_play', 70);
  f.do('play_started', 95, { attempt: 1 });
  f.do('recover', 10);
  assert.equal(elapsed(f.s, 99999), 95);
  f.do('finish', 20, { early: true, reason: '路线未完成' });
  assert.equal(f.s.trials[0].disposition, 'unfinished');
  assert.equal(f.s.trials[0].playEndAt, null);
  assert.equal(f.s.trials[0].original, null);
  const { trials, events } = buildExports(f.s);
  assert.match(trials, /not_reached/);
  assert.match(events, /task_recovered_paused/);
  assert.match(events, /task_ended_early/);
});
