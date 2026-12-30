export const MAX_QUESTIONS = 100;
export const MAX_AUDIO_BYTES = 48 * 1024 * 1024;
const fields = ['id', 'expression', 'answer', 'type', 'audio'];

// 保留引号内的逗号、换行和双引号，支持 UTF-8 BOM、CRLF 与 LF。
function csvRows(text) {
  const rows = [];
  let row = [], value = '', state = 'plain';
  const field = () => { row.push(value); value = ''; state = 'plain'; };
  const line = () => { field(); if (row.some(cell => cell.trim())) rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (state === 'quoted') {
      if (char !== '"') value += char;
      else if (text[i + 1] === '"') { value += '"'; i++; }
      else state = 'closed';
    } else if (char === ',') field();
    else if (char === '\r' || char === '\n') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      line();
    } else if (char === '"' && state === 'plain' && !value) state = 'quoted';
    else if (state === 'closed' || char === '"') throw new Error(`CSV 第 ${rows.length + 1} 条记录的引号格式不正确。`);
    else value += char;
  }
  if (state === 'quoted') throw new Error('CSV 中有未闭合的引号。');
  line();
  return rows;
}

export function audioPath(value) {
  const path = typeof value === 'string' ? value.trim().replaceAll('\\', '/') : '';
  if (!path || /[\u0000-\u001f\u007f:?#]/.test(path) || path.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error('音频必须是本地文件名或相对路径。');
  }
  return path;
}

export function parseBank(source, format) {
  const text = source.replace(/^\uFEFF/, '');
  let questions, bankId = '';
  if (format === 'csv') {
    const [header, ...rows] = csvRows(text);
    const keys = header?.map(key => key.trim()) ?? [];
    if (!fields.every(key => keys.includes(key)) || new Set(keys).size !== keys.length) {
      throw new Error('CSV 表头须包含 id、expression、answer、type、audio，且列名不能重复。');
    }
    questions = rows.map((cells, index) => {
      if (cells.length !== keys.length) throw new Error(`CSV 第 ${index + 2} 条记录的列数不正确。`);
      return Object.fromEntries(keys.map((key, i) => [key, cells[i]]));
    });
  } else if (format === 'json') {
    let value;
    try { value = JSON.parse(text); } catch { throw new Error('题库 JSON 格式不正确。'); }
    questions = Array.isArray(value) ? value : value?.questions;
    if (value?.bank_id !== undefined) bankId = identifier(value.bank_id, '题库编号');
  } else throw new Error('请选择 CSV 或 JSON 题库文件。');
  if (!Array.isArray(questions) || questions.length < 1 || questions.length > MAX_QUESTIONS) {
    throw new Error(`题库须包含 1–${MAX_QUESTIONS} 道题。`);
  }
  const ids = new Set(), types = new Set();
  const validated = questions.map((q, i) => {
    try {
      const id = identifier(q?.id, '题号');
      if (ids.has(id)) throw new Error(`题号 ${id} 重复。`);
      ids.add(id);
      const match = /^(100|[1-9]\d)\s*([+−-])\s*([1-9]\d)$/.exec(String(q.expression ?? '').trim());
      if (!match) throw new Error('表达式须为两位数加减法，减法的被减数也可为 100。');
      const [, left, operator, right] = match;
      const a = Number(left), b = Number(right), add = operator === '+';
      if (add && (a === 100 || a % 10 + b % 10 < 10)) throw new Error('加法须进位，且两个操作数须为两位数。');
      if (!add && a <= b) throw new Error('减法结果须为正。');
      const borrow = a % 10 < b % 10 || Math.floor(a / 10) % 10 < Math.floor(b / 10) % 10;
      const type = add ? 'carry_add' : borrow ? 'borrow_subtract' : 'plain_subtract';
      const label = { carry_add: '进位加法', borrow_subtract: '退位减法', plain_subtract: '不退位减法' }[type];
      if (![type, label].includes(String(q.type ?? '').trim())) throw new Error(`题目类型须为 ${type}（${label}）。`);
      const answer = add ? a + b : a - b;
      if (!/^\d+$/.test(String(q.answer).trim()) || Number(q.answer) !== answer) throw new Error('标准答案与表达式不一致。');
      types.add(type);
      return { id, expression: `${left}${add ? '+' : '-'}${right}`, answer, type, audio: audioPath(q.audio) };
    } catch (error) { throw new Error(`第 ${i + 1} 题：${error.message}`); }
  });
  if (types.has('carry_add') && (!types.has('borrow_subtract') || types.has('plain_subtract') || validated.some(q => q.expression.startsWith('100-')))) {
    throw new Error('加减混合题库须同时包含两位数进位加法和两位数退位减法。');
  }
  return { bankId, questions: validated };
}

export function identifier(value, label) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 64 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new Error(`${label}须为 1–64 个字符。`);
  }
  return value.trim();
}

export function matchAudio(questions, files) {
  const paths = new Map(), names = new Map();
  for (const file of files) {
    const path = audioPath(file.webkitRelativePath || file.name);
    if (!paths.has(path)) paths.set(path, []);
    paths.get(path).push(file);
    if (!names.has(file.name)) names.set(file.name, []);
    names.get(file.name).push(file);
  }
  const used = new Set();
  return new Map([...new Set(questions.map(q => q.audio))].map(path => {
    const candidates = paths.get(path) ?? names.get(path.split('/').at(-1));
    if (!candidates?.length) throw new Error(`缺少音频：${path}`);
    if (candidates.length !== 1) throw new Error(`有多个音频对应 ${path}，请使用唯一文件名。`);
    if (used.has(candidates[0])) throw new Error(`不同音频路径指向同一个文件：${path}，请使用唯一文件名。`);
    used.add(candidates[0]);
    return [path, candidates[0]];
  }));
}

// 内置 WAV 是标准 16 位 PCM；系统媒体解码器不可用时可直接读取采样。
export function decodePcmWave(context, bytes) {
  const data = new DataView(bytes);
  if (data.byteLength < 12 || data.getUint32(0) !== 0x52494646 || data.getUint32(8) !== 0x57415645) throw new Error('不是 WAV');
  let format, samples;
  for (let pos = 12; pos + 8 <= data.byteLength;) {
    const type = data.getUint32(pos);
    const length = data.getUint32(pos + 4, true);
    const start = pos + 8;
    if (start + length > data.byteLength) throw new Error('WAV 数据不完整');
    if (type === 0x666d7420 && length >= 16) {
      const encoding = data.getUint16(start, true);
      const channels = data.getUint16(start + 2, true);
      const rate = data.getUint32(start + 4, true);
      const frameSize = data.getUint16(start + 12, true);
      const bits = data.getUint16(start + 14, true);
      if (encoding !== 1 || bits !== 16 || ![1, 2].includes(channels) || frameSize !== channels * 2 || rate < 8000 || rate > 96000) throw new Error('非 16 位 PCM WAV');
      format = { channels, rate, frameSize };
    } else if (type === 0x64617461) samples = { start, length };
    pos = start + length + length % 2;
  }
  if (!format || !samples || !samples.length || samples.length % format.frameSize) throw new Error('WAV 采样数据不完整');
  const { channels, rate, frameSize } = format;
  const frames = samples.length / frameSize;
  if (frames / rate > 20) throw new Error('音频超过 20 秒');
  const buffer = context.createBuffer(channels, frames, rate);
  for (let channel = 0; channel < channels; channel++) {
    const output = buffer.getChannelData(channel);
    for (let frame = 0; frame < frames; frame++) output[frame] = data.getInt16(samples.start + frame * frameSize + channel * 2, true) / 32768;
  }
  return buffer;
}
