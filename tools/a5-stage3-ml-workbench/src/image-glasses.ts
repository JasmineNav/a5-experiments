import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';
import {
  DisplayClient,
  DeviceRejection,
  NotSentError,
  collapseSystemPanel,
  grantRuntimePermissions,
  packageName as SHARED_DISPLAY_PACKAGE,
  protocol,
  type ClientOptions,
  type DisplayEvent,
} from '@lab/glasses-display';
import { PreSendError } from '@a5/glasses/contracts.ts';
import { baseDisplayMode } from '@a5/glasses/adapters/shared-glasses.ts';
import type {
  GlassesAdapter,
  GlassesEvent,
  GlassesReceipt,
  GlassesRequest,
  GlassesStatus,
  SendOptions,
} from '@a5/glasses/contracts.ts';
import { MAX_CARD_WIDTH_PX, MIN_CARD_WIDTH_PX, type CardImageAsset } from './card-assets.ts';

const execFileAsync = promisify(execFile);
const LEGACY_PACKAGES = ['link.ironip.a5.rayneo', 'link.ironip.a5.rayneo.localfix'] as const;
const DEVICE_IMAGE_CACHE_CAPACITY = 4;
const AUDIO_WARM_WINDOW_MS = 1800;
const AUDIO_PREWARM_PREFIX = 'audio-prewarm-';
const KEEP_AWAKE_INTERVAL_MS = 25_000;
const AUTO_RECONNECT_COOLDOWN_MS = 6_000;
const AUTO_WAKE_COOLDOWN_MS = 9_000;
const VOICE_OVERLAY_PACKAGE = 'com.rayneo.aispeech';

export interface Stage3ImageStatus extends GlassesStatus {
  busy?: boolean;
  image_protocol?: boolean;
  transport?: 'wireless' | 'usb' | 'mock';
  device_info?: Record<string, string>;
}

export interface PreparedCardReceipt {
  stimulus_id: string;
  image_sha256: string;
  width: number;
  height: number;
  cached: boolean;
}

export interface SyncAllCardsResult {
  synced: number;
  total: number;
  storage_directory: string;
  items: {
    stimulus_id: string;
    sha256: string;
    bytes: number;
    pushed: boolean;
    prepared: boolean;
  }[];
}

export interface Stage3GlassesAdapter extends GlassesAdapter {
  readonly supportsImageCards?: boolean;
  getStatus(): Stage3ImageStatus;
  prepareCardImage?(asset: CardImageAsset): Promise<PreparedCardReceipt>;
  syncAllCardImages?(assets: readonly CardImageAsset[]): Promise<SyncAllCardsResult>;
  wakeAndLaunchApp?(): Promise<Stage3ImageStatus>;
  maintainConnection?(options: { allowForegroundRecover: boolean }): Promise<void>;
  warmAudioHal?(): Promise<void>;
  sendImage?(
    request: GlassesRequest,
    asset: CardImageAsset,
    widthPx: number,
    options?: SendOptions,
  ): Promise<GlassesReceipt>;
  getSyncedShas?(): string[];
  getPreparedLru?(): string[];
}

export interface Stage3ImageAdapterOptions extends ClientOptions {
  durationsMs?: readonly number[];
  appPackage?: string;
}

const toned = (mode: GlassesRequest['display_mode']) =>
  mode === 'tone_8500' || mode === 'tone_timed_confirmable';

export function isWirelessSerial(serial: string): boolean {
  return /:\d+$/.test(serial.trim());
}

async function defaultRun(cmd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync(cmd, args, { timeout: 20_000, maxBuffer: 4 * 1024 * 1024 });
  return String(stdout ?? '');
}

/**
 * 阶段三 ML 专用真机图片卡片适配器（支持无线 Wi-Fi ADB IP:5555 与 USB ADB）：
 * - 复用 @lab/glasses-display 的 DisplayClient（glasses-display/2 协议），不改动共享 packages/；
 * - 无线路由下默认启用 hardware 身份绑定，确保同副眼镜跨 USB/Wi-Fi 切换仍保持设备标识稳定；
 * - 支持透明底 PNG 预传、4 槽 LRU 预热、静音预热音画同步及拦截系统更新弹窗的唤醒恢复；
 * - 失败绝不回退 show_text 或 mock。
 */
