import { STAGE2_CASES, CARD_SVGS, SYNC_META } from './cases-data.js';
import {
  SURVEY_VERSION,
  PARTICIPANT_COUNT,
  LATIN_SQUARE_10X5,
  SHARED_PREMISE,
  BUSINESS_CATEGORIES,
  DIMENSION_DEFINITIONS,
  Q1_TITLE,
  Q1_VALUE_OPTIONS,
  Q2_TITLE,
  Q2_IMPORTANCE_OPTIONS,
  Q3_TITLE,
  Q3_URGENCY_OPTIONS,
  Q3_CANNOT_JUDGE_OPTION,
  UNSURE_TARGETS,
  FIGMA_REVIEW_NOTES,
  REFERENCES
} from './protocol-data.js';

const STORAGE_KEY = 'a5_stage2_survey_draft_v3_60';
const URL_PARAMS = new URLSearchParams(window.location.search);
const IS_PURE_SURVEY = URL_PARAMS.get('mode') === 'survey';
const LOCKED_PARTICIPANT = (URL_PARAMS.get('p') || URL_PARAMS.get('pid') || '').trim().toUpperCase();
const INITIAL_RUN_MODE = URL_PARAMS.get('run') === 'test' ? 'test' : 'formal';

const CASE_BY_ID = new Map(STAGE2_CASES.map((c) => [c.id, c]));

// 分组与总条数由 60 条定案材料自动推导；10 人 × 5 组采用协议中预设的 Williams 平衡拉丁方
const GROUPS_ORDER = Array.from(new Set(STAGE2_CASES.map((c) => c.group))).sort();
const GROUP_COUNT = GROUPS_ORDER.length;
const TOTAL_CASES = STAGE2_CASES.length;
const GROUP_SIZE = Object.fromEntries(
  GROUPS_ORDER.map((g) => [g, STAGE2_CASES.filter((c) => c.group === g).length])
);
const MATERIAL_SIGNATURE = String(
  hashString(STAGE2_CASES.map((c) => `${c.id}:${c.group}`).join('|'))
);
const LATIN_SQUARE_SLOTS = LATIN_SQUARE_10X5.map((slot) => ({
  ...slot,
  groups: slot.groups.slice()
}));

function blockOffset(blockIndex) {
  let sum = 0;
  for (let b = 0; b < blockIndex; b += 1) sum += (appState.blockSchedules[b] || []).length;
  return sum;
}

const appState = {
  view: 'survey',
  records: [],
  nextSlot: LATIN_SQUARE_SLOTS[0],
  // Survey runtime state
  step: 'welcome', // 'welcome' | 'guide' | 'trial' | 'rest' | 'done'
  sessionId: '',
  participantId: LOCKED_PARTICIPANT || 'P01',
  respondentNote: '',
  runMode: INITIAL_RUN_MODE,
  consentChecked: false,
  latinRow: 1,
  groupOrder: GROUPS_ORDER.slice(),
  shuffleSeed: '',
  blockSchedules: [],
  answers: {},
  blockIndex: 0,
  trialIndex: 0,
  trialPresentedAt: 0,
  startedAt: '',
  restStartedAt: 0,
  restTimerId: null,
  restLogs: [],
  postFeedback: '',
  submittedRecord: null,
  submitting: false,
  savedDraft: null,
  // Library filters
  libSearch: '',
  libCategory: 'ALL',
  libGroup: 'ALL',
  libTag: 'ALL',
  libCell: null,
  // Analytics controls
  analyticsIncludeTest: false,
  wI: 50,
  wU: 50,
  tLow: 2.35,
  tHigh: 3.65,
  splitValidationOnly: false,
  itemSort: 'id'
};

// ---------- Utilities ----------
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seededShuffle(list, seedStr) {
  const arr = list.slice();
  const rand = mulberry32(hashString(seedStr));
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function resolveLatinSlot(participantId) {
  const upper = String(participantId || '').trim().toUpperCase();
  const exact = LATIN_SQUARE_SLOTS.find((s) => s.participantId === upper);
  if (exact) return { ...exact, groups: exact.groups.slice() };
  const numMatch = upper.match(/(\d+)/);
  const n = numMatch ? Math.max(1, Number(numMatch[1])) : (hashString(upper || 'P01') % LATIN_SQUARE_SLOTS.length) + 1;
  const idx = (n - 1) % LATIN_SQUARE_SLOTS.length;
  const base = LATIN_SQUARE_SLOTS[idx];
  return {
    participantId: upper || 'P01',
    round: Math.floor((n - 1) / GROUP_COUNT) + 1,
    row: idx + 1,
    groups: base.groups.slice()
  };
}

function scrollToPageTop() {
  window.scrollTo(0, 0);
  document.documentElement.scrollTop = 0;
  requestAnimationFrame(() => {
    window.scrollTo(0, 0);
    document.documentElement.scrollTop = 0;
  });
}

function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('is-visible');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove('is-visible'), 2400);
}

function copyText(text, successMsg) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(
      () => showToast(successMsg || '已复制到剪贴板'),
      () => fallbackCopy(text, successMsg)
    );
  } else {
    fallbackCopy(text, successMsg);
  }
}

function fallbackCopy(text, successMsg) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
    showToast(successMsg || '已复制到剪贴板');
  } catch {
    showToast('复制失败，请手动复制地址');
  }
  document.body.removeChild(ta);
}

function buildParticipantLink(participantId) {
  const url = new URL(window.location.href);
  url.search = '';
  url.searchParams.set('mode', 'survey');
  if (participantId) url.searchParams.set('p', participantId);
  return url.toString();
}

// ---------- Glasses HUD Card Renderer (1:1 Exact Sync from Figma 214:358) ----------
function renderHudCardHtml(item) {
  let iconHtml = '';
  let iconClass = 'hud-icon-slot';
  if (item.icon.type === 'img') {
    iconHtml = `<img src="./${escapeHtml(item.icon.src)}" alt="${escapeHtml(item.icon.label)}" />`;
  } else {
    iconHtml = CARD_SVGS[item.icon.svgKey] || '';
    iconClass += item.icon.size === 40 ? ' is-svg-40' : ' is-svg-32';
  }

  const layers = item.layers || [];
  const contentSpacing = item.contentSpacing ?? (item.hasDivider ? 6 : 4);
  const contentHtml = layers
    .map((layer, idx) => {
      const fw = layer.fontStyle === 'Bold' ? 700 : 500;
      const ls = layer.letterSpacingPercent ? `${(layer.letterSpacingPercent / 100).toFixed(4)}em` : '0';
      const ff =
        layer.fontFamily === 'PICO Sans SC'
          ? "'PICO Sans SC', 'Noto Sans SC', 'PingFang SC', sans-serif"
          : "'Noto Sans SC', 'PingFang SC', -apple-system, sans-serif";
      const dividerBefore =
        item.hasDivider && item.dividerIndex >= 0 && idx === item.dividerIndex
          ? '<div class="hud-divider" aria-hidden="true"></div>'
          : '';
      const textHtml = `<p class="hud-layer" style="font-family:${ff};font-size:${layer.fontSize}px;line-height:${layer.lineHeightPx}px;font-weight:${fw};letter-spacing:${ls};color:rgba(255,255,255,${layer.opacity});">${escapeHtml(layer.text)}</p>`;
      if (layer.inlineIcon && CARD_SVGS[layer.inlineIcon]) {
        const iconOp = layer.inlineIconOpacity ?? 0.78;
        return `${dividerBefore}<div class="hud-icon-row"><span class="hud-inline-icon" style="opacity:${iconOp};" aria-hidden="true">${CARD_SVGS[layer.inlineIcon]}</span>${textHtml}</div>`;
      }
      return `${dividerBefore}${textHtml}`;
    })
    .join('');

  return `
    <div class="hud-card" style="width:${item.width || 422}px;border-radius:${item.cornerRadius || 30}px;padding:${item.padding || 20}px;gap:${item.itemSpacing || 16}px;">
      <div class="${iconClass}">${iconHtml}</div>
      <div class="hud-content" style="gap:${contentSpacing}px;">${contentHtml}</div>
    </div>
  `;
}

function renderGlassesPovHtml(item, compact = false) {
  return `
    <div class="glasses-stage ${compact ? 'is-compact' : ''}">
      <div class="glasses-stage-badge" aria-hidden="true">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="6" cy="15" r="4" /><circle cx="18" cy="15" r="4" />
          <path d="M14 15a2 2 0 0 0-2-2 2 2 0 0 0-2 2" />
          <path d="M2.5 13 5 7c.7-1.3 1.4-2 3-2" /><path d="M21.5 13 19 7c-.7-1.3-1.5-2-3-2" />
        </svg>
        <span>智能眼镜视野</span>
      </div>
      ${renderHudCardHtml(item)}
    </div>
  `;
}
function saveLocalDraft() {
  if (appState.step === 'welcome' || appState.step === 'guide' || appState.step === 'done') return;
  const draft = {
    surveyVersion: SURVEY_VERSION,
    materialSignature: MATERIAL_SIGNATURE,
    sessionId: appState.sessionId,
    participantId: appState.participantId,
    respondentNote: appState.respondentNote,
    runMode: appState.runMode,
    latinRow: appState.latinRow,
    groupOrder: appState.groupOrder,
    shuffleSeed: appState.shuffleSeed,
    blockSchedules: appState.blockSchedules,
    answers: appState.answers,
    blockIndex: appState.blockIndex,
    trialIndex: appState.trialIndex,
    step: appState.step,
    startedAt: appState.startedAt,
    restLogs: appState.restLogs,
    savedAt: new Date().toISOString()
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(draft));
  } catch {
    // 忽略隐私模式存储限制
  }
}

function loadLocalDraft() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.sessionId || !Array.isArray(parsed.blockSchedules)) return null;
    // 材料或问卷版本变化后，旧草稿不再恢复，避免题目与记录错位
    if (parsed.surveyVersion !== SURVEY_VERSION || parsed.materialSignature !== MATERIAL_SIGNATURE) return null;
    return parsed;
  } catch {
    return null;
  }
}

function clearLocalDraft() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
  appState.savedDraft = null;
}

