import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { DisplayMode } from '@a5/glasses/contracts.ts';
/**
 * A5 SL pilot（11.17，sl-pilot-2026-11-17-r1）内容数据：练习 + SL01—SL03 的材料、每任务的登记表字段与判分方式、
 * N/A 两类眼镜信息与理解题第2题、P01—P06 的 3 阶拉丁方、时机参数、呈现参数与 11.17 版量表，全部来自 content/sl1117/sl-pilot-1117.json。
 * 启动时校验，不对就拒绝启动。旧 pilot3sl（r2）、SH 各入口不读取本文件。
 */
export type Timing = 'T0' | 'T1' | 'T2';
export const TIMINGS: readonly Timing[] = ['T0', 'T1', 'T2'];
export type ConditionCode = 'N-T0' | 'N-T1' | 'N-T2' | 'A-T0' | 'A-T1' | 'A-T2';
export const CONDITIONS: readonly ConditionCode[] = ['N-T0', 'N-T1', 'N-T2', 'A-T0', 'A-T1', 'A-T2'];
export type MessageType = 'notification' | 'proactive';
export function parseCondition(code: ConditionCode): { message_type: MessageType; timing: Timing } {
  const [kind, timing] = code.split('-') as ['N' | 'A', Timing];
  return { message_type: kind === 'N' ? 'notification' : 'proactive', timing };
}
/** 登记表一格的判分方式：text 文字（去空白、全角、书名号、句末标点后比较，另可列出同样算对的写法）；date 日期；time_range 时间段；datetime 日期+时刻；version 版本号（V 可有可无、大小写不限）；quantity 数量（只比数字，单位可写可不写）。 */
export type MatchKind = 'text' | 'date' | 'time_range' | 'datetime' | 'version' | 'quantity';
export const MATCH_KINDS: readonly MatchKind[] = ['text', 'date', 'time_range', 'datetime', 'version', 'quantity'];
export interface RecordField { key: string; label: string; placeholder: string; match: MatchKind }
export interface Notice { id: number; title: string; department: string | null; text: string; /** 只用于核对标准顺序（MM-DD HH:MM），不在页面显示。 */ sort_value: string }
export interface StageText { heading: string; instruction: string[] }
export interface Option { key: string; text: string }
export interface Q2 { question: string; options: Option[]; correct: string; unsure: string; origin: string }
export interface ContentMessage { id: string; text: string; comprehension_q2: Q2 }
export interface SlTask {
  id: string; title: string; practice?: boolean; scenario: string;
  stage1: StageText & { sort_label: string; select_label: string; select_hint: string; select_count: number };
  stage2: StageText;
  /** 进度条中间一段的名称（按任务）。 */
  progress_middle: string;
  record_title: string; record_fields: RecordField[];
  notices: Notice[];
  answers: { order: number[]; selected: number[]; records: Record<string, Record<string, string>>;
    /** 同样算对的其他写法：信息编号 → 字段 → 写法列表。 */
    accept?: Record<string, Record<string, string[]>> };
  messages?: Record<MessageType, ContentMessage>;
}
export interface ScaleItem { key: string; text: string }
export interface Labels { item: string; list_title: string; list_hint: string; select_placeholder: string; origin_prefix: string }
export interface Content {
  material_version: string; source: string;
  presentation: { display_mode: DisplayMode; duration_ms: number; dismiss_key: 'Space'; note: string };
  timings: Record<Timing, { rule: string; delay_ms?: number; label: string }>;
  conditions: Record<ConditionCode, string>;
  message_types: Record<MessageType, string>;
  /** 被试编号 → 各任务条件（文档 3 阶拉丁方：P01—P03 只收通知，P04—P06 只收主动服务）。 */
  participant_conditions: Record<string, Record<string, ConditionCode>>;
  progress: { enabled: boolean; first: string; last: string };
  labels: Labels;
  practice: SlTask;
  tasks: SlTask[];
  questionnaire: {
    comprehension: { title: string; instruction: string; q1: { question: string; options: Option[]; skip_interference_on: string } };
    interference: { title: string; review_hint: string; anchors: string[]; sections: { title: string; items: ScaleItem[] }[];
      variants?: Record<string, { replace: Record<string, ScaleItem & { origin?: string }> }> };
    workload: { title: string; anchors: string[]; items: ScaleItem[] };
  };
  interview: { note: string; sections: { title: string; only?: MessageType; items: string[] }[] };
}
export const CONTENT_PATH = fileURLToPath(new URL('../../content/sl1117/sl-pilot-1117.json', import.meta.url));
export function loadContent(path = CONTENT_PATH): Content {
  const content = JSON.parse(readFileSync(path, 'utf8')) as Content;
  validateContent(content);
  return content;
}
/** 按 sort_value 排出的标准顺序（与 answers.order 必须一致）。 */
export const sortedIds = (t: SlTask) => [...t.notices].sort((a, b) => a.sort_value < b.sort_value ? -1 : a.sort_value > b.sort_value ? 1 : 0).map(n => n.id);
export const allTasks = (c: Content): SlTask[] => [c.practice, ...c.tasks];
export const progressNodes = (c: Content, t: SlTask) => [c.progress.first, t.progress_middle, c.progress.last];

