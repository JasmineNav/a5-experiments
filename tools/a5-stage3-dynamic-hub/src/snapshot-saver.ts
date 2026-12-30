import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  INTERVIEW_PROMPTS,
  NASA_TLX_ITEMS as MH_TLX_ITEMS,
  NOTIFICATIONS_BY_ID as MH_NOTIFS,
} from '../../a5-stage3-mh-2back-workbench/src/content.ts';
import {
  INFO_SUMMARY_HEADERS,
  NBACK_DIGITS_HEADERS,
  POST_SESSION_TLX_HEADERS,
  TRIALS_SUMMARY_HEADERS,
  buildFullExportJson as buildMhFullExportJson,
  buildInfoSummaryRows,
  buildNbackDigitsRows,
  buildPostSessionTlxRows,
  buildRawEventsJsonl as buildMhRawEventsJsonl,
  buildTrialsSummaryRows,
  toUtf8BomCsv as mhToCsv,
} from '../../a5-stage3-mh-2back-workbench/src/export.ts';
import type { SessionState as MhSessionState, Stage3Mh2BackStore } from '../../a5-stage3-mh-2back-workbench/src/store.ts';
import { NASA_TLX_ITEMS as ML_TLX_ITEMS } from '../../a5-stage3-dynamic-workbench/src/content.ts';
import {
  NASA_TLX_CSV_HEADERS,
  SUMMARY_CSV_HEADERS,
  TRIALS_CSV_HEADERS,
  buildFullSessionExportJson as buildMlFullExportJson,
  buildNasaTlxCsvRows,
  buildSummaryCsvRows,
  buildTrialsCsvRows,
  toUtf8BomCsv as mlToCsv,
} from '../../a5-stage3-dynamic-workbench/src/export.ts';
import type { DerivedSession as MlDerivedSession, Stage3DynamicStore } from '../../a5-stage3-dynamic-workbench/src/store.ts';

export type HubMode = 'mh' | 'ml';
export type SnapshotTrigger = 'auto' | 'manual' | 'startup';

export interface SavedSnapshotInfo {
  mode: HubMode;
  mode_label: string;
  trigger: SnapshotTrigger;
  saved_at_utc: string;
  saved_at_local: string;
  session_id: string | null;
  participant_id: string | null;
  phase: string | null;
  formal_completed: number;
  formal_total: number;
  has_tlx: boolean;
  total_sessions_backed_up: number;
  snapshot_dir: string | null;
  latest_all_dir: string;
  files_written: string[];
}

export interface MhTrialReportRow {
  trial_index: number;
  is_practice: boolean;
  attempt_number: number;
  status: string;
  condition_code: string;
  value_tier: string;
  strategy: string;
  notification_id: string;
  notification_title: string;
  s1_hits: number;
  s1_targets: number;
  s1_fas: number;
  s1_notif_hits: number;
  s1_notif_targets: number;
  s1_notif_mean_rt_ms: number | null;
  s2_hits: number;
  s2_targets: number;
  s2_fas: number;
  s2_first_target_rt_ms: number | null;
  message_status: string | null;
  dismiss_reason: string | null;
  glasses_display_duration_ms: number | null;
  transition_total_server_ms: number | null;
  q1_interference: number | null;
  q2_notice: string | null;
  q2_1_choice: string | null;
  q2_1_correct: boolean | null;
  q3_acceptability: number | null;
  q4_preference: string | null;
  anomalies_count: number;
  anomaly_codes: string[];
}

export interface MlTrialReportRow {
  trial_index: number;
  is_practice: boolean;
  status: string;
  condition_code: string;
  value_tier: string;
  strategy: string;
  stimulus_id: string;
  exhibit_id: string;
  direction_label: string;
  painting_correct: boolean | null;
  shown_code: string | null;
  expected_input: string | null;
  entered_code: string | null;
  code_exact_correct: boolean | null;
  digit_exact_pos_accuracy: number | null;
  painting_select_browser_ms: number | null;
  digit_entry_browser_ms: number | null;
  message_status: string | null;
  hide_reason: string | null;
  glasses_display_duration_ms: number | null;
  q1_interference: number | null;
  q2_awareness: string | null;
  q2_1_choice: string | null;
  q2_1_correct: boolean | null;
  q3_acceptability: number | null;
  q4_preferred_strategy: string | null;
  anomalies_count: number;
  anomaly_codes: string[];
}

