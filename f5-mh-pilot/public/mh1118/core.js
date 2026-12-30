// A5 MH pilot（11.18 起）：实验员操作台与服务端共用的事件归约（纯函数，无 DOM）。
// 一个会话 = 一名被试：共用情景 → 练习 → 本组 3 个任务（顺序固定）→ 访谈。
// 11.18 材料：所有人都做 MH01 → MH03；11.19 材料（task_groups）：P01—P03 做 MH01 → MH03，P04—P06 做 MH04 → MH06。
// 事件只追加；更正与撤销是新事件，原记录保留。所有派生结果（计算结束、T0/T1/T2、量表步骤、统计）都从事件重新计算。

export const EVENT_TYPES = ['session_created', 'stage', 'practice_restart', 'task_open', 'phase', 'trial_start', 'q_play', 'audio_start', 'audio_end', 'q_mark', 'correct_mark',
  'route', 'void_route', 'pause', 'resume', 'note', 'abort', 'scale_plan', 'comprehension', 'interference', 'workload', 'interview'];
export const STAGES = ['intro', 'practice', 'task', 'interview', 'done'];
export const ROUTE_MARKS = ['target1', 'flat_entry', 't2_point', 'target2'];
export const ROUTE_LABELS = { target1: '到达目标1', flat_entry: '进入平直路段（停止计算）', t2_point: '距目标5米（T2）', target2: '到达目标2（终点）' };
export const RESULTS = ['correct', 'wrong', 'none'];
export const RESULT_LABELS = { correct: '正确', wrong: '错误', none: '未作答' };
export const CALC_END_LABELS = { flat_entry: '进入平直路段', all_done: '全部题目完成', target2: '到达目标2' };
export const TIMINGS = ['T0', 'T1', 'T2'];
export const PARTICIPANT_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
/** 已发出（或可能已发出）的眼镜信息状态：这些情况下任务后填写完整量表；其余（未触发、发送失败、确定未发出）只填任务负荷量表。 */
export const PRESENTED_STATUSES = ['accepted', 'unacknowledged', 'send_requested', 'unknown'];

/** 两个事件之间的毫秒数：同一页面实例用单调时钟（performance.now），跨页面（刷新/重开）退回墙钟。 */
export function span(a, b) {
  if (!a || !b) return null;
  const ms = a.page_id === b.page_id ? b.mono_ms - a.mono_ms : b.wall_ms - a.wall_ms;
  return Math.round(ms * 10) / 10;
}
export function sameClock(a, b) { return !!a && !!b && a.page_id === b.page_id; }

/** 拉丁方条件「A-T1」→ { type:'A', timing:'T1' }。 */
export function parseCondition(code) {
  const m = /^([NA])-(T[012])$/.exec(code ?? ''); return m ? { type: m[1], timing: m[2] } : null;
}
/** 被试所在任务组（11.19 起按 task_groups；11.18 材料没有分组，返回 null）。 */
export function groupOf(content, participant) {
  if (!content.task_groups) return null;
  const hit = Object.entries(content.task_groups).find(([, g]) => g.participants.includes(participant));
  return hit ? { id: hit[0], ...hit[1] } : null;
}
/** 被试要做的 3 个任务（按固定顺序）。11.18 材料：全部任务；11.19 材料：本组任务；表外编号返回 []。 */
export function tasksFor(content, participant) {
  if (!content.task_groups) return content.tasks;
  const g = groupOf(content, participant); if (!g) return [];
  return g.tasks.map(id => content.tasks.find(t => t.id === id)).filter(Boolean);
}
/** 被试在拉丁方中的 3 个任务条件；表外编号返回 null。 */
export function conditionsFor(content, participant) {
  const row = content.latin_square?.[participant]; if (!row) return null;
  const tasks = tasksFor(content, participant); if (tasks.length !== row.length) return null;
  return tasks.map((t, k) => { const c = parseCondition(row[k]); const m = t.messages[c.type]; return { task_id: t.id, code: row[k], type: c.type, timing: c.timing, message_id: m.id, text: m.text }; });
}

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

