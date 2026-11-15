// A5 pilot4 MH：实验员操作台与服务端共用的事件归约（纯函数，无 DOM）。
// 事件只追加；更正与撤销是新事件，原记录保留。所有派生结果（计算结束、T0/T1/T2、统计）都从事件重新计算。

export const EVENT_TYPES = ['session_created', 'stage', 'practice_restart', 'trial_start', 'q_play', 'tts_start', 'tts_end', 'q_mark', 'correct_mark', 'route', 'void_route', 'pause', 'resume', 'note', 'abort', 'questionnaire', 'interview'];
export const STAGES = ['scenario', 'practice', 'formal', 'questionnaire', 'interview', 'done'];
export const ROUTE_MARKS = ['t0_spot', 'target1', 'flat_entry', 'direction', 'target2'];
export const ROUTE_LABELS = { t0_spot: 'T0 预设点', target1: '到达目标1', flat_entry: '进入平直路段', direction: '目标方向确认', target2: '到达目标2（终点）' };
export const RESULTS = ['correct', 'wrong', 'none'];
export const RESULT_LABELS = { correct: '正确', wrong: '错误', none: '未作答' };
export const CALC_END_LABELS = { flat_entry: '进入平直路段', all_done: '15 题全部完成', target2: '到达目标2' };
export const PARTICIPANT_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

/** 两个事件之间的毫秒数：同一页面实例用单调时钟（performance.now），跨页面（刷新/重开）退回墙钟。 */
export function span(a, b) {
  if (!a || !b) return null;
  const ms = a.page_id === b.page_id ? b.mono_ms - a.mono_ms : b.wall_ms - a.wall_ms;
  return Math.round(ms * 10) / 10;
}
export function sameClock(a, b) { return !!a && !!b && a.page_id === b.page_id; }

/** 校验单个事件的外形（服务端入库前、测试中使用）。返回错误文字或 null。 */
export function eventProblem(e) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return '事件必须是对象';
  if (typeof e.id !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(e.id)) return '事件 id 无效';
  if (typeof e.session_id !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(e.session_id)) return 'session_id 无效';
  if (!Number.isInteger(e.seq) || e.seq < 1) return 'seq 必须是正整数';
  if (!EVENT_TYPES.includes(e.type)) return `未知事件类型：${e.type}`;
  if (!Number.isFinite(e.wall_ms) || !Number.isFinite(e.mono_ms)) return '时间戳无效';
  if (typeof e.page_id !== 'string' || e.page_id.length < 8 || e.page_id.length > 64) return 'page_id 无效';
  if (!e.data || typeof e.data !== 'object' || Array.isArray(e.data)) return 'data 必须是对象';
  if ((e.seq === 1) !== (e.type === 'session_created')) return '第 1 条事件必须且只能是 session_created';
  return null;
}

function blankQuestion(q, i) {
  return { i, no: q.no, text: q.text, answer: q.answer, plays: [], tts: [], mark: null, corrections: [] };
}
function finalMark(q) {
  if (!q.mark) return null;
  const c = q.corrections.at(-1);
  return c ? { result: c.data.result, said: c.data.said ?? null } : { result: q.mark.data.result, said: q.mark.data.said ?? null };
}