export interface ParticipantReportPayload {
  mode: HubMode;
  mode_label: string;
  generated_at_utc: string;
  generated_at_local: string;
  sessions: {
    session_id: string;
    participant_id: string;
    phase: string;
    formal_completed: number;
    load_condition?: string;
    exhibit_group?: string;
  }[];
  selected_session_id: string | null;
  participant_id: string | null;
  phase: string | null;
  formal_completed: number;
  formal_total: number;
  practice_completed: boolean;
  anomalies_total: number;
  extra_meta: Record<string, unknown>;
  trials: (MhTrialReportRow | MlTrialReportRow)[];
  nasa_tlx: {
    submitted_at: string | null;
    scores: Record<string, number>;
    mean_perf_reversed: number | null;
    interview_notes?: Record<string, string>;
  } | null;
  markdown: string;
}

function formatLocalTime(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function sanitizeDirToken(s: string): string {
  return s.replace(/[^A-Za-z0-9._-]/g, '_');
}

function writeFileAtomic(filePath: string, content: string): void {
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, content, 'utf8');
  renameSync(tmpPath, filePath);
}

function meanNums(nums: number[]): number | null {
  if (!nums.length) return null;
  return Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10;
}

function roundMs(v: number | null | undefined): number | null {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  return Math.round(v);
}

function formatSec(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '—';
  return `${(ms / 1000).toFixed(2)} s`;
}

export function resolveMhTargetSession(store: Stage3Mh2BackStore, requestedId?: string | null): MhSessionState | null {
  const all = store.listSessions();
  if (!all.length) return null;
  if (requestedId) {
    const found = all.find((s) => s.session_id === requestedId);
    if (found) return found;
  }
  const active = [...all].reverse().find((s) => s.phase !== 'COMPLETED');
  return active ?? all[all.length - 1] ?? null;
}

export function resolveMlTargetSession(store: Stage3DynamicStore, requestedId?: string | null): MlDerivedSession | null {
  const metas = store.listSessions(false);
  if (!metas.length) return null;
  if (requestedId) {
    const found = metas.find((m) => m.session_id === requestedId);
    if (found) return store.getSession(found.session_id);
  }
  const activeId = store.getActiveSessionId();
  if (activeId) return store.getSession(activeId);
  return store.getSession(metas[0].session_id);
}

