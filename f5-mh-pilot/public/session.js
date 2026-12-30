import { identifier } from './bank.js';

export const outcomes = { correct: '正确', incorrect: '错误', no_answer: '未回答', undetermined: '未判定' };
const delays = [0, 1000, 1500, 2000];
const reasonText = value => {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 240) throw new Error('请填写原因（1–240 个字符）。');
  return value.trim();
};

export function elapsed(session, tick) {
  return Math.round(session.elapsedMs + (session.activeSince === null ? 0 : Math.max(0, tick - session.activeSince)));
}

function event(session, time, type, data = {}) {
  session.events.push({ seq: session.events.length + 1, type, at: time.at, elapsed_ms: elapsed(session, time.tick), ...data });
}

export function startSession({ id, participantId, routeId, bankId, plan, delayMs }, bank, time) {
  if (!Number.isInteger(plan) || plan < 1 || plan > bank.questions.length) throw new Error('计划题量须为整数，且不能超过题库题量。');
  if (!delays.includes(delayMs)) throw new Error('请选择有效的连播间隔。');
  const session = {
    id, participantId: identifier(participantId, '被试编号'), routeId: identifier(routeId, '路线编号'),
    bankId: identifier(bankId, '题库编号'), bankKey: bank.key, delayMs,
    status: 'running', phase: 'ready', index: 0, startedAt: time.at, endedAt: null,
    elapsedMs: 0, activeSince: time.tick, stairOpen: false, targetAt: null, events: [],
    trials: bank.questions.slice(0, plan).map(question => ({
      ...question, requested: 0, attempts: 0, firstPlayAt: null, lastPlayAt: null, playEndAt: null,
      disposition: 'pending', original: null, review: null, skipReason: null,
    })),
  };
  event(session, time, 'task_started', { plan, delay_ms: delayMs });
  return session;
}

export function nextState(previous, action, time) {
  const s = structuredClone(previous);
  const q = s.trials[s.index];
  const qEvent = (type, data) => event(s, time, type, { question_id: q.id, attempt: q.requested, ...data });
  const running = s.status === 'running';
  const active = running || s.status === 'paused';
  const reason = () => reasonText(action.reason);
  const stopClock = () => { s.elapsedMs = elapsed(s, time.tick); s.activeSince = null; };
  const advance = () => { s.index++; s.phase = s.index < s.trials.length ? 'ready' : 'done'; };
  const interrupt = why => {
    if (s.phase === 'starting' || s.phase === 'playing') {
      qEvent(s.phase === 'playing' ? 'play_interrupted' : 'play_failed', { reason: why });
      s.phase = 'ready';
    }
  };
  switch (action.type) {
    case 'request_play':
      if (!running || !['ready', 'answer'].includes(s.phase)) break;
      s.phase = 'starting'; q.requested++; qEvent('play_requested'); return s;
    case 'play_started':
      if (!running || s.phase !== 'starting' || action.attempt !== q.requested) break;
      s.phase = 'playing'; q.attempts++; q.firstPlayAt ??= time.at; q.lastPlayAt = time.at; q.playEndAt = null;
      qEvent('play_started'); return s;
    case 'play_ended':
      if (!running || s.phase !== 'playing' || action.attempt !== q.requested) break;
      s.phase = 'answer'; q.playEndAt = time.at; qEvent('play_ended'); return s;
    case 'play_failed':
      if (!running || !['starting', 'playing'].includes(s.phase) || action.attempt !== q.requested) break;
      interrupt(reason()); return s;
    case 'score':
      if (!running || s.phase !== 'answer' || !Object.hasOwn(outcomes, action.result)) break;
      q.original = { at: time.at, result: action.result }; q.disposition = 'scored';
      qEvent('question_scored', { result: action.result }); advance(); return s;
    case 'skip':
      if (!active || !q) break;
      q.skipReason = reason(); interrupt(q.skipReason); q.disposition = 'skipped';
      qEvent('question_skipped', { reason: q.skipReason }); advance(); return s;
    case 'pause':
      if (!running) break;
      interrupt(reason()); stopClock(); s.status = 'paused'; event(s, time, 'task_paused', { reason: reason() }); return s;
    case 'recover':
      if (!running) break;
      // 新页面没有原页面的单调时钟；未知的运行区间不计入。
      s.elapsedMs = s.events.at(-1).elapsed_ms; s.activeSince = null;
      interrupt('页面重新打开，音频状态未知');
      s.status = 'paused'; event(s, time, 'task_recovered_paused', { reason: '页面重新打开，仅保留到最后一条已保存记录的路线用时' }); return s;
    case 'pause_reason': {
      if (s.status !== 'paused') break;
      const pause = s.events.findLast(item => item.type === 'task_paused' || item.type === 'task_recovered_paused');
      event(s, time, 'pause_reason_recorded', { reason: reason(), related_seq: pause.seq }); return s;
    }
    case 'resume':
      if (s.status !== 'paused') break;
      s.activeSince = time.tick; s.status = 'running'; event(s, time, 'task_resumed', { reason: reason() }); return s;
    case 'stair_start':
    case 'stair_end':
      if (!active || s.stairOpen === (action.type === 'stair_start')) break;
      s.stairOpen = !s.stairOpen; event(s, time, action.type === 'stair_start' ? 'stairs_entered' : 'stairs_exited'); return s;
    case 'target':
      if (!active || s.targetAt) break;
      s.targetAt = time.at; event(s, time, 'target_room_confirmed'); return s;
    case 'finish':
      if (!active) break;
      if (action.early) {
        const why = reason();
        interrupt(why);
        if (q?.attempts) q.disposition = 'unfinished';
        if (running) stopClock();
        event(s, time, 'task_ended_early', { reason: why });
      } else {
        if (s.phase !== 'done') break;
        if (running) stopClock();
        event(s, time, 'task_completed');
      }
      s.status = 'finished'; s.endedAt = time.at; return s;
    case 'review': {
      const trial = s.trials.find(item => item.id === action.questionId);
      if (s.status !== 'finished' || !trial?.original || !Object.hasOwn(outcomes, action.result)) break;
      const prior = trial.review?.result ?? trial.original.result;
      trial.review = { at: time.at, result: action.result, reason: reason() };
      event(s, time, 'score_reviewed', { question_id: trial.id, original_result: trial.original.result, previous_result: prior, result: action.result, reason: trial.review.reason });
      return s;
    }
  }
  throw new Error('当前状态不允许此操作。');
}

