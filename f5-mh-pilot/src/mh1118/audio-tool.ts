import { writeFileSync, readdirSync, readFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { loadContent, loadAudio, expectedClips, AUDIO_ROOT } from './content.ts';

/**
 * 预生成音频工具（MH pilot 11.18 起；按当前默认材料的版本文件夹工作）。
 *   list      写出 audio/<材料版本>/clips.tsv：每段的编号、建议文件名与应朗读的文字，交给语音合成。
 *   manifest  扫描 audio/<材料版本>/ 下名为「<编号>.<扩展名>」的文件，计算 sha256，写出 manifest.json。
 *   check     按服务器同样的规则核对 manifest.json，列出可用段数与问题。
 * 选项：--ext mp3（默认）  --voice "音色名"  --generator "生成工具/版本"  --root <audio 根目录>
 */
const { positionals, values } = parseArgs({ allowPositionals: true, options: { ext: { type: 'string', default: 'mp3' }, voice: { type: 'string' }, generator: { type: 'string' }, root: { type: 'string' } } });
const content = loadContent(); const root = values.root ?? AUDIO_ROOT; const dir = join(root, content.material_version);
const expected = expectedClips(content); const cmd = positionals[0] ?? 'check';
mkdirSync(dir, { recursive: true });
if (cmd === 'list') {
  const lines = ['id\tfile\ttext', ...[...expected].map(([id, text]) => `${id}\t${id}.${values.ext}\t${text}`)];
  writeFileSync(join(dir, 'clips.tsv'), lines.join('\n') + '\n'); console.log(`已写出 ${join(dir, 'clips.tsv')}（${expected.size} 段）`);
} else if (cmd === 'manifest') {
  const files = new Set(readdirSync(dir));
  const clips = [...expected].filter(([id]) => files.has(`${id}.${values.ext}`)).map(([id, text]) => {
    const file = `${id}.${values.ext}`; return { id, file, text, sha256: createHash('sha256').update(readFileSync(join(dir, file))).digest('hex') };
  });
  const manifest = { material_version: content.material_version, voice: values.voice ?? null, generator: values.generator ?? null, format: values.ext, generated_at: new Date().toISOString(),
    gap_rule: '下一题在上一段音频播完满 3000 毫秒且实验员已记录后播放', clips };
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  const missing = [...expected.keys()].filter(id => !files.has(`${id}.${values.ext}`));
  console.log(`已写出 manifest.json：${clips.length}/${expected.size} 段${missing.length ? `；缺少 ${missing.join('、')}（将用平板语音合成兜底）` : ''}`);
} else if (cmd === 'check') {
  const a = loadAudio(content, root);
  console.log(a.manifest_found ? `可用 ${Object.keys(a.clips).length}/${a.expected} 段${a.problems.length ? `；问题：\n- ${a.problems.join('\n- ')}` : ''}` : `没有 ${join(dir, 'manifest.json')}${existsSync(dir) ? '' : '（目录不存在）'}`);
} else { console.error('用法：node src/mh1118/audio-tool.ts list|manifest|check [--ext mp3] [--voice 名称] [--generator 工具]'); process.exitCode = 1; }