export function buildMhParticipantReport(
  store: Stage3Mh2BackStore,
  requestedSessionId?: string | null,
): ParticipantReportPayload {
  const now = new Date();
  const all = store.listSessions();
  const sessionList = [...all].reverse().map((s) => ({
    session_id: s.session_id,
    participant_id: s.participant_id,
    phase: s.phase,
    formal_completed: s.trials.filter((t) => !t.planned.is_practice && t.eval_part2 !== null).length,
  }));

  const s = resolveMhTargetSession(store, requestedSessionId);
  if (!s) {
    return {
      mode: 'mh',
      mode_label: '动态高负荷（MH · 2-back）',
      generated_at_utc: now.toISOString(),
      generated_at_local: formatLocalTime(now),
      sessions: sessionList,
      selected_session_id: null,
      participant_id: null,
      phase: null,
      formal_completed: 0,
      formal_total: 9,
      practice_completed: false,
      anomalies_total: 0,
      extra_meta: {},
      trials: [],
      nasa_tlx: null,
      markdown: '# 动态高负荷（MH · 2-back）作答汇总\n\n当前暂无会话记录。\n',
    };
  }

  const trialRows: MhTrialReportRow[] = [];
  for (const t of s.trials) {
    const msg = store.getMessage(t.notification_request_id);
    const notif = MH_NOTIFS.get(t.planned.notification_id);
    const digits = t.trial_start_server_ms !== null ? store.scoreTrialDigits(s.session_id, t) : [];
    const s1 = digits.filter((d) => d.stage === 1);
    const s1Notif = s1.filter((d) => d.analysis_segment === 'notif_16_21');
    const s2 = digits.filter((d) => d.stage === 2);

    const s1Targets = s1.filter((d) => d.is_target);
    const s1Hits = s1Targets.filter((d) => d.outcome === 'hit').length;
    const s1Fas = s1.filter((d) => d.outcome === 'fa').length;

    const notifTargets = s1Notif.filter((d) => d.is_target);
    const notifHits = notifTargets.filter((d) => d.outcome === 'hit');
    const notifRts = notifHits.map((d) => d.rt_ms).filter((x): x is number => typeof x === 'number');

    const s2Targets = s2.filter((d) => d.is_target);
    const s2Hits = s2Targets.filter((d) => d.outcome === 'hit').length;
    const s2Fas = s2.filter((d) => d.outcome === 'fa').length;
    const s2First = s2.find((d) => d.digit_pos >= 3 && d.digit_pos <= 6 && d.is_target) ?? null;

    const transMs =
      t.stage1_end_server_ms !== null && t.stage2_press_n_server_ms !== null
        ? Math.round(t.stage2_press_n_server_ms - t.stage1_end_server_ms)
        : null;

    trialRows.push({
      trial_index: t.planned.trial_index,
      is_practice: t.planned.is_practice,
      attempt_number: t.attempt_number,
      status: t.status,
      condition_code: t.planned.condition_code,
      value_tier: t.planned.value_tier,
      strategy: t.planned.strategy,
      notification_id: t.planned.notification_id,
      notification_title: notif?.title ?? t.planned.notification_id,
      s1_hits: s1Hits,
      s1_targets: s1Targets.length,
      s1_fas: s1Fas,
      s1_notif_hits: notifHits.length,
      s1_notif_targets: notifTargets.length,
      s1_notif_mean_rt_ms: meanNums(notifRts),
      s2_hits: s2Hits,
      s2_targets: s2Targets.length,
      s2_fas: s2Fas,
      s2_first_target_rt_ms: s2First && typeof s2First.rt_ms === 'number' ? Math.round(s2First.rt_ms) : null,
      message_status: msg?.status ?? (t.planned.strategy === 'ET3' && t.trial_start_server_ms !== null ? 'not_sent_et3' : null),
      dismiss_reason: msg?.hide_reason ?? null,
      glasses_display_duration_ms: roundMs(msg?.glasses_display_duration_ms),
      transition_total_server_ms: transMs,
      q1_interference: t.eval_part1?.q1_interference ?? null,
      q2_notice: t.eval_part1?.q2_notice ?? null,
      q2_1_choice: t.eval_part1?.q2_1_choice ?? null,
      q2_1_correct: t.eval_part1?.q2_1_correct ?? null,
      q3_acceptability: t.eval_part2?.q3_acceptability ?? null,
      q4_preference: t.eval_part2?.q4_preference ?? null,
      anomalies_count: t.anomalies.length,
      anomaly_codes: t.anomalies.map((a) => a.kind),
    });
  }

  let tlxBlock: ParticipantReportPayload['nasa_tlx'] = null;
  if (s.nasa_tlx) {
    const sc = s.nasa_tlx.scores;
    const revPerf = 6 - Number(sc.performance);
    const meanLoad =
      (Number(sc.mental) + Number(sc.physical) + Number(sc.temporal) + revPerf + Number(sc.effort) + Number(sc.frustration)) / 6;
    tlxBlock = {
      submitted_at: s.nasa_tlx.submitted_at_utc,
      scores: { ...sc },
      mean_perf_reversed: Math.round(meanLoad * 1000) / 1000,
      interview_notes: { ...s.nasa_tlx.interview_notes },
    };
  }

  const formalCompleted = s.trials.filter((t) => !t.planned.is_practice && t.eval_part2 !== null).length;
  const practiceCompleted = Boolean(s.trials[0]?.eval_part2 !== null);
  const anomaliesTotal = trialRows.reduce((acc, r) => acc + r.anomalies_count, 0);

  const mdLines: string[] = [
    `# 动态高负荷（MH · 2-back）被试作答快照：${s.participant_id}`,
    '',
    `- **会话编号**：\`${s.session_id}\``,
    `- **当前阶段**：\`${s.phase}\`（正式完成 \`${formalCompleted}/9\`，练习${practiceCompleted ? '已完成' : '未完成'}）`,
    `- **生成时间**：${formatLocalTime(now)}`,
    `- **异常累计**：\`${anomaliesTotal}\``,
    '',
    '## 一、逐轮 2-back 表现与问卷作答',
    '',
    '| 轮次 | 条件 | 通知编号 | 第一阶段命中 (误报) | 通知窗命中 / 均RT | 第二阶段命中 (误报) | 眼镜亮屏 | Q1干扰 | Q2察觉 | Q2.1理解 | Q3接受 | Q4偏好 | 异常 |',
    '|---:|---|---|---|---:|---|---:|---:|---|---|---:|---|---:|',
  ];

  for (const r of trialRows) {
    const label = r.is_practice ? '0 (练)' : String(r.trial_index);
    const s1Txt = r.s1_targets > 0 ? `${r.s1_hits}/${r.s1_targets} (${r.s1_fas})` : '—';
    const notifTxt =
      r.s1_notif_targets > 0
        ? `${r.s1_notif_hits}/${r.s1_notif_targets}${r.s1_notif_mean_rt_ms !== null ? ` · ${Math.round(r.s1_notif_mean_rt_ms)} ms` : ''}`
        : '—';
    const s2Txt = r.s2_targets > 0 ? `${r.s2_hits}/${r.s2_targets} (${r.s2_fas})` : '—';
    const durTxt =
      r.strategy === 'ET3'
        ? '未弹出'
        : r.glasses_display_duration_ms !== null
          ? `${formatSec(r.glasses_display_duration_ms)}${r.dismiss_reason === 'user_y_key' ? ' (Y关)' : ''}`
          : r.message_status ?? '—';
    const q21Txt =
      r.q2_1_choice !== null ? `${r.q2_1_choice} (${r.q2_1_correct ? '对' : '错'})` : '—';
    mdLines.push(
      `| ${label} | ${r.condition_code} | \`${r.notification_id}\` | ${s1Txt} | ${notifTxt} | ${s2Txt} | ${durTxt} | ${r.q1_interference ?? '—'} | ${r.q2_notice ?? '—'} | ${q21Txt} | ${r.q3_acceptability ?? '—'} | ${r.q4_preference ?? '—'} | ${r.anomalies_count} |`,
    );
  }

  mdLines.push('', '## 二、六维主观任务负荷量表（NASA-TLX 改编版）与访谈', '');
  if (tlxBlock) {
    const dimSummary = MH_TLX_ITEMS.map((item) => `${item.label} \`${tlxBlock.scores[item.key] ?? '—'}\``).join('、');
    mdLines.push(`- **量表评分（1—5 分）**：${dimSummary}（绩效反向均分 \`${tlxBlock.mean_perf_reversed}\`）`);
    mdLines.push('');
    INTERVIEW_PROMPTS.forEach((prompt, idx) => {
      const ans = (tlxBlock.interview_notes?.[`q${idx + 1}`] ?? '').trim() || '（空）';
      mdLines.push(`- **Q${idx + 1}（${prompt}）**：${ans}`);
    });
  } else {
    mdLines.push('- 尚未提交 NASA-TLX 与实验后访谈。');
  }
  mdLines.push('');

  return {
    mode: 'mh',
    mode_label: '动态高负荷（MH · 2-back）',
    generated_at_utc: now.toISOString(),
    generated_at_local: formatLocalTime(now),
    sessions: sessionList,
    selected_session_id: s.session_id,
    participant_id: s.participant_id,
    phase: s.phase,
    formal_completed: formalCompleted,
    formal_total: 9,
    practice_completed: practiceCompleted,
    anomalies_total: anomaliesTotal,
    extra_meta: {
      created_at_utc: s.created_at_utc,
      current_trial_index: s.current_trial_index,
    },
    trials: trialRows,
    nasa_tlx: tlxBlock,
    markdown: mdLines.join('\n'),
  };
}

