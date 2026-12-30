import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createConnection } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

const usage = 'node usb-status-client.mjs --adb <adb路径> --serial <设备序列号> [--seconds 15]';
if (process.argv.includes('--help')) { console.log(usage); process.exit(0); }
const args = process.argv.slice(2), options = {};
for (let i = 0; i < args.length; i += 2) {
  if (!['--adb', '--serial', '--seconds'].includes(args[i]) || args[i + 1] === undefined) throw Error(usage);
  options[args[i].slice(2)] = args[i + 1];
}
const adb = options.adb ?? 'adb', serial = options.serial, seconds = Number(options.seconds ?? 15);
if (!serial || !/^[A-Za-z0-9_.:-]{1,128}$/.test(serial) || !Number.isInteger(seconds) || seconds < 1 || seconds > 3600) throw Error(usage);
const execute = promisify(execFile);
const run = async extra => (await execute(adb, ['-s', serial, ...extra], { windowsHide: true, timeout: 5000, maxBuffer: 1024 * 1024 })).stdout.trim();
let port, socket, sequence = 0, buffer = '', stopping = false;
const waiting = new Map();
function fail(error) {
  for (const p of waiting.values()) { clearTimeout(p.timer); p.reject(error); }
  waiting.clear();
}
process.on('SIGINT', () => { stopping = true; socket?.destroy(); fail(Error('用户停止')); });
function call(command, payload = {}) {
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { waiting.delete(id); reject(Error('RPC超时；不自动重发')); }, 3000);
    waiting.set(id, { resolve, reject, timer });
    socket.write(JSON.stringify({ protocol: 'a5-rayneo/1', id, command, payload }) + '\n', error => { if (error) fail(error); });
  });
}
try {
  if (await run(['get-state']) !== 'device') throw Error('ADB设备未授权或未连接');
  port = Number(await run(['forward', 'tcp:0', 'localabstract:a5-rayneo-v1']));
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('forward未返回有效端口');
  socket = createConnection({ host: '127.0.0.1', port }); socket.setEncoding('utf8'); socket.setNoDelay(true);
  socket.on('data', chunk => {
    buffer += chunk;
    try {
      if (Buffer.byteLength(buffer) > 1024 * 1024) throw Error('应答过长');
      for (let end; (end = buffer.indexOf('\n')) >= 0;) {
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
        const reply = JSON.parse(line);
        if (reply.protocol !== 'a5-rayneo/1' || !Number.isSafeInteger(reply.id)) throw Error('协议不匹配');
        const p = waiting.get(reply.id); if (!p) continue;
        clearTimeout(p.timer); waiting.delete(reply.id);
        if (reply.ok === true) p.resolve(reply); else p.reject(Error(reply.error ?? '设备拒绝请求'));
      }
    } catch (error) { fail(error); socket.destroy(); }
  });
  socket.on('error', fail); socket.on('close', () => fail(Error('USB应用通道已断开')));
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { socket.destroy(); reject(Error('连接超时')); }, 3000);
    const finish = fn => value => { clearTimeout(timer); fn(value); };
    socket.once('connect', finish(resolve)); socket.once('error', finish(reject));
    socket.once('close', finish(() => reject(Error('连接关闭'))));
  });
  const end = Date.now() + seconds * 1000;
  while (!stopping && Date.now() < end) {
    const status = await call('status');
    console.log(JSON.stringify({ time: new Date().toISOString(), connected: true, ready: status.ready, busy: status.busy,
      app_version: status.device_info?.app_version, interactive: status.device_info?.interactive }));
    await delay(1000);
  }
} catch (error) {
  if (!stopping) { console.error(`诊断失败：${error.message}`); process.exitCode = 1; }
} finally {
  fail(Error('客户端结束')); socket?.destroy();
  if (Number.isInteger(port) && port > 0 && port <= 65535) await run(['forward', '--remove', `tcp:${port}`]).catch(() => {});
}
