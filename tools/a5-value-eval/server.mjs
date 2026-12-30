import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ITEMS_70 } from './public/items.js';
import { buildCoderLongCsv, buildCoderConsensusCsv } from './lib/csv.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 5190);
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC_DIR = path.join(__dirname, 'public');
const EXPORTS_DIR = path.join(__dirname, 'exports');
const JSONL_PATH = path.join(EXPORTS_DIR, 'coder-submissions.jsonl');
const LONG_CSV_PATH = path.join(EXPORTS_DIR, 'coder-long.csv');
const CONSENSUS_CSV_PATH = path.join(EXPORTS_DIR, 'coder-consensus.csv');

fs.mkdirSync(EXPORTS_DIR, { recursive: true });

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.csv': 'text/csv; charset=utf-8'
};

function readSubmissions() {
  if (!fs.existsSync(JSONL_PATH)) return [];
  const lines = fs.readFileSync(JSONL_PATH, 'utf8').split(/\r?\n/).filter(Boolean);
  const byId = new Map();
  for (const line of lines) {
    try {
      const rec = JSON.parse(line);
      if (rec?.id) byId.set(rec.id, rec);
    } catch {
      // skip corrupted line
    }
  }
  return [...byId.values()].sort((a, b) => String(a.submitted_at || '').localeCompare(String(b.submitted_at || '')));
}

function syncLocalCsvs(submissions) {
  fs.writeFileSync(LONG_CSV_PATH, buildCoderLongCsv(submissions, ITEMS_70), 'utf8');
  fs.writeFileSync(CONSENSUS_CSV_PATH, buildCoderConsensusCsv(submissions, ITEMS_70), 'utf8');
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(payload));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
  const pathname = decodeURIComponent(url.pathname);

  if (pathname === '/api/health' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, service: 'a5-value-coder', items: ITEMS_70.length });
  }

  if (pathname === '/api/responses' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, records: readSubmissions() });
  }

  if (pathname === '/api/submit' && req.method === 'POST') {
    try {
      const payload = await readBody(req);
      const record = {
        ...payload,
        id: payload.id || `CD-${Date.now().toString(36).toUpperCase()}`,
        submitted_at: payload.submitted_at || new Date().toISOString()
      };
      fs.appendFileSync(JSONL_PATH, JSON.stringify(record) + '\n', 'utf8');
      const all = readSubmissions();
      syncLocalCsvs(all);
      return sendJson(res, 201, { ok: true, record, total: all.length });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (pathname.startsWith('/api/responses/') && req.method === 'DELETE') {
    const id = pathname.slice('/api/responses/'.length);
    const kept = readSubmissions().filter((r) => r.id !== id);
    fs.writeFileSync(
      JSONL_PATH,
      kept.map((r) => JSON.stringify(r)).join('\n') + (kept.length ? '\n' : ''),
      'utf8'
    );
    syncLocalCsvs(kept);
    return sendJson(res, 200, { ok: true, total: kept.length });
  }

  if (pathname === '/api/export-long.csv' && req.method === 'GET') {
    const csv = buildCoderLongCsv(readSubmissions(), ITEMS_70);
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="a5-1-coder-long.csv"'
    });
    return res.end(csv);
  }

  if (pathname === '/api/export-consensus.csv' && req.method === 'GET') {
    const csv = buildCoderConsensusCsv(readSubmissions(), ITEMS_70);
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="a5-1-coder-consensus.csv"'
    });
    return res.end(csv);
  }

  let filePath = path.join(PUBLIC_DIR, pathname === '/' ? 'index.html' : pathname);
  filePath = path.normalize(filePath);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(PUBLIC_DIR, 'index.html');
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, HOST, () => {
  console.log(`A5-1 阶段二独立编码工具（编码员版）已启动: http://${HOST}:${PORT}`);
  console.log(`纯编码员作答入口（隐藏负责人汇总）: http://${HOST}:${PORT}/?mode=coder`);
});
