import { allTasks, allInterferenceKeys, interferenceItems, interferenceSections, parseCondition, progressNodes, TIMINGS, CONDITIONS } from './content.ts';
import type { Content, ConditionCode, MatchKind, MessageType, Option, Q2, SlTask, Timing } from './content.ts';
/**
 * A5 SL pilot（11.17）纯状态机：练习 + SL01—SL03（顺序固定）。界面沿用 pilot3sl：情景 → 第一步排序与筛选（确认后不能返回）→ 第二步登记表 → 已提交；
 * 正式任务提交后依次填理解题、干扰量表（理解题第1题选「没有注意到」时跳过）、任务负荷量表；3 个任务结束后一次访谈。
 * 每个正式任务按 3 阶拉丁方在 T0/T1/T2 之一发一条眼镜信息（P01—P03 通知，P04—P06 主动服务）；练习不发。
 * 本模块不调用适配器：发送由 store 在同一事务落盘后异步执行。
 */
export type Stage = 'scenario' | 'stage1' | 'stage2' | 'submitted' | 'comprehension' | 'interference' | 'workload' | 'done';
export interface TaskMeta {
  id: string; title: string; practice: boolean; formal_number: number | null; formal_count: number;
  condition: ConditionCode | null; message_type: MessageType | null; message: { id: string; text: string } | null; comprehension_q2: Q2 | null;
}
export interface MessagePlan {
  timing: Timing; message_id: string; text: string; request_id: string; rule: string; due_ms: number | null;
  triggered_ms: number | null; reference_ms: number | null; trigger_stage: Stage | null;
  not_triggered: { reason: string; elapsed_ms: number; stage: Stage } | null;
  dismiss: { press_id: string; elapsed_ms: number; from_trigger_ms: number; stage: Stage; client: unknown } | null;
}
export interface Trial {
  task: TaskMeta;
  order: (number | null)[]; selected: number[];
  records: { notice: number; values: Record<string, string> }[] | null;
  times: { scenario_opened_ms: number | null; stage1_started_ms: number | null; stage1_confirmed_ms: number | null; stage2_submitted_ms: number | null; continued_ms: number | null };
  counts: { sort_changes: number; select_changes: number; field_changes: number; rejected_confirms: number; rejected_submits: number };
  t0_point_ms: number | null; t1_point_ms: number | null; t2_point_ms: number | null;
  t2_field: { record: number; field: string; notice: number } | null;
  message: MessagePlan | null;
  comprehension: { q1: string; q2: string } | null;
  interference: Record<string, number> | null; interference_skipped: { reason: string } | null;
  workload: Record<string, number> | null;
  questionnaire_started_ms: number | null; questionnaire_finished_ms: number | null;
}
export interface Config { conditions: Record<string, ConditionCode>; message_type: MessageType; delivery_source: 'mock' | 'device'; device_id: string | null }
export interface State {
  schema_version: 1; experiment: 'A5-SL-1117'; material_version: string; id: string; participant: string; config: Config;
  trials: Trial[]; index: number; stage: Stage; revision: number; elapsed_ms: number; created_at: string;
  deleted?: { deleted_at: string; reason: string };
}
export type Action =
  { type: 'start' } | { type: 'sort'; slot: number; notice: number | null } | { type: 'select'; notice: number; checked: boolean } |
  { type: 'confirm_stage1' } | { type: 'field'; record: number; field: string; value: string } | { type: 'submit_stage2' } | { type: 'continue' } |
  { type: 'comprehension'; q1: string; q2: string } | { type: 'interference'; values: Record<string, number> } | { type: 'workload'; values: Record<string, number> };
export interface Event { type: string; elapsed_ms: number; task_id: string; stage?: Stage; data: unknown }

