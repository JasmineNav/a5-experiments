import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { PreSendError, sendErrorDelivery } from '@a5/glasses/contracts.ts';
import type { GlassesEvent, GlassesReceipt, GlassesRequest } from '@a5/glasses/contracts.ts';
import {
  ALLOWED_PARTICIPANTS,
  AUDIO_PREWARM_LEAD_MS,
  DIGIT_INTERVAL_MS,
  DIGITS_PER_STAGE,
  DISPLAY_DURATION_MS,
  DISPLAY_MODE,
  ET0_DISPATCH_MS,
  ET2_DISPATCH_MS,
  EXPERIMENT_ID,
  HIDE_RECEIPT_TIMEOUT_MS,
  MATERIAL_VERSION,
  NOTIFICATIONS_BY_ID,
  PARTICIPANT_SCHEDULES,
  READY_CUE_MS,
  RT_WINDOW_MAX_MS,
  RT_WINDOW_MIN_MS,
  SEQUENCES_BY_ID,
  SIMULATED_ARRIVAL_MS,
  STAGE1_END_MS,
  STAGE2_LEAD_AFTER_N_MS,
  STARTUP_LEAD_MS,
  getAnalysisSegment,
  getRepeatType,
  materialHash,
  type AnalysisSegment,
  type NonTargetRepeatType,
  type ParticipantId,
  type PlannedTrial,
  type TargetPattern,
  type TimingStrategy,
  type ValueTier,
} from './content.ts';
import {
  DEFAULT_CARD_WIDTH_PX,
  MH2_CARDS_DIR,
  loadCardCatalog,
  normalizeCardWidthPx,
  scaleFromWidthPx,
  type CardAssetLoadResult,
  type CardImageAsset,
} from './card-assets.ts';
import type { Stage3GlassesAdapter, Stage3ImageStatus } from './image-glasses.ts';

export interface Clock {
  wall(): number;
  mono(): number;
}

export const systemClock: Clock = { wall: () => Date.now(), mono: () => performance.now() };

export const SEND_TIMEOUT_MS = 7_000;

export type SessionPhase =
  | 'PREP'
  | 'TRIAL_CONTEXT'
  | 'WALK_STAGE1'
  | 'STAGE_BOUNDARY'
  | 'WALK_STAGE2'
  | 'PAUSED'
  | 'EVAL_PART1'
  | 'EVAL_PART2'
  | 'PRACTICE_FEEDBACK'
  | 'NASA_TLX'
  | 'COMPLETED';

export type UnlockTrigger =
  | 'ready_cue_ended'
  | 'card_hidden_user_y'
  | 'card_hidden_auto_timeout'
  | 'manual_override_after_hide_timeout';

export type DigitOutcome =
  | 'hit'
  | 'miss'
  | 'fa'
  | 'cr'
  | 'non_scored_1_2'
  | 'anomaly_excluded'
  | 'not_played_excluded';

export interface ClientClockMeta {
  clock_source: 'phone_audio_mono' | 'admin_browser_mono';
  client_page_id: string;
  client_mono_ms: number;
  client_wall_ms: number;
}

export interface StoredSessionRow {
  session_id: string;
  participant_id: ParticipantId;
  created_at_utc: string;
  deleted: number;
  material_version: string;
  material_hash: string;
  config_json: string;
}

export interface DigitOnsetRecord {
  stage: 1 | 2;
  digit_pos: number;
  digit_value: number;
  scheduled_rel_ms: number;
  actual_onset_phone_ms: number;
  client_page_id: string;
  clock_source: 'phone_audio_mono';
  server_run_id: string;
  server_received_mono_ms: number;
  card_state_at_onset: 'not_shown' | 'visible' | 'dismissed' | 'timeout' | 'error';
}

export interface KeyInputRecord {
  id: number;
  session_id: string;
  trial_index: number;
  trial_id: string;
  key: 'N' | 'Y';
  edge: 'down' | 'up';
  is_repeat: boolean;
  phase_at_client: string;
  stage_at_client: number | null;
  classification: string;
  client_page_id: string;
  clock_source: string;
  client_mono_ms: number;
  client_wall_ms: number;
  server_run_id: string;
  server_mono_ms: number;
  server_wall_utc: string;
}

export interface DigitScoreRow {
  stage: 1 | 2;
  digit_pos: number;
  analysis_segment: AnalysisSegment;
  digit_value: number;
  is_target: boolean;
  non_target_repeat_type: NonTargetRepeatType;
  scheduled_onset_rel_ms: number;
  actual_onset_phone_ms: number | null;
  clock_source: string | null;
  client_page_id: string | null;
  responded_n: boolean;
  rt_ms: number | null;
  outcome: DigitOutcome;
  early_press_count: number;
  duplicate_press_count: number;
  key_repeat_count: number;
  pre_judgement_press_count: number;
  card_state_at_onset: string;
}

export interface MessageSummary {
  request_id: string;
  session_id: string;
  trial_index: number;
  trial_id: string;
  is_test: boolean;
  strategy: TimingStrategy | 'TEST';
  value_tier: ValueTier | 'TEST';
  stimulus_id: string;
  render_mode: 'image' | 'text';
  card_width_px: number;
  duration_ms: number;
  display_mode: string;
  status: 'pending' | 'showing' | 'hidden' | 'failed' | 'unknown';
  device_id: string | null;
  glasses_clock_id: string | null;
  server_run_id: string;
  created_mono_ms: number;
  created_wall_utc: string;
  sent_mono_ms: number | null;
  cue_started_device_ms: number | null;
  drawn_device_ms: number | null;
  dismissed_device_ms: number | null;
  glasses_display_duration_ms: number | null;
  hide_confirmed_mono_ms: number | null;
  hide_reason: string | null;
  error_code: string | null;
  error_message: string | null;
}

export interface TrialRuntimeState {
  trial_id: string;
  planned: PlannedTrial;
  status: 'pending' | 'active' | 'paused' | 'aborted' | 'completed';
  paused_from_phase: SessionPhase | null;
  attempt_number: number;
  // Server-monotonic timestamps (same runtime_instance_id checked before diffing)
  server_run_id: string;
  trial_start_server_ms: number | null;
  trial_start_phone_ms: number | null;
  trial_client_page_id: string | null;
  prewarmed_et0: boolean;
  prewarmed_et2: boolean;
  et0_dispatched: boolean;
  et2_dispatched: boolean;
  notification_request_id: string | null;
  notif_simulated_arrival_server_ms: number | null;
  notif_dispatch_server_ms: number | null;
  stage1_end_server_ms: number | null;
  stage1_end_phone_ms: number | null;
  ready_cue_ended_server_ms: number | null;
  ready_cue_ended_phone_ms: number | null;
  et2_card_hidden_confirmed: boolean;
  et2_card_hide_reason: string | null;
  et2_hide_confirmed_server_ms: number | null;
  hide_receipt_timeout_pending: boolean;
  manual_override_approved: boolean;
  n_unlocked: boolean;
  n_unlock_server_ms: number | null;
  n_unlock_phone_ms: number | null;
  n_unlock_trigger: UnlockTrigger | null;
  n_key_currently_held: boolean;
  n_key_released_at_unlock: boolean | null;
  early_continue_press_count: number;
  stage2_press_n_server_ms: number | null;
  stage2_press_n_phone_ms: number | null;
  stage2_first_valid_press_phone_ms: number | null;
  stage2_completed_server_ms: number | null;
  stage2_completed_phone_ms: number | null;
  eval_part1_opened_server_ms: number | null;
  eval_part1: {
    q1_interference: number;
    q2_notice: 'A' | 'B' | 'C' | 'D';
    q2_1_choice: 'A' | 'B' | 'C' | 'D' | 'E' | null;
    q2_1_correct: boolean | null;
    submitted_at_utc: string;
  } | null;
  eval_part2: {
    q3_acceptability: number;
    q4_preference: TimingStrategy;
    submitted_at_utc: string;
  } | null;
  // Anomalies & disconnect intervals
  anomalies: {
    kind: string;
    note: string;
    server_mono_ms: number;
    phone_mono_ms: number | null;
    wall_utc: string;
  }[];
  disconnect_windows: {
    kind: 'keypad_disconnected' | 'audio_interrupted' | 'paused';
    start_phone_mono_ms: number | null;
    end_phone_mono_ms: number | null;
    start_server_mono_ms: number;
    end_server_mono_ms: number | null;
  }[];
  field_anomaly_notes: string[];
  digit_onsets: Map<string, DigitOnsetRecord>;
}

export interface SessionState {
  session_id: string;
  participant_id: ParticipantId;
  created_at_utc: string;
  deleted: boolean;
  material_version: string;
  material_hash: string;
  phase: SessionPhase;
  current_trial_index: number; // 0..9
  prep_checks: {
    n_key_tested: boolean;
    y_key_tested: boolean;
    audio_tested: boolean;
    glasses_tested: boolean;
    demo_completed: boolean;
  };
  keypad_disconnected: boolean;
  trials: TrialRuntimeState[];
  nasa_tlx: {
    scores: Record<string, number>;
    interview_notes: Record<string, string>;
    submitted_at_utc: string;
  } | null;
}

export interface StoreOptions {
  renderMode?: 'image' | 'text';
  cardWidthPx?: number;
  cardsDir?: string;
  clock?: Clock;
}

export type SessionListener = (sessionId: string) => void;

export class Stage3Mh2BackStore {
  readonly db: DatabaseSync;
  readonly adapter: Stage3GlassesAdapter;
  readonly mode: 'mock' | 'device';
  readonly serverRunId: string;
  readonly clock: Clock;
  renderMode: 'image' | 'text';
  cardWidthPx: number;
  readonly cardsDir: string;
  cardCatalog: CardAssetLoadResult;

  private readonly sessions = new Map<string, SessionState>();
  private readonly messages = new Map<string, MessageSummary>();
  private readonly listeners = new Set<SessionListener>();
  private activeShowingRequestId: string | null = null;
  private lastEventSeq = new Map<string, number>();