function blankQuestion(q, i) { return { i, no: q.no, text: q.text, answer: q.answer, plays: [], audio: [], mark: null, corrections: [] }; }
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
  const conditions = conditionsFor(content, created.data.participant);
  const byId = new Map();
  const s = {
    session_id: created.session_id, participant: created.data.participant, experimenter: created.data.experimenter ?? '',
    material_version: content.material_version, site_version: site.site_version, voice: created.data.voice ?? null, audio: created.data.audio ?? null, created,
    content, site, conditions, message_type: conditions?.[0]?.type ?? null, stage: 'intro', aborted: null, event_count: list.length, last_seq: list.at(-1).seq, pages: [],
    practice: { attempt: 1, history: [], questions: content.practice.questions.map(blankQuestion) },
    group: groupOf(content, created.data.participant)?.id ?? conditions?.[0]?.type ?? null,
    tasks: tasksFor(content, created.data.participant).map((t, k) => ({ index: k, id: t.id, meta: t, condition: conditions?.[k] ?? null, opened: null, phase: null, formal: null, plan: null, comprehension: null, interference: null, workload: null })),
    current: -1, interview: null, notes: [], warnings: [],
  };
  if (!conditions) s.warnings.push(`被试编号 ${created.data.participant} 不在拉丁方表中`);
  const pages = new Set();
  for (const e of list) {
    byId.set(e.id, e); pages.add(e.page_id);
    const d = e.data;
    const task = Number.isInteger(d.task) ? s.tasks[d.task] : undefined;
    const group = d.kind === 'practice' ? s.practice.questions : task?.formal?.questions;
    const q = Number.isInteger(d.i) && group ? group[d.i] : undefined;
    switch (e.type) {
      case 'session_created': break;
      case 'stage':
        if (!STAGES.includes(d.to)) break;
        if (d.to === 'interview' && !s.tasks.every(t => t.phase === 'done')) { s.warnings.push(`seq ${e.seq}：3 个任务未全部完成，不能进入访谈`); break; }
        s.stage = d.to; break;
      case 'practice_restart': s.practice.history.push(s.practice.questions); s.practice.attempt++; s.practice.questions = content.practice.questions.map(blankQuestion); break;
      case 'task_open': {
        if (!task) { s.warnings.push(`seq ${e.seq}：任务不存在`); break; }
        if (task.opened) break;
        if (task.index !== s.current + 1 || (s.current >= 0 && s.tasks[s.current].phase !== 'done')) { s.warnings.push(`seq ${e.seq}：任务顺序固定，不能打开 ${task.id}`); break; }
        task.opened = e; task.phase = 'scenario'; s.current = task.index; s.stage = 'task'; break;
      }
      case 'phase': if (task?.opened && task.phase === 'scenario' && d.to === 'prestart') task.phase = 'prestart'; break;
      case 'trial_start':
        if (task?.opened && !task.formal) { task.phase = 'formal'; task.formal = { start: e, questions: task.meta.bank.map(blankQuestion), route: [], pauses: [] }; }
        break;
      case 'q_play': if (q) q.plays.push(e); else s.warnings.push(`seq ${e.seq}：播放的题目不存在`); break;
      case 'audio_start': case 'audio_end': if (q) q.audio.push(e); break;
      case 'q_mark':
        if (!q) { s.warnings.push(`seq ${e.seq}：记录的题目不存在`); break; }
        if (q.mark) { s.warnings.push(`seq ${e.seq}：第 ${q.no} 题重复记录，已忽略（请用更正）`); break; }
        q.mark = e; break;
      case 'correct_mark': {
        const target = byId.get(d.target);
        const td = target?.data; const tt = Number.isInteger(td?.task) ? s.tasks[td.task] : undefined;
        const tq = target?.type === 'q_mark' ? (td.kind === 'practice' ? s.practice.questions : tt?.formal?.questions)?.[td.i] : undefined;
        if (tq && tq.mark === target) tq.corrections.push(e); else s.warnings.push(`seq ${e.seq}：更正目标无效`);
        break;
      }
      case 'route': if (task?.formal && ROUTE_MARKS.includes(d.mark)) task.formal.route.push({ event: e, mark: d.mark, voided: null }); break;
      case 'void_route': { const r = task?.formal?.route.find(x => x.event.id === d.target); if (r && !r.voided) r.voided = e; else s.warnings.push(`seq ${e.seq}：撤销目标无效`); break; }
      case 'pause': if (task?.formal && !task.formal.pauses.at(-1)?.open) task.formal.pauses.push({ start: e, end: null, open: true }); break;
      case 'resume': { const p = task?.formal?.pauses.at(-1); if (p?.open) { p.end = e; p.open = false; } break; }
      case 'note': s.notes.push(e); break;
      case 'abort': s.aborted = e; s.stage = 'done'; break;
      case 'scale_plan':
        if (!task || task.plan) break;
        if (!task.formal?.route.some(r => r.mark === 'target2' && !r.voided) && !s.aborted) { s.warnings.push(`seq ${e.seq}：${task.id} 未到达终点，不能开始量表`); break; }
        task.plan = e; task.phase = 'scales'; break;
      case 'comprehension': if (task?.plan && !task.comprehension) task.comprehension = e; break;
      case 'interference': if (task?.plan && !task.interference) task.interference = e; break;
      case 'workload': if (task?.plan && !task.workload) task.workload = e; break;
      case 'interview': s.interview = e; break;
    }
    if (task && task.plan && scaleStep(task) === 'complete') task.phase = 'done';
  }
  s.pages = [...pages];
  for (const t of s.tasks) if (t.formal) derive(s, t, list.at(-1));
  return s;
}

