import { DatabaseSync } from 'node:sqlite';
import { performance } from 'node:perf_hooks';
import { PreSendError, sendErrorDelivery } from '@a5/glasses/contracts.ts';
import type { GlassesAdapter, GlassesEvent, GlassesReceipt } from '@a5/glasses/contracts.ts';
import { eventProblem, reduce, messageTrigger, conditionsFor, activeMs, positionAt, t0MessageFields, triggerType, PARTICIPANT_PATTERN, PRESENTED_STATUSES, type MlEvent, type Position, type T0MessageFields } from '../public/ml1120/core.js';
import { validateContent, validateSite, type Content, type Site } from './content.ts';

export const EXPERIMENT = 'A5-ML-1120';
export const SEND_TIMEOUT_MS = 5000;
/** 设备模式下 hidden 回执可能晚到：超出呈现时长 + 本宽限仍无 hidden 时，不再视为正在显示。 */
export const DEVICE_HIDE_GRACE_MS = 5000;
export interface SyncResult { acked_through: number; accepted: number; duplicates: number; error?: string; deleted?: true }
export interface SyncMeta { page_id?: unknown; sent_mono_ms?: unknown }
export interface Clock { wall(): number; mono(): number }
export const systemClock: Clock = { wall: () => Date.now(), mono: () => performance.now() };
const STATUS_KINDS = ['not_triggered', 'not_sent', 'send_requested', 'accepted', 'failed', 'unacknowledged', 'unknown'];

export interface MessageRow extends T0MessageFields {
  request_id: string; session_id: string; participant: string; task_index: number; task_id: string; message_id: string; message_type: string; timing: string; text: string;
  trigger_seq: number | null; trigger_event_id: string | null; trigger_type: string | null; trigger_elapsed_ms: number | null; trigger_active_ms: number | null; trigger_wall_utc: string | null; trigger_position: Position | null; trigger_lag_ms: number | null; decided_wall: string; decided_mono: number;
}
export interface MessageLog { id: number; request_id: string; kind: string; at_wall: string; at_mono: number; data: Record<string, any> }
export interface MessageView extends MessageRow {
  status: string; reasons: string[]; error: string | null; send_wall: string | null; send_mono: number | null; settled_wall: string | null; receipt: GlassesReceipt | null;
  device_events: GlassesEvent[]; presented: boolean; showing: boolean; remaining_ms: number | null; source: string | null; log: MessageLog[];
}

/**
 * ML pilot（11.20）服务端：收件存档 + 眼镜信息发送（做法与 MH pilot 11.18/11.19 相同，触发时机按 ML 定义）。
 * - 事件：平板先写本机再按 seq 补传；事件表只追加，同 seq 重传相同内容视为重复，不同则拒收。
 * - 信息：每收到一批事件，按拉丁方检查本被试每个任务的指定时机（core.js messageTrigger）。每个任务最多一条信息，request_id 固定，
 *   决定（发送 / 未触发 / 未发出）只写一次；发送结果、设备事件都追加到 ml1120_message_log，从不修改、不补发。
 * - 触发事件在平板上产生，若因断网等原因晚于 max_trigger_lag_ms 才到达本机，则不发送并记录「到达过晚」，避免在错误的时刻呈现。
 */