/** 被试编号 → 各任务条件；表外编号明确报错。 */
export function conditionsFor(content: Content, participant: string): Record<string, ConditionCode> {
  if (typeof participant !== 'string' || !/^[A-Za-z0-9_-]{1,20}$/.test(participant)) throw new Error('被试编号只能用字母、数字、下划线或短横线（1—20 位），如 P01。');
  const row = content.participant_conditions[participant];
  if (!row) throw new Error(`被试编号 ${participant} 不在分配表内：本 pilot 只有 ${Object.keys(content.participant_conditions).join('、')}。`);
  return { ...row };
}
export function taskOf(c: Content, t: Trial | string): SlTask {
  const id = typeof t === 'string' ? t : t.task.id;
  const task = allTasks(c).find(x => x.id === id); if (!task) throw new Error(`材料中找不到任务 ${id}。`);
  return task;
}
export const requestId = (sessionId: string, task: TaskMeta) => `sl1117-${sessionId}-${task.id}-${task.message!.id}`;
export function taskSequence(content: Content, conditions: Record<string, ConditionCode>): TaskMeta[] {
  const formal_count = content.tasks.length;
  const practice: TaskMeta = { id: content.practice.id, title: content.practice.title, practice: true, formal_number: null, formal_count, condition: null, message_type: null, message: null, comprehension_q2: null };
  return [practice, ...content.tasks.map((t, i) => {
    const condition = conditions[t.id], { message_type } = parseCondition(condition), m = t.messages![message_type];
    return { id: t.id, title: t.title, practice: false, formal_number: i + 1, formal_count, condition, message_type, message: { id: m.id, text: m.text }, comprehension_q2: structuredClone(m.comprehension_q2) };
  })];
}
export function initial(id: string, participant: string, content: Content, delivery: { source: 'mock' | 'device'; device_id: string | null }, at: string): State {
  const conditions = conditionsFor(content, participant);
  const message_type = parseCondition(Object.values(conditions)[0]).message_type;
  const state: State = { schema_version: 1, experiment: 'A5-SL-1117', material_version: content.material_version, id, participant, created_at: at,
    config: { conditions, message_type, delivery_source: delivery.source, device_id: delivery.device_id }, index: 0, stage: 'scenario', revision: 0, elapsed_ms: 0,
    trials: taskSequence(content, conditions).map(task => {
      const timing = task.condition ? parseCondition(task.condition).timing : null;
      return { task, order: taskOf(content, task.id).notices.map(() => null), selected: [], records: null,
        times: { scenario_opened_ms: null, stage1_started_ms: null, stage1_confirmed_ms: null, stage2_submitted_ms: null, continued_ms: null },
        counts: { sort_changes: 0, select_changes: 0, field_changes: 0, rejected_confirms: 0, rejected_submits: 0 },
        t0_point_ms: null, t1_point_ms: null, t2_point_ms: null, t2_field: null,
        message: task.message && timing ? { timing, message_id: task.message.id, text: task.message.text, request_id: requestId(id, task), rule: content.timings[timing].rule,
          due_ms: null, triggered_ms: null, reference_ms: null, trigger_stage: null, not_triggered: null, dismiss: null } : null,
        comprehension: null, interference: null, interference_skipped: null, workload: null, questionnaire_started_ms: null, questionnaire_finished_ms: null };
    }) };
  state.trials[0].times.scenario_opened_ms = 0;
  return state;
}

export const SUBMITTED: Stage[] = ['submitted', 'comprehension', 'interference', 'workload', 'done'];
/** 只在分配到的时机触发；已触发或已判定未触发的绝不再触发（刷新、恢复、重连、重启都不重发）。 */
function fire(state: State, index: number, timing: Timing, now: number, reference: number, events: Event[]) {
  const t = state.trials[index], m = t.message;
  if (!m || m.timing !== timing || m.triggered_ms !== null || m.not_triggered) return false;
  m.triggered_ms = now; m.reference_ms = reference; m.trigger_stage = index === state.index ? state.stage : 'done';
  events.push({ type: 'glasses_triggered', elapsed_ms: now, task_id: t.task.id, stage: m.trigger_stage, data: {
    timing, condition: t.task.condition, rule: m.rule, request_id: m.request_id, message_id: m.message_id, reference_elapsed_ms: reference, trigger_elapsed_ms: now,
    deviation_ms: now - reference, stage_at_trigger: m.trigger_stage, delivery_source: state.config.delivery_source } });
  return true;
}
/**
 * T0 计时：第一步页面首次打开起服务器单调时钟满 delay_ms（30 秒）。到点时只要本任务登记表还没提交，无论在第一步还是第二步都发送，
 * 并记录当时页面；到点前已提交则不发送，记 not_triggered。
 */