export function buildMlParticipantReport(
  store: Stage3DynamicStore,
  requestedSessionId?: string | null,
): ParticipantReportPayload {
  const now = new Date();
  const metas = store.listSessions(false);
  const sessionList = metas.map((m) => {
    const ds = store.getSession(m.session_id);
    return {
      session_id: ds.session_id,
      participant_id: ds.participant_id,
      phase: ds.phase,
      formal_completed: ds.trials.filter((t) => !t.plan.is_practice && t.eval_part2 !== null).length,
      load_condition: ds.load_condition,
      exhibit_group: ds.exhibit_group,
    };
  });

  const s = resolveMlTargetSession(store, requestedSessionId);
  if (!s) {
    return {
      mode: 'ml',
      mode_label: '动态低负荷（ML · 原寻访 5 位倒序版）',
      generated_at_utc: now.toISOString(),
      generated_at_local: formatLocalTime(now),
      sessions: sessionList,
      selected_session_id: null,
      participant_id: null,
      phase: null,
      formal_completed: 0,
      formal_total: 9,
      practice_completed: false,
      anomalies_total: 0,
      extra_meta: {},
      trials: [],
      nasa_tlx: null,
      markdown: '# 动态低负荷（ML · 原寻访 5 位倒序版）作答汇总\n\n当前暂无会话记录。\n',
    };
  }

  const trialRows: MlTrialReportRow[] = [];
  for (const t of s.trials) {
    const msg = store.getLatestMessageForTrial(s.session_id, t.plan.trial_index);
    const sub = t.exhibit_submission;
    const p1 = t.eval_part1;
    const p2 = t.eval_part2;
    const status = p2 ? 'completed' : t.departure_server_ms !== null ? 'active' : 'pending';
    const drawnMono = msg?.drawn_event?.device_monotonic_ms ?? null;
    const endEv = msg?.hidden_event ?? msg?.confirmed_event ?? null;
    const endMono = endEv?.device_monotonic_ms ?? null;
    const sameClock =
      Boolean(msg?.drawn_event?.clock_id) && msg?.drawn_event?.clock_id === endEv?.clock_id;
    const durMs =
      drawnMono !== null && endMono !== null && sameClock && endMono >= drawnMono
        ? Math.round(endMono - drawnMono)
        : null;
    const hideReason = msg?.dismissed ? 'user_confirmed' : endEv ? endEv.kind : null;

    trialRows.push({
      trial_index: t.plan.trial_index,
      is_practice: t.plan.is_practice,
      status,
      condition_code: t.plan.condition_code,
      value_tier: t.plan.value_tier,
      strategy: t.plan.strategy,
      stimulus_id: t.plan.stimulus_id,
      exhibit_id: t.plan.exhibit_id,
      direction_label: t.plan.direction === 'A_TO_C' ? 'A→B→C' : 'C→B→A',
      painting_correct: sub ? Boolean(sub.painting_correct) : null,
      shown_code: sub?.shown_code ?? null,
      expected_input: sub?.expected_input ?? null,
      entered_code: sub?.entered_code ?? null,
      code_exact_correct: sub ? Boolean(sub.code_exact_correct) : null,
      digit_exact_pos_accuracy: sub ? sub.digit_exact_pos_accuracy : null,
      painting_select_browser_ms: roundMs(sub?.painting_select_browser_ms),
      digit_entry_browser_ms: roundMs(sub?.digit_entry_browser_ms),
      message_status: msg?.delivery_status ?? (t.plan.strategy === 'ET3' && status !== 'pending' ? 'silent_et3' : null),
      hide_reason: hideReason,
      glasses_display_duration_ms: durMs,
      q1_interference: p1?.q1_interference ?? null,
      q2_awareness: p1?.q2_awareness ?? null,
      q2_1_choice: p1?.q2_1_choice ?? null,
      q2_1_correct: p1?.q2_1_correct ?? null,
      q3_acceptability: p2?.q3_acceptability ?? null,
      q4_preferred_strategy: p2?.q4_preferred_strategy ?? null,
      anomalies_count: t.anomalies.length,
      anomaly_codes: [...t.anomalies],
    });
  }

  let tlxBlock: ParticipantReportPayload['nasa_tlx'] = null;
  if (s.nasa_tlx) {
    tlxBlock = {
      submitted_at: null,
      scores: { ...s.nasa_tlx.scores },
      mean_perf_reversed: s.nasa_tlx.workload_mean,
    };
  }

  const formalCompleted = s.trials.filter((t) => !t.plan.is_practice && t.eval_part2 !== null).length;
  const practiceCompleted = Boolean(s.trials[0]?.eval_part2 !== null);
  const anomaliesTotal = trialRows.reduce((acc, r) => acc + r.anomalies_count, 0);

  const mdLines: string[] = [
    `# 动态低负荷（ML · 原寻访 5 位倒序版）被试作答快照：${s.participant_id}`,
    '',
    `- **会话编号**：\`${s.session_id}\`（原始库负荷标签 \`${s.load_condition}\`，画组 \`${s.exhibit_group}\`）`,
    `- **当前阶段**：\`${s.phase}\`（正式完成 \`${formalCompleted}/9\`，练习${practiceCompleted ? '已完成' : '未完成'}）`,
    `- **生成时间**：${formatLocalTime(now)}`,
    `- **异常累计**：\`${anomaliesTotal}\``,
    '',
    '## 一、逐轮展品核对与问卷作答',
    '',
    '| 轮次 | 条件 | 通知编号 | 选画 | 输码 (输入/应输) | 逐位准确率 | 选画/输码耗时 | 眼镜亮屏 | Q1干扰 | Q2察觉 | Q2.1理解 | Q3接受 | Q4偏好 |',
    '|---:|---|---|---|---|---:|---|---:|---:|---|---|---:|---|',
  ];

  for (const r of trialRows) {
    const label = r.is_practice ? '0 (练)' : String(r.trial_index);
    const paintTxt = r.painting_correct === null ? '—' : r.painting_correct ? '对' : '错';
    const codeTxt =
      r.entered_code !== null ? `${r.entered_code} / ${r.expected_input ?? ''} (${r.code_exact_correct ? '对' : '错'})` : '—';
    const accTxt = r.digit_exact_pos_accuracy !== null ? `${Math.round(r.digit_exact_pos_accuracy * 100)}%` : '—';
    const splitTxt =
      r.painting_select_browser_ms !== null || r.digit_entry_browser_ms !== null
        ? `${r.painting_select_browser_ms ?? '—'} / ${r.digit_entry_browser_ms ?? '—'} ms`
        : '—';
    const durTxt =
      r.strategy === 'ET3'
        ? '未弹出'
        : r.glasses_display_duration_ms !== null
          ? formatSec(r.glasses_display_duration_ms)
          : r.message_status ?? '—';
    const q21Txt =
      r.q2_1_choice !== null ? `${r.q2_1_choice} (${r.q2_1_correct ? '对' : '错'})` : '—';
    mdLines.push(
      `| ${label} | ${r.condition_code} | \`${r.stimulus_id}\` | ${paintTxt} | ${codeTxt} | ${accTxt} | ${splitTxt} | ${durTxt} | ${r.q1_interference ?? '—'} | ${r.q2_awareness ?? '—'} | ${q21Txt} | ${r.q3_acceptability ?? '—'} | ${r.q4_preferred_strategy ?? '—'} |`,
    );
  }

  mdLines.push('', '## 二、六维主观任务负荷量表（NASA-TLX 改编版）', '');
  if (tlxBlock) {
    const dimSummary = ML_TLX_ITEMS.map((item) => `${item.label} \`${tlxBlock.scores[item.key] ?? '—'}\``).join('、');
    mdLines.push(`- **量表评分（1—5 分）**：${dimSummary}（绩效反向均分 \`${tlxBlock.mean_perf_reversed}\`）`);
  } else {
    mdLines.push('- 尚未提交 NASA-TLX 负荷量表。');
  }
  mdLines.push('');

  return {
    mode: 'ml',
    mode_label: '动态低负荷（ML · 原寻访 5 位倒序版）',
    generated_at_utc: now.toISOString(),
    generated_at_local: formatLocalTime(now),
    sessions: sessionList,
    selected_session_id: s.session_id,
    participant_id: s.participant_id,
    phase: s.phase,
    formal_completed: formalCompleted,
    formal_total: 9,
    practice_completed: practiceCompleted,
    anomalies_total: anomaliesTotal,
    extra_meta: {
      load_condition: s.load_condition,
      exhibit_group: s.exhibit_group,
      mh_reveal_ms: s.snapshot.mh_reveal_ms,
      mh_rule_mode: s.snapshot.mh_rule_mode,
    },
    trials: trialRows,
    nasa_tlx: tlxBlock,
    markdown: mdLines.join('\n'),
  };
}