export class Stage3ImageGlassesAdapter implements Stage3GlassesAdapter {
  readonly supportsImageCards = true;
  readonly durationsMs: readonly number[];
  private readonly client?: DisplayClient;
  private readonly route: string;
  private readonly transport: 'wireless' | 'usb';
  private readonly adbPath: string;
  private readonly appPackage: string;
  private readonly runCmd: (cmd: string, args: string[]) => Promise<string>;
  private readonly pushedShas = new Set<string>();
  private readonly preparedLru: string[] = [];
  private lastAudioWarmMonoMs = 0;
  private lastKeepAwakeMonoMs = 0;
  private lastRecoverMonoMs = 0;
  private lastConnected = false;
  private lastClockId: string | null = null;
  private eventLedgerId: string | null = null;
  private eventCursor = 0;
  private audioWarming?: Promise<void>;
  private wakePromise?: Promise<Stage3ImageStatus>;
  private maintainPromise?: Promise<void>;
  private polling?: Promise<void>;
  private prepChain: Promise<unknown> = Promise.resolve();

  constructor(serial: string, options: Stage3ImageAdapterOptions = {}) {
    if (serial && !/^[A-Za-z0-9_.:\[\]-]{1,128}$/.test(serial)) {
      throw new Error('A5_GLASSES_SERIAL 无效。');
    }
    const { durationsMs, appPackage, ...clientOpts } = options;
    if (durationsMs !== undefined && (!durationsMs.length || durationsMs.some((v) => !Number.isInteger(v) || v <= 0))) {
      throw new Error('显示时长配置必须是正整数毫秒列表。');
    }
    this.durationsMs = Object.freeze([...(durationsMs ?? [15000])]);
    this.route = serial;
    this.transport = isWirelessSerial(serial) ? 'wireless' : 'usb';
    this.adbPath = clientOpts.adb || 'adb';
    this.appPackage = appPackage || SHARED_DISPLAY_PACKAGE;
    this.runCmd = clientOpts.run ?? defaultRun;
    if (serial) {
      const identity = clientOpts.identity ?? (this.transport === 'wireless' ? 'hardware' : 'adb');
      this.client = new DisplayClient(serial, { ...clientOpts, adb: this.adbPath, identity });
    }
  }

  getStatus(): Stage3ImageStatus {
    const base = this.client?.getStatus();
    if (!base) {
      return {
        source: 'device',
        connected: false,
        ready: false,
        busy: false,
        image_protocol: false,
        transport: this.transport,
        route: this.route,
        error: 'device_serial_missing',
        protocol,
      };
    }
    return { ...base, transport: this.transport };
  }

  getSyncedShas(): string[] {
    return [...this.pushedShas];
  }

  getPreparedLru(): string[] {
    return [...this.preparedLru];
  }

  private markPrepared(sha: string): void {
    const idx = this.preparedLru.indexOf(sha);
    if (idx >= 0) this.preparedLru.splice(idx, 1);
    this.preparedLru.unshift(sha);
    while (this.preparedLru.length > DEVICE_IMAGE_CACHE_CAPACITY) {
      this.preparedLru.pop();
    }
  }

  async probe(): Promise<void> {
    if (this.transport === 'wireless' && this.route && !this.getStatus().connected) {
      await this.runCmd(this.adbPath, ['connect', this.route]).catch(() => {});
    }
    await this.client?.probe();
  }

  async reconnect(): Promise<void> {
    await this.polling;
    this.preparedLru.length = 0;
    this.lastAudioWarmMonoMs = 0;
    if (this.transport === 'wireless' && this.route) {
      await this.runCmd(this.adbPath, ['connect', this.route]).catch(() => {});
    }
    await this.client?.reconnect();
  }

