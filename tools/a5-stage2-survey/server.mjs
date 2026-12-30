import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 5192);
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC_DIR = path.join(__dirname, 'public');
const EXPORTS_DIR = process.env.A5_STAGE2_DATA_DIR
  ? path.resolve(process.env.A5_STAGE2_DATA_DIR)
  : path.join(__dirname, 'exports');
const JSONL_PATH = path.join(EXPORTS_DIR, 'responses.jsonl');
const SUMMARY_CSV_PATH = path.join(EXPORTS_DIR, 'responses-summary.csv');
const LONG_CSV_PATH = path.join(EXPORTS_DIR, 'responses-long.csv');

fs.mkdirSync(EXPORTS_DIR, { recursive: true });

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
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

const PARTICIPANT_COUNT = 10;

function participantIdOf(n) {
  return `P${String(n).padStart(2, '0')}`;
}

function readResponses() {
  if (!fs.existsSync(JSONL_PATH)) return [];
  const lines = fs.readFileSync(JSONL_PATH, 'utf8').split(/\r?\n/).filter(Boolean);
  const byId = new Map();
  for (const line of lines) {
    try {
      const rec = JSON.parse(line);
      if (rec && rec.id) byId.set(rec.id, rec);
    } catch {
      // 跳过损坏行
    }
  }
  return Array.from(byId.values()).sort((a, b) =>
    String(a.updated_at || a.submitted_at || '').localeCompare(String(b.updated_at || b.submitted_at || ''))
  );
}

function writeAllResponses(records) {
  const payload = records.map((r) => JSON.stringify(r)).join('\n') + (records.length ? '\n' : '');
  fs.writeFileSync(JSONL_PATH, payload, 'utf8');
  writeCsvs(records);
}