  constructor(
    dbPath: string,
    adapter: Stage3GlassesAdapter,
    mode: 'mock' | 'device',
    options: StoreOptions = {},
  ) {
    this.adapter = adapter;
    this.mode = mode;
    this.serverRunId = randomUUID().slice(0, 12);
    this.clock = options.clock ?? systemClock;
    this.renderMode = options.renderMode ?? 'image';
    this.cardWidthPx = normalizeCardWidthPx(options.cardWidthPx ?? DEFAULT_CARD_WIDTH_PX);
    this.cardsDir = options.cardsDir ?? MH2_CARDS_DIR;
    this.cardCatalog = loadCardCatalog(this.cardsDir);

    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = FULL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initSchema();
    this.rehydrateFromDb();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        session_id TEXT PRIMARY KEY,
        participant_id TEXT NOT NULL,
        created_at_utc TEXT NOT NULL,
        deleted INTEGER NOT NULL DEFAULT 0,
        material_version TEXT NOT NULL,
        material_hash TEXT NOT NULL,
        config_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        event_id TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL,
        trial_index INTEGER,
        trial_id TEXT,
        clock_source TEXT NOT NULL,
        client_page_id TEXT,
        client_mono_ms REAL,
        client_wall_ms REAL,
        server_run_id TEXT NOT NULL,
        server_mono_ms REAL NOT NULL,
        server_wall_utc TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_events_session ON events(session_id, seq);

      CREATE TABLE IF NOT EXISTS messages (
        request_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        trial_index INTEGER NOT NULL,
        trial_id TEXT NOT NULL,
        is_test INTEGER NOT NULL DEFAULT 0,
        strategy TEXT NOT NULL,
        value_tier TEXT NOT NULL,
        stimulus_id TEXT NOT NULL,
        render_mode TEXT NOT NULL,
        card_width_px INTEGER NOT NULL,
        duration_ms INTEGER NOT NULL,
        display_mode TEXT NOT NULL,
        status TEXT NOT NULL,
        device_id TEXT,
        glasses_clock_id TEXT,
        server_run_id TEXT NOT NULL,
        created_mono_ms REAL NOT NULL,
        created_wall_utc TEXT NOT NULL,
        sent_mono_ms REAL,
        cue_started_device_ms REAL,
        drawn_device_ms REAL,
        dismissed_device_ms REAL,
        glasses_display_duration_ms REAL,
        hide_confirmed_mono_ms REAL,
        hide_reason TEXT,
        error_code TEXT,
        error_message TEXT
      );

      CREATE TABLE IF NOT EXISTS device_events (
        event_id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL,
        device_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        device_wall_ms REAL NOT NULL,
        device_monotonic_ms REAL NOT NULL,
        clock_id TEXT NOT NULL,
        received_run_id TEXT NOT NULL,
        received_mono_ms REAL NOT NULL,
        received_wall_utc TEXT NOT NULL,
        raw_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS raw_inputs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        trial_index INTEGER NOT NULL,
        trial_id TEXT NOT NULL,
        key TEXT NOT NULL,
        edge TEXT NOT NULL,
        is_repeat INTEGER NOT NULL DEFAULT 0,
        phase_at_client TEXT NOT NULL,
        stage_at_client INTEGER,
        classification TEXT NOT NULL,
        client_page_id TEXT NOT NULL,
        clock_source TEXT NOT NULL,
        client_mono_ms REAL NOT NULL,
        client_wall_ms REAL NOT NULL,
        server_run_id TEXT NOT NULL,
        server_mono_ms REAL NOT NULL,
        server_wall_utc TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_raw_inputs_trial ON raw_inputs(session_id, trial_id);
    `);
  }

  private createFreshTrials(pid: ParticipantId): TrialRuntimeState[] {
    const sch = PARTICIPANT_SCHEDULES[pid];
    return sch.trials.map((planned) => ({
      trial_id: randomUUID(),
      planned,
      status: 'pending',
      paused_from_phase: null,
      attempt_number: 0,
      server_run_id: this.serverRunId,
      trial_start_server_ms: null,
      trial_start_phone_ms: null,
      trial_client_page_id: null,
      prewarmed_et0: false,
      prewarmed_et2: false,
      et0_dispatched: false,
      et2_dispatched: false,
      notification_request_id: null,
      notif_simulated_arrival_server_ms: null,
      notif_dispatch_server_ms: null,
      stage1_end_server_ms: null,
      stage1_end_phone_ms: null,
      ready_cue_ended_server_ms: null,
      ready_cue_ended_phone_ms: null,
      et2_card_hidden_confirmed: false,
      et2_card_hide_reason: null,
      et2_hide_confirmed_server_ms: null,
      hide_receipt_timeout_pending: false,
      manual_override_approved: false,
      n_unlocked: false,
      n_unlock_server_ms: null,
      n_unlock_phone_ms: null,
      n_unlock_trigger: null,
      n_key_currently_held: false,
      n_key_released_at_unlock: null,
      early_continue_press_count: 0,
      stage2_press_n_server_ms: null,
      stage2_press_n_phone_ms: null,
      stage2_first_valid_press_phone_ms: null,
      stage2_completed_server_ms: null,
      stage2_completed_phone_ms: null,
      eval_part1_opened_server_ms: null,
      eval_part1: null,
      eval_part2: null,
      anomalies: [],
      disconnect_windows: [],
      field_anomaly_notes: [],
      digit_onsets: new Map(),
    }));
  }

  private rehydrateFromDb(): void {
    // Mark any in-flight messages from previous server runs as unknown (never replay!)
    this.db
      .prepare("UPDATE messages SET status = 'unknown' WHERE status IN ('pending', 'showing') AND server_run_id != ?")
      .run(this.serverRunId);

    const msgRows = this.db.prepare('SELECT * FROM messages').all() as Record<string, any>[];
    for (const r of msgRows) {
      this.messages.set(r.request_id, {
        request_id: r.request_id,
        session_id: r.session_id,
        trial_index: r.trial_index,
        trial_id: r.trial_id,
        is_test: Boolean(r.is_test),
        strategy: r.strategy,
        value_tier: r.value_tier,
        stimulus_id: r.stimulus_id,
        render_mode: r.render_mode,
        card_width_px: r.card_width_px,
        duration_ms: r.duration_ms,
        display_mode: r.display_mode,
        status: r.status,
        device_id: r.device_id,
        glasses_clock_id: r.glasses_clock_id,
        server_run_id: r.server_run_id,
        created_mono_ms: r.created_mono_ms,
        created_wall_utc: r.created_wall_utc,
        sent_mono_ms: r.sent_mono_ms,
        cue_started_device_ms: r.cue_started_device_ms,
        drawn_device_ms: r.drawn_device_ms,
        dismissed_device_ms: r.dismissed_device_ms,
        glasses_display_duration_ms: r.glasses_display_duration_ms,
        hide_confirmed_mono_ms: r.hide_confirmed_mono_ms,
        hide_reason: r.hide_reason,
        error_code: r.error_code,
        error_message: r.error_message,
      });
    }

    const sessRows = this.db.prepare('SELECT * FROM sessions ORDER BY created_at_utc ASC').all() as unknown as StoredSessionRow[];
    for (const sRow of sessRows) {
      const state: SessionState = {
        session_id: sRow.session_id,
        participant_id: sRow.participant_id,
        created_at_utc: sRow.created_at_utc,
        deleted: Boolean(sRow.deleted),
        material_version: sRow.material_version,
        material_hash: sRow.material_hash,
        phase: 'PREP',
        current_trial_index: 0,
        prep_checks: {
          n_key_tested: false,
          y_key_tested: false,
          audio_tested: false,
          glasses_tested: false,
          demo_completed: false,
        },
        keypad_disconnected: false,
        trials: this.createFreshTrials(sRow.participant_id),
        nasa_tlx: null,
      };
      const evRows = this.db
        .prepare('SELECT * FROM events WHERE session_id = ? ORDER BY seq ASC')
        .all(sRow.session_id) as Record<string, any>[];
      let maxSeq = 0;
      for (const ev of evRows) {
        maxSeq = Math.max(maxSeq, Number(ev.seq));
        this.applyEventToState(state, ev);
      }
      this.lastEventSeq.set(sRow.session_id, maxSeq);
      this.sessions.set(sRow.session_id, state);
    }
  }

  private applyEventToState(state: SessionState, ev: Record<string, any>): void {
    const p = JSON.parse(ev.payload_json || '{}');
    const ti = ev.trial_index;
    const trial = typeof ti === 'number' && ti >= 0 && ti < state.trials.length ? state.trials[ti] : null;
    const mono = Number(ev.server_mono_ms);
    const phoneMono = ev.client_mono_ms !== null && ev.client_mono_ms !== undefined ? Number(ev.client_mono_ms) : null;

    switch (ev.kind) {
      case 'prep_check':
        if (p.check && p.check in state.prep_checks) {
          (state.prep_checks as Record<string, boolean>)[p.check] = Boolean(p.value);
        }
        break;
      case 'enter_trial_context':
        state.current_trial_index = Number(p.trial_index ?? state.current_trial_index);
        state.phase = 'TRIAL_CONTEXT';
        break;
      case 'trial_started':
        if (trial) {
          // Reset per-attempt runtime state cleanly (keeps anomalies & field_anomaly_notes for transparent retry audit!)
          trial.trial_id = p.trial_id ?? trial.trial_id;
          trial.attempt_number = Number(p.attempt_number ?? trial.attempt_number + 1);
          trial.status = 'active';
          trial.paused_from_phase = null;
          trial.server_run_id = ev.server_run_id;
          trial.trial_start_server_ms = mono;
          trial.trial_start_phone_ms = phoneMono;
          trial.trial_client_page_id = ev.client_page_id ?? null;
          trial.prewarmed_et0 = false;
          trial.prewarmed_et2 = false;
          trial.et0_dispatched = false;
          trial.et2_dispatched = false;
          trial.notification_request_id = null;
          trial.notif_simulated_arrival_server_ms = mono + SIMULATED_ARRIVAL_MS;
          trial.notif_dispatch_server_ms = null;
          trial.stage1_end_server_ms = null;
          trial.stage1_end_phone_ms = null;
          trial.ready_cue_ended_server_ms = null;
          trial.ready_cue_ended_phone_ms = null;
          trial.et2_card_hidden_confirmed = false;
          trial.et2_card_hide_reason = null;
          trial.et2_hide_confirmed_server_ms = null;
          trial.hide_receipt_timeout_pending = false;
          trial.manual_override_approved = false;
          trial.n_unlocked = false;
          trial.n_unlock_server_ms = null;
          trial.n_unlock_phone_ms = null;
          trial.n_unlock_trigger = null;
          trial.n_key_currently_held = false;
          trial.n_key_released_at_unlock = null;
          trial.early_continue_press_count = 0;
          trial.stage2_press_n_server_ms = null;
          trial.stage2_press_n_phone_ms = null;
          trial.stage2_first_valid_press_phone_ms = null;
          trial.stage2_completed_server_ms = null;
          trial.stage2_completed_phone_ms = null;
          trial.eval_part1_opened_server_ms = null;
          trial.disconnect_windows = [];
          trial.digit_onsets.clear();
          state.current_trial_index = ti;
          state.phase = 'WALK_STAGE1';
        }
        break;
      case 'digit_onset':
        if (trial) {
          const key = `${p.stage}:${p.digit_pos}`;
          trial.digit_onsets.set(key, {
            stage: p.stage,
            digit_pos: p.digit_pos,
            digit_value: p.digit_value,
            scheduled_rel_ms: p.scheduled_rel_ms,
            actual_onset_phone_ms: phoneMono ?? p.actual_onset_phone_ms,
            client_page_id: ev.client_page_id ?? trial.trial_client_page_id ?? 'unknown',
            clock_source: 'phone_audio_mono',
            server_run_id: ev.server_run_id,
            server_received_mono_ms: mono,
            card_state_at_onset: p.card_state_at_onset ?? 'not_shown',
          });
        }
        break;
      case 'notification_dispatched':
        if (trial) {
          trial.notification_request_id = p.request_id;
          trial.notif_dispatch_server_ms = mono;
          if (p.strategy === 'ET0') trial.et0_dispatched = true;
          if (p.strategy === 'ET2') trial.et2_dispatched = true;
        }
        break;
      case 'stage1_ended':
        if (trial) {
          trial.stage1_end_server_ms = trial.stage1_end_server_ms ?? mono;
          if (phoneMono !== null) trial.stage1_end_phone_ms = phoneMono;
          if (state.phase === 'WALK_STAGE1') state.phase = 'STAGE_BOUNDARY';
        }
        break;
      case 'ready_cue_ended':
        if (trial) {
          trial.ready_cue_ended_server_ms = mono;
          trial.ready_cue_ended_phone_ms = phoneMono;
        }
        break;
      case 'et2_card_hidden':
        if (trial) {
          trial.et2_card_hidden_confirmed = true;
          trial.et2_card_hide_reason = p.hide_reason ?? null;
          trial.et2_hide_confirmed_server_ms = mono;
          trial.hide_receipt_timeout_pending = false;
        }
        break;
      case 'et2_hide_receipt_timeout':
        if (trial) {
          trial.hide_receipt_timeout_pending = true;
          trial.anomalies.push({
            kind: 'et2_hide_receipt_timeout',
            note: '发卡后 18 秒未收到眼镜端隐藏确认回执，等待主试核查',
            server_mono_ms: mono,
            phone_mono_ms: phoneMono,
            wall_utc: ev.server_wall_utc,
          });
        }
        break;
      case 'manual_override_after_hide_timeout':
        if (trial) {
          trial.manual_override_approved = true;
          trial.hide_receipt_timeout_pending = false;
          trial.et2_card_hide_reason = 'manual_override_after_hide_timeout';
          trial.anomalies.push({
            kind: 'manual_override_after_hide_timeout',
            note: p.note || '主试现场确认眼镜通知已消失并人工放行',
            server_mono_ms: mono,
            phone_mono_ms: phoneMono,
            wall_utc: ev.server_wall_utc,
          });
        }
        break;
      case 'node_n_unlocked':
        if (trial) {
          trial.n_unlocked = true;
          trial.n_unlock_server_ms = mono;
          trial.n_unlock_phone_ms = phoneMono;
          trial.n_unlock_trigger = p.trigger;
          trial.n_key_released_at_unlock = p.n_key_released_at_unlock ?? true;
        }
        break;
      case 'early_continue_intercepted':
        if (trial) {
          trial.early_continue_press_count += 1;
        }
        break;
      case 'stage2_started':
        if (trial) {
          trial.stage2_press_n_server_ms = mono;
          trial.stage2_press_n_phone_ms = phoneMono;
          state.phase = 'WALK_STAGE2';
        }
        break;
      case 'stage2_completed':
        if (trial) {
          trial.stage2_completed_server_ms = mono;
          trial.stage2_completed_phone_ms = phoneMono;
          trial.eval_part1_opened_server_ms = mono;
          state.phase = 'EVAL_PART1';
        }
        break;
      case 'trial_paused':
        if (trial) {
          trial.paused_from_phase = p.from_phase ?? state.phase;
          trial.status = 'paused';
          trial.disconnect_windows.push({
            kind: p.reason === 'audio_interrupted' ? 'audio_interrupted' : 'paused',
            start_phone_mono_ms: phoneMono,
            end_phone_mono_ms: null,
            start_server_mono_ms: mono,
            end_server_mono_ms: null,
          });
          trial.anomalies.push({
            kind: p.reason || 'paused',
            note: p.note || '主试暂停或发生音频异常',
            server_mono_ms: mono,
            phone_mono_ms: phoneMono,
            wall_utc: ev.server_wall_utc,
          });
          state.phase = 'PAUSED';
        }
        break;
      case 'trial_resumed':
        if (trial) {
          const openWin = [...trial.disconnect_windows].reverse().find((w) => w.end_server_mono_ms === null);
          if (openWin) {
            openWin.end_server_mono_ms = mono;
            openWin.end_phone_mono_ms = phoneMono;
          }
          trial.status = 'active';
          state.phase = p.to_phase ?? trial.paused_from_phase ?? 'TRIAL_CONTEXT';
          trial.paused_from_phase = null;
        }
        break;
      case 'trial_aborted':
        if (trial) {
          trial.status = 'aborted';
          trial.anomalies.push({
            kind: 'trial_aborted',
            note: p.note || '主试安全终止本轮',
            server_mono_ms: mono,
            phone_mono_ms: phoneMono,
            wall_utc: ev.server_wall_utc,
          });
          trial.eval_part1_opened_server_ms = mono;
          state.phase = p.go_to_eval ? 'EVAL_PART1' : 'TRIAL_CONTEXT';
        }
        break;
      case 'trial_anomaly_noted':
        if (trial) {
          trial.anomalies.push({
            kind: p.kind || 'field_anomaly',
            note: p.note || '',
            server_mono_ms: mono,
            phone_mono_ms: phoneMono,
            wall_utc: ev.server_wall_utc,
          });
          if (p.note) trial.field_anomaly_notes.push(`${p.kind}: ${p.note}`);
        }
        break;
      case 'keypad_connection_changed':
        state.keypad_disconnected = Boolean(p.disconnected);
        if (trial) {
          if (p.disconnected) {
            trial.disconnect_windows.push({
              kind: 'keypad_disconnected',
              start_phone_mono_ms: phoneMono,
              end_phone_mono_ms: null,
              start_server_mono_ms: mono,
              end_server_mono_ms: null,
            });
            trial.anomalies.push({
              kind: 'keypad_disconnected',
              note: p.note || '主试标记蓝牙手柄断连',
              server_mono_ms: mono,
              phone_mono_ms: phoneMono,
              wall_utc: ev.server_wall_utc,
            });
          } else {
            const openWin = [...trial.disconnect_windows]
              .reverse()
              .find((w) => w.kind === 'keypad_disconnected' && w.end_server_mono_ms === null);
            if (openWin) {
              openWin.end_server_mono_ms = mono;
              openWin.end_phone_mono_ms = phoneMono;
            }
          }
        }
        break;
      case 'eval_part1_submitted':
        if (trial) {
          trial.eval_part1 = {
            q1_interference: p.q1_interference,
            q2_notice: p.q2_notice,
            q2_1_choice: p.q2_1_choice ?? null,
            q2_1_correct: p.q2_1_correct ?? null,
            submitted_at_utc: ev.server_wall_utc,
          };
          state.phase = 'EVAL_PART2';
        }
        break;
      case 'eval_part2_submitted':
        if (trial) {
          trial.eval_part2 = {
            q3_acceptability: p.q3_acceptability,
            q4_preference: p.q4_preference,
            submitted_at_utc: ev.server_wall_utc,
          };
          if (trial.status !== 'aborted') trial.status = 'completed';
          if (trial.planned.is_practice) {
            state.phase = 'PRACTICE_FEEDBACK';
          } else if (state.current_trial_index < 9) {
            state.current_trial_index += 1;
            state.phase = 'TRIAL_CONTEXT';
          } else {
            state.phase = 'NASA_TLX';
          }
        }
        break;
      case 'eval_part2_corrected':
        if (trial && trial.eval_part2) {
          const prevQ3 = trial.eval_part2.q3_acceptability;
          const prevQ4 = trial.eval_part2.q4_preference;
          const nextQ3 = typeof p.q3_acceptability === 'number' ? p.q3_acceptability : prevQ3;
          const nextQ4 = typeof p.q4_preference === 'string' ? (p.q4_preference as TimingStrategy) : prevQ4;
          trial.eval_part2 = {
            q3_acceptability: nextQ3,
            q4_preference: nextQ4,
            submitted_at_utc: trial.eval_part2.submitted_at_utc,
          };
          const reason = typeof p.reason === 'string' ? p.reason : '';
          trial.field_anomaly_notes.push(
            `eval2_corrected: Q3 ${prevQ3}->${nextQ3}, Q4 ${prevQ4}->${nextQ4}${reason ? ` (${reason})` : ''}`,
          );
        }
        break;
      case 'practice_feedback_done':
        state.current_trial_index = 1;
        state.phase = 'TRIAL_CONTEXT';
        break;
      case 'nasa_tlx_submitted':
        state.nasa_tlx = {
          scores: p.scores,
          interview_notes: p.interview_notes ?? {},
          submitted_at_utc: ev.server_wall_utc,
        };
        state.phase = 'COMPLETED';
        break;
      default:
        break;
    }
  }

  private appendEvent(
    sessionId: string,
    kind: string,
    payload: Record<string, unknown>,
    opts: { trialIndex?: number | null; trialId?: string | null; client?: ClientClockMeta | null } = {},
  ): { serverMonoMs: number; wallUtc: string } {
    const state = this.requireSession(sessionId);
    const seq = (this.lastEventSeq.get(sessionId) ?? 0) + 1;
    this.lastEventSeq.set(sessionId, seq);
    const eventId = randomUUID();
    const serverMonoMs = this.clock.mono();
    const wallUtc = new Date(this.clock.wall()).toISOString();
    const clockSource = opts.client?.clock_source ?? 'server_mono';
    const trialIndex = opts.trialIndex !== undefined ? opts.trialIndex : state.current_trial_index;
    const trialId =
      opts.trialId !== undefined
        ? opts.trialId
        : trialIndex !== null && trialIndex >= 0 && trialIndex < state.trials.length
          ? state.trials[trialIndex].trial_id
          : null;

    const row = {
      session_id: sessionId,
      seq,
      event_id: eventId,
      kind,
      trial_index: trialIndex,
      trial_id: trialId,
      clock_source: clockSource,
      client_page_id: opts.client?.client_page_id ?? null,
      client_mono_ms: opts.client?.client_mono_ms ?? null,
      client_wall_ms: opts.client?.client_wall_ms ?? null,
      server_run_id: this.serverRunId,
      server_mono_ms: serverMonoMs,
      server_wall_utc: wallUtc,
      payload_json: JSON.stringify(payload),
    };

    this.db
      .prepare(
        `INSERT INTO events (
          session_id, seq, event_id, kind, trial_index, trial_id,
          clock_source, client_page_id, client_mono_ms, client_wall_ms,
          server_run_id, server_mono_ms, server_wall_utc, payload_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.session_id,
        row.seq,
        row.event_id,
        row.kind,
        row.trial_index,
        row.trial_id,
        row.clock_source,
        row.client_page_id,
        row.client_mono_ms,
        row.client_wall_ms,
        row.server_run_id,
        row.server_mono_ms,
        row.server_wall_utc,
        row.payload_json,
      );

    this.applyEventToState(state, row);
    this.notifyListeners(sessionId);
    return { serverMonoMs, wallUtc };
  }

  subscribe(listener: SessionListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notifyListeners(sessionId: string): void {
    for (const fn of this.listeners) {
      try {
        fn(sessionId);
      } catch {
        // ignore listener error
      }
    }
  }

  reloadCardCatalog(): CardAssetLoadResult {
    this.cardCatalog = loadCardCatalog(this.cardsDir);
    return this.cardCatalog;
  }

  getCardDisplayConfig() {
    return {
      render_mode: this.renderMode,
      width_px: this.cardWidthPx,
      scale: scaleFromWidthPx(this.cardWidthPx),
      directory: this.cardCatalog.directory,
      total_cards: NOTIFICATIONS_BY_ID.size,
      loaded_count: this.cardCatalog.assets.size,
      missing: this.cardCatalog.missing,
      invalid: this.cardCatalog.invalid,
    };
  }

  setCardWidthPx(widthPx: number) {
    this.cardWidthPx = normalizeCardWidthPx(widthPx);
    return this.getCardDisplayConfig();
  }

  getCardAsset(stimulusId: string): CardImageAsset | null {
    return this.cardCatalog.assets.get(stimulusId) ?? null;
  }

  getGlassesStatus(): Stage3ImageStatus {
    return this.adapter.getStatus();
  }

  deviceProblem(): string | null {
    if (this.mode === 'mock') return null;
    const st = this.adapter.getStatus();
    if (!st.connected) return st.error || '眼镜未连接';
    if (!st.ready) return st.error || '显示端未就绪';
    if (this.renderMode === 'image' && this.cardCatalog.missing.length > 0) {
      return `缺少卡片 PNG（${this.cardCatalog.missing.join(', ')}）`;
    }
    return null;
  }

  getActiveShowingMessage(): MessageSummary | null {
    if (!this.activeShowingRequestId) return null;
    const m = this.messages.get(this.activeShowingRequestId);
    return m && (m.status === 'pending' || m.status === 'showing') ? m : null;
  }

  hasActiveWalkingSession(): boolean {
    for (const s of this.sessions.values()) {
      if (s.deleted) continue;
      if (s.phase === 'WALK_STAGE1' || s.phase === 'STAGE_BOUNDARY' || s.phase === 'WALK_STAGE2') {
        return true;
      }
    }
    return false;
  }

  listSessions(): SessionState[] {
    return [...this.sessions.values()].filter((s) => !s.deleted);
  }

  requireSession(sessionId: string): SessionState {
    const s = this.sessions.get(sessionId);
    if (!s || s.deleted) throw new Error(`会话不存在：${sessionId}`);
    return s;
  }

  createSession(participantIdRaw: string): SessionState {
    const pid = participantIdRaw.trim().toUpperCase() as ParticipantId;
    if (!ALLOWED_PARTICIPANTS.includes(pid)) {
      throw new Error(`被试编号必须为 ${ALLOWED_PARTICIPANTS.join(' / ')}`);
    }
    const prob = this.deviceProblem();
    if (this.mode === 'device' && prob) {
      throw new Error(`真机模式未就绪，拒绝创建会话：${prob}`);
    }
    const sessionId = `${pid}-${new Date(this.clock.wall()).toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}-${randomUUID().slice(0, 4)}`;
    const createdUtc = new Date(this.clock.wall()).toISOString();
    const mHash = materialHash();
    const cfg = {
      experiment_id: EXPERIMENT_ID,
      mode: this.mode,
      render_mode: this.renderMode,
      card_width_px: this.cardWidthPx,
      display_duration_ms: DISPLAY_DURATION_MS,
      startup_lead_ms: STARTUP_LEAD_MS,
      digit_interval_ms: DIGIT_INTERVAL_MS,
      simulated_arrival_ms: SIMULATED_ARRIVAL_MS,
      et0_dispatch_ms: ET0_DISPATCH_MS,
      et2_dispatch_ms: ET2_DISPATCH_MS,
      ready_cue_ms: READY_CUE_MS,
      hide_receipt_timeout_ms: HIDE_RECEIPT_TIMEOUT_MS,
      plan_b_strict_lock: true,
    };

    this.db
      .prepare(
        `INSERT INTO sessions (session_id, participant_id, created_at_utc, deleted, material_version, material_hash, config_json)
         VALUES (?, ?, ?, 0, ?, ?, ?)`,
      )
      .run(sessionId, pid, createdUtc, MATERIAL_VERSION, mHash, JSON.stringify(cfg));

    const state: SessionState = {
      session_id: sessionId,
      participant_id: pid,
      created_at_utc: createdUtc,
      deleted: false,
      material_version: MATERIAL_VERSION,
      material_hash: mHash,
      phase: 'PREP',
      current_trial_index: 0,
      prep_checks: {
        n_key_tested: false,
        y_key_tested: false,
        audio_tested: false,
        glasses_tested: false,
        demo_completed: false,
      },
      keypad_disconnected: false,
      trials: this.createFreshTrials(pid),
      nasa_tlx: null,
    };
    this.sessions.set(sessionId, state);
    this.appendEvent(sessionId, 'session_created', cfg, { trialIndex: null, trialId: null });
    return state;
  }

  softDeleteSession(sessionId: string): void {
    const s = this.requireSession(sessionId);
    s.deleted = true;
    this.db.prepare('UPDATE sessions SET deleted = 1 WHERE session_id = ?').run(sessionId);
    this.notifyListeners(sessionId);
  }

  setPrepCheck(sessionId: string, check: string, value: boolean, client?: ClientClockMeta | null): SessionState {
    this.appendEvent(sessionId, 'prep_check', { check, value }, { trialIndex: null, trialId: null, client });
    return this.requireSession(sessionId);
  }

  enterTrialContext(sessionId: string, trialIndex?: number): SessionState {
    const s = this.requireSession(sessionId);
    const targetIdx = trialIndex !== undefined ? trialIndex : s.current_trial_index;
    if (targetIdx < 0 || targetIdx >= s.trials.length) throw new Error('无效轮次编号');
    this.appendEvent(sessionId, 'enter_trial_context', { trial_index: targetIdx }, { trialIndex: targetIdx });
    return s;
  }

  startCurrentTrial(sessionId: string, client: ClientClockMeta): SessionState {
    const s = this.requireSession(sessionId);
    if (s.phase !== 'TRIAL_CONTEXT' && s.phase !== 'PREP') {
      throw new Error(`当前阶段 ${s.phase} 不允许启动新试次`);
    }
    if (this.mode === 'device') {
      const prob = this.deviceProblem();
      if (prob) throw new Error(`真机未就绪：${prob}`);
    }
    const trial = s.trials[s.current_trial_index];
    const freshTrialId = randomUUID();
    const attemptNumber = trial.attempt_number + 1;
    // Reset runtime fields cleanly when starting (or retrying after abort)
    trial.prewarmed_et0 = false;
    trial.prewarmed_et2 = false;
    trial.et0_dispatched = false;
    trial.et2_dispatched = false;
    trial.notification_request_id = null;
    trial.notif_dispatch_server_ms = null;
    trial.stage1_end_server_ms = null;
    trial.stage1_end_phone_ms = null;
    trial.ready_cue_ended_server_ms = null;
    trial.ready_cue_ended_phone_ms = null;
    trial.et2_card_hidden_confirmed = false;
    trial.et2_card_hide_reason = null;
    trial.et2_hide_confirmed_server_ms = null;
    trial.hide_receipt_timeout_pending = false;
    trial.manual_override_approved = false;
    trial.n_unlocked = false;
    trial.n_unlock_server_ms = null;
    trial.n_unlock_phone_ms = null;
    trial.n_unlock_trigger = null;
    trial.n_key_currently_held = false;
    trial.n_key_released_at_unlock = null;
    trial.early_continue_press_count = 0;
    trial.stage2_press_n_server_ms = null;
    trial.stage2_press_n_phone_ms = null;
    trial.stage2_first_valid_press_phone_ms = null;
    trial.stage2_completed_server_ms = null;
    trial.stage2_completed_phone_ms = null;
    trial.digit_onsets = new Map();

    this.appendEvent(
      sessionId,
      'trial_started',
      {
        trial_id: freshTrialId,
        attempt_number: attemptNumber,
        condition_code: trial.planned.condition_code,
        strategy: trial.planned.strategy,
        notification_id: trial.planned.notification_id,
        sequence_id: trial.planned.sequence_id,
      },
      { trialIndex: trial.planned.trial_index, trialId: freshTrialId, client },
    );
    return s;
  }

  recordDigitOnset(
    sessionId: string,
    stage: 1 | 2,
    digitPos: number,
    scheduledRelMs: number,
    client: ClientClockMeta,
  ): void {
    const s = this.requireSession(sessionId);
    const trial = s.trials[s.current_trial_index];
    const seq = SEQUENCES_BY_ID.get(trial.planned.sequence_id)!;
    const block = stage === 1 ? seq.stage1 : seq.stage2;
    const digitValue = block.digits[digitPos - 1];
    const cardState = this.getTrialCardState(trial);
    this.appendEvent(
      sessionId,
      'digit_onset',
      {
        stage,
        digit_pos: digitPos,
        digit_value: digitValue,
        scheduled_rel_ms: scheduledRelMs,
        actual_onset_phone_ms: client.client_mono_ms,
        card_state_at_onset: cardState,
      },
      { trialIndex: trial.planned.trial_index, trialId: trial.trial_id, client },
    );
  }

  private getTrialCardState(trial: TrialRuntimeState): 'not_shown' | 'visible' | 'dismissed' | 'timeout' | 'error' {
    if (!trial.notification_request_id) return 'not_shown';
    const m = this.messages.get(trial.notification_request_id);
    if (!m) return 'not_shown';
    if (m.status === 'pending' || m.status === 'showing') return 'visible';
    if (m.status === 'failed' || m.status === 'unknown') return 'error';
    if (m.hide_reason === 'user_y_key') return 'dismissed';
    return 'timeout';
  }

  markStage1Ended(sessionId: string, client?: ClientClockMeta | null): SessionState {
    const s = this.requireSession(sessionId);
    const trial = s.trials[s.current_trial_index];
    if (s.phase !== 'WALK_STAGE1' && !(s.phase === 'STAGE_BOUNDARY' && trial.stage1_end_phone_ms === null)) {
      return s;
    }
    this.appendEvent(sessionId, 'stage1_ended', { source: client ? 'phone' : 'server_timer' }, {
      trialIndex: trial.planned.trial_index,
      trialId: trial.trial_id,
      client,
    });
    return s;
  }

  markReadyCueEnded(sessionId: string, client: ClientClockMeta): SessionState {
    const s = this.requireSession(sessionId);
    const trial = s.trials[s.current_trial_index];
    if (s.phase !== 'STAGE_BOUNDARY' && s.phase !== 'WALK_STAGE1') return s;
    if (s.phase === 'WALK_STAGE1') {
      this.appendEvent(sessionId, 'stage1_ended', { source: 'ready_cue_ended_catchup' }, {
        trialIndex: trial.planned.trial_index,
        trialId: trial.trial_id,
        client,
      });
    }
    if (trial.ready_cue_ended_server_ms === null) {
      this.appendEvent(sessionId, 'ready_cue_ended', {}, {
        trialIndex: trial.planned.trial_index,
        trialId: trial.trial_id,
        client,
      });
    }
    this.evaluatePlanBUnlock(sessionId, 'ready_cue_ended', client);
    return s;
  }

  private evaluatePlanBUnlock(
    sessionId: string,
    candidateTrigger: UnlockTrigger,
    client?: ClientClockMeta | null,
  ): boolean {
    const s = this.requireSession(sessionId);
    if (s.phase !== 'STAGE_BOUNDARY') return false;
    const trial = s.trials[s.current_trial_index];
    if (trial.n_unlocked) return true;
    // Plan B requires ALL conditions:
    // 1. Stage 1 ended
    if (trial.stage1_end_server_ms === null) return false;
    // 2. Ready voice cue actually finished playing
    if (trial.ready_cue_ended_server_ms === null) return false;
    // 3. If ET2, glasses notification MUST be confirmed hidden (Y key / auto timeout) OR explicitly manually approved by experimenter after visual check
    if (trial.planned.strategy === 'ET2' && !trial.et2_card_hidden_confirmed && !trial.manual_override_approved) {
      return false;
    }

    let trigger: UnlockTrigger = candidateTrigger;
    if (trial.planned.strategy === 'ET2' && trial.manual_override_approved) {
      trigger = 'manual_override_after_hide_timeout';
    } else if (trial.planned.strategy === 'ET2' && candidateTrigger !== 'ready_cue_ended') {
      trigger = trial.et2_card_hide_reason === 'user_y_key' ? 'card_hidden_user_y' : 'card_hidden_auto_timeout';
    }

    this.appendEvent(
      sessionId,
      'node_n_unlocked',
      {
        trigger,
        n_key_released_at_unlock: !trial.n_key_currently_held,
      },
      { trialIndex: trial.planned.trial_index, trialId: trial.trial_id, client },
    );
    return true;
  }

  manualUnlockAfterHideTimeout(sessionId: string, note: string, client?: ClientClockMeta | null): SessionState {
    const s = this.requireSession(sessionId);
    const trial = s.trials[s.current_trial_index];
    if (s.phase !== 'STAGE_BOUNDARY' || trial.planned.strategy !== 'ET2') {
      throw new Error('仅在 ET2 阶段边界允许执行核查后人工放行');
    }
    if (!trial.hide_receipt_timeout_pending) {
      throw new Error('当前未处于 18 秒隐藏回执超时告警状态');
    }
    this.appendEvent(
      sessionId,
      'manual_override_after_hide_timeout',
      { note: note.trim() || '主试现场目视确认眼镜端通知已消失后人工放行' },
      { trialIndex: trial.planned.trial_index, trialId: trial.trial_id, client },
    );
    this.evaluatePlanBUnlock(sessionId, 'manual_override_after_hide_timeout', client);
    return s;
  }

  recordKeypadEvent(
    sessionId: string,
    input: {
      key: 'N' | 'Y';
      edge: 'down' | 'up';
      is_repeat: boolean;
      phase_at_client: string;
      stage_at_client: number | null;
      client: ClientClockMeta;
    },
  ): { action: string; unlocked: boolean; state: SessionState } {
    const s = this.requireSession(sessionId);
    const trial = s.trials[s.current_trial_index];
    const nowMono = this.clock.mono();
    const wallUtc = new Date(this.clock.wall()).toISOString();

    if (input.key === 'N') {
      if (input.edge === 'down' && !input.is_repeat) trial.n_key_currently_held = true;
      if (input.edge === 'up') trial.n_key_currently_held = false;
    }

    let classification = 'logged';
    let action = 'none';

    if (input.is_repeat) {
      classification = 'key_repeat';
    } else if (input.edge === 'up') {
      classification = input.key === 'N' ? 'n_key_up' : 'y_key_up';
    } else if (input.key === 'Y') {
      const showing = this.getActiveShowingMessage();
      if (showing && showing.session_id === sessionId) {
        classification = 'y_dismiss_request';
        action = 'dismiss_glasses';
        void this.dismissActiveGlasses(sessionId, 'user_y_key', input.client);
      } else {
        classification = 'y_idle_no_card';
      }
    } else if (input.key === 'N') {
      if (s.phase === 'STAGE_BOUNDARY') {
        if (!trial.n_unlocked) {
          classification = 'early_continue_intercepted';
          action = 'blocked_locked';
          this.appendEvent(
            sessionId,
            'early_continue_intercepted',
            {
              ready_cue_ended: trial.ready_cue_ended_server_ms !== null,
              et2_card_hidden: trial.et2_card_hidden_confirmed,
            },
            { trialIndex: trial.planned.trial_index, trialId: trial.trial_id, client: input.client },
          );
        } else {
          classification = 'stage2_continue_accepted';
          action = 'start_stage2';
          this.appendEvent(sessionId, 'stage2_started', {}, {
            trialIndex: trial.planned.trial_index,
            trialId: trial.trial_id,
            client: input.client,
          });
        }
      } else if (s.phase === 'WALK_STAGE1' || s.phase === 'WALK_STAGE2') {
        classification = 'n_judgement_press';
        action = 'recorded_judgement';
        if (s.phase === 'WALK_STAGE2' && trial.stage2_first_valid_press_phone_ms === null) {
          trial.stage2_first_valid_press_phone_ms = input.client.client_mono_ms;
        }
      } else {
        classification = 'n_outside_walk';
      }
    }

    this.db
      .prepare(
        `INSERT INTO raw_inputs (
          session_id, trial_index, trial_id, key, edge, is_repeat,
          phase_at_client, stage_at_client, classification,
          client_page_id, clock_source, client_mono_ms, client_wall_ms,
          server_run_id, server_mono_ms, server_wall_utc
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        sessionId,
        trial.planned.trial_index,
        trial.trial_id,
        input.key,
        input.edge,
        input.is_repeat ? 1 : 0,
        input.phase_at_client,
        input.stage_at_client,
        classification,
        input.client.client_page_id,
        input.client.clock_source,
        input.client.client_mono_ms,
        input.client.client_wall_ms,
        this.serverRunId,
        nowMono,
        wallUtc,
      );

    return { action, unlocked: trial.n_unlocked, state: s };
  }

  markStage2Completed(sessionId: string, client: ClientClockMeta): SessionState {
    const s = this.requireSession(sessionId);
    const trial = s.trials[s.current_trial_index];
    if (s.phase !== 'WALK_STAGE2') return s;
    this.appendEvent(sessionId, 'stage2_completed', {}, {
      trialIndex: trial.planned.trial_index,
      trialId: trial.trial_id,
      client,
    });
    return s;
  }

  pauseTrial(sessionId: string, reason: string, note: string, client?: ClientClockMeta | null): SessionState {
    const s = this.requireSession(sessionId);
    if (s.phase !== 'WALK_STAGE1' && s.phase !== 'STAGE_BOUNDARY' && s.phase !== 'WALK_STAGE2') {
      return s;
    }
    const trial = s.trials[s.current_trial_index];
    this.appendEvent(
      sessionId,
      'trial_paused',
      { from_phase: s.phase, reason, note },
      { trialIndex: trial.planned.trial_index, trialId: trial.trial_id, client },
    );
    return s;
  }

  resumeTrial(sessionId: string, client?: ClientClockMeta | null): SessionState {
    const s = this.requireSession(sessionId);
    if (s.phase !== 'PAUSED') return s;
    const trial = s.trials[s.current_trial_index];
    this.appendEvent(
      sessionId,
      'trial_resumed',
      { to_phase: trial.paused_from_phase ?? 'TRIAL_CONTEXT' },
      { trialIndex: trial.planned.trial_index, trialId: trial.trial_id, client },
    );
    return s;
  }

  abortTrial(sessionId: string, note: string, goToEval: boolean, client?: ClientClockMeta | null): SessionState {
    const s = this.requireSession(sessionId);
    const trial = s.trials[s.current_trial_index];
    void this.dismissActiveGlasses(sessionId, 'trial_aborted', client);
    this.appendEvent(
      sessionId,
      'trial_aborted',
      { note, go_to_eval: goToEval },
      { trialIndex: trial.planned.trial_index, trialId: trial.trial_id, client },
    );
    return s;
  }

  noteFieldAnomaly(sessionId: string, kind: string, note: string, client?: ClientClockMeta | null): SessionState {
    const s = this.requireSession(sessionId);
    const trial = s.trials[s.current_trial_index];
    this.appendEvent(sessionId, 'trial_anomaly_noted', { kind, note }, {
      trialIndex: trial.planned.trial_index,
      trialId: trial.trial_id,
      client,
    });
    return s;
  }

  setKeypadDisconnected(
    sessionId: string,
    disconnected: boolean,
    note: string,
    client?: ClientClockMeta | null,
  ): SessionState {
    const s = this.requireSession(sessionId);
    const trial = s.trials[s.current_trial_index];
    this.appendEvent(sessionId, 'keypad_connection_changed', { disconnected, note }, {
      trialIndex: trial.planned.trial_index,
      trialId: trial.trial_id,
      client,
    });
    return s;
  }

  submitEvalPart1(
    sessionId: string,
    body: { q1_interference: number; q2_notice: 'A' | 'B' | 'C' | 'D'; q2_1_choice?: 'A' | 'B' | 'C' | 'D' | 'E' | null },
    client?: ClientClockMeta | null,
  ): SessionState {
    const s = this.requireSession(sessionId);
    if (s.phase !== 'EVAL_PART1') throw new Error(`当前阶段 ${s.phase} 不可提交第一页问卷`);
    const trial = s.trials[s.current_trial_index];
    const q1 = Number(body.q1_interference);
    if (!Number.isInteger(q1) || q1 < 1 || q1 > 5) throw new Error('Q1 评分须为 1—5 整数');
    if (!['A', 'B', 'C', 'D'].includes(body.q2_notice)) throw new Error('Q2 选项无效');

    const needsQ21 = body.q2_notice === 'A' || body.q2_notice === 'B';
    const notif = NOTIFICATIONS_BY_ID.get(trial.planned.notification_id)!;
    let q21Choice: 'A' | 'B' | 'C' | 'D' | 'E' | null = null;
    let q21Correct: boolean | null = null;
    if (needsQ21) {
      if (!body.q2_1_choice || !['A', 'B', 'C', 'D', 'E'].includes(body.q2_1_choice)) {
        throw new Error('选择注意到通知后必须完成 Q2.1 理解题');
      }
      q21Choice = body.q2_1_choice;
      q21Correct = q21Choice === notif.q2_1_answer;
    }

    this.appendEvent(
      sessionId,
      'eval_part1_submitted',
      { q1_interference: q1, q2_notice: body.q2_notice, q2_1_choice: q21Choice, q2_1_correct: q21Correct },
      { trialIndex: trial.planned.trial_index, trialId: trial.trial_id, client },
    );
    return s;
  }

  submitEvalPart2(
    sessionId: string,
    body: { q3_acceptability: number; q4_preference: TimingStrategy },
    client?: ClientClockMeta | null,
  ): SessionState {
    const s = this.requireSession(sessionId);
    if (s.phase !== 'EVAL_PART2') throw new Error(`当前阶段 ${s.phase} 不可提交第二页问卷`);
    const trial = s.trials[s.current_trial_index];
    const q3 = Number(body.q3_acceptability);
    if (!Number.isInteger(q3) || q3 < 1 || q3 > 5) throw new Error('Q3 评分须为 1—5 整数');
    if (!['ET0', 'ET2', 'ET3'].includes(body.q4_preference)) throw new Error('Q4 选项无效');

    this.appendEvent(
      sessionId,
      'eval_part2_submitted',
      { q3_acceptability: q3, q4_preference: body.q4_preference },
      { trialIndex: trial.planned.trial_index, trialId: trial.trial_id, client },
    );
    return s;
  }

  finishPracticeFeedback(sessionId: string): SessionState {
    const s = this.requireSession(sessionId);
    if (s.phase !== 'PRACTICE_FEEDBACK') return s;
    this.appendEvent(sessionId, 'practice_feedback_done', {}, { trialIndex: 0 });
    return s;
  }

  appendEvalPart2Correction(
    sessionId: string,
    trialIndex: number,
    input: { q3_acceptability?: number; q4_preference?: TimingStrategy; reason: string },
  ): SessionState {
    const s = this.requireSession(sessionId);
    const trial = s.trials[trialIndex];
    if (!trial || !trial.eval_part2) {
      throw new Error(`会话 ${sessionId} 第 ${trialIndex} 轮尚无第二页评价可更正`);
    }
    const nextQ3 = input.q3_acceptability ?? trial.eval_part2.q3_acceptability;
    const nextQ4 = input.q4_preference ?? trial.eval_part2.q4_preference;
    if (!Number.isInteger(nextQ3) || nextQ3 < 1 || nextQ3 > 5) {
      throw new Error('Q3 必须为 1—5 整数');
    }
    if (!['ET0', 'ET2', 'ET3'].includes(nextQ4)) {
      throw new Error('Q4 必须为 ET0/ET2/ET3');
    }
    this.appendEvent(
      sessionId,
      'eval_part2_corrected',
      {
        prev_q3_acceptability: trial.eval_part2.q3_acceptability,
        prev_q4_preference: trial.eval_part2.q4_preference,
        q3_acceptability: nextQ3,
        q4_preference: nextQ4,
        reason: input.reason,
      },
      { trialIndex: trial.planned.trial_index, trialId: trial.trial_id },
    );
    return s;
  }

  submitNasaTlx(
    sessionId: string,
    scores: Record<string, number>,
    interviewNotes: Record<string, string>,
    client?: ClientClockMeta | null,
  ): SessionState {
    const s = this.requireSession(sessionId);
    if (s.phase !== 'NASA_TLX') throw new Error(`当前阶段 ${s.phase} 不可提交负荷量表`);
    for (const k of ['mental', 'physical', 'temporal', 'performance', 'effort', 'frustration']) {
      const v = Number(scores[k]);
      if (!Number.isInteger(v) || v < 1 || v > 5) throw new Error(`维度 ${k} 须为 1—5 整数`);
    }
    this.appendEvent(sessionId, 'nasa_tlx_submitted', { scores, interview_notes: interviewNotes }, {
      trialIndex: null,
      trialId: null,
      client,
    });
    return s;
  }

  // ---------- Transactional Glasses Dispatch (Persist Intent First, Never Replay!) ----------
  async sendTestNotification(sessionId: string | null, stimulusId = 'MH2-P0'): Promise<MessageSummary> {
    const notif = NOTIFICATIONS_BY_ID.get(stimulusId) ?? NOTIFICATIONS_BY_ID.get('MH2-P0')!;
    return this.dispatchNotification({
      sessionId: sessionId ?? 'TEST-SESSION',
      trialIndex: -1,
      trialId: 'TEST-TRIAL',
      isTest: true,
      strategy: 'TEST',
      valueTier: 'TEST',
      stimulusId: notif.id,
      fallbackText: notif.fallback_text,
    });
  }

  private async dispatchNotification(params: {
    sessionId: string;
    trialIndex: number;
    trialId: string;
    isTest: boolean;
    strategy: TimingStrategy | 'TEST';
    valueTier: ValueTier | 'TEST';
    stimulusId: string;
    fallbackText: string;
  }): Promise<MessageSummary> {
    const requestId = `mh2-${params.stimulusId}-${randomUUID().slice(0, 8)}`;
    const nowMono = this.clock.mono();
    const wallUtc = new Date(this.clock.wall()).toISOString();
    const asset = this.renderMode === 'image' ? this.getCardAsset(params.stimulusId) : null;
    const effectiveRender: 'image' | 'text' =
      this.renderMode === 'image' && asset && this.adapter.supportsImageCards && this.adapter.sendImage ? 'image' : 'text';

    // Strict guard: in real device image mode, missing PNG NEVER falls back to text!
    if (this.mode === 'device' && this.renderMode === 'image' && !asset) {
      throw new Error(`真机图片模式下缺少卡片 PNG：${params.stimulusId}.png`);
    }

    const msg: MessageSummary = {
      request_id: requestId,
      session_id: params.sessionId,
      trial_index: params.trialIndex,
      trial_id: params.trialId,
      is_test: params.isTest,
      strategy: params.strategy,
      value_tier: params.valueTier,
      stimulus_id: params.stimulusId,
      render_mode: effectiveRender,
      card_width_px: this.cardWidthPx,
      duration_ms: DISPLAY_DURATION_MS,
      display_mode: DISPLAY_MODE,
      status: 'pending',
      device_id: this.adapter.getStatus().device_id ?? null,
      glasses_clock_id: null,
      server_run_id: this.serverRunId,
      created_mono_ms: nowMono,
      created_wall_utc: wallUtc,
      sent_mono_ms: null,
      cue_started_device_ms: null,
      drawn_device_ms: null,
      dismissed_device_ms: null,
      glasses_display_duration_ms: null,
      hide_confirmed_mono_ms: null,
      hide_reason: null,
      error_code: null,
      error_message: null,
    };

    // Persist intent BEFORE calling adapter (no-replay guarantee)
    this.db
      .prepare(
        `INSERT INTO messages (
          request_id, session_id, trial_index, trial_id, is_test, strategy, value_tier,
          stimulus_id, render_mode, card_width_px, duration_ms, display_mode, status,
          device_id, server_run_id, created_mono_ms, created_wall_utc
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        msg.request_id,
        msg.session_id,
        msg.trial_index,
        msg.trial_id,
        msg.is_test ? 1 : 0,
        msg.strategy,
        msg.value_tier,
        msg.stimulus_id,
        msg.render_mode,
        msg.card_width_px,
        msg.duration_ms,
        msg.display_mode,
        msg.status,
        msg.device_id,
        msg.server_run_id,
        msg.created_mono_ms,
        msg.created_wall_utc,
      );
    this.messages.set(requestId, msg);
    this.activeShowingRequestId = requestId;

    if (!params.isTest && this.sessions.has(params.sessionId)) {
      this.appendEvent(
        params.sessionId,
        'notification_dispatched',
        { request_id: requestId, strategy: params.strategy, stimulus_id: params.stimulusId, render_mode: effectiveRender },
        { trialIndex: params.trialIndex, trialId: params.trialId },
      );
    }

    const sess = this.sessions.get(params.sessionId);
    const req: GlassesRequest = {
      request_id: requestId,
      ...(msg.device_id ? { device_id: msg.device_id } : {}),
      session_id: params.sessionId,
      participant_id: sess?.participant_id ?? 'TEST',
      stage_id: params.isTest ? 'prep_test' : `trial_${params.trialIndex}_${params.strategy}`,
      message_id: params.stimulusId,
      text: params.fallbackText,
      duration_ms: DISPLAY_DURATION_MS,
      display_mode: DISPLAY_MODE,
    };

    try {
      let receipt: GlassesReceipt;
      const sendOpts = { deadline: Date.now() + SEND_TIMEOUT_MS };
      if (effectiveRender === 'image' && asset && this.adapter.sendImage) {
        receipt = await this.adapter.sendImage(req, asset, this.cardWidthPx, sendOpts);
      } else {
        receipt = await this.adapter.send(req, sendOpts);
      }
      msg.sent_mono_ms = this.clock.mono();
      msg.device_id = receipt.device_id ?? msg.device_id;
      msg.status = receipt.status === 'accepted' ? 'showing' : receipt.status === 'unacknowledged' ? 'unknown' : 'failed';
      if (receipt.status !== 'accepted') {
        msg.error_code = receipt.status;
        msg.error_message = receipt.error ?? '设备拒收';
        if (this.activeShowingRequestId === requestId) this.activeShowingRequestId = null;
      }
    } catch (err) {
      msg.sent_mono_ms = this.clock.mono();
      const delivery = sendErrorDelivery(err);
      msg.status = err instanceof PreSendError || delivery === 'not_sent' ? 'failed' : 'unknown';
      msg.error_code = err instanceof Error ? err.name : 'SEND_ERROR';
      msg.error_message = err instanceof Error ? err.message : String(err);
      if (this.activeShowingRequestId === requestId) this.activeShowingRequestId = null;
    }

    this.updateMessageRow(msg);
    if (!params.isTest && this.sessions.has(params.sessionId)) {
      this.notifyListeners(params.sessionId);
    }
    return msg;
  }

  private updateMessageRow(m: MessageSummary): void {
    this.db
      .prepare(
        `UPDATE messages SET
          status = ?, device_id = ?, glasses_clock_id = ?, sent_mono_ms = ?,
          cue_started_device_ms = ?, drawn_device_ms = ?, dismissed_device_ms = ?,
          glasses_display_duration_ms = ?, hide_confirmed_mono_ms = ?, hide_reason = ?,
          error_code = ?, error_message = ?
         WHERE request_id = ?`,
      )
      .run(
        m.status,
        m.device_id,
        m.glasses_clock_id,
        m.sent_mono_ms,
        m.cue_started_device_ms,
        m.drawn_device_ms,
        m.dismissed_device_ms,
        m.glasses_display_duration_ms,
        m.hide_confirmed_mono_ms,
        m.hide_reason,
        m.error_code,
        m.error_message,
        m.request_id,
      );
  }

  async dismissActiveGlasses(sessionId: string | null, reason = 'user_y_key', client?: ClientClockMeta | null): Promise<boolean> {
    const showing = this.getActiveShowingMessage();
    if (!showing) return false;
    if (!showing.is_test && sessionId !== null && showing.session_id !== sessionId) return false;

    showing.hide_reason = reason;
    this.updateMessageRow(showing);

    try {
      await this.adapter.confirm?.({
        request_id: showing.request_id,
        ...(showing.device_id ? { device_id: showing.device_id } : {}),
      });
    } catch {
      // ignore dismiss transport error; pollDevice will confirm
    }
    // In mock mode, immediately poll or mark hidden so Plan B unlocks immediately!
    await this.pollDevice();
    if (this.mode === 'mock' && showing.status !== 'hidden') {
      this.handleMessageHidden(showing, reason, this.clock.mono(), client);
    }
    return true;
  }

  private handleMessageHidden(
    msg: MessageSummary,
    hideReason: string,
    serverMono: number,
    client?: ClientClockMeta | null,
  ): void {
    if (msg.status === 'hidden') return;
    msg.status = 'hidden';
    msg.hide_confirmed_mono_ms = serverMono;
    msg.hide_reason = msg.hide_reason === 'user_y_key' ? 'user_y_key' : hideReason;
    if (msg.drawn_device_ms !== null && msg.dismissed_device_ms !== null) {
      msg.glasses_display_duration_ms = Math.max(0, Math.round(msg.dismissed_device_ms - msg.drawn_device_ms));
    } else if (this.mode === 'mock' && msg.sent_mono_ms !== null) {
      msg.glasses_display_duration_ms = Math.max(0, Math.round(serverMono - msg.sent_mono_ms));
    }
    this.updateMessageRow(msg);
    if (this.activeShowingRequestId === msg.request_id) this.activeShowingRequestId = null;

    if (!msg.is_test && this.sessions.has(msg.session_id)) {
      const s = this.sessions.get(msg.session_id)!;
      const trial = s.trials[msg.trial_index];
      if (trial && trial.trial_id === msg.trial_id && msg.strategy === 'ET2') {
        this.appendEvent(
          msg.session_id,
          'et2_card_hidden',
          { request_id: msg.request_id, hide_reason: msg.hide_reason },
          { trialIndex: msg.trial_index, trialId: msg.trial_id, client },
        );
        const trig: UnlockTrigger =
          msg.hide_reason === 'user_y_key' ? 'card_hidden_user_y' : 'card_hidden_auto_timeout';
        this.evaluatePlanBUnlock(msg.session_id, trig, client);
      } else {
        this.notifyListeners(msg.session_id);
      }
    }
  }

  async pollDevice(): Promise<void> {
    const events: GlassesEvent[] = [];
    try {
      await this.adapter.pollEvents?.((ev) => {
        events.push(ev);
      });
    } catch {
      return;
    }
    const nowMono = this.clock.mono();
    const wallUtc = new Date(this.clock.wall()).toISOString();
    for (const ev of events) {
      const exists = this.db.prepare('SELECT 1 FROM device_events WHERE event_id = ?').get(ev.event_id);
      if (exists) continue;
      this.db
        .prepare(
          `INSERT INTO device_events (
            event_id, request_id, device_id, kind, device_wall_ms, device_monotonic_ms,
            clock_id, received_run_id, received_mono_ms, received_wall_utc, raw_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          ev.event_id,
          ev.request_id,
          ev.device_id,
          ev.kind,
          ev.device_wall_ms,
          ev.device_monotonic_ms,
          ev.clock_id,
          this.serverRunId,
          nowMono,
          wallUtc,
          JSON.stringify(ev),
        );

      const msg = this.messages.get(ev.request_id);
      if (!msg) continue;
      msg.device_id = ev.device_id || msg.device_id;
      msg.glasses_clock_id = ev.clock_id || msg.glasses_clock_id;

      if (ev.kind === 'cue_started') {
        msg.cue_started_device_ms = ev.device_monotonic_ms;
      } else if (ev.kind === 'drawn') {
        msg.drawn_device_ms = msg.drawn_device_ms ?? ev.device_monotonic_ms;
        if (msg.status === 'pending') msg.status = 'showing';
      } else if (ev.kind === 'hidden' || ev.kind === 'confirmed') {
        msg.dismissed_device_ms = ev.device_monotonic_ms;
        const hr = (ev.hide_reason ?? '').toLowerCase();
        const reason =
          ev.kind === 'confirmed' || hr.includes('confirm') || hr.includes('user') ? 'user_y_key' : 'auto_timeout';
        this.handleMessageHidden(msg, reason, nowMono);
        continue;
      } else if (ev.kind === 'failed') {
        msg.status = 'failed';
        msg.error_code = 'device_failed';
        msg.error_message = ev.error ?? '设备上报失败';
        if (this.activeShowingRequestId === msg.request_id) this.activeShowingRequestId = null;
      }
      this.updateMessageRow(msg);
      if (!msg.is_test && this.sessions.has(msg.session_id)) {
        this.notifyListeners(msg.session_id);
      }
    }

    // In mock mode, auto-expire showing cards after DISPLAY_DURATION_MS so Plan B Scenario 3 works deterministically!
    if (this.mode === 'mock') {
      const showing = this.getActiveShowingMessage();
      if (showing && showing.sent_mono_ms !== null && nowMono - showing.sent_mono_ms >= showing.duration_ms) {
        this.handleMessageHidden(showing, 'auto_timeout', nowMono);
      }
    }
  }

  // ---------- Authoritative Server Tick (Called every 100ms while active) ----------
  async tick(): Promise<void> {
    const nowMono = this.clock.mono();

    // Auto-expire mock cards on tick as well
    if (this.mode === 'mock') {
      const showing = this.getActiveShowingMessage();
      if (showing && showing.sent_mono_ms !== null && nowMono - showing.sent_mono_ms >= showing.duration_ms) {
        this.handleMessageHidden(showing, 'auto_timeout', nowMono);
      }
    }

    for (const s of this.sessions.values()) {
      if (s.deleted) continue;
      const trial = s.trials[s.current_trial_index];
      if (!trial || trial.trial_start_server_ms === null) continue;
      const elapsed = nowMono - trial.trial_start_server_ms;
      const notif = NOTIFICATIONS_BY_ID.get(trial.planned.notification_id)!;

      if (s.phase === 'WALK_STAGE1') {
        if (trial.planned.strategy === 'ET0') {
          if (!trial.prewarmed_et0 && elapsed >= ET0_DISPATCH_MS - AUDIO_PREWARM_LEAD_MS) {
            trial.prewarmed_et0 = true;
            void this.adapter.warmAudioHal?.().catch(() => {});
          }
          if (!trial.et0_dispatched && elapsed >= ET0_DISPATCH_MS) {
            trial.et0_dispatched = true;
            void this.dispatchNotification({
              sessionId: s.session_id,
              trialIndex: trial.planned.trial_index,
              trialId: trial.trial_id,
              isTest: false,
              strategy: 'ET0',
              valueTier: trial.planned.value_tier,
              stimulusId: notif.id,
              fallbackText: notif.fallback_text,
            });
          }
        } else if (trial.planned.strategy === 'ET2') {
          if (!trial.prewarmed_et2 && elapsed >= STAGE1_END_MS - AUDIO_PREWARM_LEAD_MS) {
            trial.prewarmed_et2 = true;
            void this.adapter.warmAudioHal?.().catch(() => {});
          }
        }
        // Server fallback transition at STAGE1_END_MS + 150ms if phone event was slightly delayed
        if (elapsed >= STAGE1_END_MS + 150 && trial.stage1_end_server_ms === null) {
          this.markStage1Ended(s.session_id, null);
        }
      } else if (s.phase === 'STAGE_BOUNDARY') {
        if (trial.planned.strategy === 'ET2' && !trial.et2_dispatched && elapsed >= ET2_DISPATCH_MS) {
          trial.et2_dispatched = true;
          void this.dispatchNotification({
            sessionId: s.session_id,
            trialIndex: trial.planned.trial_index,
            trialId: trial.trial_id,
            isTest: false,
            strategy: 'ET2',
            valueTier: trial.planned.value_tier,
            stimulusId: notif.id,
            fallbackText: notif.fallback_text,
          });
        }
        // 18-second hide receipt anomaly detection (STRICTLY NO AUTO-UNLOCK!)
        if (
          trial.planned.strategy === 'ET2' &&
          trial.et2_dispatched &&
          trial.notif_dispatch_server_ms !== null &&
          !trial.et2_card_hidden_confirmed &&
          !trial.manual_override_approved &&
          !trial.hide_receipt_timeout_pending &&
          nowMono - trial.notif_dispatch_server_ms >= HIDE_RECEIPT_TIMEOUT_MS
        ) {
          this.appendEvent(
            s.session_id,
            'et2_hide_receipt_timeout',
            { request_id: trial.notification_request_id, elapsed_since_dispatch_ms: Math.round(nowMono - trial.notif_dispatch_server_ms) },
            { trialIndex: trial.planned.trial_index, trialId: trial.trial_id },
          );
        }
      }
    }
  }

  // ---------- Authoritative 2-Back Digit Scoring ----------
  getRawInputsForTrial(sessionId: string, trialId: string): KeyInputRecord[] {
    return this.db
      .prepare('SELECT * FROM raw_inputs WHERE session_id = ? AND trial_id = ? ORDER BY id ASC')
      .all(sessionId, trialId) as unknown as KeyInputRecord[];
  }

  scoreTrialDigits(sessionId: string, trial: TrialRuntimeState): DigitScoreRow[] {
    const seq = SEQUENCES_BY_ID.get(trial.planned.sequence_id)!;
    const inputs = this.getRawInputsForTrial(sessionId, trial.trial_id);
    const rows: DigitScoreRow[] = [];

    for (const stage of [1, 2] as const) {
      const block = stage === 1 ? seq.stage1 : seq.stage2;
      for (let pos = 1; pos <= DIGITS_PER_STAGE; pos += 1) {
        const digitVal = block.digits[pos - 1];
        const isTarget = block.targets.includes(pos);
        const seg = getAnalysisSegment(stage, pos);
        const repType = getRepeatType(block, pos);
        const scheduledRelMs =
          stage === 1
            ? STARTUP_LEAD_MS + (pos - 1) * DIGIT_INTERVAL_MS
            : STAGE2_LEAD_AFTER_N_MS + (pos - 1) * DIGIT_INTERVAL_MS;

        const onset = trial.digit_onsets.get(`${stage}:${pos}`) ?? null;
        if (!onset) {
          rows.push({
            stage,
            digit_pos: pos,
            analysis_segment: seg,
            digit_value: digitVal,
            is_target: isTarget,
            non_target_repeat_type: repType,
            scheduled_onset_rel_ms: scheduledRelMs,
            actual_onset_phone_ms: null,
            clock_source: null,
            client_page_id: null,
            responded_n: false,
            rt_ms: null,
            outcome: 'not_played_excluded',
            early_press_count: 0,
            duplicate_press_count: 0,
            key_repeat_count: 0,
            pre_judgement_press_count: 0,
            card_state_at_onset: 'not_shown',
          });
          continue;
        }

        const winStart = onset.actual_onset_phone_ms;
        const winEnd = winStart + RT_WINDOW_MAX_MS;

        // Check overlap with any keypad disconnect / audio interruption / pause window (same phone clock)
        const overlappedAnomaly = trial.disconnect_windows.some((w) => {
          if (w.start_phone_mono_ms === null) return false;
          const wEnd = w.end_phone_mono_ms ?? Number.POSITIVE_INFINITY;
          return w.start_phone_mono_ms < winEnd && wEnd > winStart;
        });

        // Priority 1: exact same-client phone monotonic clock (sub-ms precision)
        const hasSameClientN = inputs.some(
          (inp) =>
            inp.key === 'N' &&
            inp.edge === 'down' &&
            inp.clock_source === 'phone_audio_mono' &&
            inp.client_page_id === onset.client_page_id,
        );

        let effectiveClockSource: string = onset.clock_source;
        let matchingNDowns: { is_repeat: boolean; rel_ms: number }[];
        if (hasSameClientN) {
          matchingNDowns = inputs
            .filter(
              (inp) =>
                inp.key === 'N' &&
                inp.edge === 'down' &&
                inp.clock_source === 'phone_audio_mono' &&
                inp.client_page_id === onset.client_page_id &&
                inp.client_mono_ms >= winStart &&
                inp.client_mono_ms < winEnd,
            )
            .map((inp) => ({ is_repeat: Boolean(inp.is_repeat), rel_ms: inp.client_mono_ms - winStart }));
        } else {
          // Priority 2: cross-device mode (e.g. phone plays audio, PC receives Bluetooth keypad)
          // Strictly subtract within the SAME server_run_id monotonic clock and tag clock_source transparently!
          const hasCrossClientN = inputs.some(
            (inp) => inp.key === 'N' && inp.edge === 'down' && inp.server_run_id === onset.server_run_id,
          );
          if (hasCrossClientN) effectiveClockSource = 'server_mono_cross_client';
          const sStart = onset.server_received_mono_ms;
          const sEnd = sStart + RT_WINDOW_MAX_MS;
          matchingNDowns = inputs
            .filter(
              (inp) =>
                inp.key === 'N' &&
                inp.edge === 'down' &&
                inp.server_run_id === onset.server_run_id &&
                inp.server_mono_ms >= sStart &&
                inp.server_mono_ms < sEnd,
            )
            .map((inp) => ({ is_repeat: Boolean(inp.is_repeat), rel_ms: inp.server_mono_ms - sStart }));
        }

        let earlyPressCount = 0;
        let duplicatePressCount = 0;
        let keyRepeatCount = 0;
        let preJudgementCount = 0;
        let firstValidRt: number | null = null;

        for (const inp of matchingNDowns) {
          if (inp.is_repeat) {
            keyRepeatCount += 1;
            continue;
          }
          if (pos <= 2) {
            preJudgementCount += 1;
            continue;
          }
          const rel = inp.rel_ms;
          if (rel < RT_WINDOW_MIN_MS) {
            earlyPressCount += 1;
          } else if (firstValidRt === null) {
            firstValidRt = Math.round(rel);
          } else {
            duplicatePressCount += 1;
          }
        }

        let outcome: DigitOutcome;
        if (pos <= 2) {
          outcome = 'non_scored_1_2';
        } else if (overlappedAnomaly) {
          outcome = 'anomaly_excluded';
        } else if (isTarget) {
          outcome = firstValidRt !== null ? 'hit' : 'miss';
        } else {
          outcome = firstValidRt !== null ? 'fa' : 'cr';
        }

        rows.push({
          stage,
          digit_pos: pos,
          analysis_segment: seg,
          digit_value: digitVal,
          is_target: isTarget,
          non_target_repeat_type: repType,
          scheduled_onset_rel_ms: scheduledRelMs,
          actual_onset_phone_ms: Math.round(onset.actual_onset_phone_ms),
          clock_source: effectiveClockSource,
          client_page_id: onset.client_page_id,
          responded_n: firstValidRt !== null,
          rt_ms: firstValidRt,
          outcome,
          early_press_count: earlyPressCount,
          duplicate_press_count: duplicatePressCount,
          key_repeat_count: keyRepeatCount,
          pre_judgement_press_count: preJudgementCount,
          card_state_at_onset: onset.card_state_at_onset,
        });
      }
    }
    return rows;
  }

  getMessage(requestId: string | null): MessageSummary | null {
    return requestId ? (this.messages.get(requestId) ?? null) : null;
  }

  getAllSessionEvents(sessionId: string): Record<string, unknown>[] {
    return this.db.prepare('SELECT * FROM events WHERE session_id = ? ORDER BY seq ASC').all(sessionId) as Record<
      string,
      unknown
    >[];
  }

  getAllSessionMessages(sessionId: string): MessageSummary[] {
    return [...this.messages.values()].filter((m) => m.session_id === sessionId);
  }

  getAllSessionDeviceEvents(sessionId: string): Record<string, unknown>[] {
    const reqIds = new Set(this.getAllSessionMessages(sessionId).map((m) => m.request_id));
    if (reqIds.size === 0) return [];
    const rows = this.db.prepare('SELECT * FROM device_events ORDER BY received_mono_ms ASC').all() as Record<
      string,
      any
    >[];
    return rows.filter((r) => reqIds.has(r.request_id));
  }

  getAllSessionRawInputs(sessionId: string): KeyInputRecord[] {
    return this.db
      .prepare('SELECT * FROM raw_inputs WHERE session_id = ? ORDER BY id ASC')
      .all(sessionId) as unknown as KeyInputRecord[];
  }

  // Build safe client view (mobile vs admin — formal accuracy never leaked to mobile!)
  buildView(sessionId: string, role: 'mobile' | 'admin') {
    const s = this.requireSession(sessionId);
    const trial = s.trials[s.current_trial_index];
    const notif = NOTIFICATIONS_BY_ID.get(trial.planned.notification_id)!;
    const seq = SEQUENCES_BY_ID.get(trial.planned.sequence_id)!;
    const msg = this.getMessage(trial.notification_request_id);
    const nowMono = this.clock.mono();

    const showDisclosure = s.phase === 'EVAL_PART2' || role === 'admin';
    const practiceScores =
      s.phase === 'PRACTICE_FEEDBACK' && trial.planned.is_practice ? this.scoreTrialDigits(sessionId, trial) : null;

    return {
      experiment_id: EXPERIMENT_ID,
      material_version: s.material_version,
      server_run_id: this.serverRunId,
      mode: this.mode,
      session_id: s.session_id,
      participant_id: s.participant_id,
      phase: s.phase,
      current_trial_index: s.current_trial_index,
      total_formal_trials: 9,
      prep_checks: s.prep_checks,
      keypad_disconnected: s.keypad_disconnected,
      glasses: this.adapter.getStatus(),
      cards: this.getCardDisplayConfig(),
      active_card_showing: Boolean(this.getActiveShowingMessage()),
      trial: {
        trial_id: trial.trial_id,
        trial_index: trial.planned.trial_index,
        is_practice: trial.planned.is_practice,
        start_direction: trial.planned.start_direction,
        status: trial.status,
        attempt_number: trial.attempt_number,
        // Hide strategy & condition code from mobile until EVAL_PART2
        ...(showDisclosure
          ? {
              condition_code: trial.planned.condition_code,
              condition_cn: trial.planned.condition_cn,
              strategy: trial.planned.strategy,
              value_tier: trial.planned.value_tier,
              sequence_id: trial.planned.sequence_id,
              target_pattern: trial.planned.target_pattern,
            }
          : {}),
        context: notif.context,
        notification: showDisclosure
          ? {
              id: notif.id,
              title: notif.title,
              body_lines: notif.body_lines,
              card_url: this.getCardAsset(notif.id)?.url ?? null,
            }
          : null,
        q2_1: {
          prompt: notif.q2_1_prompt,
          options: notif.q2_1_options,
          ...(role === 'admin' ? { answer: notif.q2_1_answer } : {}),
        },
        sequence_digits: {
          stage1: seq.stage1.digits,
          stage2: seq.stage2.digits,
        },
        elapsed_since_start_ms:
          trial.trial_start_server_ms !== null ? Math.max(0, Math.round(nowMono - trial.trial_start_server_ms)) : null,
        stage1_ended: trial.stage1_end_server_ms !== null,
        ready_cue_ended: trial.ready_cue_ended_server_ms !== null,
        et2_card_hidden_confirmed: trial.et2_card_hidden_confirmed,
        hide_receipt_timeout_pending: trial.hide_receipt_timeout_pending,
        manual_override_approved: trial.manual_override_approved,
        n_unlocked: trial.n_unlocked,
        n_unlock_trigger: trial.n_unlock_trigger,
        n_key_currently_held: trial.n_key_currently_held,
        early_continue_press_count: trial.early_continue_press_count,
        message_status: msg?.status ?? null,
        message_hide_reason: msg?.hide_reason ?? null,
        anomalies_count: trial.anomalies.length,
        anomalies: trial.anomalies.slice(-5),
        eval_part1: trial.eval_part1,
        eval_part2: trial.eval_part2,
      },
      practice_feedback: practiceScores
        ? {
            stage1: {
              hits: practiceScores.filter((d) => d.stage === 1 && d.outcome === 'hit').length,
              misses: practiceScores.filter((d) => d.stage === 1 && d.outcome === 'miss').length,
              fas: practiceScores.filter((d) => d.stage === 1 && d.outcome === 'fa').length,
              crs: practiceScores.filter((d) => d.stage === 1 && d.outcome === 'cr').length,
            },
            stage2: {
              hits: practiceScores.filter((d) => d.stage === 2 && d.outcome === 'hit').length,
              misses: practiceScores.filter((d) => d.stage === 2 && d.outcome === 'miss').length,
              fas: practiceScores.filter((d) => d.stage === 2 && d.outcome === 'fa').length,
              crs: practiceScores.filter((d) => d.stage === 2 && d.outcome === 'cr').length,
            },
            digits: practiceScores,
          }
        : null,
      completed_trials_summary: s.trials.map((t) => ({
        trial_index: t.planned.trial_index,
        is_practice: t.planned.is_practice,
        status: t.status,
        condition_cn: role === 'admin' || t.eval_part2 ? t.planned.condition_cn : '已隐藏',
        strategy: role === 'admin' || t.eval_part2 ? t.planned.strategy : null,
        notification_id: role === 'admin' || t.eval_part2 ? t.planned.notification_id : null,
        anomalies_count: t.anomalies.length,
      })),
    };
  }

  async close(): Promise<void> {
    try {
      await this.adapter.close?.();
    } catch {
      // ignore
    }
    this.db.close();
  }
}