/** 任务后量表的下一步：comprehension / interference / workload / complete（未开始量表时为 null）。 */
export function scaleStep(t) {
  if (!t.plan) return null;
  const presented = !!t.plan.data.message_presented;
  if (presented && !t.comprehension) return 'comprehension';
  if (presented && t.comprehension.data.q1 !== 'not_noticed' && !t.interference) return 'interference';
  if (!t.workload) return 'workload';
  return 'complete';
}

function derive(s, t, last) {
  const f = t.formal, start = f.start, rel = e => span(start, e);
  const valid = f.route.filter(r => !r.voided);
  const first = mark => valid.find(r => r.mark === mark)?.event ?? null;
  const target1 = first('target1'), target2 = first('target2');
  // 平直路段与「距目标5米」只认到达目标1之后的记录
  const after1 = mark => target1 ? valid.find(r => r.mark === mark && r.event.seq > target1.seq)?.event ?? null : null;
  const flat = after1('flat_entry'), t2point = after1('t2_point');
  const n = f.questions.length;
  const marks = f.questions.filter(q => q.mark).map(q => q.mark).sort((a, b) => a.seq - b.seq);
  const allDone = marks.length === n ? marks.at(-1) : null;
  const candidates = [['flat_entry', flat], ['all_done', allDone], ['target2', target2]].filter(([, e]) => e).sort((a, b) => a[1].seq - b[1].seq);
  const end = candidates[0] ?? null;
  const endEvent = end?.[1] ?? null;
  const completed = endEvent ? marks.filter(m => m.seq <= endEvent.seq) : marks;
  for (const m of marks) if (endEvent && m.seq > endEvent.seq) s.warnings.push(`${t.id} seq ${m.seq}：计算结束后仍有答题记录`);
  let lastPlayed = -1; for (const q of f.questions) if (q.plays.length) lastPlayed = q.i;
  const interrupted = endEvent && lastPlayed >= 0 && !f.questions[lastPlayed].mark ? lastPlayed : null;
  for (const q of f.questions) {
    const fm = finalMark(q);
    const audioEnd = q.audio.filter(a => a.type === 'audio_end' && (!q.mark || a.seq < q.mark.seq)).at(-1) ?? null;
    const lastPlay = q.plays.filter(p => !q.mark || p.seq < q.mark.seq).at(-1) ?? null;
    q.status = q.mark ? (endEvent && q.mark.seq > endEvent.seq ? 'after_end' : 'done') : q.i === interrupted ? 'interrupted' : q.plays.length ? 'playing' : 'not_reached';
    q.final = fm;
    q.replays = q.plays.filter(p => p.data.replay && p.data.cause !== 'resume' && p.data.cause !== 'resume_after_void').length;
    q.resume_replays = q.plays.filter(p => p.data.cause === 'resume' || p.data.cause === 'resume_after_void').length;
    q.first_play_ms = q.plays[0] ? rel(q.plays[0]) : null;
    q.audio_end_ms = audioEnd ? rel(audioEnd) : null;
    q.mark_ms = q.mark ? rel(q.mark) : null;
    const basis = audioEnd && audioEnd.data.ok ? audioEnd : lastPlay;
    q.rt_ms = q.mark && basis ? span(basis, q.mark) : null;
    q.rt_basis = q.mark && basis ? (basis === audioEnd ? 'audio_end' : 'play_start') : null;
    q.audio_failed = q.audio.some(a => a.type === 'audio_end' && !a.data.ok && !a.data.cancelled);
    const fp = q.plays[0]?.data;
    q.audio_source = fp?.audio?.source ?? null; q.audio_fallback_reason = fp?.audio?.fallback_reason ?? null;
    q.gap_from_prev_audio_end_ms = fp?.gap_from_prev_audio_end_ms ?? null; q.gap_from_prev_mark_ms = fp?.gap_from_prev_mark_ms ?? null;
  }
  const counts = { correct: 0, wrong: 0, none: 0 };
  for (const m of completed) { const fm = finalMark(f.questions[m.data.i]); counts[fm.result]++; }
  const marked = completed.length;
  const stopAt = target2 ?? s.aborted ?? last;
  let pauseMs = 0; let calcPauseMs = 0;
  for (const p of f.pauses) {
    const pe = p.end ?? stopAt; pauseMs += Math.max(0, span(p.start, pe) ?? 0);
    if (endEvent && p.start.seq < endEvent.seq) calcPauseMs += Math.max(0, span(p.start, p.end && p.end.seq < endEvent.seq ? p.end : endEvent) ?? 0);
  }
  // 候选时刻（三种时机都记录；只有拉丁方指定的那一个会发眼镜信息，见 messageTrigger）
  const calcRunningAt = e => !endEvent || e.seq < endEvent.seq;
  const t0Index = f.questions.findIndex(q => q.no === s.content.timing.t0_question_no);
  const q5 = t0Index >= 0 ? f.questions[t0Index].plays.find(p => !p.data.replay) ?? null : null;
  const T0 = q5 && calcRunningAt(q5) ? { event: q5, ms: rel(q5), during_calc: true } : null;
  const T0_unmet = T0 ? [] : q5 ? ['第05题播报前计算已结束'] : [endEvent || target2 || s.aborted ? '计算结束前没有播报到第05题' : '尚未播报到第05题'];
  const T1 = target1 ? { event: target1, ms: rel(target1), during_calc: calcRunningAt(target1) } : null;
  const finished = !!(target2 || s.aborted);
  const t2Unmet = [];
  let T2 = null;
  if (t2point) {
    if (!endEvent || endEvent.seq > t2point.seq) t2Unmet.push('按下「距目标5米」时计算仍未结束');
    else if (end[0] === 'target2') t2Unmet.push('到达终点时计算仍未结束');
    if (target2 && target2.seq < t2point.seq) t2Unmet.push('到达终点后才按「距目标5米」');
    if (!t2Unmet.length) T2 = { event: t2point, ms: rel(t2point), calc_end_reason: end[0], window_ms: target2 ? span(t2point, target2) : null, calc_end_to_t2_ms: span(endEvent, t2point) };
  } else {
    if (!target1) t2Unmet.push('未到达目标1');
    else t2Unmet.push(finished ? '到达终点前没有按「距目标5米」' : '尚未按「距目标5米」');
  }
  f.calc_end = endEvent ? { reason: end[0], event: endEvent, ms: rel(endEvent) } : null;
  f.interrupted = interrupted; f.lastPlayed = lastPlayed;
  f.target1 = target1; f.target2 = target2; f.flat = flat; f.t2point = t2point;
  f.paused = !!f.pauses.at(-1)?.open;
  f.moments = { T0, T0_unmet, T1, T1_unmet: T1 ? [] : [finished ? '到达终点前没有记录到达目标1' : '尚未到达目标1'], T2, T2_unmet: T2 ? [] : t2Unmet, final: finished };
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
    audio_failures: f.questions.filter(q => q.audio_failed).length,
    clip_plays: f.questions.filter(q => q.audio_source === 'clip').length, tts_fallback_plays: f.questions.filter(q => q.audio_source === 'tts').length,
    cross_page_clock: s.pages.length > 1,
  };
  if (target2 && t.phase === 'formal') t.phase = 'arrived';
}

