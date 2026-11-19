import { mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { SharedGlassesAdapter } from '@a5/glasses/adapters/shared-glasses.ts';
import { MockGlassesAdapter } from '@a5/glasses/adapters/mock-glasses.ts';
import type { GlassesAdapter } from '@a5/glasses/contracts.ts';
import { Mh1118Store } from './store.ts';
import { createMh1118App } from './app.ts';
import { lanUrls } from '../app.ts';
import { loadAudio, loadContent, loadSite } from './content.ts';

/**
 * A5 MH pilot 入口（11.18 起；当前默认材料 11.19：P01—P03 做 MH01—MH03，P04—P06 做 MH04—MH06）：默认端口 5181，监听地址 HOST（默认 0.0.0.0，平板经局域网访问；只在本机用可设 HOST=127.0.0.1）。
 * 独立数据目录 runtime/mh-pilot-1118；眼镜默认 Mock，真机用 A5_GLASSES_MODE=device + A5_GLASSES_SERIAL。按用户的局域网规则不加登录或配对。
 */
const port = Number(process.env.PORT ?? 5181);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT必须是0—65535的整数。');
const host = process.env.HOST ?? '0.0.0.0';
const content = loadContent(), site = loadSite(content), audio = loadAudio(content);
const mode = process.env.A5_GLASSES_MODE ?? 'mock';
if (!['mock', 'device'].includes(mode)) throw new Error('A5_GLASSES_MODE 只能是 mock 或 device。');
if (process.env.A5_CARD_STYLE && !['off', 'show_text'].includes(process.env.A5_CARD_STYLE)) throw new Error('MH pilot 固定用 show_text 默认样式，请去掉 A5_CARD_STYLE。');
const serial = process.env.A5_GLASSES_SERIAL ?? '';
const adapter: GlassesAdapter = mode === 'mock' ? new MockGlassesAdapter()
  : new SharedGlassesAdapter(serial, { adb: process.env.A5_ADB_PATH, identity: process.env.A5_DEVICE_IDENTITY === 'hardware' ? 'hardware' : 'adb', durationsMs: [content.presentation.duration_ms] });
const runtime = resolve(process.env.A5_MH1118_RUNTIME_DIR ?? join(process.env.A5_RUNTIME_DIR ?? join(import.meta.dirname, '../../runtime'), 'mh-pilot-1118'));
await mkdir(runtime, { recursive: true });
const store = new Mh1118Store(join(runtime, 'mh-pilot-1118.sqlite'), content, adapter);
if (mode === 'device') await adapter.probe?.().catch(error => console.error('眼镜探测失败：', error instanceof Error ? error.message : error));
const server = createMh1118App(store, content, site, audio, { port: () => { const a = server.address(); return typeof a === 'object' && a ? a.port : port; }, host, mode });
const ticker = setInterval(() => store.pollDevice(), 1000); ticker.unref();
let stopping = false;
function shutdown() {
  if (stopping) return; stopping = true; clearInterval(ticker);
  server.closeIdleConnections();
  server.close(() => { void store.close().then(() => adapter.close?.()).finally(() => { if (process.connected) process.disconnect?.(); }); });
}
server.on('error', error => { console.error('MH pilot 启动失败：', error.message); clearInterval(ticker); void store.close(); process.exitCode = 1; });
server.listen(port, host, () => {
  const actual = (server.address() as { port: number }).port;
  console.log(`A5 MH pilot（材料 ${content.material_version}）：本机操作台 http://127.0.0.1:${actual}/   后台 http://127.0.0.1:${actual}/admin`);
  if (host !== '127.0.0.1' && host !== 'localhost') for (const item of lanUrls(actual)) console.log(`平板（${item.name}）：${item.url}`);
  console.log(`监听 ${host}:${actual}；独立数据库：${join(runtime, 'mh-pilot-1118.sqlite')}；材料 ${content.material_version}${content.q2_version ? `（理解题第2题 ${content.q2_version}）` : ''}；现场位置 ${site.site_version}${site.measured ? '' : '（尚未现场测量）'}`);
  console.log(`预生成音频：${audio.manifest_found ? `${Object.keys(audio.clips).length}/${audio.expected} 段可用` : '未找到 manifest.json'}（${audio.dir}）；缺少的题目用平板语音合成兜底。${audio.problems.length ? ` 清单问题 ${audio.problems.length} 条，见后台。` : ''}`);
  console.log(mode === 'mock' ? '眼镜：Mock 模式，只用于开发与流程预演，不产生眼镜呈现证据。' : `眼镜：共享显示端真机模式，序列号 ${serial || '未设置 A5_GLASSES_SERIAL'}；硬件呈现需现场验收。`);
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, shutdown);
process.on('message', message => { if (typeof message === 'object' && message !== null && 'type' in message && message.type === 'a5:shutdown') shutdown(); });
if (process.connected) process.on('disconnect', shutdown);
