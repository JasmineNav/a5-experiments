import { reduce, span, scaleStep, ROUTE_LABELS, RESULT_LABELS, CALC_END_LABELS, type MhEvent } from '../../public/mh1118/core.js';
import { EXPERIMENT, type MessageView } from './store.ts';
import type { Content } from './content.ts';

/** 导出：逐题、路线事件、信息事件（每任务一行，含三种候选时刻与指定时机的发送结果）、量表、每任务汇总。时间均为相对该任务「出发」的毫秒。 */
const iso = (ms: number | null | undefined) => (ms == null ? '' : new Date(ms).toISOString());
const num = (v: number | null | undefined, digits = 1) => (v == null || Number.isNaN(v) ? '' : String(Math.round(v * 10 ** digits) / 10 ** digits));

export function csv(header: readonly string[], rows: unknown[][]): string {
  const cell = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return '\uFEFF' + [header, ...rows].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** 干扰量表全部 7 列（通知组用 timeliness、主动服务组用 help_still_needed，不适用的列记 not_applicable）。 */
export function interferenceKeys(c: Content) {
  const base = c.questionnaire.interference.sections.flatMap(s => s.items.map(i => i.key));
  return [...base, ...Object.values(c.questionnaire.interference.variants.proactive.replace).map(r => r.key)];
}
export function interferenceItems(c: Content, type: 'N' | 'A') {
  const rep = c.questionnaire.interference.variants.proactive.replace;
  return c.questionnaire.interference.sections.map(s => ({ title: s.title, items: s.items.map(i => (type === 'A' && rep[i.key] ? rep[i.key] : i)) }));
}

export const HEADERS = {
  questions: ['session_id', 'participant', 'material_version', 'task_id', 'condition', 'q_index', 'q_no', 'q_text', 'answer', 'status', 'plays', 'replays', 'resume_replays', 'audio_source', 'audio_fallback_reason',
    'first_play_ms', 'gap_from_prev_audio_end_ms', 'gap_from_prev_mark_ms', 'audio_end_ms', 'mark_ms', 'rt_ms', 'rt_basis', 'result_original', 'said_original', 'result_final', 'said_final', 'result_final_label', 'corrected', 'correction_reasons', 'audio_failed'],
  route: ['session_id', 'participant', 'task_id', 'seq', 'event_id', 'mark', 'mark_label', 'elapsed_ms', 'wall_time_utc', 'voided', 'void_reason', 'void_elapsed_ms', 'counted'],
  info: ['session_id', 'participant', 'task_id', 'message_type', 'planned_timing', 'message_id', 'message_text', 'T0_candidate_ms', 'T0_unmet', 'T1_candidate_ms', 'T1_during_calc', 'T1_unmet', 'T2_candidate_ms', 'T2_window_ms', 'T2_unmet',
    'decision', 'trigger_type', 'trigger_seq', 'trigger_elapsed_ms', 'trigger_lag_ms', 'status', 'presented', 'reasons', 'error', 'source', 'decided_at_utc', 'send_requested_at_utc', 'settled_at_utc', 'device_events'],
  scales: ['session_id', 'participant', 'task_id', 'message_type', 'planned_timing', 'message_id', 'scale_mode', 'plan_basis', 'q1', 'q2', 'q2_correct', 'q2_is_correct', 'interference_skipped'],
  summary: ['session_id', 'participant', 'experimenter', 'material_version', 'site_version', 'site_measured', 'task_id', 'task_order', 'condition', 'message_type', 'planned_timing', 'message_id', 'phase', 'aborted', 'abort_reason', 'trial_start_utc',
    'questions_total', 'questions_marked', 'questions_remaining', 'correct', 'wrong', 'none', 'accuracy', 'accuracy_answered', 'replays', 'resume_replays', 'corrections', 'voided_route_marks', 'clip_plays', 'tts_fallback_plays', 'audio_failures',
    'calc_end_reason', 'calc_end_ms', 'calc_duration_excl_pause_ms', 'interrupted_q_no', 'target1_ms', 'flat_entry_ms', 't2_point_ms', 'target2_ms', 'calc_end_to_target2_ms', 'message_status', 'message_trigger_elapsed_ms',
    'pause_count', 'pause_total_ms', 'trial_ms', 'trial_excl_pause_ms', 'cross_page_clock', 'voice', 'practice_attempts', 'notes', 'warnings', 'event_count'],
} as const;
export type CsvKind = keyof typeof HEADERS;
/**
 * 每个 CSV 末尾都追加两列设计信息：group（N 通知组 / A 主动服务组）与 comparison_scope。
 * 11.19 材料起组别与路线、题目绑定（P01—P03 做 MH01—MH03，P04—P06 做 MH04—MH06），comparison_scope = within_group_only：只做组内比较。
 */
export const DESIGN_COLUMNS = ['group', 'comparison_scope'] as const;
/** 量表列随材料而定：干扰 7 列 + 负荷 6 列。 */
export function headers(kind: CsvKind, c: Content): string[] {
  const head = kind !== 'scales' ? [...HEADERS[kind]] : [...HEADERS.scales, ...interferenceKeys(c).map(k => `interference_${k}`), ...c.questionnaire.workload.items.map(i => `workload_${i.key}`)];
  return [...head, ...DESIGN_COLUMNS];
}
/** 会话的组别与比较范围（11.18 会话没有 design，比较范围留空）。 */
export function designOf(s: any): { group: string; comparison_scope: string; note: string } {
  return { group: s.group ?? '', comparison_scope: s.content?.design?.comparison_scope ?? '', note: s.content?.design?.note ?? '' };
}

export function rows(kind: CsvKind, events: MhEvent[], messages: MessageView[]): unknown[][] {
  const s = reduce(events);
  const base = [s.session_id, s.participant];
  const out: unknown[][] = [];
  for (const t of s.tasks) {
    const f = t.formal; const cond = t.condition; const msg = messages.find(m => m.task_index === t.index);
    if (kind === 'questions') {
      if (f) for (const q of f.questions) out.push([s.session_id, s.participant, s.material_version, t.id, cond?.code ?? '', q.i + 1, q.no, q.text, q.answer, q.status, q.plays.length, q.replays, q.resume_replays, q.audio_source ?? '', q.audio_fallback_reason ?? '',
        num(q.first_play_ms), num(q.gap_from_prev_audio_end_ms), num(q.gap_from_prev_mark_ms), num(q.audio_end_ms), num(q.mark_ms), num(q.rt_ms), q.rt_basis ?? '',
        q.mark?.data.result ?? '', q.mark?.data.said ?? '', q.final?.result ?? '', q.final?.said ?? '', q.final ? RESULT_LABELS[q.final.result] : '', q.corrections.length ? 1 : 0, q.corrections.map((c: MhEvent) => c.data.reason ?? '').filter(Boolean).join(' | '), q.audio_failed ? 1 : 0]);
    } else if (kind === 'route') {
      if (f) for (const r of f.route) {
        const counted = [f.target1, f.target2, f.flat, f.t2point].includes(r.event) ? 1 : 0;
        out.push([...base, t.id, r.event.seq, r.event.id, r.mark, ROUTE_LABELS[r.mark], num(span(f.start, r.event)), iso(r.event.wall_ms), r.voided ? 1 : 0, r.voided?.data.reason ?? '', r.voided ? num(span(f.start, r.voided)) : '', counted]);
      }
    } else if (kind === 'info') {
      const m = f?.moments;
      out.push([...base, t.id, cond?.type ?? '', cond?.timing ?? '', cond?.message_id ?? '', cond?.text ?? '', num(m?.T0?.ms), m?.T0_unmet.join('；') ?? '', num(m?.T1?.ms), m?.T1 ? (m.T1.during_calc ? 1 : 0) : '', m?.T1_unmet.join('；') ?? '',
        num(m?.T2?.ms), num(m?.T2?.window_ms), m?.T2_unmet.join('；') ?? '', msg ? (msg.status === 'not_triggered' ? 'not_triggered' : msg.status === 'not_sent' && !msg.send_wall ? 'not_sent' : 'send') : 'pending',
        msg?.trigger_type ?? '', msg?.trigger_seq ?? '', num(msg?.trigger_elapsed_ms), num(msg?.trigger_lag_ms), msg?.status ?? '', msg ? (msg.presented ? 1 : 0) : '', msg?.reasons.join('；') ?? '', msg?.error ?? '', msg?.source ?? '',
        msg?.decided_wall ?? '', msg?.send_wall ?? '', msg?.settled_wall ?? '', msg?.device_events.length ? JSON.stringify(msg.device_events) : '']);
    } else if (kind === 'scales') {
      const c = s.content as Content; const used = cond ? interferenceItems(c, cond.type).flatMap(x => x.items.map(i => i.key)) : [];
      const q2spec = cond ? (t.meta as Content['tasks'][number]).messages[cond.type as 'N' | 'A'].q2 ?? null : null;
      const comp = t.comprehension?.data; const inter = t.interference?.data.values ?? null; const work = t.workload?.data.values ?? null;
      const mode = !t.plan ? '' : t.plan.data.message_presented ? 'full' : 'workload_only';
      const skipped = t.plan?.data.message_presented && comp?.q1 === c.questionnaire.comprehension.q1.skip_interference_on;
      out.push([...base, t.id, cond?.type ?? '', cond?.timing ?? '', cond?.message_id ?? '', mode, t.plan?.data.basis ?? '', comp?.q1 ?? (mode === 'workload_only' ? 'not_applicable' : ''), comp?.q2 ?? (mode === 'workload_only' ? 'not_applicable' : ''),
        q2spec?.correct ?? '', comp?.q2 ? (comp.q2 === q2spec?.correct ? 1 : 0) : mode === 'workload_only' ? 'not_applicable' : '', mode === 'workload_only' ? 'not_applicable' : skipped ? 1 : 0,
        ...interferenceKeys(c).map(k => (!used.includes(k) ? 'not_applicable' : mode === 'workload_only' ? 'not_applicable' : skipped ? 'skipped' : inter?.[k] ?? '')),
        ...c.questionnaire.workload.items.map(i => work?.[i.key] ?? '')]);
    } else {
      const st = f?.stats;
      out.push([s.session_id, s.participant, s.experimenter, s.material_version, s.site_version, s.site.measured ? 1 : 0, t.id, t.index + 1, cond?.code ?? '', cond?.type ?? '', cond?.timing ?? '', cond?.message_id ?? '', t.phase ?? 'not_opened',
        s.aborted ? 1 : 0, s.aborted?.data.reason ?? '', iso(f?.start.wall_ms),
        st?.total ?? '', st?.marked ?? '', st?.remaining ?? '', st?.correct ?? '', st?.wrong ?? '', st?.none ?? '', num(st?.accuracy, 4), num(st?.accuracy_answered, 4), st?.replays ?? '', st?.resume_replays ?? '', st?.corrections ?? '', st?.voided_route ?? '',
        st?.clip_plays ?? '', st?.tts_fallback_plays ?? '', st?.audio_failures ?? '',
        st?.calc_end_reason ? `${st.calc_end_reason}（${CALC_END_LABELS[st.calc_end_reason]}）` : '', num(st?.calc_end_ms), num(st?.calc_duration_excl_pause_ms), f && f.interrupted != null ? f.questions[f.interrupted].no : '',
        num(st?.target1_ms), num(f?.flat ? span(f.start, f.flat) : null), num(f?.t2point ? span(f.start, f.t2point) : null), num(st?.target2_ms), num(st?.calc_end_to_target2_ms), msg?.status ?? (f ? 'pending' : ''), num(msg?.trigger_elapsed_ms),
        st?.pause_count ?? '', num(st?.pause_total_ms), num(st?.trial_ms), num(st?.trial_excl_pause_ms), st ? (st.cross_page_clock ? 1 : 0) : '', s.voice ? `${s.voice.name ?? ''}${s.voice.local ? '（本地）' : ''}` : '',
        s.practice.attempt, s.notes.filter((n: MhEvent) => n.data.task === t.index).map((n: MhEvent) => n.data.text).join(' | '), s.warnings.join(' | '), s.event_count]);
    }
  }
  const d = designOf(s);
  return out.map(r => [...r, d.group, d.comparison_scope]);
}

export function exportJson(events: MhEvent[], receipts: { seq: number; received_at: string }[], messages: MessageView[]) {
  const s = reduce(events);
  return {
    experiment: EXPERIMENT, session_id: s.session_id, participant: s.participant, material_version: s.material_version, site_version: s.site_version, design: designOf(s), q2_version: s.content.q2_version ?? null, conditions: s.conditions,
    clock: 'elapsed_ms 均相对该任务「出发」（trial_start）；同一页面内用平板 performance.now 单调时钟，跨页面（刷新/重开）退回平板墙钟并标记 cross_page_clock；服务器接收与发送时间（UTC）另存，不与平板时间相减。trigger_lag_ms＝平板上触发事件产生到该批事件发出（同一页面单调时钟），不含网络单程时间。',
    presentation: s.content.presentation, audio: s.audio, timings: s.content.timings,
    tasks: s.tasks.map((t: any) => ({ task_id: t.id, condition: t.condition, phase: t.phase, scale_step: scaleStep(t), stats: t.formal?.stats ?? null,
      moments: t.formal ? { T0: t.formal.moments.T0 && { ms: t.formal.moments.T0.ms }, T0_unmet: t.formal.moments.T0_unmet, T1: t.formal.moments.T1 && { ms: t.formal.moments.T1.ms, during_calc: t.formal.moments.T1.during_calc }, T1_unmet: t.formal.moments.T1_unmet,
        T2: t.formal.moments.T2 && { ms: t.formal.moments.T2.ms, window_ms: t.formal.moments.T2.window_ms, calc_end_reason: t.formal.moments.T2.calc_end_reason }, T2_unmet: t.formal.moments.T2_unmet } : null,
      scale_plan: t.plan?.data ?? null, comprehension: t.comprehension?.data ?? null, interference: t.interference?.data ?? null, workload: t.workload?.data ?? null })),
    messages, interview: s.interview?.data ?? null, warnings: s.warnings, content: s.content, site: s.site, events, receipts,
  };
}
