import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { PreSendError, sendErrorDelivery } from '@a5/glasses/contracts.ts';
import type { GlassesEvent, GlassesReceipt, GlassesRequest } from '@a5/glasses/contracts.ts';
import {
  ALLOWED_PARTICIPANTS,
  AUDIO_PREWARM_LEAD_MS,
  CONTEXT_MIN_READ_MS,
  DEFAULT_ET0_DELAY_MS,
  DEFAULT_ET2_DELAY_MS,
  DEFAULT_MH_REVEAL_MS,
  DISPLAY_DURATION_MS,
  DISPLAY_MODE,
  EXHIBIT_STANDBY_PROMPT,
  EXHIBIT_SUBMITTED_PROMPT,
  EXPERIMENT_ID,
  MATERIAL_VERSION,
  MAX_ET0_DELAY_MS,
  MAX_ET2_DELAY_MS,
  MAX_MH_REVEAL_MS,
  MIN_ET0_DELAY_MS,
  MIN_ET2_DELAY_MS,
  MIN_MH_REVEAL_MS,
  NASA_TLX_ITEMS,
  NASA_TLX_TITLE,
  PARTICIPANT_DYNAMIC_META,
  Q1_INTERFERENCE,
  Q2_AWARENESS,
  Q3_ACCEPTABILITY,
  Q4_PREFERRED_STRATEGIES,
  STIMULUS_BY_ID,
  buildDynamicPlan,
  buildRoleCard,
  computeNasaTlxWorkloadMean,
  evaluateEnteredCode,
  materialHash,
  runCollisionAudit,
  strategyDisclosureText,
  type AwarenessCode,
  type BehaviorMarkerKind,
  type CodeAccuracyEvaluation,
  type DynamicStimulus,
  type ExhibitGroup,
  type LoadCondition,
  type NasaTlxItemSpec,
  type NumberRuleMode,
  type ParticipantId,
  type PlannedTrial,
  type SideCode,
  type StrategyCode,
  type TrialExhibitSpec,
} from './content.ts';
import {
  DEFAULT_CARD_WIDTH_PX,
  FIGMA_CARD_BASE_WIDTH_PX,
  MAX_CARD_WIDTH_PX,
  MH_CARDS_DIR,
  MIN_CARD_WIDTH_PX,
  ML_CARDS_DIR,
  loadUnifiedCardCatalog,
  normalizeCardWidthPx,
  scaleFromWidthPx,
  type CardAssetLoadResult,
  type CardImageAsset,
} from './card-assets.ts';
import {
  EXHIBITS_DIR,
  loadExhibitAssetCatalog,
  type ExhibitAssetCatalog,
  type ExhibitImageAsset,
} from './exhibit-assets.ts';
import type { Stage3GlassesAdapter, SyncAllCardsResult } from './image-glasses.ts';

export interface Clock {
  wall(): number;
  mono(): number;
}
export const systemClock: Clock = { wall: () => Date.now(), mono: () => performance.now() };

export const SEND_TIMEOUT_MS = 7000;
export const DEVICE_HIDE_GRACE_MS = 5000;
export const CLIENT_ONLINE_WINDOW_MS = 8000;

export type SessionPhase =
  | 'INTRO'
  | 'TRIAL_CONTEXT'
  | 'WALK_STAGE1'
  | 'EXHIBIT_OPEN'
  | 'WALK_STAGE2'
  | 'EVAL_PART1'
  | 'EVAL_PART2'
  | 'NASA_TLX'
  | 'COMPLETED';

export interface ClientTiming {
  page_id: string;
  mono_ms: number;
  wall_ms: number;
}

export interface ExhibitSplitTimingInput {
  page_id: string;
  t_open_mono: number | null;
  t_first_painting_mono: number | null;
  t_final_painting_mono: number | null;
  painting_change_count: number;
  t_first_digit_mono: number | null;
  t_last_digit_mono: number | null;
  t_submit_mono: number | null;
  backspace_count: number;
  clear_count: number;
  keystrokes: { key: string; rel_ms: number }[];
}

export interface StoredEvent {
  id: number;
  session_id: string;
  seq: number;
  event_id: string;
  kind: string;
  trial_index: number | null;
  client_page_id: string | null;
  client_mono_ms: number | null;
  client_wall_ms: number | null;
  server_run_id: string;
  server_mono_ms: number;
  server_elapsed_ms: number;
  server_wall_utc: string;
  data: Record<string, unknown>;
}

export interface MessageRecord {
  request_id: string;
  session_id: string;
  trial_index: number;
  is_test: boolean;
  condition_code: string;
  strategy: string;
  stimulus_id: string;
  text: string;
  duration_ms: number;
  display_mode: string;
  device_id: string | null;
  server_run_id: string;
  virtual_arrival_mono: number | null;
  boundary_received_mono: number | null;
  created_wall_utc: string;
  created_mono_ms: number;
}

export interface MessageLogEntry {
  id: number;
  request_id: string;
  kind: string;
  server_run_id: string;
  server_mono_ms: number;
  server_wall_utc: string;
  data: Record<string, unknown>;
}

export interface StoredDeviceEvent {
  event_id: string;
  request_id: string;
  device_id: string;
  kind: GlassesEvent['kind'];
  device_wall_ms: number;
  device_monotonic_ms: number;
  clock_id: string;
  server_run_id: string;
  server_received_mono: number;
  server_received_wall: string;
  raw: GlassesEvent;
}

export interface MessageStatusSummary {
  record: MessageRecord;
  delivery_status: string;
  source: 'mock' | 'device' | null;
  error: string | null;
  showing: boolean;
  dismissed: boolean;
  dismiss_status: string | null;
  send_called_mono: number | null;
  send_called_run_id: string | null;
  drawn_event: StoredDeviceEvent | null;
  cue_event: StoredDeviceEvent | null;
  confirmed_event: StoredDeviceEvent | null;
  hidden_event: StoredDeviceEvent | null;
  failed_event: StoredDeviceEvent | null;
  logs: MessageLogEntry[];
  device_events: StoredDeviceEvent[];
}

export interface ExhibitSubmission extends CodeAccuracyEvaluation {
  painting_choice_side: SideCode;
  painting_correct: boolean;
  both_exact_correct: boolean;
  painting_select_browser_ms: number | null;
  painting_to_first_digit_browser_ms: number | null;
  digit_entry_browser_ms: number | null;
  digit_typing_span_browser_ms: number | null;
  exhibit_total_browser_ms: number | null;
  painting_change_count: number;
  backspace_count: number;
  clear_count: number;
  keystrokes: { key: string; rel_ms: number }[];
  submitted_server_ms: number;
  submitted_mono: number;
  submitted_run_id: string;
}

export interface BehaviorMarkerRecord {
  event_id: string;
  kind: BehaviorMarkerKind;
  phase: string;
  note: string;
  server_elapsed_ms: number;
  server_wall_utc: string;
}

export interface EvalPart1Record {
  q1_interference: number;
  q2_awareness: AwarenessCode;
  q2_1_shown: boolean;
  q2_1_choice: string | null;
  q2_1_correct: boolean | null;
  q2_1_status: 'correct' | 'wrong' | 'not_applicable';
  overall_info_acquired: boolean;
  submitted_server_ms: number;
}

export interface EvalPart2Record {
  q3_acceptability: number;
  q4_preferred_strategy: StrategyCode;
  submitted_server_ms: number;
}

export interface TrialState {
  plan: PlannedTrial;
  context_started_server_ms: number | null;
  code_reveal_started_wall_ms: number | null;
  code_reveal_expires_wall_ms: number | null;
  code_reveal_started_mono: number | null;
  code_reveal_started_run_id: string | null;
  departure_server_ms: number | null;
  departure_mono: number | null;
  departure_run_id: string | null;
  et0_cancelled: boolean;
  stage1_crossing_server_ms: number | null;
  stage1_crossing_mono: number | null;
  stage1_crossing_run_id: string | null;
  exhibit_opened_server_ms: number | null;
  exhibit_opened_mono: number | null;
  exhibit_opened_run_id: string | null;
  exhibit_submission: ExhibitSubmission | null;
  et2_cancelled: boolean;
  arrival_end_server_ms: number | null;
  arrival_end_mono: number | null;
  arrival_end_run_id: string | null;
  eval_part1_started_mono: number | null;
  eval_part1_started_run_id: string | null;
  eval_part1: EvalPart1Record | null;
  eval_part2: EvalPart2Record | null;
  behavior_markers: BehaviorMarkerRecord[];
  dismiss_events: {
    event_id: string;
    key: string;
    client_page_id: string | null;
    client_mono_ms: number | null;
    server_elapsed_ms: number;
  }[];
  ignored_n_key_count: number;
  crossed_into_exhibit: boolean;
  crossed_into_eval: boolean;
  anomalies: string[];
}

export interface SessionSnapshot {
  material_version: string;
  material_hash: string;
  experiment_id: string;
  participant_id: ParticipantId;
  load_condition: LoadCondition;
  exhibit_group: ExhibitGroup;
  recommended_exhibit_group: ExhibitGroup;
  mh_reveal_ms: number;
  mh_rule_mode: NumberRuleMode;
  display_duration_ms: number;
  display_mode: typeof DISPLAY_MODE;
  et0_delay_ms: number;
  et2_delay_ms: number;
  render_mode: 'image' | 'text';
  card_width_px: number;
  card_scale: number;
  card_assets: Record<string, { sha256: string; source_width: number; source_height: number }>;
  plan: PlannedTrial[];
  stimuli: Record<string, DynamicStimulus>;
  exhibits: Record<string, TrialExhibitSpec>;
}

export interface DerivedSession {
  session_id: string;
  participant_id: ParticipantId;
  load_condition: LoadCondition;
  exhibit_group: ExhibitGroup;
  mh_reveal_ms: number;
  mh_rule_mode: NumberRuleMode;
  created_at_wall: string;
  created_at_mono: number;
  created_run_id: string;
  et0_delay_ms: number;
  et2_delay_ms: number;
  deleted: boolean;
  phase: SessionPhase;
  current_trial_index: number;
  snapshot: SessionSnapshot;
  trials: TrialState[];
  nasa_tlx: {
    scores: Record<NasaTlxItemSpec['key'], number>;
    workload_mean: number;
    submitted_server_ms: number;
  } | null;
  completed_at_wall: string | null;
}

export interface PendingTimerInfo {
  session_id: string;
  trial_index: number;
  kind: 'ET0' | 'ET2';
  delay_ms: number;
  scheduled_at_wall_ms: number;
  fire_at_wall_ms: number;
  remaining_ms: number;
}

export interface ClientPresence {
  role: 'exhibit' | 'mobile' | 'admin';
  page_id: string;
  last_seen_wall_ms: number;
  online: boolean;
  cached_exhibits: number;
  total_exhibits: number;
  ready_groups: ExhibitGroup[];
  view_mode: string | null;
  screen: string | null;
}

export interface KeypadTelemetry {
  last_y_wall_iso: string | null;
  last_y_action: 'dismissed' | 'idle_test' | 'failed' | null;
  last_y_status: string | null;
  last_y_round_trip_ms: number | null;
  last_y_request_id: string | null;
  total_y_count: number;
  last_n_wall_iso: string | null;
  total_n_ignored_count: number;
}

export interface Stage3DynamicStoreOptions {
  renderMode?: 'image' | 'text';
  cardWidthPx?: number;
  mlCardsDir?: string;
  mhCardsDir?: string;
  exhibitsDir?: string;
  et0DelayMs?: number;
  et2DelayMs?: number;
  mhRevealMs?: number;
  mhRuleMode?: NumberRuleMode;
}

interface PendingTimerHandle {
  session_id: string;
  trial_index: number;
  kind: 'ET0' | 'ET2';
  delay_ms: number;
  scheduled_at_wall_ms: number;
  fire_at_wall_ms: number;
  timers: NodeJS.Timeout[];
}

function safeBrowserDiff(start: number | null, end: number | null): number | null {
  if (start === null || end === null || !Number.isFinite(start) || !Number.isFinite(end)) return null;
  const d = Math.round(end - start);
  return d >= 0 ? d : null;
}

export class Stage3DynamicStore {
  readonly db: DatabaseSync;
  readonly adapter: Stage3GlassesAdapter;
  readonly mode: 'mock' | 'device';
  readonly renderMode: 'image' | 'text';
  readonly mlCardsDir: string;
  readonly mhCardsDir: string;
  readonly exhibitsDir: string;
  readonly serverRunId: string;
  private cardLoadResult: CardAssetLoadResult;
  private exhibitCatalog: ExhibitAssetCatalog;
  private cardWidthPx: number;
  private et0DelayMs: number;
  private et2DelayMs: number;
  private mhRevealMs: number;
  private mhRuleMode: NumberRuleMode;
  private readonly clock: Clock;
  private readonly pendingOps = new Set<Promise<unknown>>();
  private readonly et0Handles = new Map<string, PendingTimerHandle>();
  private readonly et2Handles = new Map<string, PendingTimerHandle>();
  private readonly clientPresence = new Map<'exhibit' | 'mobile' | 'admin', Omit<ClientPresence, 'online'>>();
  private readonly keypad: KeypadTelemetry = {
    last_y_wall_iso: null,
    last_y_action: null,
    last_y_status: null,
    last_y_round_trip_ms: null,
    last_y_request_id: null,
    total_y_count: 0,
    last_n_wall_iso: null,
    total_n_ignored_count: 0,
  };
  private pollingPromise?: Promise<void>;
  private closed = false;

