import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** A5 pilot 3（3）SL：练习 + SL01，排序与选择 → 登记表，任务后两个阶段分别打负荷分；不发眼镜消息。全部材料在 content/pilot3sl/pilot3sl.json。 */
export interface Notice { id: number; title: string; department: string | null; text: string; /** 只用于核对标准顺序，不在页面显示。 */ sort_value: string }
export interface RecordAnswer { name: string; date: string; time: string; location: string }
export interface StageText { heading: string; instruction: string[] }
export interface SlTask {
  id: string; title: string; practice?: boolean; scenario: string;
  stage1: StageText & { sort_label: string; select_label: string; select_hint: string; select_count: number };
  stage2: StageText;
  notices: Notice[];
  answers: { order: number[]; selected: number[]; records: Record<string, RecordAnswer> };
}
export interface ScaleItem { key: string; name: string; text: string; anchors?: string[]; direction?: string }
export interface Content {
  material_version: string; source: string;
  progress: { enabled: boolean; nodes: string[] };
  candidate_moments: {
    T0: { rule: 'sort_filled_count_reached'; n: number; description: string };
    T1: { rule: 'stage1_confirmed'; description: string };
    T2: { rule: 'record_first_input'; record: number; description: string };
  };
  record_fields: { key: keyof RecordAnswer; label: string; placeholder: string }[];
  practice: SlTask;
  tasks: SlTask[];
  questionnaire: { title: string; instruction: string; stages: { key: string; title: string }[]; anchors: string[]; items: ScaleItem[] };
  interview: string[];
  /** r2 起：被试页面上对「通知/信息」的称呼（编号前缀、列表标题等）。r1 文件没有此项，读入时补为 r1 的「通知」措辞。 */
  labels: Labels;
}
export interface Labels { item: string; list_title: string; list_hint: string; select_placeholder: string; origin_prefix: string }
/** r1（sl-pilot3-2026-11-15-r1）页面措辞，用于旧版材料与旧会话快照。 */
export const R1_LABELS: Labels = { item: '通知', list_title: '通知信息一览', list_hint: '可查看全部 {n} 条通知内容', select_placeholder: '选择通知', origin_prefix: '原始通知' };
export const labelsOf = (c: Content): Labels => c.labels ?? R1_LABELS;
export const CONTENT_PATH = fileURLToPath(new URL('../../content/pilot3sl/pilot3sl.json', import.meta.url));
export const RECORD_KEYS = ['name', 'date', 'time', 'location'] as const;

export function loadContent(path = CONTENT_PATH): Content {
  const content = JSON.parse(readFileSync(path, 'utf8')) as Content;
  content.labels ??= R1_LABELS;
  validateContent(content);
  return content;
}
/** 按 sort_value 排出的标准顺序（与 answers.order 必须一致）。 */
export const sortedIds = (t: SlTask) => [...t.notices].sort((a, b) => a.sort_value < b.sort_value ? -1 : a.sort_value > b.sort_value ? 1 : 0).map(n => n.id);

export function validateContent(c: Content) {
  const errors: string[] = [];
  if (!/^sl-pilot3-/.test(c.material_version ?? '')) errors.push('material_version 必须以 sl-pilot3- 开头。');
  if (c.progress?.nodes?.length !== 3) errors.push('进度条需要 3 个节点。');
  if (c.candidate_moments?.T0?.rule !== 'sort_filled_count_reached' || !(c.candidate_moments.T0.n >= 1)) errors.push('T0 候选时刻规则无效。');
  if (c.candidate_moments?.T1?.rule !== 'stage1_confirmed') errors.push('T1 候选时刻规则无效。');
  if (c.candidate_moments?.T2?.rule !== 'record_first_input' || !(c.candidate_moments.T2.record >= 1)) errors.push('T2 候选时刻规则无效。');
  if (JSON.stringify((c.record_fields ?? []).map(f => f.key)) !== JSON.stringify(RECORD_KEYS)) errors.push('登记表字段必须是 name/date/time/location。');
  const all = [c.practice, ...(c.tasks ?? [])];
  if (!c.practice?.practice) errors.push('练习题需标记 practice。');
  if (!c.tasks?.length) errors.push('至少需要 1 道正式任务。');
  const ids = all.map(t => t?.id);
  if (new Set(ids).size !== ids.length) errors.push('任务编号重复。');
  for (const t of all) {
    if (!t) continue;
    const noticeIds = t.notices?.map(n => n.id) ?? [];
    if (noticeIds.length < 2 || new Set(noticeIds).size !== noticeIds.length) errors.push(`${t.id} 通知编号缺失或重复。`);
    if (new Set(t.notices.map(n => n.sort_value)).size !== noticeIds.length) errors.push(`${t.id} 通知排序依据有并列，无法确定唯一顺序。`);
    if (JSON.stringify(t.answers?.order) !== JSON.stringify(sortedIds(t))) errors.push(`${t.id} 标准顺序与排序依据不一致。`);
    const sel = t.answers?.selected ?? [];
    if (sel.length !== t.stage1?.select_count || sel.some(id => !noticeIds.includes(id))) errors.push(`${t.id} 标准选择数量或编号无效。`);
    if (JSON.stringify(Object.keys(t.answers?.records ?? {}).map(Number).sort()) !== JSON.stringify([...sel].sort())) errors.push(`${t.id} 每条应选通知都要有登记表答案。`);
    for (const r of Object.values(t.answers?.records ?? {})) if (RECORD_KEYS.some(k => !r[k]?.trim())) errors.push(`${t.id} 登记表答案有空项。`);
  }
  const q = c.questionnaire;
  if (q?.anchors?.length !== 7) errors.push('量表必须是 7 点锚点。');
  if (!q?.stages?.length || !q.items?.length) errors.push('量表需要阶段与条目。');
  for (const i of q?.items ?? []) if (i.anchors && i.anchors.length !== 7) errors.push(`${i.key} 的专用锚点必须是 7 个。`);
  const keys = [...(q?.items ?? []).map(i => i.key), ...(q?.stages ?? []).map(s => s.key)];
  if (new Set(keys).size !== keys.length) errors.push('量表 key 重复。');
  const l = c.labels;
  if (!l || (['item', 'list_title', 'list_hint', 'select_placeholder', 'origin_prefix'] as const).some(k => !l[k]?.trim()) || !l.list_hint.includes('{n}')) errors.push('页面措辞 labels 不完整（list_hint 需含 {n}）。');
  if (errors.length) throw new Error(`pilot3 SL 内容无效：${errors.join('；')}`);
}
