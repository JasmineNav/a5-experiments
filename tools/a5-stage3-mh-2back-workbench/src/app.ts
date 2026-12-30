import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  ALLOWED_PARTICIPANTS,
  DEMO_STAGE1_DIGITS,
  DEMO_STAGE2_DIGITS,
  DISCLOSURE_TEXTS,
  DISPLAY_DURATION_MS,
  ET0_DISPATCH_MS,
  ET2_DISPATCH_MS,
  EXPERIMENT_ID,
  GUIDANCE_PARAGRAPHS,
  HIDE_RECEIPT_TIMEOUT_MS,
  INTERVIEW_PROMPTS,
  MATERIAL_VERSION,
  NASA_TLX_ITEMS,
  NASA_TLX_TITLE,
  Q1_OPTIONS,
  Q2_OPTIONS,
  Q3_OPTIONS,
  Q4_OPTIONS,
  READY_CUE_MS,
  RT_WINDOW_MAX_MS,
  RT_WINDOW_MIN_MS,
  STAGE1_END_MS,
  STAGE2_LEAD_AFTER_N_MS,
  STARTUP_LEAD_MS,
  DIGIT_INTERVAL_MS,
  DIGITS_PER_STAGE,
  materialHash,
} from './content.ts';
import {
  INFO_SUMMARY_HEADERS,
  NBACK_DIGITS_HEADERS,
  POST_SESSION_TLX_HEADERS,
  TRIALS_SUMMARY_HEADERS,
  buildFullExportJson,
  buildInfoSummaryRows,
  buildNbackDigitsRows,
  buildPostSessionTlxRows,
  buildRawEventsJsonl,
  buildTrialsSummaryRows,
  toUtf8BomCsv,
} from './export.ts';
import type { ClientClockMeta, Stage3Mh2BackStore } from './store.ts';

const PUBLIC_DIR = join(import.meta.dirname, '../public');
const AUDIO_DIR = join(import.meta.dirname, '../assets/audio');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.wav': 'audio/wav',
};

async function readJsonBody(req: IncomingMessage, limit = 1024 * 1024): Promise<Record<string, any>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const c of req) {
    const b = Buffer.isBuffer(c) ? c : Buffer.from(c);
    total += b.length;
    if (total > limit) throw new Error('请求体过大');
    chunks.push(b);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function parseClientClock(raw: any): ClientClockMeta | null {
  if (!raw || typeof raw !== 'object') return null;
  const pageId = String(raw.client_page_id ?? raw.page_id ?? '').trim();
  const mono = Number(raw.client_mono_ms ?? raw.mono_ms);
  const wall = Number(raw.client_wall_ms ?? raw.wall_ms ?? Date.now());
  if (!pageId || !Number.isFinite(mono)) return null;
  const src = raw.clock_source === 'admin_browser_mono' ? 'admin_browser_mono' : 'phone_audio_mono';
  return { clock_source: src, client_page_id: pageId, client_mono_ms: mono, client_wall_ms: wall };
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function sendDownload(res: ServerResponse, filename: string, contentType: string, content: string): void {
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Disposition': `attachment; filename="${encodeURIComponent(filename)}"`,
    'Cache-Control': 'no-store',
  });
  res.end(content);
}

export interface Stage3Mh2BackAppOptions {
  lanUrls?: { admin: string; mobile: string }[];
}

