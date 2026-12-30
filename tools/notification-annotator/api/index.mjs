import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { del, get, list, put } from '@vercel/blob';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const SCENE_LABELS = {
  social_meeting: { name: '多人面对面交流', context: '你正与同事或朋友面对面交流讨论，需要保持礼貌倾听与眼神回应。' },
  restaurant_dining: { name: '餐厅吃饭', context: '你正坐在餐厅餐桌前就餐，手边有餐具和食物，处于相对轻松的日常场景。' },
  museum_visit: { name: '博物馆参观', context: '你正在安静的博物馆展厅内驻足观看展品，周围有其他参观者。' },
  desktop_assembly: { name: '桌面装配产品', context: '你正低头在工作台前专心装配精密零件，双手占满且需要高度视觉专注。' },
  warehouse_checking: { name: '仓库核对货物', context: '你正在仓库货架过道中对照清单核对货物编号与数量，需要持续集中记忆与核对。' },
  corridor_walking: { name: '走廊行走', context: '你正佩戴眼镜沿着室内走廊步行前往下一目标地点，需要留意前方路径与房间门牌。' }
};

const ASSIGN_MODE_KEY = 'config/assign_mode.json';

function resolveDataPath(filename) {
  const candidates = [
    path.join(ROOT_DIR, 'data', filename),
    path.join(process.cwd(), 'data', filename)
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return candidates[0];
}

function loadJsonData(filename, fallback) {
  const p = resolveDataPath(filename);
  if (!fs.existsSync(p)) return fallback;
  return JSON.parse(fs.readFileSync(p, 'utf8'));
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
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  return JSON.parse(raw || '{}');
}

function safeKeyPart(v) {
  return String(v || '').replace(/[^a-zA-Z0-9_.-]/g, '_');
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
  const res = await get(pathname, { access: 'private', useCache: false });
  if (!res || res.statusCode !== 200 || !res.stream) return null;
  const text = await new Response(res.stream).text();
  return JSON.parse(text);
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

async function getAssignMode() {
  try {
    const cfg = await getPrivateJson(ASSIGN_MODE_KEY);
    if (cfg && ['auto', 'A', 'B'].includes(cfg.mode)) return cfg.mode;
  } catch {
    // 默认自动平衡
  }
  return 'auto';
}

async function setAssignMode(mode) {
  const safeMode = ['auto', 'A', 'B'].includes(mode) ? mode : 'auto';
  await put(ASSIGN_MODE_KEY, JSON.stringify({ mode: safeMode, updated_at: new Date().toISOString() }), {
    access: 'private',
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: 'application/json'
  });
  return safeMode;
}

async function getParticipantsWithCounts() {
  const [pBlobs, aBlobs] = await Promise.all([
    listAllBlobs('participants/'),
    listAllBlobs('annotations/')
  ]);
  const doneByPid = {};
  for (const b of aBlobs) {
    const m = b.pathname.match(/^annotations\/([^/]+)\//);
    if (m) doneByPid[m[1]] = (doneByPid[m[1]] || 0) + 1;
  }
  const rawList = await mapLimit(pBlobs, 16, (b) => getPrivateJson(b.pathname));
  return rawList
    .filter(Boolean)
    .sort((a, b) => (a.seq || 0) - (b.seq || 0))
    .map((r) => ({
      ...r,
      annotated_count: doneByPid[r.pid] || 0
    }));
}

function chooseNextGroup(participants, assignMode, nextSeq) {
  if (assignMode === 'A' || assignMode === 'B') return assignMode;
  const stats = {
    A: { full: 0, anns: 0, users: 0 },
    B: { full: 0, anns: 0, users: 0 }
  };
  for (const p of participants) {
    const g = p.group === 'B' ? 'B' : 'A';
    const cnt = Number(p.annotated_count || 0);
    stats[g].users++;
    stats[g].anns += cnt;
    if (cnt >= 30) stats[g].full++;
  }
  if (stats.A.full !== stats.B.full) return stats.A.full < stats.B.full ? 'A' : 'B';
  if (stats.A.anns !== stats.B.anns) return stats.A.anns < stats.B.anns ? 'A' : 'B';
  if (stats.A.users !== stats.B.users) return stats.A.users < stats.B.users ? 'A' : 'B';
  return nextSeq % 2 === 1 ? 'A' : 'B';
}

function findParticipantByName(participants, note) {
  const norm = String(note || '').trim().toLowerCase();
  if (!norm) return null;
  const matches = participants.filter((p) => String(p.note || '').trim().toLowerCase() === norm);
  if (!matches.length) return null;

  const partial = matches
    .filter((p) => p.annotated_count > 0 && p.annotated_count < 35)
    .sort((a, b) => b.annotated_count - a.annotated_count || (b.seq || 0) - (a.seq || 0));
  if (partial.length) return partial[0];

  const untouched = matches
    .filter((p) => p.annotated_count === 0)
    .sort((a, b) => (a.seq || 0) - (b.seq || 0));
  if (untouched.length) return untouched[0];

  const completed = matches.sort((a, b) => (b.seq || 0) - (a.seq || 0));
  return completed[0];
}

async function registerParticipant(requestedPid, note, options = {}) {
  if (requestedPid && /^U\d{3,}$/i.test(requestedPid)) {
    const normPid = requestedPid.toUpperCase();
    const key = `participants/${normPid}.json`;
    const existing = await getPrivateJson(key);
    if (existing) {
      if (note && note !== existing.note) {
        const updated = { ...existing, note };
        await put(key, JSON.stringify(updated), {
          access: 'private',
          addRandomSuffix: false,
          allowOverwrite: true,
          contentType: 'application/json'
        });
        return { participant: updated, resumedByName: false };
      }
      return { participant: existing, resumedByName: false };
    }
    const numPart = Number(normPid.slice(1));
    const rec = {
      pid: normPid,
      seq: numPart,
      group: numPart % 2 === 1 ? 'A' : 'B',
      note: note || '',
      created_at: new Date().toISOString()
    };
    try {
      await put(key, JSON.stringify(rec), {
        access: 'private',
        addRandomSuffix: false,
        allowOverwrite: false,
        contentType: 'application/json'
      });
      return { participant: rec, resumedByName: false };
    } catch {
      const winner = await getPrivateJson(key);
      if (winner) return { participant: winner, resumedByName: false };
    }
  }

  const [participants, assignMode] = await Promise.all([
    getParticipantsWithCounts(),
    getAssignMode()
  ]);

  if (!options.forceNew && note) {
    const matched = findParticipantByName(participants, note);
    if (matched) {
      return { participant: matched, resumedByName: true };
    }
  }

  let maxSeq = 0;
  for (const p of participants) {
    if (Number.isFinite(p.seq)) maxSeq = Math.max(maxSeq, p.seq);
    const m = String(p.pid || '').match(/^U(\d+)$/i);
    if (m) maxSeq = Math.max(maxSeq, Number(m[1]));
  }

  const nextSeq = maxSeq + 1;
  const chosenGroup = ['A', 'B'].includes(options.group)
    ? options.group
    : chooseNextGroup(participants, assignMode, nextSeq);

  for (let attempt = 0; attempt < 40; attempt++) {
    const seq = nextSeq + attempt;
    const pid = `U${String(seq).padStart(3, '0')}`;
    const key = `participants/${pid}.json`;
    const rec = {
      pid,
      seq,
      group: chosenGroup,
      note: note || '',
      created_at: new Date().toISOString()
    };
    try {
      await put(key, JSON.stringify(rec), {
        access: 'private',
        addRandomSuffix: false,
        allowOverwrite: false,
        contentType: 'application/json'
      });
      return { participant: rec, resumedByName: false };
    } catch {
      // 并发冲突时顺延下一个编号
    }
  }
  throw new Error('Failed to allocate participant ID after retries');
}

function csvEscape(val) {
  const s = val == null ? '' : String(val);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function buildCsv(rows) {
  const headers = [
    'pid',
    'group',
    'participant_note',
    'case_id',
    'excel_id',
    'category',
    'top_text',
    'body_text',
    'scene_id',
    'scene_name',
    'importance',
    'urgency',
    'timing_choice',
    'reasons',
    'comment',
    'duration_ms',
    'updated_at'
  ];
  const lines = [headers.join(',')];
  for (const r of rows) {
    lines.push([
      r.pid,
      r.group || '',
      r.participant_note || '',
      r.case_id,
      r.excel_id,
      r.category,
      r.top_text,
      r.body_text,
      r.scene_id,
      r.scene_name,
      r.importance,
      r.urgency,
      r.timing_choice,
      Array.isArray(r.reasons) ? r.reasons.join(' | ') : (r.reasons || ''),
      r.comment || '',
      r.duration_ms ?? '',
      r.updated_at || ''
    ].map(csvEscape).join(','));
  }
  return '\uFEFF' + lines.join('\r\n');
}

export default async function handler(req, res) {
  try {
    const url = new URL(req.url || '/', 'https://localhost');
    const pathname = url.pathname;

    if (req.method === 'GET' && pathname === '/api/config') {
      const cases = loadJsonData('cases.json', []);
      const manifest = loadJsonData('assets-manifest.json', { fonts: [], icons: [], scenes: [] });
      const scenes = (manifest.scenes || []).map((file) => {
        const id = path.basename(file, path.extname(file));
        const meta = SCENE_LABELS[id] || { name: id, context: `当前场景：${id}。` };
        return {
          id,
          file,
          url: `/assets/scenes/${encodeURIComponent(file)}`,
          name: meta.name,
          context: meta.context
        };
      });
      const iconMap = {};
      for (const f of manifest.icons || []) {
        const cleanKey = f.replace(/(\.(png|svg|webp|jpg|jpeg))+$/i, '').toLowerCase();
        iconMap[cleanKey] = `/assets/icons/${encodeURIComponent(f)}`;
      }
      return sendJson(res, 200, {
        cases,
        fonts: manifest.fonts || [],
        iconMap,
        scenes
      });
    }

    if (req.method === 'POST' && pathname === '/api/session/register') {
      const payload = await readJsonBody(req);
      const result = await registerParticipant(
        payload.pid ? String(payload.pid).trim() : '',
        payload.note ? String(payload.note).trim().slice(0, 60) : '',
        {
          forceNew: Boolean(payload.forceNew),
          group: payload.group ? String(payload.group).trim().toUpperCase() : ''
        }
      );
      return sendJson(res, 200, {
        ok: true,
        participant: result.participant,
        resumedByName: result.resumedByName
      });
    }

    if (req.method === 'GET' && pathname === '/api/participants') {
      const [participants, assignMode] = await Promise.all([
        getParticipantsWithCounts(),
        getAssignMode()
      ]);
      return sendJson(res, 200, { participants, assignMode });
    }

    if (req.method === 'POST' && pathname === '/api/participants/delete') {
      const payload = await readJsonBody(req);
      const normPid = String(payload.pid || '').trim().toUpperCase();
      if (!/^U\d{3,}$/.test(normPid)) {
        return sendJson(res, 400, { error: '无效的受试者编号' });
      }
      const annBlobs = await listAllBlobs(`annotations/${normPid}/`);
      if (annBlobs.length > 0 && !payload.deleteAnnotations) {
        return sendJson(res, 400, { error: `该编号已有 ${annBlobs.length} 条作答记录，请确认后删除。` });
      }
      const targets = [`participants/${normPid}.json`];
      if (payload.deleteAnnotations && annBlobs.length > 0) {
        targets.push(...annBlobs.map((b) => b.pathname));
      }
      await del(targets);
      return sendJson(res, 200, { ok: true, deleted: normPid, deletedAnnotations: annBlobs.length });
    }

    if (req.method === 'GET' && pathname === '/api/assign-mode') {
      const mode = await getAssignMode();
      return sendJson(res, 200, { ok: true, mode });
    }

    if (req.method === 'POST' && pathname === '/api/assign-mode') {
      const payload = await readJsonBody(req);
      const mode = await setAssignMode(String(payload.mode || 'auto'));
      return sendJson(res, 200, { ok: true, mode });
    }

    if (req.method === 'GET' && pathname === '/api/annotations') {
      const pid = (url.searchParams.get('pid') || '').trim();
      const prefix = pid ? `annotations/${safeKeyPart(pid)}/` : 'annotations/';
      const blobs = await listAllBlobs(prefix);
      const records = (await mapLimit(blobs, 20, (b) => getPrivateJson(b.pathname))).filter(Boolean);
      return sendJson(res, 200, { records });
    }

    if (req.method === 'POST' && pathname === '/api/annotations') {
      const payload = await readJsonBody(req);
      if (!payload.pid || !payload.case_id || !payload.scene_id) {
        return sendJson(res, 400, { error: 'Missing required fields (pid, case_id, scene_id)' });
      }
      const record = {
        ...payload,
        updated_at: new Date().toISOString()
      };
      const key = `annotations/${safeKeyPart(payload.pid)}/${safeKeyPart(payload.case_id)}__${safeKeyPart(payload.scene_id)}.json`;
      await put(key, JSON.stringify(record), {
        access: 'private',
        addRandomSuffix: false,
        allowOverwrite: true,
        contentType: 'application/json'
      });
      return sendJson(res, 200, { ok: true, record });
    }

    if (req.method === 'GET' && pathname === '/api/export.csv') {
      const blobs = await listAllBlobs('annotations/');
      const rows = (await mapLimit(blobs, 20, (b) => getPrivateJson(b.pathname))).filter(Boolean);
      rows.sort((a, b) => {
        const p = String(a.pid || '').localeCompare(String(b.pid || ''));
        if (p !== 0) return p;
        return String(a.updated_at || '').localeCompare(String(b.updated_at || ''));
      });
      const csvText = buildCsv(rows);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="annotations.csv"');
      res.setHeader('Cache-Control', 'no-store');
      res.end(csvText);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/upload-scene') {
      return sendJson(res, 400, { error: '当前云端版本使用固定场景素材，不支持在线上传覆盖。' });
    }

    return sendJson(res, 404, { error: 'Not Found' });
  } catch (err) {
    console.error('API Error:', err);
    return sendJson(res, 500, { error: err?.message || 'Internal Server Error' });
  }
}
