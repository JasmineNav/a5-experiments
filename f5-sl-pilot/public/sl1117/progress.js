/** SL pilot（11.17）进度条：三段（整理信息顺序 / 按任务命名的筛选段 / 填写登记表），每段内部随操作推进；练习与正式任务、全部被试都显示。被试页与测试共用。 */
const AFTER = ['submitted', 'comprehension', 'interference', 'workload', 'done'];
export function progressOf(view) {
  const n = view.task.notices.length, need = view.task.stage1.select_count;
  if (AFTER.includes(view.stage)) return { segments: [1, 1, 1], value: 100 };
  if (view.stage === 'scenario') return { segments: [0, 0, 0], value: 0 };
  if (view.stage === 'stage1') {
    const filled = new Set((view.order ?? []).filter(x => x !== null)).size;
    const segments = [Math.min(1, filled / n), Math.min(1, (view.selected ?? []).length / need), 0];
    return { segments, value: round(segments) };
  }
  const records = view.records ?? [], keys = (view.record_fields ?? []).map(f => f.key);
  const total = records.length * keys.length, done = records.reduce((s, r) => s + keys.filter(k => String(r.values[k] ?? '').trim()).length, 0);
  const segments = [1, 1, total ? done / total : 0];
  return { segments, value: round(segments) };
}
const round = segments => Math.round(segments.reduce((a, b) => a + b, 0) / segments.length * 1000) / 10;