  constructor(
    dbPath: string,
    adapter: Stage3GlassesAdapter,
    mode: 'mock' | 'device',
    clock: Clock = systemClock,
    options: Stage3DynamicStoreOptions = {},
  ) {
    this.adapter = adapter;
    this.mode = mode;
    this.clock = clock;
    this.mlCardsDir = options.mlCardsDir ?? ML_CARDS_DIR;
    this.mhCardsDir = options.mhCardsDir ?? MH_CARDS_DIR;
    this.exhibitsDir = options.exhibitsDir ?? EXHIBITS_DIR;
    this.cardLoadResult = loadUnifiedCardCatalog(this.mlCardsDir, this.mhCardsDir);
    this.exhibitCatalog = loadExhibitAssetCatalog(this.exhibitsDir);
    this.renderMode = options.renderMode ?? (mode === 'device' ? (adapter.sendImage ? 'image' : 'text') : 'image');
    this.cardWidthPx = normalizeCardWidthPx(options.cardWidthPx ?? DEFAULT_CARD_WIDTH_PX);
    this.et0DelayMs = this.clamp(options.et0DelayMs, DEFAULT_ET0_DELAY_MS, MIN_ET0_DELAY_MS, MAX_ET0_DELAY_MS);
    this.et2DelayMs = this.clamp(options.et2DelayMs, DEFAULT_ET2_DELAY_MS, MIN_ET2_DELAY_MS, MAX_ET2_DELAY_MS);
    this.mhRevealMs = this.clamp(options.mhRevealMs, DEFAULT_MH_REVEAL_MS, MIN_MH_REVEAL_MS, MAX_MH_REVEAL_MS);
    this.mhRuleMode = options.mhRuleMode === 'forward' ? 'forward' : 'backward';
    this.serverRunId = randomUUID().slice(0, 12);
    this.db = new DatabaseSync(dbPath);

    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=FULL;
      PRAGMA foreign_keys=ON;

      CREATE TABLE IF NOT EXISTS dyn_sessions (
        session_id TEXT PRIMARY KEY,
        participant_id TEXT NOT NULL,
        load_condition TEXT NOT NULL,
        exhibit_group TEXT NOT NULL,
        material_version TEXT NOT NULL,
        material_hash TEXT NOT NULL,
        et0_delay_ms INTEGER NOT NULL,
        et2_delay_ms INTEGER NOT NULL,
        created_at_wall TEXT NOT NULL,
        created_at_mono REAL NOT NULL,
        server_run_id TEXT NOT NULL,
        snapshot_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS dyn_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL REFERENCES dyn_sessions(session_id),
        seq INTEGER NOT NULL,
        event_id TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL,
        trial_index INTEGER,
        client_page_id TEXT,
        client_mono_ms REAL,
        client_wall_ms REAL,
        server_run_id TEXT NOT NULL,
        server_mono_ms REAL NOT NULL,
        server_elapsed_ms REAL NOT NULL,
        server_wall_utc TEXT NOT NULL,
        data_json TEXT NOT NULL,
        UNIQUE(session_id, seq)
      );

      CREATE TABLE IF NOT EXISTS dyn_messages (
        request_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        trial_index INTEGER NOT NULL,
        is_test INTEGER NOT NULL DEFAULT 0,
        condition_code TEXT NOT NULL,
        strategy TEXT NOT NULL,
        stimulus_id TEXT NOT NULL,
        text TEXT NOT NULL,
        duration_ms INTEGER NOT NULL,
        display_mode TEXT NOT NULL,
        device_id TEXT,
        server_run_id TEXT NOT NULL,
        virtual_arrival_mono REAL,
        boundary_received_mono REAL,
        created_wall_utc TEXT NOT NULL,
        created_mono_ms REAL NOT NULL
      );

      CREATE TABLE IF NOT EXISTS dyn_message_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_id TEXT NOT NULL REFERENCES dyn_messages(request_id),
        kind TEXT NOT NULL,
        server_run_id TEXT NOT NULL,
        server_mono_ms REAL NOT NULL,
        server_wall_utc TEXT NOT NULL,
        data_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS dyn_device_events (
        event_id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL,
        device_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        device_wall_ms REAL NOT NULL,
        device_monotonic_ms REAL NOT NULL,
        clock_id TEXT NOT NULL,
        server_run_id TEXT NOT NULL,
        server_received_mono REAL NOT NULL,
        server_received_wall TEXT NOT NULL,
        raw_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS dyn_session_flags (
        session_id TEXT PRIMARY KEY REFERENCES dyn_sessions(session_id),
        deleted INTEGER NOT NULL DEFAULT 0,
        deleted_at_wall TEXT
      );

      CREATE TRIGGER IF NOT EXISTS dyn_events_no_update BEFORE UPDATE ON dyn_events
      BEGIN SELECT RAISE(ABORT, 'dyn_events is append-only'); END;
      CREATE TRIGGER IF NOT EXISTS dyn_events_no_delete BEFORE DELETE ON dyn_events
      BEGIN SELECT RAISE(ABORT, 'dyn_events is append-only'); END;
      CREATE TRIGGER IF NOT EXISTS dyn_message_log_no_update BEFORE UPDATE ON dyn_message_log
      BEGIN SELECT RAISE(ABORT, 'dyn_message_log is append-only'); END;
      CREATE TRIGGER IF NOT EXISTS dyn_message_log_no_delete BEFORE DELETE ON dyn_message_log
      BEGIN SELECT RAISE(ABORT, 'dyn_message_log is append-only'); END;
      CREATE TRIGGER IF NOT EXISTS dyn_device_events_no_update BEFORE UPDATE ON dyn_device_events
      BEGIN SELECT RAISE(ABORT, 'dyn_device_events is append-only'); END;
      CREATE TRIGGER IF NOT EXISTS dyn_device_events_no_delete BEFORE DELETE ON dyn_device_events
      BEGIN SELECT RAISE(ABORT, 'dyn_device_events is append-only'); END;
    `);

    const orphaned = this.db
      .prepare(
        `SELECT m.request_id FROM dyn_messages m
         WHERE m.server_run_id != ?
           AND NOT EXISTS (
             SELECT 1 FROM dyn_message_log l
             WHERE l.request_id = m.request_id
               AND l.kind IN ('accepted', 'failed', 'not_sent', 'unacknowledged', 'unknown')
           )`,
      )
      .all(this.serverRunId) as { request_id: string }[];
    for (const row of orphaned) {
      this.appendMessageLog(row.request_id, 'unknown', { reason: 'server_restarted_before_receipt' });
    }
  }

  private clamp(raw: unknown, fallback: number, min: number, max: number): number {
    const n = Math.round(Number(raw));
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }

  get cardAssets(): Map<string, CardImageAsset> {
    return this.cardLoadResult.assets;
  }

  get exhibits(): ExhibitAssetCatalog {
    return this.exhibitCatalog;
  }

  get defaultEt0DelayMs(): number {
    return this.et0DelayMs;
  }

  get defaultEt2DelayMs(): number {
    return this.et2DelayMs;
  }

  get defaultMhRevealMs(): number {
    return this.mhRevealMs;
  }

  get defaultMhRuleMode(): NumberRuleMode {
    return this.mhRuleMode;
  }

  setEt0DelayMs(raw: unknown): number {
    this.et0DelayMs = this.clamp(raw, DEFAULT_ET0_DELAY_MS, MIN_ET0_DELAY_MS, MAX_ET0_DELAY_MS);
    return this.et0DelayMs;
  }

  setEt2DelayMs(raw: unknown): number {
    this.et2DelayMs = this.clamp(raw, DEFAULT_ET2_DELAY_MS, MIN_ET2_DELAY_MS, MAX_ET2_DELAY_MS);
    return this.et2DelayMs;
  }

  setMhConfig(input: { mh_reveal_ms?: unknown; mh_rule_mode?: unknown }) {
    if (input.mh_reveal_ms !== undefined) {
      this.mhRevealMs = this.clamp(input.mh_reveal_ms, DEFAULT_MH_REVEAL_MS, MIN_MH_REVEAL_MS, MAX_MH_REVEAL_MS);
    }
    if (input.mh_rule_mode === 'forward' || input.mh_rule_mode === 'backward') {
      this.mhRuleMode = input.mh_rule_mode;
    }
    return { mh_reveal_ms: this.mhRevealMs, mh_rule_mode: this.mhRuleMode };
  }

  reloadAssets() {
    this.cardLoadResult = loadUnifiedCardCatalog(this.mlCardsDir, this.mhCardsDir);
    this.exhibitCatalog = loadExhibitAssetCatalog(this.exhibitsDir);
    return {
      cards: this.getCardDisplayConfig(),
      exhibits: this.getExhibitStatusSummary(),
    };
  }

  nowWallMs(): number {
    return this.clock.wall();
  }

  nowWallIso(): string {
    return new Date(this.clock.wall()).toISOString();
  }

  nowMono(): number {
    return this.clock.mono();
  }

  private track(p: Promise<unknown>): void {
    this.pendingOps.add(p);
    p.finally(() => this.pendingOps.delete(p));
  }

  async flushPending(): Promise<void> {
    while (this.pendingOps.size > 0) {
      await Promise.allSettled([...this.pendingOps]);
    }
  }

  private clearTimerHandle(map: Map<string, PendingTimerHandle>, key: string): boolean {
    const handle = map.get(key);
    if (!handle) return false;
    for (const t of handle.timers) clearTimeout(t);
    map.delete(key);
    return true;
  }

  private clearEt0Handle(key: string): boolean {
    return this.clearTimerHandle(this.et0Handles, key);
  }

  private clearEt2Handle(key: string): boolean {
    return this.clearTimerHandle(this.et2Handles, key);
  }

  private clearSessionTimers(sessionId: string): void {
    const prefix = `${sessionId}:`;
    for (const key of [...this.et0Handles.keys()]) {
      if (key.startsWith(prefix)) this.clearEt0Handle(key);
    }
    for (const key of [...this.et2Handles.keys()]) {
      if (key.startsWith(prefix)) this.clearEt2Handle(key);
    }
  }

  private readTimerInfo(
    map: Map<string, PendingTimerHandle>,
    sessionId: string,
    trialIndex?: number,
  ): PendingTimerInfo | null {
    const nowWall = this.nowWallMs();
    for (const handle of map.values()) {
      if (handle.session_id !== sessionId) continue;
      if (trialIndex !== undefined && handle.trial_index !== trialIndex) continue;
      return {
        session_id: handle.session_id,
        trial_index: handle.trial_index,
        kind: handle.kind,
        delay_ms: handle.delay_ms,
        scheduled_at_wall_ms: handle.scheduled_at_wall_ms,
        fire_at_wall_ms: handle.fire_at_wall_ms,
        remaining_ms: Math.max(0, handle.fire_at_wall_ms - nowWall),
      };
    }
    return null;
  }

  getPendingEt0Timer(sessionId: string, trialIndex?: number): PendingTimerInfo | null {
    return this.readTimerInfo(this.et0Handles, sessionId, trialIndex);
  }

  getPendingEt2Timer(sessionId: string, trialIndex?: number): PendingTimerInfo | null {
    return this.readTimerInfo(this.et2Handles, sessionId, trialIndex);
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const key of [...this.et0Handles.keys()]) this.clearEt0Handle(key);
    for (const key of [...this.et2Handles.keys()]) this.clearEt2Handle(key);
    await this.flushPending();
    await this.adapter.close?.();
    this.db.close();
  }

  // ---------- Client Heartbeat & Telemetry ----------

  reportClientHeartbeat(input: {
    role: 'exhibit' | 'mobile' | 'admin';
    page_id: string;
    cached_exhibits?: number;
    total_exhibits?: number;
    ready_groups?: string[];
    view_mode?: string;
    screen?: string;
  }): ClientPresence {
    const nowWall = this.nowWallMs();
    const groups = Array.isArray(input.ready_groups)
      ? input.ready_groups.filter((g): g is ExhibitGroup => g === 'X' || g === 'Y')
      : [];
    const rec: Omit<ClientPresence, 'online'> = {
      role: input.role,
      page_id: String(input.page_id || 'unknown').slice(0, 80),
      last_seen_wall_ms: nowWall,
      cached_exhibits: Math.max(0, Math.round(Number(input.cached_exhibits ?? 0)) || 0),
      total_exhibits: Math.max(0, Math.round(Number(input.total_exhibits ?? 0)) || 0),
      ready_groups: groups,
      view_mode: input.view_mode ? String(input.view_mode).slice(0, 40) : null,
      screen: input.screen ? String(input.screen).slice(0, 40) : null,
    };
    this.clientPresence.set(input.role, rec);
    return { ...rec, online: true };
  }

  getClientsStatus(): Record<'exhibit' | 'mobile' | 'admin', ClientPresence | null> {
    const nowWall = this.nowWallMs();
    const build = (role: 'exhibit' | 'mobile' | 'admin'): ClientPresence | null => {
      const rec = this.clientPresence.get(role);
      if (!rec) return null;
      return { ...rec, online: nowWall - rec.last_seen_wall_ms <= CLIENT_ONLINE_WINDOW_MS };
    };
    return { exhibit: build('exhibit'), mobile: build('mobile'), admin: build('admin') };
  }

  getKeypadTelemetry(): KeypadTelemetry {
    return { ...this.keypad };
  }

  getExhibitAssetByKey(key: string): ExhibitImageAsset | null {
    return this.exhibitCatalog.byKey.get(key) ?? null;
  }

  getExhibitManifest() {
    return {
      directory: this.exhibitCatalog.directory,
      group_status: this.exhibitCatalog.group_status,
      items: [...this.exhibitCatalog.byKey.values()].map((a) => ({
        key: a.key,
        exhibit_id: a.exhibit_id,
        role: a.role,
        url: a.url,
        sha256: a.sha256,
        bytes: a.bytes,
      })),
    };
  }

  getExhibitStatusSummary() {
    return {
      directory: this.exhibitCatalog.directory,
      group_status: this.exhibitCatalog.group_status,
    };
  }

  // ---------- Card Display & Device Helpers ----------

  private appendMessageLog(requestId: string, kind: string, data: Record<string, unknown>): void {
    this.db
      .prepare(
        `INSERT INTO dyn_message_log(request_id, kind, server_run_id, server_mono_ms, server_wall_utc, data_json)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(requestId, kind, this.serverRunId, this.nowMono(), this.nowWallIso(), JSON.stringify(data));
  }

  getMessageLogs(requestId: string): MessageLogEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM dyn_message_log WHERE request_id=? ORDER BY id ASC')
      .all(requestId) as any[];
    return rows.map((r) => ({
      id: r.id,
      request_id: r.request_id,
      kind: r.kind,
      server_run_id: r.server_run_id,
      server_mono_ms: r.server_mono_ms,
      server_wall_utc: r.server_wall_utc,
      data: JSON.parse(r.data_json),
    }));
  }

