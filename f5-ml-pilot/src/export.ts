import { reduce, span, scaleStep, activeMs, positionAt, ROUTE_LABELS, SEGMENT_LABELS, t2PointLabel, t0MessageFields, type MlEvent } from '../public/ml1120/core.js';
import { EXPERIMENT, type MessageView } from './store.ts';
import type { Content } from './content.ts';

/**
 * 导出：路线事件（含路标）、信息事件（每任务一行：T0/T1/T2 三个候选时刻的精确时间与位置，以及指定时机的发送结果）、量表、每任务汇总（行走时间）。
 * elapsed_ms 均相对该任务「出发」（含暂停）；active_ms 扣除安全暂停；*_utc 为平板墙钟（UTC，毫秒）。
 */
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

/** 每个时机的列：时刻（含暂停 / 扣除暂停）、平板墙钟、所在路段、最近路标、距该路标的毫秒数、位置说明。 */
const momentCols = (k: 'T0' | 'T1' | 'T2') => [`${k}_elapsed_ms`, `${k}_active_ms`, `${k}_wall_utc`, `${k}_segment`, `${k}_last_landmark`, `${k}_since_landmark_ms`, `${k}_point`, `${k}_unmet`];
export const HEADERS = {
  route: ['session_id', 'participant', 'task_id', 'seq', 'event_id', 'mark', 'mark_label', 'landmark_key', 'landmark_label', 'elapsed_ms', 'active_ms', 'wall_time_utc', 'segment', 'voided', 'void_reason', 'void_elapsed_ms', 'counted'],
  info: ['session_id', 'participant', 'task_id', 'message_type', 'planned_timing', 'message_id', 'message_text', ...momentCols('T0'), 'T0_late_ms',
    'due_active_ms', 'sent_active_ms', 'defer_ms', 'stair_deferred', ...momentCols('T1'), ...momentCols('T2'), 'T2_window_ms', 'flat_entry_ms',
    'decision', 'trigger_type', 'trigger_seq', 'trigger_elapsed_ms', 'trigger_active_ms', 'trigger_wall_utc', 'trigger_segment', 'trigger_last_landmark', 'trigger_lag_ms', 'status', 'presented', 'reasons', 'error', 'source',
    'decided_at_utc', 'send_requested_at_utc', 'settled_at_utc', 'device_events', 'read_done_key', 'read_done_request_id', 'read_done_wall_utc', 'read_done_elapsed_ms'],
  scales: ['session_id', 'participant', 'task_id', 'message_type', 'planned_timing', 'message_id', 'scale_mode', 'plan_basis', 'q1', 'q2', 'q2_correct', 'q2_is_correct', 'interference_skipped'],
  summary: ['session_id', 'participant', 'experimenter', 'material_version', 'site_version', 'site_measured', 'task_id', 'task_order', 'condition', 'message_type', 'planned_timing', 'message_id', 'phase', 'aborted', 'abort_reason', 'trial_start_utc',
    'target1_ms', 'target2_ms', 'target1_to_target2_ms', 'target1_excl_pause_ms', 'target1_to_target2_excl_pause_ms', 'trial_ms', 'trial_excl_pause_ms', 'flat_entry_ms', 't2_point_ms', 'pause_count', 'pause_total_ms',
    'landmarks_marked', 'voided_route_marks', 'planned_trigger_elapsed_ms', 'planned_trigger_active_ms', 'planned_trigger_segment', 'message_status', 'cross_page_clock', 'notes', 'warnings', 'event_count'],
} as const;
export type CsvKind = keyof typeof HEADERS;
/** 每个 CSV 末尾都追加两列设计信息：group（N 通知组 / A 主动服务组）与 comparison_scope（within_group_only：只做组内比较）。 */
export const DESIGN_COLUMNS = ['group', 'comparison_scope'] as const;
/** 量表列随材料而定：干扰 7 列 + 负荷 6 列。 */
export function headers(kind: CsvKind, c: Content): string[] {
  const head = kind !== 'scales' ? [...HEADERS[kind]] : [...HEADERS.scales, ...interferenceKeys(c).map(k => `interference_${k}`), ...c.questionnaire.workload.items.map(i => `workload_${i.key}`)];
  return [...head, ...DESIGN_COLUMNS];
}
export function designOf(s: any): { group: string; comparison_scope: string; note: string } {
  return { group: s.group ?? '', comparison_scope: s.content?.design?.comparison_scope ?? '', note: s.content?.design?.note ?? '' };
}
const lmText = (p: any) => (p?.last_landmark ? `${p.last_landmark.label}（${p.last_landmark.key}）` : '');
function momentRow(m: any, unmet: string[] | undefined) {
  const p = m?.position;
  return [num(m?.ms), num(m?.active_ms), iso(m?.wall_ms), p ? p.segment : '', lmText(p), num(p?.since_landmark_ms), m?.point ?? '', unmet?.join('；') ?? ''];
}

