import { put, list, get, del } from '@vercel/blob';

const RESPONSE_PREFIX = 'a6-presentation-survey/responses/';
const PARTICIPANT_COUNT = 10;

function participantIdOf(n) {
  return `P${String(n).padStart(2, '0')}`;
}

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  return JSON.parse(raw);
}

function safeKeyPart(v) {
  return String(v || '').replace(/[^a-zA-Z0-9_-]/g, '');
}

function csvEscape(val) {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function buildSummaryCsv(records) {
  const headers = [
    'id', 'survey_version', 'participant_id', 'collection_batch', 'respondent_note',
    'run_mode', 'status', 'state_order', 'shuffle_seed',
    'started_at', 'submitted_at', 'duration_sec',
    'rated_count', 'not_shown_count', 'post_feedback'
  ];
  const rows = [headers.join(',')];
  for (const r of records) {
    const trials = Array.isArray(r.trials) ? r.trials : [];
    const line = [
      r.id,
      r.survey_version || '',
      r.participant_id || '',
      r.collection_batch || '',
      r.respondent_note || '',
      r.run_mode || 'formal',
      r.status || 'completed',
      Array.isArray(r.state_order) ? r.state_order.join('>') : '',
      r.shuffle_seed || '',
      r.started_at || '',
      r.submitted_at || r.updated_at || '',
      r.duration_sec ?? '',
      trials.length,
      trials.filter((t) => t.q1_first_display === 'none').length,
      r.post_feedback || ''
    ].map(csvEscape);
    rows.push(line.join(','));
  }
  return '\uFEFF' + rows.join('\r\n');
}

function buildLongCsv(records) {
  const headers = [
    'id', 'survey_version', 'participant_id', 'collection_batch', 'run_mode', 'status',
    'trial_order', 'block_index', 'state_code', 'state_label', 'motion_type', 'load_level',
    'value_tier', 'value_label', 'item_id', 'orig_id', 'app_label',
    'q1_first_display', 'q1_label', 'q2_exit_mode', 'q2_label', 'q3_retention', 'q3_label',
    'preview_switches', 'response_time_ms', 'presented_at', 'answered_at'
  ];
  const rows = [headers.join(',')];
  for (const r of records) {
    const trials = Array.isArray(r.trials) ? r.trials : [];
    for (const t of trials) {
      const line = [
        r.id,
        r.survey_version || '',
        r.participant_id || '',
        r.collection_batch || '',
        r.run_mode || 'formal',
        r.status || 'completed',
        t.trial_order ?? '',
        t.block_index ?? '',
        t.state_code || '',
        t.state_label || '',
        t.motion_type || '',
        t.load_level || '',
        t.value_tier || '',
        t.value_label || '',
        t.item_id || '',
        t.orig_id || '',
        t.app_label || '',
        t.q1_first_display || '',
        t.q1_label || '',
        t.q2_exit_mode || '',
        t.q2_label || '',
        t.q3_retention || '',
        t.q3_label || '',
        t.preview_switches ?? 0,
        t.response_time_ms ?? '',
        t.presented_at || '',
        t.answered_at || ''
      ].map(csvEscape);
      rows.push(line.join(','));
    }
  }
  return '\uFEFF' + rows.join('\r\n');
}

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
    return JSON.parse(await new Response(res.stream).text());
  } catch {
    return null;
  }
}

async function listResponses() {
  const blobs = await listAllBlobs(RESPONSE_PREFIX);
  const out = await Promise.all(blobs.map((b) => getPrivateJson(b.pathname)));
  return out
    .filter(Boolean)
    .sort((a, b) => String(a.updated_at || a.submitted_at || '').localeCompare(String(b.updated_at || b.submitted_at || '')));
}

export default async function handler(req, res) {
  try {
    const url = new URL(req.url || '/', `https://${req.headers.host || 'localhost'}`);
    const pathname = decodeURIComponent(url.pathname);
    const method = (req.method || 'GET').toUpperCase();

    if (pathname === '/api/health' && method === 'GET') {
      return sendJson(res, 200, { ok: true, service: 'a6-presentation-survey', storage: 'vercel-blob' });
    }

    if (pathname === '/api/responses' && method === 'GET') {
      const records = await listResponses();
      return sendJson(res, 200, { ok: true, records, nextSlot: computeNextSlot(records) });
    }

    if (pathname === '/api/next-slot' && method === 'GET') {
      const records = await listResponses();
      return sendJson(res, 200, { ok: true, nextSlot: computeNextSlot(records) });
    }

    if (pathname === '/api/submit' && method === 'POST') {
      const payload = await readJsonBody(req);
      const now = new Date().toISOString();
      const id = safeKeyPart(payload.id || `A6-${Date.now().toString(36).toUpperCase()}`);
      const record = {
        ...payload,
        id,
        updated_at: now,
        submitted_at: payload.status === 'completed' ? (payload.submitted_at || now) : (payload.submitted_at || '')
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

    if (pathname === '/api/export-long.csv' && method === 'GET') {
      const records = await listResponses();
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Disposition', 'attachment; filename="a6-presentation-trials-long.csv"');
      res.end(buildLongCsv(records));
      return;
    }

    if (pathname === '/api/export-summary.csv' && method === 'GET') {
      const records = await listResponses();
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Disposition', 'attachment; filename="a6-presentation-participants-summary.csv"');
      res.end(buildSummaryCsv(records));
      return;
    }

    if (pathname === '/api/export.json' && method === 'GET') {
      const records = await listResponses();
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Disposition', 'attachment; filename="a6-presentation-responses.json"');
      res.end(JSON.stringify(records, null, 2));
      return;
    }

    return sendJson(res, 404, { ok: false, error: 'Not Found' });
  } catch (err) {
    return sendJson(res, 500, { ok: false, error: err?.message || 'Internal Server Error' });
  }
}