export function saveMhSnapshot(
  store: Stage3Mh2BackStore,
  exportsRootDir: string,
  requestedSessionId: string | null,
  trigger: SnapshotTrigger,
): SavedSnapshotInfo {
  const now = new Date();
  const allSessions = store.listSessions();
  const target = resolveMhTargetSession(store, requestedSessionId);
  const report = buildMhParticipantReport(store, target?.session_id ?? null);

  const latestAllDir = join(exportsRootDir, 'latest_all');
  mkdirSync(latestAllDir, { recursive: true });
  const filesWritten: string[] = [];

  // 1. Always refresh full-cohort 4 CSVs in latest_all/
  writeFileAtomic(
    join(latestAllDir, 'trials_summary.csv'),
    mhToCsv(TRIALS_SUMMARY_HEADERS, buildTrialsSummaryRows(store, allSessions)),
  );
  writeFileAtomic(
    join(latestAllDir, 'nback_digits.csv'),
    mhToCsv(NBACK_DIGITS_HEADERS, buildNbackDigitsRows(store, allSessions)),
  );
  writeFileAtomic(
    join(latestAllDir, 'info_summary.csv'),
    mhToCsv(INFO_SUMMARY_HEADERS, buildInfoSummaryRows(store, allSessions)),
  );
  writeFileAtomic(
    join(latestAllDir, 'post_session_tlx.csv'),
    mhToCsv(POST_SESSION_TLX_HEADERS, buildPostSessionTlxRows(allSessions)),
  );
  filesWritten.push(
    'latest_all/trials_summary.csv',
    'latest_all/nback_digits.csv',
    'latest_all/info_summary.csv',
    'latest_all/post_session_tlx.csv',
  );

  // 2. Save targeted participant folder under snapshots/<pid>_<sid>/
  let snapshotDir: string | null = null;
  if (target) {
    const folderName = sanitizeDirToken(`${target.participant_id}_${target.session_id}`);
    snapshotDir = join(exportsRootDir, 'snapshots', folderName);
    mkdirSync(snapshotDir, { recursive: true });

    writeFileAtomic(join(snapshotDir, 'participant_summary.md'), report.markdown);
    writeFileAtomic(join(snapshotDir, 'participant_report.json'), JSON.stringify(report, null, 2));
    writeFileAtomic(join(snapshotDir, 'full_export.json'), JSON.stringify(buildMhFullExportJson(store, target.session_id), null, 2));
    writeFileAtomic(join(snapshotDir, 'raw_events.jsonl'), buildMhRawEventsJsonl(store, target.session_id));
    writeFileAtomic(
      join(snapshotDir, 'trials_summary.csv'),
      mhToCsv(TRIALS_SUMMARY_HEADERS, buildTrialsSummaryRows(store, [target])),
    );
    writeFileAtomic(
      join(snapshotDir, 'nback_digits.csv'),
      mhToCsv(NBACK_DIGITS_HEADERS, buildNbackDigitsRows(store, [target])),
    );
    writeFileAtomic(
      join(snapshotDir, 'post_session_tlx.csv'),
      mhToCsv(POST_SESSION_TLX_HEADERS, buildPostSessionTlxRows([target])),
    );
    filesWritten.push(
      `snapshots/${folderName}/participant_summary.md`,
      `snapshots/${folderName}/participant_report.json`,
      `snapshots/${folderName}/full_export.json`,
      `snapshots/${folderName}/raw_events.jsonl`,
      `snapshots/${folderName}/trials_summary.csv`,
      `snapshots/${folderName}/nback_digits.csv`,
      `snapshots/${folderName}/post_session_tlx.csv`,
    );
  }

  const info: SavedSnapshotInfo = {
    mode: 'mh',
    mode_label: '动态高负荷（MH · 2-back）',
    trigger,
    saved_at_utc: now.toISOString(),
    saved_at_local: formatLocalTime(now),
    session_id: target?.session_id ?? null,
    participant_id: target?.participant_id ?? null,
    phase: target?.phase ?? null,
    formal_completed: report.formal_completed,
    formal_total: report.formal_total,
    has_tlx: Boolean(target?.nasa_tlx),
    total_sessions_backed_up: allSessions.length,
    snapshot_dir: snapshotDir,
    latest_all_dir: latestAllDir,
    files_written: filesWritten,
  };

  writeFileAtomic(join(latestAllDir, 'snapshot_manifest.json'), JSON.stringify(info, null, 2));
  return info;
}

