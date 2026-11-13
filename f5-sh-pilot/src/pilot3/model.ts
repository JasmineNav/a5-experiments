import { feeFilled, taskProgress } from '../../public/pilot1108/rules.js';
import { FIELDS, PLANS, standard, score, complete, emptyAnswers } from '../pilot1108/model.ts';
import type { Answers, Field, Task as Task1108 } from '../pilot1108/model.ts';
import { TIMINGS, interferenceItems, interferenceSections } from './content.ts';
import type { Content, ContentTask, Option, Q2, Timing } from './content.ts';
/**
 * A5 pilot 3（2）：静态任务 3 种介入时机可操作性验证。
 * 界面、计分与费用格式沿用 pilot1108 R11（卡片、草稿本、substeps-v2、2 秒过渡、已提交页）；
 * T0/T1/T2 只按本 pilot 定义，与正式 SH 同名定义无关。纯状态机：不调用适配器，发送由 store 在同一事务落盘后异步执行。
 */
export { FIELDS, PLANS, standard, score };
export type { Answers, Field, Timing };
export interface Task extends Task1108 {
  /** 正式任务的眼镜消息与理解题第2题（练习无）。 */
  message?: { id: string; text: string };
  /** r2 起：本任务信息类型（notification / proactive）；r1 快照无此字段，即通知信息。 */
  message_type?: string;
  comprehension_q2?: Q2;
  transcribePrompt?: string;
}
export interface Config { assignment: Record<string, Timing>; message_type?: string; delivery_source: 'mock' | 'device'; device_id: string | null }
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
  /** 三个时机的参照时刻对每个任务都记录（无论是否分配），便于分析；只有分配到的那个触发发送。 */
  t0_point_ms: number | null; t1_point_ms: number | null; t2_point_ms: number | null;
  message: MessagePlan | null;
  comprehension: { q1: string; q2: string } | null;
  interference: Record<string, number> | null; interference_skipped: { reason: string } | null;
  workload: Record<string, number> | null;
  questionnaire_started_ms: number | null; questionnaire_finished_ms: number | null;
}
export interface State {
  schema_version: 3; experiment: 'A5-SH-pilot3'; material_version: string; id: string; participant: string; config: Config;
  trials: Trial[]; index: number; stage: Stage; revision: number; elapsed_ms: number; created_at: string;
  deleted?: { deleted_at: string; reason: string };
}
export type Action = { type: 'compute' | 'requirements' | 'next' | 'transcribe' | 'continue' } |
  { type: 'input'; field: Field; value: string } | { type: 'scratchpad'; value: string } |
  { type: 'comprehension'; q1: string; q2: string } | { type: 'interference'; values: Record<string, number> } |
  { type: 'workload'; values: Record<string, number> };
export interface Event { type: string; elapsed_ms: number; task_id: string; stage?: Stage; data: unknown }

