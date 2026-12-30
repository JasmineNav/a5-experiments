import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ALL_STIMULI, type LoadCondition } from './content.ts';

export const ML_CARDS_DIR = join(import.meta.dirname, '../../a5-stage3-ml-workbench/assets/cards');
export const MH_CARDS_DIR = join(import.meta.dirname, '../../a5-stage3-mh-workbench/assets/cards');

export const FIGMA_CARD_BASE_WIDTH_PX = 422;
export const DEFAULT_CARD_WIDTH_PX = 295;
export const MIN_CARD_WIDTH_PX = 160;
export const MAX_CARD_WIDTH_PX = 520;

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export interface CardImageAsset {
  stimulus_id: string;
  load_condition: LoadCondition;
  file_name: string;
  file_path: string;
  url: string;
  sha256: string;
  bytes: number;
  source_width: number;
  source_height: number;
  color_type: number;
  has_alpha: boolean;
  mtime_ms: number;
}

export interface CardAssetLoadResult {
  directories: Record<LoadCondition, string>;
  assets: Map<string, CardImageAsset>;
  missing: string[];
  invalid: { stimulus_id: string; reason: string }[];
}

export function normalizeCardWidthPx(raw: unknown): number {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) return DEFAULT_CARD_WIDTH_PX;
  return Math.max(MIN_CARD_WIDTH_PX, Math.min(MAX_CARD_WIDTH_PX, n));
}

export function scaleFromWidthPx(widthPx: number): number {
  return Number((widthPx / FIGMA_CARD_BASE_WIDTH_PX).toFixed(2));
}

function parsePngHeader(buf: Buffer): { width: number; height: number; colorType: number } | null {
  if (buf.length < 29) return null;
  if (!buf.subarray(0, 8).equals(PNG_SIG)) return null;
  if (buf.subarray(12, 16).toString('ascii') !== 'IHDR') return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const colorType = buf[25];
  if (!width || !height) return null;
  return { width, height, colorType };
}

export function loadUnifiedCardCatalog(
  mlDir = ML_CARDS_DIR,
  mhDir = MH_CARDS_DIR,
): CardAssetLoadResult {
  const assets = new Map<string, CardImageAsset>();
  const missing: string[] = [];
  const invalid: { stimulus_id: string; reason: string }[] = [];

  for (const stim of ALL_STIMULI) {
    const dir = stim.load_condition === 'ML' ? mlDir : mhDir;
    const fileName = `${stim.id}.png`;
    const filePath = join(dir, fileName);
    if (!existsSync(filePath)) {
      missing.push(stim.id);
      continue;
    }
    try {
      const st = statSync(filePath);
      if (!st.isFile() || st.size === 0) {
        invalid.push({ stimulus_id: stim.id, reason: '文件为空或非常规文件' });
        continue;
      }
      const buf = readFileSync(filePath);
      const header = parsePngHeader(buf);
      if (!header) {
        invalid.push({ stimulus_id: stim.id, reason: '不是有效的 PNG 图片' });
        continue;
      }
      const sha256 = createHash('sha256').update(buf).digest('hex');
      assets.set(stim.id, {
        stimulus_id: stim.id,
        load_condition: stim.load_condition,
        file_name: fileName,
        file_path: filePath,
        url: `/cards/${stim.id}.png`,
        sha256,
        bytes: buf.length,
        source_width: header.width,
        source_height: header.height,
        color_type: header.colorType,
        has_alpha: header.colorType === 6 || header.colorType === 4,
        mtime_ms: Math.round(st.mtimeMs),
      });
    } catch (err) {
      invalid.push({ stimulus_id: stim.id, reason: err instanceof Error ? err.message : String(err) });
    }
  }

  return {
    directories: { ML: mlDir, MH: mhDir },
    assets,
    missing,
    invalid,
  };
}
