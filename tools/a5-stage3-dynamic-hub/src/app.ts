import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Stage3Mh2BackStore } from '../../a5-stage3-mh-2back-workbench/src/store.ts';
import type { Stage3DynamicStore } from '../../a5-stage3-dynamic-workbench/src/store.ts';
import {
  buildMhParticipantReport,
  buildMlParticipantReport,
  saveMhSnapshot,
  saveMlSnapshot,
  type HubMode,
  type SavedSnapshotInfo,
} from './snapshot-saver.ts';

const HUB_PUBLIC_DIR = join(import.meta.dirname, '../public');
const MH_PUBLIC_DIR = join(import.meta.dirname, '../../a5-stage3-mh-2back-workbench/public');
const ML_PUBLIC_DIR = join(import.meta.dirname, '../../a5-stage3-dynamic-workbench/public');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

export interface HubLanUrls {
  admin: string;
  mobile: string;
  exhibit: string;
}

export interface DynamicHubController {
  getMode(): HubMode;
  getModeVersion(): number;
  setMode(mode: HubMode, force?: boolean): { ok: boolean; error?: string; mode: HubMode; mode_version: number };
  getLastSnapshot(mode: HubMode): SavedSnapshotInfo | null;
  setLastSnapshot(mode: HubMode, info: SavedSnapshotInfo): void;
  saveSnapshot(mode: HubMode, sessionId: string | null, trigger: 'auto' | 'manual'): SavedSnapshotInfo;
}

export interface DynamicHubAppOptions {
  mhStore: Stage3Mh2BackStore;
  mlStore: Stage3DynamicStore;
  mhApp: Server;
  mlApp: Server;
  mhExportsDir: string;
  mlExportsDir: string;
  lanUrls: HubLanUrls[];
  initialMode?: HubMode;
  onModeChanged?: (mode: HubMode) => void;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req: IncomingMessage, limit = 512 * 1024): Promise<Record<string, any>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += b.length;
    if (total > limit) throw new Error('请求体过大');
    chunks.push(b);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, any>;
}

