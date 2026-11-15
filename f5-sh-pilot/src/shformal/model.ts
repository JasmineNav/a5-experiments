import { fields as FIELD_LIST, plans as PLAN_LIST, feeFilled, filledState, planSelection, progressOf as progressRule } from '../../public/shformal/rules.js';
import type { FeeFormat, Field } from '../../public/shformal/rules.js';
import { TIMINGS, CONDITIONS, parseCondition, passesCheck, interferenceItems, interferenceSections, allInterferenceKeys } from './content.ts';
import type { Content, ContentTaskBase, ConditionCode, Option, Q2, Timing, Cell } from './content.ts';
/**
 * A5 SH 正式版（sh-formal-2026-11-15）：练习 + SH01—SH07，被试内 7 种条件（N/A × T0/T1/T2 + 无信息）按 7×7 轮转表分配。
 * 界面沿用 pilot3（卡片、草稿本、2 秒过渡、已提交页）；任务内进度改为三段式（参照 SL pilot 3（3））。
 * 纯状态机：不调用适配器，发送由 store 在同一事务落盘后异步执行。
 */
export const FIELDS = FIELD_LIST;
export const PLANS = PLAN_LIST;
export type { Field, Timing };
export type Answers = Record<Field, string>;
export interface TaskRow { plan: 'A' | 'B' | 'C' | 'D'; base: number; extra: number; c3: Cell; c4: Cell }
export interface Task extends Omit<ContentTaskBase, 'rows'> {
  practice: boolean; scenarioPage: boolean; transcriptionDelayMs: number | null; transcribePrompt: string;
  rows: TaskRow[];
  /** 正式任务的条件编码（练习为 null）与「任务 k/7」序号。 */
  condition: ConditionCode | null; formal_number: number | null; formal_count: number;
  message?: { id: string; text: string } | null;
  message_type?: 'notification' | 'proactive' | null;
  comprehension_q2?: Q2 | null;
}
export interface Config { config_number: number; conditions: Record<string, ConditionCode>; delivery_source: 'mock' | 'device'; device_id: string | null }
export type Stage = 'scenario' | 'requirements' | 'compute' | 'loading' | 'transcribe' | 'submitted' | 'comprehension' | 'interference' | 'workload' | 'done';
export interface MessagePlan {
  timing: Timing; message_id: string; text: string; request_id: string;
  rule: string; due_ms: number | null;
  triggered_ms: number | null; reference_ms: number | null; trigger_stage: Stage | null;
  not_triggered: { reason: string; elapsed_ms: number; stage: Stage } | null;
  dismiss: { press_id: string; elapsed_ms: number; from_trigger_ms: number; stage: Stage; client: unknown } | null;
}
export interface Trial {
  task: Task; compute: Answers; transcription: Answers; source: Answers | null; scratchpad: string;
  started_ms: number; requirements_started_ms: number | null; first_compute_ms: number | null; step1_end_ms: number | null;
  transcription_due_ms: number | null; step2_start_ms: number | null; step2_end_ms: number | null;
  t0_point_ms: number | null; t1_point_ms: number | null; t2_point_ms: number | null;
  message: MessagePlan | null;
  comprehension: { q1: string; q2: string } | null;
  interference: Record<string, number> | null; interference_skipped: { reason: string } | null;
  workload: Record<string, number> | null;
  questionnaire_started_ms: number | null; questionnaire_finished_ms: number | null;
}
export interface State {
  schema_version: 1; experiment: 'A5-SH-formal'; material_version: string; id: string; participant: string; config: Config;
  trials: Trial[]; index: number; stage: Stage; revision: number; elapsed_ms: number; created_at: string;
  deleted?: { deleted_at: string; reason: string };
}
export type Action = { type: 'compute' | 'requirements' | 'next' | 'transcribe' | 'continue' } |
  { type: 'input'; field: Field; value: string } | { type: 'scratchpad'; value: string } |
  { type: 'comprehension'; q1: string; q2: string } | { type: 'interference'; values: Record<string, number> } |
  { type: 'workload'; values: Record<string, number> };
export interface Event { type: string; elapsed_ms: number; task_id: string; stage?: Stage; data: unknown }

