import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve, basename, dirname } from 'node:path';
import { clipId, parseCondition } from '../../public/mh1118/core.js';

/**
 * A5 MH pilot 材料、现场位置与预生成音频清单。会话创建时把材料、位置与音频清单摘要写进第 1 条事件（快照）。
 * 11.18 材料（mh-pilot-2026-11-18-r1）：3 个任务，所有人做 MH01—MH03。
 * 11.19 材料（mh-pilot-2026-11-19-r1，当前默认）：6 个任务 + task_groups，P01—P03 做 MH01—MH03，P04—P06 做 MH04—MH06；
 *   MH04—MH06 的理解题第2题集中在 content/mh1119/comprehension-q2-mh04-mh06.json（q2_file），加载时并入材料。
 */
export interface Question { no: string; text: string; answer: number }
export interface Option { key: string; text: string }
export interface Q2 { question: string; options: Option[]; correct: string; origin: string }
export interface Message { id: string; text: string; basis: string; q2?: Q2; unused?: string }
export interface Task {
  id: string; title: string; route: { start: string; target1: string; target2: string };
  scenario: string[]; requirements: string[]; closing: string; bank: Question[]; messages: { N: Message; A: Message };
}
export interface Content {
  experiment_id: string; material_version: string; source: string;
  intro: { title: string; paragraphs: string[] };
  practice: { title: string; instruction: string; questions: Question[] };
  tasks: Task[];
  /** 11.19 起：任务组（被试 → 本组 3 个任务，顺序固定）。没有时（11.18）所有人做全部任务。 */
  task_groups?: Record<'N' | 'A', { participants: string[]; tasks: string[] }>;
  /** 11.19 起：设计说明（组别与路线、题目绑定，只做组内比较）。 */
  design?: { comparison_scope: string; note: string };
  /** 11.19 起：理解题第2题集中文件（相对材料文件所在目录）；加载时并入，并记 q2_version。 */
  q2_file?: string; q2_version?: string;
  timing: { gap_after_clip_end_ms: number; no_answer_hint_ms: number; confirm_window_ms: number; tts_lang: string; tts_rate: number; t0_question_no: string; max_trigger_lag_ms: number };
  presentation: { display_mode: 'tone_timed_confirmable'; duration_ms: number; participant_action: 'none'; note: string };
  timings: Record<'T0' | 'T1' | 'T2', string>;
  latin_square: Record<string, string[]>;
  message_type_labels: Record<'N' | 'A', string>;
  questionnaire: {
    comprehension: { title: string; instruction: string; q1: { question: string; options: Option[]; skip_interference_on: string } };
    interference: { title: string; review_hint: string; anchors: string[]; sections: { title: string; items: { key: string; text: string }[] }[]; variants: { proactive: { replace: Record<string, { key: string; text: string }> } } };
    workload: { title: string; anchors: string[]; items: { key: string; text: string }[] };
    rules: string;
  };
  interview: { note: string; sections: { title: string; only?: string; items: string[] }[] };
}
export interface SitePoint { label: string; description: string; distance_before_target_m?: number }
export interface Site { site_version: string; measured: boolean; note?: string; tasks: Record<string, { flat_entry: SitePoint; t2_point: SitePoint }> }
export interface Clip { id: string; file: string; text: string; sha256?: string }
export interface AudioManifest { material_version: string; voice?: string; generator?: string; format?: string; clips: Clip[] }
/** 服务端核对后的音频清单：只把文字一致、文件存在、校验和相符的片段交给平板；其余题目退回平板语音合成。 */
export interface AudioInfo { material_version: string; dir: string; manifest_found: boolean; voice: string | null; generator: string | null;
  clips: Record<string, { file: string; sha256: string; bytes: number }>; problems: string[]; expected: number }