  async warmAudioHal(): Promise<void> {
    if (!this.client) return;
    if (performance.now() - this.lastAudioWarmMonoMs < AUDIO_WARM_WINDOW_MS) return;
    const st = this.getStatus();
    if (!st.connected || !st.ready || st.busy) return;
    if (this.audioWarming) return this.audioWarming;
    this.audioWarming = (async () => {
      try {
        const prewarmId: `${string}-${string}-${string}-${string}-${string}` =
          `${AUDIO_PREWARM_PREFIX}${Date.now().toString(36)}-${randomUUID().slice(0, 8)}-${randomUUID().slice(0, 4)}`;
        await this.client!.playTone({ preset: 'notification', duration_ms: 983, volume: 0 }, prewarmId);
        this.lastAudioWarmMonoMs = performance.now();
        await new Promise((r) => setTimeout(r, 30));
      } catch {
        // 预热失败不阻断正式显示
      }
    })();
    try {
      await this.audioWarming;
    } finally {
      this.audioWarming = undefined;
    }
  }

  // 唤醒眼镜、收起系统更新/状态栏弹窗并将共享显示端带到前台常亮
  async wakeAndLaunchApp(): Promise<Stage3ImageStatus> {
    if (!this.route) throw new Error('未配置 A5_GLASSES_SERIAL，无法唤醒眼镜。');
    if (this.wakePromise) return this.wakePromise;
    this.wakePromise = (async () => {
      if (this.transport === 'wireless') {
        await this.runCmd(this.adbPath, ['connect', this.route]).catch(() => {});
      }
      const target = { run: this.runCmd, adb: this.adbPath, serial: this.route };
      await this.runCmd(this.adbPath, ['-s', this.route, 'shell', 'input', 'keyevent', 'KEYCODE_WAKEUP']).catch(() => {});
      await this.runCmd(this.adbPath, ['-s', this.route, 'shell', 'wm', 'dismiss-keyguard']).catch(() => {});
      // 防止雷鸟语音悬浮窗抢占显示端焦点
      await this.runCmd(this.adbPath, [
        '-s',
        this.route,
        'shell',
        'appops',
        'set',
        VOICE_OVERLAY_PACKAGE,
        'SYSTEM_ALERT_WINDOW',
        'ignore',
      ]).catch(() => {});
      await collapseSystemPanel(target, { packageName: this.appPackage }).catch(() => {});
      for (const oldPkg of LEGACY_PACKAGES) {
        await this.runCmd(this.adbPath, ['-s', this.route, 'shell', 'am', 'force-stop', oldPkg]).catch(() => {});
      }
      await grantRuntimePermissions(target, { packageName: this.appPackage }).catch(() => {});
      await this.runCmd(this.adbPath, [
        '-s',
        this.route,
        'shell',
        'am',
        'start',
        '-W',
        '-f',
        '0x34000000',
        '-n',
        `${this.appPackage}/.MainActivity`,
      ]);
      await new Promise((r) => setTimeout(r, 1000));
      await this.probe();
      if (!this.getStatus().ready) {
        // 清理无线联网后可能遮挡前台的系统更新弹窗，然后冷重启共享显示端
        await this.runCmd(this.adbPath, ['-s', this.route, 'shell', 'input', 'keyevent', 'KEYCODE_BACK']).catch(() => {});
        await this.runCmd(this.adbPath, ['-s', this.route, 'shell', 'am', 'force-stop', this.appPackage]).catch(() => {});
        await new Promise((r) => setTimeout(r, 350));
        await this.runCmd(this.adbPath, ['-s', this.route, 'shell', 'input', 'keyevent', 'KEYCODE_WAKEUP']).catch(() => {});
        await this.runCmd(this.adbPath, ['-s', this.route, 'shell', 'wm', 'dismiss-keyguard']).catch(() => {});
        await this.runCmd(this.adbPath, [
          '-s',
          this.route,
          'shell',
          'am',
          'start',
          '-W',
          '-n',
          `${this.appPackage}/.MainActivity`,
        ]);
        await new Promise((r) => setTimeout(r, 1300));
        this.preparedLru.length = 0;
        await this.reconnect();
      }
      if (this.getStatus().connected && this.getStatus().ready) {
        await this.client?.call('display_config', { keep_awake: true, screen_on: true }).catch(() => {});
        this.lastKeepAwakeMonoMs = performance.now();
      }
      return this.getStatus();
    })();
    try {
      return await this.wakePromise;
    } finally {
      this.wakePromise = undefined;
    }
  }