export const emptyAnswers = (): Answers => ({ qualified: '', A: '', B: '', C: '', D: '' });
const cents = (v: number) => Math.round(v * 100);
/** 标准答案：以整数分计算（避免浮点边界），费用统一给两位小数；合格方案按费用上限与第3、4列规则（截止时刻含当刻）。 */
export function standard(task: Pick<Task, 'rows' | 'cost' | 'checks'>): Answers {
  const totals = Object.fromEntries(task.rows.map(r => [r.plan, cents(r.base) * task.cost.base_factor + cents(r.extra) * task.cost.extra_factor]));
  const qualified = task.rows.filter(r => totals[r.plan] <= cents(task.cost.max) && passesCheck(r.c3, task.checks.c3) && passesCheck(r.c4, task.checks.c4)).map(r => r.plan);
  return { qualified: qualified.join('、'), ...Object.fromEntries(task.rows.map(r => [r.plan, (totals[r.plan] / 100).toFixed(2)])) } as Answers;
}
const numeric = (value: string) => /^\d+(?:\.\d{1,2})?$/.test(String(value ?? '').trim());
/** 五项等权：合格方案编号（集合一致）+ 4 项费用（数值相等，465.5 与 465.50 同值）。 */
export function score(actual: Answers, expected: Answers) {
  const fields = Object.fromEntries(FIELDS.map(f => [f, f === 'qualified'
    ? planSelection(actual[f]) !== null && JSON.stringify(planSelection(actual[f])) === JSON.stringify(planSelection(expected[f]))
    : numeric(actual[f]) && numeric(expected[f]) && cents(Number(actual[f])) === cents(Number(expected[f]))]));
  const correct = Object.values(fields).filter(Boolean).length;
  return { fields, correct, denominator: FIELDS.length, accuracy: correct / FIELDS.length };
}
export const complete = (answers: Answers, format: FeeFormat) => Object.values(filledState(answers, format)).every(Boolean);

/** 被试编号 → 配置号（P01—P07 → 1—7，P08 起循环）；表外编号明确报错。 */
export function configNumber(content: Content, participant: string): number {
  if (typeof participant !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(participant)) throw new Error('被试编号仅允许1—40位字母、数字、下划线或连字符。');
  const n = content.participant_config[participant];
  if (!n) throw new Error(`被试编号 ${participant} 不在分配表内：正式实验只有 ${Object.keys(content.participant_config)[0]}—${Object.keys(content.participant_config).at(-1)}。`);
  return n;
}
/** 该被试每个任务的条件（轮转表第 n 列）。 */
export function conditionsFor(content: Content, participant: string): Record<string, ConditionCode> {
  const n = configNumber(content, participant);
  return Object.fromEntries(content.tasks.map(t => [t.id, content.rotation[t.id][n - 1]]));
}
const rowsOf = (rows: ContentTaskBase['rows']): TaskRow[] => rows.map((v, i) => ({ plan: PLANS[i], base: v[0], extra: v[1], c3: v[2], c4: v[3] }));
function baseTask(content: Content, t: ContentTaskBase) {
  return { id: t.id, title: t.title, unit: t.unit, money_decimals: t.money_decimals, fee_format: t.fee_format, cost: { ...t.cost },
    checks: structuredClone(t.checks), confirmationTitle: t.confirmationTitle, requirements: { ...t.requirements }, tableHeaders: [...t.tableHeaders],
    rows: rowsOf(t.rows), transcribePrompt: content.transcribe_prompt, formal_count: content.tasks.length };
}
export function taskSequence(content: Content, conditions: Record<string, ConditionCode>): Task[] {
  const practice: Task = { ...baseTask(content, content.practice), practice: true, scenarioPage: false, transcriptionDelayMs: null, condition: null, formal_number: null, message: null, message_type: null, comprehension_q2: null };
  return [practice, ...content.tasks.map((t, i) => {
    const code = conditions[t.id], { message_type } = parseCondition(code);
    const m = message_type ? t.messages[message_type] : null;
    return { ...baseTask(content, t), practice: false, scenarioPage: true, transcriptionDelayMs: 2000, condition: code, formal_number: i + 1,
      message: m ? { id: m.id, text: m.text } : null, message_type, comprehension_q2: m ? structuredClone(m.comprehension_q2) : null };
  })];
}
export const requestId = (sessionId: string, task: Task) => `shf-${sessionId}-${task.id}-${task.message!.id}`;

