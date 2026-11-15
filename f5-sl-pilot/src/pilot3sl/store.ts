import { randomUUID } from 'node:crypto';
import { Store } from '@a5/desktop/store.ts';
import { systemClock } from '@a5/desktop/clock.ts';
import type { Clock } from '@a5/desktop/clock.ts';
import { initial, summary, transition, view } from './model.ts';
import type { Action, Event, State } from './model.ts';
import type { Content } from './content.ts';

interface Snapshot { material_version: string; content: Content }
export const EXPERIMENT = 'A5-SL-pilot3';

/**
 * A5 pilot 3（3）SL 独立存储：独立 SQLite、只追加事件、乐观锁、命令幂等；与正式 SL/SH、pilot1108、pilot3（SH）的数据库分开。
 * 本 pilot 不连接眼镜、不发消息；只记录 T0/T1/T2 候选时刻。计时用单调时钟，重启停机时间不计入。
 */
export class Pilot3SlStore {
  readonly shared: Store<State, Snapshot>;
  readonly db: Store['db'];
  readonly content: Content;
  private clocks = new Map<string, { base: number; offset: number }>();
  private clock: Clock;
  constructor(path: string, content: Content, clock: Clock = systemClock) {
    this.clock = clock; this.content = content;
    this.shared = new Store<State, Snapshot>(path); this.db = this.shared.db;
    this.shared.tx(() => this.db.exec("CREATE UNIQUE INDEX IF NOT EXISTS pilot3sl_participant ON sessions(json_extract(state,'$.participant')) WHERE json_extract(state,'$.deleted') IS NULL"));
    this.db.exec(`CREATE TABLE IF NOT EXISTS pilot3sl_command_responses(session_id TEXT NOT NULL REFERENCES sessions(id), command_id TEXT NOT NULL, response TEXT NOT NULL, PRIMARY KEY(session_id,command_id));
      CREATE TRIGGER IF NOT EXISTS pilot3sl_responses_no_update BEFORE UPDATE ON pilot3sl_command_responses BEGIN SELECT RAISE(ABORT,'响应只允许追加'); END;
      CREATE TRIGGER IF NOT EXISTS pilot3sl_responses_no_delete BEFORE DELETE ON pilot3sl_command_responses BEGIN SELECT RAISE(ABORT,'响应只允许追加'); END;`);
    for (const id of this.shared.allIds()) {
      const s = this.shared.get(id)!.state;
      if (s.schema_version !== 1 || s.experiment !== EXPERIMENT) { this.shared.close(); throw new Error('数据库包含非 pilot3 SL 会话，请使用独立的 pilot3 SL 数据目录。'); }
    }
    for (const id of this.shared.allIds()) {
      const state = this.get(id, true);
      this.clocks.set(id, { base: this.clock.mono(), offset: state.elapsed_ms });
      if (state.stage !== 'done' && !state.deleted) this.append(state, [{ type: 'server_restarted', elapsed_ms: state.elapsed_ms, task_id: state.trials[state.index].task_id, stage: state.stage,
        data: { timing_discontinuity: true, downtime_excluded: true } }]);
    }
  }
  private wall() { return new Date(this.clock.wall()).toISOString(); }
  private append(state: State, events: Event[]) {
    for (const e of events) {
      const trial = state.trials.find(t => t.task_id === e.task_id);
      this.shared.event({ event_id: randomUUID(), session_id: state.id, participant_id: state.participant, stage_id: e.task_id, unit_id: e.stage ?? null,
        condition: trial?.practice ? 'practice' : 'formal', event_type: e.type, elapsed_ms: e.elapsed_ms, timestamp_iso: this.wall(),
        payload: e.data, content_version: state.material_version, data_kind: trial?.practice ? 'pilot3-sl-practice' : 'pilot3-sl' });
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
      return { id, participant: s.participant, stage: s.stage, task_id: s.trials[s.index].task_id, created_at: s.created_at, material_version: s.material_version, deleted_at: s.deleted?.deleted_at ?? null };
    });
  }
  create(participant: string) {
    const id = randomUUID();
    const state = initial(id, participant, this.content, this.wall());
    this.shared.tx(() => {
      if (this.list().some(s => s.participant === participant)) throw new Error('此编号已有会话，请恢复会话；重测请先删除原记录。');
      this.shared.create({ id, token_hash: '', state, snapshot: { material_version: state.material_version, content: structuredClone(this.content) } });
      this.append(state, [{ type: 'session_created', elapsed_ms: 0, task_id: state.trials[0].task_id, stage: 'scenario',
        data: { material_version: state.material_version, glasses: 'not_connected', messages: 'none', progress: this.content.progress } }]);
    });
    this.clocks.set(id, { base: this.clock.mono(), offset: 0 });
    return this.view(id);
  }
  private snapshotContent(id: string) { return this.shared.get(id)!.snapshot.content; }
  view(id: string) { return view(this.get(id), this.snapshotContent(id)); }
  delete(id: string) {
    this.shared.tx(() => {
      const session = this.shared.get(id); if (!session) throw new Error('找不到会话。');
      const state = session.state; if (state.deleted) return;
      if (state.stage !== 'done') state.elapsed_ms = this.now(id, state.elapsed_ms);
      state.revision++; state.deleted = { deleted_at: this.wall(), reason: '主试首页删除' }; this.shared.save(session);
      this.append(state, [{ type: 'session_deleted', elapsed_ms: state.elapsed_ms, task_id: state.trials[state.index].task_id, stage: state.stage, data: { recoverable: true } }]);
    });
  }
  restore(id: string) {
    const elapsed = this.shared.tx(() => {
      const session = this.shared.get(id); if (!session) throw new Error('找不到会话。');
      const state = session.state; if (!state.deleted) return null;
      if (this.list().some(s => s.participant === state.participant)) throw new Error('此编号已有另一条未删除记录，请先删除另一条记录再恢复。');
      delete state.deleted; state.revision++; this.shared.save(session);
      this.append(state, [{ type: 'session_restored', elapsed_ms: state.elapsed_ms, task_id: state.trials[state.index].task_id, stage: state.stage, data: { deleted_interval_excluded: true } }]);
      return state.elapsed_ms;
    });
    if (elapsed !== null) this.clocks.set(id, { base: this.clock.mono(), offset: elapsed });
  }
  /** 命令：同一命令编号重试返回同一响应；修订号不符拒绝（防多窗口）。被拒绝的确认/提交照样落盘事件，响应带 rejected 提示。 */
  command(id: string, commandId: string, revision: number, action: Action) {
    if (typeof commandId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(commandId)) throw new Error('命令编号无效。');
    const fingerprint = JSON.stringify({ revision, action });
    return this.shared.tx(() => {
      const session = this.shared.get(id);
      if (!session) throw new Error('找不到会话。');
      if (session.state.deleted) throw new Error('此记录已删除，请先在主试首页恢复记录。');
      const duplicate = this.shared.command(id, commandId);
      if (duplicate) {
        if (duplicate !== fingerprint) throw new Error('命令编号已用于不同操作。');
        return JSON.parse(String(this.db.prepare('SELECT response FROM pilot3sl_command_responses WHERE session_id=? AND command_id=?').get(id, commandId)!.response));
      }
      if (revision !== session.state.revision) throw new Error('页面已过期，请刷新后继续（请勿同时打开多个作答窗口）。');
      const out = transition(session.state, action, this.now(id, session.state.elapsed_ms), session.snapshot.content);
      session.state = out.state; this.shared.save(session); this.append(out.state, out.events);
      const response = { ...view(out.state, session.snapshot.content), rejected: out.rejected };
      this.shared.acceptCommand(id, commandId, fingerprint);
      this.db.prepare('INSERT INTO pilot3sl_command_responses(session_id,command_id,response) VALUES (?,?,?)').run(id, commandId, JSON.stringify(response));
      return response;
    });
  }
  /** 每秒检查点：保存单调计时，便于重启后续计。 */
  tick() {
    for (const id of this.shared.ids()) this.shared.tx(() => {
      const session = this.shared.get(id)!; const state = session.state;
      if (state.stage === 'done' || state.deleted) return;
      state.elapsed_ms = this.now(id, state.elapsed_ms); this.shared.save(session);
    });
  }
  export(id: string) {
    const state = this.get(id, true), content = this.snapshotContent(id);
    const events = this.shared.events(id).map(e => ({ ...e, type: e.event_type, task_id: e.stage_id, data: e.payload }));
    return {
      exported_at: this.wall(), experiment: EXPERIMENT, material_version: state.material_version, participant: state.participant,
      clock: '单调时钟毫秒（elapsed_ms，从创建会话起算）；重启停机时间不计入，server_restarted 标记不连续；timestamp_iso 为 UTC，分析时换算 Asia/Taipei',
      glasses: 'not_connected', messages_sent: 0, progress: content.progress, candidate_moment_rules: content.candidate_moments,
      questionnaire_items: content.questionnaire.items.map(i => ({ key: i.key, name: i.name, direction: i.direction ?? 'higher_is_more_load', anchors: i.anchors ?? content.questionnaire.anchors })),
      trials: state.trials.map(t => summary(t, content)),
      state, events, state_history: this.shared.stateLog(id),
    };
  }
  async close() { this.tick(); this.shared.close(); }
}
