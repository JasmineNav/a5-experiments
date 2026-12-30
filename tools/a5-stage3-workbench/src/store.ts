import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { PreSendError, sendErrorDelivery } from '@a5/glasses/contracts.ts';
import type { GlassesEvent, GlassesReceipt, GlassesRequest } from '@a5/glasses/contracts.ts';
import {
  DEFAULT_CARD_WIDTH_PX,
  FIGMA_CARD_BASE_WIDTH_PX,
  MAX_CARD_WIDTH_PX,
  MIN_CARD_WIDTH_PX,
  loadCardAssetCatalog,
  normalizeCardWidthPx,
  scaleFromWidthPx,
  type CardImageAsset,
} from './card-assets.ts';
import type { Stage3GlassesAdapter, SyncAllCardsResult } from './image-glasses.ts';
import {
  ALLOWED_PARTICIPANTS,
  CONTEXT_MIN_READ_MS,
  DEFAULT_ET0_STEP2_DELAY_MS,
  DEFAULT_STAGE_LIMIT_SEC,
  DISPLAY_DURATION_MS,
  DISPLAY_MODE,
  EXPERIMENT_ID,
  MATERIAL_VERSION,
  MATH_SET_BY_ID,
  NASA_TLX_ITEMS,
  Q1_INTERFERENCE,
  Q2_AWARENESS,
  Q3_ACCEPTABILITY,
  Q4_PREFERRED_STRATEGIES,
  STIMULUS_BY_ID,
  STRATEGY_DISCLOSURE_TEXT,
  buildShPlanForParticipant,
  computeNasaTlxWorkloadMean,
  materialHash,
  scoreMathStep,
  type AwarenessCode,
  type MathSetSpec,
  type NasaTlxItemSpec,
  type PlannedTrial,
  type ShStimulus,
  type StepScoreResult,
  type StrategyCode,
} from './content.ts';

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
  step_index: number | null;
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

export interface StepRecord {
  step_index: 0 | 1 | 2;
  submitted_value: number | null;
  status: 'answered' | 'timeout' | 'blank';
  score: StepScoreResult;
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
  stage1_timeout: boolean;
  stage1_steps: (StepRecord | null)[];
  transition_started_server_ms: number | null;
  stage2_started_server_ms: number | null;
  stage2_ended_server_ms: number | null;
  stage2_timeout: boolean;
  stage2_steps: (StepRecord | null)[];
  step_revert_count: number;
  reverted_draft_value: number | null;
  message_generated_mono: number | null;
  message_generated_run_id: string | null;
  boundary_received_mono: number | null;
  boundary_received_run_id: string | null;
  et3_revealed_server_ms: number | null;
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
    step_index: number;
  } | null;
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
  et0_step2_delay_ms?: number;
  render_mode?: 'image' | 'text';
  card_width_px?: number;
  card_scale?: number;
  card_assets?: Record<string, { sha256: string; source_width: number; source_height: number }>;
  plan: PlannedTrial[];
  stimuli: Record<string, ShStimulus>;
  math_sets: Record<string, MathSetSpec>;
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
  current_step_index: 0 | 1 | 2;
  snapshot: SessionSnapshot;
  trials: TrialState[];
  nasa_tlx: {
    scores: Record<NasaTlxItemSpec['key'], number>;
    workload_mean: number;
    submitted_server_ms: number;
  } | null;
  completed_at_wall: string | null;
}

export interface Stage3StoreOptions {
  renderMode?: 'image' | 'text';
  cardWidthPx?: number;
  cardsDir?: string;
  /** ET0 即时介入触发延时：进入阶段 1 第 2 步计算后的毫秒数（正式实验默认 5000ms） */
  et0DelayMs?: number;
}

