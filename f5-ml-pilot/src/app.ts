import { createServer, type IncomingMessage } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { lanUrls } from './net.ts';
import type { Ml1120Store } from './store.ts';
import { EXPERIMENT } from './store.ts';
import { csv, exportJson, headers, rows, HEADERS, type CsvKind } from './export.ts';
import { hashOf, type Content, type Site } from './content.ts';

const PUBLIC = join(import.meta.dirname, '../public/ml1120');
const STATIC: Record<string, [string, string]> = {
  '/': ['console.html', 'text/html'], '/console': ['console.html', 'text/html'], '/admin': ['admin.html', 'text/html'],
  '/console.js': ['console.js', 'text/javascript'], '/admin.js': ['admin.js', 'text/javascript'], '/core.js': ['core.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'],
};
const KINDS = Object.keys(HEADERS) as CsvKind[];

async function body(req: IncomingMessage, limit = 4 * 1024 * 1024): Promise<any> {
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > limit) throw new Error('请求过大。'); chunks.push(chunk as Buffer); }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}

/**
 * ML pilot（11.20）操作台与后台。按用户的局域网规则：不加登录、密码或配对；监听地址由 HOST 决定（见 server.ts）。
 * 只拒绝明显的跨站请求（与仓库其他入口一致）。
 */
export function createMl1120App(store: Ml1120Store, content: Content, site: Site, info: { port: () => number; host: string; mode: string }) {
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    const send = (status: number, value: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(value)); };
    try {
      const url = new URL(req.url ?? '/', 'http://localhost'); const path = url.pathname;
      if (req.headers['sec-fetch-site'] === 'cross-site' || (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`)) { send(403, { error: '不接受跨站请求。' }); return; }
      if (path === '/favicon.ico') { res.writeHead(204); res.end(); return; }
      if (req.method === 'GET' && STATIC[path]) {
        const [file, type] = STATIC[path]; res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }); res.end(await readFile(join(PUBLIC, file))); return;
      }
      if (path === '/api/health' && req.method === 'GET') { send(200, { ok: true, experiment_id: 'f5-ml-pilot', experiment: EXPERIMENT, material_version: content.material_version, site_version: site.site_version, glasses: store.adapter.getStatus().source }); return; }
      if (path === '/api/content' && req.method === 'GET') { send(200, { content, site, content_hash: hashOf({ content, site }) }); return; }
      if (path === '/api/info' && req.method === 'GET') {
        const g = store.adapter.getStatus();
        send(200, { experiment_id: EXPERIMENT, material_version: content.material_version, q2_version: content.q2_version ?? null, site, host: info.host, port: info.port(), mode: info.mode,
          glasses: { source: g.source, connected: g.connected, ready: g.ready ?? null, device_id: g.device_id ?? null, problem: store.deviceProblem() },
          lan_urls: info.host === '127.0.0.1' || info.host === 'localhost' ? [] : lanUrls(info.port()) }); return;
      }
      if (path === '/api/sync' && req.method === 'POST') { const b = await body(req); send(200, store.sync(b.session_id, b.events, { page_id: b.page_id, sent_mono_ms: b.sent_mono_ms })); return; }
      if (path === '/api/sessions/delete' && req.method === 'POST') {
        const b = await body(req, 1024); store.deleteSession(b.session_id);
        send(200, { deleted: true }); return;
      }
      if (path === '/api/sessions' && req.method === 'GET') {
        send(200, store.sessions().map(r => {
          let summary: unknown = null;
          try {
            const s = store.state(r.session_id); const msgs = store.messages(r.session_id);
            summary = { stage: s.stage, aborted: !!s.aborted, group: s.group ?? null, conditions: s.conditions?.map((c: any) => c.code) ?? null,
              tasks: s.tasks.map((t: any) => ({ id: t.id, phase: t.phase, trial_ms: t.formal?.stats.trial_ms ?? null, message: msgs.find(m => m.task_index === t.index)?.status ?? null,
                trigger_ms: msgs.find(m => m.task_index === t.index)?.trigger_elapsed_ms ?? null })), last_seq: s.last_seq, warnings: s.warnings.length };
          } catch (e) { summary = { error: (e as Error).message }; }
          return { ...r, summary };
        })); return;
      }
      const msgs = /^\/api\/sessions\/([A-Za-z0-9-]{8,64})\/messages$/.exec(path);
      if (msgs && req.method === 'GET') {
        if (!store.has(msgs[1])) { send(404, { error: '会话不存在。' }); return; }
        send(200, { acked_through: store.ackedThrough(msgs[1]), messages: store.messages(msgs[1]).map(({ log, ...m }) => m) }); return;
      }
      const all = /^\/api\/export\/(route|info|scales|summary)\.csv$/.exec(path);
      if (all && req.method === 'GET') {
        const kind = all[1] as CsvKind; const data = store.sessions().flatMap(r => rows(kind, store.events(r.session_id), store.messages(r.session_id)));
        res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="ml-1120-all-${kind}.csv"` }); res.end(csv(headers(kind, content), data)); return;
      }
      const one = /^\/api\/sessions\/([A-Za-z0-9-]{8,64})\/(export\.json|route\.csv|info\.csv|scales\.csv|summary\.csv)$/.exec(path);
      if (one && req.method === 'GET') {
        const [, id, file] = one; if (!store.has(id)) { send(404, { error: '会话不存在。' }); return; }
        const events = store.events(id), participant = store.state(id).participant, messages = store.messages(id);
        if (file === 'export.json') { res.setHeader('Content-Disposition', `attachment; filename="ml-1120-${participant}-${id.slice(0, 8)}.json"`); send(200, exportJson(events, store.receipts(id), messages)); return; }
        const kind = file.replace('.csv', '') as CsvKind;
        if (!KINDS.includes(kind)) { send(404, { error: '接口不存在。' }); return; }
        res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="ml-1120-${participant}-${id.slice(0, 8)}-${kind}.csv"` }); res.end(csv(headers(kind, events[0].data.content), rows(kind, events, messages))); return;
      }
      send(404, { error: '接口不存在。' });
    } catch (error) { send(400, { error: error instanceof Error ? error.message : '请求失败。' }); }
  });
}
