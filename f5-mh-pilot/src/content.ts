import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';

/** A5 pilot4 MH01 材料与现场位置配置。材料按版本存档，会话创建时把整份材料与位置写进第 1 条事件（快照）。 */
export interface Question { no: string; text: string; answer: number }
export interface QItem { key: string; name: string; text: string; anchors?: string[]; direction?: string }
export interface Content {
  experiment_id: string; material_version: string; source: string;
  route: { id: string; task_id: string; title: string; start: { name: string; detail: string }; target1: { name: string; detail: string; report: string }; target2: { name: string; detail: string; report: string }; path_hint: string };
  condition: { id: string; label: string };
  scenario: { time: string; paragraphs: string[]; requirements: string[]; closing: string };
  practice: { title: string; instruction: string; questions: Question[] };
  bank: { id: string; label: string; questions: Question[] };
  timing: { auto_next_ms: number; no_answer_hint_ms: number; confirm_window_ms: number; tts_lang: string; tts_rate: number };
  candidate_moments: Record<string, string>;
  questionnaire: { title: string; instruction: string; scale: number; anchors: string[]; items: QItem[] };
  interview: { title: string; note: string; outline: { key: string; text: string }[] };
}
export interface Site {
  site_version: string; measured: boolean; note?: string;
  t0_spot: { label: string; description: string };
  flat_entry: { label: string; description: string; distance_before_target_m?: number };
}

export const ROOT = resolve(import.meta.dirname, '..');
export const CONTENT_FILE = join(ROOT, 'content/pilot4mh/mh01.json');
export const ARCHIVE_DIR = join(ROOT, 'content/pilot4mh/archive');
export const SITE_FILE = join(ROOT, 'config/site.json');

/** 按题面算出应有答案：「已有a份，再补b份」= a+b；「原有a份，领走b份」= a−b。 */
export function expectedAnswer(text: string): number | null {
  let m = /已有(\d+)份，再补(\d+)份/.exec(text); if (m) return Number(m[1]) + Number(m[2]);
  m = /原有(\d+)份，领走(\d+)份/.exec(text); if (m) return Number(m[1]) - Number(m[2]);
  return null;
}

export function validateContent(c: Content): string[] {
  const p: string[] = [];
  if (c.experiment_id !== 'A5-MH-pilot4') p.push('experiment_id 必须是 A5-MH-pilot4');
  if (!/^mh-pilot4-\d{4}-\d{2}-\d{2}-r\d+$/.test(c.material_version ?? '')) p.push('material_version 格式应为 mh-pilot4-YYYY-MM-DD-rN');
  for (const k of ['start', 'target1', 'target2'] as const) if (!c.route?.[k]?.name) p.push(`route.${k} 缺少名称`);
  const checkQs = (qs: Question[] | undefined, where: string, min: number) => {
    if (!Array.isArray(qs) || qs.length < min) { p.push(`${where} 至少 ${min} 题`); return; }
    const nos = new Set<string>();
    for (const q of qs) {
      if (!q.no || nos.has(q.no)) p.push(`${where} 题号重复或缺失：${q.no}`); nos.add(q.no);
      if (!q.text || !Number.isInteger(q.answer)) p.push(`${where} ${q.no} 缺少题面或整数答案`);
      const exp = expectedAnswer(q.text); if (exp === null) p.push(`${where} ${q.no} 题面无法核对答案`); else if (exp !== q.answer) p.push(`${where} ${q.no} 答案应为 ${exp}，材料写的是 ${q.answer}`);
    }
  };
  checkQs(c.practice?.questions, '练习', 1); checkQs(c.bank?.questions, '正式题库', 1);
  const t = c.timing;
  if (!t || !Number.isInteger(t.auto_next_ms) || t.auto_next_ms < 0 || t.auto_next_ms > 10000) p.push('timing.auto_next_ms 必须是 0—10000 的整数');
  if (!t || !Number.isInteger(t.no_answer_hint_ms) || t.no_answer_hint_ms < 1000) p.push('timing.no_answer_hint_ms 至少 1000');
  if (!t || !Number.isInteger(t.confirm_window_ms) || t.confirm_window_ms < 1000) p.push('timing.confirm_window_ms 至少 1000');
  if (!t || !(t.tts_rate > 0.3 && t.tts_rate < 3)) p.push('timing.tts_rate 应在 0.3—3 之间');
  const qn = c.questionnaire;
  if (!qn || qn.scale !== 7 || qn.anchors?.length !== 7) p.push('问卷必须是 7 点并有 7 个锚点');
  const keys = new Set<string>();
  for (const i of qn?.items ?? []) { if (!i.key || keys.has(i.key)) p.push(`问卷条目 key 重复：${i.key}`); keys.add(i.key); if (i.anchors && i.anchors.length !== 7) p.push(`问卷条目 ${i.key} 锚点不是 7 个`); }
  if (!qn?.items?.length) p.push('问卷没有条目');
  if (!c.interview?.outline?.length) p.push('访谈提纲为空');
  return p;
}
export function validateSite(s: Site): string[] {
  const p: string[] = [];
  if (!s.site_version) p.push('site_version 不能为空');
  for (const k of ['t0_spot', 'flat_entry'] as const) if (!s[k]?.label || !s[k]?.description) p.push(`${k} 需要 label 和 description`);
  if (s.measured && [s.t0_spot?.description, s.flat_entry?.description].some(d => d?.includes('待现场测量'))) p.push('measured 为 true 时位置描述不应再写「待现场测量」');
  return p;
}

function readJson<T>(file: string): T { return JSON.parse(readFileSync(file, 'utf8')) as T; }
export function hashOf(value: unknown) { return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16); }

export function loadContent(file = process.env.A5_PILOT4_MH_CONTENT ?? CONTENT_FILE): Content {
  const c = readJson<Content>(file); const p = validateContent(c);
  if (p.length) throw new Error(`MH01 材料无效：${p.join('；')}`); return c;
}
export function loadSite(file = process.env.A5_PILOT4_MH_SITE ?? SITE_FILE): Site {
  const s = readJson<Site>(file); const p = validateSite(s);
  if (p.length) throw new Error(`现场位置配置无效：${p.join('；')}`); return s;
}
/** 当前与存档的材料版本（会话可用任一已知版本的快照同步上来）。 */
export function knownVersions(current: Content): Set<string> {
  const v = new Set([current.material_version]);
  if (existsSync(ARCHIVE_DIR)) for (const f of readdirSync(ARCHIVE_DIR)) if (f.endsWith('.json')) v.add(readJson<Content>(join(ARCHIVE_DIR, f)).material_version);
  return v;
}
