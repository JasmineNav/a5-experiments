import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SH_STIMULI } from './content.ts';

export const FIGMA_CARD_BASE_WIDTH_PX = 422;
export const DEFAULT_CARD_SCALE = 1;
export const DEFAULT_CARD_WIDTH_PX = Math.round(FIGMA_CARD_BASE_WIDTH_PX * DEFAULT_CARD_SCALE); // 422px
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
    throw new Error(`卡片 PNG 尺寸超出显示端限制（最大 ${MAX_CARD_SOURCE_WIDTH}×${MAX_CARD_SOURCE_HEIGHT}）：${filePath} (${width}×${height})`);
  }
  return { width, height };
}

export function loadCardAssetCatalog(cardsDir = CARDS_DIR): ReadonlyMap<string, CardImageAsset> {
  const catalog = new Map<string, CardImageAsset>();
  for (const stim of SH_STIMULI) {
    const fileName = `${stim.id}.png`;
    const filePath = join(cardsDir, fileName);
    if (!existsSync(filePath)) {
      throw new Error(`缺少卡片图片资源：${filePath}`);
    }
    const bytes = readFileSync(filePath);
    if (bytes.length === 0 || bytes.length > MAX_CARD_IMAGE_BYTES) {
      throw new Error(`卡片图片大小无效（最大 2 MiB）：${filePath} (${bytes.length} bytes)`);
    }
    const { width, height } = parsePngDimensions(bytes, filePath);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    catalog.set(stim.id, {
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
  }
  return catalog;
}
