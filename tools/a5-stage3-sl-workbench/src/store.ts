import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { PreSendError, sendErrorDelivery } from '@a5/glasses/contracts.ts';
import type { GlassesEvent, GlassesReceipt, GlassesRequest } from '@a5/glasses/contracts.ts';
import {
  ALLOWED_PARTICIPANTS,
  CONTEXT_MIN_READ_MS,
  DEFAULT_ET0_ROW3_DELAY_MS,
  DEFAULT_STAGE_LIMIT_SEC,
  DISPLAY_DURATION_MS,
  DISPLAY_MODE,
  EXPERIMENT_ID,
  MATERIAL_VERSION,
  NASA_TLX_ITEMS,
  Q1_INTERFERENCE,
  Q2_AWARENESS,
  Q3_ACCEPTABILITY,
  Q4_PREFERRED_STRATEGIES,
  ROWS_PER_STAGE,
  SL_ROLE_CARD,
  STIMULUS_BY_ID,
  STRATEGY_DISCLOSURE_TEXT,
  TASK_SET_BY_ID,
  buildSlPlanForParticipant,
  computeNasaTlxWorkloadMean,
  materialHash,
  type AwarenessCode,
  type InventorySetSpec,
  type NasaTlxItemSpec,
  type PlannedTrial,
  type SlStimulus,
  type StrategyCode,
} from './content.ts';
import {
  CARDS_DIR,
  DEFAULT_CARD_WIDTH_PX,
  FIGMA_CARD_BASE_WIDTH_PX,
  MAX_CARD_WIDTH_PX,
  MIN_CARD_WIDTH_PX,
  loadCardAssetCatalog,
  normalizeCardWidthPx,
  scaleFromWidthPx,
  type CardAssetLoadResult,
  type CardImageAsset,
} from './card-assets.ts';
import type { Stage3GlassesAdapter, SyncAllCardsResult } from './image-glasses.ts';

export interface Clock {
  wall(): number;
  mono(): number;
}
export const systemClock: Clock = { wall: () => Date.now(), mono: () => performance.now() };

export const SEND_TIMEOUT_MS = 7000;
export const DEVICE_HIDE_GRACE_MS = 5000;

export type SessionPhase =
  | 'INTRO'
  | 'TRIAL_CONTEXT'
  | 'TRIAL_STAGE1'
  | 'TRIAL_TRANSITION'
  | 'TRIAL_STAGE2'
  | 'TRIAL_EVAL'
  | 'NASA_TLX'
  | 'COMPLETED';

export interface ClientTiming {
  page_id: string;
  mono_ms: number;
  wall_ms: number;
}

export interface StoredEvent {
  id: number;
  session_id: string;
  seq: number;
  event_id: string;
  kind: string;
  trial_index: number | null;
  stage_index: number | null;
  row_index: number | null;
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
  message_generated_mono: number | null;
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

export interface RowRecord {
  row_index: number;
  initial_value: number | null;
  submitted_value: number | null;
  revision_count: number;
  expected_answer: number;
  correct: boolean;
  status: 'answered' | 'blank';
  first_input_client_page_id: string | null;
  first_input_client_mono_ms: number | null;
  submit_client_page_id: string | null;
  submit_client_mono_ms: number | null;
  submit_server_elapsed_ms: number;
}

export interface TrialState {
  plan: PlannedTrial;
  context_started_server_ms: number | null;
  stage1_started_server_ms: number | null;
  stage1_ended_server_ms: number | null;
  stage1_rows: (RowRecord | null)[];
  transition_started_server_ms: number | null;
  stage2_started_server_ms: number | null;
  stage2_ended_server_ms: number | null;
  stage2_rows: (RowRecord | null)[];
  message_generated_mono: number | null;
  message_generated_run_id: string | null;
  boundary_received_mono: number | null;
  boundary_received_run_id: string | null;
  dismiss_events: {
    event_id: string;
    client_page_id: string | null;
    client_mono_ms: number | null;
    server_elapsed_ms: number;
  }[];
  first_input_after_dismiss: {
    client_page_id: string;
    client_mono_ms: number;
    stage_index: number;
    row_index: number;
  } | null;
  first_stage2_input_client_page_id: string | null;
  first_stage2_input_client_mono_ms: number | null;
  eval_result: {
    q1_interference: number;
    q2_awareness: AwarenessCode;
    q2_1_shown: boolean;
    q2_1_choice: string | null;
    q2_1_correct: boolean | null;
    q3_acceptability: number;
    q4_preferred_strategy: StrategyCode;
    submitted_server_ms: number;
  } | null;
  anomalies: string[];
}

export interface SessionSnapshot {
  material_version: string;
  material_hash: string;
  experiment_id: string;
  participant_id: string;
  stage_limit_sec: number;
  display_duration_ms: number;
  display_mode: typeof DISPLAY_MODE;
  et0_row3_delay_ms: number;
  render_mode: 'image' | 'text';
  card_width_px: number;
  card_scale: number;
  card_assets: Record<string, { sha256: string; source_width: number; source_height: number }>;
  plan: PlannedTrial[];
  stimuli: Record<string, SlStimulus>;
  task_sets: Record<string, InventorySetSpec>;
}

export interface DerivedSession {
  session_id: string;
  participant_id: string;
  created_at_wall: string;
  created_at_mono: number;
  created_run_id: string;
  stage_limit_sec: number;
  deleted: boolean;
  phase: SessionPhase;
  current_trial_index: number;
  /** 0..5 表示当前待填写行；6 表示本阶段全部 6 行已确认，等待点击「提交并继续 / 完成本轮任务」 */
  current_row_index: number;
  snapshot: SessionSnapshot;
  trials: TrialState[];
  nasa_tlx: {
    scores: Record<NasaTlxItemSpec['key'], number>;
    workload_mean: number;
    submitted_server_ms: number;
  } | null;
  completed_at_wall: string | null;
}

export interface Stage3SlStoreOptions {
  renderMode?: 'image' | 'text';
  cardWidthPx?: number;
  cardsDir?: string;
  /** ET0 即时介入触发延时（进入第 1 阶段第 3 行后的毫秒数，定稿默认 1000ms） */
  et0DelayMs?: number;
}

export class Stage3SlStore {
  readonly db: DatabaseSync;
  readonly adapter: Stage3GlassesAdapter;
  readonly mode: 'mock' | 'device';
  readonly renderMode: 'image' | 'text';
  readonly cardsDir: string;
  readonly et0DelayMs: number;
  readonly serverRunId: string;
  private cardLoadResult: CardAssetLoadResult;
  private cardWidthPx: number;
  private readonly clock: Clock;
  private readonly pendingOps = new Set<Promise<unknown>>();
  private readonly et0Timers = new Map<string, NodeJS.Timeout[]>();
  private pollingPromise?: Promise<void>;
  private closed = false;