  /**
   * 后台防休眠与无线断线守护（严格节流、展示保护期不抢焦点、断线恢复绝不重放过期通知）：
   * - 连接正常且空闲时每 25 秒续期 keep_awake/screen_on；
   * - 无线断连时节流自动执行 adb connect + reconnect 并清空本地 LRU，确保重连后自动重新 prepare；
   * - 非展示期若系统弹窗/熄屏导致 ready=false，自动拉起显示端回前台。
   */
  async maintainConnection(options: { allowForegroundRecover: boolean }): Promise<void> {
    if (!this.client || !this.route) return;
    if (this.maintainPromise || this.wakePromise) return;
    this.maintainPromise = (async () => {
      try {
        const now = performance.now();
        const st = this.getStatus();
        const currentClockId = typeof st.device_info?.clock_id === 'string' ? st.device_info.clock_id : null;
        if ((!this.lastConnected && st.connected) || (currentClockId && this.lastClockId && currentClockId !== this.lastClockId)) {
          this.preparedLru.length = 0;
          this.lastAudioWarmMonoMs = 0;
        }
        this.lastConnected = st.connected;
        if (currentClockId) this.lastClockId = currentClockId;

        if (st.connected && st.ready && !st.busy) {
          if (now - this.lastKeepAwakeMonoMs >= KEEP_AWAKE_INTERVAL_MS) {
            await this.client!.call('display_config', { keep_awake: true, screen_on: true }).catch(() => {});
            this.lastKeepAwakeMonoMs = performance.now();
          }
          return;
        }

        if (!st.connected) {
          if (now - this.lastRecoverMonoMs < AUTO_RECONNECT_COOLDOWN_MS) return;
          this.lastRecoverMonoMs = now;
          this.preparedLru.length = 0;
          this.lastAudioWarmMonoMs = 0;
          if (this.transport === 'wireless') {
            await this.runCmd(this.adbPath, ['connect', this.route]).catch(() => {});
          }
          await this.reconnect().catch(() => {});
          const after = this.getStatus();
          if (after.connected && after.ready && !after.busy) {
            await this.client!.call('display_config', { keep_awake: true, screen_on: true }).catch(() => {});
            this.lastKeepAwakeMonoMs = performance.now();
          }
          return;
        }

        if (st.connected && !st.ready && !st.busy && options.allowForegroundRecover) {
          if (now - this.lastRecoverMonoMs < AUTO_WAKE_COOLDOWN_MS) return;
          this.lastRecoverMonoMs = now;
          await this.wakeAndLaunchApp().catch(() => {});
        }
      } catch {
        // 守护异常不抛出，避免中断主服务轮询
      }
    })();
    try {
      await this.maintainPromise;
    } finally {
      this.maintainPromise = undefined;
    }
  }