export function initial(id: string, participant: string, content: Content, delivery: { source: 'mock' | 'device'; device_id: string | null }, at: string): State {
  const config_number = configNumber(content, participant), conditions = conditionsFor(content, participant);
  const config: Config = { config_number, conditions, delivery_source: delivery.source, device_id: delivery.device_id };
  return { schema_version: 1, experiment: 'A5-SH-formal', material_version: content.material_version, id, participant, config, created_at: at,
    index: 0, stage: 'requirements', revision: 0, elapsed_ms: 0,
    trials: taskSequence(content, conditions).map(task => {
      const timing = task.condition ? parseCondition(task.condition).timing : null;
      return { task, compute: emptyAnswers(), transcription: emptyAnswers(), source: null, scratchpad: '',
        started_ms: 0, requirements_started_ms: null, first_compute_ms: null, step1_end_ms: null, transcription_due_ms: null, step2_start_ms: null, step2_end_ms: null,
        t0_point_ms: null, t1_point_ms: null, t2_point_ms: null,
        message: task.message && timing ? { timing, message_id: task.message.id, text: task.message.text, request_id: requestId(id, task),
          rule: content.timings[timing].rule, due_ms: null, triggered_ms: null, reference_ms: null, trigger_stage: null, not_triggered: null, dismiss: null } : null,
        comprehension: null, interference: null, interference_skipped: null, workload: null, questionnaire_started_ms: null, questionnaire_finished_ms: null };
    }) };
}

const SUBMITTED: Stage[] = ['submitted', 'comprehension', 'interference', 'workload', 'done'];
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
 * T0 计时：计算页首次打开起服务器单调时钟满 delay_ms（90 秒）。到点时只要本任务表单还没提交，无论在哪一页都发送并记录当时页面
 * （如返回的任务要求页、2 秒过渡、表单页）；到点前已提交表单则不发送，记 not_triggered。
 */