export class Stage3Store {
  readonly db: DatabaseSync;
  readonly adapter: Stage3GlassesAdapter;
  readonly mode: 'mock' | 'device';
  readonly renderMode: 'image' | 'text';
  readonly et0DelayMs: number;
  readonly cardAssets: ReadonlyMap<string, CardImageAsset>;
  readonly serverRunId: string;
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
    options: Stage3StoreOptions = {},
  ) {
    this.adapter = adapter;
    this.mode = mode;
    this.clock = clock;
    this.cardAssets = loadCardAssetCatalog(options.cardsDir);
    this.renderMode = options.renderMode ?? (mode === 'device' ? (adapter.sendImage ? 'image' : 'text') : 'image');
    this.et0DelayMs =
      options.et0DelayMs !== undefined && Number.isInteger(options.et0DelayMs) && options.et0DelayMs >= 0
        ? options.et0DelayMs
        : DEFAULT_ET0_STEP2_DELAY_MS;
    this.cardWidthPx = normalizeCardWidthPx(options.cardWidthPx ?? DEFAULT_CARD_WIDTH_PX);
    this.serverRunId = randomUUID().slice(0, 12);
    this.db = new DatabaseSync(dbPath);

    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=FULL;
      PRAGMA foreign_keys=ON;

      CREATE TABLE IF NOT EXISTS s3_sessions (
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

      CREATE TABLE IF NOT EXISTS s3_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL REFERENCES s3_sessions(session_id),
        seq INTEGER NOT NULL,
        event_id TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL,
        trial_index INTEGER,
        stage_index INTEGER,
        step_index INTEGER,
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

      CREATE TABLE IF NOT EXISTS s3_messages (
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

      CREATE TABLE IF NOT EXISTS s3_message_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_id TEXT NOT NULL REFERENCES s3_messages(request_id),
        kind TEXT NOT NULL,
        server_run_id TEXT NOT NULL,
        server_mono_ms REAL NOT NULL,
        server_wall_utc TEXT NOT NULL,
        data_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS s3_device_events (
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

      CREATE TABLE IF NOT EXISTS s3_deleted_sessions (
        session_id TEXT PRIMARY KEY REFERENCES s3_sessions(session_id),
        deleted_at TEXT NOT NULL
      );
    `);

    for (const table of ['s3_events', 's3_messages', 's3_message_log', 's3_device_events', 's3_deleted_sessions']) {
      this.db.exec(`
        CREATE TRIGGER IF NOT EXISTS ${table}_no_update BEFORE UPDATE ON ${table}
        BEGIN SELECT RAISE(ABORT, '${table} 只追加，禁止更新'); END;
        CREATE TRIGGER IF NOT EXISTS ${table}_no_delete BEFORE DELETE ON ${table}
        BEGIN SELECT RAISE(ABORT, '${table} 只追加，禁止删除'); END;
      `);
    }
    this.db.exec(`
      CREATE TRIGGER IF NOT EXISTS s3_sessions_no_delete BEFORE DELETE ON s3_sessions
      BEGIN SELECT RAISE(ABORT, 's3_sessions 禁止物理删除，请软删除'); END;
    `);

    // 启动恢复：未完成的发送意图一律标为 unknown，绝不重放
    const allMsgs = this.db.prepare('SELECT request_id FROM s3_messages').all() as { request_id: string }[];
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

  private nowWallIso(): string {
    return new Date(this.clock.wall()).toISOString();
  }

  private nowMono(): number {
    return this.clock.mono();
  }

  private track<T>(promise: Promise<T>): Promise<T> {
    this.pendingOps.add(promise);
    void promise.finally(() => this.pendingOps.delete(promise));
    return promise;
  }

  async flushPending(): Promise<void> {
    while (this.pendingOps.size > 0) {
      await Promise.allSettled([...this.pendingOps]);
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

  private appendMessageLog(requestId: string, kind: string, data: Record<string, unknown>): void {
    this.db.prepare(`
      INSERT INTO s3_message_log(request_id, kind, server_run_id, server_mono_ms, server_wall_utc, data_json)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(requestId, kind, this.serverRunId, this.nowMono(), this.nowWallIso(), JSON.stringify(data));
  }

  getMessageLogs(requestId: string): MessageLogEntry[] {
    const rows = this.db.prepare('SELECT * FROM s3_message_log WHERE request_id=? ORDER BY id').all(requestId) as any[];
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
    const rows = this.db.prepare('SELECT * FROM s3_device_events WHERE request_id=? ORDER BY device_monotonic_ms, server_received_mono').all(requestId) as any[];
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
    const rows = this.db.prepare('SELECT * FROM s3_messages WHERE session_id=? ORDER BY trial_index, rowid ASC').all(sessionId) as any[];
    return rows.map((r) => this.summarizeMessage({ ...r, is_test: Boolean(r.is_test) }));
  }

  getLatestMessageForTrial(sessionId: string, trialIndex: number): MessageStatusSummary | null {
    const row = this.db.prepare('SELECT * FROM s3_messages WHERE session_id=? AND trial_index=? AND is_test=0 ORDER BY rowid DESC LIMIT 1').get(sessionId, trialIndex) as any;
    return row ? this.summarizeMessage({ ...row, is_test: false }) : null;
  }

  getActiveShowingMessage(): MessageStatusSummary | null {
    const rows = this.db.prepare('SELECT * FROM s3_messages ORDER BY rowid DESC LIMIT 10').all() as any[];
    for (const r of rows) {
      const summary = this.summarizeMessage({ ...r, is_test: Boolean(r.is_test) });
      if (summary.showing) return summary;
    }
    return null;
  }

  getLatestManualTestSummary(): MessageStatusSummary | null {
    const row = this.db
      .prepare('SELECT * FROM s3_messages WHERE is_test=1 ORDER BY rowid DESC LIMIT 1')
      .get() as any;
    return row ? this.summarizeMessage({ ...row, is_test: true }) : null;
  }

  getCardDisplayConfig() {
    const syncedSet = new Set(this.adapter.getSyncedShas?.() ?? []);
    const preparedSet = new Set(this.adapter.getPreparedLru?.() ?? []);
    return {
      render_mode: this.renderMode,
      base_width_px: FIGMA_CARD_BASE_WIDTH_PX,
      width_px: this.cardWidthPx,
      scale: scaleFromWidthPx(this.cardWidthPx),
      min_width_px: MIN_CARD_WIDTH_PX,
      max_width_px: MAX_CARD_WIDTH_PX,
      synced_count: syncedSet.size,
      total_cards: this.cardAssets.size,
      cards: [...this.cardAssets.values()].map((c) => ({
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
    if (this.mode !== 'device') {
      throw new Error('当前为 Mock 模式，无需唤醒真机。');
    }
    if (this.hasActiveFormalTrial() || this.getActiveShowingMessage()) {
      throw new Error('当前有进行中的正式试次或在显消息，禁止执行设备拉起操作。');
    }
    if (!this.adapter.wakeAndLaunchApp) {
      await this.adapter.probe?.();
    } else {
      await this.adapter.wakeAndLaunchApp();
    }
    await this.pollDevice();
    return { glasses_status: this.adapter.getStatus(), device_problem: this.deviceProblem() };
  }

  async syncAllCardsToDevice(): Promise<SyncAllCardsResult> {
    if (this.mode !== 'device') {
      throw new Error('当前为 Mock 预演模式，无需向真机预传图片。');
    }
    if (this.hasActiveFormalTrial() || this.getActiveShowingMessage()) {
      throw new Error('当前有进行中的正式试次或在显消息，禁止预传卡片。');
    }
    if (!this.adapter.syncAllCardImages) {
      throw new Error('当前设备适配器未启用图片卡片模式。');
    }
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

  /** 创建新会话并冻结全部材料与拉丁方快照 */
  createSession(participantId: string, stageLimitSec = DEFAULT_STAGE_LIMIT_SEC): DerivedSession {
    const pid = String(participantId ?? '').trim().toUpperCase();
    if (!ALLOWED_PARTICIPANTS.includes(pid)) {
      throw new Error(`被试编号无效：${participantId}（可选：${ALLOWED_PARTICIPANTS.join('、')}）`);
    }
    if (!Number.isInteger(stageLimitSec) || (stageLimitSec !== 0 && (stageLimitSec < 20 || stageLimitSec > 180))) {
      throw new Error('单阶段限时须为 0（不限时）或 20—180 秒之间的整数。');
    }

    if (this.mode === 'device') {
      const problem = this.deviceProblem();
      if (problem) throw new Error(`真机模式未就绪，拒绝创建正式会话：${problem}`);
    }

    const plan = buildShPlanForParticipant(pid);
    const stimuli: Record<string, ShStimulus> = {};
    const math_sets: Record<string, MathSetSpec> = {};
    for (const tr of plan) {
      const st = STIMULUS_BY_ID.get(tr.stimulus_id);
      const ms = MATH_SET_BY_ID.get(tr.math_set_id);
      if (!st || !ms) throw new Error(`材料映射缺失：${tr.stimulus_id} / ${tr.math_set_id}`);
      stimuli[tr.stimulus_id] = st;
      math_sets[tr.math_set_id] = ms;
    }

    const card_assets: Record<string, { sha256: string; source_width: number; source_height: number }> = {};
    for (const tr of plan) {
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
      et0_step2_delay_ms: this.et0DelayMs,
      render_mode: this.renderMode,
      card_width_px: this.cardWidthPx,
      card_scale: scaleFromWidthPx(this.cardWidthPx),
      card_assets,
      plan,
      stimuli,
      math_sets,
    };

    const sessionId = `${pid}-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`;
    const wall = this.nowWallIso();
    const mono = this.nowMono();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare(`
        INSERT INTO s3_sessions(session_id, participant_id, material_version, material_hash, stage_limit_sec, created_at_wall, created_at_mono, server_run_id, snapshot_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(sessionId, pid, MATERIAL_VERSION, snapshot.material_hash, stageLimitSec, wall, mono, this.serverRunId, JSON.stringify(snapshot));

      this.insertEventRaw(sessionId, {
        event_id: `ev-${randomUUID()}`,
        kind: 'session_created',
        trial_index: null,
        stage_index: null,
        step_index: null,
        client: null,
        data: { participant_id: pid, mode: this.mode, stage_limit_sec: stageLimitSec, material_version: MATERIAL_VERSION },
      }, mono, wall);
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
    this.db.prepare('INSERT OR IGNORE INTO s3_deleted_sessions(session_id, deleted_at) VALUES (?, ?)').run(sessionId, this.nowWallIso());
  }

  private requireSessionRow(sessionId: string): any {
    const row = this.db.prepare('SELECT * FROM s3_sessions WHERE session_id=?').get(sessionId);
    if (!row) throw new Error('会话不存在。');
    return row;
  }

  listSessions(includeDeleted = false): { session_id: string; participant_id: string; created_at_wall: string; deleted: boolean }[] {
    const rows = this.db.prepare(`
      SELECT s.session_id, s.participant_id, s.created_at_wall,
             CASE WHEN d.session_id IS NOT NULL THEN 1 ELSE 0 END AS is_deleted
      FROM s3_sessions s
      LEFT JOIN s3_deleted_sessions d ON d.session_id = s.session_id
      ORDER BY s.created_at_wall DESC
    `).all() as any[];
    return rows
      .map((r) => ({ session_id: r.session_id, participant_id: r.participant_id, created_at_wall: r.created_at_wall, deleted: Boolean(r.is_deleted) }))
      .filter((r) => includeDeleted || !r.deleted);
  }

  getEvents(sessionId: string): StoredEvent[] {
    const rows = this.db.prepare('SELECT * FROM s3_events WHERE session_id=? ORDER BY seq').all(sessionId) as any[];
    return rows.map((r) => ({
      id: r.id,
      session_id: r.session_id,
      seq: r.seq,
      event_id: r.event_id,
      kind: r.kind,
      trial_index: r.trial_index,
      stage_index: r.stage_index,
      step_index: r.step_index,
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
      step_index: number | null;
      client: ClientTiming | null;
      data: Record<string, unknown>;
    },
    monoNow = this.nowMono(),
    wallNow = this.nowWallIso(),
  ): { inserted: boolean; seq: number; elapsed_ms: number; mono_ms: number } {
    const existing = this.db.prepare('SELECT seq, server_elapsed_ms, server_mono_ms FROM s3_events WHERE event_id=?').get(payload.event_id) as any;
    if (existing) {
      return { inserted: false, seq: existing.seq, elapsed_ms: existing.server_elapsed_ms, mono_ms: existing.server_mono_ms };
    }
    const sess = this.requireSessionRow(sessionId);
    const last = this.db.prepare('SELECT MAX(seq) AS max_seq FROM s3_events WHERE session_id=?').get(sessionId) as { max_seq: number | null };
    const nextSeq = (last?.max_seq ?? 0) + 1;
    // 同进程用精确单调差；跨重启保持非负累计口径（基于上条事件 wall 差，明确记录 server_run_id 区分）
    let elapsedMs = 0;
    if (sess.server_run_id === this.serverRunId) {
      elapsedMs = Math.max(0, Math.round(monoNow - sess.created_at_mono));
    } else {
      elapsedMs = Math.max(0, Date.parse(wallNow) - Date.parse(sess.created_at_wall));
    }

    this.db.prepare(`
      INSERT INTO s3_events(
        session_id, seq, event_id, kind, trial_index, stage_index, step_index,
        client_page_id, client_mono_ms, client_wall_ms,
        server_run_id, server_mono_ms, server_elapsed_ms, server_wall_utc, data_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      sessionId,
      nextSeq,
      payload.event_id,
      payload.kind,
      payload.trial_index,
      payload.stage_index,
      payload.step_index,
      payload.client?.page_id ?? null,
      payload.client?.mono_ms ?? null,
      payload.client?.wall_ms ?? null,
      this.serverRunId,
      monoNow,
      elapsedMs,
      wallNow,
      JSON.stringify(payload.data),
    );
    return { inserted: true, seq: nextSeq, elapsed_ms: elapsedMs, mono_ms: monoNow };
  }

  getSession(sessionId: string): DerivedSession {
    const row = this.requireSessionRow(sessionId);
    const deleted = Boolean(this.db.prepare('SELECT 1 FROM s3_deleted_sessions WHERE session_id=?').get(sessionId));
    const snapshot: SessionSnapshot = JSON.parse(row.snapshot_json);
    const events = this.getEvents(sessionId);

    const trials: TrialState[] = snapshot.plan.map((plan) => ({
      plan,
      context_started_server_ms: null,
      stage1_started_server_ms: null,
      stage1_ended_server_ms: null,
      stage1_timeout: false,
      stage1_steps: [null, null, null],
      transition_started_server_ms: null,
      stage2_started_server_ms: null,
      stage2_ended_server_ms: null,
      stage2_timeout: false,
      stage2_steps: [null, null, null],
      step_revert_count: 0,
      reverted_draft_value: null,
      message_generated_mono: null,
      message_generated_run_id: null,
      boundary_received_mono: null,
      boundary_received_run_id: null,
      et3_revealed_server_ms: null,
      dismiss_events: [],
      first_input_after_dismiss: null,
      eval_result: null,
      anomalies: [],
    }));

    let phase: SessionPhase = 'INTRO';
    let currentTrial = 0;
    let currentStep: 0 | 1 | 2 = 0;
    let nasaTlx: DerivedSession['nasa_tlx'] = null;
    let completedWall: string | null = null;

    // 临时追踪每个 (trial, stage, step) 的首次浏览器输入，及 ET0 是否已正式触发
    const firstInputs = new Map<string, { page_id: string; mono_ms: number }>();
    const et0FiredTrials = new Set<number>();

    for (const ev of events) {
      const tr = ev.trial_index !== null && ev.trial_index >= 0 && ev.trial_index < trials.length ? trials[ev.trial_index] : null;
      switch (ev.kind) {
        case 'intro_completed': {
          phase = 'TRIAL_CONTEXT';
          currentTrial = 0;
          currentStep = 0;
          if (trials[0]) trials[0].context_started_server_ms = ev.server_elapsed_ms;
          break;
        }
        case 'stage1_started': {
          if (tr) {
            phase = 'TRIAL_STAGE1';
            currentTrial = tr.plan.trial_index;
            currentStep = 0;
            tr.stage1_started_server_ms = ev.server_elapsed_ms;
          }
          break;
        }
        case 'step_first_input': {
          if (tr && ev.stage_index !== null && ev.step_index !== null && ev.client_page_id && ev.client_mono_ms !== null) {
            const key = `${ev.trial_index}:${ev.stage_index}:${ev.step_index}`;
            if (!firstInputs.has(key)) {
              firstInputs.set(key, { page_id: ev.client_page_id, mono_ms: ev.client_mono_ms });
            }
            // 若该试次已有关闭按键记录，且同页面单调时钟晚于首次关闭键，记录首个恢复输入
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
                step_index: ev.step_index,
              };
            }
          }
          break;
        }
        case 'et0_trigger_fired': {
          if (tr) {
            et0FiredTrials.add(tr.plan.trial_index);
            tr.message_generated_mono = ev.server_mono_ms;
            tr.message_generated_run_id = ev.server_run_id;
          }
          break;
        }
        case 'et0_skipped_stage1_ended_early': {
          if (tr) tr.anomalies.push('et0_stage1_ended_before_delay');
          break;
        }
        case 'step_reverted': {
          if (tr && (ev.stage_index === 1 || ev.stage_index === 2) && ev.step_index !== null) {
            const expectedPhase: SessionPhase = ev.stage_index === 1 ? 'TRIAL_STAGE1' : 'TRIAL_STAGE2';
            const targetStep = ev.step_index as 0 | 1;
            if (phase === expectedPhase && currentTrial === tr.plan.trial_index && targetStep >= 0 && targetStep < currentStep) {
              const stepsArr = ev.stage_index === 1 ? tr.stage1_steps : tr.stage2_steps;
              const prevSubmitted = stepsArr[targetStep]?.submitted_value ?? null;
              for (let k = targetStep; k <= 2; k += 1) {
                stepsArr[k] = null;
                firstInputs.delete(`${ev.trial_index}:${ev.stage_index}:${k}`);
              }
              currentStep = targetStep;
              tr.step_revert_count += 1;
              tr.reverted_draft_value = prevSubmitted;
            }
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
        case 'step_submitted': {
          if (tr && ev.stage_index !== null && ev.step_index !== null) {
            const mathSet = snapshot.math_sets[tr.plan.math_set_id];
            const stageSpec = ev.stage_index === 1 ? mathSet.stage1 : mathSet.stage2;
            const stepsArr = ev.stage_index === 1 ? tr.stage1_steps : tr.stage2_steps;
            const stepIdx = ev.step_index as 0 | 1 | 2;
            const val = typeof ev.data.value === 'number' ? ev.data.value : null;
            const prevVal = stepIdx === 0 ? null : (stepsArr[stepIdx - 1]?.submitted_value ?? null);
            const score = scoreMathStep(stageSpec, stepIdx, val, prevVal);
            const fi = firstInputs.get(`${ev.trial_index}:${ev.stage_index}:${stepIdx}`);
            stepsArr[stepIdx] = {
              step_index: stepIdx,
              submitted_value: val,
              status: val === null ? 'blank' : 'answered',
              score,
              first_input_client_page_id: fi?.page_id ?? null,
              first_input_client_mono_ms: fi?.mono_ms ?? null,
              submit_client_page_id: ev.client_page_id,
              submit_client_mono_ms: ev.client_mono_ms,
              submit_server_elapsed_ms: ev.server_elapsed_ms,
            };
            tr.reverted_draft_value = null;

            if (ev.stage_index === 1) {
              if (stepIdx === 0) {
                currentStep = 1;
                if (!et0FiredTrials.has(tr.plan.trial_index)) {
                  tr.message_generated_mono = ev.server_mono_ms;
                  tr.message_generated_run_id = ev.server_run_id;
                }
              } else if (stepIdx === 1) {
                currentStep = 2;
              } else {
                tr.stage1_ended_server_ms = ev.server_elapsed_ms;
                tr.transition_started_server_ms = ev.server_elapsed_ms;
                tr.boundary_received_mono = ev.server_mono_ms;
                tr.boundary_received_run_id = ev.server_run_id;
                phase = 'TRIAL_TRANSITION';
                currentStep = 0;
              }
            } else {
              if (stepIdx === 0) currentStep = 1;
              else if (stepIdx === 1) currentStep = 2;
              else {
                tr.stage2_ended_server_ms = ev.server_elapsed_ms;
                phase = 'TRIAL_EVAL';
                currentStep = 0;
                if (tr.plan.strategy === 'ET3') {
                  tr.et3_revealed_server_ms = ev.server_elapsed_ms;
                }
              }
            }
          }
          break;
        }
        case 'stage_timeout': {
          if (tr && ev.stage_index !== null) {
            const mathSet = snapshot.math_sets[tr.plan.math_set_id];
            const stageSpec = ev.stage_index === 1 ? mathSet.stage1 : mathSet.stage2;
            const stepsArr = ev.stage_index === 1 ? tr.stage1_steps : tr.stage2_steps;
            for (const sIdx of [0, 1, 2] as const) {
              if (!stepsArr[sIdx]) {
                const prevVal = sIdx === 0 ? null : (stepsArr[sIdx - 1]?.submitted_value ?? null);
                stepsArr[sIdx] = {
                  step_index: sIdx,
                  submitted_value: null,
                  status: 'timeout',
                  score: scoreMathStep(stageSpec, sIdx, null, prevVal),
                  first_input_client_page_id: null,
                  first_input_client_mono_ms: null,
                  submit_client_page_id: ev.client_page_id,
                  submit_client_mono_ms: ev.client_mono_ms,
                  submit_server_elapsed_ms: ev.server_elapsed_ms,
                };
              }
            }
            if (ev.stage_index === 1) {
              tr.stage1_timeout = true;
              tr.stage1_ended_server_ms = ev.server_elapsed_ms;
              tr.transition_started_server_ms = ev.server_elapsed_ms;
              tr.anomalies.push('stage1_timeout');
              if (tr.plan.strategy === 'ET2') tr.anomalies.push('et2_suppressed_by_stage1_timeout');
              phase = 'TRIAL_TRANSITION';
              currentStep = 0;
            } else {
              tr.stage2_timeout = true;
              tr.stage2_ended_server_ms = ev.server_elapsed_ms;
              tr.anomalies.push('stage2_timeout');
              phase = 'TRIAL_EVAL';
              currentStep = 0;
              if (tr.plan.strategy === 'ET3') {
                tr.et3_revealed_server_ms = ev.server_elapsed_ms;
              }
            }
          }
          break;
        }
        case 'stage2_started': {
          if (tr) {
            phase = 'TRIAL_STAGE2';
            currentTrial = tr.plan.trial_index;
            currentStep = 0;
            tr.stage2_started_server_ms = ev.server_elapsed_ms;
          }
          break;
        }
        case 'trial_eval_submitted': {
          if (tr) {
            const q2Aw = (ev.data.q2_awareness ?? 'unsure') as AwarenessCode;
            const q2_1Shown = Boolean(ev.data.q2_1_shown);
            tr.eval_result = {
              q1_interference: Number(ev.data.q1_interference),
              q2_awareness: q2Aw,
              q2_1_shown: q2_1Shown,
              q2_1_choice: ev.data.q2_1_choice ? String(ev.data.q2_1_choice) : null,
              q2_1_correct: typeof ev.data.q2_1_correct === 'boolean' ? ev.data.q2_1_correct : null,
              q3_acceptability: Number(ev.data.q3_acceptability ?? ev.data.q4_satisfaction ?? 0),
              q4_preferred_strategy: (ev.data.q4_preferred_strategy ?? ev.data.q5_preferred_strategy) as StrategyCode,
              submitted_server_ms: ev.server_elapsed_ms,
            };
            if (tr.plan.trial_index + 1 < trials.length) {
              currentTrial = tr.plan.trial_index + 1;
              currentStep = 0;
              phase = 'TRIAL_CONTEXT';
              trials[currentTrial].context_started_server_ms = ev.server_elapsed_ms;
            } else {
              phase = 'NASA_TLX';
              currentStep = 0;
            }
          }
          break;
        }
        case 'trial_eval_corrected': {
          if (tr && tr.eval_result) {
            tr.eval_result = {
              ...tr.eval_result,
              ...(ev.data.q1_interference !== undefined ? { q1_interference: Number(ev.data.q1_interference) } : {}),
              ...(ev.data.q2_awareness !== undefined ? { q2_awareness: ev.data.q2_awareness as AwarenessCode } : {}),
              ...(ev.data.q3_acceptability !== undefined ? { q3_acceptability: Number(ev.data.q3_acceptability) } : {}),
              ...(ev.data.q4_preferred_strategy !== undefined
                ? { q4_preferred_strategy: ev.data.q4_preferred_strategy as StrategyCode }
                : {}),
            };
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
      }
    }

    return {
      session_id: row.session_id,
      participant_id: row.participant_id,
      created_at_wall: row.created_at_wall,
      created_at_mono: row.created_at_mono,
      created_run_id: row.server_run_id,
      stage_limit_sec: row.stage_limit_sec,
      deleted,
      phase,
      current_trial_index: currentTrial,
      current_step_index: currentStep,
      snapshot,
      trials,
      nasa_tlx: nasaTlx,
      completed_at_wall: completedWall,
    };
  }

  /** 对外公开的被试端视图：严禁泄露标准答案或未解锁步骤公式 */
  buildParticipantView(sessionId: string) {
    const s = this.getSession(sessionId);
    const trial = s.trials[s.current_trial_index] ?? null;
    const stimulus = trial ? s.snapshot.stimuli[trial.plan.stimulus_id] : null;
    const mathSet = trial ? s.snapshot.math_sets[trial.plan.math_set_id] : null;
    const msg = trial ? this.getLatestMessageForTrial(sessionId, trial.plan.trial_index) : null;

    let stageView: Record<string, unknown> | null = null;
    if (trial && mathSet && (s.phase === 'TRIAL_STAGE1' || s.phase === 'TRIAL_STAGE2')) {
      const stageNum: 1 | 2 = s.phase === 'TRIAL_STAGE1' ? 1 : 2;
      const spec = stageNum === 1 ? mathSet.stage1 : mathSet.stage2;
      const recorded = stageNum === 1 ? trial.stage1_steps : trial.stage2_steps;
      stageView = {
        stage_index: stageNum,
        stage_limit_sec: s.stage_limit_sec,
        vars: spec.var_names.map((name, i) => ({ name, value: spec.vars[i] })),
        current_step_index: s.current_step_index,
        steps: ([0, 1, 2] as const).map((idx) => {
          if (idx < s.current_step_index) {
            return {
              step_index: idx,
              state: 'locked',
              label: spec.step_labels[idx],
              formula: spec.formulas[idx],
              submitted_value: recorded[idx]?.submitted_value ?? null,
              can_revert: true,
            };
          }
          if (idx === s.current_step_index) {
            return {
              step_index: idx,
              state: 'active',
              label: spec.step_labels[idx],
              formula: spec.formulas[idx],
              submitted_value: null,
              initial_value: trial.reverted_draft_value,
            };
          }
          return {
            step_index: idx,
            state: 'upcoming',
            label: spec.step_labels[idx],
            formula: null, // 禁止提前偷看未解锁步骤公式
            submitted_value: null,
          };
        }),
      };
    }

    return {
      session_id: s.session_id,
      participant_id: s.participant_id,
      mode: this.mode,
      phase: s.phase,
      total_formal_trials: s.trials.filter((t) => !t.plan.is_practice).length,
      current_trial_index: s.current_trial_index,
      is_practice: trial?.plan.is_practice ?? false,
      math_set_id: trial?.plan.math_set_id ?? null,
      context_min_read_ms: CONTEXT_MIN_READ_MS,
      stage_limit_sec: s.stage_limit_sec,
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
      step_index: null,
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
      step_index: 0,
      client,
      data: {},
    });
    const updated = this.getSession(sessionId);
    const trial = updated.trials[trialIndex];
    if (this.mode === 'device' && !this.getActiveShowingMessage()) {
      if (trial && trial.plan.strategy === 'ET0') {
        this.track(Promise.resolve(this.adapter.warmAudioHal?.()).catch(() => {}));
      }
    }
    return updated;
  }

  recordClientEvent(
    sessionId: string,
    eventId: string,
    kind: 'step_first_input' | 'context_shown' | 'transition_shown' | 'eval_shown',
    trialIndex: number | null,
    stageIndex: number | null,
    stepIndex: number | null,
    client: ClientTiming | null,
    data: Record<string, unknown> = {},
  ): void {
    this.requireSessionRow(sessionId);
    this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind,
      trial_index: trialIndex,
      stage_index: stageIndex,
      step_index: stepIndex,
      client,
      data,
    });
    // 静默预热扬声器 HAL：当被试开始输入 ET0(阶段1第1步) 或 ET2(阶段1第3步) 时提前唤醒音频管线，避免提交瞬间卡顿与音画异步
    if (
      this.mode === 'device' &&
      kind === 'step_first_input' &&
      trialIndex !== null &&
      stageIndex === 1 &&
      (stepIndex === 0 || stepIndex === 2) &&
      !this.getActiveShowingMessage()
    ) {
      const s = this.getSession(sessionId);
      const tr = s.trials[trialIndex];
      if (
        tr &&
        ((stepIndex === 0 && tr.plan.strategy === 'ET0') || (stepIndex === 2 && tr.plan.strategy === 'ET2'))
      ) {
        this.track(Promise.resolve(this.adapter.warmAudioHal?.()).catch(() => {}));
      }
    }
  }

  submitStep(
    sessionId: string,
    eventId: string,
    trialIndex: number,
    stageIndex: 1 | 2,
    stepIndex: 0 | 1 | 2,
    rawValue: unknown,
    client: ClientTiming | null,
  ): DerivedSession {
    const s = this.getSession(sessionId);
    const expectedPhase: SessionPhase = stageIndex === 1 ? 'TRIAL_STAGE1' : 'TRIAL_STAGE2';
    if (s.phase !== expectedPhase || s.current_trial_index !== trialIndex || s.current_step_index !== stepIndex) {
      return s;
    }

    const parsed = rawValue === '' || rawValue === null || rawValue === undefined ? null : Number(rawValue);
    if (parsed !== null && (!Number.isInteger(parsed) || parsed < -9999 || parsed > 99999)) {
      throw new Error('请输入有效整数答案。');
    }

    const res = this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind: 'step_submitted',
      trial_index: trialIndex,
      stage_index: stageIndex,
      step_index: stepIndex,
      client,
      data: { value: parsed },
    });

    if (res.inserted) {
      const updated = this.getSession(sessionId);
      const trial = updated.trials[trialIndex];
      const timerKey = `${sessionId}:${trialIndex}`;
      // ET0 即时介入：进入阶段 1 第 2 步计算后延迟 et0_step2_delay_ms（默认 5000ms）触发，且同一试次绝不重复发送
      if (
        stageIndex === 1 &&
        stepIndex === 0 &&
        trial.plan.strategy === 'ET0' &&
        !this.getLatestMessageForTrial(sessionId, trialIndex)
      ) {
        const delayMs = updated.snapshot.et0_step2_delay_ms ?? this.et0DelayMs;
        if (delayMs <= 0) {
          this.dispatchTrialMessage(updated, trialIndex, res.mono_ms, null);
        } else {
          this.scheduleEt0Step2Trigger(sessionId, trialIndex, delayMs, res.mono_ms);
        }
      }
      // 阶段 1 结束：取消尚未触发的 ET0 定时器（避免跨入阶段边界污染 ET0 条件）；若为 ET2 则在节点瞬间派发
      if (stageIndex === 1 && stepIndex === 2) {
        if (this.et0Timers.has(timerKey)) {
          this.clearEt0Timers(timerKey);
          if (trial.plan.strategy === 'ET0' && !this.getLatestMessageForTrial(sessionId, trialIndex)) {
            this.insertEventRaw(sessionId, {
              event_id: `et0-early-${sessionId}-${trialIndex}`,
              kind: 'et0_skipped_stage1_ended_early',
              trial_index: trialIndex,
              stage_index: 1,
              step_index: 2,
              client: null,
              data: { scheduled_delay_ms: updated.snapshot.et0_step2_delay_ms ?? this.et0DelayMs },
            });
          }
        }
        if (trial.plan.strategy === 'ET2') {
          this.dispatchTrialMessage(updated, trialIndex, trial.message_generated_mono, res.mono_ms);
        }
      }
    }

    return this.getSession(sessionId);
  }

  /** 同阶段内回退修改前序步骤答案（只追加 step_reverted 审计事件；禁止跨阶段回退以保护 ET2 边界与防泄题规则） */
  revertStep(
    sessionId: string,
    eventId: string,
    trialIndex: number,
    stageIndex: 1 | 2,
    targetStepIndex: 0 | 1,
    client: ClientTiming | null,
  ): DerivedSession {
    const s = this.getSession(sessionId);
    const expectedPhase: SessionPhase = stageIndex === 1 ? 'TRIAL_STAGE1' : 'TRIAL_STAGE2';
    if (
      s.phase !== expectedPhase ||
      s.current_trial_index !== trialIndex ||
      targetStepIndex < 0 ||
      targetStepIndex >= s.current_step_index
    ) {
      return s;
    }

    const tr = s.trials[trialIndex];
    const stepsArr = stageIndex === 1 ? tr.stage1_steps : tr.stage2_steps;
    const previousValue = stepsArr[targetStepIndex]?.submitted_value ?? null;

    const res = this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind: 'step_reverted',
      trial_index: trialIndex,
      stage_index: stageIndex,
      step_index: targetStepIndex,
      client,
      data: {
        from_step_index: s.current_step_index,
        to_step_index: targetStepIndex,
        previous_value: previousValue,
      },
    });

    // 若阶段 1 回退到第 1 步且尚未触发 ET0 定时器，则取消原定时器，待重新提交 S1 后重新计时 5 秒
    if (res.inserted && stageIndex === 1 && targetStepIndex === 0) {
      this.clearEt0Timers(`${sessionId}:${trialIndex}`);
    }

    return this.getSession(sessionId);
  }

  private scheduleEt0Step2Trigger(
    sessionId: string,
    trialIndex: number,
    delayMs: number,
    s1SubmitMono: number,
  ): void {
    const timerKey = `${sessionId}:${trialIndex}`;
    this.clearEt0Timers(timerKey);
    const handles: NodeJS.Timeout[] = [];

    // 在触发前 ~1.5 秒静默预热扬声器 HAL，确保第 5 秒准时弹出时音画差控制在 ~7ms
    if (this.mode === 'device' && this.adapter.warmAudioHal && delayMs >= 1600) {
      const prewarmTimer = setTimeout(() => {
        if (this.closed) return;
        try {
          const cur = this.getSession(sessionId);
          if (!cur.deleted && cur.phase === 'TRIAL_STAGE1' && cur.current_trial_index === trialIndex && !this.getActiveShowingMessage()) {
            this.track(Promise.resolve(this.adapter.warmAudioHal?.()).catch(() => {}));
          }
        } catch {
          // 忽略会话已关闭时的异常
        }
      }, delayMs - 1500);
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
            step_index: latest.current_step_index,
            client: null,
            data: {
              scheduled_delay_ms: delayMs,
              actual_delay_from_s1_ms: Math.round(firedMono - s1SubmitMono),
            },
          },
          firedMono,
        );
        const refreshed = this.getSession(sessionId);
        this.dispatchTrialMessage(refreshed, trialIndex, fired.mono_ms, null);
      } catch {
        // 避免定时器回调内未捕获异常中断服务
      }
    }, delayMs);
    fireTimer.unref?.();
    handles.push(fireTimer);
    this.et0Timers.set(timerKey, handles);
  }

  triggerStageTimeout(
    sessionId: string,
    eventId: string,
    trialIndex: number,
    stageIndex: 1 | 2,
    client: ClientTiming | null,
  ): DerivedSession {
    const s = this.getSession(sessionId);
    const expectedPhase: SessionPhase = stageIndex === 1 ? 'TRIAL_STAGE1' : 'TRIAL_STAGE2';
    if (s.phase !== expectedPhase || s.current_trial_index !== trialIndex) return s;

    if (stageIndex === 1) {
      this.clearEt0Timers(`${sessionId}:${trialIndex}`);
    }
    this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind: 'stage_timeout',
      trial_index: trialIndex,
      stage_index: stageIndex,
      step_index: s.current_step_index,
      client,
      data: { stage_limit_sec: s.stage_limit_sec },
    });
    return this.getSession(sessionId);
  }

  startStage2(sessionId: string, eventId: string, trialIndex: number, client: ClientTiming | null): DerivedSession {
    const s = this.getSession(sessionId);
    if (s.phase !== 'TRIAL_TRANSITION' || s.current_trial_index !== trialIndex) return s;
    this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind: 'stage2_started',
      trial_index: trialIndex,
      stage_index: 2,
      step_index: 0,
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

    if (!['ET0', 'ET2', 'ET3'].includes(payload.q4_preferred_strategy)) {
      throw new Error('Q4 期望处理方式选项无效。');
    }

    // 严格按跳题逻辑判定 Q2-1：仅 ET0 / ET2 且 Q2 选择“有，看清了部分或全部通知内容”时计入
    const q2_1Shown = trial.plan.strategy !== 'ET3' && payload.q2_awareness === 'seen_clear';
    let q2_1Choice: string | null = null;
    let q2_1Correct: boolean | null = null;
    if (q2_1Shown) {
      const chosen = String(payload.q2_1_choice ?? '').trim();
      if (!stim.q2_1_options.includes(chosen)) {
        throw new Error('请完成 Q2-1 关键信息获取题。');
      }
      q2_1Choice = chosen;
      q2_1Correct = chosen === stim.q2_1_correct_option;
    }

    this.insertEventRaw(sessionId, {
      event_id: eventId,
      kind: 'trial_eval_submitted',
      trial_index: trialIndex,
      stage_index: null,
      step_index: null,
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
      step_index: null,
      client,
      data: { scores: clean },
    });
    return this.getSession(sessionId);
  }

  // ---------- Glasses Dispatch, Keyboard Escape Dismiss & Device Polling ----------

  private dispatchTrialMessage(
    session: DerivedSession,
    trialIndex: number,
    generatedMono: number | null,
    boundaryMono: number | null,
  ): void {
    const trial = session.trials[trialIndex];
    const stim = session.snapshot.stimuli[trial.plan.stimulus_id];
    const requestId = `${session.session_id}-t${trialIndex}-${trial.plan.stimulus_id}`;

    // 同 request_id 只落盘发送一次，永不重放
    const existing = this.db.prepare('SELECT 1 FROM s3_messages WHERE request_id=?').get(requestId);
    if (existing) return;

    const status = this.adapter.getStatus();
    const deviceId = status.source === 'device' ? (status.device_id ?? null) : null;
    const renderMode = session.snapshot.render_mode ?? this.renderMode;
    const widthPx = session.snapshot.card_width_px ?? this.cardWidthPx;
    const asset = this.cardAssets.get(stim.id) ?? null;
    const useImage = renderMode === 'image' && Boolean(this.adapter.sendImage) && Boolean(asset);
    const renderTypeLabel = useImage ? 'image' : renderMode === 'image' && this.mode === 'mock' ? 'image_mock' : 'text';
    const wall = this.nowWallIso();
    const mono = this.nowMono();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare(`
        INSERT INTO s3_messages(
          request_id, session_id, trial_index, is_test, condition_code, strategy, stimulus_id,
          text, duration_ms, display_mode, device_id, server_run_id,
          message_generated_mono, boundary_received_mono, created_wall_utc, created_mono_ms
        ) VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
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

    const req: GlassesRequest = {
      request_id: requestId,
      session_id: session.session_id,
      participant_id: session.participant_id,
      stage_id: `SH-T${trialIndex}-${trial.plan.strategy}`,
      message_id: stim.id,
      text: stim.glasses_text,
      duration_ms: session.snapshot.display_duration_ms,
      display_mode: session.snapshot.display_mode,
      ...(deviceId ? { device_id: deviceId } : {}),
    };

    this.sendRequestAsync(req, useImage && asset ? { asset, widthPx } : null);
  }

  /** 主试在 /admin 发测试消息（正式试次进行中或有在显消息时禁止；默认发 SH-P0 或指定卡片 PNG） */
  sendManualTestMessage(
    input?: string | { stimulusId?: string; text?: string },
  ): {
    request_id: string;
    stimulus_id: string;
    text: string;
    render_type: string;
    image_width_px: number | null;
    card_scale: number | null;
    image_sha256: string | null;
  } {
    if (this.hasActiveFormalTrial()) {
      throw new Error('当前有正在进行的正式试次，禁止发送手动测试消息。');
    }
    if (this.getActiveShowingMessage()) {
      throw new Error('眼镜当前仍有未结束的消息，请等待关闭或隐藏后再试。');
    }
    if (this.mode === 'device') {
      const problem = this.deviceProblem();
      if (problem) throw new Error(`眼镜未就绪：${problem}`);
    }

    const customText = typeof input === 'string' ? input : input?.text;
    const requestedStimId = typeof input === 'object' && input?.stimulusId ? String(input.stimulusId).trim() : 'SH-P0';
    const asset = this.cardAssets.get(requestedStimId) ?? null;
    if (this.renderMode === 'image' && !asset) {
      throw new Error(`未找到测试卡片资源：${requestedStimId}`);
    }
    const stim = STIMULUS_BY_ID.get(requestedStimId) ?? null;
    const text = (
      customText?.trim() ||
      stim?.glasses_text ||
      '系统测试｜雷鸟联调\n请确认双眼文字清晰、\n能听到提示音并可按 Esc 关闭。'
    ).slice(0, 200);
    const requestId = `manual-test-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`;
    const status = this.adapter.getStatus();
    const deviceId = status.source === 'device' ? (status.device_id ?? null) : null;
    const widthPx = this.cardWidthPx;
    const useImage = this.renderMode === 'image' && Boolean(this.adapter.sendImage) && Boolean(asset);
    const renderTypeLabel = useImage ? 'image' : this.renderMode === 'image' && this.mode === 'mock' ? 'image_mock' : 'text';

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare(`
        INSERT INTO s3_messages(
          request_id, session_id, trial_index, is_test, condition_code, strategy, stimulus_id,
          text, duration_ms, display_mode, device_id, server_run_id,
          message_generated_mono, boundary_received_mono, created_wall_utc, created_mono_ms
        ) VALUES (?, '__manual__', -1, 1, 'MANUAL-TEST', 'MANUAL', ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)
      `).run(
        requestId,
        asset?.stimulus_id ?? 'MANUAL',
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
      stage_id: 'MANUAL-TEST',
      message_id: asset?.stimulus_id ?? 'MANUAL',
      text,
      duration_ms: DISPLAY_DURATION_MS,
      display_mode: DISPLAY_MODE,
      ...(deviceId ? { device_id: deviceId } : {}),
    };
    this.sendRequestAsync(req, useImage && asset ? { asset, widthPx } : null);
    return {
      request_id: requestId,
      stimulus_id: asset?.stimulus_id ?? 'MANUAL',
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
        const sendOpts = {
          signal: controller.signal,
          deadline: Date.now() + SEND_TIMEOUT_MS,
        };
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

  /** 被试按 Esc 关闭眼镜消息面板：立即落盘原始按键并向眼镜发 confirm（含未 drawn 竞态单次重试） */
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
      step_index: null,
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

  /** 手动关闭最近的测试消息 */
  async dismissManualMessage(requestId: string): Promise<{ status: string }> {
    const row = this.db.prepare('SELECT * FROM s3_messages WHERE request_id=?').get(requestId) as any;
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
      const freshRow = this.db.prepare('SELECT * FROM s3_messages WHERE request_id=?').get(requestId) as any;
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
      // 真机 drawn 尚在 ~60-120ms 渲染竞态内：短暂等待后单次重试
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
        // 轮询失败留给状态接口暴露，不中断服务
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
    this.db.prepare(`
      INSERT OR IGNORE INTO s3_device_events(
        event_id, request_id, device_id, kind, device_wall_ms, device_monotonic_ms,
        clock_id, server_run_id, server_received_mono, server_received_wall, raw_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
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
    if (!caps) return '未读到眼镜能力声明（可能为旧版 a5-rayneo/1 APK，需要 v2.4.1 共享显示端）';
    if (this.renderMode === 'image') {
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
