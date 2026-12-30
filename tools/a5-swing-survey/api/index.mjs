import { del, get, list, put } from '@vercel/blob';

const BUSINESS_KEYS = [
  'schedule', 'system', 'work', 'chat', 'call', 'travel', 'life', 'culture'
];

const SPECIAL_KEYS = ['vip_contact', 'subscribed', 'promo'];
const RESPONSE_PREFIX = 'responses/';

function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 256 * 1024) throw new Error('Payload too large');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

function safeKeyPart(v) {
  return String(v || '').replace(/[^a-zA-Z0-9_.-]/g, '_');
}

function csvEscape(val) {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function buildCsv(records) {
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
  return '\uFEFF' + rows.join('\r\n');
}

async function listAllBlobs(prefix) {
  const all = [];
  let cursor;
  do {
    const page = await list({ prefix, cursor, limit: 1000 });
    all.push(...(page.blobs || []));
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return all;
}

async function getPrivateJson(pathname) {
  try {
    const res = await get(pathname, { access: 'private', useCache: false });
    if (!res || res.statusCode !== 200 || !res.stream) return null;
    const text = await new Response(res.stream).text();
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const cur = idx++;
      results[cur] = await fn(items[cur], cur);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length || 1) }, worker);
  await Promise.all(workers);
  return results;
}

async function listResponses() {
  const blobs = await listAllBlobs(RESPONSE_PREFIX);
  const raw = await mapLimit(blobs, 16, (b) => getPrivateJson(b.pathname));
  return raw
    .filter(Boolean)
    .sort((a, b) => String(a.submitted_at || '').localeCompare(String(b.submitted_at || '')));
}

export default async function handler(req, res) {
  try {
    const url = new URL(req.url || '/', `https://${req.headers.host || 'localhost'}`);
    const pathname = decodeURIComponent(url.pathname);
    const method = (req.method || 'GET').toUpperCase();

    if (pathname === '/api/health' && method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        service: 'a5-swing-survey',
        storage: 'vercel-blob'
      });
    }

    if (pathname === '/api/responses' && method === 'GET') {
      const records = await listResponses();
      return sendJson(res, 200, { ok: true, records });
    }

    if (pathname === '/api/submit' && method === 'POST') {
      const payload = await readJsonBody(req);
      const id = safeKeyPart(
        payload.id || `R-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`
      );
      const record = {
        ...payload,
        id,
        submitted_at: payload.submitted_at || new Date().toISOString()
      };
      await put(`${RESPONSE_PREFIX}${id}.json`, JSON.stringify(record), {
        access: 'private',
        addRandomSuffix: false,
        allowOverwrite: true,
        contentType: 'application/json; charset=utf-8'
      });
      return sendJson(res, 201, { ok: true, record });
    }

    if (pathname.startsWith('/api/responses/') && method === 'DELETE') {
      const id = safeKeyPart(pathname.slice('/api/responses/'.length));
      if (!id) return sendJson(res, 400, { ok: false, error: 'Missing id' });
      await del(`${RESPONSE_PREFIX}${id}.json`);
      return sendJson(res, 200, { ok: true, deleted: id });
    }

    if (pathname === '/api/export.csv' && method === 'GET') {
      const records = await listResponses();
      const csv = buildCsv(records);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Disposition', 'attachment; filename="a5-1-swing-survey-responses.csv"');
      res.end(csv);
      return;
    }

    return sendJson(res, 404, { ok: false, error: 'Not Found' });
  } catch (err) {
    return sendJson(res, 500, { ok: false, error: err?.message || 'Internal Server Error' });
  }
}
