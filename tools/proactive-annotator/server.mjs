import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const root = import.meta.dirname;
const exportDir = path.resolve(process.env.A5_EXPORTS_DIR || path.join(root, 'exports'));
const casesPath = path.resolve(process.env.A5_CASES_PATH || path.join(root, 'data/cases.json'));
const participantsPath = path.join(exportDir, 'participants.json');
const responsesPath = path.join(exportDir, 'responses.jsonl');
const csvPath = path.join(exportDir, 'responses.csv');
const fontsDir = path.join(root, 'assets/fonts');
const scenesDir = path.join(root, 'assets/scenes');
const cardsDir = path.join(root, 'assets/cards');
const publicDir = path.join(root, 'public');
const subScenarios = ['S1-1', 'S1-2', 'S1-3', 'S1-4', 'S1-5', 'S1-6'];
const CONDITIONS = ['H01', 'H02', 'H03', 'L01', 'L02', 'L03'];
const williamsRows = [
  ['H01', 'H02', 'L03', 'H03', 'L02', 'L01'],
  ['H02', 'H03', 'H01', 'L01', 'L03', 'L02'],
  ['H03', 'L01', 'H02', 'L02', 'H01', 'L03'],
  ['L01', 'L02', 'H03', 'L03', 'H02', 'H01'],
  ['L02', 'L03', 'L01', 'H01', 'H03', 'H02'],
  ['L03', 'H01', 'L02', 'H02', 'L01', 'H03']
];
const ratingKeys = [
  'overall_value', 'instrumental_value', 'cognitive_value', 'hedonic_value',
  'intrusion_level', 'timing_appropriateness', 'information_acceptance'
];
const csvColumns = [
  'pid', 'participant_name', 'latin_row', 'case_id', 'sub_scenario_id', 'preset_level', 'timing_level',
  ...ratingKeys, 'duration_ms', 'submitted_at'
];
const contentTypes = new Map(Object.entries({
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff2': 'font/woff2'
}));
const fontFormats = new Map([['.ttf', 'truetype'], ['.otf', 'opentype'], ['.woff2', 'woff2']]);

function readOptional(file, fallback) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

const cases = JSON.parse(fs.readFileSync(casesPath, 'utf8'));
const expectedIds = subScenarios.flatMap(scenario => CONDITIONS.map(condition => `${scenario}-${condition}`));
const cardPaths = new Set(expectedIds.map(id => `/assets/cards/${id}.png`));
if (!Array.isArray(cases) || cases.length !== expectedIds.length) {
  throw new Error('题目文件必须包含六个博物馆环节的全部 36 道题目。');
}
const casesById = new Map(cases.map(item => [item?.id, item]));
if (!expectedIds.every(id => casesById.has(id))) throw new Error('题目文件有缺失或重复的题目编号。');

const caseOrders = williamsRows.map(row => row.map((condition, index) => `${subScenarios[index]}-${condition}`));
// 参与者接口使用不含研究条件的稳定题目编号，重启后仍可继续作答。
const publicIds = new Map(cases.map(({ id }) => [id, createHash('sha256').update(id).digest('hex').slice(0, 16)]));
const casesByPublicId = new Map(cases.map(item => [publicIds.get(item.id), item]));
const participantCases = [...casesByPublicId.keys()].sort().map(id => publicCase(casesByPublicId.get(id)));

function readParticipants() {
  return JSON.parse(readOptional(participantsPath, '[]'));
}

function latestResponses() {
  const records = new Map();
  const lines = readOptional(responsesPath, '').split('\n');
  for (const line of lines) {
    if (!line.trim()) continue;
    const response = JSON.parse(line);
    if (!casesById.has(response.case_id)) continue;
    records.set(JSON.stringify([response.pid, response.case_id]), response);
  }
  return [...records.values()];
}

function writeAtomic(file, contents) {
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, contents);
  fs.renameSync(temporary, file);
}