export function summary(session) {
  const scores = session.trials.map(q => q.review?.result ?? q.original?.result);
  const correct = scores.filter(result => result === 'correct').length;
  const denominator = scores.filter(result => result && result !== 'undetermined').length;
  return { presented: session.trials.filter(q => q.attempts).length, correct, denominator, rate: denominator ? correct / denominator : null };
}

function csvValue(value) {
  if (value == null) return '';
  const text = typeof value === 'string' && /^[\s\uFEFF]*[=+\-@\t\r\n]/u.test(value) ? `'${value}` : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
const csv = (keys, rows) => '\uFEFF' + [keys, ...rows.map(row => keys.map(key => row[key]))].map(row => row.map(csvValue).join(',')).join('\r\n') + '\r\n';

export function buildExports(s) {
  if (s.status !== 'finished') throw new Error('任务结束后才能导出。');
  const prefix = { session_id: s.id, participant_id: s.participantId, route_id: s.routeId, bank_id: s.bankId, bank_version: s.bankKey };
  const trials = s.trials.map((q, i) => ({
    ...prefix, order: i + 1, question_id: q.id, expression: q.expression, answer: q.answer, question_type: q.type, audio: q.audio,
    disposition: q.disposition === 'pending' ? 'not_reached' : q.disposition, skip_reason: q.skipReason,
    play_attempts: q.attempts, first_play_started_at: q.firstPlayAt, play_started_at: q.lastPlayAt, play_ended_at: q.playEndAt,
    original_scored_at: q.original?.at, original_result: q.original?.result, reviewed_at: q.review?.at,
    review_result: q.review?.result, review_reason: q.review?.reason, final_result: q.review?.result ?? q.original?.result,
  }));
  return {
    trials: csv(Object.keys(trials[0]), trials),
    events: csv([...Object.keys(prefix), 'seq', 'type', 'at', 'elapsed_ms', 'question_id', 'attempt', 'result', 'original_result', 'previous_result', 'reason', 'plan', 'delay_ms', 'related_seq'], s.events.map(e => ({ ...prefix, ...e }))),
  };
}
