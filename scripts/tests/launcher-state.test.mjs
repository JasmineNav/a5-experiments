import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rename, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { saveLauncherState } from '../launcher-state.mjs';

test('状态文件被临时占用时重试原子替换，等待期间仍能读取完整旧状态', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'a5 状态重试 ')), path = join(directory, 'state.json');
  try {
    await writeFile(path, JSON.stringify({ status: 'starting' }));
    let attempts = 0; const waits = [];
    await saveLauncherState(path, { status: 'running' }, {
      renameFile: async (from, to) => { if (++attempts <= 2) throw Object.assign(new Error('文件暂被占用'), { code: 'EPERM' }); await rename(from, to); },
      wait: async ms => { waits.push(ms); assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { status: 'starting' }); },
    });
    assert.equal(attempts, 3); assert.deepEqual(waits, [25, 50]);
    assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { status: 'running' });
    assert.deepEqual(await readdir(directory), ['state.json']);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('永久替换失败在有限重试后报错并保留旧状态，其他错误立即上报', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'a5 状态失败 ')), path = join(directory, 'state.json');
  try {
    await writeFile(path, JSON.stringify({ status: 'starting' }));
    for (const [code, expected] of [['EACCES', 9], ['ENOSPC', 1]]) {
      let attempts = 0;
      await assert.rejects(saveLauncherState(path, { status: 'running' }, {
        renameFile: async () => { attempts++; throw Object.assign(new Error(code), { code }); }, wait: async () => {},
      }), { code });
      assert.equal(attempts, expected);
      assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { status: 'starting' });
      assert.deepEqual(await readdir(directory), ['state.json']);
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});
