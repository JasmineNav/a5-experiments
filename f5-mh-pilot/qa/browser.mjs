import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { strFromU8, unzipSync } from 'fflate';

const pw = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const engine = process.env.MH_BROWSER ?? 'webkit';
const browser = await pw[engine].launch(process.env.MH_BROWSER_EXE ? { executablePath: process.env.MH_BROWSER_EXE } : {});
const server = fork(fileURLToPath(new URL('../src/server.ts', import.meta.url)), [], { env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit', 'ipc'] });
const stop = async () => { if (server.connected) { const exited = once(server, 'exit'); server.send({ type: 'a5:shutdown' }); await exited; } };
try {
  const base = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('启动测试服务超时')), 5000);
    server.once('exit', code => { clearTimeout(timer); reject(new Error(`测试服务退出：${code}`)); });
    server.stdout.on('data', chunk => {
      const url = chunk.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (url) { clearTimeout(timer); resolve(url); }
    });
  });
  const context = await browser.newContext({ ...pw.devices['iPhone 15'], acceptDownloads: true });
  const simulateAudio = process.env.MH_SIMULATE_AUDIO === '1';
  if (simulateAudio) {
    // Windows 的 Playwright WebKit 没有 Web Audio。此模式只检查界面、状态与存储，不验证声音输出。
    await context.addInitScript(() => {
      window.AudioContext = class extends EventTarget {
        state = 'suspended';
        destination = {};
        async resume() { this.state = 'running'; }
        async decodeAudioData() { throw new Error('测试仅使用 PCM 兼容路径'); }
        createBuffer(channels, frames, rate) {
          const samples = Array.from({ length: channels }, () => new Float32Array(frames));
          return { length: frames, duration: frames / rate, numberOfChannels: channels, getChannelData: i => samples[i] };
        }
        createBufferSource() {
          let timer;
          return { connect() {}, disconnect() {}, start() { timer = setTimeout(() => this.onended?.(), this.buffer.duration * 1000); }, stop() { clearTimeout(timer); } };
        }
      };
    });
  }
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', entry => { if (entry.type() === 'error') console.log('浏览器：', entry.text()); });
  const status = text => page.waitForFunction(value => document.querySelector('#answer').textContent.includes(value), text);
  const dialog = (reason, result) => async () => {
    if (result) await page.locator('#review-result').selectOption(result);
    await page.locator('#reason').fill(reason);
    await page.locator('#action-form button[type=submit]').click();
  };
  const awaitReady = () => page.waitForFunction(() => document.querySelector('#offline').textContent.includes('已准备离线重开'));
  await page.goto(`${base}/ipad.html`);
  assert.equal(new URL(page.url()).pathname, '/ipad');
  await awaitReady();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.locator('#audio-check').click();
  await page.waitForFunction(() => document.querySelector('#message').textContent.includes('试听已结束'));
  assert.equal(await page.evaluate(() => !navigator.audioSession || navigator.audioSession.type === 'playback'), true);
  await page.locator('#demo').click();
  await page.waitForFunction(() => document.querySelector('#bank-id').value === 'MH-DEMO-01' || document.querySelector('#message').hasAttribute('data-error'));
  assert.equal(await page.locator('#bank-id').inputValue(), 'MH-DEMO-01', await page.locator('#message').textContent());
  await stop(); // 真正停止服务，后续播题、导出与重开不得依赖网络请求。
  await page.locator('#subtraction-banks').click();
  await page.waitForFunction(() => document.querySelector('#message').textContent.includes('5 套减法题及音频已保存在本机') || document.querySelector('#message').hasAttribute('data-error'));
  assert.equal(await page.locator('#bank option[value^="builtin-MH-SUB-"]').count(), 5, await page.locator('#message').textContent());
  assert.equal(await page.locator('#bank-id').inputValue(), 'MH-SUB-01');
  await page.locator('#demo').click();
  await page.locator('#participant').fill('QA-P01');
  await page.locator('#route').fill('QA-R01');
  await page.locator('#plan').fill('3');
  await page.locator('#start').click();
  await status('正在播报');
  assert.equal(await page.locator('#scoring').isVisible(), false);
  await status('等待作答');
  assert.equal(await page.locator('#play').textContent(), '重播本题');
  await page.locator('#play').click();
  await status('正在播报');
  assert.equal(await page.locator('#scoring').isVisible(), false);
  await status('等待作答');
  assert.match(await page.locator('#presented').textContent(), /^1\s*\/\s*3$/);
  await page.locator('[data-score=incorrect]').click();
  await status('即将自动播报');
  await status('正在播报');
  assert.match(await page.locator('#phase').textContent(), /M02/);
  await page.locator('#pause').click();
  await status('路线已暂停');
  const pausedTime = await page.locator('#timer').textContent();
  await page.locator('#paused-audio-check').click();
  await page.waitForFunction(() => document.querySelector('#message').textContent.includes('试听已结束'));
  assert.equal(await page.locator('#timer').textContent(), pausedTime);
  await page.locator('#pause-reason').click();
  await dialog('楼梯通行测试')();
  await page.locator('#stairs').click();
  await page.locator('#pause').click();
  await dialog('恢复测试')();
  await status('等待播报');
  await page.locator('#skip').click();
  await dialog('暂停后的测试跳过')();
  await page.locator('#play').click();
  await status('等待作答');
  await page.locator('[data-score=correct]').click();
  await page.locator('#stairs').click();
  await page.locator('#target').click();
  const autoDownload = page.waitForEvent('download', { timeout: 5000 }).catch(() => null);
  await page.locator('#finish').click();
  await page.locator('#zip').waitFor({ state: 'visible' });
  let downloaded = await autoDownload;
  if (!downloaded) [downloaded] = await Promise.all([page.waitForEvent('download'), page.locator('#zip').click()]);
  const files = unzipSync(new Uint8Array(await readFile(await downloaded.path())));
  const events = strFromU8(files['events.csv']);
  assert.match(events, /play_interrupted/);
  assert.match(events, /pause_reason_recorded/);
  assert.match(events, /target_room_confirmed/);
  assert.match(events, /stairs_entered/);
  assert.match(events, /stairs_exited/);
  assert.match(events, /task_completed/);
  const records = events.trimEnd().split('\r\n').slice(1).map(line => line.split(','));
  assert.deepEqual(records.filter(row => row[6] === 'play_ended' && row[9] === 'M01').map(row => row[10]), ['1', '2']);
  const firstScore = records.find(row => row[6] === 'question_scored' && row[9] === 'M01');
  const secondPlay = records.find(row => row[6] === 'play_started' && row[9] === 'M02');
  const interval = Date.parse(secondPlay[7]) - Date.parse(firstScore[7]);
  assert.ok(interval >= 1450 && interval <= 2300, `评分至下一题播放：${interval} ms`);
  await page.getByRole('button', { name: '复核', exact: true }).first().click();
  await dialog('复核测试', 'correct')();
  await page.waitForFunction(() => document.querySelector('#message').textContent.includes('已保存复核结果'));
  const reopened = await page.reload();
  assert.equal(reopened.fromServiceWorker(), true, '跳转后的平板入口须能离线重开');
  const legacy = await page.goto(`${base}/ipad.html`);
  assert.equal(legacy.fromServiceWorker(), true, '原二维码地址也须能离线重开');
  await awaitReady();
  await page.locator('#open').click();
  await page.locator('#review-list .review-row').first().waitFor({ state: 'visible' });
  assert.match(await page.locator('#review-list').textContent(), /原评：错误｜复核：正确/);
  assert.equal(await page.locator('#rate').textContent(), '100%');
  await page.locator('#new').click();
  assert.equal(await page.locator('#bank option[value^="builtin-MH-SUB-"]').count(), 5);
  await page.locator('#bank').selectOption('builtin-MH-SUB-01-v1');
  await page.locator('#participant').fill('QA-SUB');
  await page.locator('#route').fill('QA-R02');
  await page.locator('#plan').fill('1');
  await page.locator('#start').click();
  await status('标准答案：62');
  assert.match(await page.locator('#phase').textContent(), /MH-SUB-01-01/);
  await page.locator('[data-score=correct]').click();
  await page.locator('#finish').click();
  await page.locator('#new').click();
  await page.locator('summary').click();
  await page.locator('#import-form button').click();
  await page.waitForFunction(() => document.querySelector('#message').textContent.includes('请选择 CSV 或 JSON'));
  const csv = 'id,expression,answer,type,audio\nX1,47+28,75,carry_add,M01.wav\nX2,72-38,34,borrow_subtract,M02.wav\n';
  await page.locator('#bank-file').setInputFiles({ name: 'QA.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.locator('#audio-files').setInputFiles(['M01.wav', 'M02.wav'].map(name => fileURLToPath(new URL(`../content/demo/audio/${name}`, import.meta.url))));
  await page.locator('#import-form button').click();
  await page.waitForFunction(() => document.querySelector('#bank-id').value === 'QA');
  assert.deepEqual(errors, []);
  console.log(`${engine}（iPhone 视口${simulateAudio ? '，模拟音频事件' : ''}）通过：停服后自动连播间隔 ${interval} ms；暂停、评分、楼梯、目标确认、ZIP 导出、复核、离线重开和 CSV/音频导入。`);
} finally {
  await stop();
  await browser.close();
}
