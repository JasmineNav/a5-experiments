import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 5188);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const ASSETS_DIR = path.join(__dirname, 'assets');
const FONTS_DIR = path.join(ASSETS_DIR, 'fonts');
const ICONS_DIR = path.join(ASSETS_DIR, 'icons');
const SCENES_DIR = path.join(ASSETS_DIR, 'scenes');
const CASES_PATH = path.join(__dirname, 'data', 'cases.json');
const EXPORTS_DIR = path.join(__dirname, 'exports');
const PARTICIPANTS_PATH = path.join(EXPORTS_DIR, 'participants.json');
const JSONL_PATH = path.join(EXPORTS_DIR, 'annotations.jsonl');
const CSV_PATH = path.join(EXPORTS_DIR, 'annotations.csv');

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
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.csv': 'text/csv; charset=utf-8'
};

const SCENE_LABELS = {
  social_meeting: { name: '多人面对面交流', context: '你正与同事或朋友面对面交流讨论，需要保持礼貌倾听与眼神回应。' },
  restaurant_dining: { name: '餐厅吃饭', context: '你正坐在餐厅餐桌前就餐，手边有餐具和食物，处于相对轻松的日常场景。' },
  museum_visit: { name: '博物馆参观', context: '你正在安静的博物馆展厅内驻足观看展品，周围有其他参观者。' },
  desktop_assembly: { name: '桌面装配产品', context: '你正低头在工作台前专心装配精密零件，双手占满且需要高度视觉专注。' },
  warehouse_checking: { name: '仓库核对货物', context: '你正在仓库货架过道中对照清单核对货物编号与数量，需要持续集中记忆与核对。' },
  corridor_walking: { name: '走廊行走', context: '你正佩戴眼镜沿着室内走廊步行前往下一目标地点，需要留意前方路径与房间门牌。' }
};

fs.mkdirSync(EXPORTS_DIR, { recursive: true });
fs.mkdirSync(SCENES_DIR, { recursive: true });
fs.mkdirSync(ICONS_DIR, { recursive: true });
fs.mkdirSync(FONTS_DIR, { recursive: true });

function loadCases() {
  if (!fs.existsSync(CASES_PATH)) return [];
  return JSON.parse(fs.readFileSync(CASES_PATH, 'utf8'));
}

function listDirFiles(dir, exts) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => exts.includes(path.extname(f).toLowerCase()))
    .sort();
}

function loadParticipants() {
  if (!fs.existsSync(PARTICIPANTS_PATH)) {
    return { nextNum: 1, records: {} };
  }
  try {
    const data = JSON.parse(fs.readFileSync(PARTICIPANTS_PATH, 'utf8'));
    return {
      nextNum: Number(data.nextNum || 1),
      records: data.records || {}
    };
  } catch {
    return { nextNum: 1, records: {} };
  }
}

function saveParticipants(store) {
  fs.writeFileSync(PARTICIPANTS_PATH, JSON.stringify(store, null, 2), 'utf8');
}

const ASSIGN_MODE_PATH = path.join(EXPORTS_DIR, 'assign_mode.json');

function getAssignMode() {
  try {
    if (fs.existsSync(ASSIGN_MODE_PATH)) {
      const d = JSON.parse(fs.readFileSync(ASSIGN_MODE_PATH, 'utf8'));
      if (['auto', 'A', 'B'].includes(d.mode)) return d.mode;
    }
  } catch {
    // 默认自动平衡
  }
  return 'auto';
}

function setAssignMode(mode) {
  const safeMode = ['auto', 'A', 'B'].includes(mode) ? mode : 'auto';
  fs.writeFileSync(ASSIGN_MODE_PATH, JSON.stringify({ mode: safeMode, updated_at: new Date().toISOString() }, null, 2), 'utf8');
  return safeMode;
}