function validateTask(c: Content, t: SlTask, errors: string[]) {
  const noticeIds = t.notices?.map(n => n.id) ?? [];
  if (!t.scenario?.trim() || !t.title?.trim()) errors.push(`${t.id} 缺少标题或情景。`);
  if (!t.progress_middle?.trim() || !t.record_title?.trim()) errors.push(`${t.id} 缺少进度条中间段名称或登记表标题。`);
  if (noticeIds.length < 2 || new Set(noticeIds).size !== noticeIds.length) errors.push(`${t.id} 信息编号缺失或重复。`);
  // 正式任务按时间排序：排序依据必须同时有日期与时刻（练习按楼层排序，不受此限）。
  if (!t.practice && t.notices?.some(n => !/^\d{2}-\d{2} \d{2}:\d{2}$/.test(n.sort_value))) errors.push(`${t.id} 排序依据必须写成「MM-DD HH:MM」（有日期也有时刻）。`);
  if (new Set(t.notices?.map(n => n.sort_value)).size !== noticeIds.length) errors.push(`${t.id} 排序依据有并列，无法确定唯一顺序。`);
  if (JSON.stringify(t.answers?.order) !== JSON.stringify(sortedIds(t))) errors.push(`${t.id} 标准顺序与排序依据不一致。`);
  const sel = t.answers?.selected ?? [];
  if (sel.length !== t.stage1?.select_count || sel.some(id => !noticeIds.includes(id))) errors.push(`${t.id} 标准选择数量或编号无效。`);
  const keys = (t.record_fields ?? []).map(f => f.key);
  if (keys.length !== 4 || new Set(keys).size !== 4) errors.push(`${t.id} 登记表必须正好 4 格且 key 不重复（T2 看第 3 格）。`);
  for (const f of t.record_fields ?? []) if (!MATCH_KINDS.includes(f.match) || !f.label?.trim() || !f.placeholder?.trim()) errors.push(`${t.id} 登记表字段 ${f.key} 无效。`);
  if (JSON.stringify(Object.keys(t.answers?.records ?? {}).map(Number).sort()) !== JSON.stringify([...sel].sort())) errors.push(`${t.id} 每条应选信息都要有登记表答案。`);
  for (const r of Object.values(t.answers?.records ?? {})) if (keys.some(k => !r[k]?.trim()) || Object.keys(r).length !== keys.length) errors.push(`${t.id} 登记表答案与字段不一致或有空项。`);
  for (const [id, alt] of Object.entries(t.answers?.accept ?? {})) {
    if (!sel.includes(Number(id))) errors.push(`${t.id} 其他写法只能给应选信息。`);
    for (const [k, list] of Object.entries(alt)) if (!keys.includes(k) || !Array.isArray(list) || list.some(x => !x?.trim())) errors.push(`${t.id} 其他写法字段 ${k} 无效。`);
  }
  if (t.practice) { if (t.messages) errors.push('练习不发眼镜信息。'); return; }
  for (const type of ['notification', 'proactive'] as const) {
    const m = t.messages?.[type];
    if (!m?.id || !m.text?.trim()) { errors.push(`${t.id} 缺少${c.message_types?.[type] ?? type}。`); continue; }
    const q = m.comprehension_q2;
    if (!q?.question || q.options?.length !== 3 || !q.options.some(o => o.key === q.correct) || !q.options.some(o => o.key === q.unsure) || q.correct === q.unsure || !q.origin?.trim()) errors.push(`${t.id} ${m.id} 的理解题第2题需要两个选项与「不记得或不确定」项及来源说明。`);
  }
}
export function validateContent(c: Content) {
  const errors: string[] = [];
  if (!/^sl-pilot-\d{4}-\d{2}-\d{2}-r\d+$/.test(c.material_version ?? '')) errors.push('material_version 必须形如 sl-pilot-2026-11-17-r1（与 pilot3sl 隔离）。');
  if (c.presentation?.display_mode !== 'tone_timed_confirmable') errors.push('presentation.display_mode 固定为 tone_timed_confirmable（提示音 + 固定时长 + 空格提前关闭）。');
  if (!Number.isInteger(c.presentation?.duration_ms) || c.presentation.duration_ms < 1000 || c.presentation.duration_ms > 60000) errors.push('presentation.duration_ms 必须是 1000—60000 的整数毫秒。');
  if (!Number.isInteger(c.timings?.T0?.delay_ms) || c.timings.T0.delay_ms! <= 0) errors.push('timings.T0.delay_ms 必须是正整数毫秒。');
  if (!c.progress?.enabled || !c.progress.first?.trim() || !c.progress.last?.trim()) errors.push('进度条必须开启并给出首尾两段名称（全部被试都有进度条）。');
  const l = c.labels;
  if (!l || (['item', 'list_title', 'list_hint', 'select_placeholder', 'origin_prefix'] as const).some(k => !l[k]?.trim()) || !l.list_hint.includes('{n}')) errors.push('页面措辞 labels 不完整（list_hint 需含 {n}）。');
  if (!c.practice?.practice) errors.push('练习题需标记 practice。');
  const ids = (c.tasks ?? []).map(t => t.id);
  if (!ids.length || new Set([...ids, c.practice?.id]).size !== ids.length + 1) errors.push('tasks 不能为空且编号不能重复。');
  for (const t of allTasks(c)) if (t) validateTask(c, t, errors);
  const messageIds = (c.tasks ?? []).flatMap(t => Object.values(t.messages ?? {}).map(m => m.id));
  if (new Set(messageIds).size !== messageIds.length) errors.push('信息编号重复。');
  // 拉丁方：每位被试只收一种信息类型；每人每种时机各一次；同一类型的被试中，每个任务每种时机各一次。
  const people = Object.entries(c.participant_conditions ?? {});
  if (!people.length) errors.push('缺少被试分配表。');
  for (const [p, row] of people) {
    if (!/^[A-Za-z0-9_-]{1,20}$/.test(p)) errors.push(`被试编号 ${p} 无效。`);
    if (Object.keys(row ?? {}).sort().join() !== [...ids].sort().join() || Object.values(row).some(x => !CONDITIONS.includes(x))) { errors.push(`${p} 的分配必须覆盖全部任务且条件有效。`); continue; }
    const parsed = Object.values(row).map(parseCondition);
    if (new Set(parsed.map(x => x.message_type)).size !== 1) errors.push(`${p} 只能收到一种信息类型。`);
    if (new Set(parsed.map(x => x.timing)).size !== ids.length || ids.length !== TIMINGS.length) errors.push(`${p} 每种时机必须各一次。`);
  }
  for (const type of ['notification', 'proactive'] as const) {
    const group = people.filter(([, row]) => row && Object.values(row).every(x => CONDITIONS.includes(x) && parseCondition(x).message_type === type));
    for (const id of ids) if (group.length && new Set(group.map(([, row]) => parseCondition(row[id]).timing)).size !== Math.min(group.length, TIMINGS.length)) errors.push(`${type} 组在 ${id} 上的时机不是拉丁方。`);
  }
  for (const code of CONDITIONS) if (!c.conditions?.[code]) errors.push(`缺少条件名称 ${code}。`);
  const q1 = c.questionnaire?.comprehension?.q1;
  if (!q1?.options?.some(o => o.key === q1.skip_interference_on)) errors.push('理解题第1题必须包含跳过干扰量表的选项。');
  if (c.questionnaire?.interference?.anchors?.length !== 7 || c.questionnaire?.workload?.anchors?.length !== 7) errors.push('两套量表必须是 7 点锚点。');
  const keys = [...(c.questionnaire?.interference?.sections ?? []).flatMap(s => s.items), ...(c.questionnaire?.workload?.items ?? [])].map(i => i.key);
  if (new Set(keys).size !== keys.length) errors.push('量表条目 key 重复。');
  for (const [type, variant] of Object.entries(c.questionnaire?.interference?.variants ?? {})) {
    if (!(type in (c.message_types ?? {}))) errors.push(`干扰量表变体 ${type} 不是有效的信息类型。`);
    for (const [from, item] of Object.entries(variant.replace ?? {})) {
      if (!keys.includes(from)) errors.push(`干扰量表变体 ${type} 替换的条目 ${from} 不存在。`);
      if (!item?.key || !item.text?.trim() || keys.includes(item.key)) errors.push(`干扰量表变体 ${type} 的新条目必须有独立 key 与题面。`);
    }
  }
  if (!c.interview?.sections?.length) errors.push('缺少访谈提纲。');
  if (errors.length) throw new Error(`SL pilot（11.17）内容无效：${errors.join('；')}`);
}
export function interferenceSections(c: Content, type: MessageType) {
  const replace = c.questionnaire.interference.variants?.[type]?.replace ?? {};
  return c.questionnaire.interference.sections.map(s => ({ title: s.title, items: s.items.map(i => replace[i.key] ? { key: replace[i.key].key, text: replace[i.key].text } : i) }));
}
export const interferenceItems = (c: Content, type: MessageType) => interferenceSections(c, type).flatMap(s => s.items);
/** 导出用：两种信息类型用到的全部干扰量表列（timeliness 与 help_still_needed 分列，不合并）。 */
export function allInterferenceKeys(c: Content): string[] {
  const out: string[] = [];
  for (const type of ['notification', 'proactive'] as const) for (const i of interferenceItems(c, type)) if (!out.includes(i.key)) out.push(i.key);
  return out;
}