  getDeviceEventsForRequest(requestId: string): StoredDeviceEvent[] {
    const rows = this.db
      .prepare('SELECT * FROM dyn_device_events WHERE request_id=? ORDER BY rowid ASC')
      .all(requestId) as any[];
    return rows.map((r) => ({
      event_id: r.event_id,
      request_id: r.request_id,
      device_id: r.device_id,
      kind: r.kind,
      device_wall_ms: r.device_wall_ms,
      device_monotonic_ms: r.device_monotonic_ms,
      clock_id: r.clock_id,
      server_run_id: r.server_run_id,
      server_received_mono: r.server_received_mono,
      server_received_wall: r.server_received_wall,
      raw: JSON.parse(r.raw_json),
    }));
  }

  private extractDeliveryStatus(logs: MessageLogEntry[], devEvents: StoredDeviceEvent[]): string {
    if (devEvents.some((e) => e.kind === 'failed')) return 'failed';
    if (devEvents.some((e) => e.kind === 'drawn' || e.kind === 'hidden' || e.kind === 'confirmed')) return 'accepted';
    for (let i = logs.length - 1; i >= 0; i -= 1) {
      const k = logs[i].kind;
      if (k === 'accepted' || k === 'failed' || k === 'not_sent' || k === 'unacknowledged' || k === 'unknown') {
        return k;
      }
    }
    if (logs.some((l) => l.kind === 'send_called')) return 'sending';
    return 'pending';
  }

  private summarizeMessage(rec: MessageRecord): MessageStatusSummary {
    const logs = this.getMessageLogs(rec.request_id);
    const devEvents = this.getDeviceEventsForRequest(rec.request_id);
    const drawn = devEvents.find((e) => e.kind === 'drawn') ?? null;
    const cue = devEvents.find((e) => e.kind === 'cue_started') ?? null;
    const confirmed = devEvents.find((e) => e.kind === 'confirmed') ?? null;
    const hidden = devEvents.find((e) => e.kind === 'hidden') ?? null;
    const failed = devEvents.find((e) => e.kind === 'failed') ?? null;
    const delivery = this.extractDeliveryStatus(logs, devEvents);
    const sendCalledLog = logs.find((l) => l.kind === 'send_called') ?? null;
    const receiptLog =
      [...logs].reverse().find((l) => ['accepted', 'failed', 'not_sent', 'unacknowledged', 'unknown'].includes(l.kind)) ??
      null;
    const dismissLog =
      [...logs]
        .reverse()
        .find((l) =>
          [
            'dismiss_confirm_accepted',
            'dismiss_confirm_failed',
            'dismiss_after_hidden',
            'dismiss_confirm_requested',
          ].includes(l.kind),
        ) ?? null;

    const source = (receiptLog?.data?.source ?? sendCalledLog?.data?.source ?? null) as 'mock' | 'device' | null;
    const dismissed = Boolean(confirmed) || dismissLog?.kind === 'dismiss_confirm_accepted';
    const ageMs = this.nowWallMs() - Date.parse(rec.created_wall_utc);
    const notTimedOut = ageMs < rec.duration_ms + DEVICE_HIDE_GRACE_MS;
    const showing =
      !hidden &&
      !failed &&
      !(source === 'mock' && dismissed) &&
      notTimedOut &&
      (Boolean(drawn) || delivery === 'accepted' || delivery === 'sending');

    return {
      record: rec,
      delivery_status: delivery,
      source,
      error: (failed?.raw.error ?? receiptLog?.data?.error ?? null) as string | null,
      showing,
      dismissed,
      dismiss_status: confirmed ? 'confirmed_by_device' : (dismissLog?.kind ?? null),
      send_called_mono: sendCalledLog ? sendCalledLog.server_mono_ms : null,
      send_called_run_id: sendCalledLog ? sendCalledLog.server_run_id : null,
      drawn_event: drawn,
      cue_event: cue,
      confirmed_event: confirmed,
      hidden_event: hidden,
      failed_event: failed,
      logs,
      device_events: devEvents,
    };
  }

  getMessagesForSession(sessionId: string): MessageStatusSummary[] {
    const rows = this.db
      .prepare('SELECT * FROM dyn_messages WHERE session_id=? ORDER BY created_mono_ms ASC, rowid ASC')
      .all(sessionId) as any[];
    return rows.map((r) => this.summarizeMessage({ ...r, is_test: Boolean(r.is_test) }));
  }

  getLatestMessageForTrial(sessionId: string, trialIndex: number): MessageStatusSummary | null {
    const row = this.db
      .prepare('SELECT * FROM dyn_messages WHERE session_id=? AND trial_index=? ORDER BY rowid DESC LIMIT 1')
      .get(sessionId, trialIndex) as any;
    if (!row) return null;
    return this.summarizeMessage({ ...row, is_test: Boolean(row.is_test) });
  }

  getActiveShowingMessage(): MessageStatusSummary | null {
    const rows = this.db.prepare('SELECT * FROM dyn_messages ORDER BY rowid DESC LIMIT 16').all() as any[];
    for (const r of rows) {
      const s = this.summarizeMessage({ ...r, is_test: Boolean(r.is_test) });
      if (s.showing) return s;
    }
    return null;
  }

  getLatestManualTestSummary(): MessageStatusSummary | null {
    const row = this.db.prepare('SELECT * FROM dyn_messages WHERE is_test=1 ORDER BY rowid DESC LIMIT 1').get() as any;
    if (!row) return null;
    return this.summarizeMessage({ ...row, is_test: true });
  }

  getCardDisplayConfig() {
    const synced = new Set(this.adapter.getSyncedShas?.() ?? []);
    const lru = this.adapter.getPreparedLru?.() ?? [];
    const items = [...this.cardLoadResult.assets.values()].map((a) => ({
      stimulus_id: a.stimulus_id,
      load_condition: a.load_condition,
      file_name: a.file_name,
      url: a.url,
      sha256: a.sha256,
      bytes: a.bytes,
      source_width: a.source_width,
      source_height: a.source_height,
      has_alpha: a.has_alpha,
      synced_on_device: synced.has(a.sha256),
      prepared_in_lru: lru.includes(a.sha256),
    }));
    return {
      render_mode: this.renderMode,
      directories: this.cardLoadResult.directories,
      width_px: this.cardWidthPx,
      scale: scaleFromWidthPx(this.cardWidthPx),
      base_width_px: FIGMA_CARD_BASE_WIDTH_PX,
      min_width_px: MIN_CARD_WIDTH_PX,
      max_width_px: MAX_CARD_WIDTH_PX,
      total_cards: STIMULUS_BY_ID.size,
      loaded_count: items.length,
      ready_all_cards: this.cardLoadResult.missing.length === 0 && this.cardLoadResult.invalid.length === 0,
      missing: [...this.cardLoadResult.missing],
      invalid: [...this.cardLoadResult.invalid],
      synced_count: items.filter((i) => i.synced_on_device).length,
      prepared_lru_count: lru.length,
      items,
    };
  }

  setCardWidthPx(widthPx: unknown) {
    const n = Number(widthPx);
    if (!Number.isFinite(n) || n < MIN_CARD_WIDTH_PX || n > MAX_CARD_WIDTH_PX) {
      throw new Error(`卡片宽度必须在 ${MIN_CARD_WIDTH_PX}—${MAX_CARD_WIDTH_PX} px 之间。`);
    }
    this.cardWidthPx = normalizeCardWidthPx(n);
    return this.getCardDisplayConfig();
  }

  async wakeAndLaunchDevice() {
    if (!this.adapter.wakeAndLaunchApp) {
      return { glasses_status: this.adapter.getStatus(), device_problem: this.deviceProblem() };
    }
    const status = await this.adapter.wakeAndLaunchApp();
    await this.pollDevice().catch(() => {});
    return { glasses_status: status, device_problem: this.deviceProblem() };
  }

  async syncAllCardsToDevice(): Promise<SyncAllCardsResult> {
    this.cardLoadResult = loadUnifiedCardCatalog(this.mlCardsDir, this.mhCardsDir);
    if (this.cardLoadResult.missing.length > 0 || this.cardLoadResult.invalid.length > 0) {
      throw new Error(`ML/MH 卡片素材尚未齐备（缺少 ${this.cardLoadResult.missing.join(', ') || '无'}）。`);
    }
    if (!this.adapter.syncAllCardImages) {
      throw new Error('当前为模拟模式，无需向眼镜预传图片。');
    }
    const ordered = [...this.cardLoadResult.assets.values()];
    return this.adapter.syncAllCardImages(ordered);
  }

  private prewarmTrialCard(stimulusId: string, warmAudio = false): void {
    if (this.mode !== 'device' || this.renderMode !== 'image') return;
    const asset = this.cardLoadResult.assets.get(stimulusId);
    if (!asset) return;
    const op = (async () => {
      if (this.adapter.prepareCardImage) await this.adapter.prepareCardImage(asset).catch(() => {});
      if (warmAudio && this.adapter.warmAudioHal) await this.adapter.warmAudioHal().catch(() => {});
    })();
    this.track(op);
  }

  hasActiveFormalTrial(): boolean {
    const sessions = this.listSessions(false);
    for (const meta of sessions) {
      const s = this.getSession(meta.session_id);
      if (
        (s.phase === 'WALK_STAGE1' || s.phase === 'EXHIBIT_OPEN' || s.phase === 'WALK_STAGE2') &&
        !s.trials[s.current_trial_index]?.plan.is_practice
      ) {
        return true;
      }
    }
    return false;
  }

  getActiveSessionId(): string | null {
    const rows = this.listSessions(false);
    for (const r of rows) {
      const s = this.getSession(r.session_id);
      if (s.phase !== 'COMPLETED') return s.session_id;
    }
    return rows[0]?.session_id ?? null;
  }

  // ---------- Session Lifecycle ----------

