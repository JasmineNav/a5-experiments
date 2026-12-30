import { randomUUID } from 'node:crypto';
import { Store } from '@a5/desktop/store.ts';
import type { Intervention } from '@a5/desktop/store.ts';
import { systemClock } from '@a5/desktop/clock.ts';
import type { Clock } from '@a5/desktop/clock.ts';
import { PreSendError, sendErrorDelivery } from '@a5/glasses/contracts.ts';
import type { GlassesAdapter, GlassesEvent, GlassesReceipt } from '@a5/glasses/contracts.ts';
import { conditionList, due, initial, summary, transition, view } from './model.ts';
import type { Action, Event, State, TaskMeta, Trial } from './model.ts';
import type { Content } from './content.ts';

interface Snapshot { material_version: string; content: Content; tasks: TaskMeta[]; presentation: Content['presentation'] }
/** 发送记录：沿用公共 Store 的只追加 intervention_history；pilot 标 sl-1117；pilot3sl、SH 各入口的视图与导出不读取本库。 */
export type Sl1117Message = Intervention & { data_kind: 'formal'; pilot: 'sl-1117'; timing: string; trigger_elapsed_ms: number; trigger_stage: string;
  presentation: Content['presentation']; send_elapsed_ms: number | null; settled_elapsed_ms?: number | null };
export const SEND_TIMEOUT_MS = 5000;
const NOT_SHOWING = ['failed', 'not_sent', 'unknown'];
/** 设备模式下 hidden 回执可能晚到：超出呈现时长 + 本宽限仍无 hidden 时，空格不再视为关闭当前消息。 */
export const DEVICE_HIDE_GRACE_MS = 5000;

/**
 * SL pilot（11.17）独立存储：独立 SQLite、只追加事件、乐观锁、命令幂等、单调时钟；与 pilot3sl、SH 各入口的数据库分开。
 * 发送与空格关闭逻辑与 SH 正式版（shformal/store.ts）相同。
 * 消息发送：先在同一事务里保存触发与发送意图，再异步调用适配器；回执与设备事件按 request_id 合并；重启后未完成的发送记 unknown，绝不重放。
 */