export function due(state: State, now: number, t0DelayMs: number): { events: Event[]; triggered: number[] } {
  const events: Event[] = [], triggered: number[] = [];
  for (const [index, t] of state.trials.entries()) {
    if (t.task.practice || t.times.stage1_started_ms === null) continue;
    const point = t.times.stage1_started_ms + t0DelayMs;
    if (t.t0_point_ms === null && now >= point) {
      t.t0_point_ms = point;
      events.push({ type: 't0_point_reached', elapsed_ms: now, task_id: t.task.id, data: { point_elapsed_ms: point, observed_elapsed_ms: now,
        stage_at_observation: index === state.index ? state.stage : 'trial_finished', condition: t.task.condition } });
    }
    const m = t.message;
    if (!m || m.timing !== 'T0' || m.triggered_ms !== null || m.not_triggered || now < point) continue;
    if (index !== state.index || SUBMITTED.includes(state.stage)) {
      m.not_triggered = { reason: 'task_already_submitted_before_t0', elapsed_ms: now, stage: index === state.index ? state.stage : 'done' };
      events.push({ type: 'glasses_not_triggered', elapsed_ms: now, task_id: t.task.id, data: { timing: 'T0', ...m.not_triggered, due_elapsed_ms: point } });
    } else if (fire(state, index, 'T0', now, point, events)) triggered.push(index);
  }
  return { events, triggered };
}
/** 第二步登记表的信息顺序：被试自己选中的信息按时间先后排列（与原型 SL02/SL03 一致，三个任务统一）。 */
export const recordNotices = (task: SlTask, selected: number[]) => task.notices.filter(n => selected.includes(n.id)).sort((a, b) => a.sort_value < b.sort_value ? -1 : 1).map(n => n.id);
/** 第一步可确认的条件：全部位置都排了、无重复，且正好选了规定条数。 */
export function stage1Problem(task: SlTask, t: Trial, item = '信息'): string | null {
  const filled = t.order.filter((x): x is number => x !== null);
  if (filled.length !== task.notices.length) return `请把 ${task.notices.length} 条${item}都排进右侧（已排 ${filled.length} 条）。`;
  if (new Set(filled).size !== filled.length) return `每条${item}只能排一次，请检查重复的编号。`;
  if (t.selected.length !== task.stage1.select_count) return `请选出 ${task.stage1.select_count} 条${item}（已选 ${t.selected.length} 条）。`;
  return null;
}
function validRatings(values: unknown, keys: string[]) {
  return !!values && typeof values === 'object' && !Array.isArray(values) && Object.keys(values).length === keys.length &&
    keys.every(k => Number.isInteger((values as Record<string, unknown>)[k]) && (values as Record<string, number>)[k] >= 1 && (values as Record<string, number>)[k] <= 7);
}
export function transition(previous: State, action: Action, now: number, c: Content): { state: State; events: Event[]; triggered: number[]; rejected: string | null } {
  const state = structuredClone(previous);
  if (state.stage === 'done') throw new Error('任务已全部完成。');
  const pre = due(state, now, c.timings.T0.delay_ms!);
  const events = pre.events, triggered = [...pre.triggered];
  const index = state.index, t = state.trials[index], task = taskOf(c, t), item = c.labels.item;
  const emit = (type: string, data: Record<string, unknown> = {}) => events.push({ type, elapsed_ms: now, task_id: t.task.id, stage: state.stage, data });
  const expect = (stage: Stage) => { if (state.stage !== stage) throw new Error(stage === 'stage1' && ['stage2', 'submitted'].includes(state.stage) ? '第一步已确认完成，不能返回修改。' : '当前页面不能进行此操作，请刷新。'); };
  const done = (rejected: string | null = null) => { state.elapsed_ms = Math.max(state.elapsed_ms, now); state.revision++; return { state, events, triggered, rejected }; };
  switch (action?.type) {
    case 'start': {
      expect('scenario'); state.stage = 'stage1'; t.times.stage1_started_ms = now;
      if (t.message?.timing === 'T0') t.message.due_ms = now + c.timings.T0.delay_ms!;
      emit('stage1_started', { t0_due_elapsed_ms: t.message?.due_ms ?? null }); break;
    }
    case 'sort': {
      expect('stage1');
      if (!Number.isInteger(action.slot) || action.slot < 0 || action.slot >= task.notices.length) throw new Error('排序位置无效。');
      if (action.notice !== null && !task.notices.some(n => n.id === action.notice)) throw new Error(`${item}编号无效。`);
      t.order[action.slot] = action.notice; t.counts.sort_changes++;
      emit('sort_changed', { slot: action.slot, notice: action.notice, filled_count: t.order.filter(x => x !== null).length, order: [...t.order] });
      break;
    }
    case 'select': {
      expect('stage1');
      if (!task.notices.some(n => n.id === action.notice) || typeof action.checked !== 'boolean') throw new Error('选择无效。');
      // 只选 1 条时为单选：选中新的即替换原选择。
      const set = new Set(task.stage1.select_count === 1 && action.checked ? [] : t.selected); if (action.checked) set.add(action.notice); else set.delete(action.notice);
      t.selected = [...set].sort((a, b) => a - b); t.counts.select_changes++;
      emit('selection_changed', { notice: action.notice, checked: action.checked, selected: [...t.selected] });
      break;
    }
    case 'confirm_stage1': {
      expect('stage1');
      const problem = stage1Problem(task, t, item);
      if (problem) { t.counts.rejected_confirms++; emit('stage1_confirm_rejected', { reason: problem }); return done(problem); }
      t.times.stage1_confirmed_ms = now;
      t.records = recordNotices(task, t.selected).map(notice => ({ notice, values: Object.fromEntries(task.record_fields.map(f => [f.key, ''])) }));
      emit('stage1_confirmed', { order: [...t.order], selected: [...t.selected], record_notices: t.records.map(r => r.notice), score: scoreStage1(task, t) });
      if (!t.task.practice) {
        t.t1_point_ms = now; emit('t1_point_reached', { rule: c.timings.T1.rule, condition: t.task.condition });
        if (fire(state, index, 'T1', now, now, events)) triggered.push(index);
      }
      // T1 在确认被接受的同一刻触发（触发页面记为 stage1），随后进入第二步。
      state.stage = 'stage2'; emit('stage2_started');
      break;
    }
    case 'field': {
      expect('stage2');
      const r = t.records![action.record], keys = task.record_fields.map(f => f.key);
      if (!r || !keys.includes(action.field) || typeof action.value !== 'string' || action.value.length > 100) throw new Error('登记表输入无效。');
      const was = r.values[action.field];
      r.values[action.field] = action.value; t.counts.field_changes++;
      emit('field_changed', { record: action.record, notice: r.notice, field: action.field, value: action.value, first_nonempty: !was.trim() && !!action.value.trim() });
      if (!t.task.practice && t.t2_point_ms === null && action.record === 0 && action.field === keys[2] && action.value.trim()) {
        t.t2_point_ms = now; t.t2_field = { record: 1, field: action.field, notice: r.notice };
        emit('t2_point_reached', { rule: c.timings.T2.rule, record: 1, field: action.field, notice: r.notice, value: action.value, condition: t.task.condition });
        if (fire(state, index, 'T2', now, now, events)) triggered.push(index);
      }
      break;
    }
    case 'submit_stage2': {
      expect('stage2');
      const empty = t.records!.flatMap((r, i) => task.record_fields.filter(f => !r.values[f.key].trim()).map(f => `${i + 1}-${f.key}`));
      if (empty.length) { t.counts.rejected_submits++; emit('stage2_submit_rejected', { empty }); return done('请把登记表每一格都填写完整后再提交。'); }
      t.times.stage2_submitted_ms = now; emit('stage2_submitted', { records: structuredClone(t.records), score: score(task, t) });
      state.stage = 'submitted';
      const m = t.message;
      if (m && m.timing === 'T0' && m.triggered_ms === null && !m.not_triggered) {
        m.not_triggered = { reason: 'task_submitted_before_t0_due', elapsed_ms: now, stage: 'stage2' };
        emit('glasses_not_triggered', { timing: 'T0', ...m.not_triggered, due_elapsed_ms: m.due_ms });
      }
      break;
    }
    case 'continue': {
      expect('submitted'); t.times.continued_ms = now;
      if (t.task.practice) advance(state, now, events, t, c);
      else { state.stage = 'comprehension'; t.questionnaire_started_ms = now; emit('questionnaire_opened', { section: 'comprehension' }); }
      break;
    }
    case 'comprehension': {
      expect('comprehension');
      const q1 = c.questionnaire.comprehension.q1, q2 = t.task.comprehension_q2!;
      if (!q1.options.some(o => o.key === action.q1) || !q2.options.some(o => o.key === action.q2)) throw new Error('请回答两道理解题。');
      t.comprehension = { q1: action.q1, q2: action.q2 };
      emit('comprehension_answered', { q1: action.q1, q2: action.q2, q2_correct: action.q2 === q2.correct, q2_unsure: action.q2 === q2.unsure });
      if (action.q1 === q1.skip_interference_on) {
        t.interference_skipped = { reason: 'comprehension_q1_not_noticed' };
        emit('interference_skipped', { reason: 'comprehension_q1_not_noticed', q1: action.q1 });
        state.stage = 'workload'; emit('questionnaire_opened', { section: 'workload' });
      } else { state.stage = 'interference'; emit('questionnaire_opened', { section: 'interference' }); }
      break;
    }
    case 'interference': {
      expect('interference');
      if (!validRatings(action.values, interferenceItems(c, t.task.message_type!).map(i => i.key))) throw new Error('请完成干扰量表全部 6 题（1—7）。');
      t.interference = { ...action.values }; emit('interference_answered', t.interference);
      state.stage = 'workload'; emit('questionnaire_opened', { section: 'workload' });
      break;
    }
    case 'workload': {
      expect('workload');
      if (!validRatings(action.values, c.questionnaire.workload.items.map(i => i.key))) throw new Error('请完成任务负荷量表全部 6 题（1—7）。');
      t.workload = { ...action.values }; t.questionnaire_finished_ms = now; emit('workload_answered', t.workload);
      advance(state, now, events, t, c);
      break;
    }
    default: throw new Error('未知操作。');
  }
  return done();
}
function advance(state: State, now: number, events: Event[], t: Trial, c: Content) {
  events.push({ type: 'trial_finished', elapsed_ms: now, task_id: t.task.id, stage: state.stage, data: summary(t, c) });
  if (state.index + 1 >= state.trials.length) { state.stage = 'done'; events.push({ type: 'session_finished', elapsed_ms: now, task_id: t.task.id, stage: 'done', data: {} }); return; }
  const next = state.trials[++state.index]; state.stage = 'scenario'; next.times.scenario_opened_ms = now;
  events.push({ type: 'scenario_opened', elapsed_ms: now, task_id: next.task.id, stage: 'scenario', data: { condition: next.task.condition } });
}

