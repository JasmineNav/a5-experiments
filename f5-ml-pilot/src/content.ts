import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve, dirname } from 'node:path';
import { parseCondition } from '../public/ml1120/core.js';

/**
 * A5 ML pilot（11.20，动态低负荷）材料与现场位置。会话创建时把材料与位置写进第 1 条事件（快照）。
 * ML 材料：6 个任务 + task_groups，P01—P03 做 ML01—ML03（通知），P04—P06 做 ML05—ML07（主动服务）；ML04 不导入。
 * 全部 6 道理解题第2题集中在 content/ml1120/comprehension-q2-ml.json（q2_file），加载时并入材料。
 */
export interface Option { key: string; text: string }
export interface Q2 { question: string; options: Option[]; correct: string; origin: string; reused_from?: string }
export interface Message { id: string; text: string; basis: string; q2?: Q2; unused?: string }
export interface Task {
  id: string; title: string; route: { start: string; target1: string; target2: string };
  scenario: string[]; requirements: string[]; closing: string; messages: { N: Message; A: Message };
}
export interface Content {
  experiment_id: string; material_version: string; source: string;
  intro: { title: string; paragraphs: string[] };
  tasks: Task[];
  task_groups: Record<'N' | 'A', { participants: string[]; tasks: string[] }>;
  design: { comparison_scope: string; note: string };
  q2_file?: string; q2_version?: string;
  timing: { confirm_window_ms: number; t0_after_start_ms: number; t0_max_late_ms?: number; t0_max_defer_ms?: number; max_trigger_lag_ms: number; t2_distance_before_target_m?: number };
  presentation: { display_mode: 'tone_timed_confirmable'; duration_ms: number; participant_action: 'none' | 'record_read_done' | 'confirm_read_done'; note: string };
  timings: Record<'T0' | 'T1' | 'T2', string>;
  latin_square: Record<string, string[]>;
  message_type_labels: Record<'N' | 'A', string>;
  questionnaire: {
    comprehension: { title: string; instruction: string; q1: { question: string; options: Option[]; skip_interference_on: string } };
    interference: { title: string; review_hint: string; anchors: string[]; sections: { title: string; items: { key: string; text: string }[] }[]; variants: { proactive: { replace: Record<string, { key: string; text: string }> } } };
    workload: { title: string; anchors: string[]; items: { key: string; text: string }[] };
    rules: string;
  };
  interview: { note: string; sections: { title: string; only?: string; items: string[] }[]; edits?: { from: string; to: string; reason: string }[] };
}
export interface SitePoint { label: string; description: string; distance_before_target_m?: number }
export interface Landmark { key: string; segment: 'to_target1' | 'to_target2'; label: string; description: string }
export interface Site { site_version: string; measured: boolean; note?: string; tasks: Record<string, { landmarks: Landmark[]; flat_entry: SitePoint; t2_point: SitePoint }> }

export const ROOT = resolve(import.meta.dirname, '..');
export const CONTENT_FILE = join(ROOT, 'content/ml1120/ml-pilot-1120.json');
export const SITE_FILE = join(ROOT, 'config/site-1120.json');
export const EXPERIMENT_ID = 'A5-ML-1120';
export const TASK_ORDER = ['ML01', 'ML02', 'ML03', 'ML05', 'ML06', 'ML07'];
export const GROUPS = { N: { participants: ['P01', 'P02', 'P03'], tasks: ['ML01', 'ML02', 'ML03'] }, A: { participants: ['P04', 'P05', 'P06'], tasks: ['ML05', 'ML06', 'ML07'] } } as const;
/** 原版题目来源保留用于校验历史材料。 */
const ORIGINAL_Q2_ORIGIN: Record<string, string> = { 'ML-N01': 'ChRonic 2026-11-18 确认直接采用', 'ML-N02': 'ChRonic 2026-11-18 确认直接采用', 'ML-N03': 'ChRonic 2026-11-18 确认直接采用',
  'ML-A05': 'ChRonic 2026-11-20 确认直接采用', 'ML-A06': 'ChRonic 2026-11-20 确认直接采用', 'ML-A07': 'ChRonic 2026-11-20 确认直接采用' };