export const ROOT = resolve(import.meta.dirname, '../..');
/** 当前默认材料与位置（11.19）。11.18 的文件原样保留，测试与旧会话复核用。 */
export const CONTENT_FILE = join(ROOT, 'content/mh1119/mh-pilot-1119.json');
export const SITE_FILE = join(ROOT, 'config/site-1119.json');
export const CONTENT_FILE_1118 = join(ROOT, 'content/mh1118/mh-pilot-1118.json');
export const SITE_FILE_1118 = join(ROOT, 'config/site-1118.json');
export const AUDIO_ROOT = join(ROOT, 'audio');

/** 按题面算出应有答案：「原来有a…，再增加b…」= a+b；「原来有a…，领走了/发出去了/取走了/发出了/用掉了 b…」= a−b。 */
export function expectedAnswer(text: string): number | null {
  const m = /原来有(\d+)[^，]*，(再增加|领走了|发出去了|取走了|发出了|用掉了)(\d+)/.exec(text);
  if (!m) return null;
  return m[2] === '再增加' ? Number(m[1]) + Number(m[3]) : Number(m[1]) - Number(m[3]);
}
/** 是否含一次进位或退位（只记录，不作为校验条件：文档原题有一部分不进位，按 ChRonic 11-18 决定原样保留）。 */
export function hasCarry(text: string): boolean | null {
  const m = /原来有(\d+)[^，]*，(再增加|领走了|发出去了|取走了|发出了|用掉了)(\d+)/.exec(text); if (!m) return null;
  const a = Number(m[1]) % 10, b = Number(m[3]) % 10; return m[2] === '再增加' ? a + b >= 10 : a < b;
}

