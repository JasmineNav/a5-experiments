// A5 ML pilot（11.20，动态低负荷）：实验员操作台与服务端共用的事件归约（纯函数，无 DOM）。
// 一个会话 = 一名被试：共用情景 → 本组 3 个任务（顺序固定）→ 访谈。没有计算题、没有练习。
// P01—P03 做 ML01 → ML03（通知信息），P04—P06 做 ML05 → ML07（主动服务信息）。
// 事件只追加；撤销是新事件，原记录保留。所有派生结果（T0/T1/T2、位置、行走时间、量表步骤）都从事件重新计算。

export const EVENT_TYPES = ['session_created', 'stage', 'task_open', 'phase', 'trial_start', 't0_due', 'route', 'void_route', 'pause', 'resume', 'note', 'abort',
  'scale_plan', 'comprehension', 'interference', 'workload', 'interview'];
export const STAGES = ['intro', 'task', 'interview', 'done'];
/** 路线事件：到达目标1、进入平直路段（只记录）、距目标5米（T2）、到达目标2；landmark＝经过路标（位置辅助记录，data.key 为现场配置里的路标编号）。 */
export const ROUTE_MARKS = ['target1', 'flat_entry', 't2_point', 'target2', 'landmark'];
export const ROUTE_LABELS = { target1: '到达目标1', flat_entry: '进入平直路段', t2_point: '距目标5米（T2）', target2: '到达目标2（终点）', landmark: '经过路标' };
export const SEGMENTS = ['to_target1', 'at_target1', 'to_target2', 'after_target2'];
export const SEGMENT_LABELS = { to_target1: '起点→目标1', at_target1: '目标1门口', to_target2: '目标1→目标2', after_target2: '已到达目标2' };
export const TIMINGS = ['T0', 'T1', 'T2'];
export const PARTICIPANT_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
/** 已发出（或可能已发出）的眼镜信息状态：这些情况下任务后填写完整量表；其余（未触发、发送失败、确定未发出）只填任务负荷量表。 */
export const PRESENTED_STATUSES = ['accepted', 'unacknowledged', 'send_requested', 'unknown'];
/** T0 有效窗口的下限容差（毫秒）：平板时间戳四舍五入到 0.1 毫秒，留 1 毫秒余量。 */
export const T0_EARLY_TOLERANCE_MS = 1;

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
/** 被试所在任务组；表外编号返回 null。 */
export function groupOf(content, participant) {
  const hit = Object.entries(content.task_groups ?? {}).find(([, g]) => g.participants.includes(participant));
  return hit ? { id: hit[0], ...hit[1] } : null;
}
/** 被试要做的 3 个任务（按固定顺序）；表外编号返回 []。 */
export function tasksFor(content, participant) {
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

/**
 * 某一时刻（事件或 { page_id, mono_ms, wall_ms, seq }）距「出发」的毫秒数，扣除此前的安全暂停（未结束的暂停算到该时刻为止）。
 * 平板用它决定何时记录 T0，服务端与导出用它核对 T0 是否在出发后满 30 秒时记录。
 */
export function activeMs(f, at) {
  if (!f?.start || !at) return null;
  const total = span(f.start, at); if (total == null) return null;
  let paused = 0;
  for (const p of f.pauses) {
    if (p.start.seq >= at.seq) continue;
    const end = p.end && p.end.seq < at.seq ? p.end : at;
    paused += Math.max(0, span(p.start, end) ?? 0);
  }
  return Math.round((total - paused) * 10) / 10;
}

/** 把一组事件归约成会话状态。events 可乱序，按 seq 排序。 */
export function reduce(events) {
  const list = [...events].sort((a, b) => a.seq - b.seq);
  const created = list[0];
  if (!created || created.type !== 'session_created') throw new Error('缺少 session_created');
  const { content, site } = created.data;
  const conditions = conditionsFor(content, created.data.participant);
  const s = {
    session_id: created.session_id, participant: created.data.participant, experimenter: created.data.experimenter ?? '',
    material_version: content.material_version, site_version: site.site_version, created,
    content, site, conditions, message_type: conditions?.[0]?.type ?? null, stage: 'intro', aborted: null, event_count: list.length, last_seq: list.at(-1).seq, pages: [],
    group: groupOf(content, created.data.participant)?.id ?? null,
    tasks: tasksFor(content, created.data.participant).map((t, k) => ({ index: k, id: t.id, meta: t, condition: conditions?.[k] ?? null, opened: null, phase: null, formal: null, plan: null, comprehension: null, interference: null, workload: null })),
    current: -1, interview: null, notes: [], warnings: [],
  };
  if (!conditions) s.warnings.push(`被试编号 ${created.data.participant} 不在拉丁方表中`);
  const pages = new Set();
  for (const e of list) {
    pages.add(e.page_id);
    const d = e.data;
    const task = Number.isInteger(d.task) ? s.tasks[d.task] : undefined;
    switch (e.type) {
      case 'session_created': break;
      case 'stage':
        if (!STAGES.includes(d.to)) break;
        if (d.to === 'interview' && !s.tasks.every(t => t.phase === 'done')) { s.warnings.push(`seq ${e.seq}：3 个任务未全部完成，不能进入访谈`); break; }
        s.stage = d.to; break;
      case 'task_open': {
        if (!task) { s.warnings.push(`seq ${e.seq}：任务不存在`); break; }
        if (task.opened) break;
        if (task.index !== s.current + 1 || (s.current >= 0 && s.tasks[s.current].phase !== 'done')) { s.warnings.push(`seq ${e.seq}：任务顺序固定，不能打开 ${task.id}`); break; }
        task.opened = e; task.phase = 'scenario'; s.current = task.index; s.stage = 'task'; break;
      }
      case 'phase': if (task?.opened && task.phase === 'scenario' && d.to === 'prestart') task.phase = 'prestart'; break;
      case 'trial_start':
        if (task?.opened && !task.formal) { task.phase = 'formal'; task.formal = { start: e, route: [], pauses: [], t0_due: [] }; }
        break;
      case 't0_due': if (task?.formal) task.formal.t0_due.push(e); else s.warnings.push(`seq ${e.seq}：T0 记录不属于进行中的任务`); break;
      case 'route':
        if (!task?.formal || !ROUTE_MARKS.includes(d.mark)) break;
        if (d.mark === 'landmark' && !site.tasks?.[task.id]?.landmarks?.some(l => l.key === d.key)) { s.warnings.push(`seq ${e.seq}：路标 ${d.key} 不在现场配置中`); break; }
        task.formal.route.push({ event: e, mark: d.mark, key: d.key ?? null, voided: null }); break;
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

/**
 * 某一时刻的位置（辅助记录，不用定位设备）：所在路段 + 此前最近一次经过的路标。
 * 路段按「到达目标1」「到达目标2」两条有效记录划分；时刻本身就是「到达目标1」时记为目标1门口。
 */
export function positionAt(s, t, e) {
  const f = t.formal; if (!f || !e) return null;
  const target1 = f.target1, target2 = f.target2;
  const segment = target1 && e.id === target1.id ? 'at_target1' : target2 && target2.seq <= e.seq ? 'after_target2' : target1 && target1.seq < e.seq ? 'to_target2' : 'to_target1';
  const lm = f.route.filter(r => r.mark === 'landmark' && !r.voided && r.event.seq < e.seq).at(-1) ?? null;
  const cfg = lm ? s.site.tasks?.[t.id]?.landmarks?.find(l => l.key === lm.key) : null;
  return {
    segment, segment_label: SEGMENT_LABELS[segment],
    last_landmark: lm ? { key: lm.key, label: cfg?.label ?? lm.key, segment: cfg?.segment ?? null, elapsed_ms: span(f.start, lm.event) } : null,
    since_landmark_ms: lm ? span(lm.event, e) : null,
  };
}

function derive(s, t, last) {
  const f = t.formal, start = f.start, rel = e => span(start, e);
  const valid = f.route.filter(r => !r.voided);
  const first = mark => valid.find(r => r.mark === mark)?.event ?? null;
  const target1 = first('target1'), target2 = first('target2');
  // 平直路段与「距目标5米」只认到达目标1之后的记录
  const after1 = mark => target1 ? valid.find(r => r.mark === mark && r.event.seq > target1.seq)?.event ?? null : null;
  const flat = after1('flat_entry'), t2point = after1('t2_point');
  f.target1 = target1; f.target2 = target2; f.flat = flat; f.t2point = t2point;
  const finished = !!(target2 || s.aborted);
  const stopAt = target2 ?? s.aborted ?? last;
  let pauseMs = 0;
  for (const p of f.pauses) pauseMs += Math.max(0, span(p.start, p.end ?? stopAt) ?? 0);
  const t0After = s.content.timing.t0_after_start_ms, t0Late = s.content.timing.t0_max_late_ms;
  const moment = (e, extra = {}) => ({ event: e, ms: rel(e), active_ms: activeMs(f, e), wall_ms: e.wall_ms, position: positionAt(s, t, e), ...extra });
  // T0：出发后满 30 秒（不含暂停）由平板自动记录；只认第一条记录，且须在 30 秒之后 t0_max_late_ms 以内
  const due = f.t0_due[0] ?? null;
  let T0 = null; const T0_unmet = [];
  if (due) {
    const a = activeMs(f, due);
    if (target2 && target2.seq < due.seq) T0_unmet.push('到达终点后才记录 T0');
    else if (a == null || a < t0After - T0_EARLY_TOLERANCE_MS) T0_unmet.push(`T0 记录早于出发后 ${t0After / 1000} 秒（实际 ${a == null ? '—' : (a / 1000).toFixed(1)} 秒）`);
    else if (a > t0After + t0Late) T0_unmet.push(`T0 记录晚于出发后 ${t0After / 1000} 秒 ${((a - t0After) / 1000).toFixed(1)} 秒（页面当时可能没有在运行），超过 ${t0Late / 1000} 秒上限`);
    else T0 = moment(due, { late_ms: Math.round((a - t0After) * 10) / 10 });
  } else T0_unmet.push(finished ? `到达终点前未满 ${t0After / 1000} 秒（不含暂停）或平板没有记录 T0` : `尚未到出发后 ${t0After / 1000} 秒`);
  const T1 = target1 ? moment(target1, { point: `目标1 ${t.meta.route.target1}` }) : null;
  const t2Unmet = []; let T2 = null;
  if (t2point) {
    if (target2 && target2.seq < t2point.seq) t2Unmet.push('到达终点后才按「距目标5米」');
    else { const p = s.site.tasks?.[t.id]?.t2_point; T2 = moment(t2point, { point: p ? `${p.label}（${p.description}）` : '距目标5米', window_ms: target2 ? span(t2point, target2) : null, flat_entry_ms: flat ? rel(flat) : null }); }
  } else if (!target1) t2Unmet.push(finished ? '未到达目标1' : '尚未到达目标1');
  else t2Unmet.push(finished ? '到达终点前没有按「距目标5米」' : '尚未按「距目标5米」');
  f.paused = !!f.pauses.at(-1)?.open;
  f.moments = { T0, T0_unmet: T0 ? [] : T0_unmet, T1, T1_unmet: T1 ? [] : [finished ? '到达终点前没有记录到达目标1' : '尚未到达目标1'], T2, T2_unmet: T2 ? [] : t2Unmet, final: finished };
  // 行走时间（毫秒）：总时长与各段，含暂停与扣除暂停两种
  const act = e => (e ? activeMs(f, e) : null);
  f.stats = {
    target1_ms: target1 ? rel(target1) : null, target2_ms: target2 ? rel(target2) : null, target1_to_target2_ms: target1 && target2 ? span(target1, target2) : null,
    target1_excl_pause_ms: act(target1), target2_excl_pause_ms: act(target2), target1_to_target2_excl_pause_ms: target1 && target2 ? Math.round((act(target2) - act(target1)) * 10) / 10 : null,
    flat_entry_ms: flat ? rel(flat) : null, t2_point_ms: t2point ? rel(t2point) : null,
    pause_count: f.pauses.length, pause_total_ms: Math.round(pauseMs * 10) / 10,
    trial_ms: target2 ? rel(target2) : null, trial_excl_pause_ms: act(target2),
    landmarks_marked: valid.filter(r => r.mark === 'landmark').length, voided_route: f.route.filter(r => r.voided).length,
    cross_page_clock: s.pages.length > 1,
  };
  if (target2 && t.phase === 'formal') t.phase = 'arrived';
}

/**
 * 拉丁方指定时机的眼镜信息是否应发送（服务端收件时调用，只看到目前已上传的事件）。
 * 只看「第一次」：T0＝第一条 T0 记录（平板在出发后满 30 秒自动记录）；T1＝第一次按「到达目标1」；T2＝第一次按「距目标5米」。之后的撤销不影响已作出的决定，也不补发。
 * 返回 { status:'pending' } | { status:'triggered', event } | { status:'not_triggered', event|null, reasons }。
 */
export function messageTrigger(events, taskIndex, timing) {
  const list = [...events].sort((a, b) => a.seq - b.seq);
  const s0 = reduce(list); const t = s0.tasks[taskIndex];
  if (!t?.formal) return s0.aborted ? { status: 'not_triggered', event: null, reasons: ['任务开始前已终止'] } : { status: 'pending' };
  const isTrigger = e => e.data.task === taskIndex && (timing === 'T0' ? e.type === 't0_due' : e.type === 'route' && e.data.mark === (timing === 'T1' ? 'target1' : 't2_point'));
  const ev = list.find(isTrigger);
  const finished = !!(t.formal.target2 || s0.aborted);
  if (!ev) {
    if (!finished) return { status: 'pending' };
    const m = t.formal.moments;
    return { status: 'not_triggered', event: null, reasons: timing === 'T0' ? m.T0_unmet : timing === 'T1' ? m.T1_unmet : m.T2_unmet };
  }
  const st = reduce(list.filter(e => e.seq <= ev.seq)); const f = st.tasks[taskIndex].formal;
  if (timing === 'T0') return f.moments.T0 ? { status: 'triggered', event: ev } : { status: 'not_triggered', event: ev, reasons: f.moments.T0_unmet };
  if (timing === 'T1') return { status: 'triggered', event: ev };
  if (!f.target1) return { status: 'not_triggered', event: ev, reasons: ['按下「距目标5米」时尚未到达目标1'] };
  return f.moments.T2 ? { status: 'triggered', event: ev } : { status: 'not_triggered', event: ev, reasons: f.moments.T2_unmet };
}

/** 平板：本任务是否还需要自动记录 T0，以及还要等多少毫秒（不含暂停）。已记录、已到终点、暂停中、未出发时返回 null。 */
export function t0Wait(s, t, now) {
  const f = t?.formal;
  if (!f || f.t0_due.length || f.target2 || f.paused || s.aborted) return null;
  const a = activeMs(f, now); if (a == null) return null;
  return Math.max(0, s.content.timing.t0_after_start_ms - a);
}
