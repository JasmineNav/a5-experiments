import { DatabaseSync } from 'node:sqlite';
import { eventProblem, reduce, PARTICIPANT_PATTERN, type MhEvent } from '../public/pilot4mh/core.js';
import { validateContent, validateSite, type Content, type Site } from './content.ts';

export const EXPERIMENT = 'A5-MH-pilot4';
export interface SyncResult { acked_through: number; accepted: number; duplicates: number; error?: string }

/**
 * 服务端只做「收件 + 存档」：操作台在本机（平板浏览器 localStorage）先写事件，再按 seq 顺序补传。
 * 事件表只追加（触发器禁止更新/删除）；同一 seq 重传相同内容视为重复，内容不同则拒收。
 */
export class Pilot4MhStore {
  readonly db: DatabaseSync;
  readonly knownVersions: Set<string>;
  private readonly wall: () => string;
  constructor(file: string, knownVersions: Set<string>, wall = () => new Date().toISOString()) {
    this.knownVersions = knownVersions; this.wall = wall;
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS mh_sessions(session_id TEXT PRIMARY KEY, participant TEXT NOT NULL, material_version TEXT NOT NULL, site_version TEXT NOT NULL, created_wall_ms REAL NOT NULL, first_received_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS mh_events(session_id TEXT NOT NULL REFERENCES mh_sessions(session_id), seq INTEGER NOT NULL, id TEXT NOT NULL, type TEXT NOT NULL, body TEXT NOT NULL, received_at TEXT NOT NULL, PRIMARY KEY(session_id, seq), UNIQUE(session_id, id));
      CREATE TRIGGER IF NOT EXISTS mh_events_no_update BEFORE UPDATE ON mh_events BEGIN SELECT RAISE(ABORT, 'mh_events 只追加'); END;
      CREATE TRIGGER IF NOT EXISTS mh_events_no_delete BEFORE DELETE ON mh_events BEGIN SELECT RAISE(ABORT, 'mh_events 只追加'); END;
      CREATE TRIGGER IF NOT EXISTS mh_sessions_no_delete BEFORE DELETE ON mh_sessions BEGIN SELECT RAISE(ABORT, 'mh_sessions 不可删除'); END;`);
  }
  ackedThrough(sessionId: string): number {
    const rows = this.db.prepare('SELECT seq FROM mh_events WHERE session_id=? ORDER BY seq').all(sessionId) as { seq: number }[];
    let n = 0; for (const r of rows) { if (r.seq !== n + 1) break; n = r.seq; } return n;
  }
  /** 接收一批事件（同一会话、按 seq 连续）。遇到第一处问题即停止，返回已连续入库到哪一条。 */
  sync(sessionId: string, events: unknown[]): SyncResult {
    if (typeof sessionId !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(sessionId)) throw new Error('session_id 无效。');
    if (!Array.isArray(events) || events.length > 2000) throw new Error('events 必须是数组（单次最多 2000 条）。');
    let accepted = 0, duplicates = 0, error: string | undefined;
    const sorted = [...events].sort((a, b) => ((a as MhEvent)?.seq ?? 0) - ((b as MhEvent)?.seq ?? 0));
    this.db.exec('BEGIN IMMEDIATE');
    try {
      let acked = this.ackedThrough(sessionId);
      for (const raw of sorted) {
        const problem = eventProblem(raw); if (problem) { error = problem; break; }
        const e = raw as MhEvent;
        if (e.session_id !== sessionId) { error = '事件的 session_id 与请求不一致'; break; }
        const body = JSON.stringify(e);
        const existing = this.db.prepare('SELECT body FROM mh_events WHERE session_id=? AND seq=?').get(sessionId, e.seq) as { body: string } | undefined;
        if (existing) { if (existing.body === body) { duplicates++; continue; } error = `seq ${e.seq} 已存在且内容不同（可能有两台设备同时操作同一会话）`; break; }
        if (e.seq !== acked + 1) { error = `缺少 seq ${acked + 1}，请按顺序补传`; break; }
        if (e.type === 'session_created') {
          const problem2 = this.createdProblem(e); if (problem2) { error = problem2; break; }
          this.db.prepare('INSERT INTO mh_sessions(session_id,participant,material_version,site_version,created_wall_ms,first_received_at) VALUES (?,?,?,?,?,?)')
            .run(sessionId, e.data.participant, e.data.content.material_version, e.data.site.site_version, e.wall_ms, this.wall());
        }
        this.db.prepare('INSERT INTO mh_events(session_id,seq,id,type,body,received_at) VALUES (?,?,?,?,?,?)').run(sessionId, e.seq, e.id, e.type, body, this.wall());
        acked = e.seq; accepted++;
      }
      this.db.exec('COMMIT');
      return { acked_through: acked, accepted, duplicates, ...(error ? { error } : {}) };
    } catch (err) { this.db.exec('ROLLBACK'); throw err; }
  }
  private createdProblem(e: MhEvent): string | null {
    const d = e.data;
    if (typeof d.participant !== 'string' || !PARTICIPANT_PATTERN.test(d.participant)) return '被试编号只能用字母、数字、下划线或短横线（1—32 位）';
    const c = d.content as Content, s = d.site as Site;
    if (!c || !s) return '会话缺少材料或位置快照';
    if (!this.knownVersions.has(c.material_version)) return `未知材料版本：${c.material_version}`;
    const p = [...validateContent(c), ...validateSite(s)]; if (p.length) return `会话快照无效：${p.join('；')}`;
    return null;
  }
  events(sessionId: string): MhEvent[] {
    return (this.db.prepare('SELECT body FROM mh_events WHERE session_id=? ORDER BY seq').all(sessionId) as { body: string }[]).map(r => JSON.parse(r.body) as MhEvent);
  }
  receipts(sessionId: string) {
    return this.db.prepare('SELECT seq, received_at FROM mh_events WHERE session_id=? ORDER BY seq').all(sessionId) as { seq: number; received_at: string }[];
  }
  sessions() {
    return this.db.prepare(`SELECT s.*, (SELECT COUNT(*) FROM mh_events e WHERE e.session_id=s.session_id) AS event_count,
      (SELECT MAX(received_at) FROM mh_events e WHERE e.session_id=s.session_id) AS last_received_at FROM mh_sessions s ORDER BY created_wall_ms`).all() as
      { session_id: string; participant: string; material_version: string; site_version: string; created_wall_ms: number; first_received_at: string; event_count: number; last_received_at: string }[];
  }
  has(sessionId: string) { return !!this.db.prepare('SELECT 1 FROM mh_sessions WHERE session_id=?').get(sessionId); }
  state(sessionId: string) { return reduce(this.events(sessionId)); }
  close() { this.db.close(); }
}