/**
 * 拉丁方指定时机的眼镜信息是否应发送（服务端收件时调用，只看到目前已上传的事件）。
 * 只看「第一次」：T0＝第05题第一次播报；T1＝第一次按「到达目标1」；T2＝第一次按「距目标5米」。之后的撤销不影响已作出的决定，也不补发。
 * 返回 { status:'pending' } | { status:'triggered', event } | { status:'not_triggered', event|null, reasons }。
 */
export function messageTrigger(events, taskIndex, timing) {
  const list = [...events].sort((a, b) => a.seq - b.seq);
  const s0 = reduce(list); const t = s0.tasks[taskIndex];
  if (!t?.formal) return s0.aborted ? { status: 'not_triggered', event: null, reasons: ['任务开始前已终止'] } : { status: 'pending' };
  const content = s0.content; const qi = t.meta.bank.findIndex(q => q.no === content.timing.t0_question_no);
  const isTrigger = e => e.data.task === taskIndex && (timing === 'T0' ? e.type === 'q_play' && e.data.kind === 'formal' && e.data.i === qi && !e.data.replay
    : e.type === 'route' && e.data.mark === (timing === 'T1' ? 'target1' : 't2_point'));
  const ev = list.find(isTrigger);
  const finished = !!(t.formal.target2 || s0.aborted);
  if (!ev) {
    if (!finished && !(timing === 'T0' && t.formal.calc_end)) return { status: 'pending' };
    const m = t.formal.moments;
    return { status: 'not_triggered', event: null, reasons: timing === 'T0' ? m.T0_unmet : timing === 'T1' ? m.T1_unmet : m.T2_unmet };
  }
  const st = reduce(list.filter(e => e.seq <= ev.seq)); const f = st.tasks[taskIndex].formal;
  if (timing === 'T0') return f.moments.T0 ? { status: 'triggered', event: ev } : { status: 'not_triggered', event: ev, reasons: f.moments.T0_unmet };
  if (timing === 'T1') return { status: 'triggered', event: ev };
  if (!f.target1) return { status: 'not_triggered', event: ev, reasons: ['按下「距目标5米」时尚未到达目标1'] };
  return f.moments.T2 ? { status: 'triggered', event: ev } : { status: 'not_triggered', event: ev, reasons: f.moments.T2_unmet };
}

/** 正式任务下一步：ended / paused / await(i) / next(i) / start。供操作台决定按钮与自动播放。 */
export function formalNext(t) {
  const f = t?.formal;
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
/** 音频片段编号：练习 P-01，正式 MH01-01。预生成音频按此编号放入 audio/<材料版本>/。 */
export function clipId(kind, taskId, no) { return kind === 'practice' ? `P-${no}` : `${taskId}-${no}`; }
/**
 * 下一题何时播：上一题音频播完满 gap 毫秒，且实验员已记录上一题；两者取晚者。
 * 返回距「现在」还需等待的毫秒数（≥0）。audioEndAt 为空（音频未正常结束）时从记录时刻起算 gap。
 */
export function nextDelay(now, audioEndAt, markAt, gap) {
  const base = audioEndAt != null ? Math.max(audioEndAt + gap, markAt) : markAt + gap;
  return Math.max(0, base - now);
}
