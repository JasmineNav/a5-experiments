import { NASA_TLX_ITEMS, NASA_TLX_TITLE, runCollisionAudit } from './content.ts';
import type { DerivedSession, MessageStatusSummary, Stage3DynamicStore, TrialState } from './store.ts';

function csvEscape(value: unknown): string {
  if (value === null || value === undefined) return '';
  const s = String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toUtf8BomCsv(headers: readonly string[], rows: readonly unknown[][]): string {
  const lines = [headers.map(csvEscape).join(','), ...rows.map((r) => r.map(csvEscape).join(','))];
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export const TRIALS_CSV_HEADERS = [
  'session_id',
  'participant_id',
  'load_condition',
  'exhibit_group',
  'number_rule_mode',
  'code_digits',
  'mh_reveal_limit_ms',
  'trial_index',
  'is_practice',
  'task_code',
  'slot_id',
  'exhibit_id',
  'direction',
  'direction_label',
  'condition_code',
  'value_tier',
  'value_label',
  'strategy',
  'strategy_label',
  'stimulus_id',
  'evidence_tier',
  'painting_choice_side',
  'painting_correct_side',
  'painting_correct',
  'shown_code',
  'expected_input',
  'entered_code',
  'code_exact_correct',
  'digit_exact_pos_correct_count',
  'digit_exact_pos_accuracy',
  'digit_pos_flags',
  'digit_set_overlap_count',
  'digit_set_overlap_rate',
  'entered_forward_instead_of_backward',
  'both_exact_correct',
  'painting_select_browser_ms',
  'painting_to_first_digit_browser_ms',
  'digit_entry_browser_ms',
  'digit_typing_span_browser_ms',
  'exhibit_total_browser_ms',
  'painting_change_count',
  'keypad_backspace_count',
  'keypad_clear_count',
  'keypad_keystrokes_json',
  'mh_reveal_to_depart_server_ms',
  'stage1_walk_server_ms',
  'exhibit_dwell_server_ms',
  'stage2_walk_server_ms',
  'total_walk_server_ms',
  'et0_depart_to_send_server_ms',
  'et0_crossing_to_send_server_ms',
  'et2_submit_to_send_server_ms',
  'et2_wait_from_virtual_arrival_server_ms',
  'hidden_receipt_to_eval_server_ms',
  'glasses_source',
  'glasses_render_type',
  'glasses_image_width_px',
  'glasses_image_sha256',
  'glasses_delivery_status',
  'request_id',
  'device_clock_id',
  'device_drawn_mono_ms',
  'device_cue_started_mono_ms',
  'device_cue_to_drawn_ms',
  'device_confirmed_mono_ms',
  'device_hidden_mono_ms',
  'device_active_dismiss_display_ms',
  'device_shown_duration_ms',
  'device_hide_reason',
  'dismiss_key_y_count',
  'ignored_key_n_count',
  'dismiss_status',
  'crossed_into_exhibit',
  'crossed_into_eval',
  'crossed_stage_boundary',
  'behavior_slowdown_count',
  'behavior_stop_count',
  'behavior_drift_count',
  'behavior_markers_json',
  'q1_interference',
  'q2_awareness',
  'q2_1_shown',
  'q2_1_choice',
  'q2_1_status',
  'q2_1_correct',
  'q2_1_correct_ref',
  'overall_info_acquired',
  'q3_acceptability',
  'q4_preferred_strategy',
  'anomalies',
] as const;

export const NASA_TLX_CSV_HEADERS = [
  'session_id',
  'participant_id',
  'load_condition',
  'exhibit_group',
  'submitted_server_ms',
  'tlx_mental_raw',
  'tlx_physical_raw',
  'tlx_temporal_raw',
  'tlx_performance_raw',
  'tlx_performance_inverted',
  'tlx_effort_raw',
  'tlx_frustration_raw',
  'tlx_workload_mean_1_to_5',
] as const;

export const SUMMARY_CSV_HEADERS = [
  'group_type',
  'group_key',
  'formal_trials',
  'completed_eval_trials',
  'aware_count',
  'awareness_rate',
  'aware_q2_1_correct_count',
  'aware_comprehension_rate',
  'overall_info_acquired_count',
  'overall_info_acquisition_rate',
  'painting_accuracy',
  'code_exact_accuracy',
  'mean_digit_pos_accuracy',
  'both_exact_accuracy',
  'mean_painting_select_browser_ms',
  'mean_digit_entry_browser_ms',
  'crossed_boundary_count',
  'crossed_boundary_rate',
  'mean_q1_interference',
  'mean_q3_acceptability',
] as const;

function sameRunDiff(
  aMono: number | null,
  aRun: string | null,
  bMono: number | null,
  bRun: string | null,
): number | null {
  if (aMono === null || bMono === null || !aRun || !bRun || aRun !== bRun) return null;
  return Math.round(bMono - aMono);
}

function computeTrialMetrics(trial: TrialState, msg: MessageStatusSummary | null) {
  const mhRevealToDepartMs = sameRunDiff(
    trial.code_reveal_started_mono,
    trial.code_reveal_started_run_id,
    trial.departure_mono,
    trial.departure_run_id,
  );
  const stage1WalkMs = sameRunDiff(
    trial.departure_mono,
    trial.departure_run_id,
    trial.exhibit_opened_mono,
    trial.exhibit_opened_run_id,
  );
  const exhibitDwellMs = sameRunDiff(
    trial.exhibit_opened_mono,
    trial.exhibit_opened_run_id,
    trial.exhibit_submission?.submitted_mono ?? null,
    trial.exhibit_submission?.submitted_run_id ?? null,
  );
  const stage2WalkMs = sameRunDiff(
    trial.exhibit_submission?.submitted_mono ?? null,
    trial.exhibit_submission?.submitted_run_id ?? null,
    trial.arrival_end_mono,
    trial.arrival_end_run_id,
  );
  const totalWalkMs = sameRunDiff(
    trial.departure_mono,
    trial.departure_run_id,
    trial.arrival_end_mono,
    trial.arrival_end_run_id,
  );

  let et0DepartToSendMs: number | null = null;
  let et0CrossingToSendMs: number | null = null;
  let et2SubmitToSendMs: number | null = null;
  let et2WaitFromVirtualArrivalMs: number | null = null;
  if (msg && msg.send_called_mono !== null && msg.send_called_run_id) {
    if (trial.plan.strategy === 'ET0') {
      et0DepartToSendMs = sameRunDiff(trial.departure_mono, trial.departure_run_id, msg.send_called_mono, msg.send_called_run_id);
      et0CrossingToSendMs = sameRunDiff(
        trial.stage1_crossing_mono,
        trial.stage1_crossing_run_id,
        msg.send_called_mono,
        msg.send_called_run_id,
      );
    } else if (trial.plan.strategy === 'ET2') {
      et2SubmitToSendMs = sameRunDiff(
        trial.exhibit_submission?.submitted_mono ?? null,
        trial.exhibit_submission?.submitted_run_id ?? null,
        msg.send_called_mono,
        msg.send_called_run_id,
      );
      et2WaitFromVirtualArrivalMs = sameRunDiff(
        trial.stage1_crossing_mono,
        trial.stage1_crossing_run_id,
        msg.send_called_mono,
        msg.send_called_run_id,
      );
    }
  }

  const hiddenReceiptToEvalServerMs = msg?.hidden_event
    ? sameRunDiff(
        msg.hidden_event.server_received_mono,
        msg.hidden_event.server_run_id,
        trial.eval_part1_started_mono,
        trial.eval_part1_started_run_id,
      )
    : null;

  let activeDismissDisplayMs: number | null = null;
  let shownDurationMs: number | null = null;
  let cueToDrawnMs: number | null = null;
  const drawn = msg?.drawn_event ?? null;
  const cue = msg?.cue_event ?? null;
  const confirmed = msg?.confirmed_event ?? null;
  const hidden = msg?.hidden_event ?? null;
  if (drawn && confirmed && drawn.device_id === confirmed.device_id && drawn.clock_id === confirmed.clock_id) {
    activeDismissDisplayMs = Math.round(confirmed.device_monotonic_ms - drawn.device_monotonic_ms);
  }
  if (drawn && hidden && drawn.device_id === hidden.device_id && drawn.clock_id === hidden.clock_id) {
    shownDurationMs = Math.round(hidden.device_monotonic_ms - drawn.device_monotonic_ms);
  }
  if (drawn && cue && drawn.device_id === cue.device_id && drawn.clock_id === cue.clock_id) {
    cueToDrawnMs = Math.round(cue.device_monotonic_ms - drawn.device_monotonic_ms);
  }

  return {
    mhRevealToDepartMs,
    stage1WalkMs,
    exhibitDwellMs,
    stage2WalkMs,
    totalWalkMs,
    et0DepartToSendMs,
    et0CrossingToSendMs,
    et2SubmitToSendMs,
    et2WaitFromVirtualArrivalMs,
    hiddenReceiptToEvalServerMs,
    activeDismissDisplayMs,
    shownDurationMs,
    cueToDrawnMs,
  };
}

export function buildTrialsCsvRows(store: Stage3DynamicStore, sessions: DerivedSession[]): unknown[][] {
  const out: unknown[][] = [];
  for (const s of sessions) {
    for (const trial of s.trials) {
      const stim = s.snapshot.stimuli[trial.plan.stimulus_id];
      const ex = s.snapshot.exhibits[trial.plan.exhibit_id];
      const msg = store.getLatestMessageForTrial(s.session_id, trial.plan.trial_index);
      const m = computeTrialMetrics(trial, msg);
      const anomalies = [...trial.anomalies];
      if (msg?.failed_event || msg?.delivery_status === 'failed') anomalies.push('glasses_delivery_failed');
      if (msg?.delivery_status === 'unknown') anomalies.push('glasses_delivery_unknown');

      const reqLog = msg?.logs.find((l) => l.kind === 'send_requested') ?? null;
      const renderType =
        (reqLog?.data?.render_type as string | undefined) ?? (trial.plan.strategy === 'ET3' ? 'silent_et3' : '');
      const imageWidthPx = reqLog?.data?.image_width_px ?? '';
      const imageSha256 = (reqLog?.data?.image_sha256 as string | undefined) ?? '';

      const sub = trial.exhibit_submission;
      const p1 = trial.eval_part1;
      const p2 = trial.eval_part2;
      const slowdownCount = trial.behavior_markers.filter((b) => b.kind === 'slowdown').length;
      const stopCount = trial.behavior_markers.filter((b) => b.kind === 'stop').length;
      const driftCount = trial.behavior_markers.filter((b) => b.kind === 'drift').length;

      out.push([
        s.session_id,
        s.participant_id,
        s.load_condition,
        s.exhibit_group,
        ex?.number_rule_mode ?? '',
        ex?.code_digits ?? '',
        ex?.start_reveal_limit_ms ?? '',
        trial.plan.trial_index,
        trial.plan.is_practice ? 1 : 0,
        trial.plan.task_code,
        trial.plan.slot_id,
        trial.plan.exhibit_id,
        trial.plan.direction,
        trial.plan.direction_label,
        trial.plan.condition_code,
        trial.plan.value_tier,
        trial.plan.value_label,
        trial.plan.strategy,
        trial.plan.strategy_label,
        trial.plan.stimulus_id,
        stim?.evidence_tier ?? '',
        sub?.painting_choice_side ?? '',
        ex?.painting_correct_side ?? '',
        sub ? (sub.painting_correct ? 1 : 0) : '',
        ex?.shown_code ?? '',
        ex?.expected_input ?? '',
        sub?.entered_code ?? '',
        sub ? (sub.code_exact_correct ? 1 : 0) : '',
        sub?.digit_exact_pos_correct_count ?? '',
        sub?.digit_exact_pos_accuracy ?? '',
        sub?.digit_pos_flags ?? '',
        sub?.digit_set_overlap_count ?? '',
        sub?.digit_set_overlap_rate ?? '',
        sub ? (sub.entered_forward_instead_of_backward ? 1 : 0) : '',
        sub ? (sub.both_exact_correct ? 1 : 0) : '',
        sub?.painting_select_browser_ms ?? '',
        sub?.painting_to_first_digit_browser_ms ?? '',
        sub?.digit_entry_browser_ms ?? '',
        sub?.digit_typing_span_browser_ms ?? '',
        sub?.exhibit_total_browser_ms ?? '',
        sub?.painting_change_count ?? '',
        sub?.backspace_count ?? '',
        sub?.clear_count ?? '',
        sub?.keystrokes?.length ? JSON.stringify(sub.keystrokes) : '',
        m.mhRevealToDepartMs ?? '',
        m.stage1WalkMs ?? '',
        m.exhibitDwellMs ?? '',
        m.stage2WalkMs ?? '',
        m.totalWalkMs ?? '',
        m.et0DepartToSendMs ?? '',
        m.et0CrossingToSendMs ?? '',
        m.et2SubmitToSendMs ?? '',
        m.et2WaitFromVirtualArrivalMs ?? '',
        m.hiddenReceiptToEvalServerMs ?? '',
        msg?.source ?? (trial.plan.strategy === 'ET3' ? 'silent_et3' : ''),
        renderType,
        imageWidthPx,
        imageSha256,
        msg?.delivery_status ?? (trial.plan.strategy === 'ET3' ? 'silent_et3' : 'not_triggered'),
        msg?.record.request_id ?? '',
        msg?.drawn_event?.clock_id ?? '',
        msg?.drawn_event?.device_monotonic_ms ?? '',
        msg?.cue_event?.device_monotonic_ms ?? '',
        m.cueToDrawnMs ?? '',
        msg?.confirmed_event?.device_monotonic_ms ?? '',
        msg?.hidden_event?.device_monotonic_ms ?? '',
        m.activeDismissDisplayMs ?? '',
        m.shownDurationMs ?? '',
        msg?.hidden_event?.raw.hide_reason ?? '',
        trial.dismiss_events.length,
        trial.ignored_n_key_count,
        msg?.dismiss_status ?? '',
        trial.crossed_into_exhibit ? 1 : 0,
        trial.crossed_into_eval ? 1 : 0,
        trial.crossed_into_exhibit || trial.crossed_into_eval ? 1 : 0,
        slowdownCount,
        stopCount,
        driftCount,
        trial.behavior_markers.length ? JSON.stringify(trial.behavior_markers) : '',
        p1?.q1_interference ?? '',
        p1?.q2_awareness ?? '',
        p1 ? (p1.q2_1_shown ? 1 : 0) : '',
        p1?.q2_1_choice ?? '',
        p1?.q2_1_status ?? '',
        p1?.q2_1_correct === null || p1?.q2_1_correct === undefined ? '' : p1.q2_1_correct ? 1 : 0,
        stim?.q2_1_correct_option ?? '',
        p1 ? (p1.overall_info_acquired ? 1 : 0) : '',
        p2?.q3_acceptability ?? '',
        p2?.q4_preferred_strategy ?? '',
        anomalies.join(';'),
      ]);
    }
  }
  return out;
}

export function buildNasaTlxCsvRows(sessions: DerivedSession[]): unknown[][] {
  const out: unknown[][] = [];
  for (const s of sessions) {
    if (!s.nasa_tlx) continue;
    const sc = s.nasa_tlx.scores;
    out.push([
      s.session_id,
      s.participant_id,
      s.load_condition,
      s.exhibit_group,
      s.nasa_tlx.submitted_server_ms,
      sc.mental,
      sc.physical,
      sc.temporal,
      sc.performance,
      6 - sc.performance,
      sc.effort,
      sc.frustration,
      s.nasa_tlx.workload_mean,
    ]);
  }
  return out;
}

function pct(num: number, den: number): string {
  if (den <= 0) return '';
  return (num / den).toFixed(4);
}

function mean(vals: number[], digits = 3): string {
  if (!vals.length) return '';
  return (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(digits);
}

export function buildSummaryCsvRows(sessions: DerivedSession[]): unknown[][] {
  const formalItems: { load: 'ML' | 'MH'; trial: TrialState }[] = [];
  for (const s of sessions) {
    if (s.participant_id === 'TEST') continue;
    for (const t of s.trials) {
      if (!t.plan.is_practice) formalItems.push({ load: s.load_condition, trial: t });
    }
  }
  const pool =
    formalItems.length > 0
      ? formalItems
      : sessions.flatMap((s) =>
          s.trials.filter((t) => !t.plan.is_practice).map((trial) => ({ load: s.load_condition, trial })),
        );

  const groups: { type: string; key: string; items: TrialState[] }[] = [
    { type: 'overall', key: 'ALL_FORMAL', items: pool.map((x) => x.trial) },
  ];

  for (const load of ['ML', 'MH'] as const) {
    const sub = pool.filter((x) => x.load === load).map((x) => x.trial);
    if (!sub.length) continue;
    groups.push({ type: 'load_condition', key: load, items: sub });
    for (const strat of ['ET0', 'ET2', 'ET3'] as const) {
      groups.push({ type: 'load_x_strategy', key: `${load}_${strat}`, items: sub.filter((t) => t.plan.strategy === strat) });
    }
    for (const val of ['high', 'mid', 'low'] as const) {
      for (const strat of ['ET0', 'ET2', 'ET3'] as const) {
        groups.push({
          type: 'load_x_value_x_strategy',
          key: `${load}_${val}_${strat}`,
          items: sub.filter((t) => t.plan.value_tier === val && t.plan.strategy === strat),
        });
      }
    }
  }

  return groups.map((g) => {
    const completed = g.items.filter((t) => t.eval_part1 !== null);
    const aware = completed.filter(
      (t) => t.eval_part1?.q2_awareness === 'seen_clear' || t.eval_part1?.q2_awareness === 'seen_unclear',
    );
    const awareCorrect = aware.filter((t) => t.eval_part1?.q2_1_correct === true);
    const overallAcquired = completed.filter((t) => t.eval_part1?.overall_info_acquired === true);
    const subs = g.items.filter((t) => t.exhibit_submission !== null);
    const crossed = g.items.filter((t) => t.crossed_into_exhibit || t.crossed_into_eval);
    const digitAccs = subs.map((t) => t.exhibit_submission!.digit_exact_pos_accuracy);
    const paintRts = subs
      .map((t) => t.exhibit_submission!.painting_select_browser_ms)
      .filter((v): v is number => v !== null);
    const digitRts = subs
      .map((t) => t.exhibit_submission!.digit_entry_browser_ms)
      .filter((v): v is number => v !== null);
    const q1s = completed.map((t) => t.eval_part1!.q1_interference);
    const q3s = g.items.filter((t) => t.eval_part2 !== null).map((t) => t.eval_part2!.q3_acceptability);

    return [
      g.type,
      g.key,
      g.items.length,
      completed.length,
      aware.length,
      pct(aware.length, completed.length),
      awareCorrect.length,
      pct(awareCorrect.length, aware.length),
      overallAcquired.length,
      pct(overallAcquired.length, completed.length),
      pct(subs.filter((t) => t.exhibit_submission!.painting_correct).length, subs.length),
      pct(subs.filter((t) => t.exhibit_submission!.code_exact_correct).length, subs.length),
      mean(digitAccs, 4),
      pct(subs.filter((t) => t.exhibit_submission!.both_exact_correct).length, subs.length),
      mean(paintRts, 1),
      mean(digitRts, 1),
      crossed.length,
      pct(crossed.length, g.items.length),
      mean(q1s, 3),
      mean(q3s, 3),
    ];
  });
}

export function buildFullSessionExportJson(store: Stage3DynamicStore, sessionId: string) {
  const session = store.getSession(sessionId);
  const events = store.getEvents(sessionId);
  const messages = store.getMessagesForSession(sessionId);
  return {
    exported_at_utc: new Date().toISOString(),
    clock_policy:
      '浏览器、服务端与雷鸟眼镜设备单调时钟严格分开存储；选画/输码分时在同页浏览器单调时钟内计算，步行与发送间隔在同进程服务端单调时钟内计算，呈现时长在同设备同 clock_id 内计算，绝不跨时钟相减。',
    metric_definitions: {
      painting_select_browser_ms: 'B 点揭罩到首次点选画作的反应时（同页浏览器单调时钟）',
      digit_entry_browser_ms: 'B 点首键敲入数字到点击提交的输码耗时（同页浏览器单调时钟）',
      digit_exact_pos_accuracy: '逐位位置完全匹配的正确位数占比（ML 0/2–2/2；MH 0/5–5/5）',
      digit_set_overlap_rate: '不计顺序的数字集合命中占比（用于区分遗忘与顺序错位）',
      entered_forward_instead_of_backward: 'MH 倒序任务中被试误按正序输入完整原码标记',
      overall_info_acquired: '整体信息成功获取（全正式试次作分母，保留 ET3 漏获取成本）',
    },
    collision_audit: runCollisionAudit(),
    nasa_tlx_title: NASA_TLX_TITLE,
    nasa_tlx_schema: NASA_TLX_ITEMS,
    session,
    messages,
    events,
  };
}