/* ---------- 评分：格式宽松（空白、全角、书名号、横线、冒号、补零、日期写法、V 前缀、单位），内容严格；原始输入照存 ---------- */
const FULL = (s: string) => s.replace(/[\uFF01-\uFF5E]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0)).replace(/\u3000/g, ' ');
export function normalize(kind: MatchKind, raw: string): string {
  let s = FULL(String(raw ?? '')).replace(/\s+/g, '').replace(/[。．.，,;；]+$/, '');
  if (kind === 'text') return s.replace(/[《》〈〉“”"'‘’「」『』]/g, '');
  if (kind === 'time_range') {
    s = s.replace(/[—–―‐‑‒−~～至到]+|-+/g, '-').replace(/：/g, ':');
    const m = s.match(/^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/);
    return m ? `${m[1].padStart(2, '0')}:${m[2]}-${m[3].padStart(2, '0')}:${m[4]}` : s;
  }
  if (kind === 'date') {
    const m = s.match(/^(\d{1,2})(?:月|\/|\.|-)(\d{1,2})日?$/);
    return m ? `${Number(m[1])}月${Number(m[2])}日` : s;
  }
  if (kind === 'datetime') {
    s = s.replace(/：/g, ':');
    const m = s.match(/^(\d{1,2})(?:月|\/|\.|-)(\d{1,2})日?(?:前)?(\d{1,2}):(\d{2})(?:前)?$/);
    return m ? `${Number(m[1])}月${Number(m[2])}日${m[3].padStart(2, '0')}:${m[4]}` : s;
  }
  if (kind === 'version') { const m = s.match(/^(?:v|V|版本)?(\d+(?:\.\d+)*)$/); return m ? m[1] : s.toLowerCase(); }
  /* quantity */ const m = s.match(/^(\d+)(?:\D{0,3})$/); return m ? String(Number(m[1])) : s;
}
export function fieldCorrect(task: SlTask, notice: number, key: string, value: string) {
  const f = task.record_fields.find(x => x.key === key)!, answer = task.answers.records[String(notice)];
  if (!answer) return false;
  const accepted = [answer[key], ...(task.answers.accept?.[String(notice)]?.[key] ?? [])].map(x => normalize(f.match, x));
  return accepted.includes(normalize(f.match, value));
}
function scoreStage1(task: SlTask, t: Trial) {
  const a = task.answers, positions = a.order.map((id, i) => t.order[i] === id), hits = t.selected.filter(id => a.selected.includes(id)).length;
  return { order: { response: [...t.order], answer: [...a.order], exact: positions.every(Boolean), positions_correct: positions.filter(Boolean).length, positions_total: a.order.length },
    selection: { response: [...t.selected], answer: [...a.selected], exact: hits === a.selected.length && t.selected.length === a.selected.length, hits } };
}
export function score(task: SlTask, t: Trial) {
  const a = task.answers, s1 = scoreStage1(task, t), expectedNotices = recordNotices(task, a.selected), keys = task.record_fields.map(f => f.key);
  const records = (t.records ?? []).map((r, i) => {
    const answer = a.records[String(r.notice)];
    const fields = Object.fromEntries(task.record_fields.map(f => [f.key, { value: r.values[f.key], normalized: normalize(f.match, r.values[f.key]), match: f.match,
      expected: answer?.[f.key] ?? null, correct: fieldCorrect(task, r.notice, f.key, r.values[f.key]) }]));
    return { record: i + 1, notice: r.notice, target_notice: answer !== undefined, expected_notice_in_position: expectedNotices[i] ?? null, fields, correct_fields: keys.filter(k => fields[k].correct).length };
  });
  const totalFields = a.selected.length * keys.length, correctFields = records.reduce((s, r) => s + r.correct_fields, 0);
  return { ...s1, records: { items: records, correct_fields: correctFields, total_fields: totalFields, accuracy: totalFields ? correctFields / totalFields : null, all_correct: correctFields === totalFields },
    all_correct: s1.order.exact && s1.selection.exact && correctFields === totalFields };
}
export function durations(t: Trial) {
  const d = (a: number | null, b: number | null) => a === null || b === null ? null : b - a;
  return { scenario_ms: d(t.times.scenario_opened_ms, t.times.stage1_started_ms), stage1_ms: d(t.times.stage1_started_ms, t.times.stage1_confirmed_ms),
    stage2_ms: d(t.times.stage1_confirmed_ms, t.times.stage2_submitted_ms), task_ms: d(t.times.stage1_started_ms, t.times.stage2_submitted_ms),
    questionnaire_ms: d(t.questionnaire_started_ms, t.questionnaire_finished_ms) };
}
/** 每任务导出摘要。干扰量表固定输出两类信息用到的全部 7 列：timeliness（通知）与 help_still_needed（主动服务）分列，不适用的列记 not_applicable。 */
export function summary(t: Trial, content: Content) {
  const task = taskOf(content, t), q2 = t.task.comprehension_q2;
  const used = t.task.message_type ? interferenceItems(content, t.task.message_type).map(i => i.key) : [];
  const interference = t.task.practice ? null : Object.fromEntries(allInterferenceKeys(content).map(key => [key,
    !used.includes(key) ? { value: 'not_applicable', reason: `not_asked_for_${t.task.message_type}` }
      : t.interference_skipped ? { value: 'skipped', reason: t.interference_skipped.reason } : t.interference ? { value: t.interference[key] } : { value: null }]));
  const parsed = t.task.condition ? parseCondition(t.task.condition) : null;
  return {
    task_id: t.task.id, title: t.task.title, practice: t.task.practice, formal_number: t.task.formal_number,
    condition: t.task.condition, condition_label: t.task.condition ? content.conditions[t.task.condition] : null,
    assigned_timing: parsed?.timing ?? null, message_type: parsed?.message_type ?? null,
    message: t.message ? { message_id: t.message.message_id, text: t.message.text, request_id: t.message.request_id, rule: t.message.rule,
      planned_reference_ms: t.message.timing === 'T0' ? t.message.due_ms : t.message.reference_ms,
      triggered_ms: t.message.triggered_ms, deviation_ms: t.message.triggered_ms === null || t.message.reference_ms === null ? null : t.message.triggered_ms - t.message.reference_ms,
      trigger_stage: t.message.trigger_stage, not_triggered: t.message.not_triggered, space_dismiss: t.message.dismiss } : null,
    timing_points: t.task.practice ? null : { t0_point_ms: t.times.stage1_started_ms === null ? null : t.times.stage1_started_ms + content.timings.T0.delay_ms!, t0_point_observed: t.t0_point_ms !== null,
      t1_point_ms: t.t1_point_ms, t2_point_ms: t.t2_point_ms, t2_field: t.t2_field },
    times: t.times, durations: durations(t), counts: t.counts, record_fields: task.record_fields.map(f => ({ key: f.key, label: f.label, match: f.match })),
    score: score(task, t),
    questionnaire: t.task.practice ? null : {
      comprehension: { q1: t.comprehension?.q1 ?? null, q2: t.comprehension?.q2 ?? null, q2_correct_key: q2?.correct ?? null,
        q2_correct: t.comprehension ? t.comprehension.q2 === q2?.correct : null, q2_unsure: t.comprehension ? t.comprehension.q2 === q2?.unsure : null },
      interference, interference_skipped: t.interference_skipped,
      workload: Object.fromEntries(content.questionnaire.workload.items.map(i => [i.key, { value: t.workload?.[i.key] ?? null }])),
      started_ms: t.questionnaire_started_ms, finished_ms: t.questionnaire_finished_ms },
  };
}
const publicOptions = (options: Option[]) => options.map(o => ({ key: o.key, text: o.text }));
/** 结束页给主试看的条件清单（被试作答期间不出现）。 */
export function conditionList(state: State, content: Content) {
  return state.trials.filter(t => !t.task.practice).map(t => {
    const p = parseCondition(t.task.condition!);
    return { task_id: t.task.id, title: t.task.title, condition: t.task.condition, label: content.conditions[t.task.condition!],
      message_type: p.message_type, message_type_label: content.message_types[p.message_type], timing: p.timing,
      message_id: t.message?.message_id ?? null, message_text: t.message?.text ?? null,
      delivered: t.message ? (t.message.triggered_ms !== null ? 'triggered' : t.message.not_triggered ? 'not_triggered' : 'pending') : 'none' };
  });
}
/** 公开视图：不含标准答案、排序依据、理解题正确项与条件；消息原文只在干扰量表页回顾时给出。 */
export function view(state: State, content: Content, glasses: unknown = null) {
  const t = state.trials[state.index], task = taskOf(content, t), q = content.questionnaire;
  const notices = task.notices.map(({ sort_value: _s, ...n }) => n);
  return { id: state.id, participant: state.participant, stage: state.stage, revision: state.revision, experiment: state.experiment, material_version: state.material_version,
    trial_number: state.index + 1, trial_count: state.trials.length, practice: t.task.practice,
    task_label: t.task.practice ? null : `任务 ${t.task.formal_number}/${t.task.formal_count}`,
    task: { id: task.id, title: task.title, scenario: task.scenario, stage1: task.stage1, stage2: task.stage2, record_title: task.record_title, notices },
    progress: { enabled: content.progress.enabled, nodes: progressNodes(content, task) }, record_fields: task.record_fields.map(({ key, label, placeholder }) => ({ key, label, placeholder })),
    labels: content.labels, order: t.order, selected: t.selected, records: t.records,
    ...(state.stage === 'comprehension' ? { comprehension: { title: q.comprehension.title, instruction: q.comprehension.instruction,
      q1: { question: q.comprehension.q1.question, options: publicOptions(q.comprehension.q1.options) },
      q2: { question: t.task.comprehension_q2!.question, options: publicOptions(t.task.comprehension_q2!.options) } } } : {}),
    ...(state.stage === 'interference' ? { interference: { title: q.interference.title, review_hint: q.interference.review_hint, anchors: q.interference.anchors,
      scenario: task.scenario, message_text: t.message!.text, sections: interferenceSections(content, t.task.message_type!) } } : {}),
    ...(state.stage === 'workload' ? { workload: { title: q.workload.title, anchors: q.workload.anchors, items: q.workload.items } } : {}),
    ...(state.stage === 'done' ? { experimenter: { conditions: conditionList(state, content), message_type: state.config.message_type,
      message_type_label: content.message_types[state.config.message_type], interview: { note: content.interview.note,
        sections: content.interview.sections.filter(s => !s.only || s.only === state.config.message_type) } } } : {}),
    glasses };
}
export { TIMINGS, CONDITIONS };