  createSession(
    participantIdRaw: string,
    loadConditionRaw: string,
    options: {
      exhibitGroup?: ExhibitGroup;
      et0DelayMs?: number;
      et2DelayMs?: number;
      mhRevealMs?: number;
      mhRuleMode?: NumberRuleMode;
    } = {},
  ): DerivedSession {
    const pid = String(participantIdRaw || '').trim().toUpperCase() as ParticipantId;
    if (!ALLOWED_PARTICIPANTS.includes(pid)) {
      throw new Error(`被试编号无效（仅允许 ${ALLOWED_PARTICIPANTS.join('/')}）。`);
    }
    const load: LoadCondition = String(loadConditionRaw || 'ML').trim().toUpperCase() === 'MH' ? 'MH' : 'ML';
    const meta = PARTICIPANT_DYNAMIC_META[pid];
    const recGroup = load === 'ML' ? meta.ml.recommended_exhibit_group : meta.mh.recommended_exhibit_group;
    const chosenGroup: ExhibitGroup =
      options.exhibitGroup === 'X' || options.exhibitGroup === 'Y' ? options.exhibitGroup : recGroup;

    this.exhibitCatalog = loadExhibitAssetCatalog(this.exhibitsDir);
    const groupStat = this.exhibitCatalog.group_status[chosenGroup];
    if (!groupStat.ready) {
      throw new Error(
        `画组 ${chosenGroup} 展品图片尚未齐全（${groupStat.loaded_files}/${groupStat.expected_files}）。`,
      );
    }

    if (this.mode === 'device') {
      this.cardLoadResult = loadUnifiedCardCatalog(this.mlCardsDir, this.mhCardsDir);
      const problem = this.deviceProblem();
      if (problem) throw new Error(`雷鸟眼镜尚未就绪，无法创建正式会话：${problem}`);
    }

    const et0DelayMs =
      options.et0DelayMs !== undefined
        ? this.clamp(options.et0DelayMs, DEFAULT_ET0_DELAY_MS, MIN_ET0_DELAY_MS, MAX_ET0_DELAY_MS)
        : this.et0DelayMs;
    const et2DelayMs =
      options.et2DelayMs !== undefined
        ? this.clamp(options.et2DelayMs, DEFAULT_ET2_DELAY_MS, MIN_ET2_DELAY_MS, MAX_ET2_DELAY_MS)
        : this.et2DelayMs;
    const mhRevealMs =
      options.mhRevealMs !== undefined
        ? this.clamp(options.mhRevealMs, DEFAULT_MH_REVEAL_MS, MIN_MH_REVEAL_MS, MAX_MH_REVEAL_MS)
        : this.mhRevealMs;
    const mhRuleMode: NumberRuleMode =
      load === 'ML' ? 'forward' : options.mhRuleMode === 'forward' ? 'forward' : this.mhRuleMode;

    const built = buildDynamicPlan(pid, load, {
      exhibitGroup: chosenGroup,
      mhRevealMs,
      mhRuleMode,
    });

    const stimuliObj: Record<string, DynamicStimulus> = {};
    const cardAssetsSnap: Record<string, { sha256: string; source_width: number; source_height: number }> = {};
    for (const tr of built.plan) {
      const stim = STIMULUS_BY_ID.get(tr.stimulus_id)!;
      stimuliObj[stim.id] = stim;
      const asset = this.cardLoadResult.assets.get(stim.id);
      if (asset) {
        cardAssetsSnap[stim.id] = {
          sha256: asset.sha256,
          source_width: asset.source_width,
          source_height: asset.source_height,
        };
      }
    }

    const snapshot: SessionSnapshot = {
      material_version: MATERIAL_VERSION,
      material_hash: materialHash(),
      experiment_id: EXPERIMENT_ID,
      participant_id: pid,
      load_condition: load,
      exhibit_group: built.exhibit_group,
      recommended_exhibit_group: recGroup,
      mh_reveal_ms: mhRevealMs,
      mh_rule_mode: mhRuleMode,
      display_duration_ms: DISPLAY_DURATION_MS,
      display_mode: DISPLAY_MODE,
      et0_delay_ms: et0DelayMs,
      et2_delay_ms: et2DelayMs,
      render_mode: this.renderMode,
      card_width_px: this.cardWidthPx,
      card_scale: scaleFromWidthPx(this.cardWidthPx),
      card_assets: cardAssetsSnap,
      plan: built.plan,
      stimuli: stimuliObj,
      exhibits: built.exhibits,
    };

    const stamp = new Date(this.clock.wall())
      .toISOString()
      .replace(/[-:TZ.]/g, '')
      .slice(0, 14);
    const sessionId = `${pid}-${load}-${stamp}-${randomUUID().slice(0, 6)}`;
    const wall = this.nowWallIso();
    const mono = this.nowMono();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          `INSERT INTO dyn_sessions(
            session_id, participant_id, load_condition, exhibit_group, material_version, material_hash,
            et0_delay_ms, et2_delay_ms, created_at_wall, created_at_mono, server_run_id, snapshot_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          sessionId,
          pid,
          load,
          built.exhibit_group,
          MATERIAL_VERSION,
          snapshot.material_hash,
          et0DelayMs,
          et2DelayMs,
          wall,
          mono,
          this.serverRunId,
          JSON.stringify(snapshot),
        );
      this.db
        .prepare('INSERT INTO dyn_session_flags(session_id, deleted, deleted_at_wall) VALUES (?, 0, NULL)')
        .run(sessionId);
      this.insertEventRaw(sessionId, {
        event_id: `${sessionId}-created`,
        kind: 'session_created',
        trial_index: null,
        client: null,
        data: {
          participant_id: pid,
          load_condition: load,
          exhibit_group: built.exhibit_group,
          recommended_exhibit_group: recGroup,
          mh_reveal_ms: mhRevealMs,
          mh_rule_mode: mhRuleMode,
          et0_delay_ms: et0DelayMs,
          et2_delay_ms: et2DelayMs,
          glasses_mode: this.mode,
          render_mode: this.renderMode,
          card_width_px: this.cardWidthPx,
        },
      });
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    this.prewarmTrialCard(built.plan[0].stimulus_id, false);
    return this.getSession(sessionId);
  }

  softDeleteSession(sessionId: string): void {
    this.requireSessionRow(sessionId);
    this.clearSessionTimers(sessionId);
    this.db
      .prepare('UPDATE dyn_session_flags SET deleted=1, deleted_at_wall=? WHERE session_id=?')
      .run(this.nowWallIso(), sessionId);
  }

  private requireSessionRow(sessionId: string): any {
    const row = this.db
      .prepare(
        `SELECT s.*, COALESCE(f.deleted, 0) AS deleted
         FROM dyn_sessions s LEFT JOIN dyn_session_flags f ON s.session_id = f.session_id
         WHERE s.session_id = ?`,
      )
      .get(sessionId);
    if (!row) throw new Error(`未找到会话：${sessionId}`);
    return row;
  }

  listSessions(includeDeleted = false): {
    session_id: string;
    participant_id: string;
    load_condition: LoadCondition;
    exhibit_group: ExhibitGroup;
    created_at_wall: string;
    deleted: boolean;
  }[] {
    const sql = includeDeleted
      ? `SELECT s.session_id, s.participant_id, s.load_condition, s.exhibit_group, s.created_at_wall, COALESCE(f.deleted,0) AS deleted
         FROM dyn_sessions s LEFT JOIN dyn_session_flags f ON s.session_id=f.session_id
         ORDER BY s.rowid DESC`
      : `SELECT s.session_id, s.participant_id, s.load_condition, s.exhibit_group, s.created_at_wall, 0 AS deleted
         FROM dyn_sessions s LEFT JOIN dyn_session_flags f ON s.session_id=f.session_id
         WHERE COALESCE(f.deleted,0)=0
         ORDER BY s.rowid DESC`;
    return (this.db.prepare(sql).all() as any[]).map((r) => ({
      session_id: r.session_id,
      participant_id: r.participant_id,
      load_condition: r.load_condition as LoadCondition,
      exhibit_group: r.exhibit_group as ExhibitGroup,
      created_at_wall: r.created_at_wall,
      deleted: Boolean(r.deleted),
    }));
  }

  getEvents(sessionId: string): StoredEvent[] {
    const rows = this.db
      .prepare('SELECT * FROM dyn_events WHERE session_id=? ORDER BY seq ASC')
      .all(sessionId) as any[];
    return rows.map((r) => ({
      id: r.id,
      session_id: r.session_id,
      seq: r.seq,
      event_id: r.event_id,
      kind: r.kind,
      trial_index: r.trial_index,
      client_page_id: r.client_page_id,
      client_mono_ms: r.client_mono_ms,
      client_wall_ms: r.client_wall_ms,
      server_run_id: r.server_run_id,
      server_mono_ms: r.server_mono_ms,
      server_elapsed_ms: r.server_elapsed_ms,
      server_wall_utc: r.server_wall_utc,
      data: JSON.parse(r.data_json),
    }));
  }

  private insertEventRaw(
    sessionId: string,
    input: {
      event_id: string;
      kind: string;
      trial_index: number | null;
      client: ClientTiming | null;
      data: Record<string, unknown>;
    },
  ): { inserted: boolean; seq: number; server_elapsed_ms: number; server_mono_ms: number } {
    const existing = this.db
      .prepare('SELECT seq, server_elapsed_ms, server_mono_ms FROM dyn_events WHERE event_id=?')
      .get(input.event_id) as any;
    if (existing) {
      return {
        inserted: false,
        seq: existing.seq,
        server_elapsed_ms: existing.server_elapsed_ms,
        server_mono_ms: existing.server_mono_ms,
      };
    }

    const sessionRow = this.db
      .prepare('SELECT created_at_mono, server_run_id, created_at_wall FROM dyn_sessions WHERE session_id=?')
      .get(sessionId) as any;
    const seqRow = this.db
      .prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM dyn_events WHERE session_id=?')
      .get(sessionId) as any;
    const nextSeq = Number(seqRow.max_seq) + 1;
    const mono = this.nowMono();
    const wallMs = this.nowWallMs();
    const wallIso = new Date(wallMs).toISOString();
    const elapsed =
      sessionRow.server_run_id === this.serverRunId
        ? Math.max(0, Math.round(mono - Number(sessionRow.created_at_mono)))
        : Math.max(0, Math.round(wallMs - Date.parse(sessionRow.created_at_wall)));

    this.db
      .prepare(
        `INSERT INTO dyn_events(
          session_id, seq, event_id, kind, trial_index,
          client_page_id, client_mono_ms, client_wall_ms,
          server_run_id, server_mono_ms, server_elapsed_ms, server_wall_utc, data_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        sessionId,
        nextSeq,
        input.event_id,
        input.kind,
        input.trial_index,
        input.client?.page_id ?? null,
        input.client?.mono_ms ?? null,
        input.client?.wall_ms ?? null,
        this.serverRunId,
        mono,
        elapsed,
        wallIso,
        JSON.stringify(input.data),
      );
    return { inserted: true, seq: nextSeq, server_elapsed_ms: elapsed, server_mono_ms: mono };
  }

  getSession(sessionId: string): DerivedSession {
    const row = this.requireSessionRow(sessionId);
    const snapshot: SessionSnapshot = JSON.parse(row.snapshot_json);
    const events = this.getEvents(sessionId);

    const trials: TrialState[] = snapshot.plan.map((plan) => ({
      plan,
      context_started_server_ms: null,
      code_reveal_started_wall_ms: null,
      code_reveal_expires_wall_ms: null,
      code_reveal_started_mono: null,
      code_reveal_started_run_id: null,
      departure_server_ms: null,
      departure_mono: null,
      departure_run_id: null,
      et0_cancelled: false,
      stage1_crossing_server_ms: null,
      stage1_crossing_mono: null,
      stage1_crossing_run_id: null,
      exhibit_opened_server_ms: null,
      exhibit_opened_mono: null,
      exhibit_opened_run_id: null,
      exhibit_submission: null,
      et2_cancelled: false,
      arrival_end_server_ms: null,
      arrival_end_mono: null,
      arrival_end_run_id: null,
      eval_part1_started_mono: null,
      eval_part1_started_run_id: null,
      eval_part1: null,
      eval_part2: null,
      behavior_markers: [],
      dismiss_events: [],
      ignored_n_key_count: 0,
      crossed_into_exhibit: false,
      crossed_into_eval: false,
      anomalies: [],
    }));

    let phase: SessionPhase = 'INTRO';
    let currentTrialIndex = 0;
    let nasaTlx: DerivedSession['nasa_tlx'] = null;
    let completedAtWall: string | null = null;

    for (const ev of events) {
      const tIdx = ev.trial_index;
      const tr = tIdx !== null && trials[tIdx] ? trials[tIdx] : null;

      switch (ev.kind) {
        case 'intro_completed':
          phase = 'TRIAL_CONTEXT';
          currentTrialIndex = 0;
          if (trials[0] && trials[0].context_started_server_ms === null) {
            trials[0].context_started_server_ms = ev.server_elapsed_ms;
          }
          break;
        case 'start_code_revealed':
          if (tr && tr.code_reveal_started_wall_ms === null) {
            tr.code_reveal_started_wall_ms = Number(ev.data.reveal_started_wall_ms);
            tr.code_reveal_expires_wall_ms = Number(ev.data.reveal_expires_wall_ms);
            tr.code_reveal_started_mono = ev.server_mono_ms;
            tr.code_reveal_started_run_id = ev.server_run_id;
          }
          break;
        case 'trial_departed':
          if (tr) {
            tr.departure_server_ms = ev.server_elapsed_ms;
            tr.departure_mono = ev.server_mono_ms;
            tr.departure_run_id = ev.server_run_id;
            phase = 'WALK_STAGE1';
            currentTrialIndex = tr.plan.trial_index;
          }
          break;
        case 'et0_auto_cancelled':
          if (tr) {
            tr.et0_cancelled = true;
            if (!tr.anomalies.includes('et0_auto_cancelled')) tr.anomalies.push('et0_auto_cancelled');
          }
          break;
        case 'stage1_crossing_marked':
          if (tr && tr.stage1_crossing_server_ms === null) {
            tr.stage1_crossing_server_ms = ev.server_elapsed_ms;
            tr.stage1_crossing_mono = ev.server_mono_ms;
            tr.stage1_crossing_run_id = ev.server_run_id;
          }
          break;
        case 'exhibit_opened':
          if (tr) {
            if (tr.exhibit_opened_server_ms === null) {
              tr.exhibit_opened_server_ms = ev.server_elapsed_ms;
              tr.exhibit_opened_mono = ev.server_mono_ms;
              tr.exhibit_opened_run_id = ev.server_run_id;
            }
            if (ev.data.crossed_into_exhibit) {
              tr.crossed_into_exhibit = true;
              if (!tr.anomalies.includes('et0_crossed_into_exhibit')) tr.anomalies.push('et0_crossed_into_exhibit');
            }
            if (ev.data.et0_unfired_on_exhibit_open) {
              if (!tr.anomalies.includes('et0_cancelled_on_early_exhibit')) {
                tr.anomalies.push('et0_cancelled_on_early_exhibit');
              }
            }
            phase = 'EXHIBIT_OPEN';
            currentTrialIndex = tr.plan.trial_index;
          }
          break;
        case 'exhibit_submitted':
          if (tr) {
            tr.exhibit_submission = {
              painting_choice_side: ev.data.painting_choice_side as SideCode,
              painting_correct: Boolean(ev.data.painting_correct),
              entered_code: String(ev.data.entered_code ?? ''),
              expected_input: String(ev.data.expected_input ?? ''),
              shown_code: String(ev.data.shown_code ?? ''),
              code_digits: Number(ev.data.code_digits ?? 0),
              code_exact_correct: Boolean(ev.data.code_exact_correct),
              digit_exact_pos_correct_count: Number(ev.data.digit_exact_pos_correct_count ?? 0),
              digit_exact_pos_accuracy: Number(ev.data.digit_exact_pos_accuracy ?? 0),
              digit_pos_flags: String(ev.data.digit_pos_flags ?? ''),
              digit_set_overlap_count: Number(ev.data.digit_set_overlap_count ?? 0),
              digit_set_overlap_rate: Number(ev.data.digit_set_overlap_rate ?? 0),
              entered_forward_instead_of_backward: Boolean(ev.data.entered_forward_instead_of_backward),
              both_exact_correct: Boolean(ev.data.both_exact_correct),
              painting_select_browser_ms:
                ev.data.painting_select_browser_ms === null || ev.data.painting_select_browser_ms === undefined
                  ? null
                  : Number(ev.data.painting_select_browser_ms),
              painting_to_first_digit_browser_ms:
                ev.data.painting_to_first_digit_browser_ms === null || ev.data.painting_to_first_digit_browser_ms === undefined
                  ? null
                  : Number(ev.data.painting_to_first_digit_browser_ms),
              digit_entry_browser_ms:
                ev.data.digit_entry_browser_ms === null || ev.data.digit_entry_browser_ms === undefined
                  ? null
                  : Number(ev.data.digit_entry_browser_ms),
              digit_typing_span_browser_ms:
                ev.data.digit_typing_span_browser_ms === null || ev.data.digit_typing_span_browser_ms === undefined
                  ? null
                  : Number(ev.data.digit_typing_span_browser_ms),
              exhibit_total_browser_ms:
                ev.data.exhibit_total_browser_ms === null || ev.data.exhibit_total_browser_ms === undefined
                  ? null
                  : Number(ev.data.exhibit_total_browser_ms),
              painting_change_count: Number(ev.data.painting_change_count ?? 0),
              backspace_count: Number(ev.data.backspace_count ?? 0),
              clear_count: Number(ev.data.clear_count ?? 0),
              keystrokes: Array.isArray(ev.data.keystrokes) ? (ev.data.keystrokes as any[]) : [],
              submitted_server_ms: ev.server_elapsed_ms,
              submitted_mono: ev.server_mono_ms,
              submitted_run_id: ev.server_run_id,
            };
            if (tr.exhibit_submission.entered_forward_instead_of_backward && !tr.anomalies.includes('mh_entered_forward_order')) {
              tr.anomalies.push('mh_entered_forward_order');
            }
            phase = 'WALK_STAGE2';
            currentTrialIndex = tr.plan.trial_index;
          }
          break;
        case 'et2_auto_cancelled':
          if (tr) {
            tr.et2_cancelled = true;
            if (!tr.anomalies.includes('et2_auto_cancelled')) tr.anomalies.push('et2_auto_cancelled');
          }
          break;
        case 'et2_manual_triggered':
          if (tr) {
            tr.et2_cancelled = false;
            if (!tr.anomalies.includes('et2_manual_override')) tr.anomalies.push('et2_manual_override');
          }
          break;
        case 'behavior_marked':
          if (tr) {
            tr.behavior_markers.push({
              event_id: ev.event_id,
              kind: ev.data.marker as BehaviorMarkerKind,
              phase: String(ev.data.phase ?? ''),
              note: String(ev.data.note ?? ''),
              server_elapsed_ms: ev.server_elapsed_ms,
              server_wall_utc: ev.server_wall_utc,
            });
          }
          break;
        case 'arrival_end_marked':
          if (tr) {
            tr.arrival_end_server_ms = ev.server_elapsed_ms;
            tr.arrival_end_mono = ev.server_mono_ms;
            tr.arrival_end_run_id = ev.server_run_id;
            tr.eval_part1_started_mono = ev.server_mono_ms;
            tr.eval_part1_started_run_id = ev.server_run_id;
            if (ev.data.crossed_into_eval) {
              tr.crossed_into_eval = true;
              if (!tr.anomalies.includes('card_crossed_into_eval')) tr.anomalies.push('card_crossed_into_eval');
            }
            if (ev.data.et2_unfired_on_arrival) {
              if (!tr.anomalies.includes('et2_cancelled_on_early_arrival')) {
                tr.anomalies.push('et2_cancelled_on_early_arrival');
              }
            }
            phase = 'EVAL_PART1';
            currentTrialIndex = tr.plan.trial_index;
          }
          break;
        case 'eval_part1_submitted':
          if (tr) {
            tr.eval_part1 = {
              q1_interference: Number(ev.data.q1_interference),
              q2_awareness: ev.data.q2_awareness as AwarenessCode,
              q2_1_shown: Boolean(ev.data.q2_1_shown),
              q2_1_choice: (ev.data.q2_1_choice as string | null) ?? null,
              q2_1_correct: ev.data.q2_1_correct === null ? null : Boolean(ev.data.q2_1_correct),
              q2_1_status: ev.data.q2_1_status as EvalPart1Record['q2_1_status'],
              overall_info_acquired: Boolean(ev.data.overall_info_acquired),
              submitted_server_ms: ev.server_elapsed_ms,
            };
            phase = 'EVAL_PART2';
            currentTrialIndex = tr.plan.trial_index;
          }
          break;
        case 'eval_part2_submitted':
          if (tr) {
            tr.eval_part2 = {
              q3_acceptability: Number(ev.data.q3_acceptability),
              q4_preferred_strategy: ev.data.q4_preferred_strategy as StrategyCode,
              submitted_server_ms: ev.server_elapsed_ms,
            };
            if (tr.plan.trial_index + 1 < trials.length) {
              currentTrialIndex = tr.plan.trial_index + 1;
              phase = 'TRIAL_CONTEXT';
              if (trials[currentTrialIndex].context_started_server_ms === null) {
                trials[currentTrialIndex].context_started_server_ms = ev.server_elapsed_ms;
              }
            } else {
              phase = 'NASA_TLX';
            }
          }
          break;
        case 'nasa_tlx_submitted':
          nasaTlx = {
            scores: ev.data.scores as Record<NasaTlxItemSpec['key'], number>,
            workload_mean: computeNasaTlxWorkloadMean(ev.data.scores as Record<NasaTlxItemSpec['key'], number>),
            submitted_server_ms: ev.server_elapsed_ms,
          };
          phase = 'COMPLETED';
          completedAtWall = ev.server_wall_utc;
          break;
        case 'user_dismiss_key':
          if (tr) {
            tr.dismiss_events.push({
              event_id: ev.event_id,
              key: String(ev.data.key ?? 'Y'),
              client_page_id: ev.client_page_id,
              client_mono_ms: ev.client_mono_ms,
              server_elapsed_ms: ev.server_elapsed_ms,
            });
          }
          break;
        case 'key_n_ignored':
          if (tr) tr.ignored_n_key_count += 1;
          break;
        default:
          break;
      }
    }

    return {
      session_id: row.session_id,
      participant_id: row.participant_id as ParticipantId,
      load_condition: row.load_condition as LoadCondition,
      exhibit_group: row.exhibit_group as ExhibitGroup,
      mh_reveal_ms: snapshot.mh_reveal_ms ?? DEFAULT_MH_REVEAL_MS,
      mh_rule_mode: snapshot.mh_rule_mode ?? 'backward',
      created_at_wall: row.created_at_wall,
      created_at_mono: Number(row.created_at_mono),
      created_run_id: row.server_run_id,
      et0_delay_ms: Number(row.et0_delay_ms),
      et2_delay_ms: Number(row.et2_delay_ms),
      deleted: Boolean(row.deleted),
      phase,
      current_trial_index: currentTrialIndex,
      snapshot,
      trials,
      nasa_tlx: nasaTlx,
      completed_at_wall: completedAtWall,
    };
  }