/** 把一组事件归约成会话状态。events 可乱序，按 seq 排序。 */
export function reduce(events) {
  const list = [...events].sort((a, b) => a.seq - b.seq);
  const created = list[0];
  if (!created || created.type !== 'session_created') throw new Error('缺少 session_created');
  const { content, site } = created.data;
  const byId = new Map();
  const s = {
    session_id: created.session_id, participant: created.data.participant, experimenter: created.data.experimenter ?? '',
    material_version: content.material_version, site_version: site.site_version, route_id: content.route.id, task_id: content.route.task_id,
    condition: content.condition.id, bank_id: content.bank.id, voice: created.data.voice ?? null, created,
    content, site, stage: 'scenario', aborted: null, event_count: list.length, last_seq: list.at(-1).seq, pages: [],
    practice: { attempt: 1, history: [], questions: content.practice.questions.map(blankQuestion) },
    formal: null, questionnaire: null, interview: null, notes: [], warnings: [],
  };
  const pages = new Set();
  for (const e of list) {
    byId.set(e.id, e); pages.add(e.page_id);
    const d = e.data;
    const group = d.kind === 'practice' ? s.practice.questions : s.formal?.questions;
    const q = Number.isInteger(d.i) && group ? group[d.i] : undefined;
    switch (e.type) {
      case 'session_created': break;
      case 'stage': if (STAGES.includes(d.to)) s.stage = d.to; break;
      case 'practice_restart': s.practice.history.push(s.practice.questions); s.practice.attempt++; s.practice.questions = content.practice.questions.map(blankQuestion); break;
      case 'trial_start': if (!s.formal) { s.stage = 'formal'; s.formal = { start: e, questions: content.bank.questions.map(blankQuestion), route: [], pauses: [] }; } break;
      case 'q_play': if (q) q.plays.push(e); else s.warnings.push(`seq ${e.seq}：播放的题目不存在`); break;
      case 'tts_start': case 'tts_end': if (q) q.tts.push(e); break;
      case 'q_mark':
        if (!q) { s.warnings.push(`seq ${e.seq}：记录的题目不存在`); break; }
        if (q.mark) { s.warnings.push(`seq ${e.seq}：第 ${q.no} 题重复记录，已忽略（请用更正）`); break; }
        q.mark = e; break;
      case 'correct_mark': {
        const target = byId.get(d.target);
        const tq = target?.type === 'q_mark' ? (target.data.kind === 'practice' ? s.practice.questions : s.formal?.questions)?.[target.data.i] : undefined;
        if (tq && tq.mark === target) tq.corrections.push(e); else s.warnings.push(`seq ${e.seq}：更正目标无效`);
        break;
      }
      case 'route': if (s.formal && ROUTE_MARKS.includes(d.mark)) s.formal.route.push({ event: e, mark: d.mark, voided: null }); break;
      case 'void_route': { const r = s.formal?.route.find(x => x.event.id === d.target); if (r && !r.voided) r.voided = e; else s.warnings.push(`seq ${e.seq}：撤销目标无效`); break; }
      case 'pause': if (s.formal && !s.formal.pauses.at(-1)?.open) s.formal.pauses.push({ start: e, end: null, open: true }); break;
      case 'resume': { const p = s.formal?.pauses.at(-1); if (p?.open) { p.end = e; p.open = false; } break; }
      case 'note': s.notes.push(e); break;
      case 'abort': s.aborted = e; s.stage = 'done'; break;
      case 'questionnaire': s.questionnaire = e; break;
      case 'interview': s.interview = e; break;
    }
  }
  s.pages = [...pages];
  if (s.formal) derive(s, list.at(-1));
  return s;
}