  async syncAllCardImages(assets: readonly CardImageAsset[]): Promise<SyncAllCardsResult> {
    if (!this.client || !this.route) throw new Error('眼镜序列号未配置。');
    if (!assets.length) throw new Error('当前 ML 卡片目录为空，请确认 assets/cards/ML-*.png 已就绪。');
    const work = this.prepChain.then(async (): Promise<SyncAllCardsResult> => {
      let st = this.getStatus();
      if (!st.connected) {
        await this.probe();
        st = this.getStatus();
      }
      if (!st.connected) throw new Error(st.error || 'device_disconnected');
      if (st.busy) throw new Error('眼镜正在显示消息，请等待消息结束后再预传卡片。');
      if (!st.image_protocol) throw new Error('当前显示端不支持图片卡片协议（需要 v2.4.1 共享显示端）。');

      const storage = await this.client!.call('image_storage');
      if (
        storage.storage_ready !== true ||
        typeof storage.directory !== 'string' ||
        (!storage.directory.startsWith('/storage/') && !storage.directory.startsWith('/sdcard/'))
      ) {
        throw new Error('眼镜图片存储目录未就绪。');
      }
      const dir = storage.directory;
      const items: SyncAllCardsResult['items'] = [];

      for (const asset of assets) {
        const dest = `${dir}/${asset.sha256}.png`;
        await this.runCmd(this.adbPath, ['-s', this.route, 'push', asset.file_path, dest]);
        this.pushedShas.add(asset.sha256);
        items.push({
          stimulus_id: asset.stimulus_id,
          sha256: asset.sha256,
          bytes: asset.bytes,
          pushed: true,
          prepared: false,
        });
      }

      for (let i = items.length - 1; i >= 0; i -= 1) {
        const asset = assets[i];
        const reply = await this.client!.call('prepare_image', { image_sha256: asset.sha256 });
        if (reply.image_sha256 !== asset.sha256) throw new Error(`device_image_hash_mismatch:${asset.stimulus_id}`);
        if (
          !Number.isSafeInteger(reply.width) ||
          Number(reply.width) <= 0 ||
          !Number.isSafeInteger(reply.height) ||
          Number(reply.height) <= 0
        ) {
          throw new Error(`device_invalid_image_receipt:${asset.stimulus_id}`);
        }
        this.markPrepared(asset.sha256);
        items[i].prepared = true;
      }

      return { synced: items.length, total: assets.length, storage_directory: dir, items };
    });
    this.prepChain = work.catch(() => {});
    return work;
  }

  async prepareCardImage(asset: CardImageAsset): Promise<PreparedCardReceipt> {
    if (!this.client) throw new Error('device_serial_missing');
    const work = this.prepChain.then(async (): Promise<PreparedCardReceipt> => {
      let st = this.getStatus();
      if (!st.connected) {
        await this.probe();
        st = this.getStatus();
      }
      if (!st.connected) throw new Error(st.error || 'device_disconnected');
      if (!st.image_protocol) throw new Error('device_image_protocol_unsupported');

      if (this.preparedLru.includes(asset.sha256)) {
        return {
          stimulus_id: asset.stimulus_id,
          image_sha256: asset.sha256,
          width: asset.source_width,
          height: asset.source_height,
          cached: true,
        };
      }

      if (this.pushedShas.has(asset.sha256)) {
        try {
          const reply = await this.client!.call('prepare_image', { image_sha256: asset.sha256 });
          if (
            reply.image_sha256 === asset.sha256 &&
            Number.isSafeInteger(reply.width) &&
            Number.isSafeInteger(reply.height)
          ) {
            this.markPrepared(asset.sha256);
            return {
              stimulus_id: asset.stimulus_id,
              image_sha256: asset.sha256,
              width: Number(reply.width),
              height: Number(reply.height),
              cached: false,
            };
          }
        } catch {
          this.pushedShas.delete(asset.sha256);
        }
      }

      const prepared = await this.client!.prepareImage(asset.file_path, asset.sha256, {
        appPackage: st.device_info?.app_package ?? this.appPackage,
      });
      this.pushedShas.add(asset.sha256);
      this.markPrepared(asset.sha256);
      return {
        stimulus_id: asset.stimulus_id,
        image_sha256: prepared.image_sha256,
        width: prepared.width,
        height: prepared.height,
        cached: false,
      };
    });
    this.prepChain = work.catch(() => {});
    return work;
  }

