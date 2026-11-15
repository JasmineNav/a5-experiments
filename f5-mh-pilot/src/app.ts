import { createServer, type IncomingMessage } from 'node:http';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import type { Pilot4MhStore } from './store.ts';
import { EXPERIMENT } from './store.ts';
import { csv, exportJson, HEADERS, rows, type CsvKind } from './export.ts';
import { hashOf, type Content, type Site } from './content.ts';

const PUBLIC = join(import.meta.dirname, '../public/pilot4mh');
const STATIC: Record<string, [string, string]> = {
  '/': ['console.html', 'text/html'], '/console': ['console.html', 'text/html'], '/admin': ['admin.html', 'text/html'],
  '/console.js': ['console.js', 'text/javascript'], '/admin.js': ['admin.js', 'text/javascript'], '/core.js': ['core.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'],
};
const KINDS = Object.keys(HEADERS) as CsvKind[];

/** 本机或局域网中的 IPv4 地址，供后台显示平板访问地址。 */
export function lanUrls(port: number) {
  const seen = new Set<string>();
  return Object.entries(networkInterfaces()).flatMap(([name, list]) => (list ?? []).filter(i => i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.') && !seen.has(i.address) && seen.add(i.address)).map(i => ({ name, url: `http://${i.address}:${port}/` })));
}

async function body(req: IncomingMessage, limit = 4 * 1024 * 1024): Promise<any> {
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > limit) throw new Error('请求过大。'); chunks.push(chunk as Buffer); }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}

/**
 * 按用户的局域网规则：不加登录、密码或配对；监听地址由 HOST 决定（见 server.ts）。
 * 只拒绝明显的跨站请求（与仓库其他入口一致）。
 */
export function createPilot4MhApp(store: Pilot4MhStore, content: Content, site: Site, info: { port: () => number; host: string }) {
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
      // 启动器健康检查按实验目录名核对 experiment_id
      if (path === '/api/health' && req.method === 'GET') { send(200, { ok: true, experiment_id: 'f5-mh-pilot', experiment: EXPERIMENT, material_version: content.material_version, site_version: site.site_version, glasses: 'not_connected' }); return; }
      if (path === '/api/content' && req.method === 'GET') { send(200, { content, site, content_hash: hashOf({ content, site }) }); return; }
      if (path === '/api/info' && req.method === 'GET') { send(200, { experiment_id: EXPERIMENT, material_version: content.material_version, site, host: info.host, port: info.port(), lan_urls: info.host === '127.0.0.1' || info.host === 'localhost' ? [] : lanUrls(info.port()) }); return; }
      if (path === '/api/sync' && req.method === 'POST') { const b = await body(req); send(200, store.sync(b.session_id, b.events)); return; }
      if (path === '/api/sessions' && req.method === 'GET') {
        send(200, store.sessions().map(r => {
          let summary: unknown = null;
          try { const s = store.state(r.session_id); const f = s.formal; summary = { stage: s.stage, aborted: !!s.aborted, marked: f?.stats.marked ?? null, accuracy: f?.stats.accuracy ?? null, calc_end_reason: f?.stats.calc_end_reason ?? null, T2: f ? !!f.moments.T2 : null, last_seq: s.last_seq, warnings: s.warnings.length }; } catch (e) { summary = { error: (e as Error).message }; }
          return { ...r, summary };
        })); return;
      }
      const all = /^\/api\/export\/(questions|route|info|summary)\.csv$/.exec(path);
      if (all && req.method === 'GET') {
        const kind = all[1] as CsvKind; const data = store.sessions().flatMap(r => rows(kind, store.events(r.session_id)));
        res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="mh-pilot4-all-${kind}.csv"` }); res.end(csv([...HEADERS[kind]], data)); return;
      }
      const one = /^\/api\/sessions\/([A-Za-z0-9-]{8,64})\/(export\.json|questions\.csv|route\.csv|info\.csv|summary\.csv)$/.exec(path);
      if (one && req.method === 'GET') {
        const [, id, file] = one; if (!store.has(id)) { send(404, { error: '会话不存在。' }); return; }
        const events = store.events(id), participant = store.state(id).participant;
        if (file === 'export.json') { res.setHeader('Content-Disposition', `attachment; filename="mh-pilot4-${participant}-${id.slice(0, 8)}.json"`); send(200, exportJson(events, store.receipts(id))); return; }
        const kind = file.replace('.csv', '') as CsvKind;
        res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="mh-pilot4-${participant}-${id.slice(0, 8)}-${kind}.csv"` }); res.end(csv([...HEADERS[kind]], rows(kind, events))); return;
      }
      send(404, { error: '接口不存在。' });
    } catch (error) { send(400, { error: error instanceof Error ? error.message : '请求失败。' }); }
  });
}
