import { NASA_TLX_ITEMS } from './content.ts';
import type { DerivedSession, MessageStatusSummary, Stage3Store, TrialState } from './store.ts';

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
  'math_set_id',
  'condition_code',
  'value_tier',
  'value_label',
  'strategy',
  'strategy_label',
  'stimulus_id',
  'evidence_tier',
  'abs_correct_count',
  'cond_correct_count',
  'stage1_abs_correct',
  'stage2_abs_correct',
  'stage1_timeout',
  'stage2_timeout',
  'stage1_duration_ms',
  'stage2_duration_ms',
  'total_math_duration_ms',
  'step_answers_json',
  'step_revert_count',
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
  'device_read_window_ms',
  'device_shown_duration_ms',
  'device_hide_reason',
  'dismiss_key_count',
  'dismiss_status',
  'resumption_lag_browser_ms',
  'resumption_lag_note',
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
  const allSteps = [...trial.stage1_steps, ...trial.stage2_steps];
  const s1Abs = trial.stage1_steps.filter((x) => x?.score.absolute_correct).length;
  const s2Abs = trial.stage2_steps.filter((x) => x?.score.absolute_correct).length;
  const absTotal = s1Abs + s2Abs;
  const condTotal = allSteps.filter((x) => x?.score.conditional_correct === true).length;

  const s1Dur =
    trial.stage1_started_server_ms !== null && trial.stage1_ended_server_ms !== null
      ? trial.stage1_ended_server_ms - trial.stage1_started_server_ms
      : null;
  const s2Dur =
    trial.stage2_started_server_ms !== null && trial.stage2_ended_server_ms !== null
      ? trial.stage2_ended_server_ms - trial.stage2_started_server_ms
      : null;
  const totalMathDur = s1Dur !== null && s2Dur !== null ? s1Dur + s2Dur : null;

  // 严格同进程服务端单调时钟差：策略等待时长
  let strategyWaitMs: number | null = null;
  let boundaryToSendMs: number | null = null;
  if (msg && msg.send_called_mono !== null && msg.send_called_run_id) {
    if (trial.message_generated_mono !== null && trial.message_generated_run_id === msg.send_called_run_id) {
      strategyWaitMs = Math.round(msg.send_called_mono - trial.message_generated_mono);
    }
    if (
      trial.plan.strategy === 'ET2' &&
      trial.boundary_received_mono !== null &&
      trial.boundary_received_run_id === msg.send_called_run_id
    ) {
      boundaryToSendMs = Math.round(msg.send_called_mono - trial.boundary_received_mono);
    }
  }

  // 严格同设备同 clock_id 设备单调时钟差：阅读时窗与留屏时长
  let deviceReadWindowMs: number | null = null;
  let deviceShownDurationMs: number | null = null;
  const drawn = msg?.drawn_event ?? null;
  const confirmed = msg?.confirmed_event ?? null;
  const hidden = msg?.hidden_event ?? null;
  if (drawn && confirmed && drawn.device_id === confirmed.device_id && drawn.clock_id === confirmed.clock_id) {
    deviceReadWindowMs = Math.round(confirmed.device_monotonic_ms - drawn.device_monotonic_ms);
  }
  if (drawn && hidden && drawn.device_id === hidden.device_id && drawn.clock_id === hidden.clock_id) {
    deviceShownDurationMs = Math.round(hidden.device_monotonic_ms - drawn.device_monotonic_ms);
  }

  // 严格同浏览器页面单调时钟差：打断恢复时间代理量（需有效按键确认）
  let resumptionLagMs: number | null = null;
  let resumptionNote = '';
  const firstDismiss = trial.dismiss_events[0] ?? null;
  if (trial.plan.strategy === 'ET3') {
    resumptionNote = 'et3_silent';
  } else if (!firstDismiss) {
    resumptionNote = 'no_dismiss_key';
  } else if (!msg?.dismissed) {
    resumptionNote = 'dismiss_not_confirmed';
  } else if (!trial.first_input_after_dismiss) {
    resumptionNote = 'no_subsequent_input_same_page';
  } else if (firstDismiss.client_page_id !== trial.first_input_after_dismiss.client_page_id || firstDismiss.client_mono_ms === null) {
    resumptionNote = 'cross_page_or_missing_mono';
  } else {
    resumptionLagMs = Math.round(trial.first_input_after_dismiss.client_mono_ms - firstDismiss.client_mono_ms);
    resumptionNote =
      trial.plan.strategy === 'ET0'
        ? 'et0_in_stage_recovery'
        : `et2_next_stage_start_s${trial.first_input_after_dismiss.stage_index}_step${trial.first_input_after_dismiss.step_index + 1}`;
  }

  return {
    s1Abs,
    s2Abs,
    absTotal,
    condTotal,
    s1Dur,
    s2Dur,
    totalMathDur,
    strategyWaitMs,
    boundaryToSendMs,
    deviceReadWindowMs,
    deviceShownDurationMs,
    resumptionLagMs,
    resumptionNote,
  };
}

export function buildTrialsCsvRows(store: Stage3Store, sessions: DerivedSession[]): unknown[][] {
  const out: unknown[][] = [];
  for (const s of sessions) {
    for (const trial of s.trials) {
      const stim = s.snapshot.stimuli[trial.plan.stimulus_id];
      const msg = store.getLatestMessageForTrial(s.session_id, trial.plan.trial_index);
      const m = computeTrialMetrics(trial, msg);
      const stepSummary = [...trial.stage1_steps, ...trial.stage2_steps].map((st, idx) => ({
        step: idx + 1,
        val: st?.submitted_value ?? null,
        status: st?.status ?? 'unreached',
        abs: st?.score.absolute_correct ?? false,
        cond: st?.score.conditional_correct ?? null,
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
        trial.plan.math_set_id,
        trial.plan.condition_code,
        trial.plan.value_tier,
        trial.plan.value_label,
        trial.plan.strategy,
        trial.plan.strategy_label,
        trial.plan.stimulus_id,
        stim?.evidence_tier ?? '',
        m.absTotal,
        m.condTotal,
        m.s1Abs,
        m.s2Abs,
        trial.stage1_timeout ? 1 : 0,
        trial.stage2_timeout ? 1 : 0,
        m.s1Dur ?? '',
        m.s2Dur ?? '',
        m.totalMathDur ?? '',
        JSON.stringify(stepSummary),
        trial.step_revert_count,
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
        m.deviceReadWindowMs ?? '',
        m.deviceShownDurationMs ?? '',
        msg?.hidden_event?.raw.hide_reason ?? '',
        trial.dismiss_events.length,
        msg?.dismiss_status ?? '',
        m.resumptionLagMs ?? '',
        m.resumptionNote,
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

export function buildFullSessionExportJson(store: Stage3Store, sessionId: string) {
  const session = store.getSession(sessionId);
  const events = store.getEvents(sessionId);
  const messages = store.getMessagesForSession(sessionId);
  return {
    exported_at_utc: new Date().toISOString(),
    clock_policy: '浏览器、服务端与眼镜设备单调时钟严格分开存储，导出分析仅在同一时钟源与同一运行/clock_id内计算差值。',
    nasa_tlx_schema: NASA_TLX_ITEMS,
    session,
    messages,
    events,
  };
}
