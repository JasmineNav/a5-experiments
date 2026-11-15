/**
 * SH 正式版（sh-formal-2026-11-15）浏览器与服务器共用的填写判定与进度计算；只检查格式，不判断答案正确性。
 * 费用格式按任务：two_decimals（万元任务，必须两位小数，如 16.97）；up_to_two_decimals（元任务，整数或最多两位小数，如 539、465.5、465.50）。
 */
export const fields = ['qualified', 'A', 'B', 'C', 'D'];
export const plans = ['A', 'B', 'C', 'D'];
export const feeFormats = ['two_decimals', 'up_to_two_decimals'];
export function feeFilled(value, format = 'two_decimals') {
  if (typeof value !== 'string') return false;
  const text = value.trim();
  const ok = format === 'up_to_two_decimals' ? /^\d+(?:\.\d{1,2})?$/.test(text) : /^\d+\.\d{2}$/.test(text);
  return ok && Number.isFinite(Number(text));
}
export function planSelection(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim().toUpperCase();
  if (!/^[ABCD\s,，、;；]+$/.test(text)) return null;
  const selected = [...new Set(text.replace(/[^ABCD]/g, '').split(''))].sort();
  return selected.length ? selected : null;
}
export function filledState(answers, format = 'two_decimals') {
  return Object.fromEntries(fields.map(f => [f, f === 'qualified' ? planSelection(answers?.[f]) !== null : feeFilled(answers?.[f], format)]));
}
const SUBMITTED = ['submitted', 'comprehension', 'interference', 'workload', 'done'];
/**
 * 任务内进度（参照 SL pilot 3（3）的三段式进度条）：
 * 第1段「计算总费用」：计算页每填好 1 个方案的总费用走 1/4；
 * 第2段「选出合格方案」：计算页勾选了至少 1 个合格方案即满格；
 * 第3段「填写并提交表单」：表单页每填好 1 项（合格方案编号 + 4 项费用）走 1/5；提交后三段全满。
 * 情景页为 0；任务要求页（含从计算页返回）按计算页已填内容显示；2 秒过渡时前两段满、第三段为 0。数值只表示操作进度，不表示答案正确。
 */
export function progressOf(stage, compute, transcription, format = 'two_decimals') {
  if (SUBMITTED.includes(stage)) return { segments: [1, 1, 1], value: 100, submitted: true, means_correct: false };
  if (stage === 'scenario') return { segments: [0, 0, 0], value: 0, submitted: false, means_correct: false };
  let segments;
  if (stage === 'transcribe') {
    const f = filledState(transcription, format), done = fields.filter(k => f[k]).length;
    segments = [1, 1, done / fields.length];
  } else if (stage === 'loading') segments = [1, 1, 0];
  else {
    const f = filledState(compute, format);
    segments = [plans.filter(k => f[k]).length / plans.length, f.qualified ? 1 : 0, 0];
  }
  return { segments, value: Math.round(segments.reduce((a, b) => a + b, 0) / 3 * 1000) / 10, submitted: false, means_correct: false };
}
