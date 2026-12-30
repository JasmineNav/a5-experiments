import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';
import { decodePcmWave, parseBank } from '../public/bank.js';
import { subtractionBanks } from '../public/subtraction.js';

const demo = new URL('../content/demo/', import.meta.url);
const bank = parseBank(await readFile(new URL('bank.json', demo), 'utf8'), 'json');
if (bank.questions.length !== 15) throw new Error('示例题库须为 15 题。');
const pcm = {
  createBuffer(channels, frames, rate) {
    const samples = Array.from({ length: channels }, () => new Float32Array(frames));
    return { duration: frames / rate, samples, getChannelData: channel => samples[channel] };
  },
};
function checkWave(wave, name) {
  assert.ok(wave?.byteLength, `${name} 缺少音频。`);
  const bytes = wave.buffer.slice(wave.byteOffset, wave.byteOffset + wave.byteLength);
  const { samples } = decodePcmWave(pcm, bytes);
  if (!samples.some(channel => channel.some(sample => sample !== 0))) throw new Error(`${name} 为静音。`);
}
for (const q of bank.questions) checkWave(await readFile(new URL(q.audio, demo)), q.id);
console.log(`语音计算自检通过：${bank.bankId}，15 道进位加法和退位减法题，15 个本地普通话 WAV 文件。`);

const subtraction = new URL('../content/subtraction/', import.meta.url);
const source = JSON.parse(await readFile(new URL('source.json', subtraction), 'utf8'));
assert.equal(source.length, subtractionBanks.length);
for (const [i, { id }] of subtractionBanks.entries()) {
  const files = unzipSync(await readFile(new URL(`${id}.zip`, subtraction)));
  const json = parseBank(strFromU8(files['bank.json']), 'json');
  const csv = parseBank(strFromU8(files['bank.csv']), 'csv');
  assert.equal(json.bankId, id);
  assert.equal(json.questions.length, 15);
  assert.deepEqual(json.questions, csv.questions);
  assert.deepEqual(json.questions.map(q => `${q.expression}=${q.answer}`), source[i].flat());
  for (const q of json.questions) {
    const [left, right] = q.expression.split('-').map(BigInt);
    assert.equal(BigInt(q.answer) + right, left, `${q.id} 逆算不通过。`);
    checkWave(files[q.audio], q.id);
  }
}
console.log('五套减法题库自检通过：75 道题的 JSON、CSV、答案及普通话 WAV 已逐题核验。');
