import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { DisplayMode } from '@a5/glasses/contracts.ts';
/** pilot 3（2）的内容数据：任务材料、消息、理解题、量表与 P01—P06 分配表全部来自 content/pilot3/pilot3.json；加任务只改数据。 */
export type Timing = 'T0' | 'T1' | 'T2';
export const TIMINGS: readonly Timing[] = ['T0', 'T1', 'T2'];
export type Row = [number, number, number, number];
export interface Requirements { context: string; premise: string; cost: string; time: string; capacity: string }
export interface Option { key: string; text: string }
export interface Q2 { question: string; options: Option[]; correct: string; unsure: string; origin: string }
/** 一条眼镜信息及其对应的理解题第2题（题目跟着信息内容走）。 */
export interface ContentMessage { id: string; text: string; comprehension_q2: Q2 }
export interface ContentTask {
  id: string; title: string; maxCost: number; maxDays: number; minPeople: number; extraMultiplier?: number;
  confirmationTitle: string; requirements: Requirements; tableHeaders?: string[]; rows: Row[];
  /** 按信息类型给出本任务的信息（r2 起：notification 通知信息 N01—N03，proactive 主动服务信息 A01—A03）。 */
  messages: Record<string, ContentMessage>;
}
export interface ScaleItem { key: string; text: string }
export interface Content {
  material_version: string; source: string;
  presentation: { display_mode: DisplayMode; duration_ms: number; dismiss_key: 'Space'; note: string };
  timings: Record<Timing, { rule: string; delay_ms?: number; label: string }>;
  assignments: Record<string, Record<string, Timing>>;
  /** 信息类型名称，如 notification→通知信息、proactive→主动服务信息。 */
  message_types: Record<string, string>;
  /** 每位被试收到哪一类信息（r2：P01—P03 通知信息，P04—P06 主动服务信息）。 */
  participant_message_type: Record<string, string>;
  transcribe_prompt: string;
  practice: Omit<ContentTask, 'messages' | 'extraMultiplier'> & { tableHeaders?: string[] };
  tasks: ContentTask[];
  questionnaire: {
    comprehension: { title: string; instruction: string; q1: { question: string; options: Option[]; skip_interference_on: string } };
    interference: { title: string; review_hint: string; anchors: string[]; sections: { title: string; items: ScaleItem[] }[];
      /** r3 起：按信息类型替换条目（key → 新条目，新条目用新 key，导出列可区分）；未列出的类型用原题。 */
      variants?: Record<string, { replace: Record<string, ScaleItem & { origin?: string }> }> };
    workload: { title: string; anchors: string[]; items: ScaleItem[] };
  };
}
export const CONTENT_PATH = fileURLToPath(new URL('../../content/pilot3/pilot3.json', import.meta.url));
/** 读取并校验内容；结构不对时启动即失败，不静默回退。 */
export function loadContent(path = CONTENT_PATH): Content {
  const content = normalizeContent(JSON.parse(readFileSync(path, 'utf8')));
  validateContent(content);
  return content;
}
/** r1（2026-11-12）文件每任务只有一条 message + comprehension_q2、全部被试收通知信息；读入时转成 r2 结构，已建会话仍用各自快照。 */
export function normalizeContent(raw: unknown): Content {
  const c = structuredClone(raw) as Content & { tasks: (ContentTask & { message?: { id: string; text: string }; comprehension_q2?: Q2 })[] };
  for (const t of c.tasks ?? []) if (!t.messages && t.message) {
    t.messages = { notification: { ...t.message, comprehension_q2: t.comprehension_q2! } };
    delete t.message; delete t.comprehension_q2;
  }
  c.message_types ??= { notification: '通知信息' };
  c.participant_message_type ??= Object.fromEntries(Object.keys(c.assignments ?? {}).map(p => [p, 'notification']));
  return c;
}
export function validateContent(c: Content) {
  const errors: string[] = [];
  if (!/^sh-pilot3-/.test(c.material_version ?? '')) errors.push('material_version 必须以 sh-pilot3- 开头（与 pilot1108 隔离）。');
  if (c.presentation?.display_mode !== 'tone_timed_confirmable') errors.push('presentation.display_mode 本 pilot 固定为 tone_timed_confirmable（提示音 + 固定时长 + 空格提前关闭）。');
  if (!Number.isInteger(c.presentation?.duration_ms) || c.presentation.duration_ms < 1000 || c.presentation.duration_ms > 60000) errors.push('presentation.duration_ms 必须是 1000—60000 的整数毫秒。');
  if (!Number.isInteger(c.timings?.T0?.delay_ms) || c.timings.T0.delay_ms! <= 0) errors.push('timings.T0.delay_ms 必须是正整数毫秒。');
  const ids = (c.tasks ?? []).map(t => t.id);
  if (!ids.length || new Set(ids).size !== ids.length) errors.push('tasks 不能为空且编号不能重复。');
  for (const t of c.tasks ?? []) {
    if (!Array.isArray(t.rows) || t.rows.length !== 4 || t.rows.some(r => r.length !== 4 || r.some(v => typeof v !== 'number'))) errors.push(`${t.id} 必须有 A—D 四个方案，每行 4 个数值。`);
    for (const type of Object.keys(c.message_types ?? {})) {
      const m = t.messages?.[type];
      if (!m?.id || !m.text?.trim()) { errors.push(`${t.id} 缺少${c.message_types[type]}。`); continue; }
      const q = m.comprehension_q2;
      if (!q?.question || !q.options?.some(o => o.key === q.correct) || !q.options.some(o => o.key === q.unsure) || q.correct === q.unsure) errors.push(`${t.id} ${m.id} 的理解题第2题需要正确项与「不记得或不确定」项。`);
    }
    const ids = Object.values(t.messages ?? {}).map(m => m.id);
    if (new Set(ids).size !== ids.length) errors.push(`${t.id} 的信息编号重复。`);
  }
  for (const participant of Object.keys(c.assignments ?? {})) {
    const type = c.participant_message_type?.[participant];
    if (!type || !c.message_types?.[type]) errors.push(`${participant} 必须指定有效的信息类型。`);
  }
  for (const [participant, row] of Object.entries(c.assignments ?? {})) {
    if (Object.keys(row).length !== ids.length || ids.some(id => !TIMINGS.includes(row[id]))) errors.push(`${participant} 的分配必须覆盖全部任务且只用 T0/T1/T2。`);
  }
  if (!Object.keys(c.assignments ?? {}).length) errors.push('assignments 不能为空。');
  const q1 = c.questionnaire?.comprehension?.q1;
  if (!q1?.options?.some(o => o.key === q1.skip_interference_on)) errors.push('理解题第1题必须包含跳过干扰量表的选项。');
  if (c.questionnaire?.interference?.anchors?.length !== 7 || c.questionnaire?.workload?.anchors?.length !== 7) errors.push('两套量表必须是 7 点锚点。');
  const keys = [...(c.questionnaire?.interference?.sections ?? []).flatMap(s => s.items), ...(c.questionnaire?.workload?.items ?? [])].map(i => i.key);
  if (new Set(keys).size !== keys.length) errors.push('量表条目 key 重复。');
  for (const [type, variant] of Object.entries(c.questionnaire?.interference?.variants ?? {})) {
    if (!c.message_types?.[type]) errors.push(`干扰量表变体 ${type} 不是有效的信息类型。`);
    for (const [from, item] of Object.entries(variant.replace ?? {})) {
      if (!keys.includes(from)) errors.push(`干扰量表变体 ${type} 替换的条目 ${from} 不存在。`);
      if (!item?.key || !item.text?.trim() || keys.includes(item.key)) errors.push(`干扰量表变体 ${type} 的新条目必须有独立 key 与题面。`);
    }
  }
  if (errors.length) throw new Error(`pilot3 内容无效：${errors.join('；')}`);
}
/** 该信息类型实际使用的 5.2 各节（r3：主动服务组第6题替换为 help_still_needed）。 */
export function interferenceSections(c: Content, type = 'notification') {
  const replace = c.questionnaire.interference.variants?.[type]?.replace ?? {};
  return c.questionnaire.interference.sections.map(s => ({ title: s.title, items: s.items.map(i => replace[i.key] ? { key: replace[i.key].key, text: replace[i.key].text } : i) }));
}
export const interferenceItems = (c: Content, type = 'notification') => interferenceSections(c, type).flatMap(s => s.items);
