import { NASA_TLX_ITEMS } from './content.ts';
import type { DerivedSession, MessageStatusSummary, Stage3SlStore, TrialState } from './store.ts';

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
  'trial_index',
  'is_practice',
  'task_set_id',
  'condition_code',
  'value_tier',
  'value_label',
  'strategy',
  'strategy_label',
  'stimulus_id',
  'evidence_tier',
  'total_correct_count',
  'stage1_correct_count',
  'stage2_correct_count',
  'stage1_duration_ms',
  'transition_dwell_server_ms',
  'stage2_duration_ms',
  'total_task_duration_ms',
  'row_revision_count',
  'row_answers_json',
  'glasses_source',
  'glasses_render_type',
  'glasses_image_width_px',
  'glasses_image_sha256',
  'glasses_delivery_status',
  'request_id',
  'strategy_wait_server_ms',
  'boundary_to_send_server_ms',
  'device_clock_id',
  'device_drawn_mono_ms',
  'device_cue_started_mono_ms',
  'device_confirmed_mono_ms',
  'device_hidden_mono_ms',
  'device_active_dismiss_display_ms',
  'device_shown_duration_ms',
  'device_hide_reason',
  'dismiss_key_count',
  'dismiss_status',
  'post_dismiss_recovery_browser_ms',
  'recovery_interval_kind',
  'q1_interference',
  'q2_awareness',
  'q2_1_shown',
  'q2_1_choice',
  'q2_1_correct',
  'q2_1_correct_ref',
  'q3_acceptability',
  'q4_preferred_strategy',
  'anomalies',
] as const;