export function validateContent(c: Content): string[] {
  const p: string[] = [];
  if (c.experiment_id !== 'A5-MH-1118') p.push('experiment_id 必须是 A5-MH-1118');
  if (!/^mh-pilot-\d{4}-\d{2}-\d{2}-r\d+$/.test(c.material_version ?? '')) p.push('material_version 格式应为 mh-pilot-YYYY-MM-DD-rN');
  const checkQs = (qs: Question[] | undefined, where: string, exact?: number) => {
    if (!Array.isArray(qs) || !qs.length || (exact && qs.length !== exact)) { p.push(`${where} 题数应为 ${exact ?? '至少 1'}`); return; }
    const nos = new Set<string>();
    qs.forEach((q, i) => {
      if (!/^\d{2}$/.test(q.no) || nos.has(q.no) || Number(q.no) !== i + 1) p.push(`${where} 题号应为连续两位数：${q.no}`); nos.add(q.no);
      if (!q.text || !Number.isInteger(q.answer)) p.push(`${where} ${q.no} 缺少题面或整数答案`);
      const exp = expectedAnswer(q.text); if (exp === null) p.push(`${where} ${q.no} 题面无法核对答案`); else if (exp !== q.answer) p.push(`${where} ${q.no} 答案应为 ${exp}，材料写的是 ${q.answer}`);
    });
  };
  checkQs(c.practice?.questions, '练习');
  const grouped = !!c.task_groups;
  const ORDER = grouped ? 'MH01,MH02,MH03,MH04,MH05,MH06' : 'MH01,MH02,MH03';
  if (!Array.isArray(c.tasks) || c.tasks.map(t => t.id).join() !== ORDER) p.push(`任务必须依次为 ${ORDER.replaceAll(',', '、')}`);
  // 每个任务实际会发的信息类型：11.18 两类都发；11.19 按任务组（通知组只发 N，主动服务组只发 A）
  const usedTypes = (id: string): ('N' | 'A')[] => (grouped ? (['N', 'A'] as const).filter(k => c.task_groups![k]?.tasks.includes(id)) : ['N', 'A']);
  if (grouped) {
    const g = c.task_groups!;
    if (Object.keys(g).sort().join() !== 'A,N') p.push('task_groups 只能有 N、A 两组');
    if (g.N?.participants?.join() !== 'P01,P02,P03' || g.N?.tasks?.join() !== 'MH01,MH02,MH03') p.push('通知组应为 P01—P03、MH01→MH03');
    if (g.A?.participants?.join() !== 'P04,P05,P06' || g.A?.tasks?.join() !== 'MH04,MH05,MH06') p.push('主动服务组应为 P04—P06、MH04→MH06');
    if (c.design?.comparison_scope !== 'within_group_only' || !c.design.note) p.push('11.19 材料应注明 design.comparison_scope = within_group_only（组别与路线绑定，只做组内比较）');
    if (!c.q2_version) p.push('11.19 材料应由 loadContent 并入理解题第2题文件（缺 q2_version）');
  }
  const ids = new Set<string>();
  for (const t of c.tasks ?? []) {
    checkQs(t.bank, `${t.id} 题库`, 30);
    if (!t.route?.start || !t.route.target1 || !t.route.target2) p.push(`${t.id} 路线缺少起点或目标`);
    if (t.requirements?.length !== 3 || !t.requirements[2].includes('逐题')) p.push(`${t.id} 任务要求应为 3 条，第 3 条用「逐题」`);
    if (!t.scenario?.length) p.push(`${t.id} 缺少情景`);
    if (grouped && usedTypes(t.id).length !== 1) p.push(`${t.id} 应只属于一个任务组`);
    for (const type of ['N', 'A'] as const) {
      const m = t.messages?.[type];
      if (!m?.id || !new RegExp(`^MH-${type}0${t.id.slice(-1)}$`).test(m.id) || ids.has(m.id)) p.push(`${t.id} ${type} 信息编号无效：${m?.id}`); else ids.add(m.id);
      if (!m?.text) p.push(`${t.id} ${type} 信息缺少文字`);
      const used = usedTypes(t.id).includes(type);
      if (!used && !m?.q2 && m?.unused) continue; // 11.19：MH04—MH06 的通知原文保留但不发送，没有第2题
      if (used && m?.unused) p.push(`${t.id} ${type} 信息会发送，不能标为 unused`);
      const q2 = m?.q2;
      if (!q2 || q2.options?.length !== 3 || q2.options[2].text !== '不记得或不确定' || !['A', 'B'].includes(q2.correct) || q2.options.map(o => o.key).join() !== 'A,B,C' || !q2.question || q2.options.some(o => !o.text)) p.push(`${t.id} ${type} 理解题第2题应为两项 + 「不记得或不确定」`);
      const origin = grouped && ['MH04', 'MH05', 'MH06'].includes(t.id) ? 'ChRonic 2026-11-19 确认直接采用' : 'ChRonic 2026-11-18 确认直接采用';
      if (q2?.origin !== origin) p.push(`${t.id} ${type} 理解题第2题来源应注明「${origin}」`);
    }
  }
  const tm = c.timing;
  if (!tm || tm.gap_after_clip_end_ms !== 3000) p.push('播报间隔固定为 3000 毫秒（从上一题音频播完起算）');
  if (!tm || !Number.isInteger(tm.no_answer_hint_ms) || tm.no_answer_hint_ms < 1000) p.push('timing.no_answer_hint_ms 至少 1000');
  if (!tm || !Number.isInteger(tm.confirm_window_ms) || tm.confirm_window_ms < 1000) p.push('timing.confirm_window_ms 至少 1000');
  if (!tm || !(tm.tts_rate > 0.3 && tm.tts_rate < 3)) p.push('timing.tts_rate 应在 0.3—3 之间');
  if (!tm || !Number.isInteger(tm.max_trigger_lag_ms) || tm.max_trigger_lag_ms < 500 || tm.max_trigger_lag_ms > 10000) p.push('timing.max_trigger_lag_ms 应在 500—10000');
  if (!c.tasks?.every(t => t.bank?.some(q => q.no === tm?.t0_question_no))) p.push('T0 题号在题库中不存在');
  const pr = c.presentation;
  if (pr?.display_mode !== 'tone_timed_confirmable' || pr.duration_ms !== 15000 || pr.participant_action !== 'none') p.push('眼镜呈现固定为提示音 + 文字、15 秒自动消失、被试无需操作');
  // 拉丁方：P01—P03 只收通知、P04—P06 只收主动服务；每人 3 个时机各一次；每个任务在同组 3 人中 3 个时机各一次
  const rows = Object.entries(c.latin_square ?? {});
  if (rows.map(([k]) => k).join() !== 'P01,P02,P03,P04,P05,P06') p.push('拉丁方应为 P01—P06');
  for (const [pid, row] of rows) {
    const parsed = row.map(parseCondition);
    if (row.length !== 3 || parsed.some(x => !x)) { p.push(`${pid} 条件格式无效`); continue; }
    const type = Number(pid.slice(1)) <= 3 ? 'N' : 'A';
    if (parsed.some(x => x!.type !== type)) p.push(`${pid} 应只收${type === 'N' ? '通知' : '主动服务'}信息`);
    if (new Set(parsed.map(x => x!.timing)).size !== 3) p.push(`${pid} 3 个任务的时机应各不相同`);
  }
  for (const group of [['P01', 'P02', 'P03'], ['P04', 'P05', 'P06']]) for (let k = 0; k < 3; k++) {
    // 每列 = 同组 3 人的同一个（第 k 个）任务
    if (new Set(group.map(g => c.latin_square?.[g]?.[k])).size !== 3) p.push(`拉丁方第 ${k + 1} 列在 ${group[0]}—${group[2]} 中有重复`);
  }
  const qn = c.questionnaire;
  if (qn?.comprehension?.q1?.options?.length !== 3 || !qn.comprehension.q1.options.some(o => o.key === qn.comprehension.q1.skip_interference_on)) p.push('理解题第1题应有 3 个选项且含跳过选项');
  if (qn?.interference?.anchors?.length !== 7 || qn.interference.sections?.map(s => s.items.length).join() !== '3,3') p.push('干扰量表应为 7 点、两部分各 3 题');
  if (!qn?.interference?.variants?.proactive?.replace?.timeliness) p.push('主动服务组应替换「信息及时性」');
  if (qn?.workload?.anchors?.length !== 7 || qn.workload.items?.length !== 6) p.push('任务负荷量表应为 6 题 7 点');
  if (!c.interview?.sections?.length || !c.interview.sections.some(s => s.only === 'proactive')) p.push('访谈提纲应含仅主动服务组的部分');
  return p;
}
export function validateSite(s: Site, c?: Content): string[] {
  const p: string[] = [];
  if (!s?.site_version) p.push('site_version 不能为空');
  for (const id of (c?.tasks ?? []).map(t => t.id)) for (const k of ['flat_entry', 't2_point'] as const) {
    const pt = s?.tasks?.[id]?.[k];
    if (!pt?.label || !pt.description) p.push(`${id}.${k} 需要 label 和 description`);
    else if (s.measured && pt.description.includes('待现场测量')) p.push(`measured 为 true 时 ${id}.${k} 不应再写「待现场测量」`);
  }
  return p;
}

