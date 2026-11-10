import assert from 'node:assert/strict';
import { createServer, type Socket } from 'node:net';
import { createHash, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { SharedGlassesAdapter, cardOptionFromEnv, cardPayload, type CardOption } from '@a5/glasses/adapters/shared-glasses.ts';
import { PreSendError } from '@a5/glasses/contracts.ts';
import type { GlassesRequest } from '@a5/desktop/contracts.ts';

// 可选设备端卡片（glasses-display 2.4.0 show_card）；默认关闭，仍走 show_text。真实 TCP 帧，不替代真机验收。
const STYLE = 'act_card_f0_revised';
const cardStyles = (fonts = true) => [{ id: STYLE, version: 'act_card_f0_revised-v1', font_family: 'PICO Sans SC', fonts: [], fonts_bundled: fonts, font_source: 'apk_res_font', style_params: {}, body_max_lines: 7, title_max_lines: 1, truncation: 'ellipsis_end' }];
async function bridge(card: CardOption | null, device: { commands?: string[]; fonts?: boolean } = {}) {
  const payloads: { command: string; payload: Record<string, unknown> }[] = [], sockets = new Set<Socket>();
  let badLayout = false;
  const server = createServer(socket => {
    sockets.add(socket); socket.on('close', () => sockets.delete(socket)); socket.on('error', () => {});
    socket.setEncoding('utf8'); let buffer = '';
    socket.on('data', data => {
      buffer += data;
      for (let end; (end = buffer.indexOf('\n')) >= 0;) {
        const req = JSON.parse(buffer.slice(0, end)); buffer = buffer.slice(end + 1);
        let value: Record<string, unknown> = {};
        if (req.command === 'status') value = { ready: true, busy: false, ledger_id: 'L', capabilities: { commands: device.commands ?? ['show_text', 'show_card', 'confirm', 'cancel'], display_modes: ['timed', 'confirm_until_ack'], text_duration_ms: { min: 1000, max: 60000 }, tone: true, tone_presets: ['notification'], ...(device.commands ? {} : { card_styles: cardStyles(device.fonts ?? true) }) } };
        else if (req.command === 'events') value = { ledger_id: 'L', events: [] };
        else if (req.command === 'show_text' || req.command === 'show_card') {
          payloads.push({ command: req.command, payload: req.payload });
          const p = req.payload, text = req.command === 'show_card' ? `${p.title}\n${p.body}` : p.text;
          const eye = { render_type: 'card', style_id: STYLE, body_lines: 2 };
          value = { request_id: p.request_id, deduplicated: false, text_sha256: createHash('sha256').update(text).digest('hex'), ...(req.command === 'show_card' ? { layout: { left: eye, right: badLayout ? { ...eye, style_id: 'other' } : eye } } : {}) };
        }
        socket.write(JSON.stringify({ protocol: 'glasses-display/2', id: req.id, ok: true, ...value }) + '\n');
      }
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const adapter = new SharedGlassesAdapter('test-usb', { run: async (_file, args) => args.includes('tcp:0') ? `${port}\n` : '', card });
  await adapter.probe();
  return { adapter, payloads, badLayout: () => { badLayout = true; },
    async close() { await adapter.close(); for (const s of sockets) s.destroy(); await new Promise<void>(r => server.close(() => r())); } };
}
const request = (): GlassesRequest => ({ request_id: randomUUID(), session_id: 's', participant_id: '000', stage_id: 'SH01', message_id: 'N01', text: '线上方案评审会，调整为13:30开始。', duration_ms: 11000, display_mode: 'tone_8500', device_id: 'adb:test-usb' });

test('环境变量：默认关闭（show_text）；开启必须给单行标题，其他值启动即报错', () => {
  assert.equal(cardOptionFromEnv({}), null);
  assert.equal(cardOptionFromEnv({ A5_CARD_STYLE: 'off' }), null);
  assert.equal(cardOptionFromEnv({ A5_CARD_STYLE: 'show_text' }), null);
  assert.deepEqual(cardOptionFromEnv({ A5_CARD_STYLE: STYLE, A5_CARD_TITLE: ' 日程提醒 ' }), { style_id: STYLE, title: '日程提醒' });
  assert.throws(() => cardOptionFromEnv({ A5_CARD_STYLE: STYLE }), /A5_CARD_TITLE/);
  assert.throws(() => cardOptionFromEnv({ A5_CARD_STYLE: STYLE, A5_CARD_TITLE: 'a\nb' }), /A5_CARD_TITLE/);
  assert.throws(() => cardOptionFromEnv({ A5_CARD_STYLE: 'glass' }), /只能是/);
});

test('默认仍发 show_text，不发 show_card', async () => {
  const b = await bridge(null);
  try {
    assert.equal(b.adapter.card, null); assert.equal(b.adapter.cardSupport(), null);
    assert.equal((await b.adapter.send(request())).status, 'accepted');
    assert.deepEqual(b.payloads.map(p => p.command), ['show_text']);
  } finally { await b.close(); }
});

test('开启后发 show_card：正文=刺激文字、标题来自配置、显示参数与提示音同 show_text；核对 text_sha256 与双眼样式', async () => {
  const card = { style_id: STYLE, title: '日程提醒' } as const, b = await bridge(card);
  try {
    assert.deepEqual(b.adapter.cardSupport(), { style_id: STYLE, supported: true, reason: null });
    const r = request();
    assert.equal((await b.adapter.send(r)).status, 'accepted');
    const sent = b.payloads[0]!;
    assert.equal(sent.command, 'show_card'); assert.deepEqual(sent.payload, JSON.parse(JSON.stringify(cardPayload(r, card))));
    assert.equal(sent.payload.style_id, STYLE); assert.equal(sent.payload.title, '日程提醒'); assert.equal(sent.payload.body, r.text);
    assert.equal(sent.payload.display_mode, 'timed'); assert.deepEqual(sent.payload.tone, { preset: 'notification', duration_ms: 983, volume: 1 }); assert.ok(!('text' in sent.payload));
    b.badLayout();
    assert.equal((await b.adapter.send(request())).error, 'device_card_receipt_mismatch');
  } finally { await b.close(); }
});

test('开启后显示端不能画卡片（旧 APK / 字体缺失）：发送前拒绝，不回退 show_text', async () => {
  for (const device of [{ commands: ['show_text', 'confirm', 'cancel'] }, { fonts: false }]) {
    const b = await bridge({ style_id: STYLE, title: '日程提醒' }, device);
    try {
      assert.equal(b.adapter.cardSupport()?.supported, false);
      await assert.rejects(b.adapter.send(request()), (e: unknown) => e instanceof PreSendError && /show_card_unsupported|card_font_missing/.test(e.message));
      assert.equal(b.payloads.length, 0);
    } finally { await b.close(); }
  }
});