export const NASA_TLX_CSV_HEADERS = [
  'session_id',
  'participant_id',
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

function computeTrialMetrics(trial: TrialState, msg: MessageStatusSummary | null) {
  const s1Correct = trial.stage1_rows.filter((x) => x?.correct).length;
  const s2Correct = trial.stage2_rows.filter((x) => x?.correct).length;
  const totalCorrect = s1Correct + s2Correct;

  const s1Dur =
    trial.stage1_started_server_ms !== null && trial.stage1_ended_server_ms !== null
      ? trial.stage1_ended_server_ms - trial.stage1_started_server_ms
      : null;
  const transitionDwell =
    trial.transition_started_server_ms !== null && trial.stage2_started_server_ms !== null
      ? trial.stage2_started_server_ms - trial.transition_started_server_ms
      : null;
  const s2Dur =
    trial.stage2_started_server_ms !== null && trial.stage2_ended_server_ms !== null
      ? trial.stage2_ended_server_ms - trial.stage2_started_server_ms
      : null;
  const totalTaskDur = s1Dur !== null && s2Dur !== null ? s1Dur + s2Dur : null;

  // 严格同进程服务端单调时钟差
  let strategyWaitMs: number | null = null;
  let boundaryToSendMs: number | null = null;
  if (msg && msg.send_called_mono !== null && msg.send_called_run_id) {
    if (trial.message_generated_mono !== null && trial.message_generated_run_id === msg.send_called_run_id) {
      strategyWaitMs = Math.round(msg.send_called_mono - trial.message_generated_mono);
    }
    if (trial.boundary_received_mono !== null && trial.boundary_received_run_id === msg.send_called_run_id) {
      boundaryToSendMs = Math.round(msg.send_called_mono - trial.boundary_received_mono);
    }
  }

  // 严格同设备同 clock_id 设备单调时钟差：主动关闭前显示时长与实际显示时长
  let activeDismissDisplayMs: number | null = null;
  let shownDurationMs: number | null = null;
  const drawn = msg?.drawn_event ?? null;
  const confirmed = msg?.confirmed_event ?? null;
  const hidden = msg?.hidden_event ?? null;
  if (drawn && confirmed && drawn.device_id === confirmed.device_id && drawn.clock_id === confirmed.clock_id) {
    activeDismissDisplayMs = Math.round(confirmed.device_monotonic_ms - drawn.device_monotonic_ms);
  }
  if (drawn && hidden && drawn.device_id === hidden.device_id && drawn.clock_id === hidden.clock_id) {
    shownDurationMs = Math.round(hidden.device_monotonic_ms - drawn.device_monotonic_ms);
  }

  // 严格同浏览器页面单调时钟差：区分 ET0 阶段内恢复间隔 与 ET2 阶段间后续任务启动间隔
  let recoveryBrowserMs: number | null = null;
  let recoveryKind = '';
  const firstDismiss = trial.dismiss_events[0] ?? null;
  if (trial.plan.strategy === 'ET3') {
    recoveryKind = 'et3_silent';
  } else if (!firstDismiss) {
    recoveryKind = 'no_dismiss_key';
  } else if (!msg?.dismissed) {
    recoveryKind = 'dismiss_not_confirmed';
  } else if (!trial.first_input_after_dismiss) {
    recoveryKind = 'no_subsequent_input_same_page';
  } else if (
    firstDismiss.client_page_id !== trial.first_input_after_dismiss.client_page_id ||
    firstDismiss.client_mono_ms === null
  ) {
    recoveryKind = 'cross_page_or_missing_mono';
  } else {
    recoveryBrowserMs = Math.round(trial.first_input_after_dismiss.client_mono_ms - firstDismiss.client_mono_ms);
    recoveryKind =
      trial.plan.strategy === 'ET0'
        ? `et0_in_stage_recovery_s${trial.first_input_after_dismiss.stage_index}_r${trial.first_input_after_dismiss.row_index + 1}`
        : `et2_next_stage_start_s${trial.first_input_after_dismiss.stage_index}_r${trial.first_input_after_dismiss.row_index + 1}`;
  }

  return {
    s1Correct,
    s2Correct,
    totalCorrect,
    s1Dur,
    transitionDwell,
    s2Dur,
    totalTaskDur,
    strategyWaitMs,
    boundaryToSendMs,
    activeDismissDisplayMs,
    shownDurationMs,
    recoveryBrowserMs,
    recoveryKind,
  };
}

export function buildTrialsCsvRows(store: Stage3SlStore, sessions: DerivedSession[]): unknown[][] {
  const out: unknown[][] = [];
  for (const s of sessions) {
    for (const trial of s.trials) {
      const stim = s.snapshot.stimuli[trial.plan.stimulus_id];
      const msg = store.getLatestMessageForTrial(s.session_id, trial.plan.trial_index);
      const m = computeTrialMetrics(trial, msg);
      const allRows = [...trial.stage1_rows, ...trial.stage2_rows];
      const totalRevisions = allRows.reduce((acc, st) => acc + (st?.revision_count ?? 0), 0);
      const rowSummary = allRows.map((st, idx) => ({
        row: idx + 1,
        init: st?.initial_value ?? null,
        val: st?.submitted_value ?? null,
        rev: st?.revision_count ?? 0,
        ans: st?.expected_answer ?? null,
        ok: st?.correct ?? false,
      }));
      const anomalies = [...trial.anomalies];
      if (msg?.failed_event || msg?.delivery_status === 'failed') anomalies.push('glasses_delivery_failed');
      if (msg?.delivery_status === 'unknown') anomalies.push('glasses_delivery_unknown');

      const reqLog = msg?.logs.find((l) => l.kind === 'send_requested') ?? null;
      const renderType = (reqLog?.data?.render_type as string | undefined) ?? (trial.plan.strategy === 'ET3' ? 'silent_et3' : '');
      const imageWidthPx = reqLog?.data?.image_width_px ?? '';
      const imageSha256 = (reqLog?.data?.image_sha256 as string | undefined) ?? '';

      out.push([
        s.session_id,
        s.participant_id,
        trial.plan.trial_index,
        trial.plan.is_practice ? 1 : 0,
        trial.plan.task_set_id,
        trial.plan.condition_code,
        trial.plan.value_tier,
        trial.plan.value_label,
        trial.plan.strategy,
        trial.plan.strategy_label,
        trial.plan.stimulus_id,
        stim?.evidence_tier ?? '',
        m.totalCorrect,
        m.s1Correct,
        m.s2Correct,
        m.s1Dur ?? '',
        m.transitionDwell ?? '',
        m.s2Dur ?? '',
        m.totalTaskDur ?? '',
        totalRevisions,
        JSON.stringify(rowSummary),
        msg?.source ?? (trial.plan.strategy === 'ET3' ? 'silent_et3' : ''),
        renderType,
        imageWidthPx,
        imageSha256,
        msg?.delivery_status ?? (trial.plan.strategy === 'ET3' ? 'silent_et3' : 'not_triggered'),
        msg?.record.request_id ?? '',
        m.strategyWaitMs ?? '',
        m.boundaryToSendMs ?? '',
        msg?.drawn_event?.clock_id ?? '',
        msg?.drawn_event?.device_monotonic_ms ?? '',
        msg?.cue_event?.device_monotonic_ms ?? '',
        msg?.confirmed_event?.device_monotonic_ms ?? '',
        msg?.hidden_event?.device_monotonic_ms ?? '',
        m.activeDismissDisplayMs ?? '',
        m.shownDurationMs ?? '',
        msg?.hidden_event?.raw.hide_reason ?? '',
        trial.dismiss_events.length,
        msg?.dismiss_status ?? '',
        m.recoveryBrowserMs ?? '',
        m.recoveryKind,
        trial.eval_result?.q1_interference ?? '',
        trial.eval_result?.q2_awareness ?? '',
        trial.eval_result ? (trial.eval_result.q2_1_shown ? 1 : 0) : '',
        trial.eval_result?.q2_1_choice ?? '',
        trial.eval_result?.q2_1_correct === null || trial.eval_result?.q2_1_correct === undefined
          ? ''
          : trial.eval_result.q2_1_correct
            ? 1
            : 0,
        stim?.q2_1_correct_option ?? '',
        trial.eval_result?.q3_acceptability ?? '',
        trial.eval_result?.q4_preferred_strategy ?? '',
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

export function buildFullSessionExportJson(store: Stage3SlStore, sessionId: string) {
  const session = store.getSession(sessionId);
  const events = store.getEvents(sessionId);
  const messages = store.getMessagesForSession(sessionId);
  return {
    exported_at_utc: new Date().toISOString(),
    clock_policy: '浏览器、服务端与眼镜设备单调时钟严格分开存储，导出分析仅在同一时钟源与同一运行/clock_id内计算差值。',
    metric_definitions: {
      device_active_dismiss_display_ms: '通知主动关闭前的显示时长（设备单调时钟 confirmed - drawn，不直接等同阅读时长）',
      device_shown_duration_ms: '通知实际显示时长（设备单调时钟 hidden - drawn）',
      post_dismiss_recovery_browser_ms: '关闭通知后的任务操作恢复间隔（ET0 阶段内恢复与 ET2 阶段间后续任务启动分开标记）',
      transition_dwell_server_ms: '第一阶段提交至点击进入第二阶段的过渡页停留时长',
    },
    nasa_tlx_schema: NASA_TLX_ITEMS,
    session,
    messages,
    events,
  };
}
