import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ALLOWED_PARTICIPANTS,
  DEFAULT_ET0_ROW3_DELAY_MS,
  DEFAULT_STAGE_LIMIT_SEC,
  DISPLAY_DURATION_MS,
  DISPLAY_MODE,
  EXPERIMENT_ID,
  MATERIAL_VERSION,
  ROWS_PER_STAGE,
  materialHash,
} from './content.ts';
import type { ClientTiming, Stage3SlStore } from './store.ts';
import {
  NASA_TLX_CSV_HEADERS,
  TRIALS_CSV_HEADERS,
  buildFullSessionExportJson,
  buildNasaTlxCsvRows,
  buildTrialsCsvRows,
  toUtf8BomCsv,
} from './export.ts';

const PUBLIC_DIR = join(import.meta.dirname, '../public');
const STATIC_FILES: Record<string, readonly [string, string]> = {
  '/': ['sl.html', 'text/html'],
  '/sl': ['sl.html', 'text/html'],
  '/admin': ['admin.html', 'text/html'],
  '/style.css': ['style.css', 'text/css'],
  '/sl.js': ['sl.js', 'text/javascript'],
  '/admin.js': ['admin.js', 'text/javascript'],
};

async function readJsonBody(req: IncomingMessage, limit = 1024 * 1024): Promise<Record<string, any>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limit) throw new Error('请求体过大。');
    chunks.push(chunk as Buffer);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function parseClientTiming(raw: unknown): ClientTiming | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.page_id !== 'string' || !r.page_id) return null;
  const mono = Number(r.mono_ms);
  const wall = Number(r.wall_ms);
  if (!Number.isFinite(mono) || !Number.isFinite(wall)) return null;
  return { page_id: r.page_id.slice(0, 80), mono_ms: mono, wall_ms: wall };
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function sendCsv(res: ServerResponse, filename: string, content: string): void {
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}"`,
  });
  res.end(content);
}