  // ---------- Views (Anti-Spoiler Split: Exhibit / Mobile) ----------

  buildExhibitView(sessionId: string | null) {
    if (!sessionId) {
      return {
        has_session: false,
        standby_prompt: EXHIBIT_STANDBY_PROMPT,
        submitted_prompt: EXHIBIT_SUBMITTED_PROMPT,
      };
    }
    const s = this.getSession(sessionId);
    const tr = s.trials[s.current_trial_index] ?? null;
    const ex = tr ? s.snapshot.exhibits[tr.plan.exhibit_id] : null;
    const targetAsset = ex ? this.exhibitCatalog.byKey.get(ex.target_file_stem) ?? null : null;
    const distractorAsset = ex ? this.exhibitCatalog.byKey.get(ex.distractor_file_stem) ?? null : null;

    const leftPainting =
      ex && ex.painting_correct_side === 'left'
        ? { side: 'left' as const, label: '左展品', url: targetAsset?.url ?? null, key: ex.target_file_stem }
        : ex
          ? { side: 'left' as const, label: '左展品', url: distractorAsset?.url ?? null, key: ex.distractor_file_stem }
          : null;
    const rightPainting =
      ex && ex.painting_correct_side === 'right'
        ? { side: 'right' as const, label: '右展品', url: targetAsset?.url ?? null, key: ex.target_file_stem }
        : ex
          ? { side: 'right' as const, label: '右展品', url: distractorAsset?.url ?? null, key: ex.distractor_file_stem }
          : null;

    let exhibitState: 'IDLE' | 'STANDBY_MASK' | 'OPEN_CHOICE' | 'LOCKED_SUBMITTED' = 'IDLE';
    if (s.phase === 'WALK_STAGE1') exhibitState = 'STANDBY_MASK';
    else if (s.phase === 'EXHIBIT_OPEN') exhibitState = 'OPEN_CHOICE';
    else if (s.phase === 'WALK_STAGE2' || s.phase === 'EVAL_PART1' || s.phase === 'EVAL_PART2') {
      exhibitState = 'LOCKED_SUBMITTED';
    }

    return {
      has_session: true,
      session_id: s.session_id,
      participant_id: s.participant_id,
      load_condition: s.load_condition,
      exhibit_group: s.exhibit_group,
      phase: s.phase,
      exhibit_state: exhibitState,
      trial_index: tr?.plan.trial_index ?? null,
      is_practice: tr?.plan.is_practice ?? false,
      direction_label: tr?.plan.direction_label ?? null,
      standby_prompt: EXHIBIT_STANDBY_PROMPT,
      submitted_prompt: EXHIBIT_SUBMITTED_PROMPT,
      // 仅在 EXHIBIT_OPEN 下发本轮双画和数字键盘规格，绝不泄露正确答案
      choice:
        exhibitState === 'OPEN_CHOICE' && leftPainting && rightPainting && ex
          ? {
              paintings: [leftPainting, rightPainting],
              code_digits: ex.code_digits,
              number_rule_mode: ex.number_rule_mode,
              keypad_prompt:
                ex.number_rule_mode === 'backward'
                  ? `请倒序输入 ${ex.code_digits} 位藏品编号（从最后一位往前输）`
                  : `请顺序输入 ${ex.code_digits} 位藏品编号`,
            }
          : null,
    };
  }

  buildMobileView(sessionId: string | null) {
    const glasses = this.adapter.getStatus();
    const clients = this.getClientsStatus();
    const keypad = this.getKeypadTelemetry();
    const deviceProblem = this.deviceProblem();

    if (!sessionId) {
      return {
        has_session: false,
        glasses_mode: this.mode,
        glasses_status: glasses,
        device_problem: deviceProblem,
        clients,
        keypad,
      };
    }

    const s = this.getSession(sessionId);
    const tr = s.trials[s.current_trial_index] ?? null;
    const stim = tr ? s.snapshot.stimuli[tr.plan.stimulus_id] : null;
    const ex = tr ? s.snapshot.exhibits[tr.plan.exhibit_id] : null;
    const msg = tr ? this.getLatestMessageForTrial(s.session_id, tr.plan.trial_index) : null;
    const pendingEt0 = tr ? this.getPendingEt0Timer(s.session_id, tr.plan.trial_index) : null;
    const pendingEt2 = tr ? this.getPendingEt2Timer(s.session_id, tr.plan.trial_index) : null;

    const isWalkingPhase = s.phase === 'WALK_STAGE1' || s.phase === 'EXHIBIT_OPEN' || s.phase === 'WALK_STAGE2';
    const formalTotal = s.trials.filter((t) => !t.plan.is_practice).length;
    const formalCompleted = s.trials.filter((t) => !t.plan.is_practice && t.eval_part2 !== null).length;
    const disclosures = strategyDisclosureText(s.load_condition);

    // MH 起点限时展示防偷看状态机（服务端权威计时）
    let codeRevealState: 'ALWAYS_SHOWN' | 'LOCKED' | 'REVEALING' | 'HIDDEN' = 'ALWAYS_SHOWN';
    let visibleShownCode: string | null = ex ? ex.shown_code : null;
    let revealRemainingMs: number | null = null;
    let revealExpiresWallMs: number | null = null;
    if (ex && ex.start_reveal_limit_ms !== null && tr) {
      if (tr.code_reveal_started_wall_ms === null || tr.code_reveal_expires_wall_ms === null) {
        codeRevealState = 'LOCKED';
        visibleShownCode = null;
      } else {
        const rem = tr.code_reveal_expires_wall_ms - this.nowWallMs();
        revealExpiresWallMs = tr.code_reveal_expires_wall_ms;
        if (rem > 0 && s.phase === 'TRIAL_CONTEXT') {
          codeRevealState = 'REVEALING';
          visibleShownCode = ex.shown_code;
          revealRemainingMs = rem;
        } else {
          codeRevealState = 'HIDDEN';
          visibleShownCode = null;
          revealRemainingMs = 0;
        }
      }
    }

    const participantPayload: Record<string, unknown> = {
      session_id: s.session_id,
      participant_id: s.participant_id,
      load_condition: s.load_condition,
      phase: s.phase,
      role_card: buildRoleCard(s.load_condition, s.mh_reveal_ms, s.mh_rule_mode),
      progress: {
        trial_index: s.current_trial_index,
        total_trials: s.trials.length,
        is_practice: tr?.plan.is_practice ?? false,
        formal_completed: formalCompleted,
        formal_total: formalTotal,
      },
      context_min_read_ms: CONTEXT_MIN_READ_MS,
      current_trial:
        tr && ex && stim
          ? {
              trial_index: tr.plan.trial_index,
              is_practice: tr.plan.is_practice,
              task_code: tr.plan.task_code,
              direction: tr.plan.direction,
              direction_label: tr.plan.direction_label,
              start_point: tr.plan.start_point,
              end_point: tr.plan.end_point,
              context: stim.context,
              search_card: {
                feature_label: ex.feature_label,
                code_digits: ex.code_digits,
                number_rule_mode: ex.number_rule_mode,
                start_reveal_limit_ms: ex.start_reveal_limit_ms,
                code_reveal_state: codeRevealState,
                shown_code: visibleShownCode,
                reveal_remaining_ms: revealRemainingMs,
                reveal_expires_wall_ms: revealExpiresWallMs,
              },
            }
          : null,
      eval_part1_locked: Boolean(tr?.eval_part1),
      active_card_showing: Boolean(msg?.showing),
      eval_part1_schema:
        s.phase === 'EVAL_PART1' && stim
          ? {
              q1: Q1_INTERFERENCE,
              q2: Q2_AWARENESS,
              q2_1: { question: stim.q2_1_question, options: stim.q2_1_options },
            }
          : null,
      eval_part2_schema:
        s.phase === 'EVAL_PART2' && stim && tr
          ? {
              reveal: {
                app: stim.app,
                sender: stim.sender,
                body: stim.body,
                card_url: `/cards/${stim.id}.png`,
                strategy_label: disclosures[tr.plan.strategy].label,
                strategy_description: disclosures[tr.plan.strategy].description,
              },
              q3: Q3_ACCEPTABILITY,
              q4: Q4_PREFERRED_STRATEGIES,
            }
          : null,
      nasa_tlx_schema:
        s.phase === 'NASA_TLX' ? { title: NASA_TLX_TITLE, items: NASA_TLX_ITEMS } : null,
    };

    const experimenterPayload =
      isWalkingPhase && tr && stim && ex
        ? {
            load_condition: s.load_condition,
            trial_index: tr.plan.trial_index,
            is_practice: tr.plan.is_practice,
            task_code: tr.plan.task_code,
            direction_label: tr.plan.direction_label,
            start_point: tr.plan.start_point,
            end_point: tr.plan.end_point,
            exhibit_id: tr.plan.exhibit_id,
            condition_code: tr.plan.condition_code,
            value_label: tr.plan.value_label,
            strategy: tr.plan.strategy,
            strategy_label: tr.plan.strategy_label,
            stimulus_id: stim.id,
            stimulus_app_sender: `${stim.app}｜${stim.sender}`,
            stage1_crossing_marked: tr.stage1_crossing_server_ms !== null,
            exhibit_opened: tr.exhibit_opened_server_ms !== null,
            exhibit_submitted: tr.exhibit_submission !== null,
            et0_delay_ms: s.et0_delay_ms,
            et0_cancelled: tr.et0_cancelled,
            pending_et0: pendingEt0,
            et2_delay_ms: s.et2_delay_ms,
            et2_cancelled: tr.et2_cancelled,
            pending_et2: pendingEt2,
            behavior_markers: tr.behavior_markers,
            message: msg
              ? {
                  request_id: msg.record.request_id,
                  delivery_status: msg.delivery_status,
                  showing: msg.showing,
                  dismissed: msg.dismissed,
                  drawn: Boolean(msg.drawn_event),
                  cue_started: Boolean(msg.cue_event),
                  hidden: Boolean(msg.hidden_event),
                  hide_reason: msg.hidden_event?.raw.hide_reason ?? null,
                  error: msg.error,
                }
              : null,
          }
        : null;

    return {
      has_session: true,
      ui_mode: isWalkingPhase ? 'experimenter' : 'participant',
      glasses_mode: this.mode,
      glasses_status: glasses,
      device_problem: deviceProblem,
      clients,
      keypad,
      participant: participantPayload,
      experimenter: experimenterPayload,
    };
  }