/** 分配表逐格来自内容数据；表外编号明确报错，不按循环套用。 */
export function assignment(content: Content, participant: string): Record<string, Timing> {
  if (typeof participant !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(participant)) throw new Error('被试编号仅允许1—40位字母、数字、下划线或连字符。');
  const row = content.assignments[participant];
  if (!row) throw new Error(`被试编号 ${participant} 不在分配表内：本 pilot 只有 ${Object.keys(content.assignments).join('、')}（张雨欣 2026-11-12 确认预实验 6 人），不按循环自动分配。`);
  return { ...row };
}
/** 被试收到的信息类型（r2：P01—P03 通知信息，P04—P06 主动服务信息）。 */
export function messageType(content: Content, participant: string): string {
  const type = content.participant_message_type[participant];
  if (!type || !content.message_types[type]) throw new Error(`被试编号 ${participant} 没有指定信息类型。`);
  return type;
}
const rowsOf = (rows: Content['tasks'][number]['rows']): Task['rows'] => rows.map((v, i) => ({ plan: PLANS[i], base: v[0], extra: v[1], days: v[2], people: v[3] }));
/** 练习沿用 pilot1108 R11 练习（无情景、无进度条、无过渡、无量表、无消息）。 */
export function practiceTask(content: Content): Task {
  const p = content.practice;
  return { id: p.id, title: p.title, practice: true, feedback: false, maxCost: p.maxCost, maxDays: p.maxDays, minPeople: p.minPeople,
    presentation: 'cards', scratchpad: true, confirmationTitle: p.confirmationTitle, taskProgress: 'none', taskHeader: 'hidden', submissionPage: true,
    requirements: { ...p.requirements }, ...(p.tableHeaders ? { tableHeaders: [...p.tableHeaders] } : {}), rows: rowsOf(p.rows), transcribePrompt: content.transcribe_prompt };
}
/** 三个正式任务统一 R11 界面：情景页、卡片、草稿本、substeps-v2 进度、2 秒过渡、已提交页。 */
export function formalTask(content: Content, t: ContentTask, type = 'notification'): Task {
  const m = t.messages[type];
  if (!m) throw new Error(`${t.id} 没有${content.message_types[type] ?? type}。`);
  return { id: t.id, title: t.title, practice: false, feedback: false, maxCost: t.maxCost, maxDays: t.maxDays, minPeople: t.minPeople,
    extraMultiplier: t.extraMultiplier, scratchpad: true, scenarioPage: true, transcriptionDelayMs: 2000,
    presentation: 'cards', completionFeedback: false, submissionPage: true, taskProgress: 'substeps-v2',
    requirements: { ...t.requirements }, ...(t.tableHeaders ? { tableHeaders: [...t.tableHeaders] } : {}), confirmationTitle: t.confirmationTitle,
    rows: rowsOf(t.rows), message: { id: m.id, text: m.text }, message_type: type, comprehension_q2: structuredClone(m.comprehension_q2), transcribePrompt: content.transcribe_prompt };
}
export function taskSequence(content: Content, type = 'notification'): Task[] { return [practiceTask(content), ...content.tasks.map(t => formalTask(content, t, type))]; }
export const requestId = (sessionId: string, task: Task) => `p3-${sessionId}-${task.id}-${task.message!.id}`;

export function initial(id: string, participant: string, content: Content, delivery: { source: 'mock' | 'device'; device_id: string | null }, at: string): State {
  const plan = assignment(content, participant), type = messageType(content, participant);
  const config: Config = { assignment: plan, message_type: type, delivery_source: delivery.source, device_id: delivery.device_id };
  return { schema_version: 3, experiment: 'A5-SH-pilot3', material_version: content.material_version, id, participant, config, created_at: at,
    index: 0, stage: 'requirements', revision: 0, elapsed_ms: 0,
    trials: taskSequence(content, type).map(task => ({ task, compute: emptyAnswers(), transcription: emptyAnswers(), source: null, scratchpad: '',
      started_ms: 0, requirements_started_ms: null, first_compute_ms: null, step1_end_ms: null, transcription_due_ms: null, step2_start_ms: null, step2_end_ms: null,
      t0_point_ms: null, t1_point_ms: null, t2_point_ms: null,
      message: task.practice ? null : { timing: plan[task.id], message_id: task.message!.id, text: task.message!.text, request_id: requestId(id, task),
        rule: content.timings[plan[task.id]].rule, due_ms: null, triggered_ms: null, reference_ms: null, trigger_stage: null, not_triggered: null, dismiss: null },
      comprehension: null, interference: null, interference_skipped: null, workload: null, questionnaire_started_ms: null, questionnaire_finished_ms: null })) };
}