  async send(request: GlassesRequest, options: SendOptions = {}): Promise<GlassesReceipt> {
    const state = this.getStatus();
    const t_send = new Date().toISOString();
    if (request.device_id !== state.device_id) throw new PreSendError('device_binding_mismatch');
    if (
      !request.text.trim() ||
      Buffer.byteLength(request.text) > 16000 ||
      !this.durationsMs.includes(request.duration_ms)
    ) {
      throw new PreSendError('device_invalid_stimulus');
    }
    const caps = state.capabilities;
    if (
      !caps ||
      !caps.commands.includes('show_text') ||
      !caps.display_modes.includes(baseDisplayMode(request.display_mode)) ||
      request.duration_ms < caps.text_duration_ms.min ||
      request.duration_ms > caps.text_duration_ms.max ||
      (toned(request.display_mode) && (!caps.tone || !caps.tone_presets?.includes('notification')))
    ) {
      throw new PreSendError('device_capability_missing');
    }
    const receipt = (
      status: GlassesReceipt['status'],
      error: string | null,
      extra: Partial<GlassesReceipt> = {},
    ): GlassesReceipt => ({
      request_id: request.request_id,
      device_id: request.device_id,
      source: 'device',
      status,
      t_send,
      t_ack: null,
      t_display: null,
      t_hide: null,
      display_time_source: 'unavailable',
      error,
      ...extra,
    });
    try {
      if (!this.client) throw new NotSentError('device_disconnected');
      const reply = await this.client.call(
        'show_text',
        {
          ...request,
          display_mode: baseDisplayMode(request.display_mode),
          ...(toned(request.display_mode) ? { tone: { preset: 'notification', duration_ms: 983, volume: 1 } } : {}),
        },
        options,
      );
      if (reply.request_id !== request.request_id) throw new Error('device_request_id_mismatch');
      return receipt('accepted', null, { t_ack: new Date().toISOString(), evidence: reply });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      if (error instanceof NotSentError) return receipt('not_sent', reason);
      if (error instanceof DeviceRejection) return receipt('failed', reason, { evidence: error.evidence });
      return receipt('unacknowledged', reason);
    }
  }