  // ---------- Phase Transitions ----------

  completeIntro(sessionId: string, eventId: string, client: ClientTiming | null): DerivedSession {
    const s = this.getSession(sessionId);
    if (s.phase !== 'INTRO') return s;
    this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind: 'intro_completed',
      trial_index: 0,
      client,
      data: {},
    });
    this.prewarmTrialCard(s.trials[0].plan.stimulus_id, s.trials[0].plan.strategy === 'ET0');
    return this.getSession(sessionId);
  }

  /** MH 起点点击限时展示 5 位编号（服务端锁定起止时间，防止刷新重复偷看） */
  revealStartCode(
    sessionId: string,
    eventId: string,
    trialIndex: number,
    client: ClientTiming | null,
  ): DerivedSession {
    const s = this.getSession(sessionId);
    if (s.phase !== 'TRIAL_CONTEXT' || s.current_trial_index !== trialIndex) {
      throw new Error('当前不在寻访卡查看阶段，无法限时展示编号。');
    }
    const tr = s.trials[trialIndex];
    const ex = s.snapshot.exhibits[tr.plan.exhibit_id];
    if (ex.start_reveal_limit_ms === null) return s;
    if (tr.code_reveal_started_wall_ms !== null) return s; // 已展示过则严格不重置计时

    const startWall = this.nowWallMs();
    const expiresWall = startWall + ex.start_reveal_limit_ms;
    this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind: 'start_code_revealed',
      trial_index: trialIndex,
      client,
      data: {
        reveal_limit_ms: ex.start_reveal_limit_ms,
        reveal_started_wall_ms: startWall,
        reveal_expires_wall_ms: expiresWall,
      },
    });
    return this.getSession(sessionId);
  }

  markDeparture(
    sessionId: string,
    eventId: string,
    trialIndex: number,
    client: ClientTiming | null,
  ): DerivedSession {
    const s = this.getSession(sessionId);
    if (s.phase !== 'TRIAL_CONTEXT' || s.current_trial_index !== trialIndex) {
      throw new Error('当前状态不允许开始本轮出发。');
    }
    const tr = s.trials[trialIndex];
    const ex = s.snapshot.exhibits[tr.plan.exhibit_id];
    if (ex.start_reveal_limit_ms !== null && tr.code_reveal_started_wall_ms === null) {
      throw new Error('请先点击限时查看 5 位藏品编号，再开始出发。');
    }
    if (tr.code_reveal_expires_wall_ms !== null && this.nowWallMs() < tr.code_reveal_expires_wall_ms) {
      throw new Error('请等编号隐藏后再出发。');
    }
    if (this.mode === 'device') {
      const problem = this.deviceProblem();
      if (problem) throw new Error(`出发前设备自检未通过（防漏弹保护）：${problem}`);
      const active = this.getActiveShowingMessage();
      if (active) throw new Error('眼镜当前仍有未结束的通知卡片，请先按 Y 键关闭后再出发。');
    }

    const inserted = this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind: 'trial_departed',
      trial_index: trialIndex,
      client,
      data: {
        load_condition: s.load_condition,
        direction: tr.plan.direction,
        exhibit_id: tr.plan.exhibit_id,
        strategy: tr.plan.strategy,
      },
    });

    if (tr.plan.strategy === 'ET0' || tr.plan.strategy === 'ET2') {
      this.prewarmTrialCard(tr.plan.stimulus_id, tr.plan.strategy === 'ET0' && s.et0_delay_ms <= AUDIO_PREWARM_LEAD_MS);
    }
    if (inserted.inserted) {
      this.scheduleEt0Trigger(sessionId, trialIndex, s.et0_delay_ms);
    }
    return this.getSession(sessionId);
  }

  private scheduleEt0Trigger(sessionId: string, trialIndex: number, delayMs: number): void {
    const key = `${sessionId}:${trialIndex}`;
    this.clearEt0Handle(key);
    const nowWall = this.nowWallMs();
    const fireWall = nowWall + delayMs;
    const timers: NodeJS.Timeout[] = [];

    const warmAt = Math.max(0, delayMs - AUDIO_PREWARM_LEAD_MS);
    if (this.mode === 'device' && delayMs >= 300) {
      const warmTimer = setTimeout(() => {
        if (this.closed) return;
        try {
          const cur = this.getSession(sessionId);
          if (cur.phase !== 'WALK_STAGE1' || cur.current_trial_index !== trialIndex) return;
          const tr = cur.trials[trialIndex];
          if (!tr || tr.et0_cancelled || tr.plan.strategy !== 'ET0') return;
          this.prewarmTrialCard(tr.plan.stimulus_id, true);
        } catch {
          // ignore
        }
      }, warmAt);
      warmTimer.unref?.();
      timers.push(warmTimer);
    }

    const fireTimer = setTimeout(() => {
      this.et0Handles.delete(key);
      if (this.closed) return;
      try {
        const cur = this.getSession(sessionId);
        if (cur.phase !== 'WALK_STAGE1' || cur.current_trial_index !== trialIndex) return;
        const tr = cur.trials[trialIndex];
        if (!tr || tr.et0_cancelled || tr.stage1_crossing_server_ms !== null) return;
        const ev = this.insertEventRaw(sessionId, {
          event_id: `${sessionId}-s1x-auto-${trialIndex}`,
          kind: 'stage1_crossing_marked',
          trial_index: trialIndex,
          client: null,
          data: { strategy: tr.plan.strategy, trigger_source: 'auto_timer', delay_ms: delayMs },
        });
        if (ev.inserted && tr.plan.strategy === 'ET0' && !this.getLatestMessageForTrial(sessionId, trialIndex)) {
          const updated = this.getSession(sessionId);
          this.dispatchTrialMessage(updated, trialIndex, ev.server_mono_ms, null);
        }
      } catch {
        // ignore
      }
    }, delayMs);
    fireTimer.unref?.();
    timers.push(fireTimer);

    this.et0Handles.set(key, {
      session_id: sessionId,
      trial_index: trialIndex,
      kind: 'ET0',
      delay_ms: delayMs,
      scheduled_at_wall_ms: nowWall,
      fire_at_wall_ms: fireWall,
      timers,
    });
  }

  cancelPendingEt0(sessionId: string, eventId: string, trialIndex: number, client: ClientTiming | null): DerivedSession {
    const s = this.getSession(sessionId);
    if (s.phase !== 'WALK_STAGE1' || s.current_trial_index !== trialIndex) {
      throw new Error('当前不在第一阶段步行中，无法取消 ET0 自动触发。');
    }
    this.clearEt0Handle(`${sessionId}:${trialIndex}`);
    this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind: 'et0_auto_cancelled',
      trial_index: trialIndex,
      client,
      data: {},
    });
    return this.getSession(sessionId);
  }

  markStage1Crossing(
    sessionId: string,
    eventId: string,
    trialIndex: number,
    client: ClientTiming | null,
  ): DerivedSession {
    const s = this.getSession(sessionId);
    if (s.phase !== 'WALK_STAGE1' || s.current_trial_index !== trialIndex) {
      throw new Error('当前不在第一阶段行走中，无法记录去程过线。');
    }
    const tr = s.trials[trialIndex];
    if (tr.stage1_crossing_server_ms !== null) return s;
    this.clearEt0Handle(`${sessionId}:${trialIndex}`);
    const inserted = this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind: 'stage1_crossing_marked',
      trial_index: trialIndex,
      client,
      data: { strategy: tr.plan.strategy, trigger_source: 'manual' },
    });
    if (inserted.inserted && tr.plan.strategy === 'ET0') {
      const updated = this.getSession(sessionId);
      this.dispatchTrialMessage(updated, trialIndex, inserted.server_mono_ms, null);
    }
    return this.getSession(sessionId);
  }

  openExhibit(
    sessionId: string,
    eventId: string,
    trialIndex: number,
    client: ClientTiming | null,
  ): DerivedSession {
    const s = this.getSession(sessionId);
    if (s.phase === 'EXHIBIT_OPEN' && s.current_trial_index === trialIndex) return s;
    if (s.phase !== 'WALK_STAGE1' || s.current_trial_index !== trialIndex) {
      throw new Error('当前不在等待到达展台阶段，无法展开画作。');
    }
    const tr = s.trials[trialIndex];
    const clearedPendingEt0 = this.clearEt0Handle(`${sessionId}:${trialIndex}`);
    const msg = this.getLatestMessageForTrial(sessionId, trialIndex);
    const crossedIntoExhibit = Boolean(msg && msg.showing);
    this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind: 'exhibit_opened',
      trial_index: trialIndex,
      client,
      data: {
        crossed_into_exhibit: crossedIntoExhibit,
        et0_unfired_on_exhibit_open: clearedPendingEt0 && tr.plan.strategy === 'ET0' && !msg,
      },
    });
    return this.getSession(sessionId);
  }

  /**
   * B 点展台提交：两画二选一 + 自绘大数字键盘输入（2 位顺输 / 5 位倒输）+ 选画/输码分时记录 + 逐位正确率统计
   */
  submitExhibit(
    sessionId: string,
    eventId: string,
    trialIndex: number,
    paintingChoiceSide: SideCode,
    enteredCodeRaw: string,
    splitTiming: ExhibitSplitTimingInput | null,
    client: ClientTiming | null,
  ): DerivedSession {
    const s = this.getSession(sessionId);
    if (s.phase !== 'EXHIBIT_OPEN' || s.current_trial_index !== trialIndex) {
      throw new Error('当前不在展台核对状态，无法提交。');
    }
    if (paintingChoiceSide !== 'left' && paintingChoiceSide !== 'right') {
      throw new Error('请先选择一幅画作。');
    }
    const tr = s.trials[trialIndex];
    const ex = s.snapshot.exhibits[tr.plan.exhibit_id];
    const cleaned = String(enteredCodeRaw || '').replace(/\D/g, '');
    if (cleaned.length !== ex.code_digits) {
      throw new Error(`请输入完整的 ${ex.code_digits} 位数字编号。`);
    }

    const paintingCorrect = paintingChoiceSide === ex.painting_correct_side;
    const codeEval = evaluateEnteredCode(cleaned, ex.expected_input, ex.shown_code, ex.number_rule_mode);
    const bothExactCorrect = paintingCorrect && codeEval.code_exact_correct;

    // 严格在同页浏览器单调时钟下计算选画与输码分时
    const paintingSelectMs = splitTiming
      ? safeBrowserDiff(splitTiming.t_open_mono, splitTiming.t_first_painting_mono)
      : null;
    const paintingToFirstDigitMs = splitTiming
      ? safeBrowserDiff(splitTiming.t_final_painting_mono, splitTiming.t_first_digit_mono)
      : null;
    const digitEntryMs = splitTiming
      ? safeBrowserDiff(splitTiming.t_first_digit_mono, splitTiming.t_submit_mono)
      : null;
    const digitTypingSpanMs = splitTiming
      ? safeBrowserDiff(splitTiming.t_first_digit_mono, splitTiming.t_last_digit_mono)
      : null;
    const exhibitTotalBrowserMs = splitTiming
      ? safeBrowserDiff(splitTiming.t_open_mono, splitTiming.t_submit_mono)
      : null;

    const inserted = this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind: 'exhibit_submitted',
      trial_index: trialIndex,
      client,
      data: {
        exhibit_id: ex.id,
        painting_choice_side: paintingChoiceSide,
        painting_correct: paintingCorrect,
        ...codeEval,
        both_exact_correct: bothExactCorrect,
        painting_select_browser_ms: paintingSelectMs,
        painting_to_first_digit_browser_ms: paintingToFirstDigitMs,
        digit_entry_browser_ms: digitEntryMs,
        digit_typing_span_browser_ms: digitTypingSpanMs,
        exhibit_total_browser_ms: exhibitTotalBrowserMs,
        painting_change_count: splitTiming?.painting_change_count ?? 0,
        backspace_count: splitTiming?.backspace_count ?? 0,
        clear_count: splitTiming?.clear_count ?? 0,
        keystrokes: Array.isArray(splitTiming?.keystrokes) ? splitTiming.keystrokes.slice(0, 60) : [],
      },
    });

    if (inserted.inserted && tr.plan.strategy === 'ET2') {
      this.scheduleEt2Trigger(sessionId, trialIndex, s.et2_delay_ms, inserted.server_mono_ms);
    }
    return this.getSession(sessionId);
  }

  private scheduleEt2Trigger(sessionId: string, trialIndex: number, delayMs: number, boundaryMono: number): void {
    const key = `${sessionId}:${trialIndex}`;
    this.clearEt2Handle(key);
    const nowWall = this.nowWallMs();
    const fireWall = nowWall + delayMs;
    const timers: NodeJS.Timeout[] = [];

    const warmAt = Math.max(0, delayMs - AUDIO_PREWARM_LEAD_MS);
    if (this.mode === 'device' && delayMs >= 300) {
      const warmTimer = setTimeout(() => {
        if (this.closed) return;
        try {
          const cur = this.getSession(sessionId);
          if (cur.phase !== 'WALK_STAGE2' || cur.current_trial_index !== trialIndex) return;
          if (cur.trials[trialIndex]?.et2_cancelled) return;
          this.prewarmTrialCard(cur.trials[trialIndex].plan.stimulus_id, true);
        } catch {
          // ignore
        }
      }, warmAt);
      warmTimer.unref?.();
      timers.push(warmTimer);
    }

    const fireTimer = setTimeout(() => {
      this.et2Handles.delete(key);
      if (this.closed) return;
      try {
        const cur = this.getSession(sessionId);
        if (cur.phase !== 'WALK_STAGE2' || cur.current_trial_index !== trialIndex) return;
        const tr = cur.trials[trialIndex];
        if (!tr || tr.et2_cancelled) return;
        if (this.getLatestMessageForTrial(sessionId, trialIndex)) return;
        this.dispatchTrialMessage(cur, trialIndex, tr.stage1_crossing_mono, boundaryMono);
      } catch {
        // ignore
      }
    }, delayMs);
    fireTimer.unref?.();
    timers.push(fireTimer);

    this.et2Handles.set(key, {
      session_id: sessionId,
      trial_index: trialIndex,
      kind: 'ET2',
      delay_ms: delayMs,
      scheduled_at_wall_ms: nowWall,
      fire_at_wall_ms: fireWall,
      timers,
    });
  }

  cancelPendingEt2(sessionId: string, eventId: string, trialIndex: number, client: ClientTiming | null): DerivedSession {
    const s = this.getSession(sessionId);
    if (s.phase !== 'WALK_STAGE2' || s.current_trial_index !== trialIndex) {
      throw new Error('当前不在第二阶段步行中，无法取消 ET2 自动触发。');
    }
    this.clearEt2Handle(`${sessionId}:${trialIndex}`);
    this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind: 'et2_auto_cancelled',
      trial_index: trialIndex,
      client,
      data: {},
    });
    return this.getSession(sessionId);
  }

  triggerEt2Manually(
    sessionId: string,
    eventId: string,
    trialIndex: number,
    client: ClientTiming | null,
  ): DerivedSession {
    const s = this.getSession(sessionId);
    if (s.phase !== 'WALK_STAGE2' || s.current_trial_index !== trialIndex) {
      throw new Error('当前不在第二阶段步行中，无法触发 ET2。');
    }
    const tr = s.trials[trialIndex];
    if (tr.plan.strategy !== 'ET2') throw new Error('本轮不是 ET2 策略。');
    if (this.getLatestMessageForTrial(sessionId, trialIndex)) return s;
    this.clearEt2Handle(`${sessionId}:${trialIndex}`);
    this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind: 'et2_manual_triggered',
      trial_index: trialIndex,
      client,
      data: {},
    });
    const updated = this.getSession(sessionId);
    this.dispatchTrialMessage(
      updated,
      trialIndex,
      tr.stage1_crossing_mono,
      tr.exhibit_submission?.submitted_mono ?? null,
    );
    return this.getSession(sessionId);
  }

  recordBehaviorMarker(
    sessionId: string,
    eventId: string,
    trialIndex: number,
    marker: BehaviorMarkerKind,
    note: string,
    client: ClientTiming | null,
  ): DerivedSession {
    const s = this.getSession(sessionId);
    if (s.current_trial_index !== trialIndex) throw new Error('试次编号与当前会话不一致。');
    if (!['slowdown', 'stop', 'drift'].includes(marker)) throw new Error('行为标记类型无效。');
    this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind: 'behavior_marked',
      trial_index: trialIndex,
      client,
      data: { marker, phase: s.phase, note: String(note || '').slice(0, 120) },
    });
    return this.getSession(sessionId);
  }

  markArrivalEnd(
    sessionId: string,
    eventId: string,
    trialIndex: number,
    client: ClientTiming | null,
  ): DerivedSession {
    const s = this.getSession(sessionId);
    if (s.phase === 'EVAL_PART1' && s.current_trial_index === trialIndex) return s;
    if (s.phase !== 'WALK_STAGE2' || s.current_trial_index !== trialIndex) {
      throw new Error('请先完成 B 点展台提交并步行至终点后，再进入评价环节。');
    }
    const clearedPending = this.clearEt2Handle(`${sessionId}:${trialIndex}`);
    const msg = this.getLatestMessageForTrial(sessionId, trialIndex);
    const crossedIntoEval = Boolean(msg && msg.showing);
    this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind: 'arrival_end_marked',
      trial_index: trialIndex,
      client,
      data: { crossed_into_eval: crossedIntoEval, et2_unfired_on_arrival: clearedPending },
    });
    return this.getSession(sessionId);
  }

  submitEvalPart1(
    sessionId: string,
    eventId: string,
    trialIndex: number,
    payload: { q1_interference: number; q2_awareness: AwarenessCode; q2_1_choice: string | null },
    client: ClientTiming | null,
  ): DerivedSession {
    const s = this.getSession(sessionId);
    if (s.phase !== 'EVAL_PART1' || s.current_trial_index !== trialIndex) {
      throw new Error('当前不在第一部分评价状态，或第一部分已锁定。');
    }
    const tr = s.trials[trialIndex];
    const stim = s.snapshot.stimuli[tr.plan.stimulus_id];
    const q1 = Number(payload.q1_interference);
    if (!Number.isInteger(q1) || q1 < 1 || q1 > 5) throw new Error('Q1 干扰程度必须为 1–5 的整数。');
    if (!['seen_clear', 'seen_unclear', 'not_seen', 'unsure'].includes(payload.q2_awareness)) {
      throw new Error('Q2 通知察觉选项无效。');
    }

    const aware = payload.q2_awareness === 'seen_clear' || payload.q2_awareness === 'seen_unclear';
    let q21Choice: string | null = null;
    let q21Correct: boolean | null = null;
    let q21Status: EvalPart1Record['q2_1_status'] = 'not_applicable';

    if (aware) {
      const c = String(payload.q2_1_choice ?? '').toUpperCase();
      if (!['A', 'B', 'C', 'D', 'E'].includes(c)) {
        throw new Error('已察觉通知时，请先完成 Q2-1 关键信息获取题。');
      }
      q21Choice = c;
      q21Correct = c === stim.q2_1_correct_option;
      q21Status = q21Correct ? 'correct' : 'wrong';
    }

    this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind: 'eval_part1_submitted',
      trial_index: trialIndex,
      client,
      data: {
        q1_interference: q1,
        q2_awareness: payload.q2_awareness,
        q2_1_shown: aware,
        q2_1_choice: q21Choice,
        q2_1_correct: q21Correct,
        q2_1_status: q21Status,
        overall_info_acquired: aware && q21Correct === true,
      },
    });
    return this.getSession(sessionId);
  }

  submitEvalPart2(
    sessionId: string,
    eventId: string,
    trialIndex: number,
    payload: { q3_acceptability: number; q4_preferred_strategy: StrategyCode },
    client: ClientTiming | null,
  ): DerivedSession {
    const s = this.getSession(sessionId);
    if (s.phase !== 'EVAL_PART2' || s.current_trial_index !== trialIndex) {
      throw new Error('请先锁定并完成第一部分评价，再提交第二部分。');
    }
    const q3 = Number(payload.q3_acceptability);
    if (!Number.isInteger(q3) || q3 < 1 || q3 > 5) throw new Error('Q3 可接受度必须为 1–5 的整数。');
    if (!['ET0', 'ET2', 'ET3'].includes(payload.q4_preferred_strategy)) {
      throw new Error('Q4 期望处理方式选项无效。');
    }

    this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind: 'eval_part2_submitted',
      trial_index: trialIndex,
      client,
      data: { q3_acceptability: q3, q4_preferred_strategy: payload.q4_preferred_strategy },
    });

    const updated = this.getSession(sessionId);
    if (updated.phase === 'TRIAL_CONTEXT') {
      const nextTrial = updated.trials[updated.current_trial_index];
      if (nextTrial && nextTrial.plan.strategy !== 'ET3') {
        this.prewarmTrialCard(nextTrial.plan.stimulus_id, false);
      }
    }
    return updated;
  }

  submitNasaTlx(
    sessionId: string,
    eventId: string,
    scores: Record<string, unknown>,
    client: ClientTiming | null,
  ): DerivedSession {
    const s = this.getSession(sessionId);
    if (s.phase !== 'NASA_TLX') throw new Error('当前不在 NASA-TLX 填写阶段。');
    const clean = {} as Record<NasaTlxItemSpec['key'], number>;
    for (const item of NASA_TLX_ITEMS) {
      const v = Number(scores[item.key]);
      if (!Number.isInteger(v) || v < 1 || v > 5) throw new Error(`请完成「${item.label}」1–5 评分。`);
      clean[item.key] = v;
    }
    this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind: 'nasa_tlx_submitted',
      trial_index: null,
      client,
      data: { scores: clean },
    });
    return this.getSession(sessionId);
  }

  // ---------- Glasses Dispatch, Y-Key Dismiss & Device Polling ----------

  private dispatchTrialMessage(
    session: DerivedSession,
    trialIndex: number,
    virtualArrivalMono: number | null,
    boundaryMono: number | null,
  ): void {
    const trial = session.trials[trialIndex];
    const stim = session.snapshot.stimuli[trial.plan.stimulus_id];
    const requestId = `${session.session_id}-t${trialIndex}-${trial.plan.stimulus_id}`;

    if (this.db.prepare('SELECT 1 FROM dyn_messages WHERE request_id=?').get(requestId)) return;

    const status = this.adapter.getStatus();
    const deviceId = status.source === 'device' ? (status.device_id ?? null) : null;
    const renderMode = session.snapshot.render_mode ?? this.renderMode;
    const widthPx = session.snapshot.card_width_px ?? this.cardWidthPx;
    const asset = this.cardAssets.get(stim.id) ?? null;
    const useImage = renderMode === 'image' && Boolean(this.adapter.sendImage);
    const renderTypeLabel = useImage ? 'image' : renderMode === 'image' && this.mode === 'mock' ? 'image_mock' : 'text';
    const wall = this.nowWallIso();
    const mono = this.nowMono();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          `INSERT INTO dyn_messages(
            request_id, session_id, trial_index, is_test, condition_code, strategy, stimulus_id,
            text, duration_ms, display_mode, device_id, server_run_id,
            virtual_arrival_mono, boundary_received_mono, created_wall_utc, created_mono_ms
          ) VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          requestId,
          session.session_id,
          trialIndex,
          trial.plan.condition_code,
          trial.plan.strategy,
          stim.id,
          stim.glasses_text,
          session.snapshot.display_duration_ms,
          session.snapshot.display_mode,
          deviceId,
          this.serverRunId,
          virtualArrivalMono,
          boundaryMono,
          wall,
          mono,
        );
      this.appendMessageLog(requestId, 'send_requested', {
        source: status.source,
        device_id: deviceId,
        load_condition: session.load_condition,
        trial_index: trialIndex,
        strategy: trial.plan.strategy,
        render_type: renderTypeLabel,
        image_sha256: asset?.sha256 ?? null,
        image_width_px: renderMode === 'image' ? widthPx : null,
        card_scale: renderMode === 'image' ? scaleFromWidthPx(widthPx) : null,
      });
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    if (useImage && !asset) {
      this.appendMessageLog(requestId, 'failed', { source: status.source, error: `card_png_missing:${stim.id}` });
      return;
    }

    const req: GlassesRequest = {
      request_id: requestId,
      session_id: session.session_id,
      participant_id: session.participant_id,
      stage_id: `${session.load_condition}-T${trialIndex}-${trial.plan.strategy}`,
      message_id: stim.id,
      text: stim.glasses_text,
      duration_ms: session.snapshot.display_duration_ms,
      display_mode: session.snapshot.display_mode,
      ...(deviceId ? { device_id: deviceId } : {}),
    };

    this.sendRequestAsync(req, useImage && asset ? { asset, widthPx } : null);
  }

  sendManualTestMessage(input?: string | { stimulusId?: string; text?: string }) {
    if (this.hasActiveFormalTrial()) throw new Error('当前有正在进行的正式行走试次，禁止发送手动测试消息。');
    if (this.getActiveShowingMessage()) throw new Error('眼镜当前仍有未结束的消息，请先按 Y 键关闭或等待自动隐藏。');

    if (this.mode === 'device') {
      this.cardLoadResult = loadUnifiedCardCatalog(this.mlCardsDir, this.mhCardsDir);
      const problem = this.deviceProblem();
      if (problem) throw new Error(`眼镜未就绪：${problem}`);
    }

    const customText = typeof input === 'string' ? input : input?.text;
    const requestedStimId = typeof input === 'object' && input?.stimulusId ? String(input.stimulusId).trim() : 'ML-P0';
    const asset = this.cardAssets.get(requestedStimId) ?? null;
    if (this.mode === 'device' && this.renderMode === 'image' && !asset) {
      throw new Error(`卡片图片尚未导入：${requestedStimId}.png`);
    }
    const stim = STIMULUS_BY_ID.get(requestedStimId) ?? null;
    const text = (
      customText?.trim() ||
      stim?.glasses_text ||
      '系统提示｜练习通知\n请扫视本条测试通知，读完后请按手中按键关闭。'
    ).slice(0, 200);
    const requestId = `dyn-manual-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`;
    const status = this.adapter.getStatus();
    const deviceId = status.source === 'device' ? (status.device_id ?? null) : null;
    const widthPx = this.cardWidthPx;
    const useImage = this.renderMode === 'image' && Boolean(this.adapter.sendImage) && Boolean(asset);
    const renderTypeLabel = useImage ? 'image' : this.renderMode === 'image' && this.mode === 'mock' ? 'image_mock' : 'text';

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          `INSERT INTO dyn_messages(
            request_id, session_id, trial_index, is_test, condition_code, strategy, stimulus_id,
            text, duration_ms, display_mode, device_id, server_run_id,
            virtual_arrival_mono, boundary_received_mono, created_wall_utc, created_mono_ms
          ) VALUES (?, '__manual__', -1, 1, 'MANUAL-TEST', 'MANUAL', ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
        )
        .run(
          requestId,
          stim?.id ?? 'MANUAL',
          text,
          DISPLAY_DURATION_MS,
          DISPLAY_MODE,
          deviceId,
          this.serverRunId,
          this.nowWallIso(),
          this.nowMono(),
        );
      this.appendMessageLog(requestId, 'send_requested', {
        source: status.source,
        device_id: deviceId,
        manual: true,
        render_type: renderTypeLabel,
        image_sha256: asset?.sha256 ?? null,
        image_width_px: this.renderMode === 'image' ? widthPx : null,
        card_scale: this.renderMode === 'image' ? scaleFromWidthPx(widthPx) : null,
      });
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    const req: GlassesRequest = {
      request_id: requestId,
      session_id: '__manual__',
      participant_id: 'ADMIN',
      stage_id: 'DYN-MANUAL-TEST',
      message_id: stim?.id ?? 'MANUAL',
      text,
      duration_ms: DISPLAY_DURATION_MS,
      display_mode: DISPLAY_MODE,
      ...(deviceId ? { device_id: deviceId } : {}),
    };
    this.sendRequestAsync(req, useImage && asset ? { asset, widthPx } : null);
    return {
      request_id: requestId,
      stimulus_id: stim?.id ?? 'MANUAL',
      text,
      render_type: renderTypeLabel,
      image_width_px: this.renderMode === 'image' ? widthPx : null,
      card_scale: this.renderMode === 'image' ? scaleFromWidthPx(widthPx) : null,
      image_sha256: asset?.sha256 ?? null,
    };
  }

  private sendRequestAsync(
    req: GlassesRequest,
    imageSpec: { asset: CardImageAsset; widthPx: number } | null = null,
  ): void {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('send_timeout')), SEND_TIMEOUT_MS);
    timer.unref?.();

    const op = (async () => {
      this.appendMessageLog(req.request_id, 'send_called', {
        source: this.adapter.getStatus().source,
        device_id: req.device_id ?? null,
        render_type: imageSpec ? 'image' : 'text',
        image_sha256: imageSpec?.asset.sha256 ?? null,
        image_width_px: imageSpec?.widthPx ?? null,
      });
      try {
        const sendOpts = { signal: controller.signal, deadline: Date.now() + SEND_TIMEOUT_MS };
        const receipt: GlassesReceipt =
          imageSpec && this.adapter.sendImage
            ? await this.adapter.sendImage(req, imageSpec.asset, imageSpec.widthPx, sendOpts)
            : await this.adapter.send(req, sendOpts);
        this.appendMessageLog(req.request_id, receipt.status, {
          source: receipt.source,
          t_send: receipt.t_send,
          t_ack: receipt.t_ack,
          t_display: receipt.t_display,
          t_hide: receipt.t_hide,
          display_time_source: receipt.display_time_source,
          error: receipt.error,
          evidence: receipt.evidence ?? null,
        });
      } catch (err) {
        const delivery = err instanceof PreSendError ? err.delivery : sendErrorDelivery(err);
        const reason = err instanceof Error ? err.message : String(err);
        this.appendMessageLog(req.request_id, delivery, { source: this.adapter.getStatus().source, error: reason });
      } finally {
        clearTimeout(timer);
      }
    })();

    this.track(op);
  }

  async dismissActiveMessage(eventId: string, key: string, client: ClientTiming | null) {
    const cleanKey = String(key || 'Y').toUpperCase();
    if (cleanKey !== 'Y') throw new Error('仅允许使用 Y 键关闭通知（N 键已锁定防误触）。');

    const t0 = this.nowMono();
    const nowIso = this.nowWallIso();
    this.keypad.total_y_count += 1;
    this.keypad.last_y_wall_iso = nowIso;

    const active = this.getActiveShowingMessage();
    if (!active) {
      this.keypad.last_y_action = 'idle_test';
      this.keypad.last_y_status = 'no_active_message';
      this.keypad.last_y_round_trip_ms = 0;
      this.keypad.last_y_request_id = null;
      return {
        action: 'idle_test' as const,
        status: 'no_active_message',
        request_id: null,
        round_trip_ms: 0,
        keypad: this.getKeypadTelemetry(),
      };
    }

    const reqId = active.record.request_id;
    let status = 'already_dismissed';
    if (!active.record.is_test && active.record.session_id !== '__manual__') {
      const res = await this.dismissTrialMessage(active.record.session_id, eventId, active.record.trial_index, client);
      status = res.status;
    } else {
      const res = await this.dismissManualMessage(reqId);
      status = res.status;
    }

    const rtt = Math.max(0, Math.round(this.nowMono() - t0));
    const ok = status === 'dismiss_confirm_accepted' || status === 'already_dismissed' || status === 'dismiss_after_hidden';
    this.keypad.last_y_action = ok ? 'dismissed' : 'failed';
    this.keypad.last_y_status = status;
    this.keypad.last_y_round_trip_ms = rtt;
    this.keypad.last_y_request_id = reqId;
    return {
      action: ok ? ('dismissed' as const) : ('failed' as const),
      status,
      request_id: reqId,
      round_trip_ms: rtt,
      keypad: this.getKeypadTelemetry(),
    };
  }

  recordIgnoredKeyN(eventId: string, client: ClientTiming | null): { keypad: KeypadTelemetry } {
    this.keypad.total_n_ignored_count += 1;
    this.keypad.last_n_wall_iso = this.nowWallIso();
    const activeId = this.getActiveSessionId();
    if (activeId) {
      try {
        const s = this.getSession(activeId);
        if (s.phase === 'WALK_STAGE1' || s.phase === 'EXHIBIT_OPEN' || s.phase === 'WALK_STAGE2') {
          this.insertEventRaw(activeId, {
            event_id: eventId,
            kind: 'key_n_ignored',
            trial_index: s.current_trial_index,
            client,
            data: { key: 'N', phase: s.phase },
          });
        }
      } catch {
        // ignore
      }
    }
    return { keypad: this.getKeypadTelemetry() };
  }

  async dismissTrialMessage(sessionId: string, eventId: string, trialIndex: number, client: ClientTiming | null) {
    this.requireSessionRow(sessionId);
    const evRes = this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind: 'user_dismiss_key',
      trial_index: trialIndex,
      client,
      data: { key: 'Y' },
    });

    const msg = this.getLatestMessageForTrial(sessionId, trialIndex);
    if (!msg) return { recorded: evRes.inserted, status: 'no_message_for_trial', request_id: null };

    const reqId = msg.record.request_id;
    if (msg.dismissed) return { recorded: evRes.inserted, status: 'already_dismissed', request_id: reqId };
    if (msg.hidden_event) {
      this.appendMessageLog(reqId, 'dismiss_after_hidden', { event_id: eventId });
      return { recorded: evRes.inserted, status: 'dismiss_after_hidden', request_id: reqId };
    }
    if (!this.adapter.confirm) {
      this.appendMessageLog(reqId, 'dismiss_adapter_no_confirm', { event_id: eventId });
      return { recorded: evRes.inserted, status: 'adapter_no_confirm', request_id: reqId };
    }
    return this.executeConfirm(reqId, msg.record.device_id ?? undefined, eventId);
  }

  async dismissManualMessage(requestId: string): Promise<{ status: string }> {
    const row = this.db.prepare('SELECT * FROM dyn_messages WHERE request_id=?').get(requestId) as any;
    if (!row) throw new Error('未找到对应的消息记录。');
    const res = await this.executeConfirm(requestId, row.device_id ?? undefined, `manual-dismiss-${Date.now()}`);
    return { status: res.status };
  }

  private async executeConfirm(requestId: string, deviceId: string | undefined, triggerEventId: string) {
    this.appendMessageLog(requestId, 'dismiss_confirm_requested', { event_id: triggerEventId });
    if (this.mode === 'device') {
      await this.pollDevice().catch(() => {});
      const freshRow = this.db.prepare('SELECT * FROM dyn_messages WHERE request_id=?').get(requestId) as any;
      if (freshRow) {
        const fresh = this.summarizeMessage({ ...freshRow, is_test: Boolean(freshRow.is_test) });
        if (fresh.hidden_event) {
          this.appendMessageLog(requestId, 'dismiss_after_hidden', { event_id: triggerEventId });
          return { recorded: true, status: 'dismiss_after_hidden', request_id: requestId };
        }
      }
    }

    const tryConfirm = async () =>
      this.adapter.confirm!({ request_id: requestId, ...(deviceId ? { device_id: deviceId } : {}) });

    try {
      await tryConfirm();
      this.appendMessageLog(requestId, 'dismiss_confirm_accepted', { event_id: triggerEventId });
      if (this.mode === 'device') void this.track(this.pollDevice().catch(() => {}));
      return { recorded: true, status: 'dismiss_confirm_accepted', request_id: requestId };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      if (this.mode === 'device' && reason.includes('device_not_confirmable')) {
        for (const delayMs of [150, 220]) {
          this.appendMessageLog(requestId, 'dismiss_before_drawn_retry', {
            event_id: triggerEventId,
            error: reason,
            retry_delay_ms: delayMs,
          });
          await new Promise((r) => setTimeout(r, delayMs));
          await this.pollDevice().catch(() => {});
          try {
            await tryConfirm();
            this.appendMessageLog(requestId, 'dismiss_confirm_accepted', {
              event_id: triggerEventId,
              retried: true,
              retry_delay_ms: delayMs,
            });
            void this.track(this.pollDevice().catch(() => {}));
            return { recorded: true, status: 'dismiss_confirm_accepted', request_id: requestId };
          } catch (errRetry) {
            const reasonRetry = errRetry instanceof Error ? errRetry.message : String(errRetry);
            if (!reasonRetry.includes('device_not_confirmable')) {
              this.appendMessageLog(requestId, 'dismiss_confirm_failed', {
                event_id: triggerEventId,
                error: reasonRetry,
                retried: true,
              });
              return { recorded: true, status: 'dismiss_confirm_failed', request_id: requestId };
            }
          }
        }
        this.appendMessageLog(requestId, 'dismiss_confirm_failed', {
          event_id: triggerEventId,
          error: reason,
          retried: true,
        });
        return { recorded: true, status: 'dismiss_confirm_failed', request_id: requestId };
      }
      this.appendMessageLog(requestId, 'dismiss_confirm_failed', { event_id: triggerEventId, error: reason });
      return { recorded: true, status: 'dismiss_confirm_failed', request_id: requestId };
    }
  }

  async pollDevice(): Promise<void> {
    if (!this.adapter.pollEvents) return;
    if (this.pollingPromise) return this.pollingPromise;
    this.pollingPromise = (async () => {
      try {
        await this.adapter.pollEvents!((ev: GlassesEvent) => {
          this.recordDeviceEvent(ev);
        });
      } catch {
        // ignore
      }
    })();
    try {
      await this.pollingPromise;
    } finally {
      this.pollingPromise = undefined;
    }
  }

  recordDeviceEvent(ev: GlassesEvent): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO dyn_device_events(
          event_id, request_id, device_id, kind, device_wall_ms, device_monotonic_ms,
          clock_id, server_run_id, server_received_mono, server_received_wall, raw_json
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
        this.nowMono(),
        this.nowWallIso(),
        JSON.stringify(ev),
      );
  }

  getCollisionAudit() {
    return runCollisionAudit();
  }

  deviceProblem(): string | null {
    if (this.mode !== 'device') return null;
    if (this.renderMode === 'image') {
      if (this.cardLoadResult.missing.length > 0) {
        return `缺少通知卡片素材（${this.cardLoadResult.missing.length} 张）：${this.cardLoadResult.missing.join(', ')}`;
      }
      if (this.cardLoadResult.invalid.length > 0) {
        return `卡片素材无效：${this.cardLoadResult.invalid.map((x) => `${x.stimulus_id}(${x.reason})`).join('; ')}`;
      }
    }
    const st = this.adapter.getStatus();
    if (!st.connected) return st.error || '眼镜尚未连接（请检查无线 Wi-Fi ADB 或数据线）';
    if (!st.ready) {
      return st.error || '共享显示端未位于前台（可点「唤醒眼镜显示端」自动恢复）';
    }
    const caps = st.capabilities;
    if (!caps) return '未读取到眼镜显示端能力清单';
    if (this.renderMode === 'image') {
      if (!st.image_protocol || !caps.commands.includes('show_image') || !caps.commands.includes('prepare_image')) {
        return '当前显示端不支持图片卡片协议（需要 v2.4.1 共享显示端）';
      }
    } else if (!caps.commands.includes('show_text')) {
      return '眼镜显示端不支持 show_text';
    }
    if (!caps.display_modes.includes('timed_confirmable')) return '眼镜显示端不支持按键提前关闭';
    if (!caps.tone || !caps.tone_presets?.includes('notification')) return '眼镜显示端不支持提示音';
    if (DISPLAY_DURATION_MS < caps.text_duration_ms.min || DISPLAY_DURATION_MS > caps.text_duration_ms.max) {
      return `眼镜显示端不支持 ${DISPLAY_DURATION_MS}ms 显示时长`;
    }
    return null;
  }
}