export function due(state: State, now: number, t0DelayMs: number): { events: Event[]; triggered: number[] } {
  const events: Event[] = [], triggered: number[] = [];
  for (const [index, t] of state.trials.entries()) {
    if (t.first_compute_ms === null) continue;
    const point = t.first_compute_ms + t0DelayMs;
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
function validRatings(values: unknown, keys: string[]) {
  return !!values && typeof values === 'object' && !Array.isArray(values) && Object.keys(values).length === keys.length &&
    keys.every(k => Number.isInteger((values as Record<string, unknown>)[k]) && (values as Record<string, number>)[k] >= 1 && (values as Record<string, number>)[k] <= 7);
}
export function progressOf(state: State, stage: Stage = state.stage) {
  const t = state.trials[state.index];
  return progressRule(stage, t.compute, t.transcription, t.task.fee_format);
}
export function transition(previous: State, action: Action, now: number, content: Content): { state: State; events: Event[]; triggered: number[] } {
  const state = structuredClone(previous);
  if (state.stage === 'done') throw new Error('会话已完成。');
  const pre = due(state, now, content.timings.T0.delay_ms!);
  const events = pre.events, triggered = [...pre.triggered];
  const index = state.index, t = state.trials[index], format = t.task.fee_format;
  const progressBefore = progressOf(state);
  const emit = (type: string, data: unknown = {}) => events.push({ type, elapsed_ms: now, task_id: t.task.id, stage: state.stage, data });
  const startTranscription = () => { state.stage = 'transcribe'; t.step2_start_ms = now; emit('phase2_started'); };
  const feeHint = format === 'two_decimals' ? '费用必须两位小数' : '费用填整数或最多两位小数';
  if (action.type === 'requirements' && state.stage === 'scenario') {
    state.stage = 'requirements'; t.requirements_started_ms = now; emit('requirements_opened');
  } else if (action.type === 'compute' && state.stage === 'requirements') {
    state.stage = 'compute';
    if (t.first_compute_ms === null) {
      t.first_compute_ms = now;
      if (t.message?.timing === 'T0') t.message.due_ms = now + content.timings.T0.delay_ms!;
    }
    emit('compute_opened', { first: t.first_compute_ms === now, t0_due_elapsed_ms: t.message?.due_ms ?? null });
  } else if (action.type === 'requirements' && state.stage === 'compute') {
    state.stage = 'requirements'; emit('requirements_revisited');
  } else if (action.type === 'scratchpad' && state.stage === 'compute') {
    if (typeof action.value !== 'string' || action.value.length > 5000) throw new Error('草稿本最多可输入5000个字符。');
    t.scratchpad = action.value; emit('scratchpad_changed', { value: action.value });
  } else if (action.type === 'input' && ['compute', 'transcribe'].includes(state.stage)) {
    if (!FIELDS.includes(action.field) || typeof action.value !== 'string' || action.value.length > 100) throw new Error('输入字段或长度无效。');
    const answers = state.stage === 'compute' ? t.compute : t.transcription;
    const before = answers[action.field]; answers[action.field] = action.value;
    emit('input_changed', { phase: state.stage, field: action.field, previous: before, value: action.value });
    if (state.stage === 'transcribe' && action.field === 'B' && action.value.trim() && t.t2_point_ms === null && !t.task.practice) {
      t.t2_point_ms = now; emit('t2_point_reached', { rule: 'transcribe_B_first_nonempty', value: action.value, condition: t.task.condition });
      if (fire(state, index, 'T2', now, now, events)) triggered.push(index);
    }
  } else if (action.type === 'next' && state.stage === 'compute') {
    if (!complete(t.compute, format)) throw new Error(`请填写四项费用（${feeHint}）并勾选合格方案，再进入下一步。`);
    t.step1_end_ms = now; t.source = structuredClone(t.compute);
    emit('phase1_submitted', { participant_answers: t.compute, standard_answers: standard(t.task), source: t.source, score: score(t.compute, standard(t.task)) });
    if (!t.task.practice) {
      t.t1_point_ms = now; emit('t1_point_reached', { rule: 'phase1_next_accepted', condition: t.task.condition });
      if (fire(state, index, 'T1', now, now, events)) triggered.push(index);
    }
    if (!t.task.practice && t.task.transcriptionDelayMs) {
      state.stage = 'loading'; t.transcription_due_ms = now + t.task.transcriptionDelayMs;
      emit('transcription_loading_started', { duration_ms: t.task.transcriptionDelayMs });
    } else startTranscription();
  } else if (action.type === 'transcribe' && state.stage === 'loading') {
    if (t.transcription_due_ms === null || now < t.transcription_due_ms) throw new Error('加载尚未结束，请稍候。');
    emit('transcription_loading_finished', { actual_duration_ms: now - t.step1_end_ms! });
    startTranscription();
  } else if (action.type === 'next' && state.stage === 'transcribe') {
    if (!complete(t.transcription, format)) throw new Error(`请填写全部表单内容（${feeHint}，方案编号可用顿号分隔）。`);
    t.step2_end_ms = now;
    emit('phase2_submitted', { answers: t.transcription, objective_score: score(t.transcription, standard(t.task)), copy_score: score(t.transcription, t.source!) });
    state.stage = 'submitted'; emit('submission_success_opened');
    const m = t.message;
    if (m && m.timing === 'T0' && m.triggered_ms === null && !m.not_triggered) {
      m.not_triggered = { reason: 'task_submitted_before_t0_due', elapsed_ms: now, stage: 'transcribe' };
      emit('glasses_not_triggered', { timing: 'T0', ...m.not_triggered, due_elapsed_ms: m.due_ms });
    }
  } else if (action.type === 'continue' && state.stage === 'submitted') {
    if (t.task.practice) finish();
    else if (!t.message) {
      // 无信息任务：只填任务负荷量表（理解题与干扰量表不适用）。
      state.stage = 'workload'; t.questionnaire_started_ms = now; emit('questionnaire_opened', { section: 'workload', no_message: true });
    } else { state.stage = 'comprehension'; t.questionnaire_started_ms = now; emit('questionnaire_opened', { section: 'comprehension' }); }
  } else if (action.type === 'comprehension' && state.stage === 'comprehension') {
    const q1 = content.questionnaire.comprehension.q1, q2 = t.task.comprehension_q2!;
    if (!q1.options.some(o => o.key === action.q1) || !q2.options.some(o => o.key === action.q2)) throw new Error('请回答两道理解题。');
    t.comprehension = { q1: action.q1, q2: action.q2 };
    emit('comprehension_answered', { q1: action.q1, q2: action.q2, q2_correct: action.q2 === q2.correct, q2_unsure: action.q2 === q2.unsure });
    if (action.q1 === q1.skip_interference_on) {
      t.interference_skipped = { reason: 'comprehension_q1_not_noticed' };
      emit('interference_skipped', { reason: 'comprehension_q1_not_noticed', q1: action.q1 });
      state.stage = 'workload'; emit('questionnaire_opened', { section: 'workload' });
    } else { state.stage = 'interference'; emit('questionnaire_opened', { section: 'interference' }); }
  } else if (action.type === 'interference' && state.stage === 'interference') {
    if (!validRatings(action.values, interferenceItems(content, t.task.message_type!).map(i => i.key))) throw new Error('请完成干扰量表全部 6 题（1—7）。');
    t.interference = { ...action.values }; emit('interference_answered', t.interference);
    state.stage = 'workload'; emit('questionnaire_opened', { section: 'workload' });
  } else if (action.type === 'workload' && state.stage === 'workload') {
    if (!validRatings(action.values, content.questionnaire.workload.items.map(i => i.key))) throw new Error('请完成任务负荷量表全部 6 题（1—7）。');
    t.workload = { ...action.values }; t.questionnaire_finished_ms = now; emit('workload_answered', t.workload);
    finish();
  } else throw new Error('当前页面不允许此操作。');
  const after = state.index !== index ? progressRule('submitted', t.compute, t.transcription, format) : progressOf(state);
  if (progressBefore.value !== after.value || JSON.stringify(progressBefore.segments) !== JSON.stringify(after.segments)) {
    events.push({ type: 'task_progress_state', elapsed_ms: now, task_id: t.task.id, stage: state.index !== index ? 'submitted' : state.stage, data: { ...after, evidence: 'server_accepted_format_state' } });
  }
  function finish() {
    events.push({ type: 'trial_finished', elapsed_ms: now, task_id: t.task.id, stage: state.stage, data: summary(t, content) });
    if (state.index === state.trials.length - 1) { state.stage = 'done'; events.push({ type: 'session_finished', elapsed_ms: now, task_id: t.task.id, stage: 'done', data: {} }); }
    else {
      const next = state.trials[++state.index]; next.started_ms = now;
      state.stage = next.task.scenarioPage ? 'scenario' : 'requirements';
      events.push({ type: state.stage === 'scenario' ? 'scenario_opened' : 'requirements_opened', elapsed_ms: now, task_id: next.task.id, stage: state.stage, data: { condition: next.task.condition } });
    }
  }
  state.elapsed_ms = now; state.revision++;
  return { state, events, triggered };
}
/** 每任务导出摘要。干扰量表固定输出两类信息用到的全部 7 列：timeliness（通知）与 help_still_needed（主动服务）分列，不适用的列记 not_applicable。 */
export function summary(t: Trial, content: Content) {
  const q2 = t.task.comprehension_q2;
  const step1_ms = t.step1_end_ms === null ? null : t.step1_end_ms - t.started_ms;
  const step2_ms = t.step2_end_ms === null || t.step2_start_ms === null ? null : t.step2_end_ms - t.step2_start_ms;
  const used = t.task.message_type ? interferenceItems(content, t.task.message_type).map(i => i.key) : [];
  const interference = t.task.practice ? null : Object.fromEntries(allInterferenceKeys(content).map(key => [key,
    !t.message ? { value: 'not_applicable', reason: 'no_message_condition' }
      : !used.includes(key) ? { value: 'not_applicable', reason: `not_asked_for_${t.task.message_type}` }
        : t.interference_skipped ? { value: 'skipped', reason: t.interference_skipped.reason } : t.interference ? { value: t.interference[key] } : { value: null }]));
  const parsed = t.task.condition ? parseCondition(t.task.condition) : null;
  return {
    task_id: t.task.id, practice: t.task.practice, formal_number: t.task.formal_number,
    condition: t.task.condition, condition_label: t.task.condition ? content.conditions[t.task.condition] : null,
    assigned_timing: parsed?.timing ?? null, message_type: parsed?.message_type ?? null,
    message: t.message ? { message_id: t.message.message_id, text: t.message.text, request_id: t.message.request_id, rule: t.message.rule,
      planned_reference_ms: t.message.timing === 'T0' ? t.message.due_ms : t.message.reference_ms,
      triggered_ms: t.message.triggered_ms, deviation_ms: t.message.triggered_ms === null || t.message.reference_ms === null ? null : t.message.triggered_ms - t.message.reference_ms,
      trigger_stage: t.message.trigger_stage, not_triggered: t.message.not_triggered, space_dismiss: t.message.dismiss } : null,
    timing_points: t.task.practice ? null : { t0_point_ms: t.first_compute_ms === null ? null : t.first_compute_ms + content.timings.T0.delay_ms!, t0_point_observed: t.t0_point_ms !== null, t1_point_ms: t.t1_point_ms, t2_point_ms: t.t2_point_ms },
    first_compute_ms: t.first_compute_ms, requirements_started_ms: t.requirements_started_ms, started_ms: t.started_ms,
    step1_ms, step2_ms, loading_target_ms: t.task.transcriptionDelayMs,
    loading_actual_ms: t.step1_end_ms === null || t.step2_start_ms === null ? null : t.step2_start_ms - t.step1_end_ms,
    total_active_ms: step1_ms === null || step2_ms === null ? null : step1_ms + step2_ms,
    task_wall_elapsed_ms: t.step2_end_ms === null ? null : t.step2_end_ms - t.started_ms,
    unit: t.task.unit, compute: t.compute, transcription: t.transcription, source: t.source, scratchpad: t.scratchpad, standard: standard(t.task),
    phase1_accuracy: t.step1_end_ms === null ? null : score(t.compute, standard(t.task)),
    phase2_objective_accuracy: t.step2_end_ms === null ? null : score(t.transcription, standard(t.task)),
    phase2_copy_accuracy: t.step2_end_ms === null || !t.source ? null : score(t.transcription, t.source),
    questionnaire: t.task.practice ? null : {
      comprehension: !t.message ? { not_applicable: 'no_message_condition' } : { q1: t.comprehension?.q1 ?? null, q2: t.comprehension?.q2 ?? null, q2_correct_key: q2?.correct ?? null,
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
      message_type: p.message_type, message_type_label: p.message_type ? content.message_types[p.message_type] : '无信息', timing: p.timing,
      message_id: t.message?.message_id ?? null, message_text: t.message?.text ?? null,
      delivered: t.message ? (t.message.triggered_ms !== null ? 'triggered' : t.message.not_triggered ? 'not_triggered' : 'pending') : 'none' };
  });
}
/** 公开视图不含标准答案、理解题正确项和条件；消息原文只在干扰量表页回顾时给出。 */
export function view(state: State, content: Content, glasses: unknown = null) {
  const t = state.trials[state.index];
  const { message, comprehension_q2, message_type: _type, condition: _condition, ...task } = t.task;
  const q = content.questionnaire;
  return { id: state.id, participant: state.participant, stage: state.stage, revision: state.revision, experiment: state.experiment,
    ...(state.stage === 'loading' ? { loading_remaining_ms: Math.max(0, (t.transcription_due_ms ?? state.elapsed_ms) - state.elapsed_ms) } : {}),
    trial_number: state.index + 1, task_count: state.trials.length,
    task_label: t.task.practice ? null : `任务 ${t.task.formal_number}/${t.task.formal_count}`,
    task, progress: { nodes: content.progress.nodes, ...progressOf(state) },
    answers: state.stage === 'transcribe' ? t.transcription : t.compute,
    source: state.stage === 'transcribe' ? t.source : null, scratchpad: t.scratchpad,
    ...(state.stage === 'comprehension' ? { comprehension: { title: q.comprehension.title, instruction: q.comprehension.instruction,
      q1: { question: q.comprehension.q1.question, options: publicOptions(q.comprehension.q1.options) },
      q2: { question: comprehension_q2!.question, options: publicOptions(comprehension_q2!.options) } } } : {}),
    ...(state.stage === 'interference' ? { interference: { title: q.interference.title, review_hint: q.interference.review_hint, anchors: q.interference.anchors,
      scenario: t.task.requirements.context, message_text: message!.text, sections: interferenceSections(content, t.task.message_type!) } } : {}),
    ...(state.stage === 'workload' ? { workload: { title: q.workload.title, anchors: q.workload.anchors, items: q.workload.items } } : {}),
    ...(state.stage === 'done' ? { experimenter: { conditions: conditionList(state, content), interview_note: content.interview_note, config_number: state.config.config_number } } : {}),
    glasses };
}
export { feeFilled, TIMINGS, CONDITIONS };