  async sendImage(
    request: GlassesRequest,
    asset: CardImageAsset,
    widthPx: number,
    options: SendOptions = {},
  ): Promise<GlassesReceipt> {
    const state = this.getStatus();
    const t_send = new Date().toISOString();
    if (request.device_id !== state.device_id) throw new PreSendError('device_binding_mismatch');
    if (!Number.isInteger(widthPx) || widthPx < MIN_CARD_WIDTH_PX || widthPx > MAX_CARD_WIDTH_PX) {
      throw new PreSendError('device_invalid_image_width');
    }
    if (!this.durationsMs.includes(request.duration_ms)) {
      throw new PreSendError('device_invalid_stimulus');
    }
    const caps = state.capabilities;
    if (
      !state.image_protocol ||
      !caps ||
      !caps.commands.includes('show_image') ||
      !caps.commands.includes('prepare_image') ||
      !caps.display_modes.includes(baseDisplayMode(request.display_mode)) ||
      request.duration_ms < caps.text_duration_ms.min ||
      request.duration_ms > caps.text_duration_ms.max ||
      (toned(request.display_mode) && (!caps.tone || !caps.tone_presets?.includes('notification')))
    ) {
      throw new PreSendError('device_image_capability_missing');
    }

    const receipt = (
      status: GlassesReceipt['status'],
      error: string | null,
      extra: Partial<GlassesReceipt> = {},
    ): GlassesReceipt => ({
      request_id: request.request_id,
      device_id: request.device_id,
      source: 'device',
      status,
      t_send,
      t_ack: null,
      t_display: null,
      t_hide: null,
      display_time_source: 'unavailable',
      error,
      ...extra,
    });

    try {
      await this.prepareCardImage(asset);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      return receipt('failed', `prepare_image_failed:${reason}`);
    }

    if (toned(request.display_mode)) {
      await this.warmAudioHal();
      if (options.signal?.aborted) {
        return receipt('not_sent', 'send_aborted_before_show');
      }
    }

    const payload = {
      request_id: request.request_id,
      device_id: request.device_id,
      session_id: request.session_id,
      participant_id: request.participant_id,
      stage_id: request.stage_id,
      message_id: request.message_id,
      image_sha256: asset.sha256,
      image_width_px: widthPx,
      duration_ms: request.duration_ms,
      display_mode: baseDisplayMode(request.display_mode),
      ...(toned(request.display_mode) ? { tone: { preset: 'notification', duration_ms: 983, volume: 1 } } : {}),
    };

    try {
      if (!this.client) throw new NotSentError('device_disconnected');
      const reply = await this.client.call('show_image', payload, options);
      if (reply.request_id !== request.request_id) throw new Error('device_request_id_mismatch');
      if (reply.image_sha256 !== asset.sha256) throw new Error('device_image_integrity_mismatch');
      if (toned(request.display_mode)) this.lastAudioWarmMonoMs = performance.now();
      return receipt('accepted', null, {
        t_ack: new Date().toISOString(),
        evidence: {
          ...reply,
          render_type: 'image',
          image_sha256: asset.sha256,
          image_width_px: widthPx,
        },
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      if (error instanceof NotSentError) return receipt('not_sent', reason);
      if (error instanceof DeviceRejection) return receipt('failed', reason, { evidence: error.evidence });
      return receipt(reason === 'device_image_integrity_mismatch' ? 'failed' : 'unacknowledged', reason);
    }
  }

  private async control(command: string, request: { request_id: string; device_id?: string }) {
    if (request.device_id !== this.getStatus().device_id) throw new Error('device_binding_mismatch');
    if (!this.client) throw new Error('device_disconnected');
    const reply = await this.client.call(command, request);
    if (reply.request_id !== request.request_id) throw new Error(`device_${command}_identity_mismatch`);
  }

  confirm(request: { request_id: string; device_id?: string }): Promise<void> {
    return this.control('confirm', request);
  }

  cancel(request: { request_id: string; device_id?: string }): Promise<void> {
    return this.control('cancel', request);
  }

  async pollEvents(receive: (event: GlassesEvent) => void): Promise<void> {
    if (this.polling || !this.client) return this.polling;
    this.polling = (async () => {
      let st = this.getStatus();
      if (!st.connected) {
        await this.client!.probe().catch(() => {});
        st = this.getStatus();
      }
      if (!st.connected || !st.device_id) return;

      const expectedDeviceId = st.device_id;
      const MAX_DRAIN_PAGES = 120;
      for (let page = 0; page < MAX_DRAIN_PAGES; page += 1) {
        const reply = await this.client!.call('events', { after: this.eventCursor });
        if (!reply || typeof reply.ledger_id !== 'string' || !Array.isArray(reply.events)) {
          break;
        }
        if (this.eventLedgerId !== reply.ledger_id) {
          this.eventLedgerId = reply.ledger_id;
          if (this.eventCursor > 0) {
            this.eventCursor = 0;
            continue;
          }
        }
        const batch = reply.events as { seq?: number; event?: DisplayEvent }[];
        if (!batch.length) break;

        let progressed = false;
        for (const item of batch) {
          const seq = item?.seq;
          const e = item?.event;
          if (!Number.isSafeInteger(seq) || Number(seq) <= this.eventCursor || !e) continue;
          this.eventCursor = Number(seq);
          progressed = true;
          if (e.device_id !== expectedDeviceId) continue;
          if (typeof e.request_id === 'string' && e.request_id.startsWith(AUDIO_PREWARM_PREFIX)) continue;
          receive(
            (e.display_mode === 'timed_confirmable' && e.tone
              ? { ...e, display_mode: 'tone_timed_confirmable' }
              : e.display_mode === 'timed' || e.display_mode === 'timed_confirmable'
                ? { ...e, display_mode: e.tone ? 'tone_8500' : 'legacy_8500' }
                : e) as unknown as GlassesEvent,
          );
        }
        if (!progressed || batch.length < 25) break;
      }
    })();
    try {
      await this.polling;
    } finally {
      this.polling = undefined;
    }
  }

  async close(): Promise<void> {
    await this.client?.close();
    await this.polling;
  }
}
