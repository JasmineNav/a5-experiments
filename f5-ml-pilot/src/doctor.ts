import { loadContent, loadSite } from './content.ts';
import { reduce, conditionsFor } from '../public/ml1120/core.js';

/** 自检：材料、理解题第2题、拉丁方、现场位置与归约器能否处理一个最小会话。 */
try {
  const content = loadContent(), site = loadSite(content);
  const created = { id: 'doctor-0001', session_id: 'doctor-session', seq: 1, type: 'session_created', wall_ms: 0, mono_ms: 0, page_id: 'doctor-page', data: { participant: 'P01', content, site } };
  reduce([created]); reduce([{ ...created, data: { ...created.data, participant: 'P04' } }]);
  console.log(`ML 材料 ${content.material_version}（理解题第2题 ${content.q2_version}）：${content.tasks.map(t => `${t.id} ${t.route.start}→${t.route.target1}→${t.route.target2}`).join('；')}`);
  console.log(`任务组：${Object.entries(content.task_groups).map(([k, g]) => `${k} ${g.participants.join('/')} → ${g.tasks.join('→')}`).join('；')}（${content.design.comparison_scope}：只做组内比较）`);
  console.log(`拉丁方：${Object.keys(content.latin_square).map(p => `${p} ${conditionsFor(content, p)!.map(c => `${c.task_id}=${c.code}`).join('/')}`).join('；')}`);
  console.log(`T0：出发后 ${content.timing.t0_after_start_ms / 1000} 秒（不含暂停）自动发送；晚于 ${content.timing.t0_max_late_ms / 1000} 秒不发。`);
  console.log(`现场位置 ${site.site_version}：${site.measured ? '已测量' : '尚未现场确定（路标、平直路段入口与距目标5米为占位描述，不影响运行）'}`);
} catch (error) { console.error(`自检失败：${(error as Error).message}`); process.exitCode = 1; }
