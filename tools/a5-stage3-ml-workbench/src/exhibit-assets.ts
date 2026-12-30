import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  ALL_EXHIBITS,
  EXHIBITS_GROUP_X,
  EXHIBITS_GROUP_Y,
  PRACTICE_EXHIBIT_ML,
  type ExhibitGroup,
} from './content.ts';

export const EXHIBITS_DIR = join(import.meta.dirname, '../../a5-stage3-dynamic-assets/exhibits');

const ALLOWED_EXTS = [
  { ext: '.png', mime: 'image/png' },
  { ext: '.jpg', mime: 'image/jpeg' },
  { ext: '.jpeg', mime: 'image/jpeg' },
  { ext: '.webp', mime: 'image/webp' },
] as const;

export interface ExhibitImageAsset {
  key: string;
  exhibit_id: string;
  role: 'target' | 'distractor';
  file_name: string;
  file_path: string;
  mime: string;
  url: string;
  sha256: string;
  bytes: number;
  mtime_ms: number;
}

export interface ExhibitAssetCatalog {
  directory: string;
  /** key 形如 X01_target / X01_distractor / PRAC-A_target */
  byKey: Map<string, ExhibitImageAsset>;
  group_status: Record<
    ExhibitGroup,
    {
      ready: boolean;
      loaded_files: number;
      expected_files: number;
      missing_keys: string[];
    }
  >;
  practice_ready: boolean;
  missing_practice_keys: string[];
}

function resolveStemFile(dir: string, stem: string): { file_name: string; file_path: string; mime: string } | null {
  for (const cand of ALLOWED_EXTS) {
    const fileName = `${stem}${cand.ext}`;
    const filePath = join(dir, fileName);
    if (existsSync(filePath)) {
      const st = statSync(filePath);
      if (st.isFile() && st.size > 0) {
        return { file_name: fileName, file_path: filePath, mime: cand.mime };
      }
    }
  }
  return null;
}

export function loadExhibitAssetCatalog(exhibitsDir = EXHIBITS_DIR): ExhibitAssetCatalog {
  const byKey = new Map<string, ExhibitImageAsset>();

  for (const spec of ALL_EXHIBITS) {
    for (const role of ['target', 'distractor'] as const) {
      const stem = role === 'target' ? spec.target_file_stem : spec.distractor_file_stem;
      const found = resolveStemFile(exhibitsDir, stem);
      if (!found) continue;
      const buf = readFileSync(found.file_path);
      const st = statSync(found.file_path);
      const sha256 = createHash('sha256').update(buf).digest('hex');
      byKey.set(stem, {
        key: stem,
        exhibit_id: spec.id,
        role,
        file_name: found.file_name,
        file_path: found.file_path,
        mime: found.mime,
        url: `/exhibits/${encodeURIComponent(stem)}`,
        sha256,
        bytes: buf.length,
        mtime_ms: Math.round(st.mtimeMs),
      });
    }
  }

  const missingPracticeKeys: string[] = [];
  for (const stem of [PRACTICE_EXHIBIT_ML.target_file_stem, PRACTICE_EXHIBIT_ML.distractor_file_stem]) {
    if (!byKey.has(stem)) missingPracticeKeys.push(stem);
  }
  const practiceReady = missingPracticeKeys.length === 0;

  const evalGroup = (list: typeof EXHIBITS_GROUP_X) => {
    const missing: string[] = [...missingPracticeKeys];
    let loaded = 2 - missingPracticeKeys.length;
    for (const spec of list) {
      for (const stem of [spec.target_file_stem, spec.distractor_file_stem]) {
        if (byKey.has(stem)) loaded += 1;
        else missing.push(stem);
      }
    }
    const expected = 2 + list.length * 2;
    return {
      ready: missing.length === 0,
      loaded_files: loaded,
      expected_files: expected,
      missing_keys: missing,
    };
  };

  return {
    directory: exhibitsDir,
    byKey,
    group_status: {
      X: evalGroup(EXHIBITS_GROUP_X),
      Y: evalGroup(EXHIBITS_GROUP_Y),
    },
    practice_ready: practiceReady,
    missing_practice_keys: missingPracticeKeys,
  };
}
