import {
  ET2_DISPATCH_MS,
  EXPERIMENT_ID,
  INTERVIEW_PROMPTS,
  NASA_TLX_ITEMS,
  NOTIFICATIONS_BY_ID,
  SIMULATED_ARRIVAL_MS,
  type TimingStrategy,
  type ValueTier,
} from './content.ts';
import type { DigitScoreRow, MessageSummary, SessionState, Stage3Mh2BackStore, TrialRuntimeState } from './store.ts';

function csvEscape(value: unknown): string {
  if (value === null || value === undefined) return '';
  const s = String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toUtf8BomCsv(headers: readonly string[], rows: readonly unknown[][]): string {
  const lines = [headers.map(csvEscape).join(','), ...rows.map((r) => r.map(csvEscape).join(','))];
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

function sameRunDiff(a: number | null, aRun: string | null, b: number | null, bRun: string | null): number | null {
  if (a === null || b === null || !aRun || !bRun || aRun !== bRun) return null;
  return Math.round(b - a);
}

function samePageDiff(a: number | null, aPage: string | null, b: number | null, bPage: string | null): number | null {
  if (a === null || b === null || !aPage || !bPage || aPage !== bPage) return null;
  return Math.round(b - a);
}

function rateOrBlank(num: number, den: number): string {
  if (den <= 0) return '';
  return (num / den).toFixed(4);
}

function meanOrBlank(vals: number[], digits = 1): string {
  if (!vals.length) return '';
  return (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(digits);
}

function summarizeSegment(rows: DigitScoreRow[]) {
  const scored = rows.filter((r) => r.outcome === 'hit' || r.outcome === 'miss' || r.outcome === 'fa' || r.outcome === 'cr');
  const targets = scored.filter((r) => r.is_target);
  const nonTargets = scored.filter((r) => !r.is_target);
  const hits = targets.filter((r) => r.outcome === 'hit').length;
  const misses = targets.filter((r) => r.outcome === 'miss').length;
  const fas = nonTargets.filter((r) => r.outcome === 'fa').length;
  const crs = nonTargets.filter((r) => r.outcome === 'cr').length;
  const hitRts = targets.filter((r) => r.outcome === 'hit' && r.rt_ms !== null).map((r) => r.rt_ms as number);
  const hitRate = targets.length > 0 ? hits / targets.length : null;
  const crRate = nonTargets.length > 0 ? crs / nonTargets.length : null;
  const balancedAcc = hitRate !== null && crRate !== null ? ((hitRate + crRate) / 2).toFixed(4) : '';
  return {
    scored_count: scored.length,
    targets_count: targets.length,
    non_targets_count: nonTargets.length,
    hits,
    misses,
    fas,
    crs,
    hit_rate: hitRate !== null ? hitRate.toFixed(4) : '', // BLANK when 0 targets (e.g. Pattern B pre_3_5)!
    fa_rate: nonTargets.length > 0 ? (fas / nonTargets.length).toFixed(4) : '',
    acc: scored.length > 0 ? ((hits + crs) / scored.length).toFixed(4) : '',
    balanced_acc: balancedAcc,
    mean_hit_rt_ms: meanOrBlank(hitRts, 1),
  };
}

export const TRIALS_SUMMARY_HEADERS = [
  'experiment_id',
  'material_version',
  'session_id',
  'trial_id',
  'participant_id',
  'trial_index',
  'is_practice',
  'attempt_number',
  'trial_status',
  'start_direction',
  'condition_code',
  'value_tier',
  'strategy',
  'notification_id',
  'sequence_id',
  'target_pattern',
  'runtime_instance_id',
  'client_page_id',
  'notification_request_id',
  'render_mode',
  'card_width_px',
  'trial_start_server_ms',
  'notif_simulated_arrival_server_ms',
  'notif_dispatch_server_ms',
  'planned_wait_ms',
  'actual_wait_server_ms',
  'glasses_device_id',
  'glasses_clock_id',
  'glasses_cue_started_device_ms',
  'glasses_drawn_device_ms',
  'glasses_dismissed_device_ms',
  'glasses_display_duration_ms',
  'message_status',
  'dismiss_reason',
  'stage1_end_server_ms',
  'ready_cue_ended_server_ms',
  'n_unlock_server_ms',
  'n_unlock_trigger',
  'n_key_released_at_unlock',
  'stage2_press_n_server_ms',
  'forced_wait_server_ms',
  'voluntary_continue_server_ms',
  'transition_total_server_ms',
  'transition_total_phone_ms',
  'early_continue_press_count',
  'stage2_first_valid_press_phone_ms',
  'notif_hidden_to_eval_approx_ms',
  'walking_duration_server_ms',
  // Stage 1 four segments (24 digits: pre 3-14, boundary 15, notif 16-21, tail 22-24)
  's1_pre3_14_targets',
  's1_pre3_14_hits',
  's1_pre3_14_hit_rate',
  's1_pre3_14_fa_rate',
  's1_boundary15_outcome',
  's1_notif16_21_targets',
  's1_notif16_21_hits',
  's1_notif16_21_fas',
  's1_notif16_21_hit_rate',
  's1_notif16_21_fa_rate',
  's1_notif16_21_balanced_acc',
  's1_notif16_21_mean_hit_rt_ms',
  's1_tail22_24_targets',
  's1_tail22_24_hits',
  's1_tail22_24_hit_rate',
  's1_tail22_24_fa_rate',
  's1_overall_hits',
  's1_overall_misses',
  's1_overall_fas',
  's1_overall_crs',
  's1_overall_balanced_acc',
  // Stage 2 recovery & overall (recover 3-6, post 7-24)
  's2_recover3_6_targets',
  's2_recover3_6_hits',
  's2_recover3_6_acc',
  's2_first_target_hit',
  's2_first_target_rt_ms',
  's2_overall_hits',
  's2_overall_misses',
  's2_overall_fas',
  's2_overall_crs',
  's2_overall_balanced_acc',
  // Anomalies & questionnaire
  'has_anomaly',
  'has_manual_override_timeout',
  'anomaly_codes',
  'field_anomaly_notes',
  'q1_interference',
  'q2_notice',
  'q2_1_choice',
  'q2_1_correct',
  'q3_acceptability',
  'q4_preference',
] as const;

export function buildTrialsSummaryRows(store: Stage3Mh2BackStore, sessions: SessionState[]): unknown[][] {
  const rows: unknown[][] = [];
  for (const s of sessions) {
    for (const t of s.trials) {
      if (t.status === 'pending' && t.trial_start_server_ms === null) continue;
      const msg: MessageSummary | null = store.getMessage(t.notification_request_id);
      const digits = store.scoreTrialDigits(s.session_id, t);
      const s1Digits = digits.filter((d) => d.stage === 1);
      const s2Digits = digits.filter((d) => d.stage === 2);

      const s1Pre = summarizeSegment(s1Digits.filter((d) => d.analysis_segment === 'pre_3_14'));
      const s1Bound15 = s1Digits.find((d) => d.analysis_segment === 'boundary_15')?.outcome ?? '';
      const s1Notif = summarizeSegment(s1Digits.filter((d) => d.analysis_segment === 'notif_16_21'));
      const s1Tail = summarizeSegment(s1Digits.filter((d) => d.analysis_segment === 'tail_22_24'));
      const s1All = summarizeSegment(s1Digits);

      const s2Rec = summarizeSegment(s2Digits.filter((d) => d.analysis_segment === 'recover_3_6'));
      const s2FirstTarget = s2Digits.find((d) => d.digit_pos >= 3 && d.digit_pos <= 6 && d.is_target) ?? null;
      const s2FirstHit =
        s2FirstTarget && (s2FirstTarget.outcome === 'hit' || s2FirstTarget.outcome === 'miss')
          ? s2FirstTarget.outcome === 'hit'
            ? 1
            : 0
          : '';
      const s2FirstRt =
        s2FirstTarget && s2FirstTarget.outcome === 'hit' && s2FirstTarget.rt_ms !== null ? s2FirstTarget.rt_ms : '';
      const s2All = summarizeSegment(s2Digits);

      const plannedWait = t.planned.strategy === 'ET2' ? ET2_DISPATCH_MS - SIMULATED_ARRIVAL_MS : t.planned.strategy === 'ET0' ? 0 : '';
      const actualWait =
        t.planned.strategy !== 'ET3'
          ? sameRunDiff(t.notif_simulated_arrival_server_ms, t.server_run_id, t.notif_dispatch_server_ms, t.server_run_id)
          : null;

      const forcedWait = sameRunDiff(t.stage1_end_server_ms, t.server_run_id, t.n_unlock_server_ms, t.server_run_id);
      const voluntaryContinue = sameRunDiff(t.n_unlock_server_ms, t.server_run_id, t.stage2_press_n_server_ms, t.server_run_id);
      const transitionTotalServer = sameRunDiff(
        t.stage1_end_server_ms,
        t.server_run_id,
        t.stage2_press_n_server_ms,
        t.server_run_id,
      );
      const transitionTotalPhone = samePageDiff(
        t.stage1_end_phone_ms,
        t.trial_client_page_id,
        t.stage2_press_n_phone_ms,
        t.trial_client_page_id,
      );
      const hiddenToEvalApprox =
        msg && msg.hide_confirmed_mono_ms !== null
          ? sameRunDiff(msg.hide_confirmed_mono_ms, msg.server_run_id, t.eval_part1_opened_server_ms, t.server_run_id)
          : null;
      const walkDur = sameRunDiff(t.trial_start_server_ms, t.server_run_id, t.stage2_completed_server_ms, t.server_run_id);

      const dismissReason =
        t.planned.strategy === 'ET3'
          ? 'not_shown_et3'
          : t.manual_override_approved
            ? 'manual_override_after_hide_timeout'
            : msg?.hide_reason ?? (msg?.status === 'failed' || msg?.status === 'unknown' ? 'device_error' : '');

      const anomalyCodes = [...new Set(t.anomalies.map((a) => a.kind))].join(';');

      rows.push([
        EXPERIMENT_ID,
        s.material_version,
        s.session_id,
        t.trial_id,
        s.participant_id,
        t.planned.trial_index,
        t.planned.is_practice ? 1 : 0,
        t.attempt_number,
        t.status,
        t.planned.start_direction,
        t.planned.condition_code,
        t.planned.value_tier,
        t.planned.strategy,
        t.planned.notification_id,
        t.planned.sequence_id,
        t.planned.target_pattern,
        t.server_run_id,
        t.trial_client_page_id ?? '',
        t.notification_request_id ?? '',
        msg?.render_mode ?? '',
        msg?.card_width_px ?? '',
        t.trial_start_server_ms !== null ? Math.round(t.trial_start_server_ms) : '',
        t.notif_simulated_arrival_server_ms !== null ? Math.round(t.notif_simulated_arrival_server_ms) : '',
        t.notif_dispatch_server_ms !== null ? Math.round(t.notif_dispatch_server_ms) : '',
        plannedWait,
        actualWait ?? '',
        msg?.device_id ?? '',
        msg?.glasses_clock_id ?? '',
        msg?.cue_started_device_ms !== null && msg?.cue_started_device_ms !== undefined ? Math.round(msg.cue_started_device_ms) : '',
        msg?.drawn_device_ms !== null && msg?.drawn_device_ms !== undefined ? Math.round(msg.drawn_device_ms) : '',
        msg?.dismissed_device_ms !== null && msg?.dismissed_device_ms !== undefined ? Math.round(msg.dismissed_device_ms) : '',
        msg?.glasses_display_duration_ms ?? '',
        msg?.status ?? (t.planned.strategy === 'ET3' ? 'not_sent_et3' : ''),
        dismissReason,
        t.stage1_end_server_ms !== null ? Math.round(t.stage1_end_server_ms) : '',
        t.ready_cue_ended_server_ms !== null ? Math.round(t.ready_cue_ended_server_ms) : '',
        t.n_unlock_server_ms !== null ? Math.round(t.n_unlock_server_ms) : '',
        t.n_unlock_trigger ?? '',
        t.n_key_released_at_unlock === null ? '' : t.n_key_released_at_unlock ? 1 : 0,
        t.stage2_press_n_server_ms !== null ? Math.round(t.stage2_press_n_server_ms) : '',
        forcedWait ?? '',
        voluntaryContinue ?? '',
        transitionTotalServer ?? '',
        transitionTotalPhone ?? '',
        t.early_continue_press_count,
        t.stage2_first_valid_press_phone_ms !== null ? Math.round(t.stage2_first_valid_press_phone_ms) : '',
        hiddenToEvalApprox ?? '',
        walkDur ?? '',
        // Stage 1
        s1Pre.targets_count,
        s1Pre.hits,
        s1Pre.hit_rate,
        s1Pre.fa_rate,
        s1Bound15,
        s1Notif.targets_count,
        s1Notif.hits,
        s1Notif.fas,
        s1Notif.hit_rate,
        s1Notif.fa_rate,
        s1Notif.balanced_acc,
        s1Notif.mean_hit_rt_ms,
        s1Tail.targets_count,
        s1Tail.hits,
        s1Tail.hit_rate,
        s1Tail.fa_rate,
        s1All.hits,
        s1All.misses,
        s1All.fas,
        s1All.crs,
        s1All.balanced_acc,
        // Stage 2
        s2Rec.targets_count,
        s2Rec.hits,
        s2Rec.acc,
        s2FirstHit,
        s2FirstRt,
        s2All.hits,
        s2All.misses,
        s2All.fas,
        s2All.crs,
        s2All.balanced_acc,
        // Anomalies & eval
        t.anomalies.length > 0 ? 1 : 0,
        t.manual_override_approved ? 1 : 0,
        anomalyCodes,
        t.field_anomaly_notes.join(' | '),
        t.eval_part1?.q1_interference ?? '',
        t.eval_part1?.q2_notice ?? '',
        t.eval_part1?.q2_1_choice ?? '',
        t.eval_part1?.q2_1_correct === null || t.eval_part1?.q2_1_correct === undefined
          ? ''
          : t.eval_part1.q2_1_correct
            ? 1
            : 0,
        t.eval_part2?.q3_acceptability ?? '',
        t.eval_part2?.q4_preference ?? '',
      ]);
    }
  }
  return rows;
}

export const NBACK_DIGITS_HEADERS = [
  'session_id',
  'trial_id',
  'participant_id',
  'trial_index',
  'is_practice',
  'strategy',
  'value_tier',
  'sequence_id',
  'target_pattern',
  'stage',
  'digit_pos',
  'analysis_segment',
  'digit_value',
  'is_target',
  'non_target_repeat_type',
  'scheduled_onset_rel_ms',
  'actual_onset_phone_ms',
  'clock_source',
  'client_page_id',
  'runtime_instance_id',
  'responded_n',
  'rt_ms',
  'outcome',
  'early_press_count',
  'duplicate_press_count',
  'key_repeat_count',
  'pre_judgement_press_count',
  'card_state_at_onset',
] as const;

export function buildNbackDigitsRows(store: Stage3Mh2BackStore, sessions: SessionState[]): unknown[][] {
  const out: unknown[][] = [];
  for (const s of sessions) {
    for (const t of s.trials) {
      if (t.status === 'pending' && t.trial_start_server_ms === null) continue;
      const scored = store.scoreTrialDigits(s.session_id, t);
      for (const d of scored) {
        out.push([
          s.session_id,
          t.trial_id,
          s.participant_id,
          t.planned.trial_index,
          t.planned.is_practice ? 1 : 0,
          t.planned.strategy,
          t.planned.value_tier,
          t.planned.sequence_id,
          t.planned.target_pattern,
          d.stage,
          d.digit_pos,
          d.analysis_segment,
          d.digit_value,
          d.is_target ? 1 : 0,
          d.non_target_repeat_type,
          d.scheduled_onset_rel_ms,
          d.actual_onset_phone_ms ?? '',
          d.clock_source ?? '',
          d.client_page_id ?? '',
          t.server_run_id,
          d.responded_n ? 1 : 0,
          d.rt_ms ?? '',
          d.outcome,
          d.early_press_count,
          d.duplicate_press_count,
          d.key_repeat_count,
          d.pre_judgement_press_count,
          d.card_state_at_onset,
        ]);
      }
    }
  }
  return out;
}

export const INFO_SUMMARY_HEADERS = [
  'group_type',
  'group_key',
  'valid_formal_trials',
  'device_error_excluded_trials',
  'active_presented_trials',
  'noticed_trials',
  'q2_1_correct_count',
  'overall_info_acquisition_rate',
  'active_presentation_info_rate',
  'noticed_comprehension_rate',
  'mean_q1_interference',
  'mean_q3_acceptability',
  'mean_forced_wait_ms',
  'mean_voluntary_continue_ms',
] as const;

export function buildInfoSummaryRows(store: Stage3Mh2BackStore, sessions: SessionState[]): unknown[][] {
  const formal: { session: SessionState; trial: TrialRuntimeState; msg: MessageSummary | null }[] = [];
  for (const s of sessions) {
    for (const t of s.trials) {
      if (t.planned.is_practice || !t.eval_part2) continue;
      formal.push({ session: s, trial: t, msg: store.getMessage(t.notification_request_id) });
    }
  }

  const buckets: { type: string; key: string; items: typeof formal }[] = [
    { type: 'ALL', key: 'ALL_FORMAL', items: formal },
    ...(['ET0', 'ET2', 'ET3'] as TimingStrategy[]).map((st) => ({
      type: 'STRATEGY',
      key: st,
      items: formal.filter((x) => x.trial.planned.strategy === st),
    })),
    ...(['HIGH', 'MID', 'LOW'] as ValueTier[]).map((vt) => ({
      type: 'VALUE_TIER',
      key: vt,
      items: formal.filter((x) => x.trial.planned.value_tier === vt),
    })),
  ];

  return buckets.map((b) => {
    let deviceErr = 0;
    let validFormal = 0;
    let activePresented = 0;
    let noticed = 0;
    let correct = 0;
    const q1s: number[] = [];
    const q3s: number[] = [];
    const forceds: number[] = [];
    const vols: number[] = [];

    for (const { trial: t, msg } of b.items) {
      const isDeviceErr =
        t.planned.strategy !== 'ET3' && (!msg || msg.status === 'failed' || msg.status === 'unknown');
      if (isDeviceErr) {
        deviceErr += 1;
        continue;
      }
      validFormal += 1;
      if (t.planned.strategy !== 'ET3') activePresented += 1;
      const ev1 = t.eval_part1;
      if (ev1) {
        q1s.push(ev1.q1_interference);
        if (ev1.q2_notice === 'A' || ev1.q2_notice === 'B') {
          noticed += 1;
          if (ev1.q2_1_correct) correct += 1;
        }
      }
      if (t.eval_part2) q3s.push(t.eval_part2.q3_acceptability);
      const fw = sameRunDiff(t.stage1_end_server_ms, t.server_run_id, t.n_unlock_server_ms, t.server_run_id);
      const vc = sameRunDiff(t.n_unlock_server_ms, t.server_run_id, t.stage2_press_n_server_ms, t.server_run_id);
      if (fw !== null) forceds.push(fw);
      if (vc !== null) vols.push(vc);
    }

    return [
      b.type,
      b.key,
      validFormal,
      deviceErr,
      activePresented,
      noticed,
      correct,
      rateOrBlank(correct, validFormal),
      rateOrBlank(correct, activePresented),
      rateOrBlank(correct, noticed),
      meanOrBlank(q1s, 2),
      meanOrBlank(q3s, 2),
      meanOrBlank(forceds, 0),
      meanOrBlank(vols, 0),
    ];
  });
}

export const POST_SESSION_TLX_HEADERS = [
  'session_id',
  'participant_id',
  'submitted_at_utc',
  ...NASA_TLX_ITEMS.map((i) => `tlx_${i.key}`),
  'tlx_mean_perf_reversed',
  ...INTERVIEW_PROMPTS.map((_, idx) => `interview_q${idx + 1}`),
] as const;

export function buildPostSessionTlxRows(sessions: SessionState[]): unknown[][] {
  const out: unknown[][] = [];
  for (const s of sessions) {
    if (!s.nasa_tlx) continue;
    const sc = s.nasa_tlx.scores;
    const revPerf = 6 - Number(sc.performance);
    const meanLoad =
      (Number(sc.mental) + Number(sc.physical) + Number(sc.temporal) + revPerf + Number(sc.effort) + Number(sc.frustration)) / 6;
    out.push([
      s.session_id,
      s.participant_id,
      s.nasa_tlx.submitted_at_utc,
      sc.mental,
      sc.physical,
      sc.temporal,
      sc.performance,
      sc.effort,
      sc.frustration,
      meanLoad.toFixed(3),
      ...INTERVIEW_PROMPTS.map((_, idx) => s.nasa_tlx?.interview_notes[`q${idx + 1}`] ?? ''),
    ]);
  }
  return out;
}

export function buildRawEventsJsonl(store: Stage3Mh2BackStore, sessionId: string): string {
  const lines: string[] = [];
  for (const ev of store.getAllSessionEvents(sessionId)) {
    lines.push(JSON.stringify({ record_type: 'event', ...ev }));
  }
  for (const inp of store.getAllSessionRawInputs(sessionId)) {
    lines.push(JSON.stringify({ record_type: 'raw_input', ...inp }));
  }
  for (const m of store.getAllSessionMessages(sessionId)) {
    lines.push(JSON.stringify({ record_type: 'message', ...m }));
  }
  for (const de of store.getAllSessionDeviceEvents(sessionId)) {
    lines.push(JSON.stringify({ record_type: 'device_event', ...de }));
  }
  return lines.join('\n') + (lines.length ? '\n' : '');
}

export function buildFullExportJson(store: Stage3Mh2BackStore, sessionId: string) {
  const s = store.requireSession(sessionId);
  return {
    exported_at_utc: new Date().toISOString(),
    experiment_id: EXPERIMENT_ID,
    session_id: s.session_id,
    participant_id: s.participant_id,
    material_version: s.material_version,
    material_hash: s.material_hash,
    notifications_reference: Object.fromEntries(NOTIFICATIONS_BY_ID),
    trials_summary_headers: TRIALS_SUMMARY_HEADERS,
    trials_summary_rows: buildTrialsSummaryRows(store, [s]),
    nback_digits_headers: NBACK_DIGITS_HEADERS,
    nback_digits_rows: buildNbackDigitsRows(store, [s]),
    info_summary_headers: INFO_SUMMARY_HEADERS,
    info_summary_rows: buildInfoSummaryRows(store, [s]),
    post_session_tlx: s.nasa_tlx,
    messages: store.getAllSessionMessages(sessionId),
    device_events: store.getAllSessionDeviceEvents(sessionId),
    raw_inputs: store.getAllSessionRawInputs(sessionId),
    events: store.getAllSessionEvents(sessionId),
  };
}