export function validateContent(c: Content): string[] {
  const p: string[] = [];
  if (c.experiment_id !== EXPERIMENT_ID) p.push(`experiment_id 必须是 ${EXPERIMENT_ID}`);
  if (!/^ml-pilot-\d{4}-\d{2}-\d{2}-r\d+$/.test(c.material_version ?? '')) p.push('material_version 格式应为 ml-pilot-YYYY-MM-DD-rN');
  if (!Array.isArray(c.tasks) || c.tasks.map(t => t.id).join() !== TASK_ORDER.join()) p.push(`任务必须依次为 ${TASK_ORDER.join('、')}（ML04 不导入）`);
  const g = c.task_groups;
  if (!g || Object.keys(g).sort().join() !== 'A,N') p.push('task_groups 只能有 N、A 两组');
  else {
    if (g.N?.participants?.join() !== GROUPS.N.participants.join() || g.N?.tasks?.join() !== GROUPS.N.tasks.join()) p.push('通知组应为 P01—P03、ML01→ML03');
    if (g.A?.participants?.join() !== GROUPS.A.participants.join() || g.A?.tasks?.join() !== GROUPS.A.tasks.join()) p.push('主动服务组应为 P04—P06、ML05→ML07');
  }
  if (c.design?.comparison_scope !== 'within_group_only' || !c.design.note) p.push('材料应注明 design.comparison_scope = within_group_only（组别与路线绑定，只做组内比较）');
  if (!c.q2_version) p.push('材料应由 loadContent 并入理解题第2题文件（缺 q2_version）');
  const usedType = (id: string): 'N' | 'A' | null => (g?.N?.tasks?.includes(id) ? 'N' : g?.A?.tasks?.includes(id) ? 'A' : null);
  const ids = new Set<string>();
  for (const t of c.tasks ?? []) {
    if (!t.route?.start || !t.route.target1 || !t.route.target2) p.push(`${t.id} 路线缺少起点或目标`);
    if (t.requirements?.length !== 2 || !t.requirements[0].includes(t.route?.target1) || !t.requirements[1].includes(t.route?.target2)) p.push(`${t.id} 任务要求应为 2 条（目标1、目标2），与路线一致`);
    if (!t.scenario?.length || !t.closing) p.push(`${t.id} 缺少情景或结尾说明`);
    if (JSON.stringify(t).includes('计算')) p.push(`${t.id} 不应出现计算题内容`);
    const used = usedType(t.id); if (!used) p.push(`${t.id} 应属于一个任务组`);
    for (const type of ['N', 'A'] as const) {
      const m = t.messages?.[type];
      if (!m?.id || m.id !== `ML-${type}${t.id.slice(2)}` || ids.has(m.id)) p.push(`${t.id} ${type} 信息编号无效：${m?.id}`); else ids.add(m.id);
      if (!m?.text) p.push(`${t.id} ${type} 信息缺少文字`);
      if (type !== used) { if (!m?.unused || m.q2) p.push(`${t.id} ${type} 信息不发送，应标为 unused 且没有第2题`); continue; }
      if (m?.unused) p.push(`${t.id} ${type} 信息会发送，不能标为 unused`);
      const q2 = m?.q2;
      if (!q2 || q2.options?.length !== 3 || q2.options[2].text !== '不记得或不确定' || !['A', 'B'].includes(q2.correct) || q2.options.map(o => o.key).join() !== 'A,B,C' || !q2.question || q2.options.some(o => !o.text)) p.push(`${t.id} ${type} 理解题第2题应为两项 + 「不记得或不确定」`);
      if (q2) {
        const origin = c.q2_version === 'ml-q2-2026-11-20-r1' || m!.id === 'ML-A05'
          ? ORIGINAL_Q2_ORIGIN[m!.id] : '依据 2026-11-22 更新的信息编写';
        if (q2.origin !== origin) p.push(`${t.id} ${type} 理解题第2题来源应注明「${origin}」`);
      }
    }
  }
  const tm = c.timing;
  const expectedT0Ms = /^ml-pilot-2026-11-20-r[2-5]$/.test(c.material_version) ? 20_000
    : ['ml-pilot-2026-11-20-r1', 'ml-pilot-2026-11-20-r6'].includes(c.material_version) ? 30_000 : 45_000;
  if (tm?.t0_after_start_ms !== expectedT0Ms) p.push(`T0 固定为出发后 ${expectedT0Ms} 毫秒（不含暂停）`);
  const legacyT2 = ['ml-pilot-2026-11-20-r1', 'ml-pilot-2026-11-20-r2'].includes(c.material_version);
  if (!legacyT2 && tm?.t2_distance_before_target_m !== 10) p.push('T2 设为距目标2房间门口 10 米');
  const legacyT0 = /^ml-pilot-2026-11-20-r[1-8]$/.test(c.material_version);
  if (legacyT0) {
    const late = tm?.t0_max_late_ms;
    if (late == null || !Number.isInteger(late) || late < 500 || late > 10000 || tm.t0_max_defer_ms != null) p.push('旧版本 T0 需要 500—10000 毫秒的自动记录延迟上限');
  } else if (tm?.t0_max_defer_ms !== 30_000 || tm.t0_max_late_ms != null) p.push('T0 手动确认的最大顺延时间应为 30000 毫秒');
  if (!tm || !Number.isInteger(tm.confirm_window_ms) || tm.confirm_window_ms < 1000) p.push('timing.confirm_window_ms 至少 1000');
  if (!tm || !Number.isInteger(tm.max_trigger_lag_ms) || tm.max_trigger_lag_ms < 500 || tm.max_trigger_lag_ms > 10000) p.push('timing.max_trigger_lag_ms 应在 500—10000');
  const pr = c.presentation;
  if (pr?.display_mode !== 'tone_timed_confirmable' || pr.duration_ms !== 15000) p.push('眼镜呈现固定为提示音 + 文字，15 秒自动消失');
  if (!pr || !['none', 'record_read_done', 'confirm_read_done'].includes(pr.participant_action)) p.push('被试操作应设为无需操作、按 Y 记录读完或按 Y 记录并关闭信息');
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
    if (new Set(group.map(x => c.latin_square?.[x]?.[k])).size !== 3) p.push(`拉丁方第 ${k + 1} 列在 ${group[0]}—${group[2]} 中有重复`);
  }
  const qn = c.questionnaire;
  if (qn?.comprehension?.q1?.options?.length !== 3 || !qn.comprehension.q1.options.some(o => o.key === qn.comprehension.q1.skip_interference_on)) p.push('理解题第1题应有 3 个选项且含跳过选项');
  if (qn?.interference?.anchors?.length !== 7 || qn.interference.sections?.map(s => s.items.length).join() !== '3,3') p.push('干扰量表应为 7 点、两部分各 3 题');
  if (!qn?.interference?.variants?.proactive?.replace?.timeliness) p.push('主动服务组应替换「信息及时性」');
  if (qn?.workload?.anchors?.length !== 7 || qn.workload.items?.length !== 6) p.push('任务负荷量表应为 6 题 7 点');
  if (JSON.stringify(qn ?? {}).includes('计算')) p.push('量表不应再提到计算');
  if (!c.interview?.sections?.length || !c.interview.sections.some(s => s.only === 'proactive')) p.push('访谈提纲应含仅主动服务组的部分');
  if (JSON.stringify(c.interview?.sections ?? []).includes('计算')) p.push('访谈提纲不应再提到计算');
  return p;
}
export function validateSite(s: Site, c?: Content): string[] {
  const p: string[] = [];
  if (!s?.site_version) p.push('site_version 不能为空');
  const distance = c?.timing?.t2_distance_before_target_m;
  for (const t of c?.tasks ?? []) {
    const cfg = s?.tasks?.[t.id];
    if (distance !== undefined && cfg?.t2_point?.distance_before_target_m !== distance) p.push(`${t.id}.t2_point 应设在距目标2房间门口 ${distance} 米处`);
    for (const k of ['flat_entry', 't2_point'] as const) {
      const pt = cfg?.[k];
      if (!pt?.label || !pt.description) p.push(`${t.id}.${k} 需要 label 和 description`);
      else if (s.measured && pt.description.includes('待现场')) p.push(`measured 为 true 时 ${t.id}.${k} 不应再写「待现场…」`);
    }
    const lms = cfg?.landmarks;
    if (!Array.isArray(lms) || lms.length > 8) { p.push(`${t.id}.landmarks 应为 0—8 个路标`); continue; }
    const keys = new Set<string>();
    for (const l of lms) {
      if (!/^[a-z0-9_]{1,16}$/.test(l?.key ?? '') || keys.has(l.key)) p.push(`${t.id} 路标编号无效或重复：${l?.key}`); else keys.add(l.key);
      if (!['to_target1', 'to_target2'].includes(l?.segment)) p.push(`${t.id} 路标 ${l?.key} 的 segment 只能是 to_target1 或 to_target2`);
      if (!l?.label || !l.description) p.push(`${t.id} 路标 ${l?.key} 需要 label 和 description`);
      else if (s.measured && l.description.includes('待现场')) p.push(`measured 为 true 时 ${t.id} 路标 ${l.key} 不应再写「待现场…」`);
    }
  }
  return p;
}