const SUBMITTED: Stage[] = ['submitted', 'comprehension', 'interference', 'workload', 'done'];
/** 只在分配到的时机触发；已触发或已判定未触发的绝不再触发（刷新、恢复、重连、重启都不重发）。 */
function fire(state: State, index: number, timing: Timing, now: number, reference: number, events: Event[]) {
  const t = state.trials[index], m = t.message;
  if (!m || m.timing !== timing || m.triggered_ms !== null || m.not_triggered) return false;
  m.triggered_ms = now; m.reference_ms = reference; m.trigger_stage = index === state.index ? state.stage : 'done';
  events.push({ type: 'glasses_triggered', elapsed_ms: now, task_id: t.task.id, stage: m.trigger_stage, data: {
    timing, rule: m.rule, request_id: m.request_id, message_id: m.message_id, reference_elapsed_ms: reference, trigger_elapsed_ms: now,
    deviation_ms: now - reference, stage_at_trigger: m.trigger_stage, delivery_source: state.config.delivery_source } });
  return true;
}
/**
 * T0 计时：界面2 首次打开起服务器单调时钟满 delay_ms。到点时无论在哪一页都发（记录当时阶段）；
 * 任务已提交（已提交页/量表）则不再发，记 not_triggered 及原因（01 号文件已确认事项第 2 条默认处理）。
 */
