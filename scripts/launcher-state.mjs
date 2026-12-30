import { writeFile, rename, rm } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

/** Windows 读取或扫描状态文件时可能暂时拒绝替换；有限重试，并始终保留原文件直到原子替换成功。 */
export async function saveLauncherState(path, state, { renameFile = rename, wait = delay } = {}) {
  const temporary = `${path}.${process.pid}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 });
    for (let attempt = 0; ; attempt++) {
      try { await renameFile(temporary, path); return; }
      catch (error) {
        if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt >= 8) throw error;
        await wait(25 * (attempt + 1));
      }
    }
  } finally { await rm(temporary, { force: true }).catch(() => {}); }
}