async function fetchBackendState() {
  try {
    const res = await fetch('/api/responses', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    if (data.ok) {
      appState.records = Array.isArray(data.records) ? data.records : [];
      if (data.nextSlot && data.nextSlot.participantId) {
        appState.nextSlot = resolveLatinSlot(data.nextSlot.participantId);
        if (!LOCKED_PARTICIPANT && appState.step === 'welcome') {
          appState.participantId = appState.nextSlot.participantId;
          appState.latinRow = appState.nextSlot.row;
          appState.groupOrder = appState.nextSlot.groups.slice();
        }
      }
    }
  } catch {
    // 静态预览环境下回退本地
  }
}

function buildSubmissionPayload(status) {
  const trials = [];
  let globalIdx = 0;
  for (let b = 0; b < appState.blockSchedules.length; b += 1) {
    const groupCode = appState.groupOrder[b];
    const ids = appState.blockSchedules[b] || [];
    for (let t = 0; t < ids.length; t += 1) {
      globalIdx += 1;
      const caseId = ids[t];
      const ans = appState.answers[caseId];
      if (!ans) continue;
      const item = CASE_BY_ID.get(caseId);
      trials.push({
        block_index: b + 1,
        group_code: groupCode,
        trial_in_block: t + 1,
        global_trial_index: globalIdx,
        case_id: caseId,
        orig_id: item ? item.origId : '',
        category_key: item ? item.categoryKey : '',
        sample_type: item ? item.sampleType : '',
        q1_first: ans.q1_first || ans.q1_value || '',
        q1_value: ans.q1_value || '',
        q2_importance: ans.q2_importance ?? null,
        q3_urgency: ans.q3_urgency ?? null,
        unsure: Boolean((ans.unsure_targets && ans.unsure_targets.length) || (ans.unsure_note || '').trim()),
        unsure_targets: Array.isArray(ans.unsure_targets) ? ans.unsure_targets : [],
        unsure_note: (ans.unsure_note || '').trim(),
        rt_first_complete_ms: ans.rt_first_complete_ms ?? null,
        response_time_ms: ans.response_time_ms ?? null,
        presented_at: ans.presented_at || '',
        answered_at: ans.answered_at || ''
      });
    }
  }
  const startMs = appState.startedAt ? Date.parse(appState.startedAt) : Date.now();
  return {
    id: appState.sessionId,
    survey_version: SURVEY_VERSION,
    material_signature: MATERIAL_SIGNATURE,
    material_count: TOTAL_CASES,
    participant_id: appState.participantId,
    respondent_note: appState.respondentNote.trim(),
    run_mode: appState.runMode,
    status,
    latin_row: appState.latinRow,
    group_order: appState.groupOrder,
    shuffle_seed: appState.shuffleSeed,
    started_at: appState.startedAt,
    submitted_at: status === 'completed' ? new Date().toISOString() : '',
    duration_sec: Math.max(1, Math.round((Date.now() - startMs) / 1000)),
    trials,
    rest_logs: appState.restLogs,
    post_feedback: appState.postFeedback.trim()
  };
}

async function persistToServer(status) {
  const payload = buildSubmissionPayload(status);
  try {
    const res = await fetch('/api/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    await fetchBackendState();
    return { ok: true, record: data.record || payload };
  } catch (err) {
    return { ok: false, error: err.message, record: payload };
  }
}

// ---------- Session Lifecycle ----------
function startNewSession() {
  const slot = resolveLatinSlot(appState.participantId);
  const nowIso = new Date().toISOString();
  const sessId = `S2-${slot.participantId}-${Date.now().toString(36).toUpperCase()}`;
  const seed = `${slot.participantId}-${sessId}`;

  appState.sessionId = sessId;
  appState.participantId = slot.participantId;
  appState.latinRow = slot.row;
  appState.groupOrder = slot.groups.slice();
  appState.shuffleSeed = seed;
  appState.startedAt = nowIso;
  appState.answers = {};
  appState.restLogs = [];
  appState.postFeedback = '';
  appState.blockIndex = 0;
  appState.trialIndex = 0;
  appState.blockSchedules = appState.groupOrder.map((g) => {
    const ids = STAGE2_CASES.filter((c) => c.group === g).map((c) => c.id);
    return seededShuffle(ids, `${seed}:${g}`);
  });
  appState.step = 'trial';
  appState.trialPresentedAt = Date.now();
  saveLocalDraft();
  updateTopbarPill();
  renderSurvey();
  scrollToPageTop();
}

function resumeSavedDraft() {
  const d = appState.savedDraft;
  if (!d) return;
  Object.assign(appState, {
    sessionId: d.sessionId,
    participantId: d.participantId,
    respondentNote: d.respondentNote || '',
    runMode: d.runMode || 'formal',
    latinRow: d.latinRow,
    groupOrder: d.groupOrder,
    shuffleSeed: d.shuffleSeed,
    blockSchedules: d.blockSchedules,
    answers: d.answers || {},
    blockIndex: d.blockIndex || 0,
    trialIndex: d.trialIndex || 0,
    startedAt: d.startedAt || new Date().toISOString(),
    restLogs: d.restLogs || [],
    step: d.step === 'rest' ? 'rest' : 'trial'
  });
  if (appState.step === 'trial') {
    appState.trialPresentedAt = Date.now();
  }
  if (appState.step === 'rest') {
    startRestTimer();
  }
  updateTopbarPill();
  renderSurvey();
  showToast('已恢复上次作答进度');
}

function stopRestTimer() {
  if (appState.restTimerId) {
    clearInterval(appState.restTimerId);
    appState.restTimerId = null;
  }
}

function startRestTimer() {
  stopRestTimer();
  appState.restStartedAt = Date.now();
  appState.restTimerId = setInterval(() => {
    const el = document.getElementById('rest-timer-display');
    if (!el) return;
    const sec = Math.floor((Date.now() - appState.restStartedAt) / 1000);
    const mm = String(Math.floor(sec / 60)).padStart(2, '0');
    const ss = String(sec % 60).padStart(2, '0');
    el.textContent = `${mm}:${ss}`;
  }, 500);
}

function updateTopbarPill() {
  const pill = document.getElementById('topbar-participant-pill');
  if (!pill) return;
  if (appState.step === 'welcome' || appState.step === 'guide') {
    pill.hidden = true;
  } else {
    const totalDone = Object.keys(appState.answers).length;
    pill.textContent = `${appState.participantId} · ${totalDone}/${TOTAL_CASES}`;
    pill.hidden = false;
  }
}

function renderOnboardingStepper(activeStep) {
  const steps = [
    { num: 1, label: '实验说明与编号' },
    { num: 2, label: '评分标准与操作定义' },
    { num: 3, label: `开始 ${GROUP_COUNT} 组评价` }
  ];
  return `
    <div class="onboarding-stepper" aria-label="开始前步骤">
      ${steps.map((s, idx) => {
        const stateClass = s.num < activeStep ? 'is-done' : s.num === activeStep ? 'is-active' : '';
        const sep = idx < steps.length - 1 ? '<span class="stepper-sep" aria-hidden="true"></span>' : '';
        return `
          <div class="stepper-item ${stateClass}">
            <span class="stepper-badge">${s.num < activeStep ? '✓' : s.num}</span>
            <span class="stepper-label">${s.label}</span>
          </div>
          ${sep}
        `;
      }).join('')}
    </div>
  `;
}

// ---------- VIEW 1: SURVEY RENDERER ----------
function renderSurvey() {
  const root = document.getElementById('survey-root');
  if (!root) return;
  updateTopbarPill();

  if (appState.step === 'welcome') {
    renderWelcomeStep(root);
  } else if (appState.step === 'guide') {
    renderGuideStep(root);
  } else if (appState.step === 'trial') {
    renderTrialStep(root);
  } else if (appState.step === 'rest') {
    renderRestStep(root);
  } else if (appState.step === 'done') {
    renderDoneStep(root);
  }
}

function renderWelcomeStep(root) {
  const completedFormalIds = new Set(
    appState.records
      .filter((r) => (r.run_mode || 'formal') === 'formal' && r.status === 'completed')
      .map((r) => String(r.participant_id || '').toUpperCase())
  );
  const activeSlot = resolveLatinSlot(appState.participantId);
  const draft = appState.savedDraft;
  const firstGroupSize = GROUP_SIZE[GROUPS_ORDER[0]] || 0;
  const estMin = Math.max(2, Math.round((firstGroupSize * 15) / 60));
  const estMax = Math.max(estMin + 1, Math.round((firstGroupSize * 20) / 60));

  const draftHtml = draft
    ? `
      <div class="resume-banner">
        <div>
          <div style="font-weight:600;font-size:14px;">检测到未完成的作答进度（${escapeHtml(draft.participantId)} · 已评 ${Object.keys(draft.answers || {}).length} / ${TOTAL_CASES} 条）</div>
          <div class="muted">进度已保存在本机，可直接从上次中断处继续，或清除后重新开始。</div>
        </div>
        <div style="display:flex;gap:8px;">
          <button class="primary-btn" id="btn-resume-draft" type="button">继续上次进度</button>
          <button class="secondary-btn" id="btn-discard-draft" type="button">重新开始</button>
        </div>
      </div>
    `
    : '';

  const slotSelectorHtml = IS_PURE_SURVEY
    ? `
      <div class="field-row">
        <div>
          <label class="field-label" for="input-pid">参与者编号</label>
          <input class="text-input mono" id="input-pid" value="${escapeHtml(appState.participantId)}" ${LOCKED_PARTICIPANT ? 'readonly' : ''} placeholder="如 P01" />
        </div>
        <div>
          <label class="field-label" for="input-note">称呼或备注（选填）</label>
          <input class="text-input" id="input-note" value="${escapeHtml(appState.respondentNote)}" placeholder="仅用于实验记录核对，可留空" />
        </div>
      </div>
    `
    : `
      <div class="stack-sm">
        <div class="row-between">
          <span class="field-label" style="margin:0;">选择参与者编号（10 人 × 5 组 Williams 平衡拉丁方自动分配组序）</span>
          <span class="muted">系统建议下一顺位：<strong class="mono" style="color:var(--accent);">${escapeHtml(appState.nextSlot.participantId)}</strong></span>
        </div>
        <div class="slot-grid">
          ${LATIN_SQUARE_SLOTS.map((s) => {
            const isSel = s.participantId === activeSlot.participantId;
            const isDone = completedFormalIds.has(s.participantId);
            return `
              <button type="button" class="slot-btn ${isSel ? 'is-selected' : ''}" data-slot="${s.participantId}">
                <div class="slot-id">
                  <span>${s.participantId}</span>
                  <span class="slot-dot ${isDone ? 'is-done' : ''}" title="${isDone ? '已完成正式采集' : '待采集'}"></span>
                </div>
                <div class="slot-seq">${s.groups.join('→')}</div>
              </button>
            `;
          }).join('')}
        </div>
        <div class="field-row" style="margin-top:8px;">
          <div>
            <label class="field-label" for="select-run-mode">本次记录类型</label>
            <select class="select-input" id="select-run-mode">
              <option value="formal" ${appState.runMode === 'formal' ? 'selected' : ''}>正式实验数据（计入 ${PARTICIPANT_COUNT} 人样本）</option>
              <option value="test" ${appState.runMode === 'test' ? 'selected' : ''}>试填 / 流程测试（后台可隔离或删除）</option>
            </select>
          </div>
          <div>
            <label class="field-label" for="input-note">参与者备注（选填）</label>
            <input class="text-input" id="input-note" value="${escapeHtml(appState.respondentNote)}" placeholder="如姓名缩写或场次说明" />
          </div>
        </div>
      </div>
    `;

  root.innerHTML = `
    <div class="survey-narrow stack-md">
      ${draftHtml}
      <div class="surface surface-pad-lg stack-lg">
        ${renderOnboardingStepper(1)}

        <div>
          <div class="eyebrow">A5-1 阶段二 · 真实通知价值评价</div>
          <h1 class="page-title">智能眼镜通知价值评价</h1>
          <p class="lead">
            您好！感谢参与本次评价。您将浏览 <strong>${GROUP_COUNT} 组共 ${TOTAL_CASES} 条</strong>智能眼镜通知卡片，每组 ${firstGroupSize} 条（约需 ${estMin}—${estMax} 分钟，组间可自由休息，进度自动保存）。
          </p>
        </div>

        <div class="premise-callout">
          <div style="font-size:12px;font-weight:600;color:var(--accent);margin-bottom:6px;">共用前提（请想象您正处在该情境中）</div>
          ${escapeHtml(SHARED_PREMISE)}
        </div>

        ${slotSelectorHtml}

        <div class="row-between" style="padding-top:4px;">
          <span class="muted">下一步将为您说明 3 项评价维度与 1—5 分打分标准</span>
          <button class="primary-btn" id="btn-goto-guide" type="button">
            下一步：查看评分标准 →
          </button>
        </div>
      </div>
    </div>
  `;

  document.getElementById('btn-resume-draft')?.addEventListener('click', resumeSavedDraft);
  document.getElementById('btn-discard-draft')?.addEventListener('click', () => {
    clearLocalDraft();
    renderSurvey();
    showToast('已清除未完成草稿');
  });

  root.querySelectorAll('.slot-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.participantId = btn.dataset.slot;
      const slot = resolveLatinSlot(appState.participantId);
      appState.latinRow = slot.row;
      appState.groupOrder = slot.groups.slice();
      renderSurvey();
    });
  });

  document.getElementById('input-pid')?.addEventListener('input', (e) => {
    appState.participantId = e.target.value.trim().toUpperCase() || 'P01';
  });
  document.getElementById('input-note')?.addEventListener('input', (e) => {
    appState.respondentNote = e.target.value;
  });
  document.getElementById('select-run-mode')?.addEventListener('change', (e) => {
    appState.runMode = e.target.value;
  });
  document.getElementById('btn-goto-guide')?.addEventListener('click', () => {
    appState.step = 'guide';
    renderSurvey();
    scrollToPageTop();
  });
}