function registerParticipant(requestedPid, note, options = {}) {
  const store = loadParticipants();
  if (requestedPid && /^U\d{3,}$/i.test(requestedPid)) {
    const normPid = requestedPid.toUpperCase();
    if (store.records[normPid]) {
      if (note && note !== store.records[normPid].note) {
        store.records[normPid].note = note;
        saveParticipants(store);
      }
      return { participant: store.records[normPid], resumedByName: false };
    }
    const numPart = Number(normPid.slice(1));
    const group = numPart % 2 === 1 ? 'A' : 'B';
    const rec = {
      pid: normPid,
      seq: numPart,
      group,
      note: note || '',
      created_at: new Date().toISOString()
    };
    store.records[normPid] = rec;
    if (numPart >= store.nextNum) store.nextNum = numPart + 1;
    saveParticipants(store);
    return { participant: rec, resumedByName: false };
  }

  const allAnns = readAllAnnotations();
  const doneByPid = {};
  for (const a of allAnns) doneByPid[a.pid] = (doneByPid[a.pid] || 0) + 1;
  const list = Object.values(store.records).map((r) => ({ ...r, annotated_count: doneByPid[r.pid] || 0 }));

  if (!options.forceNew && note) {
    const norm = note.trim().toLowerCase();
    const matches = list.filter((p) => String(p.note || '').trim().toLowerCase() === norm);
    if (matches.length) {
      const partial = matches.filter((p) => p.annotated_count > 0 && p.annotated_count < 35).sort((a, b) => b.annotated_count - a.annotated_count || (b.seq || 0) - (a.seq || 0));
      const untouched = matches.filter((p) => p.annotated_count === 0).sort((a, b) => (a.seq || 0) - (b.seq || 0));
      const chosen = partial[0] || untouched[0] || matches.sort((a, b) => (b.seq || 0) - (a.seq || 0))[0];
      return { participant: chosen, resumedByName: true };
    }
  }

  let seq = store.nextNum;
  let pid = `U${String(seq).padStart(3, '0')}`;
  while (store.records[pid]) {
    seq++;
    pid = `U${String(seq).padStart(3, '0')}`;
  }
  const mode = getAssignMode();
  let group = ['A', 'B'].includes(options.group) ? options.group : (mode === 'A' || mode === 'B' ? mode : '');
  if (!group) {
    const stats = { A: { full: 0, anns: 0, users: 0 }, B: { full: 0, anns: 0, users: 0 } };
    for (const p of list) {
      const g = p.group === 'B' ? 'B' : 'A';
      stats[g].users++;
      stats[g].anns += p.annotated_count;
      if (p.annotated_count >= 30) stats[g].full++;
    }
    if (stats.A.full !== stats.B.full) group = stats.A.full < stats.B.full ? 'A' : 'B';
    else if (stats.A.anns !== stats.B.anns) group = stats.A.anns < stats.B.anns ? 'A' : 'B';
    else if (stats.A.users !== stats.B.users) group = stats.A.users < stats.B.users ? 'A' : 'B';
    else group = seq % 2 === 1 ? 'A' : 'B';
  }
  const rec = {
    pid,
    seq,
    group,
    note: note || '',
    created_at: new Date().toISOString()
  };
  store.nextNum = seq + 1;
  store.records[pid] = rec;
  saveParticipants(store);
  return { participant: rec, resumedByName: false };
}

function readAllAnnotations() {
  if (!fs.existsSync(JSONL_PATH)) return [];
  const lines = fs.readFileSync(JSONL_PATH, 'utf8').split(/\r?\n/).filter(Boolean);
  const map = new Map();
  for (const line of lines) {
    try {
      const rec = JSON.parse(line);
      const key = `${rec.pid}::${rec.case_id}::${rec.scene_id}`;
      map.set(key, rec);
    } catch {
      // ignore malformed lines
    }
  }
  return [...map.values()];
}

function csvEscape(val) {
  const s = val == null ? '' : String(val);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function rebuildCsv() {
  const rows = readAllAnnotations();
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
  fs.writeFileSync(CSV_PATH, '\uFEFF' + lines.join('\r\n'), 'utf8');
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function serveFile(res, filePath) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-store'
  });
  fs.createReadStream(filePath).pipe(res);
}

