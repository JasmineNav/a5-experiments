import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { zipSync } from 'fflate';
import { parseBank } from '../public/bank.js';
import { subtractionBanks } from '../public/subtraction.js';

const root = join(import.meta.dirname, '..');
const content = join(root, 'content', 'subtraction');
const output = join(root, 'exports');
const source = JSON.parse(await readFile(join(content, 'source.json'), 'utf8'));
const columns = ['id', 'expression', 'answer', 'type', 'audio'];
const toCsv = rows => '\uFEFF' + rows.map(row => row.join(',')).join('\r\n') + '\r\n';
const temporaryRoot = await realpath(tmpdir());
const temp = await mkdtemp(join(temporaryRoot, 'a5-mh-subtraction-'));
const exported = {};
const answers = [['bank_id', ...columns.slice(0, -1)]];

try {
  if (source.length !== subtractionBanks.length) throw new Error('题库套数与原稿不一致。');
  for (const [i, { id }] of subtractionBanks.entries()) {
    const rows = source[i];
    if (rows.map(row => row.length).join(',') !== '4,4,4,3') throw new Error(`${id} 的原图应有 4、4、4、3 道题。`);
    const questions = rows.flat().map((entry, j) => {
      const match = /^(100|[1-9]\d)-([1-9]\d)=(\d+)$/.exec(entry);
      if (!match) throw new Error(`${id} 题目格式无效：${entry}`);
      const [, left, right, answer] = match;
      if (BigInt(answer) + BigInt(right) !== BigInt(left)) throw new Error(`${id} 答案逆算失败：${entry}`);
      const borrow = Number(left) === 100 || Number(left.at(-1)) < Number(right.at(-1));
      const questionId = `${id}-${String(j + 1).padStart(2, '0')}`;
      return { id: questionId, expression: `${left}-${right}`, answer: Number(answer), type: borrow ? 'borrow_subtract' : 'plain_subtract', audio: `audio/${questionId}.wav` };
    });
    const bank = JSON.stringify({ bank_id: id, questions }, null, 2) + '\n';
    const csv = toCsv([columns, ...questions.map(question => columns.map(column => question[column]))]);
    parseBank(bank, 'json');
    parseBank(csv, 'csv');

    const bankRoot = join(temp, id);
    await mkdir(bankRoot);
    const bankPath = join(bankRoot, 'bank.json');
    await writeFile(bankPath, bank);
    const speech = spawnSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned',
      '-File', join(import.meta.dirname, 'build-demo-audio.ps1'), '-BankPath', bankPath,
    ], { stdio: 'inherit' });
    if (speech.status !== 0) throw speech.error ?? new Error(`${id} 语音生成失败。`);
    const files = { 'bank.json': Buffer.from(bank), 'bank.csv': Buffer.from(csv) };
    for (const question of questions) {
      files[question.audio] = await readFile(join(bankRoot, question.audio));
      answers.push([id, ...columns.slice(0, -1).map(column => question[column])]);
    }
    await writeFile(join(content, `${id}.zip`), zipSync(files));
    for (const [name, data] of Object.entries(files)) exported[`${id}/${name}`] = data;
    console.log(`${id}：${questions.length} 道题验算通过，普通话音频已生成。`);
  }
  await mkdir(output, { recursive: true });
  exported['answers.csv'] = Buffer.from(toCsv(answers));
  await writeFile(join(output, '五套减法题库.zip'), zipSync(exported));
} finally {
  const target = await realpath(temp);
  if (dirname(target) === temporaryRoot && target === temp) await rm(target, { recursive: true });
}