export function due(state: State, now: number, t0DelayMs: number): { events: Event[]; triggered: number[] } {
  const events: Event[] = [], triggered: number[] = [];
  for (const [index, t] of state.trials.entries()) {
    if (t.first_compute_ms === null) continue;
    const point = t.first_compute_ms + t0DelayMs;
    if (t.t0_point_ms === null && now >= point) {
      t.t0_point_ms = point;
      events.push({ type: 't0_point_reached', elapsed_ms: now, task_id: t.task.id, data: { point_elapsed_ms: point, observed_elapsed_ms: now,
        stage_at_observation: index === state.index ? state.stage : 'trial_finished', assigned_timing: t.message?.timing ?? null } });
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
export function transition(previous: State, action: Action, now: number, content: Content): { state: State; events: Event[]; triggered: number[] } {
  const state = structuredClone(previous);
  if (state.stage === 'done') throw new Error('会话已完成。');
  const pre = due(state, now, content.timings.T0.delay_ms!);
  const events = pre.events, triggered = [...pre.triggered];
  const index = state.index, t = state.trials[index];
  const progressBefore = t.task.taskProgress === 'substeps-v2' ? progressOf(state) : null;
  const emit = (type: string, data: unknown = {}) => events.push({ type, elapsed_ms: now, task_id: t.task.id, stage: state.stage, data });
  const startTranscription = () => { state.stage = 'transcribe'; t.step2_start_ms = now; emit('phase2_started'); };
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
    if (state.stage === 'transcribe' && action.field === 'B' && action.value.trim() && t.t2_point_ms === null) {
      t.t2_point_ms = now; emit('t2_point_reached', { rule: 'transcribe_B_first_nonempty', value: action.value, assigned_timing: t.message?.timing ?? null });
      if (fire(state, index, 'T2', now, now, events)) triggered.push(index);
    }
  } else if (action.type === 'next' && state.stage === 'compute') {
    if (!complete(t.compute)) throw new Error('请填写四项费用（必须两位小数）及合格方案编号，再进入下一步。');
    t.step1_end_ms = now; t.t1_point_ms = now; t.source = structuredClone(t.compute);
    emit('phase1_submitted', { participant_answers: t.compute, standard_answers: standard(t.task), source: t.source, score: score(t.compute, standard(t.task)) });
    emit('t1_point_reached', { rule: 'phase1_next_accepted', assigned_timing: t.message?.timing ?? null });
    if (fire(state, index, 'T1', now, now, events)) triggered.push(index);
    if (!t.task.practice && t.task.transcriptionDelayMs) {
      state.stage = 'loading'; t.transcription_due_ms = now + t.task.transcriptionDelayMs;
      emit('transcription_loading_started', { duration_ms: t.task.transcriptionDelayMs });
    } else startTranscription();
  } else if (action.type === 'transcribe' && state.stage === 'loading') {
    if (t.transcription_due_ms === null || now < t.transcription_due_ms) throw new Error('加载尚未结束，请稍候。');
    emit('transcription_loading_finished', { actual_duration_ms: now - t.step1_end_ms! });
    startTranscription();
  } else if (action.type === 'next' && state.stage === 'transcribe') {
    if (!complete(t.transcription)) throw new Error('请填写全部登记结果（费用必须两位小数，方案编号可用顿号分隔）。');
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
    else { state.stage = 'comprehension'; t.questionnaire_started_ms = now; emit('questionnaire_opened', { section: 'comprehension' }); }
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
    if (!validRatings(action.values, interferenceItems(content, t.task.message_type).map(i => i.key))) throw new Error('请完成干扰量表全部 6 题（1—7）。');
    t.interference = { ...action.values }; emit('interference_answered', t.interference);
    state.stage = 'workload'; emit('questionnaire_opened', { section: 'workload' });
  } else if (action.type === 'workload' && state.stage === 'workload') {
    if (!validRatings(action.values, content.questionnaire.workload.items.map(i => i.key))) throw new Error('请完成任务负荷量表全部 6 题（1—7）。');
    t.workload = { ...action.values }; t.questionnaire_finished_ms = now; emit('workload_answered', t.workload);
    finish();
  } else throw new Error('当前页面不允许此操作。');
  if (progressBefore) {
    const after = state.index !== index ? taskProgress('submitted', t.transcription, 'substeps-v2') : progressOf(state);
    if (after && (progressBefore.value !== after.value || JSON.stringify(progressBefore.filled) !== JSON.stringify(after.filled))) {
      events.push({ type: 'task_progress_state', elapsed_ms: now, task_id: t.task.id, stage: state.index !== index ? 'submitted' : state.stage, data: { ...after, evidence: 'server_accepted_format_state' } });
    }
  }
  function finish() {
    events.push({ type: 'trial_finished', elapsed_ms: now, task_id: t.task.id, stage: state.stage, data: summary(t, content) });
    if (state.index === state.trials.length - 1) { state.stage = 'done'; events.push({ type: 'session_finished', elapsed_ms: now, task_id: t.task.id, stage: 'done', data: {} }); }
    else {
      const next = state.trials[++state.index]; next.started_ms = now;
      state.stage = next.task.scenarioPage ? 'scenario' : 'requirements';
      events.push({ type: state.stage === 'scenario' ? 'scenario_opened' : 'requirements_opened', elapsed_ms: now, task_id: next.task.id, stage: state.stage, data: { assigned_timing: next.message?.timing ?? null } });
    }
  }
  state.elapsed_ms = now; state.revision++;
  return { state, events, triggered };
}
function progressOf(state: State) {
  const t = state.trials[state.index];
  if (t.task.taskProgress !== 'substeps-v2') return null;
  const stage = SUBMITTED.includes(state.stage) ? 'submitted' : state.stage;
  return taskProgress(stage, state.stage === 'transcribe' ? t.transcription : t.compute, 'substeps-v2');
}
/** 每任务导出摘要：时机分配、触发与偏差、主任务与誊写原始输入和评分、量表 14 题逐题（跳过记 skipped 与原因）。 */
export function summary(t: Trial, content: Content) {
  const q2 = t.task.comprehension_q2;
  const step1_ms = t.step1_end_ms === null ? null : t.step1_end_ms - t.started_ms;
  const step2_ms = t.step2_end_ms === null || t.step2_start_ms === null ? null : t.step2_end_ms - t.step2_start_ms;
  const interference = t.task.practice ? null : Object.fromEntries(interferenceItems(content, t.task.message_type).map(i => [i.key,
    t.interference_skipped ? { value: 'skipped', reason: t.interference_skipped.reason } : t.interference ? { value: t.interference[i.key] } : { value: null }]));
  return {
    task_id: t.task.id, practice: t.task.practice, assigned_timing: t.message?.timing ?? null,
    message_type: t.task.practice ? null : t.task.message_type ?? 'notification',
    message: t.message ? { message_id: t.message.message_id, text: t.message.text, request_id: t.message.request_id, rule: t.message.rule,
      planned_reference_ms: t.message.timing === 'T0' ? t.message.due_ms : t.message.reference_ms,
      triggered_ms: t.message.triggered_ms, deviation_ms: t.message.triggered_ms === null || t.message.reference_ms === null ? null : t.message.triggered_ms - t.message.reference_ms,
      trigger_stage: t.message.trigger_stage, not_triggered: t.message.not_triggered, space_dismiss: t.message.dismiss } : null,
    timing_points: { t0_point_ms: t.first_compute_ms === null ? null : t.first_compute_ms + content.timings.T0.delay_ms!, t0_point_observed: t.t0_point_ms !== null, t1_point_ms: t.t1_point_ms, t2_point_ms: t.t2_point_ms },
    first_compute_ms: t.first_compute_ms, requirements_started_ms: t.requirements_started_ms, started_ms: t.started_ms,
    step1_ms, step2_ms, loading_target_ms: t.task.transcriptionDelayMs ?? null,
    loading_actual_ms: t.step1_end_ms === null || t.step2_start_ms === null ? null : t.step2_start_ms - t.step1_end_ms,
    total_active_ms: step1_ms === null || step2_ms === null ? null : step1_ms + step2_ms,
    task_wall_elapsed_ms: t.step2_end_ms === null ? null : t.step2_end_ms - t.started_ms,
    compute: t.compute, transcription: t.transcription, source: t.source, scratchpad: t.scratchpad, standard: standard(t.task),
    phase1_accuracy: t.step1_end_ms === null ? null : score(t.compute, standard(t.task)),
    phase2_objective_accuracy: t.step2_end_ms === null ? null : score(t.transcription, standard(t.task)),
    phase2_copy_accuracy: t.step2_end_ms === null || !t.source ? null : score(t.transcription, t.source),
    questionnaire: t.task.practice ? null : {
      comprehension: { q1: t.comprehension?.q1 ?? null, q2: t.comprehension?.q2 ?? null, q2_correct_key: q2?.correct ?? null,
        q2_correct: t.comprehension ? t.comprehension.q2 === q2?.correct : null, q2_unsure: t.comprehension ? t.comprehension.q2 === q2?.unsure : null },
      interference, interference_skipped: t.interference_skipped,
      workload: Object.fromEntries(content.questionnaire.workload.items.map(i => [i.key, { value: t.workload?.[i.key] ?? null }])),
      started_ms: t.questionnaire_started_ms, finished_ms: t.questionnaire_finished_ms },
  };
}
const publicOptions = (options: Option[]) => options.map(o => ({ key: o.key, text: o.text }));
/** 公开视图不含标准答案、理解题正确项；消息原文只在干扰量表页回顾时给出。 */
export function view(state: State, content: Content, glasses: unknown = null) {
  const t = state.trials[state.index];
  const { message, comprehension_q2, message_type: _type, ...task } = t.task;
  const q = content.questionnaire;
  return { id: state.id, participant: state.participant, stage: state.stage, revision: state.revision, experiment: state.experiment,
    ...(state.stage === 'loading' ? { loading_remaining_ms: Math.max(0, (t.transcription_due_ms ?? state.elapsed_ms) - state.elapsed_ms) } : {}),
    trial_number: state.index + 1, task_count: state.trials.length, formal_number: t.task.practice ? null : state.index, formal_count: state.trials.length - 1,
    task, feedback: null,
    ...(t.task.taskProgress === 'substeps-v2' ? { task_progress: progressOf(state) } : {}),
    answers: state.stage === 'transcribe' ? t.transcription : t.compute,
    source: state.stage === 'transcribe' ? t.source : null, scratchpad: t.scratchpad,
    ...(state.stage === 'comprehension' ? { comprehension: { title: q.comprehension.title, instruction: q.comprehension.instruction,
      q1: { question: q.comprehension.q1.question, options: publicOptions(q.comprehension.q1.options) },
      q2: { question: comprehension_q2!.question, options: publicOptions(comprehension_q2!.options) } } } : {}),
    ...(state.stage === 'interference' ? { interference: { title: q.interference.title, review_hint: q.interference.review_hint, anchors: q.interference.anchors,
      scenario: t.task.requirements!.context, message_text: message!.text, sections: interferenceSections(content, t.task.message_type) } } : {}),
    ...(state.stage === 'workload' ? { workload: { title: q.workload.title, anchors: q.workload.anchors, items: q.workload.items } } : {}),
    glasses };
}
export { feeFilled, TIMINGS };