function csvCell(value) {
  const raw = String(value ?? '');
  return /[",\r\n]/.test(raw) ? `"${raw.replaceAll('"', '""')}"` : raw;
}

function writeCsv(records = latestResponses()) {
  const lines = [csvColumns.join(',')];
  for (const response of records) {
    lines.push(csvColumns.map(key => csvCell(response[key])).join(','));
  }
  writeAtomic(csvPath, `\uFEFF${lines.join('\r\n')}\r\n`);
}

function listFonts() {
  let entries;
  try {
    entries = fs.readdirSync(fontsDir, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  return entries.filter(entry => entry.isFile()).flatMap(({ name }) => {
    const format = fontFormats.get(path.extname(name).toLowerCase());
    if (!format) return [];
    return [{
      family: 'PICO Sans SC', url: `/assets/fonts/${encodeURIComponent(name)}`,
      weight: /bold/i.test(name) ? '700' : '400', format
    }];
  });
}

function publicCase(item) {
  const id = publicIds.get(item.id);
  return {
    id, scene_image: `/assets/case-scenes/${id}`, scene_fallback: item.scene_fallback,
    card_image: `/assets/case-cards/${id}`, card_position: item.card_position, card_title: item.card_title,
    scenario_text: item.scenario_text, card_body: item.card_body
  };
}

function publicParticipant(participant) {
  return {
    pid: participant.pid, name: participant.name,
    case_order: participant.case_order.map(id => publicIds.get(id))
  };
}

function publicResponse(record, caseId) {
  return {
    case_id: caseId, ...Object.fromEntries(ratingKeys.map(key => [key, record[key]])),
    duration_ms: record.duration_ms, submitted_at: record.submitted_at
  };
}

function isMuseumParticipant(participant) {
  return Number.isInteger(participant.latin_row) && Object.hasOwn(caseOrders, participant.latin_row);
}

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readJson(request) {
  const chunks = [];
  let byteLength = 0;
  for await (const chunk of request) {
    byteLength += chunk.length;
    if (byteLength <= 64 * 1024) chunks.push(chunk);
  }
  if (byteLength > 64 * 1024) throw new RequestError(413, '提交内容超过大小限制。');
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  throw new RequestError(400, '请提交有效的 JSON 对象。');
}

function register(body) {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) throw new RequestError(400, '请输入姓名。');
  const participants = readParticipants();
  const existing = participants.find(item => item.pid === body.pid && isMuseumParticipant(item));
  if (existing) return { participant: existing, created: false };

  const last = participants.at(-1);
  const number = last ? Number(last.pid.slice(1)) + 1 : 1;
  // 每组六人依次使用六行，题目始终按参观顺序排列。
  const latinRow = (number - 1) % williamsRows.length;
  const participant = {
    pid: `U${String(number).padStart(3, '0')}`, name, latin_row: latinRow, case_order: caseOrders[latinRow]
  };
  participants.push(participant);
  writeAtomic(participantsPath, `${JSON.stringify(participants, null, 2)}\n`);
  return { participant, created: true };
}

function saveResponse(body) {
  const participant = readParticipants().find(item => item.pid === body.pid && isMuseumParticipant(item));
  if (!participant) throw new RequestError(400, '找不到已登记的参与者。');
  const item = casesById.get(body.case_id) ?? casesByPublicId.get(body.case_id);
  if (!item || !participant.case_order.includes(item.id)) throw new RequestError(400, '找不到分配给该参与者的题目。');
  if (ratingKeys.some(key => !Number.isInteger(body[key]) || body[key] < 1 || body[key] > 5)) {
    throw new RequestError(400, '请为七个问题分别选择 1 至 5 的整数评分。');
  }
  if (body.duration_ms != null && (!Number.isSafeInteger(body.duration_ms) || body.duration_ms < 0)) {
    throw new RequestError(400, '作答时长必须是非负整数。');
  }

  const record = {
    pid: participant.pid, participant_name: participant.name, latin_row: participant.latin_row,
    case_id: item.id, sub_scenario_id: item.sub_scenario_id,
    preset_level: item.preset_level, timing_level: item.timing_level,
    ...Object.fromEntries(ratingKeys.map(key => [key, body[key]])),
    duration_ms: body.duration_ms ?? null,
    submitted_at: new Date().toISOString()
  };
  fs.appendFileSync(responsesPath, `${JSON.stringify(record)}\n`);
  writeCsv();
  return publicResponse(record, body.case_id);
}

function json(response, status, payload) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(payload));
}

