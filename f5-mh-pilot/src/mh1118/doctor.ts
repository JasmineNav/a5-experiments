import { loadContent, loadSite, loadAudio, hasCarry } from './content.ts';
import { reduce, conditionsFor } from '../../public/mh1118/core.js';

/** 自检：材料、拉丁方、现场位置、预生成音频清单与归约器能否处理一个最小会话。 */
try {
  const content = loadContent(), site = loadSite(content), audio = loadAudio(content);
  const created = { id: 'doctor-0001', session_id: 'doctor-session', seq: 1, type: 'session_created', wall_ms: 0, mono_ms: 0, page_id: 'doctor-page', data: { participant: 'P01', content, site } };
  reduce([created]); reduce([{ ...created, data: { ...created.data, participant: 'P04' } }]);
  const counts = content.tasks.map(t => `${t.id} ${t.bank.length} 题（无进位/退位 ${t.bank.filter(q => hasCarry(q.text) === false).length} 题）`).join('、');
  console.log(`MH 材料 ${content.material_version}${content.q2_version ? `（理解题第2题 ${content.q2_version}）` : ''}：练习 ${content.practice.questions.length} 题；${counts}；答案已逐题核对。`);
  if (content.task_groups) console.log(`任务组：${Object.entries(content.task_groups).map(([k, g]) => `${k} ${g.participants.join('/')} → ${g.tasks.join('→')}`).join('；')}（${content.design?.comparison_scope}：只做组内比较）`);
  console.log(`拉丁方：${Object.keys(content.latin_square).map(p => `${p} ${conditionsFor(content, p)!.map(c => `${c.task_id}=${c.code}`).join('/')}`).join('；')}`);
  console.log(`现场位置 ${site.site_version}：${site.measured ? '已测量' : '尚未现场测量（平直路段入口与距目标5米为占位描述，不影响运行）'}`);
  console.log(`预生成音频：${audio.manifest_found ? `${Object.keys(audio.clips).length}/${audio.expected} 段可用` : `未找到 ${audio.dir}/manifest.json，全部题目用平板语音合成兜底`}${audio.problems.length ? `；清单问题：${audio.problems.join('；')}` : ''}`);
} catch (error) { console.error(`自检失败：${(error as Error).message}`); process.exitCode = 1; }
