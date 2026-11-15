import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { Action } from './model.ts';
import type { ShFormalStore } from './store.ts';

const STATIC: Record<string, string> = {
  '/shformal.js': '../../public/shformal/shformal.js', '/shformal.css': '../../public/shformal/shformal.css',
  '/pilot.css': '../../public/pilot1108/pilot.css', '/rules.js': '../../public/shformal/rules.js',
};
/** SH 正式版入口；与 pilot1108、pilot3 相同：本机实验员使用，只监听 127.0.0.1；眼镜经 USB/ADB 由适配器连接，不开放局域网页面。 */
export function createShFormalApp(store: ShFormalStore) {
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
      if (path === '/api/health' && req.method === 'GET') { send(200, { ok: true, experiment_id: 'A5-SH-formal', material_version: store.content.material_version, glasses_source: store.adapter.getStatus().source }); return; }
      if (['/', '/admin', '/pilot'].includes(path) && req.method === 'GET') {
        const html = await readFile(fileURLToPath(new URL('../../public/shformal/index.html', import.meta.url)), 'utf8');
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
      if (path === '/api/glasses' && req.method === 'GET') { send(200, glassesStatus(store)); return; }
      if (path === '/api/glasses/probe' || path === '/api/glasses/reconnect') {
        if (req.method !== 'POST') { send(405, { error: '仅支持POST。' }); return; }
        if (store.adapter.getStatus().source !== 'device') { send(409, { error: 'Mock 模式没有设备可探测。' }); return; }
        if (path.endsWith('probe')) await store.adapter.probe?.(); else await store.adapter.reconnect?.();
        send(200, glassesStatus(store)); return;
      }
      if (path === '/api/sessions' && req.method === 'GET') {
        send(200, { sessions: store.list(), deleted_sessions: store.list(true), rotation: store.content.rotation, participant_config: store.content.participant_config, conditions: store.content.conditions, message_types: store.content.message_types, timings: store.content.timings,
          presentation: store.content.presentation, material_version: store.content.material_version, glasses: glassesStatus(store) }); return;
      }
      if (path === '/api/sessions' && req.method === 'POST') {
        if (Object.keys(body).some(k => k !== 'participant')) throw new Error('只需提供被试编号；条件按轮转表固定。');
        send(201, store.create(body.participant as string)); return;
      }
      const match = path.match(/^\/api\/sessions\/([a-f0-9-]+)(?:\/(command|export|restore|glasses|space))?$/);
      if (match) {
        const [, id, op] = match;
        if (!op && req.method === 'GET') { send(200, store.view(id)); return; }
        if (!op && req.method === 'DELETE') { store.delete(id); send(200, { deleted: true, recoverable: true }); return; }
        if (op === 'restore' && req.method === 'POST') { store.restore(id); send(200, { restored: true }); return; }
        if (op === 'glasses' && req.method === 'GET') { store.get(id); send(200, store.glasses(id)); return; }
        if (op === 'space' && req.method === 'POST') { send(200, await store.space(id, body)); return; }
        if (op === 'command' && req.method === 'POST') {
          if (!body.action || typeof body.action !== 'object' || Array.isArray(body.action)) throw new Error('操作格式无效。');
          send(200, store.command(id, body.command_id as string, body.revision as number, body.action as Action)); return;
        }
        if (op === 'export' && req.method === 'GET') {
          res.setHeader('Content-Disposition', `attachment; filename="sh-formal-${id}.json"`);
          send(200, store.export(id)); return;
        }
      }
      send(404, { error: '接口不存在。' });
    } catch (error) { send(400, { error: error instanceof Error ? error.message : '请求失败。' }); }
  });
}
function glassesStatus(store: ShFormalStore) {
  const s = store.adapter.getStatus();
  return { source: s.source, connected: s.connected, ready: s.ready ?? null, busy: s.busy ?? null, device_id: s.device_id ?? null, error: s.error ?? null,
    app_version: s.device_info?.app_version ?? null, problem: store.deviceProblem(), presentation: store.content.presentation,
    note: s.source === 'mock' ? 'Mock 模式：只用于开发与流程预演，不产生眼镜呈现证据，不能用于正式数据。' : '共享显示端真机模式：呈现证据以显示端回执与事件为准，现场仍需人工核对。' };
}
