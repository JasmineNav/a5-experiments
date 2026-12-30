import { reduce, span, ROUTE_LABELS, RESULT_LABELS, CALC_END_LABELS, type MhEvent } from '../public/pilot4mh/core.js';
import { EXPERIMENT } from './store.ts';

/** 导出：逐题记录、路线事件、信息事件（本 pilot 只有候选时刻，未发送任何信息）、试次汇总。时间均为相对「出发」的毫秒。 */
const iso = (ms: number | null | undefined) => (ms == null ? '' : new Date(ms).toISOString());
const num = (v: number | null | undefined, digits = 1) => (v == null || Number.isNaN(v) ? '' : String(Math.round(v * 10 ** digits) / 10 ** digits));

export function csv(header: string[], rows: unknown[][]): string {
  const cell = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return '\uFEFF' + [header, ...rows].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

export const HEADERS = {
  questions: ['session_id', 'participant', 'material_version', 'route_id', 'bank_id', 'q_index', 'q_no', 'q_text', 'answer', 'status', 'plays', 'replays', 'resume_replays', 'first_play_ms', 'tts_end_ms', 'mark_ms', 'rt_ms', 'rt_basis', 'result_original', 'said_original', 'result_final', 'said_final', 'result_final_label', 'corrected', 'correction_reasons', 'tts_failed'],
  route: ['session_id', 'participant', 'seq', 'event_id', 'mark', 'mark_label', 'elapsed_ms', 'wall_time_utc', 'voided', 'void_reason', 'void_elapsed_ms', 'counted'],
  info: ['session_id', 'participant', 'moment', 'triggered', 'elapsed_ms', 'detail', 'unmet_reasons', 'message_sent'],
  summary: ['session_id', 'participant', 'experimenter', 'material_version', 'site_version', 'site_measured', 'route_id', 'task_id', 'condition', 'bank_id', 'stage', 'aborted', 'abort_reason', 'trial_start_utc', 'questions_total', 'questions_marked', 'questions_remaining', 'correct', 'wrong', 'none', 'accuracy', 'accuracy_answered', 'replays', 'resume_replays', 'corrections', 'voided_route_marks', 'calc_end_reason', 'calc_end_ms', 'calc_duration_excl_pause_ms', 'interrupted_q_no', 'target1_ms', 'target2_ms', 'calc_end_to_target2_ms', 'T0_ms', 'T0_during_calc', 'T1_ms', 'T1_during_calc', 'T2_triggered', 'T2_ms', 'T2_last_condition', 'T2_window_ms', 'T2_unmet', 'pause_count', 'pause_total_ms', 'trial_ms', 'trial_excl_pause_ms', 'tts_failures', 'cross_page_clock', 'voice', 'practice_attempts', 'questionnaire_json', 'interview_json', 'notes', 'warnings', 'event_count'],
} as const;
export type CsvKind = keyof typeof HEADERS;

export function rows(kind: CsvKind, events: MhEvent[]): unknown[][] {
  const s = reduce(events); const f = s.formal;
  const base = [s.session_id, s.participant];
  if (kind === 'questions') return f ? f.questions.map((q: any) => [s.session_id, s.participant, s.material_version, s.route_id, s.bank_id, q.i + 1, q.no, q.text, q.answer, q.status, q.plays.length, q.replays, q.resume_replays, num(q.first_play_ms), num(q.tts_end_ms), num(q.mark_ms), num(q.rt_ms), q.rt_basis ?? '',
    q.mark?.data.result ?? '', q.mark?.data.said ?? '', q.final?.result ?? '', q.final?.said ?? '', q.final ? RESULT_LABELS[q.final.result] : '', q.corrections.length ? 1 : 0, q.corrections.map((c: MhEvent) => c.data.reason ?? '').filter(Boolean).join(' | '), q.tts_failed ? 1 : 0]) : [];
  if (kind === 'route') return f ? f.route.map((r: any) => {
    const counted = [f.t0, f.target1, f.target2, f.flat, f.direction].includes(r.event) ? 1 : 0;
    return [...base, r.event.seq, r.event.id, r.mark, ROUTE_LABELS[r.mark], num(span(f.start, r.event)), iso(r.event.wall_ms), r.voided ? 1 : 0, r.voided?.data.reason ?? '', r.voided ? num(span(f.start, r.voided)) : '', counted];
  }) : [];
  if (kind === 'info') {
    if (!f) return [];
    const m = f.moments;
    return [
      [...base, 'T0', m.T0 ? 1 : 0, num(m.T0?.ms), m.T0 ? `计算${m.T0.during_calc ? '进行中' : '已结束'}；${m.T0.before_target1 ? '到达目标1之前' : '到达目标1之后'}` : '未记录 T0 点', '', 0],
      [...base, 'T1', m.T1 ? 1 : 0, num(m.T1?.ms), m.T1 ? `计算${m.T1.during_calc ? '进行中' : '已结束'}` : '未到达目标1', '', 0],
      [...base, 'T2', m.T2 ? 1 : 0, num(m.T2?.ms), m.T2 ? `最后满足的条件：${m.T2.last_condition}；距终点 ${num(m.T2.window_ms)} ms` : '', m.T2_unmet.join('；'), 0],
    ];
  }
  const st = f?.stats;
  const qn = s.questionnaire?.data.answers ?? null; const iv = s.interview?.data ?? null;
  return [[s.session_id, s.participant, s.experimenter, s.material_version, s.site_version, s.site.measured ? 1 : 0, s.route_id, s.task_id, s.condition, s.bank_id, s.stage, s.aborted ? 1 : 0, s.aborted?.data.reason ?? '', iso(f?.start.wall_ms),
    st?.total ?? '', st?.marked ?? '', st?.remaining ?? '', st?.correct ?? '', st?.wrong ?? '', st?.none ?? '', num(st?.accuracy, 4), num(st?.accuracy_answered, 4), st?.replays ?? '', st?.resume_replays ?? '', st?.corrections ?? '', st?.voided_route ?? '',
    st?.calc_end_reason ? `${st.calc_end_reason}（${CALC_END_LABELS[st.calc_end_reason]}）` : '', num(st?.calc_end_ms), num(st?.calc_duration_excl_pause_ms), f && f.interrupted != null ? f.questions[f.interrupted].no : '',
    num(st?.target1_ms), num(st?.target2_ms), num(st?.calc_end_to_target2_ms), num(f?.moments.T0?.ms), f?.moments.T0 ? (f.moments.T0.during_calc ? 1 : 0) : '', num(f?.moments.T1?.ms), f?.moments.T1 ? (f.moments.T1.during_calc ? 1 : 0) : '',
    f ? (f.moments.T2 ? 1 : 0) : '', num(f?.moments.T2?.ms), f?.moments.T2?.last_condition ?? '', num(f?.moments.T2?.window_ms), f?.moments.T2_unmet.join('；') ?? '',
    st?.pause_count ?? '', num(st?.pause_total_ms), num(st?.trial_ms), num(st?.trial_excl_pause_ms), st?.tts_failures ?? '', st ? (st.cross_page_clock ? 1 : 0) : '', s.voice ? `${s.voice.name ?? ''}${s.voice.local ? '（本地）' : ''}` : '',
    s.practice.attempt, qn ? JSON.stringify(qn) : '', iv ? JSON.stringify(iv) : '', s.notes.map((n: MhEvent) => n.data.text).join(' | '), s.warnings.join(' | '), s.event_count]];
}

export function exportJson(events: MhEvent[], receipts: { seq: number; received_at: string }[]) {
  const s = reduce(events); const f = s.formal;
  return {
    experiment: EXPERIMENT, session_id: s.session_id, participant: s.participant, material_version: s.material_version, site_version: s.site_version,
    clock: 'elapsed_ms 均相对「出发」（trial_start）；同一页面内用平板 performance.now 单调时钟，跨页面（刷新/重开）退回平板墙钟并标记 cross_page_clock；wall_ms 为平板墙钟，服务器接收时间（received_at，UTC）另存，不与平板时间相减。',
    glasses: 'not_connected', messages_sent: 0,
    content: s.content, site: s.site, candidate_moment_rules: s.content.candidate_moments,
    summary: f ? { stats: f.stats, moments: { T0: f.moments.T0 && { ms: f.moments.T0.ms, during_calc: f.moments.T0.during_calc }, T1: f.moments.T1 && { ms: f.moments.T1.ms, during_calc: f.moments.T1.during_calc }, T2: f.moments.T2 && { ms: f.moments.T2.ms, last_condition: f.moments.T2.last_condition, window_ms: f.moments.T2.window_ms }, T2_unmet: f.moments.T2_unmet } } : null,
    questionnaire: s.questionnaire?.data ?? null, interview: s.interview?.data ?? null, warnings: s.warnings,
    events, receipts,
  };
}
