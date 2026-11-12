import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { DisplayMode } from '@a5/glasses/contracts.ts';
/** pilot 3（2）的内容数据：任务材料、消息、理解题、量表与 P01—P06 分配表全部来自 content/pilot3/pilot3.json；加任务只改数据。 */
export type Timing = 'T0' | 'T1' | 'T2';
export const TIMINGS: readonly Timing[] = ['T0', 'T1', 'T2'];
export type Row = [number, number, number, number];
export interface Requirements { context: string; premise: string; cost: string; time: string; capacity: string }
export interface Option { key: string; text: string }
export interface ContentTask {
  id: string; title: string; maxCost: number; maxDays: number; minPeople: number; extraMultiplier?: number;
  confirmationTitle: string; requirements: Requirements; tableHeaders?: string[]; rows: Row[];
  message: { id: string; text: string };
  comprehension_q2: { question: string; options: Option[]; correct: string; unsure: string; origin: string };
}
export interface ScaleItem { key: string; text: string }
export interface Content {
  material_version: string; source: string;
  presentation: { display_mode: DisplayMode; duration_ms: number; dismiss_key: 'Space'; note: string };
  timings: Record<Timing, { rule: string; delay_ms?: number; label: string }>;
  assignments: Record<string, Record<string, Timing>>;
  transcribe_prompt: string;
  practice: Omit<ContentTask, 'message' | 'comprehension_q2' | 'extraMultiplier'> & { tableHeaders?: string[] };
  tasks: ContentTask[];
  questionnaire: {
    comprehension: { title: string; instruction: string; q1: { question: string; options: Option[]; skip_interference_on: string } };
    interference: { title: string; review_hint: string; anchors: string[]; sections: { title: string; items: ScaleItem[] }[] };
    workload: { title: string; anchors: string[]; items: ScaleItem[] };
  };
}
export const CONTENT_PATH = fileURLToPath(new URL('../../content/pilot3/pilot3.json', import.meta.url));
/** 读取并校验内容；结构不对时启动即失败，不静默回退。 */
export function loadContent(path = CONTENT_PATH): Content {
  const content = JSON.parse(readFileSync(path, 'utf8')) as Content;
  validateContent(content);
  return content;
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
    if (!t.message?.id || !t.message.text?.trim()) errors.push(`${t.id} 缺少眼镜消息。`);
    const q = t.comprehension_q2;
    if (!q?.question || !q.options?.some(o => o.key === q.correct) || !q.options.some(o => o.key === q.unsure) || q.correct === q.unsure) errors.push(`${t.id} 理解题第2题需要正确项与「不记得或不确定」项。`);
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
  if (errors.length) throw new Error(`pilot3 内容无效：${errors.join('；')}`);
}
export const interferenceItems = (c: Content) => c.questionnaire.interference.sections.flatMap(s => s.items);