function readJson<T>(file: string): T { return JSON.parse(readFileSync(file, 'utf8')) as T; }
export function hashOf(value: unknown) { return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16); }
/** 理解题第2题集中文件（11.19 起）：{ version, note, items: [{ message_id, question, options[A,B,C], correct, origin }] }。 */
export interface Q2File { version: string; note?: string; items: ({ message_id: string } & Q2)[] }
/** 把集中文件里的第2题并入材料（只并入文件里列出的信息编号；编号不存在或重复即报错）。 */
export function mergeQ2(c: Content, q: Q2File): Content {
  if (!q?.version || !Array.isArray(q.items) || !q.items.length) throw new Error('理解题第2题文件需要 version 和 items');
  const out: Content = JSON.parse(JSON.stringify(c)); const seen = new Set<string>();
  for (const it of q.items) {
    if (seen.has(it.message_id)) throw new Error(`理解题第2题文件里 ${it.message_id} 重复`); seen.add(it.message_id);
    const m = out.tasks.flatMap(t => [t.messages.N, t.messages.A]).find(x => x?.id === it.message_id);
    if (!m) throw new Error(`理解题第2题文件里的 ${it.message_id} 在材料中不存在`);
    m.q2 = { question: it.question, options: it.options, correct: it.correct, origin: it.origin };
  }
  out.q2_version = q.version; return out;
}
export function loadContent(file = process.env.A5_MH1118_CONTENT ?? CONTENT_FILE): Content {
  let c = readJson<Content>(file);
  if (c.q2_file) c = mergeQ2(c, readJson<Q2File>(join(dirname(file), c.q2_file)));
  const p = validateContent(c);
  if (p.length) throw new Error(`MH 材料（${c.material_version}）无效：${p.join('；')}`); return c;
}
export function loadSite(content: Content, file = process.env.A5_MH1118_SITE ?? SITE_FILE): Site {
  const s = readJson<Site>(file); const p = validateSite(s, content);
  if (p.length) throw new Error(`现场位置配置无效：${p.join('；')}`); return s;
}
/** 全部应有的音频片段：练习 P-01…，正式 MH01-01…MH03-30；值为应朗读的文字。 */
export function expectedClips(c: Content): Map<string, string> {
  const m = new Map<string, string>();
  for (const q of c.practice.questions) m.set(clipId('practice', null, q.no), q.text);
  for (const t of c.tasks) for (const q of t.bank) m.set(clipId('formal', t.id, q.no), q.text);
  return m;
}
const AUDIO_EXT = /\.(mp3|m4a|aac|wav|ogg|opus|webm)$/i;
/**
 * 读取 audio/<材料版本>/manifest.json 并逐条核对：材料版本一致、编号属于本材料、文字与题面完全一致、文件存在、扩展名可播放、sha256（若写了）相符。
 * 缺清单或缺片段都不报错：对应题目由平板语音合成兜底，并在记录里注明。
 */
