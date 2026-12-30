import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 5189);
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC_DIR = path.join(__dirname, 'public');
const EXPORTS_DIR = path.join(__dirname, 'exports');
const JSONL_PATH = path.join(EXPORTS_DIR, 'responses.jsonl');
const CSV_PATH = path.join(EXPORTS_DIR, 'responses.csv');

fs.mkdirSync(EXPORTS_DIR, { recursive: true });

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.csv': 'text/csv; charset=utf-8'
};

const BUSINESS_KEYS = [
  'schedule', 'system', 'work', 'chat', 'call', 'travel', 'life', 'culture'
];

const SPECIAL_KEYS = ['vip_contact', 'subscribed', 'promo'];

function readResponses() {
  if (!fs.existsSync(JSONL_PATH)) return [];
  const lines = fs.readFileSync(JSONL_PATH, 'utf8').split(/\r?\n/).filter(Boolean);
  const out = [];
  for (const line of lines) {
    try {
      out.push(JSON.parse(line));
    } catch {
      // 跳过损坏行
    }
  }
  return out;
}

function csvEscape(val) {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function writeCsv(records) {
  const headers = [
    'id', 'method_version', 'respondent_name', 'submitted_at', 'duration_sec', 'mode',
    'q1_age', 'q2_role', 'q2_role_other', 'q3_phone_habit', 'q3_phone_habit_other', 'q4_wearable',
    ...BUSINESS_KEYS.map((k) => `q5_1_${k}`),
    ...SPECIAL_KEYS.map((k) => `q5_2_${k}`),
    'q6_alloc_I', 'q6_alloc_U', 'q6_alloc_P',
    'w_I', 'w_U', 'w_P',
    'feedback'
  ];
  const rows = [headers.join(',')];
  for (const r of records) {
    const alloc = r.q6_alloc || r.q7_raw || {};
    const line = [
      r.id, r.method_version || 'swing_v1', r.respondent_name || '', r.submitted_at, r.duration_sec, r.mode || 'trial',
      r.q1_age, r.q2_role, r.q2_role_other || '', r.q3_phone_habit, r.q3_phone_habit_other || '',
      Array.isArray(r.q4_wearable) ? r.q4_wearable.join('|') : '',
      ...BUSINESS_KEYS.map((k) => r.q5_1?.[k] ?? ''),
      ...SPECIAL_KEYS.map((k) => r.q5_2?.[k] ?? ''),
      alloc.I ?? '', alloc.U ?? '', alloc.P ?? '',
      r.weights?.I != null ? Number(r.weights.I).toFixed(4) : '',
      r.weights?.U != null ? Number(r.weights.U).toFixed(4) : '',
      r.weights?.P != null ? Number(r.weights.P).toFixed(4) : '',
      r.q7_feedback ?? r.q8_feedback ?? ''
    ].map(csvEscape);
    rows.push(line.join(','));
  }
  fs.writeFileSync(CSV_PATH, '\uFEFF' + rows.join('\r\n'), 'utf8');
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 256 * 1024) {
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
    return sendJson(res, 200, { ok: true, service: 'a5-swing-survey' });
  }

  if (pathname === '/api/responses' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, records: readResponses() });
  }

  if (pathname === '/api/submit' && req.method === 'POST') {
    try {
      const payload = await readBody(req);
      const record = {
        ...payload,
        id: payload.id || `R-${Date.now().toString(36).toUpperCase()}`,
        submitted_at: payload.submitted_at || new Date().toISOString()
      };
      fs.appendFileSync(JSONL_PATH, JSON.stringify(record) + '\n', 'utf8');
      const all = readResponses();
      writeCsv(all);
      return sendJson(res, 201, { ok: true, record, total: all.length });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (pathname.startsWith('/api/responses/') && req.method === 'DELETE') {
    const id = pathname.slice('/api/responses/'.length);
    const all = readResponses();
    const kept = all.filter((r) => r.id !== id);
    fs.writeFileSync(
      JSONL_PATH,
      kept.map((r) => JSON.stringify(r)).join('\n') + (kept.length ? '\n' : ''),
      'utf8'
    );
    writeCsv(kept);
    return sendJson(res, 200, { ok: true, total: kept.length });
  }

  if (pathname === '/api/export.csv' && req.method === 'GET') {
    const all = readResponses();
    writeCsv(all);
    const csv = fs.readFileSync(CSV_PATH, 'utf8');
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="a5-1-swing-survey-responses.csv"'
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
  console.log(`A5-1 外部通知价值摆动赋权预调研工具已启动: http://${HOST}:${PORT}`);
  console.log(`纯被试作答入口（隐藏研究资料与汇总面板）: http://${HOST}:${PORT}/?mode=survey`);
});