function csvEscape(val) {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function buildSummaryCsv(records) {
  const headers = [
    'id', 'survey_version', 'participant_id', 'respondent_note', 'run_mode', 'status',
    'latin_row', 'group_order', 'shuffle_seed',
    'started_at', 'submitted_at', 'duration_sec', 'rated_count', 'unsure_count', 'cannot_judge_u_count',
    'rest_count', 'post_feedback'
  ];
  const rows = [headers.join(',')];
  for (const r of records) {
    const trials = Array.isArray(r.trials) ? r.trials : [];
    const line = [
      r.id,
      r.survey_version || '',
      r.participant_id || '',
      r.respondent_note || '',
      r.run_mode || 'formal',
      r.status || 'completed',
      r.latin_row ?? '',
      Array.isArray(r.group_order) ? r.group_order.join('>') : '',
      r.shuffle_seed || '',
      r.started_at || '',
      r.submitted_at || r.updated_at || '',
      r.duration_sec ?? '',
      trials.length,
      trials.filter((t) => t.unsure).length,
      trials.filter((t) => t.q3_urgency === 'cannot_judge').length,
      Array.isArray(r.rest_logs) ? r.rest_logs.length : 0,
      r.post_feedback || ''
    ].map(csvEscape);
    rows.push(line.join(','));
  }
  return '\uFEFF' + rows.join('\r\n');
}

function buildLongCsv(records) {
  const headers = [
    'id', 'survey_version', 'participant_id', 'run_mode', 'status', 'latin_row',
    'block_index', 'group_code', 'trial_in_block', 'global_trial_index',
    'case_id', 'orig_id', 'category_key', 'sample_type',
    'q1_first', 'q1_value', 'q2_importance', 'q3_urgency',
    'unsure', 'unsure_targets', 'unsure_note',
    'rt_first_complete_ms', 'response_time_ms', 'presented_at', 'answered_at'
  ];
  const rows = [headers.join(',')];
  for (const r of records) {
    const trials = Array.isArray(r.trials) ? r.trials : [];
    for (const t of trials) {
      const line = [
        r.id,
        r.survey_version || '',
        r.participant_id || '',
        r.run_mode || 'formal',
        r.status || 'completed',
        r.latin_row ?? '',
        t.block_index ?? '',
        t.group_code || '',
        t.trial_in_block ?? '',
        t.global_trial_index ?? '',
        t.case_id || '',
        t.orig_id || '',
        t.category_key || '',
        t.sample_type || '',
        t.q1_first || '',
        t.q1_value || '',
        t.q2_importance ?? '',
        t.q3_urgency ?? '',
        t.unsure ? 1 : 0,
        Array.isArray(t.unsure_targets) ? t.unsure_targets.join('|') : '',
        t.unsure_note || '',
        t.rt_first_complete_ms ?? '',
        t.response_time_ms ?? '',
        t.presented_at || '',
        t.answered_at || ''
      ].map(csvEscape);
      rows.push(line.join(','));
    }
  }
  return '\uFEFF' + rows.join('\r\n');
}

function writeCsvs(records) {
  fs.writeFileSync(SUMMARY_CSV_PATH, buildSummaryCsv(records), 'utf8');
  fs.writeFileSync(LONG_CSV_PATH, buildLongCsv(records), 'utf8');
}

// 组序由前端按材料分组自动推导（偶数组数用 Williams 拉丁方），后端只负责分配下一个未完成的编号
function computeNextSlot(records) {
  const formalCompleted = records.filter(
    (r) => (r.run_mode || 'formal') === 'formal' && r.status === 'completed'
  );
  const taken = new Set(formalCompleted.map((r) => String(r.participant_id || '').toUpperCase()));
  for (let n = 1; n <= PARTICIPANT_COUNT; n += 1) {
    const pid = participantIdOf(n);
    if (!taken.has(pid)) return { participantId: pid, completedFormalCount: formalCompleted.length };
  }
  return {
    participantId: participantIdOf(formalCompleted.length + 1),
    completedFormalCount: formalCompleted.length
  };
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
    return sendJson(res, 200, {
      ok: true,
      service: 'a5-stage2-survey',
      storage: 'local-jsonl'
    });
  }

  if (pathname === '/api/responses' && req.method === 'GET') {
    const records = readResponses();
    return sendJson(res, 200, { ok: true, records, nextSlot: computeNextSlot(records) });
  }

  if (pathname === '/api/next-slot' && req.method === 'GET') {
    const records = readResponses();
    return sendJson(res, 200, { ok: true, nextSlot: computeNextSlot(records) });
  }

  if (pathname === '/api/submit' && req.method === 'POST') {
    try {
      const payload = await readBody(req);
      const now = new Date().toISOString();
      const id = String(payload.id || `S2-${Date.now().toString(36).toUpperCase()}`);
      const record = {
        ...payload,
        id,
        updated_at: now,
        submitted_at: payload.status === 'completed' ? (payload.submitted_at || now) : (payload.submitted_at || '')
      };
      const all = readResponses();
      const idx = all.findIndex((r) => r.id === id);
      if (idx >= 0) all[idx] = record;
      else all.push(record);
      writeAllResponses(all);
      return sendJson(res, 201, { ok: true, record, total: all.length });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (pathname.startsWith('/api/responses/') && req.method === 'DELETE') {
    const id = pathname.slice('/api/responses/'.length);
    const all = readResponses();
    const kept = all.filter((r) => r.id !== id);
    writeAllResponses(kept);
    return sendJson(res, 200, { ok: true, total: kept.length });
  }

  if (pathname === '/api/export-long.csv' && req.method === 'GET') {
    const all = readResponses();
    const csv = buildLongCsv(all);
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Disposition': 'attachment; filename="a5-1-stage2-trials-long.csv"'
    });
    return res.end(csv);
  }

  if (pathname === '/api/export-summary.csv' && req.method === 'GET') {
    const all = readResponses();
    const csv = buildSummaryCsv(all);
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Disposition': 'attachment; filename="a5-1-stage2-participants-summary.csv"'
    });
    return res.end(csv);
  }

  if (pathname === '/api/export.json' && req.method === 'GET') {
    const all = readResponses();
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Disposition': 'attachment; filename="a5-1-stage2-responses.json"'
    });
    return res.end(JSON.stringify(all, null, 2));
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
  console.log(`A5-1 阶段二真实通知价值评价实验系统已启动: http://${HOST}:${PORT}`);
  console.log(`纯被试入口（隐藏研究后台与分组编码）: http://${HOST}:${PORT}/?mode=survey`);
});