export function loadAudio(c: Content, root = process.env.A5_MH1118_AUDIO_ROOT ?? AUDIO_ROOT): AudioInfo {
  const dir = join(root, c.material_version), file = join(dir, 'manifest.json'), expected = expectedClips(c);
  const info: AudioInfo = { material_version: c.material_version, dir, manifest_found: existsSync(file), voice: null, generator: null, clips: {}, problems: [], expected: expected.size };
  if (!info.manifest_found) return info;
  let m: AudioManifest;
  try { m = readJson<AudioManifest>(file); } catch (e) { info.problems.push(`manifest.json 无法解析：${(e as Error).message}`); return info; }
  if (m.material_version !== c.material_version) { info.problems.push(`manifest.json 的 material_version（${m.material_version}）与材料（${c.material_version}）不一致，全部不用`); return info; }
  info.voice = m.voice ?? null; info.generator = m.generator ?? null;
  for (const clip of Array.isArray(m.clips) ? m.clips : []) {
    const want = expected.get(clip?.id);
    if (want === undefined) { info.problems.push(`未知片段编号：${clip?.id}`); continue; }
    if (info.clips[clip.id]) { info.problems.push(`片段编号重复：${clip.id}`); continue; }
    if (clip.text !== want) { info.problems.push(`${clip.id} 文字与题面不一致，不用（题面：${want}）`); continue; }
    if (typeof clip.file !== 'string' || basename(clip.file) !== clip.file || !AUDIO_EXT.test(clip.file)) { info.problems.push(`${clip.id} 文件名无效：${clip.file}`); continue; }
    const path = join(dir, clip.file);
    if (!existsSync(path)) { info.problems.push(`${clip.id} 文件不存在：${clip.file}`); continue; }
    const bytes = readFileSync(path); const sha = createHash('sha256').update(bytes).digest('hex');
    if (clip.sha256 && clip.sha256.toLowerCase() !== sha) { info.problems.push(`${clip.id} sha256 不符，不用`); continue; }
    info.clips[clip.id] = { file: clip.file, sha256: sha, bytes: bytes.length };
  }
  return info;
}
/** 写进会话快照的音频摘要（不含路径）。 */
export function audioSnapshot(a: AudioInfo) {
  return { material_version: a.material_version, manifest_found: a.manifest_found, voice: a.voice, generator: a.generator, clips: Object.fromEntries(Object.entries(a.clips).map(([k, v]) => [k, v.sha256])), expected: a.expected };
}