export function saveMlSnapshot(
  store: Stage3DynamicStore,
  exportsRootDir: string,
  requestedSessionId: string | null,
  trigger: SnapshotTrigger,
): SavedSnapshotInfo {
  const now = new Date();
  const metas = store.listSessions(false);
  const allSessions = metas.map((m) => store.getSession(m.session_id));
  const target = resolveMlTargetSession(store, requestedSessionId);
  const report = buildMlParticipantReport(store, target?.session_id ?? null);

  const latestAllDir = join(exportsRootDir, 'latest_all');
  mkdirSync(latestAllDir, { recursive: true });
  const filesWritten: string[] = [];

  writeFileAtomic(
    join(latestAllDir, 'all_trials.csv'),
    mlToCsv(TRIALS_CSV_HEADERS, buildTrialsCsvRows(store, allSessions)),
  );
  writeFileAtomic(
    join(latestAllDir, 'all_nasa_tlx.csv'),
    mlToCsv(NASA_TLX_CSV_HEADERS, buildNasaTlxCsvRows(allSessions)),
  );
  writeFileAtomic(
    join(latestAllDir, 'summary.csv'),
    mlToCsv(SUMMARY_CSV_HEADERS, buildSummaryCsvRows(allSessions)),
  );
  filesWritten.push('latest_all/all_trials.csv', 'latest_all/all_nasa_tlx.csv', 'latest_all/summary.csv');

  let snapshotDir: string | null = null;
  if (target) {
    const folderName = sanitizeDirToken(`${target.participant_id}_${target.session_id}`);
    snapshotDir = join(exportsRootDir, 'snapshots', folderName);
    mkdirSync(snapshotDir, { recursive: true });

    writeFileAtomic(join(snapshotDir, 'participant_summary.md'), report.markdown);
    writeFileAtomic(join(snapshotDir, 'participant_report.json'), JSON.stringify(report, null, 2));
    writeFileAtomic(
      join(snapshotDir, 'full_export.json'),
      JSON.stringify(buildMlFullExportJson(store, target.session_id), null, 2),
    );
    writeFileAtomic(
      join(snapshotDir, 'trials_summary.csv'),
      mlToCsv(TRIALS_CSV_HEADERS, buildTrialsCsvRows(store, [target])),
    );
    writeFileAtomic(
      join(snapshotDir, 'nasa_tlx.csv'),
      mlToCsv(NASA_TLX_CSV_HEADERS, buildNasaTlxCsvRows([target])),
    );
    filesWritten.push(
      `snapshots/${folderName}/participant_summary.md`,
      `snapshots/${folderName}/participant_report.json`,
      `snapshots/${folderName}/full_export.json`,
      `snapshots/${folderName}/trials_summary.csv`,
      `snapshots/${folderName}/nasa_tlx.csv`,
    );
  }

  const info: SavedSnapshotInfo = {
    mode: 'ml',
    mode_label: '动态低负荷（ML · 原寻访 5 位倒序版）',
    trigger,
    saved_at_utc: now.toISOString(),
    saved_at_local: formatLocalTime(now),
    session_id: target?.session_id ?? null,
    participant_id: target?.participant_id ?? null,
    phase: target?.phase ?? null,
    formal_completed: report.formal_completed,
    formal_total: report.formal_total,
    has_tlx: Boolean(target?.nasa_tlx),
    total_sessions_backed_up: allSessions.length,
    snapshot_dir: snapshotDir,
    latest_all_dir: latestAllDir,
    files_written: filesWritten,
  };

  writeFileAtomic(join(latestAllDir, 'snapshot_manifest.json'), JSON.stringify(info, null, 2));
  return info;
}
