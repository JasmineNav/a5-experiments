import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SL_STIMULI } from './content.ts';

export const FIGMA_CARD_BASE_WIDTH_PX = 422;
export const DEFAULT_CARD_SCALE = 0.7;
export const DEFAULT_CARD_WIDTH_PX = Math.round(FIGMA_CARD_BASE_WIDTH_PX * DEFAULT_CARD_SCALE); // 295px
export const MIN_CARD_WIDTH_PX = 100;
export const MAX_CARD_WIDTH_PX = 600;
export const MAX_CARD_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_CARD_SOURCE_WIDTH = 3000;
export const MAX_CARD_SOURCE_HEIGHT = 1500;

export interface CardImageAsset {
  stimulus_id: string;
  label: string;
  value_label: string;
  file_name: string;
  file_path: string;
  url_path: string;
  sha256: string;
  bytes: number;
  source_width: number;
  source_height: number;
}

export interface CardAssetLoadResult {
  assets: ReadonlyMap<string, CardImageAsset>;
  missing_ids: readonly string[];
  invalid_errors: readonly string[];
  total_expected: number;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const CARDS_DIR = join(import.meta.dirname, '../assets/cards');

export function normalizeCardWidthPx(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) {
    throw new Error(`图片显示宽度必须是 ${MIN_CARD_WIDTH_PX}—${MAX_CARD_WIDTH_PX} 之间的整数像素。`);
  }
  const rounded = Math.round(n);
  if (rounded < MIN_CARD_WIDTH_PX || rounded > MAX_CARD_WIDTH_PX) {
    throw new Error(`图片显示宽度超出显示协议范围（允许 ${MIN_CARD_WIDTH_PX}—${MAX_CARD_WIDTH_PX} px，收到 ${rounded} px）。`);
  }
  return rounded;
}

export function scaleFromWidthPx(widthPx: number): number {
  return Number((widthPx / FIGMA_CARD_BASE_WIDTH_PX).toFixed(3));
}

export function resolveInitialCardWidthPx(env: Record<string, string | undefined> = process.env): number {
  if (env.A5_CARD_WIDTH_PX && env.A5_CARD_WIDTH_PX.trim()) {
    return normalizeCardWidthPx(env.A5_CARD_WIDTH_PX.trim());
  }
  if (env.A5_CARD_SCALE && env.A5_CARD_SCALE.trim()) {
    const scale = Number(env.A5_CARD_SCALE.trim());
    if (!Number.isFinite(scale) || scale <= 0) {
      throw new Error(`A5_CARD_SCALE 无效：${env.A5_CARD_SCALE}`);
    }
    return normalizeCardWidthPx(FIGMA_CARD_BASE_WIDTH_PX * scale);
  }
  return DEFAULT_CARD_WIDTH_PX;
}

export function parsePngDimensions(bytes: Buffer, filePath: string): { width: number; height: number } {
  if (bytes.length < 24 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error(`卡片图片不是有效的 PNG 文件：${filePath}`);
  }
  const chunkType = bytes.subarray(12, 16).toString('ascii');
  if (chunkType !== 'IHDR') {
    throw new Error(`卡片 PNG 缺少 IHDR 头：${filePath}`);
  }
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (width <= 0 || height <= 0 || width > MAX_CARD_SOURCE_WIDTH || height > MAX_CARD_SOURCE_HEIGHT) {
    throw new Error(
      `卡片 PNG 尺寸超出显示端限制（最大 ${MAX_CARD_SOURCE_WIDTH}×${MAX_CARD_SOURCE_HEIGHT}）：${filePath} (${width}×${height})`,
    );
  }
  return { width, height };
}

/**
 * 容错加载 SL 透明底 PNG 卡片目录：
 * - 允许工作台在卡片尚未导完时先空目录启动（便于先预演流程或等待 Figma 导图落地）；
 * - 一旦 PNG 就位，调用方（或热重载接口）立即完成 PNG 头、尺寸与 SHA-256 严格校验；
 * - 真机图片模式下若存在缺失卡片，严禁静默降级或创建正式会话。
 */
export function loadCardAssetCatalog(cardsDir = CARDS_DIR): CardAssetLoadResult {
  const assets = new Map<string, CardImageAsset>();
  const missing: string[] = [];
  const invalid: string[] = [];

  for (const stim of SL_STIMULI) {
    const fileName = `${stim.id}.png`;
    const filePath = join(cardsDir, fileName);
    if (!existsSync(filePath)) {
      missing.push(stim.id);
      continue;
    }
    try {
      const bytes = readFileSync(filePath);
      if (bytes.length === 0 || bytes.length > MAX_CARD_IMAGE_BYTES) {
        throw new Error(`大小无效（最大 2 MiB，当前 ${bytes.length} bytes）`);
      }
      const { width, height } = parsePngDimensions(bytes, filePath);
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      assets.set(stim.id, {
        stimulus_id: stim.id,
        label: `${stim.id} · ${stim.app_label}`,
        value_label: stim.value_label,
        file_name: fileName,
        file_path: filePath,
        url_path: `/cards/${fileName}`,
        sha256,
        bytes: bytes.length,
        source_width: width,
        source_height: height,
      });
    } catch (err) {
      invalid.push(`${stim.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return {
    assets,
    missing_ids: missing,
    invalid_errors: invalid,
    total_expected: SL_STIMULI.length,
  };
}
