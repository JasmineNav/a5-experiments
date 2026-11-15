import { RECORD_KEYS, labelsOf } from './content.ts';
import type { Content, RecordAnswer, SlTask } from './content.ts';

/** A5 pilot 3（3）SL 纯状态机：练习 + 正式任务；第一阶段排序与选择，确认后不能返回；第二阶段照着选中的通知填登记表；正式任务后两个阶段分别打负荷分。 */
export type Stage = 'scenario' | 'stage1' | 'stage2' | 'submitted' | 'questionnaire' | 'done';
export type RecordKey = typeof RECORD_KEYS[number];
export interface Candidates {
  T0: { elapsed_ms: number; filled_count: number; slot: number; notice: number } | null;
  T1: { elapsed_ms: number } | null;
  T2: { elapsed_ms: number; record: number; field: string } | null;
}
export interface Trial {
  task_id: string; practice: boolean;
  order: (number | null)[]; selected: number[];
  records: { notice: number; values: Record<RecordKey, string> }[] | null;
  times: { scenario_opened_ms: number | null; stage1_started_ms: number | null; stage1_confirmed_ms: number | null; stage2_submitted_ms: number | null; continued_ms: number | null };
  candidates: Candidates;
  counts: { sort_changes: number; select_changes: number; field_changes: number; rejected_confirms: number; rejected_submits: number };
  questionnaire: { values: Record<string, Record<string, number>>; opened_ms: number; answered_ms: number | null } | null;
}
export interface State {
  schema_version: 1; experiment: 'A5-SL-pilot3'; id: string; participant: string; material_version: string; created_at: string;
  revision: number; stage: Stage; index: number; elapsed_ms: number; trials: Trial[];
  deleted?: { deleted_at: string; reason: string };
}
export type Action =
  | { type: 'start' } | { type: 'sort'; slot: number; notice: number | null } | { type: 'select'; notice: number; checked: boolean }
  | { type: 'confirm_stage1' } | { type: 'field'; record: number; field: string; value: string } | { type: 'submit_stage2' }
  | { type: 'continue' } | { type: 'questionnaire'; values: Record<string, Record<string, number>> };
export interface Event { type: string; elapsed_ms: number; task_id: string; stage?: string; data: Record<string, unknown> }

export const taskSequence = (c: Content): SlTask[] => [c.practice, ...c.tasks];
export function taskOf(c: Content, t: Trial) { const task = taskSequence(c).find(x => x.id === t.task_id); if (!task) throw new Error(`材料中找不到任务 ${t.task_id}。`); return task; }
const emptyRecord = (): Record<RecordKey, string> => ({ name: '', date: '', time: '', location: '' });

export function initial(id: string, participant: string, c: Content, at: string): State {
  if (typeof participant !== 'string' || !/^[A-Za-z0-9_-]{1,20}$/.test(participant)) throw new Error('被试编号只能用字母、数字、下划线或短横线（1—20 位），如 P01。');
  const state: State = { schema_version: 1, experiment: 'A5-SL-pilot3', id, participant, material_version: c.material_version, created_at: at, revision: 0, stage: 'scenario', index: 0, elapsed_ms: 0,
    trials: taskSequence(c).map(t => ({ task_id: t.id, practice: !!t.practice, order: t.notices.map(() => null), selected: [], records: null,
      times: { scenario_opened_ms: null, stage1_started_ms: null, stage1_confirmed_ms: null, stage2_submitted_ms: null, continued_ms: null },
      candidates: { T0: null, T1: null, T2: null }, counts: { sort_changes: 0, select_changes: 0, field_changes: 0, rejected_confirms: 0, rejected_submits: 0 }, questionnaire: null })) };
  state.trials[0].times.scenario_opened_ms = 0;
  return state;
}
/** 第一阶段可确认的条件：全部位置都排了、无重复，且正好选了规定条数。返回问题说明，满足时为 null。 */
export function stage1Problem(task: SlTask, t: Trial, item = '通知'): string | null {
  const filled = t.order.filter((x): x is number => x !== null);
  if (filled.length !== task.notices.length) return `请把 ${task.notices.length} 条${item}都排进右侧（已排 ${filled.length} 条）。`;
  if (new Set(filled).size !== filled.length) return `每条${item}只能排一次，请检查重复的编号。`;
  if (t.selected.length !== task.stage1.select_count) return `请选出 ${task.stage1.select_count} 条${item}（已选 ${t.selected.length} 条）。`;
  return null;
}
/** 第二阶段登记表的通知顺序：按被试自己选中的通知，按事项时间先后排列（标准答案为复盘会在前、培训在后）。 */
export const recordNotices = (task: SlTask, selected: number[]) => task.notices.filter(n => selected.includes(n.id)).sort((a, b) => a.sort_value < b.sort_value ? -1 : 1).map(n => n.id);