export class Ml1120Store {
  readonly db: DatabaseSync;
  readonly content: Content;
  readonly adapter: GlassesAdapter;
  private readonly clock: Clock;
  private pending = new Set<Promise<unknown>>();
  constructor(file: string, content: Content, adapter: GlassesAdapter, clock: Clock = systemClock) {
    this.content = content; this.adapter = adapter; this.clock = clock;
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS ml1120_sessions(session_id TEXT PRIMARY KEY, participant TEXT NOT NULL, material_version TEXT NOT NULL, site_version TEXT NOT NULL, created_wall_ms REAL NOT NULL, first_received_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ml1120_events(session_id TEXT NOT NULL REFERENCES ml1120_sessions(session_id), seq INTEGER NOT NULL, id TEXT NOT NULL, type TEXT NOT NULL, body TEXT NOT NULL, received_at TEXT NOT NULL, received_mono REAL NOT NULL, PRIMARY KEY(session_id, seq), UNIQUE(session_id, id));
      CREATE TABLE IF NOT EXISTS ml1120_messages(request_id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES ml1120_sessions(session_id), task_index INTEGER NOT NULL, body TEXT NOT NULL, UNIQUE(session_id, task_index));
      CREATE TABLE IF NOT EXISTS ml1120_message_log(id INTEGER PRIMARY KEY AUTOINCREMENT, request_id TEXT NOT NULL REFERENCES ml1120_messages(request_id), kind TEXT NOT NULL, at_wall TEXT NOT NULL, at_mono REAL NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ml1120_device_events(event_id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ml1120_audit(id INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ml1120_deleted_sessions(session_id TEXT PRIMARY KEY, deleted_at TEXT NOT NULL);`);
    for (const t of ['ml1120_events', 'ml1120_messages', 'ml1120_message_log', 'ml1120_device_events', 'ml1120_audit', 'ml1120_deleted_sessions']) this.db.exec(`
      CREATE TRIGGER IF NOT EXISTS ${t}_no_update BEFORE UPDATE ON ${t} BEGIN SELECT RAISE(ABORT, '${t} 只追加'); END;
      CREATE TRIGGER IF NOT EXISTS ${t}_no_delete BEFORE DELETE ON ${t} BEGIN SELECT RAISE(ABORT, '${t} 只追加'); END;`);
    this.db.exec(`CREATE TRIGGER IF NOT EXISTS ml1120_sessions_no_delete BEFORE DELETE ON ml1120_sessions BEGIN SELECT RAISE(ABORT, 'ml1120_sessions 不可删除'); END;`);
    // 重启：发送意图已落盘但无结果的，记 unknown（可能已显示，也可能没有），绝不重发。
    for (const r of this.db.prepare('SELECT request_id FROM ml1120_messages').all() as { request_id: string }[]) {
      if (this.status(this.logs(r.request_id)) === 'send_requested') this.log(r.request_id, 'unknown', { reason: 'server_restarted_delivery_unknown', retry: false });
    }
  }
  private wallIso() { return new Date(this.clock.wall()).toISOString(); }
  private log(requestId: string, kind: string, data: Record<string, unknown>) {
    this.db.prepare('INSERT INTO ml1120_message_log(request_id,kind,at_wall,at_mono,data) VALUES (?,?,?,?,?)').run(requestId, kind, this.wallIso(), this.clock.mono(), JSON.stringify(data));
  }
  private logs(requestId: string): MessageLog[] {
    return (this.db.prepare('SELECT * FROM ml1120_message_log WHERE request_id=? ORDER BY id').all(requestId) as any[]).map(r => ({ ...r, data: JSON.parse(r.data) }));
  }
  private status(logs: MessageLog[]) {
    let s = 'none';
    for (const l of logs) {
      if (STATUS_KINDS.includes(l.kind)) s = l.kind;
      else if (l.kind === 'device_event' && (l.data.event?.kind === 'failed' || l.data.event?.kind === 'cue_failed')) s = 'failed';
      else if (l.kind === 'device_event' && ['unacknowledged', 'unknown', 'send_requested'].includes(s)) s = 'accepted';
    }
    return s;
  }
  ackedThrough(sessionId: string): number {
    const rows = this.db.prepare('SELECT seq FROM ml1120_events WHERE session_id=? ORDER BY seq').all(sessionId) as { seq: number }[];
    let n = 0; for (const r of rows) { if (r.seq !== n + 1) break; n = r.seq; } return n;
  }
  /** 接收一批事件（同一会话、按 seq 连续）。遇到第一处问题即停止；入库后检查眼镜信息是否到点。 */
  sync(sessionId: string, events: unknown[], meta: SyncMeta = {}): SyncResult {
    if (typeof sessionId !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(sessionId)) throw new Error('session_id 无效。');
    if (!Array.isArray(events) || events.length > 2000) throw new Error('events 必须是数组（单次最多 2000 条）。');
    let accepted = 0, duplicates = 0, error: string | undefined;
    const readDoneEvents: MlEvent[] = [];
    const receivedMono = this.clock.mono();
    const sorted = [...events].sort((a, b) => ((a as MlEvent)?.seq ?? 0) - ((b as MlEvent)?.seq ?? 0));
    this.db.exec('BEGIN IMMEDIATE');
    try {
      let acked = this.ackedThrough(sessionId);
      if (this.isDeleted(sessionId)) {
        this.db.exec('COMMIT');
        return { acked_through: acked, accepted, duplicates, deleted: true };
      }
      for (const raw of sorted) {
        const problem = eventProblem(raw); if (problem) { error = problem; break; }
        const e = raw as MlEvent;
        if (e.session_id !== sessionId) { error = '事件的 session_id 与请求不一致'; break; }
        const body = JSON.stringify(e);
        const existing = this.db.prepare('SELECT body FROM ml1120_events WHERE session_id=? AND seq=?').get(sessionId, e.seq) as { body: string } | undefined;
        if (existing) { if (existing.body === body) { duplicates++; continue; } error = `seq ${e.seq} 已存在且内容不同（可能有两台设备同时操作同一会话）`; break; }
        if (e.seq !== acked + 1) { error = `缺少 seq ${acked + 1}，请按顺序补传`; break; }
        if (e.type === 'session_created') {
          const problem2 = this.createdProblem(e); if (problem2) { error = problem2; break; }
          this.db.prepare('INSERT INTO ml1120_sessions(session_id,participant,material_version,site_version,created_wall_ms,first_received_at) VALUES (?,?,?,?,?,?)')
            .run(sessionId, e.data.participant, e.data.content.material_version, e.data.site.site_version, e.wall_ms, this.wallIso());
        }
        this.db.prepare('INSERT INTO ml1120_events(session_id,seq,id,type,body,received_at,received_mono) VALUES (?,?,?,?,?,?,?)').run(sessionId, e.seq, e.id, e.type, body, this.wallIso(), receivedMono);
        if (e.type === 'read_done') readDoneEvents.push(e);
        acked = e.seq; accepted++;
      }
      this.db.exec('COMMIT');
    } catch (err) { this.db.exec('ROLLBACK'); throw err; }
    if (accepted && this.has(sessionId)) this.evaluate(sessionId, meta);
    for (const event of readDoneEvents) this.confirmReadDone(event, meta);
    return { acked_through: this.ackedThrough(sessionId), accepted, duplicates, ...(error ? { error } : {}) };
  }
  private confirmReadDone(event: MlEvent, meta: SyncMeta) {
    const state = this.state(event.session_id);
    const task = state.tasks[event.data.task];
    const sentMono = meta.sent_mono_ms;
    if (state.content.presentation.participant_action !== 'confirm_read_done' || task?.read_done?.id !== event.id
        || event.page_id !== meta.page_id || typeof sentMono !== 'number' || !Number.isFinite(sentMono)
        || sentMono - event.mono_ms > state.content.timing.max_trigger_lag_ms || !this.adapter.confirm) return;
    const message = this.messages(event.session_id).find(m => m.request_id === event.data.request_id);
    if (!message?.showing || !(message.remaining_ms && message.remaining_ms > 0)) return;
    const binding = message.log.find(l => l.kind === 'send_requested')?.data.device_id as string | undefined;
    if (message.source === 'device' && (!binding || !message.device_events.some(e => e.kind === 'drawn'))) return;
    const id = message.request_id;
    this.log(id, 'read_done_confirmation_requested', { event_id: event.id });
    const closing = Promise.resolve().then(() => this.adapter.confirm!({ request_id: id, device_id: binding ?? undefined }))
      .then(() => this.safe(() => this.log(id, 'read_done_confirmation_accepted', { event_id: event.id })))
      .catch(error => this.safe(() => this.log(id, 'read_done_confirmation_unacknowledged', {
        event_id: event.id, error: error instanceof Error ? error.message : String(error),
      })));
    this.pending.add(closing); void closing.finally(() => this.pending.delete(closing));
  }
  private createdProblem(e: MlEvent): string | null {
    const d = e.data;
    if (typeof d.participant !== 'string' || !PARTICIPANT_PATTERN.test(d.participant)) return '被试编号只能用字母、数字、下划线或短横线（1—32 位）';
    const c = d.content as Content, s = d.site as Site;
    if (!c || !s) return '会话缺少材料或位置快照';
    if (c.material_version !== this.content.material_version) return `材料版本 ${c.material_version} 与实验电脑当前材料 ${this.content.material_version} 不一致，请在联网状态下刷新操作台后重新新建`;
    const p = [...validateContent(c), ...validateSite(s, c)]; if (p.length) return `会话快照无效：${p.join('；')}`;
    if (!conditionsFor(c, d.participant)) return `被试编号 ${d.participant} 不在拉丁方表中（只支持 P01—P06）`;
    return null;
  }
  /** 检查本会话每个任务的指定时机：到点就发送，确定不会到点就记未触发；已有决定的任务跳过（不补发）。 */
  private evaluate(sessionId: string, meta: SyncMeta) {
    const events = this.events(sessionId); const s = reduce(events);
    if (!s.conditions) return;
    const sends: MessageRow[] = [];
    this.db.exec('BEGIN IMMEDIATE');
    try {
      s.conditions.forEach((cond: any, k: number) => {
        if (!cond) return;
        const requestId = `${sessionId}-${cond.task_id}-${cond.message_id}`;
        if (this.db.prepare('SELECT 1 FROM ml1120_messages WHERE request_id=?').get(requestId)) return;
        const trig = messageTrigger(events, k, cond.timing);
        if (trig.status === 'pending') return;
        const ev = trig.event;
        const f = s.tasks[k].formal; const start = f?.start;
        const elapsed = ev && start ? (ev.page_id === start.page_id ? ev.mono_ms - start.mono_ms : ev.wall_ms - start.wall_ms) : null;
        const active = ev && f ? activeMs(f, ev) : null; const position = ev && f ? positionAt(s, s.tasks[k], ev) : null;
        const lag = ev && meta.page_id === ev.page_id && typeof meta.sent_mono_ms === 'number' && Number.isFinite(meta.sent_mono_ms) ? Math.max(0, meta.sent_mono_ms - ev.mono_ms) : null;
        const row: MessageRow = { request_id: requestId, session_id: sessionId, participant: s.participant, task_index: k, task_id: cond.task_id, message_id: cond.message_id, message_type: cond.type,
          timing: cond.timing, text: cond.text, trigger_seq: ev?.seq ?? null, trigger_event_id: ev?.id ?? null, trigger_type: triggerType(ev),
          ...t0MessageFields(s.content, s.tasks[k]),
          trigger_elapsed_ms: elapsed == null ? null : Math.round(elapsed * 10) / 10, trigger_active_ms: active, trigger_wall_utc: ev ? new Date(ev.wall_ms).toISOString() : null, trigger_position: position, trigger_lag_ms: lag == null ? null : Math.round(lag * 10) / 10, decided_wall: this.wallIso(), decided_mono: this.clock.mono() };
        this.db.prepare('INSERT INTO ml1120_messages(request_id,session_id,task_index,body) VALUES (?,?,?,?)').run(requestId, sessionId, k, JSON.stringify(row));
        if (trig.status === 'not_triggered') { this.log(requestId, 'not_triggered', { reasons: trig.reasons, retry: false }); return; }
        if (lag == null || lag > this.content.timing.max_trigger_lag_ms) {
          this.log(requestId, 'not_sent', { reason: 'trigger_reached_server_late', lag_ms: lag, max_trigger_lag_ms: this.content.timing.max_trigger_lag_ms, retry: false,
            detail: lag == null ? '触发事件不是由当前页面即时上传（可能断网后补传或页面已刷新），无法确认时刻，不发送' : `触发事件晚 ${Math.round(lag)} 毫秒才到达实验电脑，超过上限，不发送` });
          return;
        }
        const status = this.adapter.getStatus();
        this.log(requestId, 'send_requested', { source: status.source, device_id: status.source === 'device' ? status.device_id ?? null : null, display_mode: this.content.presentation.display_mode, duration_ms: this.content.presentation.duration_ms });
        sends.push(row);
      });
      this.db.exec('COMMIT');
    } catch (err) { this.db.exec('ROLLBACK'); throw err; }
    for (const row of sends) this.dispatch(row);
  }
  /** 设备模式下当前适配器是否能按快照呈现：已连接、就绪、支持 timed_confirmable、提示音与 15 秒时长。Mock 恒可（但不产生真机证据）。 */
  deviceProblem(): string | null {
    const s = this.adapter.getStatus();
    if (s.source !== 'device') return null;
    if (!s.connected || !s.ready) return '眼镜显示端未连接或未就绪。';
    const caps = s.capabilities, d = this.content.presentation.duration_ms;
    if (!caps || !caps.commands.includes('show_text') || !caps.display_modes.includes('timed_confirmable') || d < caps.text_duration_ms.min || d > caps.text_duration_ms.max) return '显示端不支持 timed_confirmable 或 15 秒时长，请安装 display-release.json 固定版本的共享显示端 APK。';
    if (!caps.tone || !caps.tone_presets?.includes('notification')) return '显示端缺少通知提示音能力，不能静默降级为无声。';
    return null;
  }
  /** 异步发送：5 秒上限；失败只记录原因，不排队、不补发、不换 request_id 重发。 */
  private dispatch(row: MessageRow) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const abort = new AbortController();
    const first = this.logs(row.request_id).find(l => l.kind === 'send_requested')!.data;
    const sending = Promise.resolve().then(() => {
      if (this.isDeleted(row.session_id)) throw new PreSendError('session_deleted', 'not_sent');
      const target = this.adapter.getStatus();
      if (target.source !== first.source || (first.source === 'device' && target.device_id !== first.device_id)) throw new PreSendError('adapter_mode_or_device_mismatch');
      if (first.source === 'device') { const problem = this.deviceProblem(); if (problem) throw new PreSendError(`device_not_ready: ${problem}`, 'not_sent'); }
      return this.adapter.send({ session_id: row.session_id, participant_id: row.participant, stage_id: row.task_id, message_id: row.message_id, request_id: row.request_id, text: row.text,
        device_id: first.device_id ?? undefined, duration_ms: this.content.presentation.duration_ms, display_mode: this.content.presentation.display_mode }, { signal: abort.signal });
    });
    const deadline = new Promise<never>((_, reject) => { timer = setTimeout(() => { abort.abort(); reject(new Error('send_timeout')); }, SEND_TIMEOUT_MS); });
    const task = Promise.race([sending, deadline]).then((receipt: GlassesReceipt) => {
      if (receipt.request_id !== row.request_id) throw new Error('adapter_receipt_identity_mismatch');
      this.safe(() => this.log(row.request_id, receipt.status, { receipt, retry: false }));
    }).catch(error => {
      const delivery = first.source === 'device' ? sendErrorDelivery(error) : error instanceof PreSendError ? error.delivery : 'failed';
      this.safe(() => this.log(row.request_id, delivery, { reason: error instanceof Error ? error.message : String(error), retry: false }));
    }).finally(() => { if (timer) clearTimeout(timer); });
    this.pending.add(task); void task.finally(() => this.pending.delete(task));
  }
  private safe(fn: () => void) { try { fn(); } catch { /* 数据库已关闭（退出中）：发送意图已落盘，重启时记 unknown。 */ } }
  async settleAll() { await Promise.all([...this.pending].map(p => p.catch(() => {}))); }
  /** 设备事件按原 request_id 只追加；不属于本库请求的事件写审计后丢弃。 */
  receiveDeviceEvent(event: GlassesEvent) {
    const prior = this.db.prepare('SELECT data FROM ml1120_device_events WHERE event_id=?').get(event.event_id) as { data: string } | undefined;
    if (prior) { if (prior.data !== JSON.stringify(event)) throw new Error('device_event_id_conflict'); return; }
    this.db.prepare('INSERT INTO ml1120_device_events VALUES (?,?)').run(event.event_id, JSON.stringify(event));
    const row = this.db.prepare('SELECT 1 FROM ml1120_messages WHERE request_id=?').get(event.request_id);
    if (!row) { this.db.prepare('INSERT INTO ml1120_audit(data) VALUES (?)').run(JSON.stringify({ event_type: 'device_event_rejected', reason: 'unknown_request', event, received_at: this.wallIso() })); return; }
    this.log(event.request_id, 'device_event', { event, clock_synchronization: 'unavailable' });
  }
  pollDevice() {
    if (!this.adapter.pollEvents) return;
    const task = this.adapter.pollEvents(event => this.safe(() => this.receiveDeviceEvent(event))).catch(() => {});
    this.pending.add(task); void task.finally(() => this.pending.delete(task));
  }
  /** 本会话全部信息记录（含状态、是否正在显示）。 */
  messages(sessionId: string): MessageView[] {
    const now = this.clock.mono();
    return (this.db.prepare('SELECT body FROM ml1120_messages WHERE session_id=? ORDER BY task_index').all(sessionId) as { body: string }[]).map(r => {
      const row = JSON.parse(r.body) as MessageRow; const log = this.logs(row.request_id); const status = this.status(log);
      const req = log.find(l => l.kind === 'send_requested'); const settled = log.find(l => ['accepted', 'failed', 'unacknowledged', 'not_sent', 'unknown'].includes(l.kind) && l !== req && req && l.id > req.id);
      const devs = log.filter(l => l.kind === 'device_event').map(l => l.data.event as GlassesEvent);
      const source = req?.data.source ?? null; const d = this.content.presentation.duration_ms;
      const hidden = devs.some(e => e.kind === 'hidden' || e.kind === 'failed')
        || (source === 'mock' && log.some(l => l.kind === 'read_done_confirmation_accepted'));
      const showing = !!req && ['accepted', 'unacknowledged'].includes(status) && !hidden && now - req.at_mono < d + (source === 'device' ? DEVICE_HIDE_GRACE_MS : 0);
      const reasons = log.filter(l => l.kind === 'not_triggered').flatMap(l => l.data.reasons as string[]).concat(log.filter(l => l.kind === 'not_sent' && l.data.detail).map(l => l.data.detail));
      const errorLog = [...log].reverse().find(l => l.data.reason || l.data.receipt?.error);
      return { ...row, status, reasons, error: errorLog ? errorLog.data.reason ?? errorLog.data.receipt?.error ?? null : null, send_wall: req?.at_wall ?? null, send_mono: req?.at_mono ?? null,
        settled_wall: settled?.at_wall ?? null, receipt: (settled?.data.receipt as GlassesReceipt) ?? null, device_events: devs, presented: PRESENTED_STATUSES.includes(status),
        showing, remaining_ms: showing ? Math.max(0, d - (now - req!.at_mono)) : null, source, log };
    });
  }
  events(sessionId: string): MlEvent[] {
    return (this.db.prepare('SELECT body FROM ml1120_events WHERE session_id=? ORDER BY seq').all(sessionId) as { body: string }[]).map(r => JSON.parse(r.body) as MlEvent);
  }
  receipts(sessionId: string) {
    return this.db.prepare('SELECT seq, received_at FROM ml1120_events WHERE session_id=? ORDER BY seq').all(sessionId) as { seq: number; received_at: string }[];
  }
  sessions() {
    return this.db.prepare(`SELECT s.*, (SELECT COUNT(*) FROM ml1120_events e WHERE e.session_id=s.session_id) AS event_count,
      (SELECT MAX(received_at) FROM ml1120_events e WHERE e.session_id=s.session_id) AS last_received_at FROM ml1120_sessions s
      WHERE NOT EXISTS (SELECT 1 FROM ml1120_deleted_sessions d WHERE d.session_id=s.session_id) ORDER BY created_wall_ms`).all() as
      { session_id: string; participant: string; material_version: string; site_version: string; created_wall_ms: number; first_received_at: string; event_count: number; last_received_at: string }[];
  }
  deleteSession(sessionId: unknown) {
    if (typeof sessionId !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(sessionId)) throw new Error('会话编号无效。');
    this.db.prepare('INSERT OR IGNORE INTO ml1120_deleted_sessions(session_id, deleted_at) VALUES (?,?)').run(sessionId, this.wallIso());
  }
  private isDeleted(sessionId: string) { return !!this.db.prepare('SELECT 1 FROM ml1120_deleted_sessions WHERE session_id=?').get(sessionId); }
  has(sessionId: string) { return !this.isDeleted(sessionId) && !!this.db.prepare('SELECT 1 FROM ml1120_sessions WHERE session_id=?').get(sessionId); }
  state(sessionId: string) { return reduce(this.events(sessionId)); }
  async close() { await this.settleAll(); this.db.close(); }
}