function renderGuideStep(root) {
  const firstGroupSize = GROUP_SIZE[GROUPS_ORDER[0]] || 12;
  root.innerHTML = `
    <div class="survey-guide-wrap stack-md">
      <div class="surface surface-pad-lg stack-lg">
        ${renderOnboardingStepper(2)}

        <div>
          <div class="eyebrow">开始前阅读 · 统一评价口径</div>
          <h2 class="page-title" style="font-size:22px;">评分标准与操作性定义</h2>
          <p class="lead">
            每条通知需依次回答 3 个问题：先凭整体感受判断<strong>综合价值（高 / 中 / 低）</strong>，再分别依据下表的操作性定义与具体判断标准对<strong>重要性（I）</strong>和<strong>紧迫性（U）</strong>打分。作答页顶部随时可展开本标准对照。
          </p>
        </div>

        ${renderWelcomeRubricCard()}

        <label class="checkbox-line">
          <input type="checkbox" id="chk-consent" ${appState.consentChecked ? 'checked' : ''} />
          <span>我已阅读并理解上述操作性定义及重要性、紧迫性 1—5 分判断标准，准备按真实感受开始评价。</span>
        </label>

        <div class="row-between">
          <button class="secondary-btn" id="btn-back-welcome" type="button">← 返回上一步</button>
          <button class="primary-btn" id="btn-start-survey" type="button" ${appState.consentChecked ? '' : 'disabled'}>
            开始第 1 组评价（${firstGroupSize} 条）
          </button>
        </div>
      </div>
    </div>
  `;

  document.getElementById('btn-back-welcome')?.addEventListener('click', () => {
    appState.step = 'welcome';
    renderSurvey();
    scrollToPageTop();
  });
  document.getElementById('chk-consent')?.addEventListener('change', (e) => {
    appState.consentChecked = e.target.checked;
    const startBtn = document.getElementById('btn-start-survey');
    if (startBtn) startBtn.disabled = !appState.consentChecked;
  });
  document.getElementById('btn-start-survey')?.addEventListener('click', () => {
    if (!appState.consentChecked) return;
    startNewSession();
  });
}

function renderWelcomeRubricCard() {
  const impDef = DIMENSION_DEFINITIONS.importance;
  const urgDef = DIMENSION_DEFINITIONS.urgency;
  return `
    <div class="stack-md">
      <div class="rubric-q1-strip">
        <span class="tag tag-blue">第 1 题 · 综合价值</span>
        <span style="font-size:13.5px;color:var(--ink-primary);">结合当前情境，获知这条通知对您总体有多大用处（<strong>高价值</strong> / <strong>中价值</strong> / <strong>低价值</strong>）。</span>
      </div>

      <div class="rubric-section stack-sm">
        <div class="rubric-section-title">重要性与紧迫性的操作性定义</div>
        <div class="rubric-table-wrap">
          <table class="rubric-table">
            <thead>
              <tr>
                <th style="width:110px;">维度</th>
                <th>操作性定义</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>${escapeHtml(impDef.label)}</strong></td>
                <td>${escapeHtml(impDef.definition)}</td>
              </tr>
              <tr>
                <td><strong>${escapeHtml(urgDef.label)}</strong></td>
                <td>${escapeHtml(urgDef.definition)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="rubric-section stack-sm">
        <div class="rubric-section-title">第 2 题 · 重要性评分标准（1—5 分）</div>
        <div class="rubric-table-wrap">
          <table class="rubric-table">
            <thead>
              <tr>
                <th style="width:60px;">分值</th>
                <th style="width:72px;">等级</th>
                <th>具体判断标准</th>
              </tr>
            </thead>
            <tbody>
              ${Q2_IMPORTANCE_OPTIONS.slice().reverse().map((o) => `
                <tr>
                  <td class="mono"><strong>${o.score}</strong></td>
                  <td>${escapeHtml(o.level)}</td>
                  <td>${escapeHtml(o.detail)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="rubric-section stack-sm">
        <div class="rubric-section-title">第 3 题 · 紧迫性评分标准（1—5 分 / 无法判断）</div>
        <div class="formula-note">
          <strong>剩余可等待时间：</strong><span class="mono"><strong>${escapeHtml(urgDef.formula)}</strong></span>
        </div>
        <div class="rubric-table-wrap">
          <table class="rubric-table">
            <thead>
              <tr>
                <th style="width:60px;">分值</th>
                <th style="width:72px;">等级</th>
                <th style="width:190px;">剩余可等待时间</th>
                <th>具体判断标准</th>
              </tr>
            </thead>
            <tbody>
              ${Q3_URGENCY_OPTIONS.slice().reverse().map((o) => `
                <tr>
                  <td class="mono"><strong>${o.score}</strong></td>
                  <td>${escapeHtml(o.level)}</td>
                  <td>${escapeHtml(o.window)}</td>
                  <td>${escapeHtml(o.detail)}</td>
                </tr>
              `).join('')}
              <tr>
                <td class="mono"><strong>?</strong></td>
                <td colspan="2"><strong>${escapeHtml(Q3_CANNOT_JUDGE_OPTION.label)}</strong></td>
                <td>${escapeHtml(Q3_CANNOT_JUDGE_OPTION.detail)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

function renderRubricDisclosure(titleText) {
  return `
    <details class="disclosure rubric-top-bar">
      <summary>${escapeHtml(titleText)}</summary>
      <div class="disclosure-body stack-md" style="padding-top:14px;">
        <div style="font-size:12.5px;color:var(--ink-secondary);line-height:1.6;padding:10px 12px;border-radius:8px;background:var(--bg-canvas);">
          <strong style="color:var(--ink-primary);">共用前提：</strong>${escapeHtml(SHARED_PREMISE)}
        </div>
        ${renderWelcomeRubricCard()}
      </div>
    </details>
  `;
}

function renderTrialStep(root) {
  const blockIds = appState.blockSchedules[appState.blockIndex] || [];
  const caseId = blockIds[appState.trialIndex];
  const item = CASE_BY_ID.get(caseId);
  if (!item) return;

  if (!appState.trialPresentedAt) appState.trialPresentedAt = Date.now();

  const existing = appState.answers[caseId] || {};
  const globalPos = blockOffset(appState.blockIndex) + appState.trialIndex + 1;
  const pct = ((globalPos - 1) / TOTAL_CASES) * 100;
  const isLastInBlock = appState.trialIndex === blockIds.length - 1;
  const isLastOverall = appState.blockIndex === GROUP_COUNT - 1 && isLastInBlock;
  const q1Done = Boolean(existing.q1_value);
  const isReady = Boolean(existing.q1_value && existing.q2_importance && existing.q3_urgency);
  const unsureTargets = Array.isArray(existing.unsure_targets) ? existing.unsure_targets : [];
  const unsureOpen = Boolean(existing.unsure_open || unsureTargets.length || (existing.unsure_note || '').trim());

  const researcherHint = !IS_PURE_SURVEY
    ? `<span class="tag tag-neutral mono">${escapeHtml(item.id)} · ${escapeHtml(item.group)} · ${escapeHtml(item.sampleType)}</span>`
    : '';

  const q2q3Html = q1Done
    ? `
      <div class="question-block">
        <div class="q-head">
          <div>
            <span class="q-index">第 2 题 · 重要性（1—5 分）</span>
            <div class="q-title">${escapeHtml(Q2_TITLE)}</div>
          </div>
        </div>
        <div class="scale-list" role="radiogroup" aria-label="第 2 题 重要性">
          ${Q2_IMPORTANCE_OPTIONS.slice().reverse().map((opt) => {
            const sel = existing.q2_importance === opt.score;
            return `
              <button type="button" class="scale-row-btn ${sel ? 'is-selected' : ''}" data-q2="${opt.score}" aria-pressed="${sel}">
                <span class="scale-num">${opt.score}</span>
                <span class="scale-body">
                  <span class="scale-head-line">
                    <span class="scale-level-badge">${opt.level}</span>
                    <span class="scale-metric">${escapeHtml(opt.brief)}</span>
                  </span>
                  <span class="scale-desc">${escapeHtml(opt.detail)}</span>
                </span>
              </button>
            `;
          }).join('')}
        </div>
      </div>

      <div class="question-block">
        <div class="q-head">
          <div>
            <span class="q-index">第 3 题 · 紧迫性（1—5 分）</span>
            <div class="q-title">${escapeHtml(Q3_TITLE)}</div>
          </div>
        </div>
        <div class="scale-list" role="radiogroup" aria-label="第 3 题 紧迫性">
          ${Q3_URGENCY_OPTIONS.slice().reverse().map((opt) => {
            const sel = existing.q3_urgency === opt.score;
            return `
              <button type="button" class="scale-row-btn ${sel ? 'is-selected' : ''}" data-q3="${opt.score}" aria-pressed="${sel}">
                <span class="scale-num">${opt.score}</span>
                <span class="scale-body">
                  <span class="scale-head-line">
                    <span class="scale-level-badge">${opt.level}</span>
                    <span class="scale-metric">${escapeHtml(opt.window)}</span>
                  </span>
                  <span class="scale-desc">${escapeHtml(opt.detail)}</span>
                </span>
              </button>
            `;
          }).join('')}
          <button type="button" class="scale-row-btn is-cannot-judge ${existing.q3_urgency === Q3_CANNOT_JUDGE_OPTION.value ? 'is-selected' : ''}" data-q3="${Q3_CANNOT_JUDGE_OPTION.value}" aria-pressed="${existing.q3_urgency === Q3_CANNOT_JUDGE_OPTION.value}">
            <span class="scale-num">?</span>
            <span class="scale-body">
              <span class="scale-head-line">
                <span class="scale-level-badge is-amber">${escapeHtml(Q3_CANNOT_JUDGE_OPTION.label)}</span>
              </span>
              <span class="scale-desc">${escapeHtml(Q3_CANNOT_JUDGE_OPTION.detail)}</span>
            </span>
          </button>
        </div>
      </div>

      <div class="question-block">
        <button type="button" class="ghost-btn" id="btn-unsure-toggle" aria-expanded="${unsureOpen}">
          ${unsureOpen ? '收起“拿不准”标记' : '这条我拿不准（选填）'}
        </button>
        ${unsureOpen ? `
          <div class="stack-sm" style="margin-top:10px;">
            <div class="muted">拿不准的是哪一题？可多选；也可以写一句原因。不影响提交。</div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              ${UNSURE_TARGETS.map((t) => `
                <button type="button" class="chip ${unsureTargets.includes(t.key) ? 'is-active' : ''}" data-unsure="${t.key}">${escapeHtml(t.label)}</button>
              `).join('')}
            </div>
            <input class="text-input" id="input-unsure-note" value="${escapeHtml(existing.unsure_note || '')}" placeholder="选填：例如“不知道这笔订单是不是我下的”" />
          </div>
        ` : ''}
      </div>
    `
    : `
      <div class="question-block">
        <div class="muted">请先完成第 1 题，完成后会显示第 2、3 题。</div>
      </div>
    `;

  root.innerHTML = `
    <div class="survey-wide stack-md">
      <div class="trial-header">
        <div>
          <div class="eyebrow">第 ${appState.blockIndex + 1} / ${GROUP_COUNT} 组 · 第 ${appState.trialIndex + 1} / ${blockIds.length} 条</div>
          <div style="font-size:13px;color:var(--ink-secondary);margin-top:2px;">
            总进度 ${globalPos} / ${TOTAL_CASES} 条 · 先读左侧情境和眼镜卡片，再依次作答
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          ${researcherHint}
          <span class="tag tag-blue">自动保存</span>
        </div>
      </div>

      <div class="progress-track" aria-label="总体完成进度">
        <div class="progress-fill" style="width:${pct.toFixed(1)}%;"></div>
      </div>

      ${renderRubricDisclosure('评分标准与共用前提（重要性 / 紧迫性操作定义及 1—5 分指标，随时点击对照）')}

      <div class="trial-grid">
        <div class="surface">
          <div class="context-block">
            <div class="context-head-row">
              <div class="eyebrow">当前情境</div>
              <span class="glasses-premise-badge">佩戴智能眼镜 · 手机熄屏放一旁</span>
            </div>
            <p class="context-text">${escapeHtml(item.context)}</p>
          </div>
          ${renderGlassesPovHtml(item, false)}
        </div>

        <div class="surface">
          <div class="question-block">
            <div class="q-head">
              <div>
                <span class="q-index">第 1 题 · 综合价值</span>
                <div class="q-title">${escapeHtml(Q1_TITLE)}</div>
              </div>
            </div>
            <div class="value-trio" role="radiogroup" aria-label="第 1 题 综合价值">
              ${Q1_VALUE_OPTIONS.map((opt) => {
                const sel = existing.q1_value === opt.value;
                return `
                  <button type="button" class="value-opt ${sel ? 'is-selected' : ''}" data-q1="${opt.value}" aria-pressed="${sel}">
                    <div class="value-opt-title">${opt.label}</div>
                    <div class="value-opt-desc">${escapeHtml(opt.desc)}</div>
                  </button>
                `;
              }).join('')}
            </div>
          </div>

          ${q2q3Html}

          <div class="trial-footer">
            <button class="secondary-btn" id="btn-trial-prev" type="button" ${appState.trialIndex === 0 ? 'disabled' : ''}>上一条</button>
            <button class="primary-btn" id="btn-trial-next" type="button" ${isReady && !appState.submitting ? '' : 'disabled'}>
              ${isLastOverall ? (appState.submitting ? '正在提交…' : `提交全部 ${TOTAL_CASES} 条评价`) : isLastInBlock ? '完成本组，进入休息页' : '下一条'}
            </button>
          </div>
        </div>
      </div>
    </div>
  `;

  function updateCurrentAnswer(patch, rerender = true) {
    const nowMs = Date.now();
    const cur = appState.answers[caseId] || {
      presented_at: new Date(appState.trialPresentedAt).toISOString(),
      first_presented_ms: appState.trialPresentedAt
    };
    const next = {
      ...cur,
      ...patch,
      answered_at: new Date().toISOString(),
      response_time_ms: Math.max(0, nowMs - appState.trialPresentedAt),
      block_index: appState.blockIndex + 1,
      group_code: appState.groupOrder[appState.blockIndex],
      trial_in_block: appState.trialIndex + 1,
      global_trial_index: globalPos
    };
    if (patch.q1_value && !cur.q1_first) next.q1_first = patch.q1_value;
    if (!cur.rt_first_complete_ms && next.q1_value && next.q2_importance && next.q3_urgency) {
      next.rt_first_complete_ms = Math.max(0, nowMs - (cur.first_presented_ms || appState.trialPresentedAt));
    }
    appState.answers[caseId] = next;
    saveLocalDraft();
    updateTopbarPill();
    if (rerender) renderTrialStep(root);
  }

  root.querySelectorAll('[data-q1]').forEach((btn) => {
    btn.addEventListener('click', () => updateCurrentAnswer({ q1_value: btn.dataset.q1 }));
  });
  root.querySelectorAll('[data-q2]').forEach((btn) => {
    btn.addEventListener('click', () => updateCurrentAnswer({ q2_importance: Number(btn.dataset.q2) }));
  });
  root.querySelectorAll('[data-q3]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.dataset.q3 === Q3_CANNOT_JUDGE_OPTION.value ? Q3_CANNOT_JUDGE_OPTION.value : Number(btn.dataset.q3);
      updateCurrentAnswer({ q3_urgency: val });
    });
  });
  document.getElementById('btn-unsure-toggle')?.addEventListener('click', () => {
    const cur = appState.answers[caseId] || {};
    updateCurrentAnswer({ unsure_open: !(cur.unsure_open || unsureOpen) });
  });
  root.querySelectorAll('[data-unsure]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cur = appState.answers[caseId] || {};
      const list = Array.isArray(cur.unsure_targets) ? cur.unsure_targets.slice() : [];
      const key = btn.dataset.unsure;
      const idx = list.indexOf(key);
      if (idx >= 0) list.splice(idx, 1);
      else list.push(key);
      updateCurrentAnswer({ unsure_targets: list, unsure_open: true });
    });
  });
  document.getElementById('input-unsure-note')?.addEventListener('input', (e) => {
    updateCurrentAnswer({ unsure_note: e.target.value, unsure_open: true }, false);
  });

  document.getElementById('btn-trial-prev')?.addEventListener('click', () => {
    if (appState.trialIndex > 0) {
      appState.trialIndex -= 1;
      appState.trialPresentedAt = Date.now();
      saveLocalDraft();
      renderTrialStep(root);
    }
  });

  document.getElementById('btn-trial-next')?.addEventListener('click', async () => {
    if (!isReady || appState.submitting) return;
    if (!isLastInBlock) {
      appState.trialIndex += 1;
      appState.trialPresentedAt = Date.now();
      saveLocalDraft();
      renderTrialStep(root);
      scrollToPageTop();
      return;
    }

    if (!isLastOverall) {
      appState.step = 'rest';
      saveLocalDraft();
      startRestTimer();
      renderSurvey();
      scrollToPageTop();
      const res = await persistToServer('checkpoint');
      if (res.ok) showToast(`第 ${appState.blockIndex + 1} 组进度已自动同步`);
      return;
    }

    appState.submitting = true;
    renderTrialStep(root);
    const res = await persistToServer('completed');
    appState.submitting = false;
    appState.submittedRecord = res.record;
    clearLocalDraft();
    appState.step = 'done';
    renderSurvey();
    if (!IS_PURE_SURVEY) {
      renderLibrary();
      renderAnalytics();
    }
    scrollToPageTop();
  });
}

