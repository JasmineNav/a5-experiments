import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { Action } from './model.ts';
import type { Pilot3SlStore } from './store.ts';
import { EXPERIMENT } from './store.ts';

const STATIC: Record<string, string> = {
  '/pilot3sl.js': '../../public/pilot3sl/pilot3sl.js', '/progress.js': '../../public/pilot3sl/progress.js', '/pilot3sl.css': '../../public/pilot3sl/pilot3sl.css',
};
/** 与 pilot3（SH）相同：本机实验员使用，只监听 127.0.0.1。本 pilot 不连接眼镜。 */
export function createPilot3SlApp(store: Pilot3SlStore) {
  const token = randomBytes(32).toString('hex');
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    const send = (status: number, body: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(body)); };
    try {
      const host = new URL(`http://${req.headers.host ?? ''}`).hostname;
      if (!['127.0.0.1', 'localhost'].includes(host)) { send(403, { error: '仅支持本机访问。' }); return; }
      const path = new URL(req.url ?? '/', 'http://localhost').pathname;
      if (req.headers['sec-fetch-site'] === 'cross-site' || (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`)) { send(403, { error: '不接受跨站请求。' }); return; }
      if (path === '/api/health' && req.method === 'GET') { send(200, { ok: true, experiment_id: EXPERIMENT, material_version: store.content.material_version, glasses: 'not_connected' }); return; }
      if (['/', '/admin', '/pilot'].includes(path) && req.method === 'GET') {
        const html = await readFile(fileURLToPath(new URL('../../public/pilot3sl/index.html', import.meta.url)), 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html.replace('__CSRF_TOKEN__', token)); return;
      }
      if (STATIC[path] && req.method === 'GET') {
        const body = await readFile(fileURLToPath(new URL(STATIC[path], import.meta.url)));
        res.writeHead(200, { 'Content-Type': path.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8' }); res.end(body); return;
      }
      if (req.headers['x-pilot-token'] !== token) { send(403, { error: '请从本机首页重新打开。' }); return; }
      let body: Record<string, unknown> = {};
      if (req.method === 'POST') {
        if (!req.headers['content-type']?.startsWith('application/json')) { send(415, { error: '仅接受JSON请求。' }); return; }
        let text = ''; for await (const chunk of req) { text += chunk; if (Buffer.byteLength(text) > 32768) { send(413, { error: '请求过大。' }); return; } }
        const parsed: unknown = JSON.parse(text || '{}');
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('请求格式无效。');
        body = parsed as Record<string, unknown>;
      }
      if (path === '/api/sessions' && req.method === 'GET') {
        send(200, { sessions: store.list(), deleted_sessions: store.list(true), material_version: store.content.material_version, progress: store.content.progress,
          candidate_moments: store.content.candidate_moments, tasks: [store.content.practice, ...store.content.tasks].map(t => ({ id: t.id, title: t.title, practice: !!t.practice })) }); return;
      }
      if (path === '/api/sessions' && req.method === 'POST') {
        if (Object.keys(body).some(k => k !== 'participant')) throw new Error('只需提供被试编号。');
        send(201, store.create(body.participant as string)); return;
      }
      const match = path.match(/^\/api\/sessions\/([a-f0-9-]+)(?:\/(command|export|restore))?$/);
      if (match) {
        const [, id, op] = match;
        if (!op && req.method === 'GET') { send(200, store.view(id)); return; }
        if (!op && req.method === 'DELETE') { store.delete(id); send(200, { deleted: true, recoverable: true }); return; }
        if (op === 'restore' && req.method === 'POST') { store.restore(id); send(200, { restored: true }); return; }
        if (op === 'command' && req.method === 'POST') {
          if (!body.action || typeof body.action !== 'object' || Array.isArray(body.action)) throw new Error('操作格式无效。');
          send(200, store.command(id, body.command_id as string, body.revision as number, body.action as Action)); return;
        }
        if (op === 'export' && req.method === 'GET') {
          res.setHeader('Content-Disposition', `attachment; filename="sl-pilot3-${id}.json"`);
          send(200, store.export(id)); return;
        }
      }
      send(404, { error: '接口不存在。' });
    } catch (error) { send(400, { error: error instanceof Error ? error.message : '请求失败。' }); }
  });
}