export function createStage3Mh2BackApp(store: Stage3Mh2BackStore, options: Stage3Mh2BackAppOptions = {}) {
  const sseClients = new Map<string, Set<ServerResponse>>();

  const pushSse = (sessionId: string, msg: Record<string, unknown>) => {
    const set = sseClients.get(sessionId);
    if (!set || set.size === 0) return;
    const payload = `data: ${JSON.stringify(msg)}\n\n`;
    for (const res of [...set]) {
      try {
        res.write(payload);
      } catch {
        set.delete(res);
      }
    }
  };

  const unsubscribe = store.subscribe((sessionId) => {
    pushSse(sessionId, { type: 'state_updated', session_id: sessionId, ts: Date.now() });
  });

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`);
      const pathname = url.pathname;
      const method = (req.method ?? 'GET').toUpperCase();

      // Health & static info
      if (method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, {
          ok: true,
          experiment_id: EXPERIMENT_ID,
          material_version: MATERIAL_VERSION,
          material_hash: materialHash(),
          mode: store.mode,
          server_run_id: store.serverRunId,
          device_problem: store.deviceProblem(),
        });
      }

      if (method === 'GET' && pathname === '/api/bootstrap') {
        return sendJson(res, 200, {
          experiment_id: EXPERIMENT_ID,
          material_version: MATERIAL_VERSION,
          material_hash: materialHash(),
          mode: store.mode,
          server_run_id: store.serverRunId,
          lan_urls: options.lanUrls ?? [],
          participants: ALLOWED_PARTICIPANTS,
          glasses: store.getGlassesStatus(),
          device_problem: store.deviceProblem(),
          cards: store.getCardDisplayConfig(),
          timing: {
            display_duration_ms: DISPLAY_DURATION_MS,
            startup_lead_ms: STARTUP_LEAD_MS,
            digit_interval_ms: DIGIT_INTERVAL_MS,
            digits_per_stage: DIGITS_PER_STAGE,
            stage1_end_ms: STAGE1_END_MS,
            et0_dispatch_ms: ET0_DISPATCH_MS,
            et2_dispatch_ms: ET2_DISPATCH_MS,
            ready_cue_ms: READY_CUE_MS,
            stage2_lead_after_n_ms: STAGE2_LEAD_AFTER_N_MS,
            hide_receipt_timeout_ms: HIDE_RECEIPT_TIMEOUT_MS,
            rt_window_min_ms: RT_WINDOW_MIN_MS,
            rt_window_max_ms: RT_WINDOW_MAX_MS,
          },
          demo: { stage1: DEMO_STAGE1_DIGITS, stage2: DEMO_STAGE2_DIGITS },
          guidance: GUIDANCE_PARAGRAPHS,
          q1_options: Q1_OPTIONS,
          q2_options: Q2_OPTIONS,
          q3_options: Q3_OPTIONS,
          q4_options: Q4_OPTIONS,
          disclosure_texts: DISCLOSURE_TEXTS,
          nasa_tlx_title: NASA_TLX_TITLE,
          nasa_tlx_items: NASA_TLX_ITEMS,
          interview_prompts: INTERVIEW_PROMPTS,
          sessions: store.listSessions().map((s) => ({
            session_id: s.session_id,
            participant_id: s.participant_id,
            created_at_utc: s.created_at_utc,
            phase: s.phase,
            current_trial_index: s.current_trial_index,
          })),
        });
      }

      // Static pages
      if (method === 'GET' && (pathname === '/' || pathname === '/admin' || pathname === '/mobile')) {
        const file = pathname === '/mobile' ? 'mobile.html' : 'admin.html';
        const html = await readFile(join(PUBLIC_DIR, file), 'utf8');
        res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' });
        return res.end(html);
      }

      if (method === 'GET' && pathname.startsWith('/public/')) {
        const rel = pathname.slice('/public/'.length).replace(/[^a-zA-Z0-9._-]/g, '');
        const full = join(PUBLIC_DIR, rel);
        if (!existsSync(full)) return sendJson(res, 404, { error: 'Not found' });
        const ext = rel.slice(rel.lastIndexOf('.'));
        const data = await readFile(full);
        res.writeHead(200, { 'Content-Type': MIME[ext] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
        return res.end(data);
      }

      // Audio assets (WAV + manifest.json)
      if (method === 'GET' && pathname.startsWith('/audio/')) {
        const rel = pathname.slice('/audio/'.length).replace(/[^a-zA-Z0-9._-]/g, '');
        const full = join(AUDIO_DIR, rel);
        if (!existsSync(full)) return sendJson(res, 404, { error: 'Audio not found' });
        const ext = rel.slice(rel.lastIndexOf('.'));
        const data = await readFile(full);
        res.writeHead(200, { 'Content-Type': MIME[ext] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
        return res.end(data);
      }

      // Card PNGs
      if (method === 'GET' && pathname.startsWith('/cards/')) {
        const rel = pathname.slice('/cards/'.length).replace(/[^a-zA-Z0-9._-]/g, '');
        const stimId = rel.replace(/\.png$/i, '');
        const asset = store.getCardAsset(stimId);
        if (!asset || !existsSync(asset.file_path)) return sendJson(res, 404, { error: 'Card PNG not found' });
        const data = await readFile(asset.file_path);
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
        return res.end(data);
      }

      // Device & card controls
      if (method === 'POST' && pathname === '/api/device/probe') {
        await store.adapter.probe?.().catch(() => {});
        await store.pollDevice().catch(() => {});
        return sendJson(res, 200, { glasses: store.getGlassesStatus(), device_problem: store.deviceProblem() });
      }
      if (method === 'POST' && pathname === '/api/device/wake') {
        const st = (await store.adapter.wakeAndLaunchApp?.()) ?? store.getGlassesStatus();
        return sendJson(res, 200, { glasses: st, device_problem: store.deviceProblem() });
      }
      if (method === 'POST' && pathname === '/api/cards/reload') {
        store.reloadCardCatalog();
        return sendJson(res, 200, { cards: store.getCardDisplayConfig(), device_problem: store.deviceProblem() });
      }
      if (method === 'POST' && pathname === '/api/cards/sync') {
        store.reloadCardCatalog();
        const assets = [...store.cardCatalog.assets.values()];
        const result = store.adapter.syncAllCardImages ? await store.adapter.syncAllCardImages(assets) : { synced: 0, total: assets.length, items: [] };
        return sendJson(res, 200, { result, cards: store.getCardDisplayConfig() });
      }
      if (method === 'POST' && pathname === '/api/cards/width') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, { cards: store.setCardWidthPx(body.width_px) });
      }
      if (method === 'POST' && pathname === '/api/glasses/test') {
        const body = await readJsonBody(req);
        const msg = await store.sendTestNotification(body.session_id ?? null, body.stimulus_id ?? 'MH2-P0');
        if (msg.status !== 'showing') {
          return sendJson(res, 502, {
            error: `测试发卡失败（${msg.status}）：${msg.error_message ?? '设备未接收'}`,
            message: msg,
          });
        }
        return sendJson(res, 200, { message: msg });
      }
      if (method === 'POST' && pathname === '/api/glasses/dismiss-active') {
        const body = await readJsonBody(req);
        const dismissed = await store.dismissActiveGlasses(
          body.session_id ?? null,
          body.reason ?? 'user_y_key',
          body.clock ?? null,
        );
        return sendJson(res, 200, { dismissed });
      }

      // Sessions CRUD
      if (method === 'GET' && pathname === '/api/sessions') {
        return sendJson(res, 200, {
          sessions: store.listSessions().map((s) => ({
            session_id: s.session_id,
            participant_id: s.participant_id,
            created_at_utc: s.created_at_utc,
            phase: s.phase,
            current_trial_index: s.current_trial_index,
          })),
        });
      }

      if (method === 'POST' && pathname === '/api/sessions') {
        const body = await readJsonBody(req);
        const s = store.createSession(String(body.participant_id ?? ''));
        return sendJson(res, 201, { session: store.buildView(s.session_id, 'admin') });
      }

      // Global exports across all non-deleted sessions
      if (method === 'GET' && pathname === '/api/export/trials.csv') {
        const sessions = store.listSessions();
        const csv = toUtf8BomCsv(TRIALS_SUMMARY_HEADERS, buildTrialsSummaryRows(store, sessions));
        return sendDownload(res, `${EXPERIMENT_ID}_trials_summary.csv`, 'text/csv; charset=utf-8', csv);
      }
      if (method === 'GET' && pathname === '/api/export/digits.csv') {
        const sessions = store.listSessions();
        const csv = toUtf8BomCsv(NBACK_DIGITS_HEADERS, buildNbackDigitsRows(store, sessions));
        return sendDownload(res, `${EXPERIMENT_ID}_nback_digits.csv`, 'text/csv; charset=utf-8', csv);
      }
      if (method === 'GET' && pathname === '/api/export/info-summary.csv') {
        const sessions = store.listSessions();
        const csv = toUtf8BomCsv(INFO_SUMMARY_HEADERS, buildInfoSummaryRows(store, sessions));
        return sendDownload(res, `${EXPERIMENT_ID}_info_summary.csv`, 'text/csv; charset=utf-8', csv);
      }
      if (method === 'GET' && pathname === '/api/export/tlx.csv') {
        const sessions = store.listSessions();
        const csv = toUtf8BomCsv(POST_SESSION_TLX_HEADERS, buildPostSessionTlxRows(sessions));
        return sendDownload(res, `${EXPERIMENT_ID}_post_session_tlx.csv`, 'text/csv; charset=utf-8', csv);
      }

      // Session-scoped routes: /api/sessions/:id/...
      const m = pathname.match(/^\/api\/sessions\/([^/]+)(?:\/(.*))?$/);
      if (m) {
        const sessionId = decodeURIComponent(m[1]);
        const sub = m[2] ?? '';

        if (method === 'DELETE' && sub === '') {
          store.softDeleteSession(sessionId);
          return sendJson(res, 200, { ok: true });
        }

        if (method === 'GET' && sub === 'view') {
          const role = url.searchParams.get('role') === 'admin' ? 'admin' : 'mobile';
          return sendJson(res, 200, store.buildView(sessionId, role));
        }

        if (method === 'GET' && sub === 'stream') {
          store.requireSession(sessionId);
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
          });
          res.write(`data: ${JSON.stringify({ type: 'connected', session_id: sessionId })}\n\n`);
          let set = sseClients.get(sessionId);
          if (!set) {
            set = new Set();
            sseClients.set(sessionId, set);
          }
          set.add(res);
          const ping = setInterval(() => {
            try {
              res.write(': ping\n\n');
            } catch {
              clearInterval(ping);
            }
          }, 15_000);
          req.on('close', () => {
            clearInterval(ping);
            set?.delete(res);
          });
          return;
        }

        if (method === 'POST' && sub === 'prep-check') {
          const body = await readJsonBody(req);
          store.setPrepCheck(sessionId, String(body.check ?? ''), Boolean(body.value), parseClientClock(body.clock));
          return sendJson(res, 200, store.buildView(sessionId, body.role === 'admin' ? 'admin' : 'mobile'));
        }

        if (method === 'POST' && sub === 'demo-key') {
          const body = await readJsonBody(req);
          const key = body.key === 'N' || body.key === 'Y' ? body.key : null;
          if (key) {
            pushSse(sessionId, { type: 'demo_key', session_id: sessionId, key, ts: Date.now() });
          }
          return sendJson(res, 200, { ok: true, key });
        }

        if (method === 'POST' && sub === 'enter-context') {
          const body = await readJsonBody(req);
          const ti = body.trial_index !== undefined ? Number(body.trial_index) : undefined;
          store.enterTrialContext(sessionId, ti);
          return sendJson(res, 200, store.buildView(sessionId, body.role === 'admin' ? 'admin' : 'mobile'));
        }

        if (method === 'POST' && sub === 'trial/start') {
          const body = await readJsonBody(req);
          const clk = parseClientClock(body.clock) ?? {
            clock_source: 'phone_audio_mono',
            client_page_id: 'fallback-page',
            client_mono_ms: 0,
            client_wall_ms: Date.now(),
          };
          store.startCurrentTrial(sessionId, clk);
          return sendJson(res, 200, store.buildView(sessionId, 'mobile'));
        }

        if (method === 'POST' && sub === 'trial/digit-onset') {
          const body = await readJsonBody(req);
          const clk = parseClientClock(body.clock);
          if (!clk) return sendJson(res, 400, { error: '缺少手机单调时钟' });
          const stage = Number(body.stage) === 2 ? 2 : 1;
          const pos = Number(body.digit_pos);
          const sched = Number(body.scheduled_rel_ms ?? 0);
          store.recordDigitOnset(sessionId, stage, pos, sched, clk);
          return sendJson(res, 200, { ok: true });
        }

        if (method === 'POST' && sub === 'trial/stage1-ended') {
          const body = await readJsonBody(req);
          store.markStage1Ended(sessionId, parseClientClock(body.clock));
          return sendJson(res, 200, store.buildView(sessionId, 'mobile'));
        }

        if (method === 'POST' && sub === 'trial/ready-cue-ended') {
          const body = await readJsonBody(req);
          const clk = parseClientClock(body.clock) ?? {
            clock_source: 'phone_audio_mono',
            client_page_id: 'fallback-page',
            client_mono_ms: 0,
            client_wall_ms: Date.now(),
          };
          store.markReadyCueEnded(sessionId, clk);
          return sendJson(res, 200, store.buildView(sessionId, 'mobile'));
        }

        if (method === 'POST' && sub === 'trial/manual-unlock-after-timeout') {
          const body = await readJsonBody(req);
          store.manualUnlockAfterHideTimeout(sessionId, String(body.note ?? ''), parseClientClock(body.clock));
          return sendJson(res, 200, store.buildView(sessionId, body.role === 'admin' ? 'admin' : 'mobile'));
        }

        if (method === 'POST' && sub === 'trial/keypad') {
          const body = await readJsonBody(req);
          const clk = parseClientClock(body.clock);
          if (!clk) return sendJson(res, 400, { error: '缺少手机单调时钟' });
          const key = String(body.key ?? '').toUpperCase() === 'Y' ? 'Y' : 'N';
          const edge = body.edge === 'up' ? 'up' : 'down';
          const result = store.recordKeypadEvent(sessionId, {
            key,
            edge,
            is_repeat: Boolean(body.is_repeat),
            phase_at_client: String(body.phase_at_client ?? ''),
            stage_at_client: body.stage_at_client === 1 || body.stage_at_client === 2 ? body.stage_at_client : null,
            client: clk,
          });
          return sendJson(res, 200, {
            action: result.action,
            unlocked: result.unlocked,
            view: store.buildView(sessionId, 'mobile'),
          });
        }

        if (method === 'POST' && sub === 'trial/stage2-completed') {
          const body = await readJsonBody(req);
          const clk = parseClientClock(body.clock) ?? {
            clock_source: 'phone_audio_mono',
            client_page_id: 'fallback-page',
            client_mono_ms: 0,
            client_wall_ms: Date.now(),
          };
          store.markStage2Completed(sessionId, clk);
          return sendJson(res, 200, store.buildView(sessionId, 'mobile'));
        }

        if (method === 'POST' && sub === 'trial/pause') {
          const body = await readJsonBody(req);
          store.pauseTrial(sessionId, String(body.reason ?? 'paused'), String(body.note ?? ''), parseClientClock(body.clock));
          return sendJson(res, 200, store.buildView(sessionId, body.role === 'admin' ? 'admin' : 'mobile'));
        }

        if (method === 'POST' && sub === 'trial/resume') {
          const body = await readJsonBody(req);
          store.resumeTrial(sessionId, parseClientClock(body.clock));
          return sendJson(res, 200, store.buildView(sessionId, body.role === 'admin' ? 'admin' : 'mobile'));
        }

        if (method === 'POST' && sub === 'trial/abort') {
          const body = await readJsonBody(req);
          store.abortTrial(sessionId, String(body.note ?? ''), Boolean(body.go_to_eval), parseClientClock(body.clock));
          return sendJson(res, 200, store.buildView(sessionId, body.role === 'admin' ? 'admin' : 'mobile'));
        }

        if (method === 'POST' && sub === 'trial/anomaly') {
          const body = await readJsonBody(req);
          store.noteFieldAnomaly(sessionId, String(body.kind ?? 'field_anomaly'), String(body.note ?? ''), parseClientClock(body.clock));
          return sendJson(res, 200, store.buildView(sessionId, body.role === 'admin' ? 'admin' : 'mobile'));
        }

        if (method === 'POST' && sub === 'keypad-connection') {
          const body = await readJsonBody(req);
          store.setKeypadDisconnected(sessionId, Boolean(body.disconnected), String(body.note ?? ''), parseClientClock(body.clock));
          return sendJson(res, 200, store.buildView(sessionId, body.role === 'admin' ? 'admin' : 'mobile'));
        }

        if (method === 'POST' && sub === 'glasses/dismiss') {
          const body = await readJsonBody(req);
          const ok = await store.dismissActiveGlasses(sessionId, String(body.reason ?? 'user_y_key'), parseClientClock(body.clock));
          return sendJson(res, 200, { dismissed: ok, view: store.buildView(sessionId, body.role === 'admin' ? 'admin' : 'mobile') });
        }

        if (method === 'POST' && sub === 'eval/part1') {
          const body = await readJsonBody(req);
          store.submitEvalPart1(sessionId, body as any, parseClientClock(body.clock));
          return sendJson(res, 200, store.buildView(sessionId, 'mobile'));
        }

        if (method === 'POST' && sub === 'eval/part2') {
          const body = await readJsonBody(req);
          store.submitEvalPart2(sessionId, body as any, parseClientClock(body.clock));
          return sendJson(res, 200, store.buildView(sessionId, 'mobile'));
        }

        if (method === 'POST' && sub === 'practice-feedback-done') {
          store.finishPracticeFeedback(sessionId);
          return sendJson(res, 200, store.buildView(sessionId, 'mobile'));
        }

        if (method === 'POST' && sub === 'nasa-tlx') {
          const body = await readJsonBody(req);
          store.submitNasaTlx(sessionId, body.scores ?? {}, body.interview_notes ?? {}, parseClientClock(body.clock));
          return sendJson(res, 200, store.buildView(sessionId, 'mobile'));
        }

        if (method === 'GET' && sub === 'export/raw.jsonl') {
          const jsonl = buildRawEventsJsonl(store, sessionId);
          return sendDownload(res, `${sessionId}_raw_events.jsonl`, 'application/x-ndjson; charset=utf-8', jsonl);
        }

        if (method === 'GET' && sub === 'export/full.json') {
          const json = JSON.stringify(buildFullExportJson(store, sessionId), null, 2);
          return sendDownload(res, `${sessionId}_full_export.json`, 'application/json; charset=utf-8', json);
        }
      }

      sendJson(res, 404, { error: `未知接口：${method} ${pathname}` });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
    }
  });

  server.on('close', () => {
    unsubscribe();
    for (const set of sseClients.values()) {
      for (const r of set) {
        try {
          r.end();
        } catch {
          // ignore
        }
      }
    }
    sseClients.clear();
  });

  return server;
}