function serveStatic(response, pathname) {
  if (pathname.startsWith('/assets/cards/') && !cardPaths.has(pathname)) return false;
  const roots = [['/assets/fonts/', fontsDir], ['/assets/scenes/', scenesDir], ['/assets/cards/', cardsDir]];
  const [prefix, directory] = roots.find(([start]) => pathname.startsWith(start)) ?? ['/', publicDir];
  const segments = (pathname === '/' ? 'index.html' : pathname.slice(prefix.length)).split('/');
  if (segments.some(segment => !segment || /[\\:\0]|[. ]$/.test(segment))) return false;

  const file = path.join(directory, ...segments);
  const type = contentTypes.get(path.extname(file).toLowerCase());
  if (!type) return false;
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile()) return false;
  response.writeHead(200, { 'Content-Type': type, 'Content-Length': stat.size, 'X-Content-Type-Options': 'nosniff' });
  fs.createReadStream(file).on('error', () => response.destroy()).pipe(response);
  return true;
}

async function handle(request, response) {
  const url = new URL(request.url, 'http://localhost');
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    throw new RequestError(400, '请求路径无效。');
  }

  if (request.method === 'GET') {
    const sceneId = /^\/assets\/case-scenes\/([a-f0-9]{16})$/.exec(pathname)?.[1];
    if (sceneId && casesByPublicId.has(sceneId)) {
      if (serveStatic(response, casesByPublicId.get(sceneId).scene_image)) return;
    }
    const cardId = /^\/assets\/case-cards\/([a-f0-9]{16})$/.exec(pathname)?.[1];
    const cardImage = casesByPublicId.get(cardId)?.card_image;
    if (cardPaths.has(cardImage) && serveStatic(response, cardImage)) return;
    if (pathname === '/api/health') return json(response, 200, { ok: true, service: 'proactive-annotator' });
    if (pathname === '/api/bootstrap') {
      const admin = url.searchParams.get('admin') === '1';
      const pid = url.searchParams.get('pid');
      const participant = pid ? readParticipants().find(item => item.pid === pid && isMuseumParticipant(item)) : null;
      const responses = participant ? latestResponses()
        .filter(item => item.pid === pid)
        .map(item => publicResponse(item, admin ? item.case_id : publicIds.get(item.case_id))) : [];
      return json(response, 200, {
        fonts: listFonts(), cases: admin ? cases : participantCases,
        participant: participant ? (admin ? participant : publicParticipant(participant)) : null, responses, admin
      });
    }
    if (pathname === '/api/participants') {
      const counts = new Map();
      for (const { pid } of latestResponses()) counts.set(pid, (counts.get(pid) ?? 0) + 1);
      const participants = readParticipants().filter(isMuseumParticipant)
        .map(item => ({ ...item, response_count: counts.get(item.pid) ?? 0 }));
      return json(response, 200, { participants });
    }
    if (pathname === '/api/export.csv') {
      writeCsv();
      response.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="responses.csv"',
        'Cache-Control': 'no-store'
      });
      return response.end(fs.readFileSync(csvPath));
    }
    if (serveStatic(response, pathname)) return;
  }

  if (request.method === 'POST') {
    if (pathname === '/api/participants/register') {
      const { participant, created } = register(await readJson(request));
      return json(response, created ? 201 : 200, { participant: publicParticipant(participant) });
    }
    if (pathname === '/api/responses') {
      const saved = saveResponse(await readJson(request));
      return json(response, 200, { ok: true, response: saved });
    }
  }
  throw new RequestError(404, '找不到请求的资源。');
}

fs.mkdirSync(exportDir, { recursive: true });
writeCsv();

const port = Number(process.env.PORT || 5189);
const host = process.env.HOST || '127.0.0.1';
const server = http.createServer((request, response) => {
  handle(request, response).catch(error => {
    if (response.headersSent) return response.destroy();
    if (error instanceof RequestError) return json(response, error.status, { error: error.message });
    console.error(error);
    return json(response, 500, { error: '服务器暂时无法完成请求，请稍后重试。' });
  });
});
server.listen(port, host, () => {
  const address = server.address();
  const displayHost = host.includes(':') ? `[${host}]` : host;
  console.log(`主动服务评估已启动 http://${displayHost}:${address.port}`);
});