function readJson<T>(file: string): T { return JSON.parse(readFileSync(file, 'utf8')) as T; }
export function hashOf(value: unknown) { return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16); }
/** 理解题第2题集中文件：{ version, note, items: [{ message_id, question, options[A,B,C], correct, origin, reused_from? }] }。 */
export interface Q2File { version: string; note?: string; items: ({ message_id: string } & Q2)[] }
/** 把集中文件里的第2题并入材料（只并入文件里列出的信息编号；编号不存在、重复或属于不发送的信息即报错）。 */
export function mergeQ2(c: Content, q: Q2File): Content {
  if (!q?.version || !Array.isArray(q.items) || !q.items.length) throw new Error('理解题第2题文件需要 version 和 items');
  const out: Content = JSON.parse(JSON.stringify(c)); const seen = new Set<string>();
  for (const it of q.items) {
    if (seen.has(it.message_id)) throw new Error(`理解题第2题文件里 ${it.message_id} 重复`); seen.add(it.message_id);
    const m = out.tasks.flatMap(t => [t.messages.N, t.messages.A]).find(x => x?.id === it.message_id);
    if (!m) throw new Error(`理解题第2题文件里的 ${it.message_id} 在材料中不存在`);
    if (m.unused) throw new Error(`理解题第2题文件里的 ${it.message_id} 属于不发送的信息`);
    m.q2 = { question: it.question, options: it.options, correct: it.correct, origin: it.origin, ...(it.reused_from ? { reused_from: it.reused_from } : {}) };
  }
  out.q2_version = q.version; return out;
}
export function loadContent(file = process.env.A5_ML1120_CONTENT ?? CONTENT_FILE): Content {
  let c = readJson<Content>(file);
  if (c.q2_file) c = mergeQ2(c, readJson<Q2File>(join(dirname(file), c.q2_file)));
  const p = validateContent(c);
  if (p.length) throw new Error(`ML 材料（${c.material_version}）无效：${p.join('；')}`); return c;
}
export function loadSite(content: Content, file = process.env.A5_ML1120_SITE ?? SITE_FILE): Site {
  const s = readJson<Site>(file); const p = validateSite(s, content);
  if (p.length) throw new Error(`现场位置配置无效：${p.join('；')}`); return s;
}