export function rows(kind: CsvKind, events: MlEvent[], messages: MessageView[]): unknown[][] {
  const s = reduce(events);
  const base = [s.session_id, s.participant];
  const out: unknown[][] = [];
  for (const t of s.tasks) {
    const f = t.formal; const cond = t.condition; const msg = messages.find(m => m.task_index === t.index);
    if (kind === 'route') {
      if (f) {
        const lms = s.site.tasks?.[t.id]?.landmarks ?? [];
        const t0Rows = [...f.t0_due, ...f.t0_confirmed].map((e: MlEvent) => ({ e, mark: e.type, key: null, voided: null }));
        const rowsOf = [...f.route.map((r: any) => ({ e: r.event, mark: r.mark, key: r.key, voided: r.voided })), ...t0Rows].sort((a, b) => a.e.seq - b.e.seq);
        for (const r of rowsOf) {
          const counted = r.mark === 'landmark' ? !r.voided
            : [f.moments.T0?.event, f.moments.T0?.confirmation, f.target1, f.target2, f.flat, f.t2point].includes(r.e);
          const pos = positionAt(s, t, r.e)?.segment ?? '';
          let label = ROUTE_LABELS[r.mark];
          if (r.mark === 't0_due') label = `T0 自动记录（出发后满 ${s.content.timing.t0_after_start_ms / 1000} 秒，不含暂停）`;
          if (r.mark === 't0_confirmed') label = r.e.data.stair_deferred ? '楼梯避让后发送 T0' : '立即发送 T0';
          if (r.mark === 't2_point') label = `${t2PointLabel(s.site, t.id)}（T2）`;
          out.push([...base, t.id, r.e.seq, r.e.id, r.mark, label, r.key ?? '', r.key ? lms.find((l: any) => l.key === r.key)?.label ?? '' : '',
            num(span(f.start, r.e)), num(activeMs(f, r.e)), iso(r.e.wall_ms), pos, r.voided ? 1 : 0, r.voided?.data.reason ?? '', r.voided ? num(span(f.start, r.voided)) : '', counted ? 1 : 0]);
        }
      }
    } else if (kind === 'info') {
      const m = f?.moments;
      const read = t.read_done;
      out.push([...base, t.id, cond?.type ?? '', cond?.timing ?? '', cond?.message_id ?? '', cond?.text ?? '',
        ...momentRow(m?.T0, m?.T0_unmet), num(m?.T0?.late_ms),
        num(m?.T0?.due_active_ms), num(m?.T0?.sent_active_ms), num(m?.T0?.defer_ms), m?.T0?.stair_deferred ?? '',
        ...momentRow(m?.T1, m?.T1_unmet), ...momentRow(m?.T2, m?.T2_unmet), num(m?.T2?.window_ms), num(f?.stats.flat_entry_ms),
        msg ? (msg.status === 'not_triggered' ? 'not_triggered' : msg.status === 'not_sent' && !msg.send_wall ? 'not_sent' : 'send') : f ? 'pending' : '',
        msg?.trigger_type ?? '', msg?.trigger_seq ?? '', num(msg?.trigger_elapsed_ms), num(msg?.trigger_active_ms), msg?.trigger_wall_utc ?? '', msg?.trigger_position?.segment ?? '', lmText(msg?.trigger_position), num(msg?.trigger_lag_ms),
        msg?.status ?? '', msg ? (msg.presented ? 1 : 0) : '', msg?.reasons.join('；') ?? '', msg?.error ?? '', msg?.source ?? '',
        msg?.decided_wall ?? '', msg?.send_wall ?? '', msg?.settled_wall ?? '', msg?.device_events.length ? JSON.stringify(msg.device_events) : '',
        read?.data.key ?? '', read?.data.request_id ?? '', iso(read?.wall_ms), num(span(f?.start, read))]);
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
      const st = f?.stats; const planned = cond && f ? f.moments[cond.timing] : null;
      out.push([s.session_id, s.participant, s.experimenter, s.material_version, s.site_version, s.site.measured ? 1 : 0, t.id, t.index + 1, cond?.code ?? '', cond?.type ?? '', cond?.timing ?? '', cond?.message_id ?? '', t.phase ?? 'not_opened',
        s.aborted ? 1 : 0, s.aborted?.data.reason ?? '', iso(f?.start.wall_ms),
        num(st?.target1_ms), num(st?.target2_ms), num(st?.target1_to_target2_ms), num(st?.target1_excl_pause_ms), num(st?.target1_to_target2_excl_pause_ms), num(st?.trial_ms), num(st?.trial_excl_pause_ms),
        num(st?.flat_entry_ms), num(st?.t2_point_ms), st?.pause_count ?? '', num(st?.pause_total_ms), st?.landmarks_marked ?? '', st?.voided_route ?? '',
        num(planned?.ms), num(planned?.active_ms), planned?.position?.segment ?? '', msg?.status ?? (f ? 'pending' : ''), st ? (st.cross_page_clock ? 1 : 0) : '',
        s.notes.filter((n: MlEvent) => n.data.task === t.index).map((n: MlEvent) => n.data.text).join(' | '), s.warnings.join(' | '), s.event_count]);
    }
  }
  const d = designOf(s);
  return out.map(r => [...r, d.group, d.comparison_scope]);
}

