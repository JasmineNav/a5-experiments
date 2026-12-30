import { del, get, list, put } from '@vercel/blob';

const RESPONSE_PREFIX = 'stage2-responses/';
const PARTICIPANT_COUNT = 10;

function participantIdOf(n) {
  return `P${String(n).padStart(2, '0')}`;
}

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
    if (size > 2 * 1024 * 1024) throw new Error('Payload too large');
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
      return sendJson(res, 200, { ok: true, service: 'a5-stage2-survey', storage: 'vercel-blob' });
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
      const id = safeKeyPart(payload.id || `S2-${Date.now().toString(36).toUpperCase()}`);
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
      res.setHeader('Content-Disposition', 'attachment; filename="a5-1-stage2-trials-long.csv"');
      res.end(buildLongCsv(records));
      return;
    }

    if (pathname === '/api/export-summary.csv' && method === 'GET') {
      const records = await listResponses();
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Disposition', 'attachment; filename="a5-1-stage2-participants-summary.csv"');
      res.end(buildSummaryCsv(records));
      return;
    }

    if (pathname === '/api/export.json' && method === 'GET') {
      const records = await listResponses();
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Disposition', 'attachment; filename="a5-1-stage2-responses.json"');
      res.end(JSON.stringify(records, null, 2));
      return;
    }

    return sendJson(res, 404, { ok: false, error: 'Not Found' });
  } catch (err) {
    return sendJson(res, 500, { ok: false, error: err?.message || 'Internal Server Error' });
  }
}