function readJsonBody(req, maxBytes = 20 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function safeSubpath(baseDir, reqPath) {
  const rel = decodeURIComponent(reqPath).replace(/^\/+/, '');
  const resolved = path.resolve(baseDir, rel);
  if (!resolved.startsWith(path.resolve(baseDir) + path.sep) && resolved !== path.resolve(baseDir)) {
    return null;
  }
  return resolved;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  const pathname = url.pathname;

  if (req.method === 'GET' && pathname === '/') {
    return serveFile(res, path.join(PUBLIC_DIR, 'index.html'));
  }

  if (req.method === 'GET' && pathname === '/api/config') {
    const cases = loadCases();
    const fonts = listDirFiles(FONTS_DIR, ['.ttf', '.otf', '.woff', '.woff2']);
    const icons = listDirFiles(ICONS_DIR, ['.png', '.svg', '.webp', '.jpg', '.jpeg']);
    const sceneFiles = listDirFiles(SCENES_DIR, ['.png', '.jpg', '.jpeg', '.webp']);
    const scenes = sceneFiles.map((file) => {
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
    for (const f of icons) {
      const cleanKey = f.replace(/(\.(png|svg|webp|jpg|jpeg))+$/i, '').toLowerCase();
      iconMap[cleanKey] = `/assets/icons/${encodeURIComponent(f)}`;
    }
    return sendJson(res, 200, { cases, fonts, iconMap, scenes });
  }

  if (req.method === 'POST' && pathname === '/api/session/register') {
    try {
      const payload = await readJsonBody(req, 64 * 1024);
      const resData = registerParticipant(
        payload.pid ? String(payload.pid).trim() : '',
        payload.note ? String(payload.note).trim().slice(0, 60) : '',
        {
          forceNew: Boolean(payload.forceNew),
          group: payload.group ? String(payload.group).trim().toUpperCase() : ''
        }
      );
      return sendJson(res, 200, { ok: true, participant: resData.participant, resumedByName: resData.resumedByName });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === 'GET' && pathname === '/api/participants') {
    const store = loadParticipants();
    const allAnns = readAllAnnotations();
    const doneByPid = {};
    for (const a of allAnns) {
      doneByPid[a.pid] = (doneByPid[a.pid] || 0) + 1;
    }
    const list = Object.values(store.records).map((r) => ({
      ...r,
      annotated_count: doneByPid[r.pid] || 0
    }));
    return sendJson(res, 200, { participants: list, assignMode: getAssignMode() });
  }

  if (req.method === 'POST' && pathname === '/api/participants/delete') {
    try {
      const payload = await readJsonBody(req, 64 * 1024);
      const normPid = String(payload.pid || '').trim().toUpperCase();
      if (!/^U\d{3,}$/.test(normPid)) return sendJson(res, 400, { error: '无效的受试者编号' });
      const allAnns = readAllAnnotations();
      const pidCount = allAnns.filter((r) => r.pid === normPid).length;
      if (pidCount > 0 && !payload.deleteAnnotations) {
        return sendJson(res, 400, { error: `该编号已有 ${pidCount} 条作答记录，请确认后删除。` });
      }
      const store = loadParticipants();
      delete store.records[normPid];
      saveParticipants(store);
      if (payload.deleteAnnotations && pidCount > 0 && fs.existsSync(JSONL_PATH)) {
        const kept = allAnns.filter((r) => r.pid !== normPid);
        fs.writeFileSync(JSONL_PATH, kept.map((r) => JSON.stringify(r)).join('\n') + (kept.length ? '\n' : ''), 'utf8');
        rebuildCsv();
      }
      return sendJson(res, 200, { ok: true, deleted: normPid, deletedAnnotations: pidCount });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === 'GET' && pathname === '/api/assign-mode') {
    return sendJson(res, 200, { ok: true, mode: getAssignMode() });
  }

  if (req.method === 'POST' && pathname === '/api/assign-mode') {
    try {
      const payload = await readJsonBody(req, 64 * 1024);
      return sendJson(res, 200, { ok: true, mode: setAssignMode(String(payload.mode || 'auto')) });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === 'GET' && pathname === '/api/annotations') {
    const pid = (url.searchParams.get('pid') || '').trim();
    const all = readAllAnnotations();
    const filtered = pid ? all.filter((r) => r.pid === pid) : all;
    return sendJson(res, 200, { records: filtered });
  }

  if (req.method === 'POST' && pathname === '/api/annotations') {
    try {
      const payload = await readJsonBody(req, 1024 * 1024);
      if (!payload.pid || !payload.case_id || !payload.scene_id) {
        return sendJson(res, 400, { error: 'Missing required fields (pid, case_id, scene_id)' });
      }
      const record = {
        ...payload,
        updated_at: new Date().toISOString()
      };
      fs.appendFileSync(JSONL_PATH, JSON.stringify(record) + '\n', 'utf8');
      rebuildCsv();
      return sendJson(res, 200, { ok: true, record });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === 'POST' && pathname === '/api/upload-scene') {
    try {
      const payload = await readJsonBody(req);
      const rawName = String(payload.filename || 'custom_scene.png').replace(/[^a-zA-Z0-9_\u4e00-\u9fa5.-]/g, '_');
      const ext = path.extname(rawName).toLowerCase();
      if (!['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) {
        return sendJson(res, 400, { error: 'Only .png, .jpg, .jpeg, .webp files are supported' });
      }
      const base64Match = String(payload.dataUrl || '').match(/^data:image\/[a-zA-Z+]+;base64,(.+)$/);
      if (!base64Match) {
        return sendJson(res, 400, { error: 'Invalid image data URL' });
      }
      const targetPath = safeSubpath(SCENES_DIR, rawName);
      if (!targetPath) return sendJson(res, 400, { error: 'Invalid filename' });
      fs.writeFileSync(targetPath, Buffer.from(base64Match[1], 'base64'));
      return sendJson(res, 200, { ok: true, file: rawName });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === 'GET' && pathname === '/api/export.csv') {
    if (!fs.existsSync(CSV_PATH)) rebuildCsv();
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="a5_notification_annotations.csv"'
    });
    return fs.createReadStream(CSV_PATH).pipe(res);
  }

  if (req.method === 'GET' && pathname === '/raw-image') {
    const idx = Number(url.searchParams.get('index'));
    const cases = loadCases();
    const item = Number.isInteger(idx) && idx >= 0 && idx < cases.length ? cases[idx] : null;
    if (!item || !item.raw_image) {
      res.writeHead(404);
      return res.end('Not Found');
    }
    return serveFile(res, item.raw_image);
  }

  if (req.method === 'GET' && pathname.startsWith('/assets/')) {
    const resolved = safeSubpath(ASSETS_DIR, pathname.slice('/assets/'.length));
    if (!resolved) {
      res.writeHead(403);
      return res.end('Forbidden');
    }
    return serveFile(res, resolved);
  }

  res.writeHead(404);
  res.end('Not Found');
});

server.listen(PORT, HOST, () => {
  console.log(`Notification annotator running at http://127.0.0.1:${PORT}`);
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const info of list || []) {
      if (info.family === 'IPv4' && !info.internal) {
        console.log(`LAN access URL: http://${info.address}:${PORT}`);
      }
    }
  }
});