const momentJson = (m: any) => m && {
  elapsed_ms: m.ms, active_ms: m.active_ms, wall_utc: iso(m.wall_ms), position: m.position, point: m.point ?? null,
  ...(m.late_ms != null ? { late_ms: m.late_ms } : {}), ...(m.window_ms !== undefined ? { window_ms: m.window_ms } : {}),
  ...(m.due_active_ms !== undefined ? { due_active_ms: m.due_active_ms, sent_active_ms: m.sent_active_ms,
    defer_ms: m.defer_ms, stair_deferred: m.stair_deferred, trigger_type: m.trigger_type } : {}),
};
export function exportJson(events: MlEvent[], receipts: { seq: number; received_at: string }[], messages: MessageView[]) {
  const s = reduce(events);
  return {
    experiment: EXPERIMENT, session_id: s.session_id, participant: s.participant, material_version: s.material_version, site_version: s.site_version, design: designOf(s), q2_version: s.content.q2_version ?? null, conditions: s.conditions,
    clock: 'elapsed_ms 均相对该任务「出发」（trial_start），含暂停；active_ms 扣除安全暂停；同一页面内用平板 performance.now 单调时钟，跨页面（刷新/重开）退回平板墙钟并标记 cross_page_clock；wall_utc 为平板墙钟。服务器接收与发送时间（UTC）另存，不与平板时间相减。trigger_lag_ms＝平板上触发事件产生到该批事件发出（同一页面单调时钟），不含网络单程时间。',
    position: '位置为辅助记录（不用定位设备）：segment＝所在路段（to_target1 起点→目标1 / at_target1 目标1门口 / to_target2 目标1→目标2 / after_target2）；last_landmark＝此前最近一次由实验员点选的路标；路标名称见 site。',
    segment_labels: SEGMENT_LABELS, presentation: s.content.presentation, timings: s.content.timings,
    tasks: s.tasks.map((t: any) => ({ task_id: t.id, condition: t.condition, phase: t.phase, scale_step: scaleStep(t), stats: t.formal?.stats ?? null,
      moments: t.formal ? { T0: momentJson(t.formal.moments.T0), T0_unmet: t.formal.moments.T0_unmet, T1: momentJson(t.formal.moments.T1), T1_unmet: t.formal.moments.T1_unmet, T2: momentJson(t.formal.moments.T2), T2_unmet: t.formal.moments.T2_unmet } : null,
      read_done: t.read_done ? { key: t.read_done.data.key, request_id: t.read_done.data.request_id, wall_utc: iso(t.read_done.wall_ms),
        elapsed_ms: span(t.formal.start, t.read_done), event_id: t.read_done.id } : null,
      scale_plan: t.plan?.data ?? null, comprehension: t.comprehension?.data ?? null, interference: t.interference?.data ?? null, workload: t.workload?.data ?? null })),
    messages: messages.map(m => ({ ...m, ...t0MessageFields(s.content, s.tasks[m.task_index]) })),
    interview: s.interview?.data ?? null, warnings: s.warnings, content: s.content, site: s.site, events, receipts,
  };
}