/** 返回新状态与事件；第一阶段确认/提交登记表不满足条件时不前进，rejected 为给被试的提示（拒绝本身也记事件）。 */
export function transition(input: State, action: Action, now: number, c: Content): { state: State; events: Event[]; rejected: string | null } {
  const state = structuredClone(input); const events: Event[] = [];
  if (state.stage === 'done') throw new Error('任务已全部完成。');
  const t = state.trials[state.index], task = taskOf(c, t);
  const emit = (type: string, data: Record<string, unknown> = {}) => events.push({ type, elapsed_ms: now, task_id: t.task_id, stage: state.stage, data });
  const expect = (stage: Stage) => { if (state.stage !== stage) throw new Error(stage === 'stage1' && ['stage2', 'submitted'].includes(state.stage) ? '第一阶段已确认完成，不能返回修改。' : '当前页面不能进行此操作，请刷新。'); };
  state.elapsed_ms = Math.max(state.elapsed_ms, now);
  switch (action?.type) {
    case 'start': {
      expect('scenario'); state.stage = 'stage1'; t.times.stage1_started_ms = now; emit('stage1_started'); break;
    }
    case 'sort': {
      expect('stage1');
      if (!Number.isInteger(action.slot) || action.slot < 0 || action.slot >= task.notices.length) throw new Error('排序位置无效。');
      if (action.notice !== null && !task.notices.some(n => n.id === action.notice)) throw new Error(`${labelsOf(c).item}编号无效。`);
      const before = t.order.filter(x => x !== null).length;
      t.order[action.slot] = action.notice; t.counts.sort_changes++;
      const filled = t.order.filter(x => x !== null).length;
      emit('sort_changed', { slot: action.slot, notice: action.notice, filled_count: filled, order: [...t.order] });
      const n = c.candidate_moments.T0.n;
      if (!t.candidates.T0 && before < n && filled >= n) {
        t.candidates.T0 = { elapsed_ms: now, filled_count: filled, slot: action.slot, notice: action.notice! };
        emit('candidate_T0', { rule: c.candidate_moments.T0.rule, n, slot: action.slot, notice: action.notice, message_sent: false });
      }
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
      const problem = stage1Problem(task, t, labelsOf(c).item);
      if (problem) { t.counts.rejected_confirms++; emit('stage1_confirm_rejected', { reason: problem }); state.revision++; return { state, events, rejected: problem }; }
      t.times.stage1_confirmed_ms = now; t.candidates.T1 = { elapsed_ms: now };
      t.records = recordNotices(task, t.selected).map(notice => ({ notice, values: emptyRecord() }));
      emit('stage1_confirmed', { order: [...t.order], selected: [...t.selected], record_notices: t.records.map(r => r.notice) });
      emit('candidate_T1', { rule: c.candidate_moments.T1.rule, message_sent: false });
      state.stage = 'stage2'; emit('stage2_started');
      break;
    }
    case 'field': {
      expect('stage2');
      const r = t.records![action.record];
      if (!r || !(RECORD_KEYS as readonly string[]).includes(action.field) || typeof action.value !== 'string' || action.value.length > 100) throw new Error('登记表输入无效。');
      const key = action.field as RecordKey, was = r.values[key];
      r.values[key] = action.value; t.counts.field_changes++;
      emit('field_changed', { record: action.record, notice: r.notice, field: key, value: action.value, first_nonempty: !was.trim() && !!action.value.trim() });
      const target = c.candidate_moments.T2.record - 1;
      if (!t.candidates.T2 && action.record === target && action.value.trim()) {
        t.candidates.T2 = { elapsed_ms: now, record: action.record + 1, field: key };
        emit('candidate_T2', { rule: c.candidate_moments.T2.rule, record: action.record + 1, field: key, message_sent: false });
      }
      break;
    }
    case 'submit_stage2': {
      expect('stage2');
      const empty = t.records!.flatMap((r, i) => RECORD_KEYS.filter(k => !r.values[k].trim()).map(k => `${i + 1}-${k}`));
      if (empty.length) { t.counts.rejected_submits++; emit('stage2_submit_rejected', { empty }); state.revision++; return { state, events, rejected: '请把登记表每一格都填写完整后再提交。' }; }
      t.times.stage2_submitted_ms = now; emit('stage2_submitted', { records: structuredClone(t.records) });
      state.stage = 'submitted'; break;
    }
    case 'continue': {
      expect('submitted'); t.times.continued_ms = now;
      if (!t.practice) { state.stage = 'questionnaire'; t.questionnaire = { values: {}, opened_ms: now, answered_ms: null }; emit('questionnaire_opened'); }
      else advance(state, now, events);
      break;
    }
    case 'questionnaire': {
      expect('questionnaire');
      const q = c.questionnaire, v = action.values;
      const ok = v && typeof v === 'object' && q.stages.every(s => v[s.key] && Object.keys(v[s.key]).length === q.items.length && q.items.every(i => Number.isInteger(v[s.key][i.key]) && v[s.key][i.key] >= 1 && v[s.key][i.key] <= 7))
        && Object.keys(v).length === q.stages.length;
      if (!ok) throw new Error(`请为两个阶段各完成全部 ${q.items.length} 题（1—7）。`);
      t.questionnaire = { ...t.questionnaire!, values: structuredClone(v), answered_ms: now };
      emit('questionnaire_answered', { values: structuredClone(v) });
      advance(state, now, events); break;
    }
    default: throw new Error('未知操作。');
  }
  state.revision++;
  return { state, events, rejected: null };
}
function advance(state: State, now: number, events: Event[]) {
  if (state.index + 1 >= state.trials.length) { state.stage = 'done'; events.push({ type: 'session_completed', elapsed_ms: now, task_id: state.trials[state.index].task_id, data: {} }); return; }
  state.index++; state.stage = 'scenario'; state.trials[state.index].times.scenario_opened_ms = now;
  events.push({ type: 'scenario_opened', elapsed_ms: now, task_id: state.trials[state.index].task_id, stage: 'scenario', data: {} });
}