function renderRestStep(root) {
  const completedBlocks = appState.blockIndex + 1;
  const doneCount = Object.keys(appState.answers).length;
  const nextSize = (appState.blockSchedules[completedBlocks] || []).length;
  const dotsHtml = GROUPS_ORDER
    .map((_, i) => `<span class="block-dot ${i < completedBlocks ? 'is-done' : ''}"></span>`)
    .join('');

  root.innerHTML = `
    <div class="surface rest-shell">
      <div class="eyebrow">组间自由休息 · 进度已保存</div>
      <h2 class="page-title" style="margin-top:8px;">已完成第 ${completedBlocks} / ${GROUP_COUNT} 组</h2>
      <div class="block-dots" aria-hidden="true">${dotsHtml}</div>
      <p class="lead">
        您已完成 <strong>${doneCount} / ${TOTAL_CASES}</strong> 条通知评价。建议放松眼睛休息 <strong>1—3 分钟</strong>，或稍后再继续；下一组请继续代入<strong>佩戴智能眼镜、手机熄屏放一旁</strong>的日常情境。
      </p>
      <div class="rest-timer" id="rest-timer-display">00:00</div>
      <div class="muted" style="margin-bottom:28px;">本次已休息时长（无强制等待，准备好即可继续）</div>
      <button class="primary-btn" id="btn-continue-next-block" type="button">
        继续第 ${completedBlocks + 1} 组（${nextSize} 条）
      </button>
    </div>
  `;

  document.getElementById('btn-continue-next-block')?.addEventListener('click', () => {
    const restSec = Math.max(0, Math.round((Date.now() - appState.restStartedAt) / 1000));
    stopRestTimer();
    appState.restLogs.push({ after_block: completedBlocks, rest_sec: restSec });
    appState.blockIndex += 1;
    appState.trialIndex = 0;
    appState.step = 'trial';
    appState.trialPresentedAt = Date.now();
    saveLocalDraft();
    renderSurvey();
    scrollToPageTop();
  });
}

function renderDoneStep(root) {
  const rec = appState.submittedRecord || buildSubmissionPayload('completed');
  const mins = Math.floor((rec.duration_sec || 0) / 60);
  const secs = (rec.duration_sec || 0) % 60;
  const ratedCount = Array.isArray(rec.trials) ? rec.trials.length : 0;

  root.innerHTML = `
    <div class="survey-narrow">
      <div class="surface surface-pad-lg stack-lg">
        <div>
          <span class="tag tag-green">已提交 · ${ratedCount} / ${TOTAL_CASES} 条</span>
          <h2 class="page-title" style="margin-top:10px;">感谢您完成本次通知价值评价</h2>
          <p class="lead">您的作答已保存，可以直接关闭页面。如果对题目表述或某些通知有补充想法，可以在下方选填并保存。</p>
        </div>

        <div class="kv-grid">
          <div class="kv-item">
            <div class="k">参与者编号</div>
            <div class="v mono">${escapeHtml(rec.participant_id)}</div>
          </div>
          <div class="kv-item">
            <div class="k">记录编号</div>
            <div class="v mono">${escapeHtml(rec.id)}</div>
          </div>
          <div class="kv-item">
            <div class="k">总作答耗时</div>
            <div class="v mono">${mins} 分 ${secs} 秒</div>
          </div>
          <div class="kv-item">
            <div class="k">有效评价条数</div>
            <div class="v mono">${ratedCount} 条</div>
          </div>
        </div>

        <div class="stack-sm">
          <label class="field-label" for="input-post-feedback">补充感受或难以判断的通知（选填）</label>
          <textarea class="textarea-input" id="input-post-feedback" rows="3" placeholder="例如：哪类通知较难判断、哪句情境读起来有歧义等">${escapeHtml(appState.postFeedback)}</textarea>
          <div>
            <button class="secondary-btn" id="btn-save-feedback" type="button">保存补充说明</button>
          </div>
        </div>

        ${
          !IS_PURE_SURVEY
            ? `
              <div class="row-between" style="border-top:1px solid var(--border-hairline);padding-top:16px;">
                <button class="secondary-btn" id="btn-restart-new" type="button">开始下一位参与者</button>
                <button class="primary-btn" id="btn-goto-analytics" type="button">前往数据汇总</button>
              </div>
            `
            : ''
        }
      </div>
    </div>
  `;

  document.getElementById('input-post-feedback')?.addEventListener('input', (e) => {
    appState.postFeedback = e.target.value;
  });
  document.getElementById('btn-save-feedback')?.addEventListener('click', async () => {
    const res = await persistToServer('completed');
    showToast(res.ok ? '补充说明已保存' : '保存失败，请检查服务连接');
  });
  document.getElementById('btn-restart-new')?.addEventListener('click', () => {
    appState.step = 'welcome';
    appState.consentChecked = false;
    appState.submittedRecord = null;
    appState.participantId = appState.nextSlot.participantId;
    renderSurvey();
  });
  document.getElementById('btn-goto-analytics')?.addEventListener('click', () => {
    switchView('analytics');
  });
}