function transformWorkbenchHtml(rawHtml: string, mode: HubMode, role: 'admin' | 'mobile' | 'exhibit'): string {
  const prefix = `/${mode}`;
  let html = rawHtml;

  // Rewrite static asset references and export links cleanly to /mh/... or /ml/...
  if (mode === 'mh') {
    html = html
      .replace(/href="\/public\//g, `href="${prefix}/public/`)
      .replace(/src="\/public\//g, `src="${prefix}/public/`)
      .replace(/href="\/api\//g, `href="${prefix}/api/`);
  } else {
    html = html
      .replace(/href="\/style\.css"/g, `href="${prefix}/style.css"`)
      .replace(/src="\/(admin|mobile|exhibit)\.js"/g, `src="${prefix}/$1.js"`)
      .replace(/href="\/api\//g, `href="${prefix}/api/`);

    // Make yesterday's adjusted MH (5-digit backward, 4.5s reveal) the explicit default Dynamic Low-Load (ML) choice
    if (role === 'admin') {
      html = html
        .replace(
          /<option value="ML">[^<]*<\/option>\s*<option value="MH">[^<]*<\/option>/,
          '<option value="MH" selected>动态低负荷（原寻访 5 位倒序限时 4.5s · 库内沿用 MH 编码与 P02–P06 对齐）</option>\n                <option value="ML">旧版 2 位顺输对照（仅历史归档，日常实验勿选）</option>',
        )
        .replace(
          'A5 阶段三统一动态实验 · 主控台',
          'A5 动态统一整合中控台 · 低负荷（寻访 5 位倒序）',
        );
    }
  }

  const headInject = [
    `<meta name="a5-hub-mode" content="${mode}" />`,
    `<meta name="a5-hub-role" content="${role}" />`,
    `<script src="/hub/hub-shim.js"></script>`,
    `<link rel="stylesheet" href="/hub/hub-bar.css" />`,
  ].join('\n  ');

  html = html.replace(/<head([^>]*)>/i, `<head$1>\n  ${headInject}`);
  html = html.replace(/<\/body>/i, `  <script src="/hub/hub-bar.js" defer></script>\n</body>`);
  return html;
}

export function createDynamicHubApp(opts: DynamicHubAppOptions): { server: Server; controller: DynamicHubController } {
  const { mhStore, mlStore, mhApp, mlApp, mhExportsDir, mlExportsDir, lanUrls } = opts;

  let activeMode: HubMode = opts.initialMode ?? 'mh';
  let modeVersion = 1;
  const lastSnapshots: Record<HubMode, SavedSnapshotInfo | null> = {
    mh: null,
    ml: null,
  };

  const hasActiveRun = (mode: HubMode): { busy: boolean; reason: string | null } => {
    if (mode === 'mh') {
      if (mhStore.hasActiveWalkingSession()) {
        return { busy: true, reason: '动态高负荷（2-back）当前有正在行走中的试次，请先完成或暂停本轮再切换。' };
      }
      if (mhStore.getActiveShowingMessage()) {
        return { busy: true, reason: '动态高负荷（2-back）眼镜端当前有正在显示的通知卡片，请先关闭再切换。' };
      }
      return { busy: false, reason: null };
    }
    if (mlStore.hasActiveFormalTrial()) {
      return { busy: true, reason: '动态低负荷（寻访 5 位倒序）当前有进行中的正式行走试次，请先完成本轮再切换。' };
    }
    if (mlStore.getActiveShowingMessage()) {
      return { busy: true, reason: '动态低负荷（寻访 5 位倒序）眼镜端当前有正在显示的通知卡片，请先关闭再切换。' };
    }
    return { busy: false, reason: null };
  };

  const controller: DynamicHubController = {
    getMode: () => activeMode,
    getModeVersion: () => modeVersion,
    setMode: (nextMode: HubMode, force = false) => {
      if (nextMode !== 'mh' && nextMode !== 'ml') {
        return { ok: false, error: '无效的负荷模式（仅支持 mh 或 ml）。', mode: activeMode, mode_version: modeVersion };
      }
      if (nextMode === activeMode) {
        return { ok: true, mode: activeMode, mode_version: modeVersion };
      }
      const guard = hasActiveRun(activeMode);
      if (guard.busy && !force) {
        return { ok: false, error: guard.reason ?? '当前实验进行中，暂不可切换。', mode: activeMode, mode_version: modeVersion };
      }
      activeMode = nextMode;
      modeVersion += 1;
      opts.onModeChanged?.(activeMode);
      return { ok: true, mode: activeMode, mode_version: modeVersion };
    },
    getLastSnapshot: (mode) => lastSnapshots[mode],
    setLastSnapshot: (mode, info) => {
      lastSnapshots[mode] = info;
    },
    saveSnapshot: (mode, sessionId, trigger) => {
      const info =
        mode === 'mh'
          ? saveMhSnapshot(mhStore, mhExportsDir, sessionId, trigger)
          : saveMlSnapshot(mlStore, mlExportsDir, sessionId, trigger);
      lastSnapshots[mode] = info;
      return info;
    },
  };

  const buildStatusPayload = () => {
    const mhSessions = mhStore.listSessions();
    const mhActive = [...mhSessions].reverse().find((s) => s.phase !== 'COMPLETED') ?? mhSessions[mhSessions.length - 1] ?? null;
    const mhFormalDone = mhActive
      ? mhActive.trials.filter((t) => !t.planned.is_practice && t.eval_part2 !== null).length
      : 0;

    const mlMetas = mlStore.listSessions(false);
    const mlActiveId = mlStore.getActiveSessionId();
    const mlActive = mlActiveId ? mlStore.getSession(mlActiveId) : null;
    const mlFormalDone = mlActive
      ? mlActive.trials.filter((t) => !t.plan.is_practice && t.eval_part2 !== null).length
      : 0;

    const glasses = activeMode === 'mh' ? mhStore.getGlassesStatus() : mlStore.adapter.getStatus();
    const deviceProblem = activeMode === 'mh' ? mhStore.deviceProblem() : mlStore.deviceProblem();

    return {
      ok: true,
      hub_id: 'a5_stage3_dynamic_unified_hub_v1',
      active_mode: activeMode,
      mode_version: modeVersion,
      glasses_mode: mhStore.mode,
      glasses,
      device_problem: deviceProblem,
      lan_urls: lanUrls,
      mh: {
        label: '动态高负荷（MH · 2-back）',
        sessions_count: mhSessions.length,
        active_session_id: mhActive?.session_id ?? null,
        active_participant_id: mhActive?.participant_id ?? null,
        active_phase: mhActive?.phase ?? null,
        formal_completed: mhFormalDone,
        has_active_trial: hasActiveRun('mh').busy,
        card_display: mhStore.getCardDisplayConfig(),
        last_snapshot: lastSnapshots.mh,
      },
      ml: {
        label: '动态低负荷（ML · 寻访 5 位倒序）',
        sessions_count: mlMetas.length,
        active_session_id: mlActive?.session_id ?? null,
        active_participant_id: mlActive?.participant_id ?? null,
        active_phase: mlActive?.phase ?? null,
        formal_completed: mlFormalDone,
        has_active_trial: hasActiveRun('ml').busy,
        card_display: mlStore.getCardDisplayConfig(),
        last_snapshot: lastSnapshots.ml,
      },
    };
  };

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`);
      const pathname = url.pathname;
      const method = (req.method ?? 'GET').toUpperCase();

      if (pathname === '/favicon.ico') {
        res.writeHead(204);
        res.end();
        return;
      }

      // ---------- 1. Unified Hub Control APIs (/api/hub/*) ----------
      if (method === 'GET' && pathname === '/api/hub/mode') {
        return sendJson(res, 200, { ok: true, mode: activeMode, mode_version: modeVersion });
      }

      if (method === 'GET' && (pathname === '/api/hub/status' || pathname === '/api/health')) {
        return sendJson(res, 200, buildStatusPayload());
      }

      if (method === 'POST' && pathname === '/api/hub/mode') {
        const body = await readJsonBody(req);
        const targetMode = String(body.mode ?? '').trim().toLowerCase() as HubMode;
        const result = controller.setMode(targetMode, Boolean(body.force));
        if (!result.ok) {
          return sendJson(res, 409, { ...buildStatusPayload(), ok: false, error: result.error });
        }
        return sendJson(res, 200, buildStatusPayload());
      }

      if (method === 'POST' && pathname === '/api/hub/device/wake') {
        await mhStore.adapter.maintainConnection?.({ allowForegroundRecover: true }).catch(() => {});
        await mhStore.adapter.probe?.().catch(() => {});
        return sendJson(res, 200, buildStatusPayload());
      }

      if (method === 'POST' && pathname === '/api/hub/cards/sync-all') {
        mhStore.reloadCardCatalog();
        const mhAssets = [...mhStore.cardCatalog.assets.values()];
        const mhResult = mhStore.adapter.syncAllCardImages
          ? await mhStore.adapter.syncAllCardImages(mhAssets)
          : { synced: 0, total: mhAssets.length, items: [] };
        const mlResult = await mlStore.syncAllCardsToDevice();
        return sendJson(res, 200, {
          ok: true,
          mh: { synced: mhResult.synced, total: mhResult.total },
          ml: { synced: mlResult.synced, total: mlResult.total },
          status: buildStatusPayload(),
        });
      }

      if (method === 'GET' && pathname === '/api/hub/report') {
        const reqMode = (url.searchParams.get('mode') ?? activeMode).toLowerCase() as HubMode;
        const sessionId = url.searchParams.get('session_id') || null;
        const payload =
          reqMode === 'ml'
            ? buildMlParticipantReport(mlStore, sessionId)
            : buildMhParticipantReport(mhStore, sessionId);
        return sendJson(res, 200, payload);
      }

      if (method === 'POST' && pathname === '/api/hub/save-snapshot') {
        const body = await readJsonBody(req);
        const reqMode = (String(body.mode ?? activeMode).toLowerCase() === 'ml' ? 'ml' : 'mh') as HubMode;
        const sessionId = typeof body.session_id === 'string' && body.session_id.trim() ? body.session_id.trim() : null;
        const saved = controller.saveSnapshot(reqMode, sessionId, 'manual');
        return sendJson(res, 200, { ok: true, snapshot: saved, status: buildStatusPayload() });
      }

      // ---------- 2. Hub Static Assets (/hub/*) ----------
      if (method === 'GET' && pathname.startsWith('/hub/')) {
        const rel = pathname.slice('/hub/'.length).replace(/[^a-zA-Z0-9._-]/g, '');
        const full = join(HUB_PUBLIC_DIR, rel);
        if (!existsSync(full)) return sendJson(res, 404, { error: 'Hub asset not found' });
        const ext = rel.slice(rel.lastIndexOf('.'));
        const data = await readFile(full);
        res.writeHead(200, { 'Content-Type': MIME[ext] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
        res.end(data);
        return;
      }

      // ---------- 3. Unified Entry Pages (/admin, /mobile, /exhibit) ----------
      if (method === 'GET' && (pathname === '/' || pathname === '/admin')) {
        const rawPath = activeMode === 'mh' ? join(MH_PUBLIC_DIR, 'admin.html') : join(ML_PUBLIC_DIR, 'admin.html');
        const raw = await readFile(rawPath, 'utf8');
        const html = transformWorkbenchHtml(raw, activeMode, 'admin');
        res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' });
        res.end(html);
        return;
      }

      if (method === 'GET' && pathname === '/mobile') {
        const rawPath = activeMode === 'mh' ? join(MH_PUBLIC_DIR, 'mobile.html') : join(ML_PUBLIC_DIR, 'mobile.html');
        const raw = await readFile(rawPath, 'utf8');
        const html = transformWorkbenchHtml(raw, activeMode, 'mobile');
        res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' });
        res.end(html);
        return;
      }

      if (method === 'GET' && pathname === '/exhibit') {
        if (activeMode === 'mh') {
          const standby = await readFile(join(HUB_PUBLIC_DIR, 'exhibit-standby.html'), 'utf8');
          res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' });
          res.end(standby);
          return;
        }
        const raw = await readFile(join(ML_PUBLIC_DIR, 'exhibit.html'), 'utf8');
        const html = transformWorkbenchHtml(raw, 'ml', 'exhibit');
        res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' });
        res.end(html);
        return;
      }

      // ---------- 4. Prefixed Mode Delegation (/mh/* and /ml/*) ----------
      if (pathname === '/mh' || pathname.startsWith('/mh/')) {
        const stripped = pathname.slice(3) || '/';
        req.url = stripped + url.search;
        mhApp.emit('request', req, res);
        return;
      }

      if (pathname === '/ml' || pathname.startsWith('/ml/')) {
        const stripped = pathname.slice(3) || '/';
        const mlAutoSaveMatch =
          method === 'POST'
            ? /^\/api\/sessions\/([^/]+)\/(eval-part1|eval-part2|nasa-tlx)$/.exec(stripped)
            : null;
        if (mlAutoSaveMatch) {
          const targetSessionId = decodeURIComponent(mlAutoSaveMatch[1]);
          res.on('finish', () => {
            if (res.statusCode >= 200 && res.statusCode < 300) {
              try {
                controller.saveSnapshot('ml', targetSessionId, 'auto');
              } catch (err) {
                console.error('[dynamic-hub] ML 自动保存失败:', err);
              }
            }
          });
        }
        req.url = stripped + url.search;
        mlApp.emit('request', req, res);
        return;
      }

      // ---------- 5. Unprefixed Media Fallbacks (Zero Filename Collisions) ----------
      if (pathname.startsWith('/audio/')) {
        mhApp.emit('request', req, res);
        return;
      }
      if (pathname.startsWith('/exhibits/')) {
        mlApp.emit('request', req, res);
        return;
      }
      if (pathname.startsWith('/cards/MH2-')) {
        mhApp.emit('request', req, res);
        return;
      }
      if (pathname.startsWith('/cards/')) {
        mlApp.emit('request', req, res);
        return;
      }

      sendJson(res, 404, { error: `整合工作台未找到路径：${method} ${pathname}` });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!res.headersSent) {
        sendJson(res, 500, { error: message });
      }
    }
  });

  return { server, controller };
}