function derive(s, last) {
  const f = s.formal, start = f.start, rel = e => span(start, e);
  const valid = f.route.filter(r => !r.voided);
  const first = mark => valid.find(r => r.mark === mark)?.event ?? null;
  const target1 = first('target1'), target2 = first('target2'), t0 = first('t0_spot');
  // 平直路段与方向确认只认到达目标1之后的记录
  const after1 = mark => target1 ? valid.find(r => r.mark === mark && r.event.seq > target1.seq)?.event ?? null : null;
  const flat = after1('flat_entry'), direction = after1('direction');
  const n = f.questions.length;
  const marks = f.questions.filter(q => q.mark).map(q => q.mark).sort((a, b) => a.seq - b.seq);
  const allDone = marks.length === n ? marks.at(-1) : null;
  const candidates = [['flat_entry', flat], ['all_done', allDone], ['target2', target2]].filter(([, e]) => e).sort((a, b) => a[1].seq - b[1].seq);
  const end = candidates[0] ?? null;
  const endEvent = end?.[1] ?? null;
  const completed = endEvent ? marks.filter(m => m.seq <= endEvent.seq) : marks;
  for (const m of marks) if (endEvent && m.seq > endEvent.seq) s.warnings.push(`seq ${m.seq}：计算结束后仍有答题记录`);
  // 当前进度
  let lastPlayed = -1; for (const q of f.questions) if (q.plays.length) lastPlayed = q.i;
  const interrupted = endEvent && lastPlayed >= 0 && !f.questions[lastPlayed].mark ? lastPlayed : null;
  for (const q of f.questions) {
    const fm = finalMark(q);
    const ttsEnd = q.tts.filter(t => t.type === 'tts_end' && (!q.mark || t.seq < q.mark.seq)).at(-1) ?? null;
    const lastPlay = q.plays.filter(p => !q.mark || p.seq < q.mark.seq).at(-1) ?? null;
    q.status = q.mark ? (endEvent && q.mark.seq > endEvent.seq ? 'after_end' : 'done') : q.i === interrupted ? 'interrupted' : q.plays.length ? 'playing' : 'not_reached';
    q.final = fm;
    q.replays = q.plays.filter(p => p.data.replay && p.data.cause !== 'resume' && p.data.cause !== 'resume_after_void').length;
    q.resume_replays = q.plays.filter(p => p.data.cause === 'resume' || p.data.cause === 'resume_after_void').length;
    q.first_play_ms = q.plays[0] ? rel(q.plays[0]) : null;
    q.tts_end_ms = ttsEnd ? rel(ttsEnd) : null;
    q.mark_ms = q.mark ? rel(q.mark) : null;
    const basis = ttsEnd && ttsEnd.data.ok ? ttsEnd : lastPlay;
    q.rt_ms = q.mark && basis ? span(basis, q.mark) : null;
    q.rt_basis = q.mark && basis ? (basis === ttsEnd ? 'tts_end' : 'play_start') : null;
    q.tts_failed = q.tts.some(t => t.type === 'tts_end' && !t.data.ok && !t.data.cancelled);
  }
  const counts = { correct: 0, wrong: 0, none: 0 };
  for (const m of completed) { const fm = finalMark(f.questions[m.data.i]); counts[fm.result]++; }
  const marked = completed.length;
  // 暂停
  const stopAt = target2 ?? s.aborted ?? last;
  let pauseMs = 0; let calcPauseMs = 0;
  for (const p of f.pauses) {
    const pe = p.end ?? stopAt; pauseMs += Math.max(0, span(p.start, pe) ?? 0);
    if (endEvent) { if (p.start.seq < endEvent.seq) calcPauseMs += Math.max(0, span(p.start, p.end && p.end.seq < endEvent.seq ? p.end : endEvent) ?? 0); }
  }
  // 候选时刻
  const calcRunningAt = e => !endEvent || e.seq < endEvent.seq;
  const T0 = t0 ? { event: t0, ms: rel(t0), during_calc: calcRunningAt(t0), before_target1: !target1 || t0.seq < target1.seq } : null;
  const T1 = target1 ? { event: target1, ms: rel(target1), during_calc: calcRunningAt(target1) } : null;
  const conds = [['target1', target1], ['calc_end', endEvent], ['flat_entry', flat], ['direction', direction]];
  const unmet = [];
  if (!target1) unmet.push('未到达目标1');
  if (!endEvent || end[0] === 'target2') unmet.push(end?.[0] === 'target2' ? '到达终点时计算仍未结束' : '计算未结束');
  if (!flat) unmet.push('未进入平直路段');
  if (!direction) unmet.push('目标方向未确认');
  let T2 = null;
  if (!unmet.length) {
    const lastCond = conds.map(c => c[1]).sort((a, b) => a.seq - b.seq).at(-1);
    if (!target2 || lastCond.seq < target2.seq) T2 = { event: lastCond, ms: rel(lastCond), last_condition: conds.find(c => c[1] === lastCond)[0], window_ms: target2 ? span(lastCond, target2) : null };
    else unmet.push('条件在到达终点后才满足');
  }
  f.calc_end = endEvent ? { reason: end[0], event: endEvent, ms: rel(endEvent) } : null;
  f.interrupted = interrupted;
  f.lastPlayed = lastPlayed;
  f.target1 = target1; f.target2 = target2; f.flat = flat; f.direction = direction; f.t0 = t0;
  f.paused = !!f.pauses.at(-1)?.open;
  f.moments = { T0, T1, T2, T2_unmet: T2 ? [] : unmet, T2_final: !!(target2 || s.aborted) };
  f.stats = {
    total: n, marked, remaining: n - marked, correct: counts.correct, wrong: counts.wrong, none: counts.none,
    accuracy: marked ? counts.correct / marked : null, accuracy_answered: counts.correct + counts.wrong ? counts.correct / (counts.correct + counts.wrong) : null,
    replays: f.questions.reduce((a, q) => a + q.replays, 0), resume_replays: f.questions.reduce((a, q) => a + q.resume_replays, 0),
    corrections: f.questions.reduce((a, q) => a + q.corrections.length, 0), voided_route: f.route.filter(r => r.voided).length,
    calc_end_reason: end?.[0] ?? null, calc_end_ms: endEvent ? rel(endEvent) : null, calc_duration_excl_pause_ms: endEvent ? rel(endEvent) - calcPauseMs : null,
    target1_ms: target1 ? rel(target1) : null, target2_ms: target2 ? rel(target2) : null,
    calc_end_to_target2_ms: endEvent && target2 ? span(endEvent, target2) : null,
    pause_count: f.pauses.length, pause_total_ms: Math.round(pauseMs * 10) / 10,
    trial_ms: target2 ? rel(target2) : null, trial_excl_pause_ms: target2 ? rel(target2) - pauseMs : null,
    tts_failures: f.questions.filter(q => q.tts_failed).length,
    cross_page_clock: s.pages.length > 1,
  };
}

/** 正式任务下一步：ended / paused / await(i) / next(i) / start。供操作台决定按钮与自动播放。 */
export function formalNext(s) {
  const f = s.formal;
  if (!f) return { kind: 'start' };
  if (f.calc_end) return { kind: 'ended', reason: f.calc_end.reason };
  const i = f.lastPlayed;
  if (i < 0) return { kind: 'next', i: 0 };
  if (!f.questions[i].mark) return { kind: 'await', i };
  if (i + 1 < f.questions.length) return { kind: 'next', i: i + 1 };
  return { kind: 'ended', reason: 'all_done' };
}
export function practiceNext(s) {
  const qs = s.practice.questions;
  let i = -1; for (const q of qs) if (q.plays.length) i = q.i;
  if (i < 0) return { kind: 'next', i: 0 };
  if (!qs[i].mark) return { kind: 'await', i };
  if (i + 1 < qs.length) return { kind: 'next', i: i + 1 };
  return { kind: 'finished' };
}