// ---------- VIEW 2: LIBRARY & LATIN SQUARE INSPECTOR ----------
function renderLibrary() {
  const root = document.getElementById('library-root');
  if (!root || IS_PURE_SURVEY) return;

  const filtered = STAGE2_CASES.filter((c) => {
    if (appState.libCategory !== 'ALL' && c.categoryKey !== appState.libCategory) return false;
    if (appState.libGroup !== 'ALL' && c.group !== appState.libGroup) return false;
    if (appState.libTag === 'standard' && c.sampleType !== '标准') return false;
    if (appState.libTag === 'boundary' && c.sampleType !== '边界') return false;
    if (appState.libTag === 'supplement' && c.sourceNature !== '补充') return false;
    if (appState.libTag === 'indoor' && c.reuseScope !== '均可') return false;
    if (appState.libCell && (c.preI !== appState.libCell.i || c.preU !== appState.libCell.u)) return false;
    if (appState.libSearch.trim()) {
      const q = appState.libSearch.trim().toLowerCase();
      const hay = `${c.id} ${c.origId} ${c.categoryName} ${c.cardPlainText} ${c.context} ${c.waitCalc}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const countStandard = STAGE2_CASES.filter((c) => c.sampleType === '标准').length;
  const countBoundary = STAGE2_CASES.filter((c) => c.sampleType === '边界').length;
  const countSupplement = STAGE2_CASES.filter((c) => c.sourceNature === '补充').length;
  const countIndoor = STAGE2_CASES.filter((c) => c.reuseScope === '均可').length;
  const offDiagonal = STAGE2_CASES.filter((c) => {
    if (typeof c.preI !== 'number' || typeof c.preU !== 'number') return false;
    const band = (v) => (v >= 4 ? 'H' : v === 3 ? 'M' : 'L');
    return band(c.preI) !== band(c.preU);
  }).length;

  const groupStats = GROUPS_ORDER.map((g) => {
    const list = STAGE2_CASES.filter((c) => c.group === g);
    return {
      g,
      total: list.length,
      iHigh: list.filter((c) => typeof c.preI === 'number' && c.preI >= 4).length,
      iMid: list.filter((c) => c.preI === 3).length,
      iLow: list.filter((c) => typeof c.preI === 'number' && c.preI <= 2).length,
      boundary: list.filter((c) => c.sampleType === '边界').map((c) => c.id).join('、') || '—'
    };
  });
  const maxGroupSize = Math.max(1, ...groupStats.map((s) => s.total));

  const matrixCounts = {};
  let maxCell = 1;
  for (const c of STAGE2_CASES) {
    if (typeof c.preI !== 'number' || typeof c.preU !== 'number') continue;
    const k = `${c.preI}-${c.preU}`;
    matrixCounts[k] = (matrixCounts[k] || 0) + 1;
    if (matrixCounts[k] > maxCell) maxCell = matrixCounts[k];
  }

  const completedFormalIds = new Set(
    appState.records
      .filter((r) => (r.run_mode || 'formal') === 'formal' && r.status === 'completed')
      .map((r) => String(r.participant_id || '').toUpperCase())
  );

  const svgBars = groupStats
    .map((s, idx) => {
      const y = 16 + idx * 38;
      const barW = 290 * (s.total / maxGroupSize);
      const wH = s.total ? (s.iHigh / s.total) * barW : 0;
      const wM = s.total ? (s.iMid / s.total) * barW : 0;
      const wL = s.total ? (s.iLow / s.total) * barW : 0;
      const tip = `${s.g}（${s.total} 条）：高重要 ${s.iHigh} / 中重要 ${s.iMid} / 低重要 ${s.iLow}；边界样本 ${s.boundary}`;
      return `
        <g class="svg-bar-row">
          <title>${escapeHtml(tip)}</title>
          <text x="0" y="${y + 15}" font-size="12" font-weight="600" fill="#1D1D1F" font-family="ui-monospace, monospace">${s.g}</text>
          <rect x="34" y="${y}" width="${wH.toFixed(1)}" height="22" rx="4" fill="#007AFF" />
          <rect x="${(34 + wH + 2).toFixed(1)}" y="${y}" width="${Math.max(0, wM - 2).toFixed(1)}" height="22" rx="4" fill="#5AC8FA" />
          <rect x="${(34 + wH + wM + 2).toFixed(1)}" y="${y}" width="${Math.max(0, wL - 2).toFixed(1)}" height="22" rx="4" fill="#D1D1D6" />
          <text x="334" y="${y + 15}" font-size="11.5" fill="#6E6E73" font-family="ui-monospace, monospace">${s.total} 条 · ${s.iHigh}/${s.iMid}/${s.iLow}</text>
        </g>
      `;
    })
    .join('');

  root.innerHTML = `
    <div class="stack-lg">
      <div class="kpi-strip">
        <div class="kpi-tile is-primary">
          <div class="kpi-label">实验材料总量</div>
          <div class="kpi-value">${TOTAL_CASES} <span style="font-size:13px;font-weight:500;color:var(--ink-tertiary);">条（${GROUP_COUNT} 组）</span></div>
          <div class="kpi-sub">每组 ${groupStats.map((s) => s.total).join(' / ')} 条 · 补充情境 ${countSupplement} 条</div>
        </div>
        <div class="kpi-tile">
          <div class="kpi-label">标准 / 边界样本</div>
          <div class="kpi-value">${countStandard} / ${countBoundary}</div>
          <div class="kpi-sub">边界样本用于观察信息不全时的判断</div>
        </div>
        <div class="kpi-tile">
          <div class="kpi-label">重要性与紧迫性分离组合</div>
          <div class="kpi-value">${offDiagonal} <span style="font-size:13px;font-weight:500;color:var(--ink-tertiary);">${((offDiagonal / Math.max(1, TOTAL_CASES)) * 100).toFixed(1)}%</span></div>
          <div class="kpi-sub">研究者预编码高 / 中 / 低档位不一致的条目</div>
        </div>
        <div class="kpi-tile">
          <div class="kpi-label">室内实验可复用</div>
          <div class="kpi-value">${countIndoor} <span style="font-size:13px;font-weight:500;color:var(--ink-tertiary);">${((countIndoor / Math.max(1, TOTAL_CASES)) * 100).toFixed(1)}%</span></div>
          <div class="kpi-sub">其余 ${TOTAL_CASES - countIndoor} 条仅用于阶段二价值评价</div>
        </div>
        <div class="kpi-tile">
          <div class="kpi-label">正式样本计划</div>
          <div class="kpi-value">${PARTICIPANT_COUNT} <span style="font-size:13px;font-weight:500;color:var(--ink-tertiary);">人</span></div>
          <div class="kpi-sub">10 人 × 5 组平衡拉丁方 · 已完成 ${completedFormalIds.size} 人</div>
        </div>
      </div>

      <details class="disclosure">
        <summary>卡片还原与材料修订说明</summary>
        <div class="disclosure-body">
          <div class="kv-grid" style="margin-top:14px;">
            ${FIGMA_REVIEW_NOTES.map((n) => `
              <div class="kv-item">
                <div class="k" style="color:var(--accent);font-weight:600;">${escapeHtml(n.tag)}</div>
                <div style="margin-top:4px;font-size:12.5px;color:var(--ink-secondary);line-height:1.6;">${escapeHtml(n.detail)}</div>
              </div>
            `).join('')}
          </div>
        </div>
      </details>

      <div class="viz-asymmetric">
        <div class="surface surface-pad stack-md">
          <div class="row-between">
            <div>
              <h3 class="section-title">各组材料分布</h3>
              <div class="muted">按研究者预编码的重要性统计（悬停查看边界样本）</div>
            </div>
            <div class="chart-legend">
              <span class="legend-item"><span class="legend-swatch" style="background:#007AFF;"></span>高重要 (4–5)</span>
              <span class="legend-item"><span class="legend-swatch" style="background:#5AC8FA;"></span>中重要 (3)</span>
              <span class="legend-item"><span class="legend-swatch" style="background:#D1D1D6;"></span>低重要 (1–2)</span>
            </div>
          </div>
          <svg viewBox="0 0 470 ${24 + GROUP_COUNT * 38}" width="100%" role="img" aria-label="各组重要性分布堆叠条形图">
            ${svgBars}
          </svg>
        </div>

        <div class="surface surface-pad stack-md">
          <div class="row-between">
            <div>
              <h3 class="section-title">重要性 (I) × 紧迫性 (U) 预编码分布</h3>
              <div class="muted">点击格子筛选下方案例（横轴 U: 1→5，纵轴 I: 5→1）</div>
            </div>
            ${appState.libCell ? `<button class="chip is-active" id="btn-clear-hm" type="button">清除 I=${appState.libCell.i}, U=${appState.libCell.u} ×</button>` : ''}
          </div>
          <div class="heatmap-grid">
            <div class="hm-axis">I \\ U</div>
            ${[1, 2, 3, 4, 5].map((u) => `<div class="hm-axis">U=${u}</div>`).join('')}
            ${[5, 4, 3, 2, 1]
              .map((i) => {
                const cells = [1, 2, 3, 4, 5]
                  .map((u) => {
                    const cnt = matrixCounts[`${i}-${u}`] || 0;
                    const alpha = cnt === 0 ? 0.02 : 0.1 + (cnt / maxCell) * 0.72;
                    const textColor = alpha > 0.45 ? '#FFFFFF' : '#1D1D1F';
                    const isAct = appState.libCell && appState.libCell.i === i && appState.libCell.u === u;
                    return `
                      <button type="button" class="hm-cell ${isAct ? 'is-active' : ''}" data-hm-i="${i}" data-hm-u="${u}"
                        style="background:rgba(0,122,255,${alpha.toFixed(2)});color:${textColor};"
                        title="预编码重要性 I=${i}、紧迫性 U=${u}：共 ${cnt} 条">
                        <span class="hm-count">${cnt}</span>
                        <span class="hm-hint">条</span>
                      </button>
                    `;
                  })
                  .join('');
                return `<div class="hm-axis">I=${i}</div>${cells}`;
              })
              .join('')}
          </div>
        </div>
      </div>

      <div class="surface">
        <div class="surface-pad row-between" style="border-bottom:1px solid var(--border-hairline);">
          <div>
            <h3 class="section-title">10 人 × 5 组 Williams 平衡拉丁方分配（${PARTICIPANT_COUNT} 人）</h3>
            <div class="muted">每组在 5 个顺位恰好各出现 2 次，全部 20 种有方向相邻过渡各出现 2 次；组内 12 条独立随机打乱。点击右侧按钮复制对应参与者的专属作答链接</div>
          </div>
        </div>
        <div class="data-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>参与者编号</th>
                <th>轮次</th>
                ${GROUPS_ORDER.map((_, i) => `<th>第 ${i + 1} 组</th>`).join('')}
                <th>采集状态</th>
                <th style="text-align:right;">专属链接</th>
              </tr>
            </thead>
            <tbody>
              ${LATIN_SQUARE_SLOTS.map((s) => {
                const done = completedFormalIds.has(s.participantId);
                return `
                  <tr style="cursor:default;">
                    <td class="mono" style="font-weight:600;">${s.participantId}</td>
                    <td>第 ${s.round} 轮</td>
                    ${s.groups.map((g) => `<td class="mono">${g}</td>`).join('')}
                    <td>${done ? '<span class="tag tag-green">已完成</span>' : '<span class="tag tag-neutral">待采集</span>'}</td>
                    <td style="text-align:right;">
                      <button type="button" class="ghost-btn" data-copy-pid="${s.participantId}" style="padding:4px 10px;font-size:12px;">复制 ${s.participantId} 链接</button>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="surface">
        <div class="filter-bar">
          <div class="row-between">
            <div>
              <h3 class="section-title">通知材料浏览器</h3>
              <div class="muted">当前显示 <strong>${filtered.length}</strong> / ${TOTAL_CASES} 条 · 点击任意一行查看眼镜卡片与研究者底表</div>
            </div>
            <div style="width:min(320px,100%);">
              <input class="text-input" id="lib-search-input" value="${escapeHtml(appState.libSearch)}" placeholder="搜索编号、文案、情境或 NOT-xxx…" />
            </div>
          </div>

          <div class="filter-row">
            <span class="muted" style="margin-right:4px;">类别：</span>
            <button type="button" class="chip ${appState.libCategory === 'ALL' ? 'is-active' : ''}" data-lib-cat="ALL">全部 (${TOTAL_CASES})</button>
            ${BUSINESS_CATEGORIES.map((c) => {
              const cnt = STAGE2_CASES.filter((x) => x.categoryKey === c.key).length;
              if (!cnt) return '';
              return `<button type="button" class="chip ${appState.libCategory === c.key ? 'is-active' : ''}" data-lib-cat="${c.key}">${c.name} (${cnt})</button>`;
            }).join('')}
          </div>

          <div class="filter-row">
            <span class="muted" style="margin-right:4px;">分组与标记：</span>
            <button type="button" class="chip ${appState.libGroup === 'ALL' ? 'is-active' : ''}" data-lib-grp="ALL">全部组</button>
            ${GROUPS_ORDER.map((g) => `<button type="button" class="chip ${appState.libGroup === g ? 'is-active' : ''}" data-lib-grp="${g}">${g}</button>`).join('')}
            <span style="width:1px;height:14px;background:var(--border-strong);margin:0 4px;"></span>
            <button type="button" class="chip ${appState.libTag === 'ALL' ? 'is-active' : ''}" data-lib-tag="ALL">不限状态</button>
            <button type="button" class="chip ${appState.libTag === 'standard' ? 'is-active' : ''}" data-lib-tag="standard">标准样本 (${countStandard})</button>
            <button type="button" class="chip ${appState.libTag === 'boundary' ? 'is-active' : ''}" data-lib-tag="boundary">边界案例 (${countBoundary})</button>
            <button type="button" class="chip ${appState.libTag === 'supplement' ? 'is-active' : ''}" data-lib-tag="supplement">场景补充 (${countSupplement})</button>
            <button type="button" class="chip ${appState.libTag === 'indoor' ? 'is-active' : ''}" data-lib-tag="indoor">室内可复用 (${countIndoor})</button>
          </div>
        </div>

        <div class="data-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>编号</th>
                <th>组</th>
                <th>类别</th>
                <th>卡片文案 / 情境</th>
                <th>原始来源</th>
                <th>预编码 I/U</th>
                <th>状态标记</th>
              </tr>
            </thead>
            <tbody>
              ${filtered
                .map((c) => `
                  <tr data-open-case="${c.id}">
                    <td class="mono" style="font-weight:600;white-space:nowrap;">${c.id}</td>
                    <td class="mono">${c.group}</td>
                    <td style="white-space:nowrap;">${escapeHtml(c.categoryName)}</td>
                    <td style="max-width:380px;">
                      <div style="font-weight:500;color:var(--ink-primary);">${escapeHtml(c.cardPlainText)}</div>
                      <div class="muted" style="margin-top:3px;">${escapeHtml(c.context.slice(0, 56))}${c.context.length > 56 ? '…' : ''}</div>
                    </td>
                    <td class="mono" style="white-space:nowrap;">${escapeHtml(c.origId)}</td>
                    <td class="mono" style="white-space:nowrap;">I=${c.preI} · U=${c.preU}</td>
                    <td>
                      <div style="display:flex;gap:4px;flex-wrap:wrap;">
                        ${c.sampleType === '边界' ? '<span class="tag tag-purple">边界</span>' : '<span class="tag tag-neutral">标准</span>'}
                        ${c.sourceNature === '补充' ? '<span class="tag tag-blue">补充</span>' : ''}
                        ${c.revision ? '<span class="tag tag-amber">已修订</span>' : ''}
                      </div>
                    </td>
                  </tr>
                `)
                .join('')}
            </tbody>
          </table>
        </div>
      </div>

      <details class="disclosure">
        <summary>量表依据与参考文献（按需展开）</summary>
        <div class="disclosure-body stack-md" style="padding-top:16px;">
          <div class="stack-sm">
            ${REFERENCES.map((ref) => `
              <div style="font-size:13px;color:var(--ink-secondary);">
                <strong style="color:var(--ink-primary);">${escapeHtml(ref.citation)}</strong> — ${escapeHtml(ref.role)}
              </div>
            `).join('')}
          </div>
        </div>
      </details>
    </div>
  `;

  document.getElementById('lib-search-input')?.addEventListener('input', (e) => {
    appState.libSearch = e.target.value;
    renderLibrary();
  });
  root.querySelectorAll('[data-lib-cat]').forEach((b) => {
    b.addEventListener('click', () => {
      appState.libCategory = b.dataset.libCat;
      renderLibrary();
    });
  });
  root.querySelectorAll('[data-lib-grp]').forEach((b) => {
    b.addEventListener('click', () => {
      appState.libGroup = b.dataset.libGrp;
      renderLibrary();
    });
  });
  root.querySelectorAll('[data-lib-tag]').forEach((b) => {
    b.addEventListener('click', () => {
      appState.libTag = b.dataset.libTag;
      renderLibrary();
    });
  });
  root.querySelectorAll('[data-hm-i]').forEach((b) => {
    b.addEventListener('click', () => {
      const i = Number(b.dataset.hmI);
      const u = Number(b.dataset.hmU);
      if (appState.libCell && appState.libCell.i === i && appState.libCell.u === u) {
        appState.libCell = null;
      } else {
        appState.libCell = { i, u };
      }
      renderLibrary();
    });
  });
  document.getElementById('btn-clear-hm')?.addEventListener('click', () => {
    appState.libCell = null;
    renderLibrary();
  });
  root.querySelectorAll('[data-copy-pid]').forEach((b) => {
    b.addEventListener('click', () => {
      copyText(buildParticipantLink(b.dataset.copyPid), `已复制 ${b.dataset.copyPid} 作答链接`);
    });
  });
  root.querySelectorAll('[data-open-case]').forEach((tr) => {
    tr.addEventListener('click', () => openCaseDrawer(tr.dataset.openCase));
  });
}

function openCaseDrawer(caseId) {
  const item = CASE_BY_ID.get(caseId);
  if (!item) return;
  const drawer = document.getElementById('detail-drawer');
  const backdrop = document.getElementById('detail-backdrop');
  if (!drawer || !backdrop) return;

  const figmaUrl = `https://www.figma.com/design/${SYNC_META.figmaFileKey}?node-id=${item.nodeId.replace(':', '-')}`;

  drawer.innerHTML = `
    <div class="stack-md">
      <div class="row-between">
        <div>
          <div class="eyebrow">${escapeHtml(item.categoryName)} · ${escapeHtml(item.group)}</div>
          <h3 class="page-title" style="font-size:20px;">${escapeHtml(item.id)}</h3>
        </div>
        <button class="ghost-btn" id="btn-close-drawer" type="button">关闭</button>
      </div>

      ${renderGlassesPovHtml(item, true)}

      <div>
        <div class="eyebrow">问卷展示情境</div>
        <p style="margin:6px 0 0;font-size:14px;line-height:1.68;color:var(--ink-primary);">${escapeHtml(item.context)}</p>
      </div>

      <div class="kv-grid">
        <div class="kv-item">
          <div class="k">原始案例编号 / 来源性质</div>
          <div class="v mono">${escapeHtml(item.origId)} · ${escapeHtml(item.sourceNature)}</div>
        </div>
        <div class="kv-item">
          <div class="k">样本类型 / 象限</div>
          <div class="v">${escapeHtml(item.sampleType)} · ${escapeHtml(item.quadrant)}</div>
        </div>
        <div class="kv-item">
          <div class="k">研究者初评（I / U）</div>
          <div class="v mono">I = ${item.preI} · U = ${item.preU}</div>
        </div>
        <div class="kv-item" style="grid-column:span 2;">
          <div class="k">剩余可等待时间推算</div>
          <div class="v" style="font-weight:500;">${escapeHtml(item.waitCalc)}</div>
        </div>
        <div class="kv-item" style="grid-column:span 2;">
          <div class="k">来源与改编说明</div>
          <div class="v" style="font-weight:500;">${escapeHtml(item.sourceDetail)}</div>
        </div>
        <div class="kv-item">
          <div class="k">卡片版式与 Figma 节点</div>
          <div class="v mono">${escapeHtml(item.layout)} 版式 · ${escapeHtml(item.nodeId)}</div>
        </div>
        <div class="kv-item">
          <div class="k">后续室内任务复用性</div>
          <div class="v">${escapeHtml(item.reuseScope)}</div>
        </div>
      </div>

      <div class="row-between" style="padding-top:8px;">
        <a class="ghost-btn" href="${figmaUrl}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">在 Figma 中查看此卡片</a>
      </div>
    </div>
  `;

  backdrop.hidden = false;
  drawer.setAttribute('aria-hidden', 'false');
  requestAnimationFrame(() => drawer.classList.add('is-open'));
  document.getElementById('btn-close-drawer')?.addEventListener('click', closeCaseDrawer);
}

function closeCaseDrawer() {
  const drawer = document.getElementById('detail-drawer');
  const backdrop = document.getElementById('detail-backdrop');
  if (!drawer || !backdrop) return;
  drawer.classList.remove('is-open');
  drawer.setAttribute('aria-hidden', 'true');
  setTimeout(() => {
    backdrop.hidden = true;
  }, 180);
}

// ---------- VIEW 3: EMPIRICAL ANALYTICS (ZERO FABRICATED DATA) ----------
function computeItemStats(trials) {
  const map = new Map(
    STAGE2_CASES.map((c) => [
      c.id,
      { id: c.id, item: c, n: 0, iVals: [], uVals: [], cannotJudgeU: 0, high: 0, medium: 0, low: 0, unsure: 0, q1Changed: 0 }
    ])
  );
  for (const t of trials) {
    const s = map.get(t.case_id);
    if (!s || !t.q1_value || !t.q2_importance || !t.q3_urgency) continue;
    s.n += 1;
    s.iVals.push(Number(t.q2_importance));
    if (t.q3_urgency === Q3_CANNOT_JUDGE_OPTION.value) {
      s.cannotJudgeU += 1;
    } else if (Number.isFinite(Number(t.q3_urgency))) {
      s.uVals.push(Number(t.q3_urgency));
    }
    if (s[t.q1_value] !== undefined) s[t.q1_value] += 1;
    if (t.unsure) s.unsure += 1;
    if (t.q1_first && t.q1_first !== t.q1_value) s.q1Changed += 1;
  }
  const mean = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);
  const sd = (arr) => {
    if (arr.length < 2) return null;
    const m = mean(arr);
    return Math.sqrt(arr.reduce((a, b) => a + (b - m) ** 2, 0) / (arr.length - 1));
  };
  return Array.from(map.values()).map((s) => {
    const counts = [['high', s.high], ['medium', s.medium], ['low', s.low]];
    const maxCount = Math.max(s.high, s.medium, s.low);
    const top = counts.filter(([, v]) => v === maxCount && v > 0).map(([k]) => k);
    return {
      ...s,
      meanI: mean(s.iVals),
      sdI: sd(s.iVals),
      meanU: mean(s.uVals),
      sdU: sd(s.uVals),
      majority: top.length === 1 ? top[0] : top.length > 1 ? 'tie' : '',
      agreement: s.n ? maxCount / s.n : null
    };
  });
}

const VALUE_LABEL = { high: '高', medium: '中', low: '低', tie: '并列', '': '—' };

function downloadItemSummaryCsv(stats) {
  const headers = [
    'case_id', 'group', 'category', 'card_text', 'n',
    'mean_importance', 'sd_importance', 'mean_urgency', 'sd_urgency', 'q3_cannot_judge_count',
    'q1_high', 'q1_medium', 'q1_low', 'q1_majority', 'q1_agreement',
    'unsure_count', 'q1_changed_count', 'researcher_pre_i', 'researcher_pre_u'
  ];
  const fmt = (v, d = 2) => (v === null || v === undefined ? '' : Number(v).toFixed(d));
  const esc = (val) => {
    const s = val === null || val === undefined ? '' : String(val);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = [headers.join(',')];
  for (const s of stats) {
    rows.push([
      s.id, s.item.group, s.item.categoryName, s.item.cardPlainText, s.n,
      fmt(s.meanI), fmt(s.sdI), fmt(s.meanU), fmt(s.sdU), s.cannotJudgeU,
      s.high, s.medium, s.low, s.majority, fmt(s.agreement),
      s.unsure, s.q1Changed, s.item.preI, s.item.preU
    ].map(esc).join(','));
  }
  const blob = new Blob(['\uFEFF' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'a5-1-stage2-item-summary.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function renderAnalytics() {
  const root = document.getElementById('analytics-root');
  if (!root || IS_PURE_SURVEY) return;

  const allCompleted = appState.records.filter((r) => r.status === 'completed');
  const versionMatched = allCompleted.filter((r) => r.survey_version === SURVEY_VERSION);
  const activeRecords = versionMatched.filter(
    (r) => appState.analyticsIncludeTest || (r.run_mode || 'formal') === 'formal'
  );
  const formalCompleted = versionMatched.filter((r) => (r.run_mode || 'formal') === 'formal');
  const checkpoints = appState.records.filter((r) => r.status !== 'completed');
  const oldVersionCount = allCompleted.length - versionMatched.length;

  const headerActions = `
    <div class="row-between">
      <div>
        <h2 class="section-title">评分数据汇总</h2>
        <div class="muted">只统计当前问卷版本（${escapeHtml(SURVEY_VERSION)}）的已提交记录；未采集前不显示任何结果。${oldVersionCount ? `另有 ${oldVersionCount} 条旧版本记录未计入。` : ''}</div>
      </div>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <label style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px;color:var(--ink-secondary);cursor:pointer;">
          <input type="checkbox" id="chk-include-test" ${appState.analyticsIncludeTest ? 'checked' : ''} style="accent-color:var(--accent);" />
          包含试填测试记录
        </label>
        <a class="ghost-btn" href="/api/export-long.csv" style="text-decoration:none;">导出长表 CSV</a>
        <a class="ghost-btn" href="/api/export-summary.csv" style="text-decoration:none;">导出参与者汇总 CSV</a>
        <a class="ghost-btn" href="/api/export.json" style="text-decoration:none;">导出 JSON</a>
      </div>
    </div>
  `;

  if (activeRecords.length === 0) {
    root.innerHTML = `
      <div class="stack-lg">
        <div class="surface surface-pad">${headerActions}</div>
        <div class="surface">
          <div class="empty-state stack-md">
            <div class="eyebrow">等待实验数据</div>
            <h3 class="page-title" style="font-size:21px;">当前已采集 ${formalCompleted.length} / ${PARTICIPANT_COUNT} 份正式样本</h3>
            <p class="lead" style="margin-top:0;">
              尚无符合条件的完整提交记录（另有 ${checkpoints.length} 条进行中检查点）。请在「材料与分组库」复制参与者专属链接开展评价，或勾选上方「包含试填测试记录」查看试填效果。
            </p>
            <div style="display:flex;justify-content:center;gap:10px;margin-top:8px;">
              <button class="primary-btn" id="btn-empty-goto-survey" type="button">前往问卷作答</button>
              <button class="secondary-btn" id="btn-empty-goto-lib" type="button">复制参与者链接</button>
            </div>
          </div>
        </div>
        ${appState.records.length ? renderRecordsTable(appState.records) : ''}
      </div>
    `;
    bindAnalyticsCommon(root);
    document.getElementById('btn-empty-goto-survey')?.addEventListener('click', () => switchView('survey'));
    document.getElementById('btn-empty-goto-lib')?.addEventListener('click', () => switchView('library'));
    return;
  }

  const allTrials = activeRecords.flatMap((r) =>
    (r.trials || []).map((t) => ({ ...t, participant_id: r.participant_id }))
  );
  const stats = computeItemStats(allTrials);
  const sortedStats = stats.slice().sort((a, b) => {
    if (appState.itemSort === 'meanI') return (b.meanI ?? -1) - (a.meanI ?? -1);
    if (appState.itemSort === 'meanU') return (b.meanU ?? -1) - (a.meanU ?? -1);
    if (appState.itemSort === 'agreement') return (a.agreement ?? 2) - (b.agreement ?? 2);
    if (appState.itemSort === 'unsure') return b.unsure - a.unsure;
    return a.id.localeCompare(b.id);
  });
  const gradeCounts = { high: 0, medium: 0, low: 0, tie: 0 };
  for (const s of stats) if (s.majority) gradeCounts[s.majority] += 1;
  const unsureTotal = allTrials.filter((t) => t.unsure).length;

  // 二维规则检验：按重要性、紧迫性加权分与参与者第 1 题对照
  const wSum = Math.max(1, appState.wI + appState.wU);
  const nwI = appState.wI / wSum;
  const nwU = appState.wU / wSum;
  const valSetIds = new Set(STAGE2_CASES.filter((_, idx) => idx % 2 === 1).map((c) => c.id));
  const evalTrials = appState.splitValidationOnly ? allTrials.filter((t) => valSetIds.has(t.case_id)) : allTrials;
  const cm = { high: { high: 0, medium: 0, low: 0 }, medium: { high: 0, medium: 0, low: 0 }, low: { high: 0, medium: 0, low: 0 } };
  let total = 0;
  let exact = 0;
  let highTotal = 0;
  let highMissed = 0;
  let skippedCannotJudge = 0;
  for (const t of evalTrials) {
    if (!cm[t.q1_value] || !t.q2_importance || !t.q3_urgency) continue;
    if (t.q3_urgency === Q3_CANNOT_JUDGE_OPTION.value || !Number.isFinite(Number(t.q3_urgency))) {
      skippedCannotJudge += 1;
      continue;
    }
    const s = nwI * Number(t.q2_importance) + nwU * Number(t.q3_urgency);
    const pred = s >= appState.tHigh ? 'high' : s <= appState.tLow ? 'low' : 'medium';
    total += 1;
    cm[t.q1_value][pred] += 1;
    if (pred === t.q1_value) exact += 1;
    if (t.q1_value === 'high') {
      highTotal += 1;
      if (pred !== 'high') highMissed += 1;
    }
  }
  const acc = total ? (exact / total) * 100 : 0;
  const highMiss = highTotal ? (highMissed / highTotal) * 100 : 0;

  const avgDurationMin = (
    activeRecords.reduce((sum, r) => sum + (Number(r.duration_sec) || 0), 0) / activeRecords.length / 60
  ).toFixed(1);
  const fmt = (v, d = 2) => (v === null || v === undefined ? '—' : Number(v).toFixed(d));

  root.innerHTML = `
    <div class="stack-lg">
      <div class="surface surface-pad">${headerActions}</div>

      <div class="kpi-strip">
        <div class="kpi-tile is-primary">
          <div class="kpi-label">完整样本（统计中）</div>
          <div class="kpi-value">${activeRecords.length} <span style="font-size:13px;font-weight:500;color:var(--ink-tertiary);">/ ${PARTICIPANT_COUNT} 人</span></div>
          <div class="kpi-sub">累计 ${allTrials.length} 条评价</div>
        </div>
        <div class="kpi-tile">
          <div class="kpi-label">初步分级（多数意见）</div>
          <div class="kpi-value">${gradeCounts.high} / ${gradeCounts.medium} / ${gradeCounts.low}</div>
          <div class="kpi-sub">高 / 中 / 低 · 并列 ${gradeCounts.tie} 条</div>
        </div>
        <div class="kpi-tile">
          <div class="kpi-label">二维规则一致率</div>
          <div class="kpi-value">${acc.toFixed(1)}%</div>
          <div class="kpi-sub">高价值漏判率 ${highMiss.toFixed(1)}%（N = ${total}）</div>
        </div>
        <div class="kpi-tile">
          <div class="kpi-label">“拿不准”标记</div>
          <div class="kpi-value">${unsureTotal}</div>
          <div class="kpi-sub">占全部评价 ${allTrials.length ? ((unsureTotal / allTrials.length) * 100).toFixed(1) : '0.0'}%</div>
        </div>
        <div class="kpi-tile">
          <div class="kpi-label">平均全程耗时</div>
          <div class="kpi-value">${avgDurationMin} <span style="font-size:13px;font-weight:500;color:var(--ink-tertiary);">分钟</span></div>
          <div class="kpi-sub">含组间休息</div>
        </div>
      </div>

      <div class="surface">
        <div class="surface-pad row-between" style="border-bottom:1px solid var(--border-hairline);">
          <div>
            <h3 class="section-title">逐条汇总与初步分级</h3>
            <div class="muted">初步分级取参与者第 1 题的多数意见；一致度 = 多数选项人数 ÷ 有效人数。样本未满 ${PARTICIPANT_COUNT} 人时仅作初步参考。</div>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
            <select class="select-input" id="select-item-sort" style="width:auto;">
              <option value="id" ${appState.itemSort === 'id' ? 'selected' : ''}>按编号排序</option>
              <option value="meanI" ${appState.itemSort === 'meanI' ? 'selected' : ''}>按重要性均分（高→低）</option>
              <option value="meanU" ${appState.itemSort === 'meanU' ? 'selected' : ''}>按紧迫性均分（高→低）</option>
              <option value="agreement" ${appState.itemSort === 'agreement' ? 'selected' : ''}>按一致度（低→高）</option>
              <option value="unsure" ${appState.itemSort === 'unsure' ? 'selected' : ''}>按“拿不准”次数（多→少）</option>
            </select>
            <button class="ghost-btn" id="btn-download-items" type="button">下载逐条汇总 CSV</button>
          </div>
        </div>
        <div class="data-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>编号</th>
                <th>卡片文案</th>
                <th>人数</th>
                <th>重要性 均分（标准差）</th>
                <th>紧迫性 均分（标准差）</th>
                <th>第 1 题 高/中/低</th>
                <th>初步分级</th>
                <th>一致度</th>
                <th>拿不准</th>
              </tr>
            </thead>
            <tbody>
              ${sortedStats.map((s) => `
                <tr data-open-case="${s.id}">
                  <td class="mono" style="font-weight:600;">${s.id}</td>
                  <td style="max-width:320px;">${escapeHtml(s.item.cardPlainText)}</td>
                  <td class="mono">${s.n}</td>
                  <td class="mono">${fmt(s.meanI)}（${fmt(s.sdI)}）</td>
                  <td class="mono">${fmt(s.meanU)}（${fmt(s.sdU)}）${s.cannotJudgeU ? ` · <span class="muted">无判 ${s.cannotJudgeU}</span>` : ''}</td>
                  <td class="mono">${s.high} / ${s.medium} / ${s.low}</td>
                  <td><span class="tag ${s.majority === 'high' ? 'tag-blue' : s.majority === 'medium' ? 'tag-amber' : s.majority === 'low' ? 'tag-neutral' : 'tag-purple'}">${VALUE_LABEL[s.majority]}</span></td>
                  <td class="mono">${s.agreement === null ? '—' : `${(s.agreement * 100).toFixed(0)}%`}</td>
                  <td class="mono">${s.unsure}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="viz-asymmetric">
        <div class="surface surface-pad stack-md">
          <div>
            <h3 class="section-title">二维规则检验</h3>
            <div class="muted">按“重要性 × 权重 + 紧迫性 × 权重”计算加权分，再按两个分界值划为高 / 中 / 低，与参与者第 1 题逐条对照</div>
          </div>
          <div class="field-row">
            <div>
              <label class="field-label">重要性权重 wI（${(nwI * 100).toFixed(1)}%）</label>
              <input class="text-input mono" id="in-wi" type="number" min="0" max="100" value="${appState.wI}" />
            </div>
            <div>
              <label class="field-label">紧迫性权重 wU（${(nwU * 100).toFixed(1)}%）</label>
              <input class="text-input mono" id="in-wu" type="number" min="0" max="100" value="${appState.wU}" />
            </div>
          </div>
          <div class="field-row">
            <div>
              <label class="field-label">低 / 中价值分界值：<strong class="mono">${appState.tLow.toFixed(2)}</strong></label>
              <input id="in-tlow" type="range" min="1.5" max="3.2" step="0.05" value="${appState.tLow}" style="width:100%;accent-color:var(--accent);" />
            </div>
            <div>
              <label class="field-label">中 / 高价值分界值：<strong class="mono">${appState.tHigh.toFixed(2)}</strong></label>
              <input id="in-thigh" type="range" min="2.8" max="4.5" step="0.05" value="${appState.tHigh}" style="width:100%;accent-color:var(--accent);" />
            </div>
          </div>
          <label style="display:inline-flex;align-items:center;gap:8px;font-size:13px;color:var(--ink-secondary);cursor:pointer;">
            <input type="checkbox" id="chk-val-split" ${appState.splitValidationOnly ? 'checked' : ''} style="accent-color:var(--accent);" />
            只在检验集（按材料编号隔一条取一条）上评估，避免用同一批材料既定分界值又检验
          </label>
        </div>

        <div class="surface surface-pad stack-md">
          <div>
            <h3 class="section-title">3×3 对照矩阵</h3>
            <div class="muted">行 = 参与者第 1 题，列 = 二维规则划分（N = ${total}${skippedCannotJudge ? `，已排除 ${skippedCannotJudge} 条紧迫性“无法判断”` : ''}）</div>
          </div>
          <div class="data-table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>参与者 \\ 规则</th>
                  <th>规则 · 高</th>
                  <th>规则 · 中</th>
                  <th>规则 · 低</th>
                </tr>
              </thead>
              <tbody>
                ${[['high', '参与者 · 高价值'], ['medium', '参与者 · 中价值'], ['low', '参与者 · 低价值']]
                  .map(([key, label]) => `
                    <tr style="cursor:default;">
                      <td style="font-weight:600;">${label}</td>
                      <td class="mono" style="${key === 'high' ? 'color:var(--accent);font-weight:700;' : ''}">${cm[key].high}</td>
                      <td class="mono" style="${key === 'medium' ? 'color:var(--accent);font-weight:700;' : ''}">${cm[key].medium}</td>
                      <td class="mono" style="${key === 'low' ? 'color:var(--accent);font-weight:700;' : ''}">${cm[key].low}</td>
                    </tr>
                  `)
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      ${renderRecordsTable(appState.records)}
    </div>
  `;

  bindAnalyticsCommon(root);
  root.querySelectorAll('[data-open-case]').forEach((tr) => {
    tr.addEventListener('click', () => openCaseDrawer(tr.dataset.openCase));
  });
  document.getElementById('select-item-sort')?.addEventListener('change', (e) => {
    appState.itemSort = e.target.value;
    renderAnalytics();
  });
  document.getElementById('btn-download-items')?.addEventListener('click', () => downloadItemSummaryCsv(stats));
  document.getElementById('in-wi')?.addEventListener('change', (e) => {
    appState.wI = Math.max(0, Number(e.target.value) || 0);
    renderAnalytics();
  });
  document.getElementById('in-wu')?.addEventListener('change', (e) => {
    appState.wU = Math.max(0, Number(e.target.value) || 0);
    renderAnalytics();
  });
  document.getElementById('in-tlow')?.addEventListener('input', (e) => {
    appState.tLow = Math.min(Number(e.target.value), appState.tHigh - 0.1);
    renderAnalytics();
  });
  document.getElementById('in-thigh')?.addEventListener('input', (e) => {
    appState.tHigh = Math.max(Number(e.target.value), appState.tLow + 0.1);
    renderAnalytics();
  });
  document.getElementById('chk-val-split')?.addEventListener('change', (e) => {
    appState.splitValidationOnly = e.target.checked;
    renderAnalytics();
  });
}

function renderRecordsTable(records) {
  return `
    <div class="surface">
      <div class="surface-pad row-between" style="border-bottom:1px solid var(--border-hairline);">
        <div>
          <h3 class="section-title">已保存记录明细（共 ${records.length} 条）</h3>
          <div class="muted">支持区分正式样本、试填测试与中途检查点，可安全删除测试记录</div>
        </div>
      </div>
      <div class="data-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>参与者</th>
              <th>记录 ID</th>
              <th>类型</th>
              <th>状态</th>
              <th>拉丁方组序</th>
              <th>已评条数</th>
              <th>耗时</th>
              <th>更新时间</th>
              <th style="text-align:right;">操作</th>
            </tr>
          </thead>
          <tbody>
            ${records
              .map((r) => `
                <tr style="cursor:default;">
                  <td class="mono" style="font-weight:600;">${escapeHtml(r.participant_id)}${r.respondent_note ? `<div class="muted">${escapeHtml(r.respondent_note)}</div>` : ''}</td>
                  <td class="mono" style="font-size:12px;">${escapeHtml(r.id)}</td>
                  <td>${(r.run_mode || 'formal') === 'formal' ? '<span class="tag tag-blue">正式</span>' : '<span class="tag tag-amber">测试</span>'}</td>
                  <td>${r.status === 'completed' ? '<span class="tag tag-green">已完成</span>' : '<span class="tag tag-neutral">检查点</span>'}</td>
                  <td class="mono" style="font-size:12px;">${Array.isArray(r.group_order) ? r.group_order.join('→') : '—'}</td>
                  <td class="mono">${Array.isArray(r.trials) ? r.trials.length : 0} / ${TOTAL_CASES}</td>
                  <td class="mono">${r.duration_sec ? `${Math.round(r.duration_sec / 60)}m ${r.duration_sec % 60}s` : '—'}</td>
                  <td class="mono" style="font-size:12px;">${escapeHtml((r.submitted_at || r.updated_at || '').replace('T', ' ').slice(0, 19))}</td>
                  <td style="text-align:right;">
                    <button type="button" class="danger-btn" data-del-rec="${escapeHtml(r.id)}">删除</button>
                  </td>
                </tr>
              `)
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function bindAnalyticsCommon(root) {
  document.getElementById('chk-include-test')?.addEventListener('change', (e) => {
    appState.analyticsIncludeTest = e.target.checked;
    renderAnalytics();
  });
  root.querySelectorAll('[data-del-rec]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.delRec;
      if (!window.confirm(`确认删除记录 ${id}？此操作不可撤销。`)) return;
      try {
        const res = await fetch(`/api/responses/${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (res.ok) {
          await fetchBackendState();
          renderAnalytics();
          renderLibrary();
          showToast('记录已删除');
        }
      } catch {
        showToast('删除失败');
      }
    });
  });
}

// ---------- Navigation & Boot ----------
function switchView(viewName) {
  if (IS_PURE_SURVEY && viewName !== 'survey') return;
  appState.view = viewName;
  document.querySelectorAll('.segmented-btn').forEach((btn) => {
    const active = btn.dataset.view === viewName;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.view-panel').forEach((panel) => {
    panel.classList.toggle('is-active', panel.id === `view-${viewName}`);
  });
  if (viewName === 'library') renderLibrary();
  if (viewName === 'analytics') renderAnalytics();
}

async function init() {
  if (IS_PURE_SURVEY) {
    document.body.classList.add('mode-survey');
    const tag = document.getElementById('brand-stage-tag');
    if (tag) tag.textContent = '阶段二 · 正式评价';
  }

  if (!IS_PURE_SURVEY) {
    const tag = document.getElementById('brand-stage-tag');
    if (tag) tag.textContent = `阶段二 · ${TOTAL_CASES} 条 · ${GROUP_COUNT} 组`;
  }

  appState.savedDraft = loadLocalDraft();
  await fetchBackendState();

  if (LOCKED_PARTICIPANT) {
    const slot = resolveLatinSlot(LOCKED_PARTICIPANT);
    appState.participantId = slot.participantId;
    appState.latinRow = slot.row;
    appState.groupOrder = slot.groups.slice();
  }

  document.querySelectorAll('.segmented-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  document.getElementById('btn-copy-survey-link')?.addEventListener('click', () => {
    const targetPid = appState.nextSlot?.participantId || appState.participantId || 'P01';
    copyText(buildParticipantLink(targetPid), `已复制 ${targetPid} 纯被试作答链接`);
  });

  document.getElementById('detail-backdrop')?.addEventListener('click', closeCaseDrawer);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeCaseDrawer();
  });

  renderSurvey();
  if (!IS_PURE_SURVEY) {
    renderLibrary();
    renderAnalytics();
  }
}

init();
