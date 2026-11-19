import { createServer, type IncomingMessage } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { lanUrls } from '../app.ts';
import type { Mh1118Store } from './store.ts';
import { EXPERIMENT } from './store.ts';
import { csv, exportJson, headers, rows, HEADERS, type CsvKind } from './export.ts';
import { hashOf, audioSnapshot, type AudioInfo, type Content, type Site } from './content.ts';

const PUBLIC = join(import.meta.dirname, '../../public/mh1118');
const STATIC: Record<string, [string, string]> = {
  '/': ['console.html', 'text/html'], '/console': ['console.html', 'text/html'], '/admin': ['admin.html', 'text/html'],
  '/console.js': ['console.js', 'text/javascript'], '/admin.js': ['admin.js', 'text/javascript'], '/core.js': ['core.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'],
};
const AUDIO_TYPES: Record<string, string> = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg', webm: 'audio/webm' };
const KINDS = Object.keys(HEADERS) as CsvKind[];

async function body(req: IncomingMessage, limit = 4 * 1024 * 1024): Promise<any> {
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > limit) throw new Error('请求过大。'); chunks.push(chunk as Buffer); }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}

/**
 * MH pilot（11.18 起，当前材料 11.19）操作台与后台。按用户的局域网规则：不加登录、密码或配对；监听地址由 HOST 决定（见 server.ts）。
 * 只拒绝明显的跨站请求（与仓库其他入口一致）。
 */
export function createMh1118App(store: Mh1118Store, content: Content, site: Site, audio: AudioInfo, info: { port: () => number; host: string; mode: string }) {
  const audioPublic = { base: `/audio/${content.material_version}/`, clips: Object.fromEntries(Object.entries(audio.clips).map(([k, v]) => [k, { file: v.file, sha256: v.sha256 }])), problems: audio.problems, manifest_found: audio.manifest_found, expected: audio.expected, snapshot: audioSnapshot(audio) };
  const byFile = new Map(Object.values(audio.clips).map(c => [c.file, c]));
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; media-src 'self' blob: data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    const send = (status: number, value: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(value)); };
    try {
      const url = new URL(req.url ?? '/', 'http://localhost'); const path = url.pathname;
      if (req.headers['sec-fetch-site'] === 'cross-site' || (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`)) { send(403, { error: '不接受跨站请求。' }); return; }
      if (path === '/favicon.ico') { res.writeHead(204); res.end(); return; }
      if (req.method === 'GET' && STATIC[path]) {
        const [file, type] = STATIC[path]; res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }); res.end(await readFile(join(PUBLIC, file))); return;
      }
      // 只提供清单核对通过的片段（文件名来自清单，不拼接用户路径）
      const clip = /^\/audio\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)$/.exec(path);
      if (clip && req.method === 'GET') {
        const c = clip[1] === content.material_version ? byFile.get(clip[2]) : undefined;
        if (!c) { send(404, { error: '音频片段不存在或未通过核对。' }); return; }
        res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
        res.writeHead(200, { 'Content-Type': AUDIO_TYPES[c.file.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream' }); res.end(await readFile(join(audio.dir, c.file))); return;
      }
      if (path === '/api/health' && req.method === 'GET') { send(200, { ok: true, experiment_id: 'f5-mh-pilot', experiment: EXPERIMENT, material_version: content.material_version, site_version: site.site_version, glasses: store.adapter.getStatus().source }); return; }
      if (path === '/api/content' && req.method === 'GET') { send(200, { content, site, audio: audioPublic, content_hash: hashOf({ content, site, audio: audioPublic.snapshot }) }); return; }
      if (path === '/api/info' && req.method === 'GET') {
        const g = store.adapter.getStatus();
        send(200, { experiment_id: EXPERIMENT, material_version: content.material_version, site, host: info.host, port: info.port(), mode: info.mode, glasses: { source: g.source, connected: g.connected, ready: g.ready ?? null, device_id: g.device_id ?? null, problem: store.deviceProblem() },
          audio: { manifest_found: audio.manifest_found, dir: audio.dir, available: Object.keys(audio.clips).length, expected: audio.expected, problems: audio.problems, voice: audio.voice },
          lan_urls: info.host === '127.0.0.1' || info.host === 'localhost' ? [] : lanUrls(info.port()) }); return;
      }
      if (path === '/api/sync' && req.method === 'POST') { const b = await body(req); send(200, store.sync(b.session_id, b.events, { page_id: b.page_id, sent_mono_ms: b.sent_mono_ms })); return; }
      if (path === '/api/sessions' && req.method === 'GET') {
        send(200, store.sessions().map(r => {
          let summary: unknown = null;
          try {
            const s = store.state(r.session_id); const msgs = store.messages(r.session_id);
            summary = { stage: s.stage, aborted: !!s.aborted, group: s.group ?? null, conditions: s.conditions?.map((c: any) => c.code) ?? null, tasks: s.tasks.map((t: any) => ({ id: t.id, phase: t.phase, marked: t.formal?.stats.marked ?? null, accuracy: t.formal?.stats.accuracy ?? null,
              calc_end_reason: t.formal?.stats.calc_end_reason ?? null, message: msgs.find(m => m.task_index === t.index)?.status ?? null })), last_seq: s.last_seq, warnings: s.warnings.length };
          } catch (e) { summary = { error: (e as Error).message }; }
          return { ...r, summary };
        })); return;
      }
      const msgs = /^\/api\/sessions\/([A-Za-z0-9-]{8,64})\/messages$/.exec(path);
      if (msgs && req.method === 'GET') {
        if (!store.has(msgs[1])) { send(404, { error: '会话不存在。' }); return; }
        send(200, { acked_through: store.ackedThrough(msgs[1]), messages: store.messages(msgs[1]).map(({ log, ...m }) => m) }); return;
      }
      const all = /^\/api\/export\/(questions|route|info|scales|summary)\.csv$/.exec(path);
      if (all && req.method === 'GET') {
        const kind = all[1] as CsvKind; const data = store.sessions().flatMap(r => rows(kind, store.events(r.session_id), store.messages(r.session_id)));
        res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="mh-1118-all-${kind}.csv"` }); res.end(csv(headers(kind, content), data)); return;
      }
      const one = /^\/api\/sessions\/([A-Za-z0-9-]{8,64})\/(export\.json|questions\.csv|route\.csv|info\.csv|scales\.csv|summary\.csv)$/.exec(path);
      if (one && req.method === 'GET') {
        const [, id, file] = one; if (!store.has(id)) { send(404, { error: '会话不存在。' }); return; }
        const events = store.events(id), participant = store.state(id).participant, messages = store.messages(id);
        if (file === 'export.json') { res.setHeader('Content-Disposition', `attachment; filename="mh-1118-${participant}-${id.slice(0, 8)}.json"`); send(200, exportJson(events, store.receipts(id), messages)); return; }
        const kind = file.replace('.csv', '') as CsvKind;
        if (!KINDS.includes(kind)) { send(404, { error: '接口不存在。' }); return; }
        res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="mh-1118-${participant}-${id.slice(0, 8)}-${kind}.csv"` }); res.end(csv(headers(kind, events[0].data.content), rows(kind, events, messages))); return;
      }
      send(404, { error: '接口不存在。' });
    } catch (error) { send(400, { error: error instanceof Error ? error.message : '请求失败。' }); }
  });
}
