import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ALLOWED_PARTICIPANTS,
  DISPLAY_DURATION_MS,
  DISPLAY_MODE,
  EXPERIMENT_ID,
  MATERIAL_VERSION,
  PARTICIPANT_DYNAMIC_META,
  materialHash,
  type BehaviorMarkerKind,
  type ExhibitGroup,
  type NumberRuleMode,
  type SideCode,
} from './content.ts';
import type { ClientTiming, ExhibitSplitTimingInput, Stage3DynamicStore } from './store.ts';
import {
  NASA_TLX_CSV_HEADERS,
  SUMMARY_CSV_HEADERS,
  TRIALS_CSV_HEADERS,
  buildFullSessionExportJson,
  buildNasaTlxCsvRows,
  buildSummaryCsvRows,
  buildTrialsCsvRows,
  toUtf8BomCsv,
} from './export.ts';

const PUBLIC_DIR = join(import.meta.dirname, '../public');
const STATIC_FILES: Record<string, readonly [string, string]> = {
  '/': ['admin.html', 'text/html'],
  '/admin': ['admin.html', 'text/html'],
  '/mobile': ['mobile.html', 'text/html'],
  '/exhibit': ['exhibit.html', 'text/html'],
  '/style.css': ['style.css', 'text/css'],
  '/admin.js': ['admin.js', 'text/javascript'],
  '/mobile.js': ['mobile.js', 'text/javascript'],
  '/exhibit.js': ['exhibit.js', 'text/javascript'],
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

function parseExhibitSplitTiming(raw: unknown): ExhibitSplitTimingInput | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const numOrNull = (v: unknown) => (v === null || v === undefined ? null : Number.isFinite(Number(v)) ? Number(v) : null);
  const ks = Array.isArray(r.keystrokes)
    ? r.keystrokes
        .filter((k) => k && typeof k === 'object')
        .slice(0, 60)
        .map((k: any) => ({ key: String(k.key ?? '').slice(0, 12), rel_ms: Math.round(Number(k.rel_ms ?? 0)) || 0 }))
    : [];
  return {
    page_id: String(r.page_id ?? 'unknown').slice(0, 80),
    t_open_mono: numOrNull(r.t_open_mono),
    t_first_painting_mono: numOrNull(r.t_first_painting_mono),
    t_final_painting_mono: numOrNull(r.t_final_painting_mono),
    painting_change_count: Math.max(0, Math.round(Number(r.painting_change_count ?? 0)) || 0),
    t_first_digit_mono: numOrNull(r.t_first_digit_mono),
    t_last_digit_mono: numOrNull(r.t_last_digit_mono),
    t_submit_mono: numOrNull(r.t_submit_mono),
    backspace_count: Math.max(0, Math.round(Number(r.backspace_count ?? 0)) || 0),
    clear_count: Math.max(0, Math.round(Number(r.clear_count ?? 0)) || 0),
    keystrokes: ks,
  };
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

export interface Stage3DynamicAppOptions {
  lanUrls?: { admin: string; mobile: string; exhibit: string }[];
}

export function createStage3DynamicApp(store: Stage3DynamicStore, options: Stage3DynamicAppOptions = {}) {
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );

    try {
      const hostHeader = req.headers.host;
      if (
        req.headers['sec-fetch-site'] === 'cross-site' ||
        (req.headers.origin && hostHeader && req.headers.origin !== `http://${hostHeader}`)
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

      const cardMatch = /^\/cards\/([A-Za-z0-9_-]{3,24})\.png$/.exec(pathname);
      if (req.method === 'GET' && cardMatch) {
        const asset = store.cardAssets.get(cardMatch[1]);
        if (!asset) {
          sendJson(res, 404, { error: '通知卡片图片不存在。' });
          return;
        }
        const body = await readFile(asset.file_path);
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600' });
        res.end(body);
        return;
      }

      const exhibitMatch = /^\/exhibits\/([A-Za-z0-9_-]{3,40})$/.exec(pathname);
      if (req.method === 'GET' && exhibitMatch) {
        const asset = store.getExhibitAssetByKey(decodeURIComponent(exhibitMatch[1]));
        if (!asset) {
          sendJson(res, 404, { error: '展品画作不存在。' });
          return;
        }
        const body = await readFile(asset.file_path);
        res.writeHead(200, { 'Content-Type': asset.mime, 'Cache-Control': 'public, max-age=86400' });
        res.end(body);
        return;
      }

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
          exhibits: store.getExhibitStatusSummary(),
          clients: store.getClientsStatus(),
          device_problem: store.deviceProblem(),
        });
        return;
      }

      if (pathname === '/api/exhibits/manifest' && req.method === 'GET') {
        sendJson(res, 200, store.getExhibitManifest());
        return;
      }

      if (pathname === '/api/clients/heartbeat' && req.method === 'POST') {
        const b = await readJsonBody(req);
        const role = b.role === 'exhibit' || b.role === 'mobile' || b.role === 'admin' ? b.role : 'mobile';
        const presence = store.reportClientHeartbeat({
          role,
          page_id: String(b.page_id ?? 'unknown'),
          cached_exhibits: b.cached_exhibits,
          total_exhibits: b.total_exhibits,
          ready_groups: b.ready_groups,
          view_mode: b.view_mode,
          screen: b.screen,
        });
        sendJson(res, 200, { ok: true, presence });
        return;
      }

      if (pathname === '/api/meta' && req.method === 'GET') {
        const cardDisplay = store.getCardDisplayConfig();
        const active = store.getActiveShowingMessage();
        const manual = store.getLatestManualTestSummary();
        const manualReqLog = manual?.logs.find((l) => l.kind === 'send_requested') ?? null;
        let manualActiveDismissMs: number | null = null;
        let manualCueToDrawnMs: number | null = null;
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
        if (
          manual?.drawn_event &&
          manual?.cue_event &&
          manual.drawn_event.device_id === manual.cue_event.device_id &&
          manual.drawn_event.clock_id === manual.cue_event.clock_id
        ) {
          manualCueToDrawnMs = Math.round(
            manual.cue_event.device_monotonic_ms - manual.drawn_event.device_monotonic_ms,
          );
        }
        const activeSessionId = store.getActiveSessionId();
        sendJson(res, 200, {
          experiment_id: EXPERIMENT_ID,
          material_version: MATERIAL_VERSION,
          material_hash: materialHash(),
          allowed_participants: ALLOWED_PARTICIPANTS,
          participant_meta: PARTICIPANT_DYNAMIC_META,
          display_duration_ms: DISPLAY_DURATION_MS,
          display_mode: DISPLAY_MODE,
          et0_delay_ms: store.defaultEt0DelayMs,
          et2_delay_ms: store.defaultEt2DelayMs,
          mh_reveal_ms: store.defaultMhRevealMs,
          mh_rule_mode: store.defaultMhRuleMode,
          collision_audit: store.getCollisionAudit(),
          glasses_mode: store.mode,
          glasses_status: store.adapter.getStatus(),
          device_problem: store.deviceProblem(),
          card_display: cardDisplay,
          exhibits: store.getExhibitStatusSummary(),
          clients: store.getClientsStatus(),
          keypad: store.getKeypadTelemetry(),
          lan_urls: options.lanUrls ?? [],
          active_session_id: activeSessionId,
          pending_et0: activeSessionId ? store.getPendingEt0Timer(activeSessionId) : null,
          pending_et2: activeSessionId ? store.getPendingEt2Timer(activeSessionId) : null,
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
                cue_to_drawn_ms: manualCueToDrawnMs,
                confirmed_mono_ms: manual.confirmed_event?.device_monotonic_ms ?? null,
                hidden_mono_ms: manual.hidden_event?.device_monotonic_ms ?? null,
                device_active_dismiss_display_ms: manualActiveDismissMs,
                hide_reason: manual.hidden_event?.raw.hide_reason ?? null,
              }
            : null,
        });
        return;
      }

      if (pathname === '/api/exhibit/current' && req.method === 'GET') {
        const sid = url.searchParams.get('session') || store.getActiveSessionId();
        sendJson(res, 200, store.buildExhibitView(sid));
        return;
      }

      if (pathname === '/api/mobile/current' && req.method === 'GET') {
        const sid = url.searchParams.get('session') || store.getActiveSessionId();
        sendJson(res, 200, store.buildMobileView(sid));
        return;
      }

      if (pathname === '/api/active/dismiss' && req.method === 'POST') {
        const b = await readJsonBody(req);
        const eventId = String(b.event_id ?? `y-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
        const r = await store.dismissActiveMessage(eventId, String(b.key ?? 'Y'), parseClientTiming(b.client));
        sendJson(res, 200, { ok: true, ...r });
        return;
      }

      if (pathname === '/api/active/key-n-ignored' && req.method === 'POST') {
        const b = await readJsonBody(req);
        const eventId = String(b.event_id ?? `n-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
        const r = store.recordIgnoredKeyN(eventId, parseClientTiming(b.client));
        sendJson(res, 200, { ok: true, ignored: true, ...r });
        return;
      }

      // ---------- Device & Config Endpoints ----------
      if (pathname === '/api/device/reload-assets' && req.method === 'POST') {
        sendJson(res, 200, { ok: true, ...store.reloadAssets(), device_problem: store.deviceProblem() });
        return;
      }
      if (pathname === '/api/device/probe' && req.method === 'POST') {
        await store.adapter.probe?.();
        await store.pollDevice();
        sendJson(res, 200, { glasses_status: store.adapter.getStatus(), device_problem: store.deviceProblem() });
        return;
      }
      if (pathname === '/api/device/wake' && req.method === 'POST') {
        sendJson(res, 200, { ok: true, ...(await store.wakeAndLaunchDevice()) });
        return;
      }
      if (pathname === '/api/device/sync-cards' && req.method === 'POST') {
        const synced = await store.syncAllCardsToDevice();
        sendJson(res, 200, { ok: true, ...synced, card_display: store.getCardDisplayConfig() });
        return;
      }
      if (pathname === '/api/device/card-width' && req.method === 'POST') {
        const b = await readJsonBody(req);
        sendJson(res, 200, { ok: true, card_display: store.setCardWidthPx(b.width_px) });
        return;
      }
      if (pathname === '/api/device/et0-delay' && req.method === 'POST') {
        const b = await readJsonBody(req);
        sendJson(res, 200, { ok: true, et0_delay_ms: store.setEt0DelayMs(b.et0_delay_ms) });
        return;
      }
      if (pathname === '/api/device/et2-delay' && req.method === 'POST') {
        const b = await readJsonBody(req);
        sendJson(res, 200, { ok: true, et2_delay_ms: store.setEt2DelayMs(b.et2_delay_ms) });
        return;
      }
      if (pathname === '/api/device/mh-config' && req.method === 'POST') {
        const b = await readJsonBody(req);
        sendJson(res, 200, { ok: true, ...store.setMhConfig(b) });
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
        sendJson(res, 200, { ok: true, request_id: targetId, ...(await store.dismissManualMessage(targetId)) });
        return;
      }

      // ---------- Sessions ----------
      if (pathname === '/api/sessions' && req.method === 'GET') {
        const list = store.listSessions(false).map((m) => {
          const s = store.getSession(m.session_id);
          const msgs = store.getMessagesForSession(m.session_id);
          const formalCompleted = s.trials.filter((t) => !t.plan.is_practice && t.eval_part2 !== null).length;
          const anomaliesCount = s.trials.reduce((acc, t) => acc + t.anomalies.length, 0);
          const latestMsg = msgs[msgs.length - 1] ?? null;
          const curTr = s.trials[s.current_trial_index] ?? null;
          return {
            session_id: s.session_id,
            participant_id: s.participant_id,
            load_condition: s.load_condition,
            exhibit_group: s.exhibit_group,
            mh_reveal_ms: s.mh_reveal_ms,
            mh_rule_mode: s.mh_rule_mode,
            et0_delay_ms: s.et0_delay_ms,
            et2_delay_ms: s.et2_delay_ms,
            created_at_wall: s.created_at_wall,
            completed_at_wall: s.completed_at_wall,
            phase: s.phase,
            current_trial_index: s.current_trial_index,
            current_direction: curTr?.plan.direction_label ?? null,
            current_condition: curTr?.plan.condition_code ?? null,
            formal_completed: formalCompleted,
            formal_total: 9,
            nasa_tlx_mean: s.nasa_tlx?.workload_mean ?? null,
            anomalies_count: anomaliesCount,
            pending_et0: store.getPendingEt0Timer(s.session_id),
            pending_et2: store.getPendingEt2Timer(s.session_id),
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
        const exhibitGroup: ExhibitGroup | undefined =
          b.exhibit_group === 'X' || b.exhibit_group === 'Y' ? b.exhibit_group : undefined;
        const mhRuleMode: NumberRuleMode | undefined =
          b.mh_rule_mode === 'forward' || b.mh_rule_mode === 'backward' ? b.mh_rule_mode : undefined;
        const created = store.createSession(String(b.participant_id ?? ''), String(b.load_condition ?? 'ML'), {
          exhibitGroup,
          et0DelayMs: b.et0_delay_ms !== undefined ? Number(b.et0_delay_ms) : undefined,
          et2DelayMs: b.et2_delay_ms !== undefined ? Number(b.et2_delay_ms) : undefined,
          mhRevealMs: b.mh_reveal_ms !== undefined ? Number(b.mh_reveal_ms) : undefined,
          mhRuleMode,
        });
        sendJson(res, 201, {
          session_id: created.session_id,
          participant_id: created.participant_id,
          load_condition: created.load_condition,
          exhibit_group: created.exhibit_group,
          et0_delay_ms: created.et0_delay_ms,
          et2_delay_ms: created.et2_delay_ms,
          mh_reveal_ms: created.mh_reveal_ms,
          mh_rule_mode: created.mh_rule_mode,
          mobile_view: store.buildMobileView(created.session_id),
          exhibit_view: store.buildExhibitView(created.session_id),
        });
        return;
      }

      // ---------- Global Exports ----------
      if (pathname === '/api/export/all-trials.csv' && req.method === 'GET') {
        const loadFilter = url.searchParams.get('load')?.toUpperCase();
        const sessions = store
          .listSessions(false)
          .map((m) => store.getSession(m.session_id))
          .filter((s) => !loadFilter || s.load_condition === loadFilter);
        sendCsv(
          res,
          `a5-stage3-dynamic${loadFilter ? `-${loadFilter.toLowerCase()}` : ''}-all-trials.csv`,
          toUtf8BomCsv(TRIALS_CSV_HEADERS, buildTrialsCsvRows(store, sessions)),
        );
        return;
      }
      if (pathname === '/api/export/all-nasa-tlx.csv' && req.method === 'GET') {
        const sessions = store.listSessions(false).map((m) => store.getSession(m.session_id));
        sendCsv(res, 'a5-stage3-dynamic-all-nasa-tlx.csv', toUtf8BomCsv(NASA_TLX_CSV_HEADERS, buildNasaTlxCsvRows(sessions)));
        return;
      }
      if (pathname === '/api/export/summary.csv' && req.method === 'GET') {
        const sessions = store.listSessions(false).map((m) => store.getSession(m.session_id));
        sendCsv(res, 'a5-stage3-dynamic-summary.csv', toUtf8BomCsv(SUMMARY_CSV_HEADERS, buildSummaryCsvRows(sessions)));
        return;
      }

      // ---------- Session Scoped Routes ----------
      const m = /^\/api\/sessions\/([^/]+)(?:\/(.+))?$/.exec(pathname);
      if (m) {
        const sessionId = decodeURIComponent(m[1]);
        const sub = m[2] ?? '';

        if (!sub && req.method === 'DELETE') {
          store.softDeleteSession(sessionId);
          sendJson(res, 200, { ok: true, deleted: true });
          return;
        }
        if (sub === 'mobile-view' && req.method === 'GET') {
          sendJson(res, 200, store.buildMobileView(sessionId));
          return;
        }
        if (sub === 'exhibit-view' && req.method === 'GET') {
          sendJson(res, 200, store.buildExhibitView(sessionId));
          return;
        }
        if (sub === 'admin-detail' && req.method === 'GET') {
          const s = store.getSession(sessionId);
          sendJson(res, 200, {
            session: s,
            messages: store.getMessagesForSession(sessionId),
            pending_et0: store.getPendingEt0Timer(sessionId),
            pending_et2: store.getPendingEt2Timer(sessionId),
            glasses_status: store.adapter.getStatus(),
            device_problem: store.deviceProblem(),
            clients: store.getClientsStatus(),
            keypad: store.getKeypadTelemetry(),
          });
          return;
        }
        if (sub === 'intro-complete' && req.method === 'POST') {
          const b = await readJsonBody(req);
          store.completeIntro(sessionId, String(b.event_id ?? `${sessionId}-intro`), parseClientTiming(b.client));
          sendJson(res, 200, store.buildMobileView(sessionId));
          return;
        }
        if (sub === 'reveal-code' && req.method === 'POST') {
          const b = await readJsonBody(req);
          store.revealStartCode(
            sessionId,
            String(b.event_id ?? `${sessionId}-rev-${b.trial_index}`),
            Number(b.trial_index),
            parseClientTiming(b.client),
          );
          sendJson(res, 200, store.buildMobileView(sessionId));
          return;
        }
        if (sub === 'depart' && req.method === 'POST') {
          const b = await readJsonBody(req);
          store.markDeparture(
            sessionId,
            String(b.event_id ?? `${sessionId}-dep-${b.trial_index}`),
            Number(b.trial_index),
            parseClientTiming(b.client),
          );
          sendJson(res, 200, store.buildMobileView(sessionId));
          return;
        }
        if (sub === 'et0-cancel' && req.method === 'POST') {
          const b = await readJsonBody(req);
          store.cancelPendingEt0(
            sessionId,
            String(b.event_id ?? `${sessionId}-et0c-${b.trial_index}-${Date.now()}`),
            Number(b.trial_index),
            parseClientTiming(b.client),
          );
          sendJson(res, 200, store.buildMobileView(sessionId));
          return;
        }
        if (sub === 'stage1-crossing' && req.method === 'POST') {
          const b = await readJsonBody(req);
          store.markStage1Crossing(
            sessionId,
            String(b.event_id ?? `${sessionId}-s1x-${b.trial_index}`),
            Number(b.trial_index),
            parseClientTiming(b.client),
          );
          sendJson(res, 200, store.buildMobileView(sessionId));
          return;
        }
        if (sub === 'exhibit-open' && req.method === 'POST') {
          const b = await readJsonBody(req);
          store.openExhibit(
            sessionId,
            String(b.event_id ?? `${sessionId}-exopen-${b.trial_index}`),
            Number(b.trial_index),
            parseClientTiming(b.client),
          );
          sendJson(res, 200, store.buildExhibitView(sessionId));
          return;
        }
        if (sub === 'exhibit-submit' && req.method === 'POST') {
          const b = await readJsonBody(req);
          store.submitExhibit(
            sessionId,
            String(b.event_id ?? `${sessionId}-exsub-${b.trial_index}`),
            Number(b.trial_index),
            b.painting_choice_side as SideCode,
            String(b.entered_code ?? ''),
            parseExhibitSplitTiming(b.exhibit_timing),
            parseClientTiming(b.client),
          );
          sendJson(res, 200, store.buildExhibitView(sessionId));
          return;
        }
        if (sub === 'et2-cancel' && req.method === 'POST') {
          const b = await readJsonBody(req);
          store.cancelPendingEt2(
            sessionId,
            String(b.event_id ?? `${sessionId}-et2c-${b.trial_index}-${Date.now()}`),
            Number(b.trial_index),
            parseClientTiming(b.client),
          );
          sendJson(res, 200, store.buildMobileView(sessionId));
          return;
        }
        if (sub === 'et2-trigger' && req.method === 'POST') {
          const b = await readJsonBody(req);
          store.triggerEt2Manually(
            sessionId,
            String(b.event_id ?? `${sessionId}-et2m-${b.trial_index}-${Date.now()}`),
            Number(b.trial_index),
            parseClientTiming(b.client),
          );
          sendJson(res, 200, store.buildMobileView(sessionId));
          return;
        }
        if (sub === 'behavior-marker' && req.method === 'POST') {
          const b = await readJsonBody(req);
          store.recordBehaviorMarker(
            sessionId,
            String(b.event_id ?? `${sessionId}-bm-${b.trial_index}-${Date.now()}`),
            Number(b.trial_index),
            b.marker as BehaviorMarkerKind,
            String(b.note ?? ''),
            parseClientTiming(b.client),
          );
          sendJson(res, 200, store.buildMobileView(sessionId));
          return;
        }
        if (sub === 'arrival-end' && req.method === 'POST') {
          const b = await readJsonBody(req);
          store.markArrivalEnd(
            sessionId,
            String(b.event_id ?? `${sessionId}-arr-${b.trial_index}`),
            Number(b.trial_index),
            parseClientTiming(b.client),
          );
          sendJson(res, 200, store.buildMobileView(sessionId));
          return;
        }
        if (sub === 'eval-part1' && req.method === 'POST') {
          const b = await readJsonBody(req);
          store.submitEvalPart1(
            sessionId,
            String(b.event_id ?? `${sessionId}-eval1-${b.trial_index}`),
            Number(b.trial_index),
            {
              q1_interference: Number(b.q1_interference),
              q2_awareness: b.q2_awareness,
              q2_1_choice: b.q2_1_choice ?? null,
            },
            parseClientTiming(b.client),
          );
          sendJson(res, 200, store.buildMobileView(sessionId));
          return;
        }
        if (sub === 'eval-part2' && req.method === 'POST') {
          const b = await readJsonBody(req);
          store.submitEvalPart2(
            sessionId,
            String(b.event_id ?? `${sessionId}-eval2-${b.trial_index}`),
            Number(b.trial_index),
            {
              q3_acceptability: Number(b.q3_acceptability),
              q4_preferred_strategy: b.q4_preferred_strategy,
            },
            parseClientTiming(b.client),
          );
          sendJson(res, 200, store.buildMobileView(sessionId));
          return;
        }
        if (sub === 'nasa-tlx' && req.method === 'POST') {
          const b = await readJsonBody(req);
          store.submitNasaTlx(
            sessionId,
            String(b.event_id ?? `${sessionId}-tlx`),
            b.scores ?? {},
            parseClientTiming(b.client),
          );
          sendJson(res, 200, store.buildMobileView(sessionId));
          return;
        }
        if (sub === 'export/trials.csv' && req.method === 'GET') {
          const s = store.getSession(sessionId);
          sendCsv(
            res,
            `a5-stage3-dynamic-${s.participant_id}-${s.load_condition}-${s.session_id}-trials.csv`,
            toUtf8BomCsv(TRIALS_CSV_HEADERS, buildTrialsCsvRows(store, [s])),
          );
          return;
        }
        if (sub === 'export/nasa-tlx.csv' && req.method === 'GET') {
          const s = store.getSession(sessionId);
          sendCsv(
            res,
            `a5-stage3-dynamic-${s.participant_id}-${s.load_condition}-${s.session_id}-nasa-tlx.csv`,
            toUtf8BomCsv(NASA_TLX_CSV_HEADERS, buildNasaTlxCsvRows([s])),
          );
          return;
        }
        if (sub === 'export/full.json' && req.method === 'GET') {
          const payload = buildFullSessionExportJson(store, sessionId);
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': `attachment; filename="a5-stage3-dynamic-${payload.session.participant_id}-${payload.session.load_condition}-${sessionId}-full.json"`,
          });
          res.end(JSON.stringify(payload, null, 2));
          return;
        }
      }

      sendJson(res, 404, { error: '未找到接口或页面。' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sendJson(res, 400, { error: msg });
    }
  });
}