export class Sl1117Store {
  readonly shared: Store<State, Snapshot>;
  readonly db: Store['db'];
  readonly content: Content;
  readonly adapter: GlassesAdapter;
  private clocks = new Map<string, { base: number; offset: number }>();
  private clock: Clock;
  private pending = new Set<Promise<unknown>>();
  private lastCheckpoint = new Map<string, number>();
  constructor(path: string, content: Content, adapter: GlassesAdapter, clock: Clock = systemClock) {
    this.clock = clock; this.content = content; this.adapter = adapter;
    this.shared = new Store<State, Snapshot>(path); this.db = this.shared.db;
    this.shared.tx(() => this.db.exec("CREATE UNIQUE INDEX IF NOT EXISTS sl1117_participant ON sessions(json_extract(state,'$.participant')) WHERE json_extract(state,'$.deleted') IS NULL"));
    this.db.exec(`CREATE TABLE IF NOT EXISTS sl1117_command_responses(session_id TEXT NOT NULL REFERENCES sessions(id), command_id TEXT NOT NULL, response TEXT NOT NULL, PRIMARY KEY(session_id,command_id));
      CREATE TRIGGER IF NOT EXISTS sl1117_responses_no_update BEFORE UPDATE ON sl1117_command_responses BEGIN SELECT RAISE(ABORT,'SL pilot（11.17）响应只允许追加'); END;
      CREATE TRIGGER IF NOT EXISTS sl1117_responses_no_delete BEFORE DELETE ON sl1117_command_responses BEGIN SELECT RAISE(ABORT,'SL pilot（11.17）响应只允许追加'); END;
      CREATE TABLE IF NOT EXISTS sl1117_space_presses(session_id TEXT NOT NULL REFERENCES sessions(id), press_id TEXT NOT NULL, fingerprint TEXT NOT NULL, response TEXT NOT NULL, PRIMARY KEY(session_id,press_id));
      CREATE TRIGGER IF NOT EXISTS sl1117_presses_no_update BEFORE UPDATE ON sl1117_space_presses BEGIN SELECT RAISE(ABORT,'SL pilot（11.17）空格记录只允许追加'); END;
      CREATE TRIGGER IF NOT EXISTS sl1117_presses_no_delete BEFORE DELETE ON sl1117_space_presses BEGIN SELECT RAISE(ABORT,'SL pilot（11.17）空格记录只允许追加'); END;`);
    for (const id of this.shared.allIds()) {
      const session = this.shared.get(id)!;
      if (session.state.schema_version !== 1 || session.state.experiment !== 'A5-SL-1117') { this.shared.close(); throw new Error('数据库包含非 SL pilot（11.17）会话，请使用独立的数据目录。'); }
    }
    for (const id of this.shared.allIds()) {
      const state = this.get(id, true);
      this.clocks.set(id, { base: this.clock.mono(), offset: state.elapsed_ms });
      this.shared.tx(() => {
        for (const message of this.shared.interventions(id) as Sl1117Message[]) if (['scheduled', 'send_requested'].includes(message.status)) {
          message.status = 'unknown'; message.error = 'server_restarted_delivery_unknown'; this.shared.intervention(message);
          this.append(state, [{ type: 'glasses_send_failed', elapsed_ms: state.elapsed_ms, task_id: message.stage_id, data: { request_id: message.request_id, reason: message.error, delivery: 'unknown', retry: false } }]);
        }
        if (state.stage !== 'done' && !state.deleted) this.append(state, [{ type: 'server_restarted', elapsed_ms: state.elapsed_ms,
          task_id: state.trials[state.index].task.id, data: { timing_discontinuity: true, downtime_excluded: true, last_checkpoint_ms: state.elapsed_ms } }]);
      });
    }
  }
  private wall() { return new Date(this.clock.wall()).toISOString(); }
  private append(state: State, events: Event[]) {
    for (const event of events) {
      const trial = state.trials.find(t => t.task.id === event.task_id);
      this.shared.event({ event_id: randomUUID(), session_id: state.id, participant_id: state.participant, stage_id: event.task_id, unit_id: event.stage ?? null,
        condition: trial?.task.condition ?? (trial?.task.practice ? 'practice' : null), event_type: event.type, elapsed_ms: event.elapsed_ms, timestamp_iso: this.wall(),
        payload: event.data as Record<string, unknown>, content_version: state.material_version, data_kind: trial?.task.practice ? 'sl-1117-practice' : 'sl-1117' });
    }
  }
  private now(id: string, last: number) { const c = this.clocks.get(id)!; return Math.max(last, this.clock.mono() - c.base + c.offset); }
  get(id: string, includeDeleted = false): State {
    const session = this.shared.get(id);
    if (!session) throw new Error('找不到会话。');
    if (session.state.deleted && !includeDeleted) throw new Error('此记录已删除，请先在主试首页恢复记录。');
    return session.state;
  }
  list(deleted = false) {
    return (deleted ? this.shared.deletedIds() : this.shared.ids()).reverse().map(id => {
      const s = this.get(id, true);
      return { id, participant: s.participant, stage: s.stage, created_at: s.created_at, message_type: s.config.message_type, task_id: s.trials[s.index].task.id, conditions: s.config.conditions,
        delivery_source: s.config.delivery_source, material_version: s.material_version, deleted_at: s.deleted?.deleted_at ?? null };
    });
  }
  /** 设备模式下当前适配器是否能按快照呈现：已连接、就绪、声明 timed_confirmable、提示音与 15 秒时长。Mock 恒可（但不产生真机证据）。 */
  deviceProblem(): string | null {
    const s = this.adapter.getStatus();
    if (s.source !== 'device') return null;
    if (!s.connected || !s.ready) return '眼镜显示端未连接或未就绪。';
    const caps = s.capabilities, d = this.content.presentation.duration_ms;
    if (!caps || !caps.commands.includes('show_text') || !caps.display_modes.includes('timed_confirmable') || d < caps.text_duration_ms.min || d > caps.text_duration_ms.max) return '显示端不支持 timed_confirmable 或 15 秒时长，请安装 display-release.json 固定版本的共享显示端 APK。';
    if (!caps.tone || !caps.tone_presets?.includes('notification')) return '显示端缺少通知提示音能力，不能静默降级为无声。';
    return null;
  }
  create(participant: string) {
    if (typeof participant !== 'string') throw new Error('请填写被试编号。');
    const status = this.adapter.getStatus();
    if (status.source === 'device') { const problem = this.deviceProblem(); if (problem) throw new Error(`不能创建会话：${problem}`); }
    const id = randomUUID();
    const state = initial(id, participant, this.content, { source: status.source, device_id: status.source === 'device' ? status.device_id ?? null : null }, this.wall());
    this.shared.tx(() => {
      if (this.list().some(s => s.participant === participant)) throw new Error('此编号已有会话，请恢复会话；重测请先删除原记录。');
      this.shared.create({ id, token_hash: '', state, snapshot: { material_version: state.material_version, content: structuredClone(this.content),
        tasks: state.trials.map(t => structuredClone(t.task)), presentation: structuredClone(this.content.presentation) } });
      this.append(state, [{ type: 'session_created', elapsed_ms: 0, task_id: state.trials[0].task.id, data: { message_type: state.config.message_type, conditions: state.config.conditions,
        material_version: state.material_version, presentation: this.content.presentation, adapter: status } }]);
    });
    this.clocks.set(id, { base: this.clock.mono(), offset: 0 });
    return this.view(id);
  }
  private snapshotContent(id: string) { return this.shared.get(id)!.snapshot.content; }
  view(id: string) { const state = this.get(id); return view(state, this.snapshotContent(id), this.glassesView(id)); }
  delete(id: string) {
    this.shared.tx(() => {
      const session = this.shared.get(id); if (!session) throw new Error('找不到会话。');
      const state = session.state; if (state.deleted) return;
      if (state.stage !== 'done') state.elapsed_ms = this.now(id, state.elapsed_ms);
      state.revision++; state.deleted = { deleted_at: this.wall(), reason: '主试首页删除' }; this.shared.save(session);
      this.append(state, [{ type: 'session_deleted', elapsed_ms: state.elapsed_ms, task_id: state.trials[state.index].task.id, stage: state.stage, data: { recoverable: true } }]);
    });
  }
  restore(id: string) {
    const elapsed = this.shared.tx(() => {
      const session = this.shared.get(id); if (!session) throw new Error('找不到会话。');
      const state = session.state; if (!state.deleted) return null;
      if (this.list().some(s => s.participant === state.participant)) throw new Error('此编号已有另一条未删除记录，请先删除另一条记录再恢复。');
      delete state.deleted; state.revision++; this.shared.save(session);
      this.append(state, [{ type: 'session_restored', elapsed_ms: state.elapsed_ms, task_id: state.trials[state.index].task.id, stage: state.stage, data: { deleted_interval_excluded: true } }]);
      return state.elapsed_ms;
    });
    if (elapsed !== null) this.clocks.set(id, { base: this.clock.mono(), offset: elapsed });
  }
  command(id: string, commandId: string, revision: number, action: Action) {
    if (typeof commandId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(commandId)) throw new Error('命令编号无效。');
    const fingerprint = JSON.stringify({ revision, action });
    const result = this.shared.tx(() => {
      const session = this.shared.get(id);
      if (!session) throw new Error('找不到会话。');
      if (session.state.deleted) throw new Error('此记录已删除，请先在主试首页恢复记录。');
      const duplicate = this.shared.command(id, commandId);
      if (duplicate) {
        if (duplicate !== fingerprint) throw new Error('命令编号已用于不同操作。');
        const cached = this.db.prepare('SELECT response FROM sl1117_command_responses WHERE session_id=? AND command_id=?').get(id, commandId)!;
        return { response: JSON.parse(String(cached.response)), send: [] as Sl1117Message[] };
      }
      if (revision !== session.state.revision) throw new Error('页面已过期，请刷新后继续（请勿同时打开多个作答窗口）。');
      const out = transition(session.state, action, this.now(id, session.state.elapsed_ms), session.snapshot.content);
      session.state = out.state; this.shared.save(session); this.append(out.state, out.events);
      const send = out.triggered.map(index => this.intend(out.state, index));
      const response = { ...view(out.state, session.snapshot.content, this.glassesView(id, out.state)), rejected: out.rejected };
      this.shared.acceptCommand(id, commandId, fingerprint);
      this.db.prepare('INSERT INTO sl1117_command_responses(session_id,command_id,response) VALUES (?,?,?)').run(id, commandId, JSON.stringify(response));
      return { response, send };
    });
    for (const message of result.send) this.dispatch(message);
    return result.response;
  }
  /** 在调用方事务内落盘发送意图（send_requested）；同一任务的 request_id 固定，Store 拒绝跨阶段复用。 */
  private intend(state: State, index: number): Sl1117Message {
    const t = state.trials[index], m = t.message!, snap = this.shared.get(state.id)!.snapshot;
    const prior = this.shared.findRequest(m.request_id);
    if (prior) throw new Error('同一任务的消息已存在发送记录，拒绝重复发送。');
    const other = (this.shared.interventions(state.id) as Sl1117Message[]).find(x => this.showing(state, x, m.triggered_ms!));
    const message: Sl1117Message = { data_kind: 'formal', pilot: 'sl-1117', session_id: state.id, participant_id: state.participant, stage_id: t.task.id, message_id: m.message_id,
      condition: m.timing, timing: m.timing, text: m.text, display_mode: snap.presentation.display_mode, request_id: m.request_id, status: 'send_requested',
      source: state.config.delivery_source, duration_ms: snap.presentation.duration_ms, device_id: state.config.device_id ?? undefined, device_events: [],
      t_event: this.wall(), event_elapsed_ms: m.triggered_ms!, trigger_elapsed_ms: m.triggered_ms!, trigger_stage: m.trigger_stage!, presentation: snap.presentation,
      t_send: this.wall(), send_elapsed_ms: m.triggered_ms!, t_ack: null, t_display: null, t_hide: null, display_time_source: 'unavailable', receipt: null, error: null };
    if (other) {
      // 上一条仍在显示：不覆盖、不排队、不补发，记发送失败及原因（与 SH 正式版规则一致）。
      Object.assign(message, { status: 'failed', error: 'previous_message_still_displaying', send_elapsed_ms: null, t_send: null });
      this.shared.intervention(message);
      this.append(state, [{ type: 'glasses_send_failed', elapsed_ms: m.triggered_ms!, task_id: t.task.id, data: { request_id: m.request_id, reason: message.error, delivery: 'failed', retry: false, blocking_request_id: other.request_id } }]);
      return { ...message, status: 'skip' } as Sl1117Message;
    }
    this.shared.intervention(message);
    this.append(state, [{ type: 'glasses_send_requested', elapsed_ms: m.triggered_ms!, task_id: t.task.id, data: { request_id: m.request_id, message_id: m.message_id,
      display_mode: message.display_mode, duration_ms: message.duration_ms, source: message.source, device_id: message.device_id ?? null } }]);
    return message;
  }
  /** 异步发送：5 秒上限；失败只记录原因，不排队、不补发、不换 request_id 重发。 */
  private dispatch(message: Sl1117Message) {
    if (message.status !== 'send_requested') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const abort = new AbortController();
    const sending = Promise.resolve().then(() => {
      const target = this.adapter.getStatus();
      if (target.source !== message.source || (message.source === 'device' && target.device_id !== message.device_id)) throw new PreSendError('adapter_mode_or_device_mismatch');
      if (message.source === 'device') { const problem = this.deviceProblem(); if (problem) throw new PreSendError(`device_not_ready: ${problem}`, 'not_sent'); }
      return this.adapter.send({ session_id: message.session_id, participant_id: message.participant_id, stage_id: message.stage_id, message_id: message.message_id,
        request_id: message.request_id, text: message.text!, device_id: message.device_id, duration_ms: message.duration_ms, display_mode: message.display_mode }, { signal: abort.signal });
    });
    const deadline = new Promise<never>((_, reject) => { timer = setTimeout(() => { abort.abort(); reject(new Error('send_timeout')); }, SEND_TIMEOUT_MS); });
    const task = Promise.race([sending, deadline]).then((receipt: GlassesReceipt) => {
      if (receipt.request_id !== message.request_id || receipt.source !== message.source) throw new Error('adapter_receipt_identity_mismatch');
      this.settle(message, state => {
        const latest = this.shared.findRequest(message.request_id) as Sl1117Message;
        const deviceFailed = latest.device_events?.some(e => e.kind === 'failed' || e.kind === 'cue_failed');
        Object.assign(latest, { status: deviceFailed || receipt.status === 'failed' ? 'failed' : latest.device_events?.length ? 'accepted' : receipt.status,
          t_ack: receipt.t_ack, t_display: receipt.t_display, t_hide: receipt.t_hide, display_time_source: receipt.display_time_source, receipt,
          error: receipt.status === 'failed' ? receipt.error : deviceFailed ? latest.error : latest.device_events?.length ? null : receipt.error, settled_elapsed_ms: state.elapsed_ms });
        this.shared.intervention(latest);
        return [{ type: receipt.status === 'accepted' ? 'glasses_send_accepted' : 'glasses_send_failed', elapsed_ms: state.elapsed_ms, task_id: message.stage_id,
          data: { request_id: message.request_id, receipt, delivery: receipt.status, retry: false, evidence_level: evidenceLevel(latest) } }];
      });
    }).catch(error => {
      this.settle(message, state => {
        const latest = this.shared.findRequest(message.request_id) as Sl1117Message;
        if (latest.device_events?.length) return [{ type: 'glasses_transport_error', elapsed_ms: state.elapsed_ms, task_id: message.stage_id, data: { request_id: message.request_id, reason: String(error) } }];
        const delivery = message.source === 'device' ? sendErrorDelivery(error) : 'failed';
        latest.status = delivery; latest.error = error instanceof Error ? error.message : String(error); latest.settled_elapsed_ms = state.elapsed_ms;
        this.shared.intervention(latest);
        return [{ type: 'glasses_send_failed', elapsed_ms: state.elapsed_ms, task_id: message.stage_id, data: { request_id: message.request_id, reason: latest.error, delivery, retry: false } }];
      });
    }).finally(() => { if (timer) clearTimeout(timer); });
    this.pending.add(task); void task.finally(() => this.pending.delete(task));
  }
  private settle(message: Sl1117Message, write: (state: State) => Event[]) {
    try {
      this.shared.tx(() => {
        const state = this.get(message.session_id, true);
        const events = write({ ...state, elapsed_ms: state.deleted ? state.elapsed_ms : this.now(message.session_id, state.elapsed_ms) });
        this.append(state, events);
      });
    } catch { /* 数据库已关闭（退出中）：发送意图已落盘，重启时记 unknown。 */ }
  }
  async settleAll() { await Promise.all([...this.pending].map(p => p.catch(() => {}))); }
  /** 当前是否仍在呈现（供空格关闭与“上一条未结束”判断）：未失败、未被空格关闭、无 hidden 回执且未超出时长（设备另加回执宽限）。 */
  private showing(state: State, m: Sl1117Message, now: number) {
    if (NOT_SHOWING.includes(m.status) || m.send_elapsed_ms === null) return false;
    const trial = state.trials.find(t => t.task.id === m.stage_id);
    if (trial?.message?.dismiss) return false;
    if (m.device_events?.some(e => e.kind === 'hidden' || e.kind === 'failed')) return false;
    return now - m.send_elapsed_ms < m.duration_ms + (m.source === 'device' ? DEVICE_HIDE_GRACE_MS : 0);
  }
  private activeMessage(id: string, state = this.get(id, true), now = this.now(id, state.elapsed_ms)) {
    return (this.shared.interventions(id) as Sl1117Message[]).find(m => this.showing(state, m, now)) ?? null;
  }
  /** 被试页轮询用：只告诉页面此刻空格是否用于关闭眼镜消息，不含消息文字。 */
  glassesView(id: string, state = this.get(id, true)) {
    const now = state.stage === 'done' ? state.elapsed_ms : this.now(id, state.elapsed_ms);
    const m = this.activeMessage(id, state, now);
    return { active: !!m, request_id: m?.request_id ?? null, source: state.config.delivery_source,
      remaining_ms: m ? Math.max(0, m.duration_ms - (now - m.send_elapsed_ms!)) : null, dismiss_key: 'Space' };
  }
  glasses(id: string) { return this.glassesView(id); }
  /** 被试按空格：每次按键先落盘（含无效按键），press_id 幂等；有效时记关闭时刻并请求眼镜提前收起（Mock 只记录）。 */
  async space(id: string, input: { press_id?: unknown; request_id?: unknown; client?: unknown }) {
    if (typeof input.press_id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(input.press_id)) throw new Error('按键编号无效。');
    if (JSON.stringify(input).length > 4000) throw new Error('按键记录过长。');
    const fingerprint = JSON.stringify(input);
    const decision = this.shared.tx(() => {
      const prior = this.db.prepare('SELECT fingerprint,response FROM sl1117_space_presses WHERE session_id=? AND press_id=?').get(id, input.press_id as string) as { fingerprint: string; response: string } | undefined;
      if (prior) { if (prior.fingerprint !== fingerprint) throw new Error('按键编号已用于不同数据。'); return { ...JSON.parse(prior.response), duplicate: true }; }
      const session = this.shared.get(id); if (!session) throw new Error('找不到会话。');
      const state = session.state; if (state.deleted) throw new Error('此记录已删除，请先在主试首页恢复记录。');
      const now = state.stage === 'done' ? state.elapsed_ms : this.now(id, state.elapsed_ms);
      const m = this.activeMessage(id, state, now);
      const disposition = state.stage === 'done' ? 'ignored_session_finished' : !m ? 'ignored_no_active_message' : 'close_requested';
      const trial = m ? state.trials.find(t => t.task.id === m.stage_id)! : state.trials[state.index];
      const record = { press_id: input.press_id as string, elapsed_ms: now, from_trigger_ms: m ? now - m.trigger_elapsed_ms : 0, stage: state.stage, client: input.client ?? null };
      if (m) { trial.message!.dismiss = record; state.elapsed_ms = Math.max(state.elapsed_ms, now); this.shared.save(session); }
      this.append(state, [{ type: m ? 'glasses_space_dismissed' : 'glasses_space_ignored', elapsed_ms: now, task_id: trial.task.id, stage: state.stage,
        data: { ...record, disposition, request_id: m?.request_id ?? null, client_request_id: input.request_id ?? null, source: m?.source ?? null,
          semantics: 'space_keydown_on_participant_computer_not_attention_onset' } }]);
      const response = { disposition, request_id: m?.request_id ?? null, source: m?.source ?? null, device_id: m?.device_id ?? null };
      this.db.prepare('INSERT INTO sl1117_space_presses VALUES (?,?,?,?)').run(id, input.press_id as string, fingerprint, JSON.stringify(response));
      return response;
    });
    if (decision.disposition === 'close_requested' && !decision.duplicate) {
      const task = Promise.resolve().then(() => {
        if (!this.adapter.confirm) throw new Error('confirm_unsupported');
        return this.adapter.confirm({ request_id: decision.request_id, device_id: decision.device_id ?? undefined });
      }).then(() => null, (error: unknown) => error instanceof Error ? error.message : String(error)).then(error => {
        this.settle({ session_id: id } as Sl1117Message, state => [{ type: 'glasses_close_result', elapsed_ms: state.elapsed_ms, task_id: state.trials.find(t => t.message?.request_id === decision.request_id)!.task.id,
          data: { request_id: decision.request_id, ok: error === null, error, source: decision.source, evidence: decision.source === 'mock' ? 'mock_no_device_evidence' : 'confirm_command_reply_only_hidden_event_is_evidence' } }]);
      });
      this.pending.add(task); void task.finally(() => this.pending.delete(task));
      await task;
    }
    return { ...decision, glasses: this.glassesView(id) };
  }
  /** 设备事件按原 request_id 只追加落盘；不属于本库请求的事件写审计后丢弃。 */
  receiveDeviceEvent(event: GlassesEvent) {
    this.shared.tx(() => {
      const prior = this.db.prepare('SELECT data FROM device_events WHERE event_id=?').get(event.event_id) as { data: string } | undefined;
      if (prior) { if (prior.data !== JSON.stringify(event)) throw new Error('device_event_id_conflict'); return; }
      const message = this.shared.findRequest(event.request_id) as Sl1117Message | undefined;
      const rejection = !message ? 'unknown_request' : message.source !== 'device' || message.device_id !== event.device_id ? 'device_binding_mismatch' : null;
      this.db.prepare('INSERT INTO device_events VALUES (?,?)').run(event.event_id, JSON.stringify(event));
      if (rejection || !message) { this.db.prepare('INSERT INTO admin_audit(data) VALUES (?)').run(JSON.stringify({ event_type: 'device_event_rejected', reason: rejection, event, received_at: this.wall() })); return; }
      const state = this.get(message.session_id, true);
      message.device_events = [...(message.device_events ?? []), event];
      if (event.kind === 'failed' || event.kind === 'cue_failed') { message.status = 'failed'; message.error = event.error ?? 'device_failed'; }
      else if (!message.device_events.some(e => e.kind === 'failed' || e.kind === 'cue_failed') && (message.receipt as GlassesReceipt | null)?.status !== 'failed') { message.status = 'accepted'; message.error = null; }
      this.shared.intervention(message);
      this.append(state, [{ type: `glasses_device_${event.kind}`, elapsed_ms: state.deleted || state.stage === 'done' ? state.elapsed_ms : this.now(state.id, state.elapsed_ms), task_id: message.stage_id,
        data: { request_id: message.request_id, evidence: event, received_at: this.wall(), clock_synchronization: 'unavailable' } }]);
    });
  }
  pollDevice() {
    if (!this.adapter.pollEvents) return;
    const task = this.adapter.pollEvents(event => this.receiveDeviceEvent(event)).catch(() => {});
    this.pending.add(task); void task.finally(() => this.pending.delete(task));
  }
  /** 快速检查 T0 是否到点（建议每 100ms 调用）；只在到点时写库，不改修订号，不打断被试正在编辑的页面。 */
  fireDue() {
    for (const id of this.shared.ids()) {
      const session = this.shared.get(id)!; const state = session.state;
      if (state.stage === 'done') continue;
      const now = this.now(id, state.elapsed_ms), delay = session.snapshot.content.timings.T0.delay_ms!;
      const pending = state.trials.some(t => !t.task.practice && t.times.stage1_started_ms !== null && (t.t0_point_ms === null || (t.message?.timing === 'T0' && t.message.triggered_ms === null && !t.message.not_triggered)) && now >= t.times.stage1_started_ms + delay);
      if (pending) this.tick(id, true);
    }
  }
  /** 每秒检查点：保存单调计时、处理到点的 T0。 */
  tick(only?: string, force = false) {
    const sends: Sl1117Message[] = [];
    for (const id of only ? [only] : this.shared.ids()) this.shared.tx(() => {
      const session = this.shared.get(id)!; const state = session.state;
      if (state.stage === 'done' || state.deleted) return;
      const now = this.now(id, state.elapsed_ms);
      const out = due(state, now, session.snapshot.content.timings.T0.delay_ms!);
      if (!force && !out.events.length && now - (this.lastCheckpoint.get(id) ?? -Infinity) < 1000) return;
      state.elapsed_ms = now; this.shared.save(session); this.append(state, out.events); this.lastCheckpoint.set(id, now);
      for (const index of out.triggered) sends.push(this.intend(state, index));
    });
    for (const message of sends) this.dispatch(message);
  }
  export(id: string) {
    const state = this.get(id, true), content = this.snapshotContent(id);
    const messages = this.shared.interventions(id) as Sl1117Message[];
    const events = this.shared.events(id).map(e => ({ ...e, type: e.event_type, task_id: e.stage_id, data: e.payload, server_received_at: e.timestamp_iso }));
    return {
      exported_at: this.wall(), experiment: 'A5-SL-1117', material_version: state.material_version,
      clock: '公共 Clock 单调时钟毫秒（elapsed_ms）；重启停机时间不计入，server_restarted 标记不连续；received_at 为带时区墙钟（UTC ISO，分析时换算 Asia/Taipei）',
      presentation: content.presentation, message_type: state.config.message_type, conditions: state.config.conditions, delivery_source: state.config.delivery_source, device_id: state.config.device_id,
      evidence_note: 'Mock 发送只证明程序按时机调用了模拟适配器，不是眼镜呈现证据；真机 drawn/hidden/cue_started 是显示端应用记账，不等于光学出光或被试听到。',
      condition_list: conditionList(state, content), interview: content.interview,
      trials: state.trials.map(t => ({ ...summary(t, content), delivery: delivery(t, messages.find(m => m.stage_id === t.task.id) ?? null) })),
      state, events, state_history: this.shared.stateLog(id), intervention_history: messages.flatMap(m => this.shared.interventionHistory(id, m.stage_id)),
    };
  }
  async close() { this.tick(); await this.settleAll(); this.shared.close(); }
}
/** 证据等级：Mock 与真机分开；真机按显示端回执/事件逐级给出，不把 drawn 当作光学呈现。 */
export function evidenceLevel(m: Sl1117Message | null) {
  if (!m) return 'none';
  if (m.source === 'mock') return m.status === 'accepted' ? 'mock_send_accepted_no_display_evidence' : `mock_${m.status}`;
  const kinds = new Set((m.device_events ?? []).map(e => e.kind));
  if (m.status === 'failed' || m.status === 'not_sent' || m.status === 'unknown' || m.status === 'unacknowledged') return `device_${m.status}`;
  if (kinds.has('drawn')) return kinds.has('hidden') ? 'device_app_drawn_and_hidden' : 'device_app_drawn';
  return m.status === 'accepted' ? 'device_accepted_no_drawn_event' : `device_${m.status}`;
}
function delivery(t: Trial, m: Sl1117Message | null) {
  if (!t.message) return null;
  const hidden = m?.device_events?.find(e => e.kind === 'hidden');
  return { status: m?.status ?? (t.message.not_triggered ? 'not_triggered' : t.message.triggered_ms === null ? 'not_yet_triggered' : 'missing'),
    source: m?.source ?? null, evidence_level: evidenceLevel(m), error: m?.error ?? null, display_mode: m?.display_mode ?? null, duration_ms: m?.duration_ms ?? null,
    send_requested_elapsed_ms: m?.send_elapsed_ms ?? null, stage_at_send: m?.trigger_stage ?? null, t_send: m?.t_send ?? null, t_ack: m?.t_ack ?? null,
    device_events: m?.device_events ?? [], cue_status: !m || m.source === 'mock' ? 'mock_not_played' : m.device_events?.some(e => e.kind === 'cue_failed') ? 'failed' : m.device_events?.some(e => e.kind === 'cue_started') ? 'started' : 'unverified',
    end: t.message.dismiss ? { by: 'space', elapsed_ms: t.message.dismiss.elapsed_ms, from_trigger_ms: t.message.dismiss.from_trigger_ms, device_hide_reason: hidden?.hide_reason ?? null }
      : hidden ? { by: 'device_hidden', hide_reason: hidden.hide_reason ?? null } : m && m.source === 'mock' && m.status === 'accepted' ? { by: 'mock_nominal_duration', nominal_end_elapsed_ms: (m.send_elapsed_ms ?? 0) + m.duration_ms } : null };
}
