export function csvEscape(val) {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function medianOf(nums) {
  const arr = nums.filter((n) => typeof n === 'number' && Number.isFinite(n)).sort((a, b) => a - b);
  if (!arr.length) return null;
  const mid = Math.floor(arr.length / 2);
  return arr.length % 2 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2;
}

export function meanOf(nums) {
  const arr = nums.filter((n) => typeof n === 'number' && Number.isFinite(n));
  if (!arr.length) return null;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

export function rangeOf(nums) {
  const arr = nums.filter((n) => typeof n === 'number' && Number.isFinite(n));
  if (arr.length < 2) return 0;
  return Math.max(...arr) - Math.min(...arr);
}

/**
 * 二次加权 Kappa（Quadratic Weighted Kappa），适用于 1..K 有序评分
 */
export function quadraticWeightedKappa(pairs, minScore = 1, maxScore = 5) {
  const n = pairs.length;
  if (!n) return null;
  const K = maxScore - minScore + 1;
  const obs = Array.from({ length: K }, () => Array(K).fill(0));
  const rowSum = Array(K).fill(0);
  const colSum = Array(K).fill(0);
  for (const [a, b] of pairs) {
    const i = a - minScore;
    const j = b - minScore;
    if (i < 0 || i >= K || j < 0 || j >= K) continue;
    obs[i][j] += 1;
    rowSum[i] += 1;
    colSum[j] += 1;
  }
  const denomSpan = (K - 1) ** 2;
  let num = 0;
  let den = 0;
  for (let i = 0; i < K; i++) {
    for (let j = 0; j < K; j++) {
      const w = ((i - j) ** 2) / denomSpan;
      const expected = (rowSum[i] * colSum[j]) / n;
      num += w * obs[i][j];
      den += w * expected;
    }
  }
  if (den === 0) return num === 0 ? 1 : 0;
  return 1 - num / den;
}

export function buildCoderLongCsv(submissions, items70) {
  const byBlind = new Map(items70.map((x) => [x.blindId, x]));
  const headers = [
    'submission_id', 'coder_role', 'coder_name', 'submitted_at', 'duration_sec',
    'order_idx', 'blind_id', 'item_id', 'group_id', 'orig_id', 'category_name', 'sample_kind',
    'importance', 'urgency', 'value_level', 'note', 'rt_ms'
  ];
  const rows = [headers.join(',')];
  for (const sub of submissions) {
    const ratings = Array.isArray(sub.ratings) ? sub.ratings : [];
    for (const r of ratings) {
      const item = byBlind.get(r.blind_id) || {};
      rows.push([
        sub.id, sub.coder_role || '', sub.coder_name || '', sub.submitted_at || '', sub.duration_sec ?? '',
        r.order_idx ?? '', r.blind_id || '', item.id || r.item_id || '', item.group || '', item.orig || '',
        item.categoryName || '', item.sampleKind || '',
        r.importance ?? '', r.urgency ?? '', r.value_level ?? '', r.note || '', r.rt_ms ?? ''
      ].map(csvEscape).join(','));
    }
  }
  return '\uFEFF' + rows.join('\r\n');
}

export function buildCoderConsensusCsv(submissions, items70) {
  const coderLabels = submissions.map((s, i) => s.coder_name || s.coder_role || `编码员${i + 1}`);
  const bySubMap = submissions.map((sub) => {
    const m = new Map();
    for (const r of sub.ratings || []) m.set(r.blind_id, r);
    return m;
  });

  const headers = [
    'item_id', 'blind_id', 'group_id', 'orig_id', 'category_name', 'sample_kind',
    'text', 'n_coders',
    'imp_scores', 'imp_median', 'imp_range',
    'urg_scores', 'urg_na_cnt', 'urg_median', 'urg_range',
    'val_levels', 'val_mode', 'val_all_agree',
    'needs_review', 'all_notes'
  ];
  const rows = [headers.join(',')];

  for (const it of items70) {
    const entries = bySubMap
      .map((m, idx) => ({ label: coderLabels[idx], rec: m.get(it.blindId) }))
      .filter((x) => x.rec);

    const impNums = entries.map((e) => Number(e.rec.importance)).filter(Number.isFinite);
    const urgNaCnt = entries.filter((e) => e.rec.urgency === 'NA').length;
    const urgNums = entries.filter((e) => e.rec.urgency !== 'NA').map((e) => Number(e.rec.urgency)).filter(Number.isFinite);
    const valList = entries.map((e) => e.rec.value_level).filter(Boolean);

    const impMed = medianOf(impNums);
    const impRng = rangeOf(impNums);
    const urgMed = medianOf(urgNums);
    const urgRng = rangeOf(urgNums);

    let valMode = '';
    let valAllAgree = '';
    if (valList.length) {
      const counts = { 高: 0, 中: 0, 低: 0 };
      for (const v of valList) if (counts[v] !== undefined) counts[v] += 1;
      const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
      valMode = sorted[0][1] === sorted[1][1] ? `${sorted[0][0]}/${sorted[1][0]}并列` : sorted[0][0];
      valAllAgree = new Set(valList).size === 1 ? '是' : '否';
    }

    const notes = entries
      .filter((e) => (e.rec.note || '').trim())
      .map((e) => `[${e.label}] ${e.rec.note.trim()}`)
      .join('；');

    const hasUrgSplit = urgNaCnt > 0 && urgNums.length > 0;
    const needsReview = entries.length >= 2 && (impRng >= 2 || urgRng >= 2 || hasUrgSplit || valAllAgree === '否' || Boolean(notes));

    rows.push([
      it.id, it.blindId, it.group, it.orig, it.categoryName, it.sampleKind,
      it.text, entries.length,
      entries.map((e) => `${e.label}:${e.rec.importance}`).join(' | '),
      impMed === null ? '' : impMed.toFixed(1),
      entries.length >= 2 ? impRng : '',
      entries.map((e) => `${e.label}:${e.rec.urgency === 'NA' ? '无法判断' : e.rec.urgency}`).join(' | '),
      urgNaCnt,
      urgMed === null ? '' : urgMed.toFixed(1),
      urgNums.length >= 2 ? urgRng : '',
      entries.map((e) => `${e.label}:${e.rec.value_level}`).join(' | '),
      valMode,
      valAllAgree,
      entries.length ? (needsReview ? '需复核' : '一致') : '',
      notes
    ].map(csvEscape).join(','));
  }

  return '\uFEFF' + rows.join('\r\n');
}
