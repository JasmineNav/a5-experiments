import { NASA_TLX_ITEMS, NASA_TLX_TITLE } from './content.ts';
import type { DerivedSession, MessageStatusSummary, Stage3MhStore, TrialState } from './store.ts';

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
  'exhibit_group',
  'trial_index',
  'is_practice',
  'task_code',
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
  'number_choice_side',
  'number_correct_side',
  'chosen_number_value',
  'expected_number_value',
  'number_correct',
  'both_correct',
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
  'number_accuracy',
  'both_accuracy',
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

  // 严格同进程服务端单调时钟差
  let et0DepartToSendMs: number | null = null;
  let et0CrossingToSendMs: number | null = null;
  let et2SubmitToSendMs: number | null = null;
  let et2WaitFromVirtualArrivalMs: number | null = null;
  if (msg && msg.send_called_mono !== null && msg.send_called_run_id) {
    if (trial.plan.strategy === 'ET0') {
      et0DepartToSendMs = sameRunDiff(
        trial.departure_mono,
        trial.departure_run_id,
        msg.send_called_mono,
        msg.send_called_run_id,
      );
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

  // 严格同进程服务端接收隐藏回执至终点问卷开启间隔（明确标注为服务端时钟近似值，不与设备时钟相减）
  const hiddenReceiptToEvalServerMs =
    msg?.hidden_event
      ? sameRunDiff(
          msg.hidden_event.server_received_mono,
          msg.hidden_event.server_run_id,
          trial.eval_part1_started_mono,
          trial.eval_part1_started_run_id,
        )
      : null;

  // 严格同设备同 clock_id 设备单调时钟差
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

export function buildTrialsCsvRows(store: Stage3MhStore, sessions: DerivedSession[]): unknown[][] {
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
        s.exhibit_group,
        trial.plan.trial_index,
        trial.plan.is_practice ? 1 : 0,
        trial.plan.task_code,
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
        sub?.number_choice_side ?? '',
        ex?.number_correct_side ?? '',
        sub?.chosen_number_value ?? '',
        ex?.correct_number ?? '',
        sub ? (sub.number_correct ? 1 : 0) : '',
        sub ? (sub.both_correct ? 1 : 0) : '',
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

function mean(vals: number[]): string {
  if (!vals.length) return '';
  return (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(3);
}

/**
 * 并列汇总察觉率、察觉者理解正确率与整体信息成功获取率（所有正式试次作分母，保留 ET3 漏获取成本）。
 */
export function buildSummaryCsvRows(sessions: DerivedSession[]): unknown[][] {
  const formalTrials: TrialState[] = [];
  for (const s of sessions) {
    if (s.participant_id === 'TEST') continue;
    for (const t of s.trials) {
      if (!t.plan.is_practice) formalTrials.push(t);
    }
  }
  // 若尚无正式 P01-P10 数据，则对传入会话的全部非练习试次汇总（便于单会话/联调导出自检）
  const pool =
    formalTrials.length > 0
      ? formalTrials
      : sessions.flatMap((s) => s.trials.filter((t) => !t.plan.is_practice));

  const groups: { type: string; key: string; items: TrialState[] }[] = [
    { type: 'overall', key: 'ALL_FORMAL', items: pool },
  ];

  for (const strat of ['ET0', 'ET2', 'ET3'] as const) {
    groups.push({ type: 'strategy', key: strat, items: pool.filter((t) => t.plan.strategy === strat) });
  }
  for (const val of ['high', 'mid', 'low'] as const) {
    for (const strat of ['ET0', 'ET2', 'ET3'] as const) {
      groups.push({
        type: 'value_x_strategy',
        key: `${val}_${strat}`,
        items: pool.filter((t) => t.plan.value_tier === val && t.plan.strategy === strat),
      });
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
      pct(subs.filter((t) => t.exhibit_submission!.number_correct).length, subs.length),
      pct(subs.filter((t) => t.exhibit_submission!.both_correct).length, subs.length),
      crossed.length,
      pct(crossed.length, g.items.length),
      mean(q1s),
      mean(q3s),
    ];
  });
}

export function buildFullSessionExportJson(store: Stage3MhStore, sessionId: string) {
  const session = store.getSession(sessionId);
  const events = store.getEvents(sessionId);
  const messages = store.getMessagesForSession(sessionId);
  return {
    exported_at_utc: new Date().toISOString(),
    clock_policy:
      '浏览器、服务端与雷鸟眼镜设备单调时钟严格分开存储；导出仅在同设备同 clock_id 或同进程服务端单调时钟内计算差值，绝不跨设备相减。',
    metric_definitions: {
      stage1_walk_server_ms: '出发至点击展开 B 点展台（服务端单调时钟）',
      exhibit_dwell_server_ms: 'B 点展台展开至点击确认提交（服务端单调时钟）',
      stage2_walk_server_ms: 'B 点提交至主试点击到达终点（服务端单调时钟）',
      et2_submit_to_send_server_ms: 'B 点提交至服务端发出 ET2 卡片指令（服务端单调时钟，默认设计 3000ms）',
      hidden_receipt_to_eval_server_ms:
        '服务端收到眼镜隐藏回执至开启第一部分评价的间隔（服务端单调时钟近似值，仅用于控制延迟比较）',
      device_active_dismiss_display_ms: '通知主动关闭前显示时长（眼镜设备单调时钟 confirmed - drawn）',
      device_shown_duration_ms: '通知实际显示时长（眼镜设备单调时钟 hidden - drawn）',
      device_cue_to_drawn_ms: '提示音起播与画面绘制时间差（眼镜设备单调时钟 cue_started - drawn）',
      overall_info_acquired: '整体信息成功获取（所有正式试次作分母，ET3 记 0，防止隐藏静默漏获取成本）',
    },
    nasa_tlx_title: NASA_TLX_TITLE,
    nasa_tlx_schema: NASA_TLX_ITEMS,
    session,
    messages,
    events,
  };
}