/* ---------- 评分：格式宽松（空格、全角、横线、冒号、补零、日期写法），内容严格；原始输入照存 ---------- */
const FULL = (s: string) => s.replace(/[\uFF01-\uFF5E]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0)).replace(/\u3000/g, ' ');
export function normalize(field: RecordKey, raw: string): string {
  let s = FULL(String(raw ?? '')).replace(/\s+/g, '').replace(/[。．.，,]+$/, '');
  if (field === 'time') {
    s = s.replace(/[—–―‐‑‒−~～至到]+|-+/g, '-').replace(/：/g, ':');
    const m = s.match(/^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/);
    if (m) s = `${m[1].padStart(2, '0')}:${m[2]}-${m[3].padStart(2, '0')}:${m[4]}`;
  } else if (field === 'date') {
    const m = s.match(/^(\d{1,2})(?:月|\/|\.)(\d{1,2})日?$/);
    if (m) s = `${Number(m[1])}月${Number(m[2])}日`;
  }
  return s;
}
export function score(task: SlTask, t: Trial) {
  const a = task.answers;
  const positions = a.order.map((id, i) => t.order[i] === id);
  const hits = t.selected.filter(id => a.selected.includes(id)).length;
  const expectedNotices = recordNotices(task, a.selected);
  const records = (t.records ?? []).map((r, i) => {
    const answer: RecordAnswer | undefined = a.records[String(r.notice)];
    const fields = Object.fromEntries(RECORD_KEYS.map(k => [k, { value: r.values[k], normalized: normalize(k, r.values[k]),
      expected: answer?.[k] ?? null, correct: answer ? normalize(k, r.values[k]) === normalize(k, answer[k]) : false }]));
    return { record: i + 1, notice: r.notice, target_notice: answer !== undefined, expected_notice_in_position: expectedNotices[i] ?? null, fields,
      correct_fields: RECORD_KEYS.filter(k => fields[k].correct).length };
  });
  const totalFields = a.selected.length * RECORD_KEYS.length, correctFields = records.reduce((s, r) => s + r.correct_fields, 0);
  return {
    order: { response: [...t.order], answer: [...a.order], exact: positions.every(Boolean), positions_correct: positions.filter(Boolean).length, positions_total: a.order.length },
    selection: { response: [...t.selected], answer: [...a.selected], exact: hits === a.selected.length && t.selected.length === a.selected.length, hits },
    records: { items: records, correct_fields: correctFields, total_fields: totalFields, accuracy: totalFields ? correctFields / totalFields : null, all_correct: correctFields === totalFields },
    all_correct: positions.every(Boolean) && hits === a.selected.length && t.selected.length === a.selected.length && correctFields === totalFields,
  };
}
export function durations(t: Trial) {
  const d = (a: number | null, b: number | null) => a === null || b === null ? null : b - a;
  return { scenario_ms: d(t.times.scenario_opened_ms, t.times.stage1_started_ms), stage1_ms: d(t.times.stage1_started_ms, t.times.stage1_confirmed_ms),
    stage2_ms: d(t.times.stage1_confirmed_ms, t.times.stage2_submitted_ms), task_ms: d(t.times.stage1_started_ms, t.times.stage2_submitted_ms),
    questionnaire_ms: t.questionnaire ? d(t.questionnaire.opened_ms, t.questionnaire.answered_ms) : null };
}
export function summary(t: Trial, c: Content) {
  const task = taskOf(c, t);
  const q = t.questionnaire?.answered_ms != null ? Object.fromEntries(c.questionnaire.stages.map(s => [s.key, Object.fromEntries(c.questionnaire.items.map(i => [i.key, t.questionnaire!.values[s.key][i.key]]))])) : null;
  const T2 = c.candidate_moments.T2.record <= task.stage1.select_count ? t.candidates.T2 : null;
  return { task_id: t.task_id, practice: t.practice, times: t.times, durations: durations(t),
    candidate_moments: { T0: t.candidates.T0, T1: t.candidates.T1, T2,
      T2_not_applicable: c.candidate_moments.T2.record > task.stage1.select_count ? `本任务只有 ${task.stage1.select_count} 张登记表` : null, messages_sent: false },
    score: score(task, t), counts: t.counts, questionnaire: q };
}
/** 被试视图：不含标准答案与排序依据。 */
export function view(state: State, c: Content) {
  const t = state.trials[state.index], task = taskOf(c, t);
  const notices = task.notices.map(({ sort_value: _s, ...n }) => n);
  return { id: state.id, participant: state.participant, stage: state.stage, revision: state.revision, material_version: state.material_version,
    trial_number: state.index + 1, trial_count: state.trials.length, practice: t.practice,
    task: { id: task.id, title: task.title, scenario: task.scenario, stage1: task.stage1, stage2: task.stage2, notices },
    progress: c.progress, record_fields: c.record_fields, labels: labelsOf(c),
    order: t.order, selected: t.selected, records: t.records,
    ...(state.stage === 'questionnaire' ? { questionnaire: c.questionnaire } : {}),
    ...(state.stage === 'done' ? { interview: c.interview } : {}) };
}
