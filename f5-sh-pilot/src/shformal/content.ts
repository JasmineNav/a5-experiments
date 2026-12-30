import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { DisplayMode } from '@a5/glasses/contracts.ts';
import type { FeeFormat } from '../../public/shformal/rules.js';
/**
 * SH 正式版（2026-11-15）内容数据：练习 + SH01—SH07 的材料、每任务的 N/A 两类信息与理解题第2题、7×7 轮转表、
 * P01—P21 → 配置 1—7、时机参数、呈现参数与量表，全部来自 content/shformal/sh-formal.json。启动时校验，不对就拒绝启动。
 */
export type Timing = 'T0' | 'T1' | 'T2';
export const TIMINGS: readonly Timing[] = ['T0', 'T1', 'T2'];
export type ConditionCode = 'N-T0' | 'N-T1' | 'N-T2' | 'A-T0' | 'A-T1' | 'A-T2' | 'none';
export const CONDITIONS: readonly ConditionCode[] = ['N-T0', 'N-T1', 'N-T2', 'A-T0', 'A-T1', 'A-T2', 'none'];
/** 条件编码 → 信息类型与时机；none 为无信息任务。 */
export function parseCondition(code: ConditionCode): { message_type: 'notification' | 'proactive' | null; timing: Timing | null } {
  if (code === 'none') return { message_type: null, timing: null };
  const [kind, timing] = code.split('-') as ['N' | 'A', Timing];
  return { message_type: kind === 'N' ? 'notification' : 'proactive', timing };
}
export type Cell = number | string;
export type Row = [number, number, Cell, Cell];
/** 第3、4列的筛选规则：le ≤ 数值；ge ≥ 数值；eq 与文字完全一致；by 不晚于截止时刻（含当刻）。 */
export interface Check { op: 'le' | 'ge' | 'eq' | 'by'; value: Cell }
export interface Requirements { context: string; premise: string; cost: string; time: string; capacity: string }
export interface Option { key: string; text: string }
export interface Q2 { question: string; options: Option[]; correct: string; unsure: string; origin: string }
export interface ContentMessage { id: string; text: string; comprehension_q2: Q2 }
export interface ContentTaskBase {
  id: string; title: string; unit: '万元' | '元'; money_decimals: number; fee_format: FeeFormat;
  /** 总费用 = 第1列 × base_factor + 第2列 × extra_factor（以分为单位整数计算）。 */
  cost: { max: number; base_factor: number; extra_factor: number };
  checks: { c3: Check; c4: Check };
  confirmationTitle: string; requirements: Requirements; tableHeaders: string[]; rows: Row[];
}
export interface ContentTask extends ContentTaskBase { messages: { notification: ContentMessage; proactive: ContentMessage } }
export interface ScaleItem { key: string; text: string }
export interface Content {
  material_version: string; source: string;
  presentation: { display_mode: DisplayMode; duration_ms: number; dismiss_key: 'Space'; note: string };
  timings: Record<Timing, { rule: string; delay_ms?: number; label: string }>;
  conditions: Record<ConditionCode, string>;
  /** 文档「试次分配」表：每个任务一行，7 列依次为配置 1—7。 */
  rotation: Record<string, ConditionCode[]>;
  /** 被试编号 → 配置号（1—7）。 */
  participant_config: Record<string, number>;
  message_types: Record<string, string>;
  transcribe_prompt: string;
  progress: { nodes: string[] };
  practice: ContentTaskBase;
  tasks: ContentTask[];
  questionnaire: {
    comprehension: { title: string; instruction: string; q1: { question: string; options: Option[]; skip_interference_on: string } };
    interference: { title: string; review_hint: string; anchors: string[]; sections: { title: string; items: ScaleItem[] }[];
      variants?: Record<string, { replace: Record<string, ScaleItem & { origin?: string }> }> };
    workload: { title: string; anchors: string[]; items: ScaleItem[] };
  };
  interview_note: string;
}
export const CONTENT_PATH = fileURLToPath(new URL('../../content/shformal/sh-formal.json', import.meta.url));
export function loadContent(path = CONTENT_PATH): Content {
  const content = JSON.parse(readFileSync(path, 'utf8')) as Content;
  validateContent(content);
  return content;
}
/** 截止时刻：「11月19日17:00」或「12:00」→ 可比较的分钟数；同一任务的数据与截止时刻必须同一种写法。 */
export function deadlineMinutes(value: Cell): number | null {
  const m = String(value).match(/^(?:(\d{1,2})月(\d{1,2})日)?(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const [, month, day, h, min] = m;
  return (month ? (Number(month) * 31 + Number(day)) * 1440 : 0) + Number(h) * 60 + Number(min);
}
export function passesCheck(cell: Cell, check: Check): boolean {
  if (check.op === 'le') return typeof cell === 'number' && cell <= Number(check.value);
  if (check.op === 'ge') return typeof cell === 'number' && cell >= Number(check.value);
  if (check.op === 'eq') return String(cell) === String(check.value);
  const a = deadlineMinutes(cell), b = deadlineMinutes(check.value);
  return a !== null && b !== null && a <= b;
}
function validateTask(t: ContentTaskBase, errors: string[]) {
  if (!['万元', '元'].includes(t.unit)) errors.push(`${t.id} 的单位只能是万元或元。`);
  if (!['two_decimals', 'up_to_two_decimals'].includes(t.fee_format)) errors.push(`${t.id} 的费用格式无效。`);
  if (!Number.isInteger(t.money_decimals) || t.money_decimals < 0 || t.money_decimals > 2) errors.push(`${t.id} 的金额显示位数必须是 0—2。`);
  if (!(t.cost?.max > 0) || !Number.isInteger(t.cost.base_factor) || !Number.isInteger(t.cost.extra_factor)) errors.push(`${t.id} 的费用规则无效。`);
  if (!Array.isArray(t.rows) || t.rows.length !== 4 || t.rows.some(r => r.length !== 4 || typeof r[0] !== 'number' || typeof r[1] !== 'number')) errors.push(`${t.id} 必须有 A—D 四个方案，每行 4 列（前两列为金额）。`);
  if (t.tableHeaders?.length !== 4) errors.push(`${t.id} 需要 4 个表头。`);
  for (const key of ['c3', 'c4'] as const) {
    const check = t.checks?.[key], col = key === 'c3' ? 2 : 3;
    if (!check || !['le', 'ge', 'eq', 'by'].includes(check.op)) { errors.push(`${t.id} 缺少第${col + 1}列筛选规则。`); continue; }
    for (const r of t.rows ?? []) {
      const cell = r[col];
      if ((check.op === 'le' || check.op === 'ge') && typeof cell !== 'number') errors.push(`${t.id} 第${col + 1}列应为数值。`);
      if (check.op === 'by') {
        const a = String(cell).includes('月'), b = String(check.value).includes('月');
        if (deadlineMinutes(cell) === null || deadlineMinutes(check.value) === null || a !== b) errors.push(`${t.id} 第${col + 1}列送达时间与截止时刻写法须一致（同为「M月D日HH:MM」或「HH:MM」）。`);
      }
    }
  }
  for (const k of ['context', 'premise', 'cost', 'time', 'capacity'] as const) if (!t.requirements?.[k]?.trim()) errors.push(`${t.id} 缺少 requirements.${k}。`);
}
export function validateContent(c: Content) {
  const errors: string[] = [];
  if (!/^sh-formal-/.test(c.material_version ?? '')) errors.push('material_version 必须以 sh-formal- 开头（与 pilot3、pilot1108 隔离）。');
  if (c.presentation?.display_mode !== 'tone_timed_confirmable') errors.push('presentation.display_mode 固定为 tone_timed_confirmable（提示音 + 固定时长 + 空格提前关闭）。');
  if (!Number.isInteger(c.presentation?.duration_ms) || c.presentation.duration_ms < 1000 || c.presentation.duration_ms > 60000) errors.push('presentation.duration_ms 必须是 1000—60000 的整数毫秒。');
  if (!Number.isInteger(c.timings?.T0?.delay_ms) || c.timings.T0.delay_ms! <= 0) errors.push('timings.T0.delay_ms 必须是正整数毫秒。');
  if (c.progress?.nodes?.length !== 3) errors.push('进度条需要 3 个节点。');
  if (c.practice) validateTask(c.practice, errors); else errors.push('缺少练习。');
  const ids = (c.tasks ?? []).map(t => t.id);
  if (!ids.length || new Set(ids).size !== ids.length) errors.push('tasks 不能为空且编号不能重复。');
  for (const t of c.tasks ?? []) {
    validateTask(t, errors);
    for (const type of ['notification', 'proactive'] as const) {
      const m = t.messages?.[type];
      if (!m?.id || !m.text?.trim()) { errors.push(`${t.id} 缺少${c.message_types?.[type] ?? type}。`); continue; }
      const q = m.comprehension_q2;
      if (!q?.question || !q.options?.some(o => o.key === q.correct) || !q.options.some(o => o.key === q.unsure) || q.correct === q.unsure) errors.push(`${t.id} ${m.id} 的理解题第2题需要正确项与「不记得或不确定」项。`);
    }
  }
  // 轮转表：每个任务一行 7 格；每行、每列（配置）7 种条件各恰好一次。
  const n = CONDITIONS.length;
  if (Object.keys(c.rotation ?? {}).sort().join() !== [...ids].sort().join()) errors.push('rotation 必须覆盖全部任务且只含这些任务。');
  for (const id of ids) {
    const row = c.rotation?.[id];
    if (!Array.isArray(row) || row.length !== n || new Set(row).size !== n || row.some(x => !CONDITIONS.includes(x))) errors.push(`${id} 的轮转行必须恰好包含 7 种条件各一次。`);
  }
  for (let k = 0; k < n; k++) {
    const col = ids.map(id => c.rotation?.[id]?.[k]);
    if (ids.length === n && (new Set(col).size !== n || col.some(x => !CONDITIONS.includes(x!)))) errors.push(`配置${k + 1} 必须恰好包含 7 种条件各一次。`);
  }
  const configs = Object.values(c.participant_config ?? {});
  if (!configs.length || configs.some(x => !Number.isInteger(x) || x < 1 || x > n)) errors.push('participant_config 必须把每位被试对应到配置 1—7。');
  for (let k = 1; k <= n; k++) if (configs.filter(x => x === k).length !== configs.length / n) errors.push(`配置${k} 的人数与其他配置不同。`);
  for (const code of CONDITIONS) if (!c.conditions?.[code]) errors.push(`缺少条件名称 ${code}。`);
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
  if (errors.length) throw new Error(`SH 正式版内容无效：${errors.join('；')}`);
}
export function interferenceSections(c: Content, type: string) {
  const replace = c.questionnaire.interference.variants?.[type]?.replace ?? {};
  return c.questionnaire.interference.sections.map(s => ({ title: s.title, items: s.items.map(i => replace[i.key] ? { key: replace[i.key].key, text: replace[i.key].text } : i) }));
}
export const interferenceItems = (c: Content, type: string) => interferenceSections(c, type).flatMap(s => s.items);
/** 导出用：两种信息类型用到的全部干扰量表列（含 timeliness 与 help_still_needed 两列，分开保存，不合并）。 */
export function allInterferenceKeys(c: Content): string[] {
  const out: string[] = [];
  for (const type of Object.keys(c.message_types)) for (const i of interferenceItems(c, type)) if (!out.includes(i.key)) out.push(i.key);
  return out;
}