  constructor(
    dbPath: string,
    adapter: Stage3GlassesAdapter,
    mode: 'mock' | 'device',
    clock: Clock = systemClock,
    options: Stage3SlStoreOptions = {},
  ) {
    this.adapter = adapter;
    this.mode = mode;
    this.clock = clock;
    this.cardsDir = options.cardsDir ?? CARDS_DIR;
    this.cardLoadResult = loadCardAssetCatalog(this.cardsDir);
    this.renderMode = options.renderMode ?? (mode === 'device' ? (adapter.sendImage ? 'image' : 'text') : 'image');
    this.cardWidthPx = normalizeCardWidthPx(options.cardWidthPx ?? DEFAULT_CARD_WIDTH_PX);
    this.et0DelayMs =
      options.et0DelayMs !== undefined && Number.isInteger(options.et0DelayMs) && options.et0DelayMs >= 0
        ? options.et0DelayMs
        : DEFAULT_ET0_ROW3_DELAY_MS;
    this.serverRunId = randomUUID().slice(0, 12);
    this.db = new DatabaseSync(dbPath);

    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=FULL;
      PRAGMA foreign_keys=ON;

      CREATE TABLE IF NOT EXISTS sl_sessions (
        session_id TEXT PRIMARY KEY,
        participant_id TEXT NOT NULL,
        material_version TEXT NOT NULL,
        material_hash TEXT NOT NULL,
        stage_limit_sec INTEGER NOT NULL,
        created_at_wall TEXT NOT NULL,
        created_at_mono REAL NOT NULL,
        server_run_id TEXT NOT NULL,
        snapshot_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sl_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL REFERENCES sl_sessions(session_id),
        seq INTEGER NOT NULL,
        event_id TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL,
        trial_index INTEGER,
        stage_index INTEGER,
        row_index INTEGER,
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

      CREATE TABLE IF NOT EXISTS sl_messages (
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
        message_generated_mono REAL,
        boundary_received_mono REAL,
        created_wall_utc TEXT NOT NULL,
        created_mono_ms REAL NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sl_message_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_id TEXT NOT NULL REFERENCES sl_messages(request_id),
        kind TEXT NOT NULL,
        server_run_id TEXT NOT NULL,
        server_mono_ms REAL NOT NULL,
        server_wall_utc TEXT NOT NULL,
        data_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sl_device_events (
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

      CREATE TABLE IF NOT EXISTS sl_deleted_sessions (
        session_id TEXT PRIMARY KEY REFERENCES sl_sessions(session_id),
        deleted_at TEXT NOT NULL
      );
    `);

    for (const table of ['sl_events', 'sl_messages', 'sl_message_log', 'sl_device_events', 'sl_deleted_sessions']) {
      this.db.exec(`
        CREATE TRIGGER IF NOT EXISTS ${table}_no_update BEFORE UPDATE ON ${table}
        BEGIN SELECT RAISE(ABORT, '${table} 只追加，禁止更新'); END;
        CREATE TRIGGER IF NOT EXISTS ${table}_no_delete BEFORE DELETE ON ${table}
        BEGIN SELECT RAISE(ABORT, '${table} 只追加，禁止删除'); END;
      `);
    }
    this.db.exec(`
      CREATE TRIGGER IF NOT EXISTS sl_sessions_no_delete BEFORE DELETE ON sl_sessions
      BEGIN SELECT RAISE(ABORT, 'sl_sessions 禁止物理删除，请软删除'); END;
    `);

    const allMsgs = this.db.prepare('SELECT request_id FROM sl_messages').all() as { request_id: string }[];
    for (const row of allMsgs) {
      const logs = this.getMessageLogs(row.request_id);
      const lastDelivery = this.extractDeliveryStatus(logs, this.getDeviceEventsForRequest(row.request_id));
      if (lastDelivery === 'send_requested') {
        this.appendMessageLog(row.request_id, 'unknown', {
          reason: 'server_restarted_delivery_unknown',
          retry: false,
        });
      }
    }
  }

  get cardAssets(): ReadonlyMap<string, CardImageAsset> {
    return this.cardLoadResult.assets;
  }

  reloadCardAssets(): CardAssetLoadResult {
    this.cardLoadResult = loadCardAssetCatalog(this.cardsDir);
    return this.cardLoadResult;
  }

  private nowWallIso(): string {
    return new Date(this.clock.wall()).toISOString();
  }

  private nowMono(): number {
    return this.clock.mono();
  }

  private track(promise: Promise<unknown>): void {
    this.pendingOps.add(promise);
    void promise.finally(() => this.pendingOps.delete(promise));
  }

  async flushPending(): Promise<void> {
    while (this.pendingOps.size > 0) {
      await Promise.allSettled([...this.pendingOps]);
    }
  }

  private clearEt0Timers(key: string): void {
    const timers = this.et0Timers.get(key);
    if (!timers) return;
    for (const t of timers) clearTimeout(t);
    this.et0Timers.delete(key);
  }

  private clearSessionEt0Timers(sessionId: string): void {
    const prefix = `${sessionId}:`;
    for (const key of [...this.et0Timers.keys()]) {
      if (key.startsWith(prefix)) this.clearEt0Timers(key);
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const timers of this.et0Timers.values()) {
      for (const t of timers) clearTimeout(t);
    }
    this.et0Timers.clear();
    await this.flushPending();
    this.db.close();
  }

  private appendMessageLog(requestId: string, kind: string, data: Record<string, unknown>): void {
    this.db
      .prepare(
        'INSERT INTO sl_message_log(request_id, kind, server_run_id, server_mono_ms, server_wall_utc, data_json) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(requestId, kind, this.serverRunId, this.nowMono(), this.nowWallIso(), JSON.stringify(data));
  }

  getMessageLogs(requestId: string): MessageLogEntry[] {
    const rows = this.db.prepare('SELECT * FROM sl_message_log WHERE request_id=? ORDER BY id').all(requestId) as any[];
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
      .prepare('SELECT * FROM sl_device_events WHERE request_id=? ORDER BY device_monotonic_ms, event_id')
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
    const DELIVERY_KINDS = new Set(['send_requested', 'accepted', 'failed', 'not_sent', 'unacknowledged', 'unknown']);
    let status = 'none';
    for (const l of logs) {
      if (DELIVERY_KINDS.has(l.kind)) status = l.kind;
    }
    for (const de of devEvents) {
      if (de.kind === 'failed' || de.kind === 'cue_failed') status = 'failed';
      else if (['send_requested', 'unacknowledged', 'unknown'].includes(status) && (de.kind === 'accepted' || de.kind === 'drawn')) {
        status = 'accepted';
      }
    }
    return status;
  }

  summarizeMessage(record: MessageRecord): MessageStatusSummary {
    const logs = this.getMessageLogs(record.request_id);
    const devEvents = this.getDeviceEventsForRequest(record.request_id);
    const deliveryStatus = this.extractDeliveryStatus(logs, devEvents);

    const reqLog = logs.find((l) => l.kind === 'send_requested') ?? null;
    const sendCallLog = logs.find((l) => l.kind === 'send_called') ?? reqLog;
    const receiptLog = logs.find((l) => ['accepted', 'failed', 'not_sent', 'unacknowledged'].includes(l.kind)) ?? null;
    const source = (receiptLog?.data?.source as 'mock' | 'device' | undefined) ?? (reqLog?.data?.source as 'mock' | 'device' | undefined) ?? null;
    const error = (receiptLog?.data?.error as string | null | undefined) ?? null;

    const drawnEvent = devEvents.find((e) => e.kind === 'drawn') ?? null;
    const cueEvent = devEvents.find((e) => e.kind === 'cue_started') ?? null;
    const confirmedEvent = devEvents.find((e) => e.kind === 'confirmed') ?? null;
    const hiddenEvent = devEvents.find((e) => e.kind === 'hidden') ?? null;
    const failedEvent = devEvents.find((e) => e.kind === 'failed') ?? null;

    const dismissLog = [...logs].reverse().find((l) => l.kind.startsWith('dismiss_')) ?? null;
    const dismissStatus = dismissLog ? dismissLog.kind : null;
    const dismissed = Boolean(confirmedEvent || dismissLog?.kind === 'dismiss_confirm_accepted');

    let showing = false;
    if (['send_requested', 'accepted'].includes(deliveryStatus) && !hiddenEvent && !failedEvent && !dismissed) {
      if (sendCallLog && sendCallLog.server_run_id === this.serverRunId) {
        const ageMs = this.nowMono() - sendCallLog.server_mono_ms;
        if (ageMs >= 0 && ageMs < record.duration_ms + DEVICE_HIDE_GRACE_MS) {
          showing = true;
        }
      }
    }

    return {
      record,
      delivery_status: deliveryStatus,
      source,
      error,
      showing,
      dismissed,
      dismiss_status: dismissStatus,
      send_called_mono: sendCallLog?.server_mono_ms ?? null,
      send_called_run_id: sendCallLog?.server_run_id ?? null,
      drawn_event: drawnEvent,
      cue_event: cueEvent,
      confirmed_event: confirmedEvent,
      hidden_event: hiddenEvent,
      failed_event: failedEvent,
      logs,
      device_events: devEvents,
    };
  }

  getMessagesForSession(sessionId: string): MessageStatusSummary[] {
    const rows = this.db.prepare('SELECT * FROM sl_messages WHERE session_id=? ORDER BY trial_index, rowid ASC').all(sessionId) as any[];
    return rows.map((r) => this.summarizeMessage({ ...r, is_test: Boolean(r.is_test) }));
  }

  getLatestMessageForTrial(sessionId: string, trialIndex: number): MessageStatusSummary | null {
    const row = this.db
      .prepare('SELECT * FROM sl_messages WHERE session_id=? AND trial_index=? AND is_test=0 ORDER BY rowid DESC LIMIT 1')
      .get(sessionId, trialIndex) as any;
    return row ? this.summarizeMessage({ ...row, is_test: false }) : null;
  }

  getActiveShowingMessage(): MessageStatusSummary | null {
    const rows = this.db.prepare('SELECT * FROM sl_messages ORDER BY rowid DESC LIMIT 10').all() as any[];
    for (const r of rows) {
      const summary = this.summarizeMessage({ ...r, is_test: Boolean(r.is_test) });
      if (summary.showing) return summary;
    }
    return null;
  }

  getLatestManualTestSummary(): MessageStatusSummary | null {
    const row = this.db.prepare('SELECT * FROM sl_messages WHERE is_test=1 ORDER BY rowid DESC LIMIT 1').get() as any;
    return row ? this.summarizeMessage({ ...row, is_test: true }) : null;
  }

  getCardDisplayConfig() {
    // 若尚有未导完的卡片，在后台查询时自动轻扫一次目录，Codex 导完后无需重启即可自动发现
    if (this.cardLoadResult.missing_ids.length > 0 || this.cardLoadResult.invalid_errors.length > 0) {
      this.reloadCardAssets();
    }
    const syncedSet = new Set(this.adapter.getSyncedShas?.() ?? []);
    const preparedSet = new Set(this.adapter.getPreparedLru?.() ?? []);
    return {
      render_mode: this.renderMode,
      base_width_px: FIGMA_CARD_BASE_WIDTH_PX,
      width_px: this.cardWidthPx,
      scale: scaleFromWidthPx(this.cardWidthPx),
      min_width_px: MIN_CARD_WIDTH_PX,
      max_width_px: MAX_CARD_WIDTH_PX,
      loaded_count: this.cardLoadResult.assets.size,
      total_cards: this.cardLoadResult.total_expected,
      missing_ids: [...this.cardLoadResult.missing_ids],
      invalid_errors: [...this.cardLoadResult.invalid_errors],
      ready_all_cards: this.cardLoadResult.missing_ids.length === 0 && this.cardLoadResult.invalid_errors.length === 0,
      synced_count: syncedSet.size,
      cards: [...this.cardLoadResult.assets.values()].map((c) => ({
        stimulus_id: c.stimulus_id,
        label: c.label,
        value_label: c.value_label,
        url_path: c.url_path,
        sha256: c.sha256,
        bytes: c.bytes,
        source_width: c.source_width,
        source_height: c.source_height,
        synced: syncedSet.has(c.sha256),
        prepared: preparedSet.has(c.sha256),
      })),
    };
  }

  setCardWidthPx(rawWidth: unknown) {
    if (this.hasActiveFormalTrial()) {
      throw new Error('正式试次进行中禁止修改图片卡片显示宽度，以保持实验条件视觉一致。');
    }
    if (this.getActiveShowingMessage()) {
      throw new Error('眼镜当前仍有在显消息，请关闭或隐藏后再调整宽度。');
    }
    this.cardWidthPx = normalizeCardWidthPx(rawWidth);
    return this.getCardDisplayConfig();
  }

  async wakeAndLaunchDevice() {
    if (this.mode !== 'device') throw new Error('当前为 Mock 模式，无需唤醒真机。');
    if (this.hasActiveFormalTrial() || this.getActiveShowingMessage()) {
      throw new Error('当前有进行中的正式试次或在显消息，禁止执行设备拉起操作。');
    }
    if (!this.adapter.wakeAndLaunchApp) await this.adapter.probe?.();
    else await this.adapter.wakeAndLaunchApp();
    await this.pollDevice();
    return { glasses_status: this.adapter.getStatus(), device_problem: this.deviceProblem() };
  }

  async syncAllCardsToDevice(): Promise<SyncAllCardsResult> {
    if (this.mode !== 'device') throw new Error('当前为 Mock 预演模式，无需向真机预传图片。');
    if (this.hasActiveFormalTrial() || this.getActiveShowingMessage()) {
      throw new Error('当前有进行中的正式试次或在显消息，禁止预传卡片。');
    }
    this.reloadCardAssets();
    if (this.cardLoadResult.missing_ids.length > 0 || this.cardLoadResult.invalid_errors.length > 0) {
      throw new Error(`SL 卡片尚未齐全（缺少 ${this.cardLoadResult.missing_ids.length} 张），暂不能同步到眼镜。`);
    }
    if (!this.adapter.syncAllCardImages) throw new Error('当前设备适配器未启用图片卡片模式。');
    return this.adapter.syncAllCardImages([...this.cardAssets.values()]);
  }

  private prewarmTrialCard(session: DerivedSession, trialIndex: number): void {
    if (this.mode !== 'device') return;
    if (this.getActiveShowingMessage()) return;
    if ((session.snapshot.render_mode ?? this.renderMode) !== 'image') return;
    if (!this.adapter.prepareCardImage) return;
    const trial = session.trials[trialIndex];
    if (!trial || trial.plan.strategy === 'ET3') return;
    const asset = this.cardAssets.get(trial.plan.stimulus_id);
    if (!asset) return;
    this.track(this.adapter.prepareCardImage(asset).catch(() => {}));
  }

  hasActiveFormalTrial(): boolean {
    for (const meta of this.listSessions(false)) {
      const s = this.getSession(meta.session_id);
      if (['TRIAL_STAGE1', 'TRIAL_TRANSITION', 'TRIAL_STAGE2'].includes(s.phase)) {
        const t = s.trials[s.current_trial_index];
        if (t && !t.plan.is_practice) return true;
      }
    }
    return false;
  }

  createSession(participantId: string, stageLimitSec = DEFAULT_STAGE_LIMIT_SEC): DerivedSession {
    const pid = String(participantId ?? '').trim().toUpperCase();
    if (!ALLOWED_PARTICIPANTS.includes(pid)) {
      throw new Error(`被试编号无效：${participantId}（可选：${ALLOWED_PARTICIPANTS.join('、')}）`);
    }
    if (!Number.isInteger(stageLimitSec) || (stageLimitSec !== 0 && (stageLimitSec < 20 || stageLimitSec > 180))) {
      throw new Error('单阶段限时须为 0（不限时）或 20—180 秒之间的整数。');
    }

    if (this.mode === 'device') {
      this.reloadCardAssets();
      const problem = this.deviceProblem();
      if (problem) throw new Error(`真机模式未就绪，拒绝创建正式会话：${problem}`);
    }

    const plan = buildSlPlanForParticipant(pid);
    const stimuli: Record<string, SlStimulus> = {};
    const task_sets: Record<string, InventorySetSpec> = {};
    const card_assets: Record<string, { sha256: string; source_width: number; source_height: number }> = {};

    for (const tr of plan) {
      const st = STIMULUS_BY_ID.get(tr.stimulus_id);
      const ts = TASK_SET_BY_ID.get(tr.task_set_id);
      if (!st || !ts) throw new Error(`材料映射缺失：${tr.stimulus_id} / ${tr.task_set_id}`);
      stimuli[tr.stimulus_id] = st;
      task_sets[tr.task_set_id] = ts;
      const asset = this.cardAssets.get(tr.stimulus_id);
      if (asset) {
        card_assets[tr.stimulus_id] = {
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
      stage_limit_sec: stageLimitSec,
      display_duration_ms: DISPLAY_DURATION_MS,
      display_mode: DISPLAY_MODE,
      et0_row3_delay_ms: this.et0DelayMs,
      render_mode: this.renderMode,
      card_width_px: this.cardWidthPx,
      card_scale: scaleFromWidthPx(this.cardWidthPx),
      card_assets,
      plan,
      stimuli,
      task_sets,
    };

    const sessionId = `SL-${pid}-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`;
    const wall = this.nowWallIso();
    const mono = this.nowMono();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          `INSERT INTO sl_sessions(session_id, participant_id, material_version, material_hash, stage_limit_sec, created_at_wall, created_at_mono, server_run_id, snapshot_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(sessionId, pid, MATERIAL_VERSION, snapshot.material_hash, stageLimitSec, wall, mono, this.serverRunId, JSON.stringify(snapshot));

      this.insertEventRaw(
        sessionId,
        {
          event_id: `ev-${randomUUID()}`,
          kind: 'session_created',
          trial_index: null,
          stage_index: null,
          row_index: null,
          client: null,
          data: { participant_id: pid, mode: this.mode, stage_limit_sec: stageLimitSec, material_version: MATERIAL_VERSION },
        },
        mono,
        wall,
      );
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    const created = this.getSession(sessionId);
    this.prewarmTrialCard(created, 0);
    return created;
  }

  softDeleteSession(sessionId: string): void {
    this.requireSessionRow(sessionId);
    this.clearSessionEt0Timers(sessionId);
    this.db.prepare('INSERT OR IGNORE INTO sl_deleted_sessions(session_id, deleted_at) VALUES (?, ?)').run(sessionId, this.nowWallIso());
  }

  private requireSessionRow(sessionId: string): any {
    const row = this.db.prepare('SELECT * FROM sl_sessions WHERE session_id=?').get(sessionId);
    if (!row) throw new Error('会话不存在。');
    return row;
  }

  listSessions(includeDeleted = false): { session_id: string; participant_id: string; created_at_wall: string; deleted: boolean }[] {
    const rows = this.db
      .prepare(`
        SELECT s.session_id, s.participant_id, s.created_at_wall,
               CASE WHEN d.session_id IS NOT NULL THEN 1 ELSE 0 END AS deleted
        FROM sl_sessions s
        LEFT JOIN sl_deleted_sessions d ON d.session_id = s.session_id
        ORDER BY s.created_at_wall DESC
      `)
      .all() as any[];
    return rows
      .map((r) => ({
        session_id: r.session_id,
        participant_id: r.participant_id,
        created_at_wall: r.created_at_wall,
        deleted: Boolean(r.deleted),
      }))
      .filter((r) => includeDeleted || !r.deleted);
  }

  getEvents(sessionId: string): StoredEvent[] {
    const rows = this.db.prepare('SELECT * FROM sl_events WHERE session_id=? ORDER BY seq').all(sessionId) as any[];
    return rows.map((r) => ({
      id: r.id,
      session_id: r.session_id,
      seq: r.seq,
      event_id: r.event_id,
      kind: r.kind,
      trial_index: r.trial_index,
      stage_index: r.stage_index,
      row_index: r.row_index,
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
    payload: {
      event_id: string;
      kind: string;
      trial_index: number | null;
      stage_index: number | null;
      row_index: number | null;
      client: ClientTiming | null;
      data: Record<string, unknown>;
    },
    explicitMono?: number,
    explicitWall?: string,
  ): { inserted: boolean; seq: number; elapsed_ms: number; mono_ms: number } {
    const existing = this.db.prepare('SELECT seq, server_elapsed_ms, server_mono_ms FROM sl_events WHERE event_id=?').get(payload.event_id) as any;
    if (existing) {
      return { inserted: false, seq: existing.seq, elapsed_ms: existing.server_elapsed_ms, mono_ms: existing.server_mono_ms };
    }
    const sRow = this.requireSessionRow(sessionId);
    const mono = explicitMono ?? this.nowMono();
    const wall = explicitWall ?? this.nowWallIso();
    const last = this.db.prepare('SELECT seq, server_elapsed_ms, server_mono_ms, server_run_id FROM sl_events WHERE session_id=? ORDER BY seq DESC LIMIT 1').get(sessionId) as any;
    const seq = last ? last.seq + 1 : 1;
    let elapsed = 0;
    if (last) {
      if (last.server_run_id === this.serverRunId) {
        elapsed = last.server_elapsed_ms + Math.max(0, mono - last.server_mono_ms);
      } else {
        elapsed = last.server_elapsed_ms + 1;
      }
    } else if (sRow.server_run_id === this.serverRunId) {
      elapsed = Math.max(0, mono - sRow.created_at_mono);
    }

    this.db
      .prepare(
        `INSERT INTO sl_events(
          session_id, seq, event_id, kind, trial_index, stage_index, row_index,
          client_page_id, client_mono_ms, client_wall_ms,
          server_run_id, server_mono_ms, server_elapsed_ms, server_wall_utc, data_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        sessionId,
        seq,
        payload.event_id,
        payload.kind,
        payload.trial_index,
        payload.stage_index,
        payload.row_index,
        payload.client?.page_id ?? null,
        payload.client?.mono_ms ?? null,
        payload.client?.wall_ms ?? null,
        this.serverRunId,
        mono,
        Math.round(elapsed),
        wall,
        JSON.stringify(payload.data),
      );

    return { inserted: true, seq, elapsed_ms: Math.round(elapsed), mono_ms: mono };
  }

  /** 从只追加事件流确定性派生会话完整状态 */
  getSession(sessionId: string): DerivedSession {
    const sRow = this.requireSessionRow(sessionId);
    const snapshot = JSON.parse(sRow.snapshot_json) as SessionSnapshot;
    const delRow = this.db.prepare('SELECT 1 FROM sl_deleted_sessions WHERE session_id=?').get(sessionId);
    const events = this.getEvents(sessionId);

    const trials: TrialState[] = snapshot.plan.map((plan) => ({
      plan,
      context_started_server_ms: null,
      stage1_started_server_ms: null,
      stage1_ended_server_ms: null,
      stage1_rows: Array.from({ length: ROWS_PER_STAGE }, () => null),
      transition_started_server_ms: null,
      stage2_started_server_ms: null,
      stage2_ended_server_ms: null,
      stage2_rows: Array.from({ length: ROWS_PER_STAGE }, () => null),
      message_generated_mono: null,
      message_generated_run_id: null,
      boundary_received_mono: null,
      boundary_received_run_id: null,
      dismiss_events: [],
      first_input_after_dismiss: null,
      first_stage2_input_client_page_id: null,
      first_stage2_input_client_mono_ms: null,
      eval_result: null,
      anomalies: [],
    }));

    const firstInputMap = new Map<string, { page_id: string; mono_ms: number }>();
    let phase: SessionPhase = 'INTRO';
    let currentTrialIndex = 0;
    let currentRowIndex = 0;
    let nasaTlx: DerivedSession['nasa_tlx'] = null;
    let completedWall: string | null = null;

    for (const ev of events) {
      const tr = ev.trial_index !== null && ev.trial_index >= 0 && ev.trial_index < trials.length ? trials[ev.trial_index] : null;
      switch (ev.kind) {
        case 'intro_completed': {
          phase = 'TRIAL_CONTEXT';
          currentTrialIndex = 0;
          currentRowIndex = 0;
          if (trials[0]) trials[0].context_started_server_ms = ev.server_elapsed_ms;
          break;
        }
        case 'stage1_started': {
          if (tr) {
            tr.stage1_started_server_ms = ev.server_elapsed_ms;
            phase = 'TRIAL_STAGE1';
            currentTrialIndex = ev.trial_index!;
            currentRowIndex = 0;
          }
          break;
        }
        case 'row_first_input': {
          if (tr && ev.stage_index && ev.row_index !== null && ev.client_page_id && ev.client_mono_ms !== null) {
            const key = `${ev.trial_index}-${ev.stage_index}-${ev.row_index}`;
            if (!firstInputMap.has(key)) {
              firstInputMap.set(key, { page_id: ev.client_page_id, mono_ms: ev.client_mono_ms });
            }
            if (ev.stage_index === 2 && tr.first_stage2_input_client_mono_ms === null) {
              tr.first_stage2_input_client_page_id = ev.client_page_id;
              tr.first_stage2_input_client_mono_ms = ev.client_mono_ms;
            }
            const firstDismiss = tr.dismiss_events[0];
            if (
              firstDismiss &&
              !tr.first_input_after_dismiss &&
              firstDismiss.client_page_id === ev.client_page_id &&
              firstDismiss.client_mono_ms !== null &&
              ev.client_mono_ms >= firstDismiss.client_mono_ms
            ) {
              tr.first_input_after_dismiss = {
                client_page_id: ev.client_page_id,
                client_mono_ms: ev.client_mono_ms,
                stage_index: ev.stage_index,
                row_index: ev.row_index,
              };
            }
          }
          break;
        }
        case 'row_submitted': {
          if (tr && (ev.stage_index === 1 || ev.stage_index === 2) && ev.row_index !== null) {
            const ts = snapshot.task_sets[tr.plan.task_set_id];
            const stageSpec = ev.stage_index === 1 ? ts.stage1 : ts.stage2;
            const rowSpec = stageSpec.rows[ev.row_index];
            const arr = ev.stage_index === 1 ? tr.stage1_rows : tr.stage2_rows;
            const val = typeof ev.data.value === 'number' ? ev.data.value : null;
            const fi = firstInputMap.get(`${ev.trial_index}-${ev.stage_index}-${ev.row_index}`) ?? null;
            arr[ev.row_index] = {
              row_index: ev.row_index,
              initial_value: val,
              submitted_value: val,
              revision_count: 0,
              expected_answer: rowSpec.answer,
              correct: val !== null && val === rowSpec.answer,
              status: val === null ? 'blank' : 'answered',
              first_input_client_page_id: fi?.page_id ?? null,
              first_input_client_mono_ms: fi?.mono_ms ?? null,
              submit_client_page_id: ev.client_page_id,
              submit_client_mono_ms: ev.client_mono_ms,
              submit_server_elapsed_ms: ev.server_elapsed_ms,
            };
            // 第 1 阶段第 2 题（row_index === 1）提交后，记录策略生成基线点（供 ET2 等待时长计算）
            if (ev.stage_index === 1 && ev.row_index === 1) {
              tr.message_generated_mono = ev.server_mono_ms;
              tr.message_generated_run_id = ev.server_run_id;
            }
            currentRowIndex = Math.min(ROWS_PER_STAGE, ev.row_index + 1);
          }
          break;
        }
        case 'row_revised': {
          if (tr && (ev.stage_index === 1 || ev.stage_index === 2) && ev.row_index !== null) {
            const ts = snapshot.task_sets[tr.plan.task_set_id];
            const stageSpec = ev.stage_index === 1 ? ts.stage1 : ts.stage2;
            const rowSpec = stageSpec.rows[ev.row_index];
            const arr = ev.stage_index === 1 ? tr.stage1_rows : tr.stage2_rows;
            const prev = arr[ev.row_index];
            const val = typeof ev.data.value === 'number' ? ev.data.value : null;
            if (prev) {
              arr[ev.row_index] = {
                ...prev,
                submitted_value: val,
                revision_count: prev.revision_count + 1,
                correct: val !== null && val === rowSpec.answer,
                status: val === null ? 'blank' : 'answered',
                submit_client_page_id: ev.client_page_id,
                submit_client_mono_ms: ev.client_mono_ms,
                submit_server_elapsed_ms: ev.server_elapsed_ms,
              };
            }
          }
          break;
        }
        case 'et0_trigger_fired': {
          if (tr) {
            tr.message_generated_mono = ev.server_mono_ms;
            tr.message_generated_run_id = ev.server_run_id;
          }
          break;
        }
        case 'et0_skipped_stage1_ended_early': {
          if (tr) tr.anomalies.push('et0_stage1_ended_before_delay');
          break;
        }
        case 'stage1_submitted': {
          if (tr) {
            tr.stage1_ended_server_ms = ev.server_elapsed_ms;
            tr.transition_started_server_ms = ev.server_elapsed_ms;
            tr.boundary_received_mono = ev.server_mono_ms;
            tr.boundary_received_run_id = ev.server_run_id;
            phase = 'TRIAL_TRANSITION';
            currentRowIndex = 0;
          }
          break;
        }
        case 'stage2_started': {
          if (tr) {
            tr.stage2_started_server_ms = ev.server_elapsed_ms;
            phase = 'TRIAL_STAGE2';
            currentRowIndex = 0;
          }
          break;
        }
        case 'stage2_submitted': {
          if (tr) {
            tr.stage2_ended_server_ms = ev.server_elapsed_ms;
            phase = 'TRIAL_EVAL';
            currentRowIndex = 0;
          }
          break;
        }
        case 'user_dismiss_key': {
          if (tr) {
            tr.dismiss_events.push({
              event_id: ev.event_id,
              client_page_id: ev.client_page_id,
              client_mono_ms: ev.client_mono_ms,
              server_elapsed_ms: ev.server_elapsed_ms,
            });
          }
          break;
        }
        case 'trial_eval_submitted': {
          if (tr) {
            tr.eval_result = {
              q1_interference: Number(ev.data.q1_interference),
              q2_awareness: ev.data.q2_awareness as AwarenessCode,
              q2_1_shown: Boolean(ev.data.q2_1_shown),
              q2_1_choice: ev.data.q2_1_choice !== undefined ? (ev.data.q2_1_choice as string | null) : null,
              q2_1_correct: ev.data.q2_1_correct !== undefined ? (ev.data.q2_1_correct as boolean | null) : null,
              q3_acceptability: Number(ev.data.q3_acceptability),
              q4_preferred_strategy: ev.data.q4_preferred_strategy as StrategyCode,
              submitted_server_ms: ev.server_elapsed_ms,
            };
            const nextIdx = (ev.trial_index ?? 0) + 1;
            if (nextIdx < trials.length) {
              phase = 'TRIAL_CONTEXT';
              currentTrialIndex = nextIdx;
              currentRowIndex = 0;
              trials[nextIdx].context_started_server_ms = ev.server_elapsed_ms;
            } else {
              phase = 'NASA_TLX';
              currentTrialIndex = trials.length - 1;
              currentRowIndex = 0;
            }
          }
          break;
        }
        case 'nasa_tlx_submitted': {
          const scores = ev.data.scores as Record<NasaTlxItemSpec['key'], number>;
          nasaTlx = {
            scores,
            workload_mean: computeNasaTlxWorkloadMean(scores),
            submitted_server_ms: ev.server_elapsed_ms,
          };
          phase = 'COMPLETED';
          completedWall = ev.server_wall_utc;
          break;
        }
        default:
          break;
      }
    }

    return {
      session_id: sRow.session_id,
      participant_id: sRow.participant_id,
      created_at_wall: sRow.created_at_wall,
      created_at_mono: sRow.created_at_mono,
      created_run_id: sRow.server_run_id,
      stage_limit_sec: sRow.stage_limit_sec,
      deleted: Boolean(delRow),
      phase,
      current_trial_index: currentTrialIndex,
      current_row_index: currentRowIndex,
      snapshot,
      trials,
      nasa_tlx: nasaTlx,
      completed_at_wall: completedWall,
    };
  }

  /** 对外公开的被试端视图：整表物料与数量一次性展示，但严禁泄露标准答案、未公开策略或 Q2-1 正确答案 */
  buildParticipantView(sessionId: string) {
    const s = this.getSession(sessionId);
    const trial = s.trials[s.current_trial_index] ?? null;
    const stimulus = trial ? s.snapshot.stimuli[trial.plan.stimulus_id] : null;
    const taskSet = trial ? s.snapshot.task_sets[trial.plan.task_set_id] : null;
    const msg = trial ? this.getLatestMessageForTrial(sessionId, trial.plan.trial_index) : null;

    let stageView: Record<string, unknown> | null = null;
    if (trial && taskSet && (s.phase === 'TRIAL_STAGE1' || s.phase === 'TRIAL_STAGE2')) {
      const stageNum: 1 | 2 = s.phase === 'TRIAL_STAGE1' ? 1 : 2;
      const spec = stageNum === 1 ? taskSet.stage1 : taskSet.stage2;
      const recorded = stageNum === 1 ? trial.stage1_rows : trial.stage2_rows;
      stageView = {
        stage_index: stageNum,
        theme: taskSet.theme,
        stage_title: spec.stage_title,
        current_row_index: s.current_row_index,
        all_rows_locked: s.current_row_index >= spec.rows.length,
        rows: spec.rows.map((row, idx) => {
          const state: 'locked' | 'active' | 'upcoming' =
            idx < s.current_row_index ? 'locked' : idx === s.current_row_index ? 'active' : 'upcoming';
          return {
            row_index: idx,
            state,
            item_name: row.item_name,
            unit: row.unit,
            batch1: row.batch1,
            batch2: row.batch2,
            submitted_value: state === 'locked' ? (recorded[idx]?.submitted_value ?? null) : null,
          };
        }),
      };
    }

    return {
      session_id: s.session_id,
      participant_id: s.participant_id,
      mode: this.mode,
      phase: s.phase,
      role_card: s.phase === 'INTRO' ? SL_ROLE_CARD : null,
      total_formal_trials: s.trials.filter((t) => !t.plan.is_practice).length,
      current_trial_index: s.current_trial_index,
      is_practice: trial?.plan.is_practice ?? false,
      task_set_id: trial?.plan.task_set_id ?? null,
      task_theme: taskSet?.theme ?? null,
      context_min_read_ms: CONTEXT_MIN_READ_MS,
      micro_context: stimulus?.micro_context ?? null,
      stage: stageView,
      active_message: msg
        ? {
            request_id: msg.record.request_id,
            showing: msg.showing,
            dismissed: msg.dismissed,
            delivery_status: msg.delivery_status,
            dismiss_status: msg.dismiss_status,
          }
        : null,
      eval_prompt:
        s.phase === 'TRIAL_EVAL' && trial && stimulus
          ? {
              strategy: trial.plan.strategy,
              part1: {
                q1: Q1_INTERFERENCE,
                q2: Q2_AWARENESS,
                q2_1_eligible: trial.plan.strategy !== 'ET3',
                q2_1:
                  trial.plan.strategy !== 'ET3'
                    ? {
                        question: stimulus.q2_1_question,
                        options: stimulus.q2_1_options,
                      }
                    : null,
              },
              part2: {
                app_label: stimulus.app_label,
                card_text: stimulus.card_text,
                glasses_text: stimulus.glasses_text,
                strategy_label: STRATEGY_DISCLOSURE_TEXT[trial.plan.strategy].label,
                strategy_description: STRATEGY_DISCLOSURE_TEXT[trial.plan.strategy].description,
                q3: Q3_ACCEPTABILITY,
                q4: Q4_PREFERRED_STRATEGIES,
              },
            }
          : null,
      nasa_tlx_items: s.phase === 'NASA_TLX' ? NASA_TLX_ITEMS : null,
    };
  }

  // ---------- Session Actions ----------

  completeIntro(sessionId: string, eventId: string, client: ClientTiming | null): DerivedSession {
    const s = this.getSession(sessionId);
    if (s.phase !== 'INTRO') return s;
    this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind: 'intro_completed',
      trial_index: 0,
      stage_index: null,
      row_index: null,
      client,
      data: {},
    });
    const next = this.getSession(sessionId);
    this.prewarmTrialCard(next, 0);
    return next;
  }

  startStage1(sessionId: string, eventId: string, trialIndex: number, client: ClientTiming | null): DerivedSession {
    const s = this.getSession(sessionId);
    if (s.phase !== 'TRIAL_CONTEXT' || s.current_trial_index !== trialIndex) return s;
    this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind: 'stage1_started',
      trial_index: trialIndex,
      stage_index: 1,
      row_index: 0,
      client,
      data: {},
    });
    const updated = this.getSession(sessionId);
    this.prewarmTrialCard(updated, trialIndex);
    return updated;
  }

  recordClientEvent(
    sessionId: string,
    eventId: string,
    kind: 'row_first_input' | 'context_shown' | 'transition_shown' | 'eval_shown' | 'eval_part2_shown',
    trialIndex: number | null,
    stageIndex: number | null,
    rowIndex: number | null,
    client: ClientTiming | null,
    data: Record<string, unknown> = {},
  ): void {
    this.requireSessionRow(sessionId);
    this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind,
      trial_index: trialIndex,
      stage_index: stageIndex,
      row_index: rowIndex,
      client,
      data,
    });
    // 提前静默唤醒扬声器 HAL：在 ET0 第 2 行输入或 ET2 第 6 行输入时预热，确保弹出瞬间音画同步（~7ms）
    if (
      this.mode === 'device' &&
      kind === 'row_first_input' &&
      trialIndex !== null &&
      stageIndex === 1 &&
      (rowIndex === 1 || rowIndex === ROWS_PER_STAGE - 1) &&
      !this.getActiveShowingMessage()
    ) {
      const s = this.getSession(sessionId);
      const tr = s.trials[trialIndex];
      if (
        tr &&
        ((rowIndex === 1 && tr.plan.strategy === 'ET0') ||
          (rowIndex === ROWS_PER_STAGE - 1 && tr.plan.strategy === 'ET2'))
      ) {
        this.track(Promise.resolve(this.adapter.warmAudioHal?.()).catch(() => {}));
      }
    }
  }

  submitRow(
    sessionId: string,
    eventId: string,
    trialIndex: number,
    stageIndex: 1 | 2,
    rowIndex: number,
    rawValue: unknown,
    client: ClientTiming | null,
  ): DerivedSession {
    const s = this.getSession(sessionId);
    const expectedPhase: SessionPhase = stageIndex === 1 ? 'TRIAL_STAGE1' : 'TRIAL_STAGE2';
    if (s.phase !== expectedPhase || s.current_trial_index !== trialIndex || s.current_row_index !== rowIndex) {
      return s;
    }

    const parsed = rawValue === '' || rawValue === null || rawValue === undefined ? null : Number(rawValue);
    if (parsed === null || !Number.isInteger(parsed) || parsed < 0 || parsed > 999) {
      throw new Error('请输入有效整数合计数量。');
    }

    const res = this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind: 'row_submitted',
      trial_index: trialIndex,
      stage_index: stageIndex,
      row_index: rowIndex,
      client,
      data: { value: parsed },
    });

    if (res.inserted) {
      const updated = this.getSession(sessionId);
      const trial = updated.trials[trialIndex];
      // ET0 即时介入：第 1 阶段第 2 题（rowIndex === 1）按 Enter 确认、进入第 3 题后延迟 1000ms 触发
      if (stageIndex === 1 && rowIndex === 1 && trial.plan.strategy === 'ET0') {
        const delayMs = updated.snapshot.et0_row3_delay_ms ?? this.et0DelayMs;
        if (delayMs <= 0) {
          this.dispatchTrialMessage(updated, trialIndex, res.mono_ms, null);
        } else {
          this.scheduleEt0Row3Trigger(sessionId, trialIndex, delayMs, res.mono_ms);
        }
      }
    }

    return this.getSession(sessionId);
  }

  /** 同阶段提交前允许回退修改已确认的行（追加式留痕，绝不覆盖原始事件，也不重复触发 ET0） */
  reviseRow(
    sessionId: string,
    eventId: string,
    trialIndex: number,
    stageIndex: 1 | 2,
    rowIndex: number,
    rawValue: unknown,
    client: ClientTiming | null,
  ): DerivedSession {
    const s = this.getSession(sessionId);
    const expectedPhase: SessionPhase = stageIndex === 1 ? 'TRIAL_STAGE1' : 'TRIAL_STAGE2';
    if (s.phase !== expectedPhase || s.current_trial_index !== trialIndex) {
      throw new Error('当前阶段已提交或不在作答状态，无法回退修改。');
    }
    if (!Number.isInteger(rowIndex) || rowIndex < 0 || rowIndex >= s.current_row_index) {
      throw new Error('仅允许回退修改本阶段已填写的行。');
    }

    const parsed = rawValue === '' || rawValue === null || rawValue === undefined ? null : Number(rawValue);
    if (parsed === null || !Number.isInteger(parsed) || parsed < 0 || parsed > 999) {
      throw new Error('请输入有效整数合计数量。');
    }

    const trial = s.trials[trialIndex];
    const prev = (stageIndex === 1 ? trial.stage1_rows : trial.stage2_rows)[rowIndex];
    this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind: 'row_revised',
      trial_index: trialIndex,
      stage_index: stageIndex,
      row_index: rowIndex,
      client,
      data: {
        value: parsed,
        previous_value: prev?.submitted_value ?? null,
      },
    });
    return this.getSession(sessionId);
  }

  /** 被试完成本阶段全部 6 行后，点击「提交并继续」（阶段 1）或「完成本轮任务」（阶段 2） */
  completeStage(
    sessionId: string,
    eventId: string,
    trialIndex: number,
    stageIndex: 1 | 2,
    client: ClientTiming | null,
  ): DerivedSession {
    const s = this.getSession(sessionId);
    const expectedPhase: SessionPhase = stageIndex === 1 ? 'TRIAL_STAGE1' : 'TRIAL_STAGE2';
    if (s.phase !== expectedPhase || s.current_trial_index !== trialIndex) return s;
    if (s.current_row_index < ROWS_PER_STAGE) {
      throw new Error(`请先按顺序完成本阶段全部 ${ROWS_PER_STAGE} 行物料登记。`);
    }

    const kind = stageIndex === 1 ? 'stage1_submitted' : 'stage2_submitted';
    const res = this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind,
      trial_index: trialIndex,
      stage_index: stageIndex,
      row_index: null,
      client,
      data: {},
    });

    if (res.inserted && stageIndex === 1) {
      const updated = this.getSession(sessionId);
      const trial = updated.trials[trialIndex];
      const timerKey = `${sessionId}:${trialIndex}`;
      if (this.et0Timers.has(timerKey)) {
        this.clearEt0Timers(timerKey);
        if (trial.plan.strategy === 'ET0' && !this.getLatestMessageForTrial(sessionId, trialIndex)) {
          this.insertEventRaw(sessionId, {
            event_id: `et0-early-${sessionId}-${trialIndex}`,
            kind: 'et0_skipped_stage1_ended_early',
            trial_index: trialIndex,
            stage_index: 1,
            row_index: null,
            client: null,
            data: { scheduled_delay_ms: updated.snapshot.et0_row3_delay_ms ?? this.et0DelayMs },
          });
        }
      }
      // ET2 延迟至节点介入：第一阶段点击「提交并继续」切入过渡页瞬间派发
      if (trial.plan.strategy === 'ET2') {
        this.dispatchTrialMessage(updated, trialIndex, trial.message_generated_mono, res.mono_ms);
      }
    }

    return this.getSession(sessionId);
  }

  private scheduleEt0Row3Trigger(
    sessionId: string,
    trialIndex: number,
    delayMs: number,
    row2SubmitMono: number,
  ): void {
    const timerKey = `${sessionId}:${trialIndex}`;
    this.clearEt0Timers(timerKey);
    const handles: NodeJS.Timeout[] = [];

    if (this.mode === 'device' && this.adapter.warmAudioHal) {
      const prewarmDelay = Math.max(0, delayMs - 900);
      const prewarmTimer = setTimeout(() => {
        if (this.closed) return;
        try {
          const cur = this.getSession(sessionId);
          if (!cur.deleted && cur.phase === 'TRIAL_STAGE1' && cur.current_trial_index === trialIndex && !this.getActiveShowingMessage()) {
            this.track(Promise.resolve(this.adapter.warmAudioHal?.()).catch(() => {}));
          }
        } catch {
          // 忽略关闭期异常
        }
      }, prewarmDelay);
      prewarmTimer.unref?.();
      handles.push(prewarmTimer);
    }

    const fireTimer = setTimeout(() => {
      this.et0Timers.delete(timerKey);
      if (this.closed) return;
      try {
        const latest = this.getSession(sessionId);
        if (latest.deleted || latest.phase !== 'TRIAL_STAGE1' || latest.current_trial_index !== trialIndex) return;
        const tr = latest.trials[trialIndex];
        if (!tr || tr.plan.strategy !== 'ET0') return;
        const firedMono = this.nowMono();
        const fired = this.insertEventRaw(
          sessionId,
          {
            event_id: `et0-fire-${sessionId}-${trialIndex}`,
            kind: 'et0_trigger_fired',
            trial_index: trialIndex,
            stage_index: 1,
            row_index: latest.current_row_index,
            client: null,
            data: {
              scheduled_delay_ms: delayMs,
              actual_delay_from_row2_ms: Math.round(firedMono - row2SubmitMono),
            },
          },
          firedMono,
        );
        const refreshed = this.getSession(sessionId);
        this.dispatchTrialMessage(refreshed, trialIndex, fired.mono_ms, null);
      } catch {
        // 防止回调异常中断服务
      }
    }, delayMs);
    fireTimer.unref?.();
    handles.push(fireTimer);
    this.et0Timers.set(timerKey, handles);
  }

  startStage2(sessionId: string, eventId: string, trialIndex: number, client: ClientTiming | null): DerivedSession {
    const s = this.getSession(sessionId);
    if (s.phase !== 'TRIAL_TRANSITION' || s.current_trial_index !== trialIndex) return s;
    this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind: 'stage2_started',
      trial_index: trialIndex,
      stage_index: 2,
      row_index: 0,
      client,
      data: {},
    });
    return this.getSession(sessionId);
  }

  submitTrialEval(
    sessionId: string,
    eventId: string,
    trialIndex: number,
    payload: {
      q1_interference: number;
      q2_awareness: AwarenessCode;
      q2_1_choice?: string | null;
      q3_acceptability: number;
      q4_preferred_strategy: StrategyCode;
    },
    client: ClientTiming | null,
  ): DerivedSession {
    const s = this.getSession(sessionId);
    if (s.phase !== 'TRIAL_EVAL' || s.current_trial_index !== trialIndex) return s;

    const trial = s.trials[trialIndex];
    const stim = s.snapshot.stimuli[trial.plan.stimulus_id];
    const q1 = Number(payload.q1_interference);
    const q3 = Number(payload.q3_acceptability);
    if (!Number.isInteger(q1) || q1 < 1 || q1 > 5) throw new Error('Q1 主观干扰程度必须是 1—5 的整数。');
    if (!Number.isInteger(q3) || q3 < 1 || q3 > 5) throw new Error('Q3 可接受程度必须是 1—5 的整数。');

    const validAwareness = new Set<AwarenessCode>(['seen_clear', 'seen_unclear', 'not_seen', 'unsure']);
    if (!validAwareness.has(payload.q2_awareness)) throw new Error('Q2 通知察觉情况选项无效。');
    if (!['ET0', 'ET2', 'ET3'].includes(payload.q4_preferred_strategy)) throw new Error('Q4 期望处理方式选项无效。');

    const q2_1Shown = trial.plan.strategy !== 'ET3' && payload.q2_awareness === 'seen_clear';
    let q2_1Choice: string | null = null;
    let q2_1Correct: boolean | null = null;
    if (q2_1Shown) {
      const chosen = String(payload.q2_1_choice ?? '').trim();
      if (!stim.q2_1_options.includes(chosen)) throw new Error('请完成 Q2-1 关键信息获取题。');
      q2_1Choice = chosen;
      q2_1Correct = chosen === stim.q2_1_correct_option;
    }

    this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind: 'trial_eval_submitted',
      trial_index: trialIndex,
      stage_index: null,
      row_index: null,
      client,
      data: {
        q1_interference: q1,
        q2_awareness: payload.q2_awareness,
        q2_1_shown: q2_1Shown,
        q2_1_choice: q2_1Choice,
        q2_1_correct: q2_1Correct,
        q3_acceptability: q3,
        q4_preferred_strategy: payload.q4_preferred_strategy,
      },
    });
    const updated = this.getSession(sessionId);
    if (updated.phase === 'TRIAL_CONTEXT') {
      this.prewarmTrialCard(updated, updated.current_trial_index);
    }
    return updated;
  }

  submitNasaTlx(
    sessionId: string,
    eventId: string,
    scores: Record<NasaTlxItemSpec['key'], number>,
    client: ClientTiming | null,
  ): DerivedSession {
    const s = this.getSession(sessionId);
    if (s.phase !== 'NASA_TLX') return s;

    const clean: Record<string, number> = {};
    for (const item of NASA_TLX_ITEMS) {
      const v = Number(scores?.[item.key]);
      if (!Number.isInteger(v) || v < 1 || v > 5) throw new Error(`NASA-TLX 维度「${item.label}」必须是 1—5 的整数。`);
      clean[item.key] = v;
    }

    this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind: 'nasa_tlx_submitted',
      trial_index: null,
      stage_index: null,
      row_index: null,
      client,
      data: { scores: clean },
    });
    return this.getSession(sessionId);
  }

  // ---------- Glasses Dispatch, Esc Dismiss & Device Polling ----------

  private dispatchTrialMessage(
    session: DerivedSession,
    trialIndex: number,
    generatedMono: number | null,
    boundaryMono: number | null,
  ): void {
    const trial = session.trials[trialIndex];
    const stim = session.snapshot.stimuli[trial.plan.stimulus_id];
    const requestId = `${session.session_id}-t${trialIndex}-${trial.plan.stimulus_id}`;

    const existing = this.db.prepare('SELECT 1 FROM sl_messages WHERE request_id=?').get(requestId);
    if (existing) return;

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
          `INSERT INTO sl_messages(
            request_id, session_id, trial_index, is_test, condition_code, strategy, stimulus_id,
            text, duration_ms, display_mode, device_id, server_run_id,
            message_generated_mono, boundary_received_mono, created_wall_utc, created_mono_ms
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
          generatedMono,
          boundaryMono,
          wall,
          mono,
        );
      this.appendMessageLog(requestId, 'send_requested', {
        source: status.source,
        device_id: deviceId,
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
      this.appendMessageLog(requestId, 'failed', {
        source: status.source,
        error: `card_png_missing:${stim.id}`,
      });
      return;
    }

    const req: GlassesRequest = {
      request_id: requestId,
      session_id: session.session_id,
      participant_id: session.participant_id,
      stage_id: `SL-T${trialIndex}-${trial.plan.strategy}`,
      message_id: stim.id,
      text: stim.glasses_text,
      duration_ms: session.snapshot.display_duration_ms,
      display_mode: session.snapshot.display_mode,
      ...(deviceId ? { device_id: deviceId } : {}),
    };

    this.sendRequestAsync(req, useImage && asset ? { asset, widthPx } : null);
  }

  sendManualTestMessage(input?: string | { stimulusId?: string; text?: string }): {
    request_id: string;
    stimulus_id: string;
    text: string;
    render_type: string;
    image_width_px: number | null;
    card_scale: number | null;
    image_sha256: string | null;
  } {
    if (this.hasActiveFormalTrial()) throw new Error('当前有正在进行的正式试次，禁止发送手动测试消息。');
    if (this.getActiveShowingMessage()) throw new Error('眼镜当前仍有未结束的消息，请等待关闭或隐藏后再试。');

    if (this.mode === 'device') {
      this.reloadCardAssets();
      const problem = this.deviceProblem();
      if (problem) throw new Error(`眼镜未就绪：${problem}`);
    }

    const customText = typeof input === 'string' ? input : input?.text;
    const requestedStimId = typeof input === 'object' && input?.stimulusId ? String(input.stimulusId).trim() : 'SL-P0';
    const asset = this.cardAssets.get(requestedStimId) ?? null;
    if (this.mode === 'device' && this.renderMode === 'image' && !asset) {
      throw new Error(`卡片图片尚未导入：${requestedStimId}.png`);
    }
    const stim = STIMULUS_BY_ID.get(requestedStimId) ?? null;
    const text = (
      customText?.trim() ||
      stim?.glasses_text ||
      '系统提示｜练习通知\n请扫视本条测试通知，\n读完后请按 Esc 键关闭。'
    ).slice(0, 200);
    const requestId = `sl-manual-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`;
    const status = this.adapter.getStatus();
    const deviceId = status.source === 'device' ? (status.device_id ?? null) : null;
    const widthPx = this.cardWidthPx;
    const useImage = this.renderMode === 'image' && Boolean(this.adapter.sendImage) && Boolean(asset);
    const renderTypeLabel = useImage ? 'image' : this.renderMode === 'image' && this.mode === 'mock' ? 'image_mock' : 'text';

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          `INSERT INTO sl_messages(
            request_id, session_id, trial_index, is_test, condition_code, strategy, stimulus_id,
            text, duration_ms, display_mode, device_id, server_run_id,
            message_generated_mono, boundary_received_mono, created_wall_utc, created_mono_ms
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
      stage_id: 'SL-MANUAL-TEST',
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
        this.appendMessageLog(req.request_id, delivery, {
          source: this.adapter.getStatus().source,
          error: reason,
        });
      } finally {
        clearTimeout(timer);
      }
    })();

    this.track(op);
  }

  async dismissTrialMessage(
    sessionId: string,
    eventId: string,
    trialIndex: number,
    client: ClientTiming | null,
  ): Promise<{ recorded: boolean; status: string; request_id: string | null }> {
    this.requireSessionRow(sessionId);
    const evRes = this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind: 'user_dismiss_key',
      trial_index: trialIndex,
      stage_index: null,
      row_index: null,
      client,
      data: { key: 'Escape' },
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
    const row = this.db.prepare('SELECT * FROM sl_messages WHERE request_id=?').get(requestId) as any;
    if (!row) throw new Error('未找到对应的消息记录。');
    const res = await this.executeConfirm(requestId, row.device_id ?? undefined, `manual-dismiss-${Date.now()}`);
    return { status: res.status };
  }

  private async executeConfirm(
    requestId: string,
    deviceId: string | undefined,
    triggerEventId: string,
  ): Promise<{ recorded: boolean; status: string; request_id: string }> {
    this.appendMessageLog(requestId, 'dismiss_confirm_requested', { event_id: triggerEventId });

    if (this.mode === 'device') {
      await this.pollDevice().catch(() => {});
      const freshRow = this.db.prepare('SELECT * FROM sl_messages WHERE request_id=?').get(requestId) as any;
      if (freshRow) {
        const fresh = this.summarizeMessage({ ...freshRow, is_test: Boolean(freshRow.is_test) });
        if (fresh.hidden_event) {
          this.appendMessageLog(requestId, 'dismiss_after_hidden', { event_id: triggerEventId });
          return { recorded: true, status: 'dismiss_after_hidden', request_id: requestId };
        }
      }
    }

    const tryConfirm = async () => this.adapter.confirm!({ request_id: requestId, ...(deviceId ? { device_id: deviceId } : {}) });

    try {
      await tryConfirm();
      this.appendMessageLog(requestId, 'dismiss_confirm_accepted', { event_id: triggerEventId });
      if (this.mode === 'device') void this.track(this.pollDevice().catch(() => {}));
      return { recorded: true, status: 'dismiss_confirm_accepted', request_id: requestId };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      if (this.mode === 'device' && reason.includes('device_not_confirmable')) {
        this.appendMessageLog(requestId, 'dismiss_before_drawn_retry', { event_id: triggerEventId, error: reason });
        await new Promise((r) => setTimeout(r, 180));
        await this.pollDevice().catch(() => {});
        try {
          await tryConfirm();
          this.appendMessageLog(requestId, 'dismiss_confirm_accepted', { event_id: triggerEventId, retried: true });
          void this.track(this.pollDevice().catch(() => {}));
          return { recorded: true, status: 'dismiss_confirm_accepted', request_id: requestId };
        } catch (err2) {
          const reason2 = err2 instanceof Error ? err2.message : String(err2);
          this.appendMessageLog(requestId, 'dismiss_confirm_failed', { event_id: triggerEventId, error: reason2, retried: true });
          return { recorded: true, status: 'dismiss_confirm_failed', request_id: requestId };
        }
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
        // 状态接口暴露异常，不中断服务
      }
    })();
    try {
      await this.pollingPromise;
    } finally {
      this.pollingPromise = undefined;
    }
  }

  recordDeviceEvent(ev: GlassesEvent): void {
    const mono = this.nowMono();
    const wall = this.nowWallIso();
    this.db
      .prepare(
        `INSERT OR IGNORE INTO sl_device_events(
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
        mono,
        wall,
        JSON.stringify(ev),
      );
  }

  deviceProblem(): string | null {
    const s = this.adapter.getStatus();
    if (s.source === 'mock') return null;
    if (!s.connected) return s.error || '眼镜未连接（请确认 USB 线已插稳并已启动 v2.4.1 共享显示端）';
    if (!s.ready) {
      if (s.device_info?.interactive === 'false') {
        return '眼镜屏幕处于休眠状态，请点击「唤醒并打开显示端」或轻按镜腿点亮屏幕后再试';
      }
      return s.error || '眼镜显示端尚未就绪（请确认屏幕点亮且 v2.4.1 显示端在前台）';
    }
    const caps = s.capabilities;
    if (!caps) return '未读到眼镜能力声明（需要 v2.4.1 共享显示端）';
    if (this.renderMode === 'image') {
      if (this.cardLoadResult.missing_ids.length > 0 || this.cardLoadResult.invalid_errors.length > 0) {
        return `SL 卡片图片尚未齐全（已载入 ${this.cardLoadResult.assets.size}/${this.cardLoadResult.total_expected} 张，缺少：${this.cardLoadResult.missing_ids.slice(0, 4).join('、')}${this.cardLoadResult.missing_ids.length > 4 ? ' 等' : ''}）`;
      }
      if (!s.image_protocol || !caps.commands?.includes('show_image') || !caps.commands?.includes('prepare_image') || !caps.commands?.includes('image_storage')) {
        return '显示端不支持图片卡片协议（image_storage / prepare_image / show_image）';
      }
    } else if (!caps.commands?.includes('show_text')) {
      return '显示端不支持 show_text';
    }
    if (!caps.commands?.includes('confirm')) return '显示端不支持 confirm 主动关闭命令';
    if (!caps.display_modes?.includes('timed_confirmable')) return '显示端不支持 timed_confirmable 模式';
    if (!caps.tone || !caps.tone_presets?.includes('notification')) return '显示端不支持 notification 提示音';
    if (DISPLAY_DURATION_MS < caps.text_duration_ms.min || DISPLAY_DURATION_MS > caps.text_duration_ms.max) {
      return `显示端不支持 ${DISPLAY_DURATION_MS}ms 时长`;
    }
    return null;
  }
}
