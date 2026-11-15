import { loadContent, loadSite, knownVersions } from './content.ts';
import { reduce } from '../public/pilot4mh/core.js';

/** 自检：材料、现场位置配置、存档版本与归约器能否处理一个最小会话。 */
try {
  const content = loadContent(), site = loadSite();
  const created = { id: 'doctor-0001', session_id: 'doctor-session', seq: 1, type: 'session_created', wall_ms: 0, mono_ms: 0, page_id: 'doctor-page', data: { participant: 'P00', content, site } };
  reduce([created]);
  console.log(`MH01 材料 ${content.material_version}：练习 ${content.practice.questions.length} 题、正式 ${content.bank.questions.length} 题，答案已逐题核对；问卷 ${content.questionnaire.items.length} 项（${content.questionnaire.scale} 点）。`);
  console.log(`已知材料版本：${[...knownVersions(content)].join('、')}`);
  console.log(`现场位置 ${site.site_version}：${site.measured ? '已测量' : '尚未现场测量（T0 点与平直路段入口为占位描述，不影响运行）'}`);
} catch (error) { console.error(`自检失败：${(error as Error).message}`); process.exitCode = 1; }