export function createStage3SlApp(store: Stage3SlStore) {
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );

    try {
      if (
        req.headers['sec-fetch-site'] === 'cross-site' ||
        (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`)
      ) {
        sendJson(res, 403, { error: '拒绝跨站请求。' });
        return;
      }

      const url = new URL(req.url ?? '/', 'http://localhost');
      const pathname = url.pathname;

      if (pathname === '/favicon.ico') {
        res.writeHead(204);
        res.end();
        return;
      }

      if (req.method === 'GET' && STATIC_FILES[pathname]) {
        const [file, mime] = STATIC_FILES[pathname];
        const body = await readFile(join(PUBLIC_DIR, file));
        res.writeHead(200, { 'Content-Type': `${mime}; charset=utf-8` });
        res.end(body);
        return;
      }

      const cardMatch = /^\/cards\/([A-Za-z0-9_-]{3,20})\.png$/.exec(pathname);
      if (req.method === 'GET' && cardMatch) {
        const asset = store.cardAssets.get(cardMatch[1]);
        if (!asset) {
          sendJson(res, 404, { error: '卡片图片尚未导入或不存在。' });
          return;
        }
        const body = await readFile(asset.file_path);
        res.writeHead(200, { 'Content-Type': 'image/png' });
        res.end(body);
        return;
      }

      // ---------- Health & Meta ----------
      if (pathname === '/api/health' && req.method === 'GET') {
        const cardDisplay = store.getCardDisplayConfig();
        sendJson(res, 200, {
          ok: true,
          experiment_id: EXPERIMENT_ID,
          material_version: MATERIAL_VERSION,
          glasses_mode: store.mode,
          glasses_status: store.adapter.getStatus(),
          card_display: {
            loaded_count: cardDisplay.loaded_count,
            total_cards: cardDisplay.total_cards,
            ready_all_cards: cardDisplay.ready_all_cards,
          },
          device_problem: store.deviceProblem(),
        });
        return;
      }

      if (pathname === '/api/meta' && req.method === 'GET') {
        const cardDisplay = store.getCardDisplayConfig();
        const active = store.getActiveShowingMessage();
        const manual = store.getLatestManualTestSummary();
        const manualReqLog = manual?.logs.find((l) => l.kind === 'send_requested') ?? null;
        let manualActiveDismissMs: number | null = null;
        if (
          manual?.drawn_event &&
          manual?.confirmed_event &&
          manual.drawn_event.device_id === manual.confirmed_event.device_id &&
          manual.drawn_event.clock_id === manual.confirmed_event.clock_id
        ) {
          manualActiveDismissMs = Math.round(
            manual.confirmed_event.device_monotonic_ms - manual.drawn_event.device_monotonic_ms,
          );
        }
        sendJson(res, 200, {
          experiment_id: EXPERIMENT_ID,
          material_version: MATERIAL_VERSION,
          material_hash: materialHash(),
          allowed_participants: ALLOWED_PARTICIPANTS,
          default_stage_limit_sec: DEFAULT_STAGE_LIMIT_SEC,
          rows_per_stage: ROWS_PER_STAGE,
          et0_row3_delay_ms: store.et0DelayMs ?? DEFAULT_ET0_ROW3_DELAY_MS,
          display_duration_ms: DISPLAY_DURATION_MS,
          display_mode: DISPLAY_MODE,
          glasses_mode: store.mode,
          glasses_status: store.adapter.getStatus(),
          device_problem: store.deviceProblem(),
          card_display: cardDisplay,
          has_active_formal_trial: store.hasActiveFormalTrial(),
          active_showing: active
            ? {
                request_id: active.record.request_id,
                session_id: active.record.session_id,
                stimulus_id: active.record.stimulus_id,
                is_test: active.record.is_test,
                delivery_status: active.delivery_status,
                drawn: Boolean(active.drawn_event),
              }
            : null,
          latest_manual_test: manual
            ? {
                request_id: manual.record.request_id,
                stimulus_id: manual.record.stimulus_id,
                delivery_status: manual.delivery_status,
                error: manual.error,
                showing: manual.showing,
                dismissed: manual.dismissed,
                dismiss_status: manual.dismiss_status,
                render_type: (manualReqLog?.data?.render_type as string | undefined) ?? null,
                image_width_px: (manualReqLog?.data?.image_width_px as number | null | undefined) ?? null,
                drawn_mono_ms: manual.drawn_event?.device_monotonic_ms ?? null,
                cue_mono_ms: manual.cue_event?.device_monotonic_ms ?? null,
                confirmed_mono_ms: manual.confirmed_event?.device_monotonic_ms ?? null,
                hidden_mono_ms: manual.hidden_event?.device_monotonic_ms ?? null,
                device_active_dismiss_display_ms: manualActiveDismissMs,
                hide_reason: manual.hidden_event?.raw.hide_reason ?? null,
              }
            : null,
        });
        return;
      }

      // ---------- Device & Card Control (Admin) ----------
      if (pathname === '/api/device/reload-cards' && req.method === 'POST') {
        store.reloadCardAssets();
        sendJson(res, 200, {
          ok: true,
          card_display: store.getCardDisplayConfig(),
          device_problem: store.deviceProblem(),
        });
        return;
      }

      if (pathname === '/api/device/probe' && req.method === 'POST') {
        await store.adapter.probe?.();
        await store.pollDevice();
        sendJson(res, 200, { glasses_status: store.adapter.getStatus(), device_problem: store.deviceProblem() });
        return;
      }

      if (pathname === '/api/device/wake' && req.method === 'POST') {
        const resWake = await store.wakeAndLaunchDevice();
        sendJson(res, 200, { ok: true, ...resWake });
        return;
      }

      if (pathname === '/api/device/sync-cards' && req.method === 'POST') {
        const synced = await store.syncAllCardsToDevice();
        sendJson(res, 200, { ok: true, ...synced, card_display: store.getCardDisplayConfig() });
        return;
      }

      if (pathname === '/api/device/card-width' && req.method === 'POST') {
        const b = await readJsonBody(req);
        const card_display = store.setCardWidthPx(b.width_px);
        sendJson(res, 200, { ok: true, card_display });
        return;
      }

      if (pathname === '/api/device/reconnect' && req.method === 'POST') {
        await store.adapter.reconnect?.();
        await store.pollDevice();
        sendJson(res, 200, { glasses_status: store.adapter.getStatus(), device_problem: store.deviceProblem() });
        return;
      }

      if (pathname === '/api/device/test-send' && req.method === 'POST') {
        const b = await readJsonBody(req);
        const result = store.sendManualTestMessage({
          stimulusId: typeof b.stimulus_id === 'string' && b.stimulus_id.trim() ? b.stimulus_id.trim() : undefined,
          text: typeof b.text === 'string' ? b.text : undefined,
        });
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (pathname === '/api/device/test-dismiss' && req.method === 'POST') {
        const b = await readJsonBody(req);
        const targetId =
          typeof b.request_id === 'string' && b.request_id.trim()
            ? b.request_id.trim()
            : (store.getActiveShowingMessage()?.record.request_id ??
              store.getLatestManualTestSummary()?.record.request_id ??
              '');
        if (!targetId) {
          sendJson(res, 200, { ok: true, status: 'no_active_message', request_id: null });
          return;
        }
        const result = await store.dismissManualMessage(targetId);
        sendJson(res, 200, { ok: true, request_id: targetId, ...result });
        return;
      }

      // ---------- Sessions CRUD ----------
      if (pathname === '/api/sessions' && req.method === 'GET') {
        const list = store.listSessions(false).map((m) => {
          const s = store.getSession(m.session_id);
          const msgs = store.getMessagesForSession(m.session_id);
          const formalCompleted = s.trials.filter((t) => !t.plan.is_practice && t.eval_result !== null).length;
          const anomaliesCount = s.trials.reduce((acc, t) => acc + t.anomalies.length, 0);
          const latestMsg = msgs[msgs.length - 1] ?? null;
          return {
            session_id: s.session_id,
            participant_id: s.participant_id,
            created_at_wall: s.created_at_wall,
            completed_at_wall: s.completed_at_wall,
            phase: s.phase,
            current_trial_index: s.current_trial_index,
            formal_completed: formalCompleted,
            formal_total: 9,
            nasa_tlx_mean: s.nasa_tlx?.workload_mean ?? null,
            anomalies_count: anomaliesCount,
            latest_message: latestMsg
              ? {
                  request_id: latestMsg.record.request_id,
                  stimulus_id: latestMsg.record.stimulus_id,
                  strategy: latestMsg.record.strategy,
                  delivery_status: latestMsg.delivery_status,
                  showing: latestMsg.showing,
                  dismissed: latestMsg.dismissed,
                  drawn: Boolean(latestMsg.drawn_event),
                  hide_reason: latestMsg.hidden_event?.raw.hide_reason ?? null,
                }
              : null,
          };
        });
        sendJson(res, 200, { sessions: list });
        return;
      }

      if (pathname === '/api/sessions' && req.method === 'POST') {
        const b = await readJsonBody(req);
        const limitSec = b.stage_limit_sec !== undefined ? Number(b.stage_limit_sec) : DEFAULT_STAGE_LIMIT_SEC;
        const created = store.createSession(String(b.participant_id ?? ''), limitSec);
        sendJson(res, 201, {
          session_id: created.session_id,
          participant_id: created.participant_id,
          view: store.buildParticipantView(created.session_id),
        });
        return;
      }

      // ---------- Global Exports ----------
      if (pathname === '/api/export/trials.csv' && req.method === 'GET') {
        const sessions = store.listSessions(false).map((m) => store.getSession(m.session_id));
        const csv = toUtf8BomCsv(TRIALS_CSV_HEADERS, buildTrialsCsvRows(store, sessions));
        sendCsv(res, 'a5-stage3-sl-all-trials.csv', csv);
        return;
      }

      if (pathname === '/api/export/nasa-tlx.csv' && req.method === 'GET') {
        const sessions = store.listSessions(false).map((m) => store.getSession(m.session_id));
        const csv = toUtf8BomCsv(NASA_TLX_CSV_HEADERS, buildNasaTlxCsvRows(sessions));
        sendCsv(res, 'a5-stage3-sl-all-nasa-tlx.csv', csv);
        return;
      }

      // ---------- Session-Specific Routes ----------
      const match = /^\/api\/sessions\/([A-Za-z0-9_-]{6,80})\/(.+)$/.exec(pathname);
      if (match) {
        const [, sessionId, sub] = match;

        if (sub === 'view' && req.method === 'GET') {
          sendJson(res, 200, store.buildParticipantView(sessionId));
          return;
        }
        if (sub === 'delete' && req.method === 'POST') {
          store.softDeleteSession(sessionId);
          sendJson(res, 200, { deleted: true });
          return;
        }
        if (sub === 'intro-complete' && req.method === 'POST') {
          const b = await readJsonBody(req);
          store.completeIntro(sessionId, String(b.event_id ?? `ev-${Date.now()}`), parseClientTiming(b.client));
          sendJson(res, 200, store.buildParticipantView(sessionId));
          return;
        }
        if (sub === 'stage1-start' && req.method === 'POST') {
          const b = await readJsonBody(req);
          store.startStage1(sessionId, String(b.event_id ?? `ev-${Date.now()}`), Number(b.trial_index), parseClientTiming(b.client));
          sendJson(res, 200, store.buildParticipantView(sessionId));
          return;
        }
        if (sub === 'row-submit' && req.method === 'POST') {
          const b = await readJsonBody(req);
          const stIdx = Number(b.stage_index);
          const rIdx = Number(b.row_index);
          if ((stIdx !== 1 && stIdx !== 2) || !Number.isInteger(rIdx) || rIdx < 0 || rIdx >= ROWS_PER_STAGE) {
            sendJson(res, 400, { error: '无效的阶段或行号。' });
            return;
          }
          store.submitRow(sessionId, String(b.event_id ?? `ev-${Date.now()}`), Number(b.trial_index), stIdx, rIdx, b.value, parseClientTiming(b.client));
          sendJson(res, 200, store.buildParticipantView(sessionId));
          return;
        }
        if (sub === 'row-revise' && req.method === 'POST') {
          const b = await readJsonBody(req);
          const stIdx = Number(b.stage_index);
          const rIdx = Number(b.row_index);
          if ((stIdx !== 1 && stIdx !== 2) || !Number.isInteger(rIdx) || rIdx < 0 || rIdx >= ROWS_PER_STAGE) {
            sendJson(res, 400, { error: '无效的阶段或行号。' });
            return;
          }
          store.reviseRow(sessionId, String(b.event_id ?? `ev-${Date.now()}`), Number(b.trial_index), stIdx, rIdx, b.value, parseClientTiming(b.client));
          sendJson(res, 200, store.buildParticipantView(sessionId));
          return;
        }
        if (sub === 'stage-complete' && req.method === 'POST') {
          const b = await readJsonBody(req);
          const stIdx = Number(b.stage_index);
          if (stIdx !== 1 && stIdx !== 2) {
            sendJson(res, 400, { error: '无效的阶段序号。' });
            return;
          }
          store.completeStage(sessionId, String(b.event_id ?? `ev-${Date.now()}`), Number(b.trial_index), stIdx, parseClientTiming(b.client));
          sendJson(res, 200, store.buildParticipantView(sessionId));
          return;
        }
        if (sub === 'stage2-start' && req.method === 'POST') {
          const b = await readJsonBody(req);
          store.startStage2(sessionId, String(b.event_id ?? `ev-${Date.now()}`), Number(b.trial_index), parseClientTiming(b.client));
          sendJson(res, 200, store.buildParticipantView(sessionId));
          return;
        }
        if (sub === 'client-event' && req.method === 'POST') {
          const b = await readJsonBody(req);
          const allowedKinds = new Set([
            'row_first_input',
            'context_shown',
            'transition_shown',
            'eval_shown',
            'eval_part2_shown',
          ]);
          if (!allowedKinds.has(b.kind)) {
            sendJson(res, 400, { error: '未知的客户端事件类型。' });
            return;
          }
          store.recordClientEvent(
            sessionId,
            String(b.event_id ?? `ev-${Date.now()}`),
            b.kind,
            b.trial_index !== undefined && b.trial_index !== null ? Number(b.trial_index) : null,
            b.stage_index !== undefined && b.stage_index !== null ? Number(b.stage_index) : null,
            b.row_index !== undefined && b.row_index !== null ? Number(b.row_index) : null,
            parseClientTiming(b.client),
            typeof b.data === 'object' && b.data ? b.data : {},
          );
          sendJson(res, 200, { ok: true });
          return;
        }
        if (sub === 'dismiss' && req.method === 'POST') {
          const b = await readJsonBody(req);
          const resDismiss = await store.dismissTrialMessage(
            sessionId,
            String(b.event_id ?? `ev-${Date.now()}`),
            Number(b.trial_index),
            parseClientTiming(b.client),
          );
          sendJson(res, 200, { ...resDismiss, view: store.buildParticipantView(sessionId) });
          return;
        }
        if (sub === 'eval-submit' && req.method === 'POST') {
          const b = await readJsonBody(req);
          store.submitTrialEval(
            sessionId,
            String(b.event_id ?? `ev-${Date.now()}`),
            Number(b.trial_index),
            {
              q1_interference: Number(b.q1_interference),
              q2_awareness: b.q2_awareness,
              q2_1_choice: b.q2_1_choice !== undefined && b.q2_1_choice !== null ? String(b.q2_1_choice) : null,
              q3_acceptability: Number(b.q3_acceptability),
              q4_preferred_strategy: b.q4_preferred_strategy,
            },
            parseClientTiming(b.client),
          );
          sendJson(res, 200, store.buildParticipantView(sessionId));
          return;
        }
        if (sub === 'nasa-tlx' && req.method === 'POST') {
          const b = await readJsonBody(req);
          store.submitNasaTlx(sessionId, String(b.event_id ?? `ev-${Date.now()}`), b.scores, parseClientTiming(b.client));
          sendJson(res, 200, store.buildParticipantView(sessionId));
          return;
        }
        if (sub === 'export/trials.csv' && req.method === 'GET') {
          const s = store.getSession(sessionId);
          const csv = toUtf8BomCsv(TRIALS_CSV_HEADERS, buildTrialsCsvRows(store, [s]));
          sendCsv(res, `a5-stage3-sl-${s.participant_id}-${sessionId.slice(-6)}-trials.csv`, csv);
          return;
        }
        if (sub === 'export/nasa-tlx.csv' && req.method === 'GET') {
          const s = store.getSession(sessionId);
          const csv = toUtf8BomCsv(NASA_TLX_CSV_HEADERS, buildNasaTlxCsvRows([s]));
          sendCsv(res, `a5-stage3-sl-${s.participant_id}-${sessionId.slice(-6)}-nasa-tlx.csv`, csv);
          return;
        }
        if (sub === 'export/full.json' && req.method === 'GET') {
          const payload = buildFullSessionExportJson(store, sessionId);
          res.setHeader(
            'Content-Disposition',
            `attachment; filename="a5-stage3-sl-${payload.session.participant_id}-${sessionId.slice(-6)}-full.json"`,
          );
          sendJson(res, 200, payload);
          return;
        }
      }

      sendJson(res, 404, { error: '接口不存在。' });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : '请求处理失败。' });
    }
  });
}
