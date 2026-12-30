import {
  SURVEY_VERSION,
  LUCIDE_SVGS,
  STATES,
  STATE_LATIN_SQUARE,
  Q1_OPTIONS,
  Q2_OPTIONS,
  Q3_OPTIONS,
  COLLECTION_BATCHES,
  SURVEY_ITEMS,
  INTERVIEW_PROMPTS
} from './items-data.js';

const DRAFT_STORAGE_KEY = 'a6_presentation_survey_draft_v1';
const ITEM_BY_ID = new Map(SURVEY_ITEMS.map((item) => [item.id, item]));

const params = new URLSearchParams(window.location.search);
const isSurveyOnlyMode = params.get('mode') === 'survey';
const presetPid = (params.get('pid') || '').trim().toUpperCase();
const presetBatch = (params.get('batch') || '').trim();

if (isSurveyOnlyMode) {
  document.body.classList.add('mode-survey');
}

const appState = {
  view: 'survey',
  step: 'welcome', // welcome | guide | trial | done
  guidePreviewMode: 'full',
  participantId: presetPid || 'P01',
  collectionBatch: COLLECTION_BATCHES.some((b) => b.key === presetBatch)
    ? presetBatch
    : 'immediate_after_a5',
  runMode: presetBatch === 'pilot_debug' ? 'test' : 'formal',
  respondentNote: '',
  recordId: '',
  startedAt: '',
  stateOrder: ['SH', 'SL', 'MH', 'ML'],
  shuffleSeed: '',
  trialQueue: [], // array of item ids (12 items)
  currentIndex: 0,
  trialPresentedAt: 0,
  currentPreviewMode: 'full',
  answers: {}, // itemId -> { q1, q2, q3, preview_switches, response_time_ms, presented_at, answered_at }
  postFeedback: '',
  serverSaved: false,
  saveError: '',
  backendRecords: [],
  nextSlot: { participantId: 'P01', completedFormalCount: 0 },
  libraryFilterState: 'ALL',
  libraryFilterTier: 'ALL',
  libraryPreviewModes: {}
};

// ---------- Utilities ----------
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seededShuffle(arr, seedStr) {
  const out = [...arr];
  const rand = mulberry32(hashString(seedStr));
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function resolveStateOrder(pid) {
  const match = String(pid || '').match(/(\d+)/);
  const num = match ? Math.max(1, Number(match[1])) : 1;
  return STATE_LATIN_SQUARE[(num - 1) % STATE_LATIN_SQUARE.length];
}

function buildTrialQueue(pid) {
  const stateOrder = resolveStateOrder(pid);
  const seedBase = `${pid || 'P01'}:${SURVEY_VERSION}`;
  const queue = [];
  for (const st of stateOrder) {
    const items = SURVEY_ITEMS.filter((it) => it.state_code === st).map((it) => it.id);
    const shuffled = seededShuffle(items, `${seedBase}:${st}`);
    queue.push(...shuffled);
  }
  return { stateOrder, shuffleSeed: seedBase, queue };
}

function optionLabelOf(options, key) {
  const hit = options.find((o) => o.key === key);
  return hit ? hit.label : '';
}

function shortLabelOf(options, key) {
  const hit = options.find((o) => o.key === key);
  return hit ? hit.shortLabel : '';
}

let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('is-show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('is-show'), 2600);
}

function scrollAndFocusHeading(rootEl) {
  window.scrollTo({ top: 0, behavior: 'smooth' });
  const heading = rootEl?.querySelector('h1[tabindex="-1"], h2[tabindex="-1"]');
  if (heading) heading.focus({ preventScroll: true });
}

function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    return navigator.clipboard.writeText(text).then(() => true).catch(() => fallbackCopy(text));
  }
  return Promise.resolve(fallbackCopy(text));
}

function fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

// ---------- Glasses HUD Renderer (Unified 1:1 Optical Style + 4 Interactive Modes) ----------
function renderIconSlotHtml(item, withDot = false) {
  const dot = withDot ? '<span class="hud-dot-indicator" aria-hidden="true"></span>' : '';
  if (item.icon.type === 'img') {
    return `<div class="hud-icon-slot"><img src="./${escapeHtml(item.icon.src)}" alt="${escapeHtml(item.icon.label)}" />${dot}</div>`;
  }
  const svg = LUCIDE_SVGS[item.icon.svgKey] || '';
  return `<div class="hud-icon-slot"><span class="hud-icon-lucide" style="background:${escapeHtml(item.icon.bg || '#007AFF')};" aria-hidden="true">${svg}</span>${dot}</div>`;
}

function renderHudPreviewCard(item, mode) {
  if (mode === 'none') {
    return `
      <div class="hud-empty-state">
        ${LUCIDE_SVGS.bellOff}
        <span>镜片不主动弹出通知，保持当前视野通透</span>
      </div>
    `;
  }

  if (mode === 'icon') {
    return `
      <div class="hud-card is-icon-pill">
        ${renderIconSlotHtml(item, true)}
        <div class="hud-content">
          <p class="hud-title">${escapeHtml(item.app_label)}</p>
          <p class="hud-sub-hint">${escapeHtml(item.icon_badge_text)} · 按需展开</p>
        </div>
      </div>
    `;
  }

  if (mode === 'summary') {
    return `
      <div class="hud-card is-summary">
        ${renderIconSlotHtml(item, false)}
        <div class="hud-content">
          <p class="hud-title">${escapeHtml(item.summary_title)}</p>
          <p class="hud-body">${escapeHtml(item.summary_body)}</p>
          <p class="hud-sub-hint">核心摘要预览 · 详情按需展开</p>
        </div>
      </div>
    `;
  }

  return `
    <div class="hud-card">
      ${renderIconSlotHtml(item, false)}
      <div class="hud-content">
        <p class="hud-title">${escapeHtml(item.full_title)}</p>
        <p class="hud-body">${escapeHtml(item.full_body)}</p>
      </div>
    </div>
  `;
}

function renderGlassesStageHtml(item, mode, { compact = false, showToolbar = true, toolbarPrefix = 'pov' } = {}) {
  const st = STATES[item.state_code];
  const sceneClass = st.scene === 'corridor' ? 'scene-corridor' : 'scene-office';
  const sceneLabel = st.scene === 'corridor' ? '智能眼镜视野 · 走廊步行' : '智能眼镜视野 · 工位办公';
  const modeMeta = Q1_OPTIONS.find((o) => o.key === mode) || Q1_OPTIONS[2];

  const toolbarHtml = showToolbar
    ? `
      <div class="pov-toolbar">
        <span class="pov-toolbar-label">${LUCIDE_SVGS.eye}<span>镜片首显效果切换</span></span>
        <div class="pov-mode-tabs" role="group" aria-label="切换眼镜镜片首显预览效果">
          ${Q1_OPTIONS.map(
            (opt) => `
              <button
                type="button"
                class="pov-mode-btn ${mode === opt.key ? 'is-active' : ''}"
                data-${toolbarPrefix}-mode="${opt.key}"
                aria-pressed="${mode === opt.key ? 'true' : 'false'}"
              >${escapeHtml(opt.shortLabel)}</button>
            `
          ).join('')}
        </div>
      </div>
    `
    : '';

  return `
    ${toolbarHtml}
    <div class="glasses-stage ${sceneClass} ${compact ? 'is-compact' : ''}">
      <div class="glasses-stage-badge" aria-hidden="true">
        ${LUCIDE_SVGS.glasses}
        <span>${sceneLabel}</span>
      </div>
      ${renderHudPreviewCard(item, mode)}
      <div class="glasses-stage-caption">当前预览：${escapeHtml(modeMeta.shortLabel)}</div>
    </div>
  `;
}

// ---------- Persistence & Backend ----------
function saveLocalDraft() {
  if (appState.step !== 'trial') return;
  try {
    localStorage.setItem(
      DRAFT_STORAGE_KEY,
      JSON.stringify({
        survey_version: SURVEY_VERSION,
        recordId: appState.recordId,
        participantId: appState.participantId,
        collectionBatch: appState.collectionBatch,
        runMode: appState.runMode,
        respondentNote: appState.respondentNote,
        startedAt: appState.startedAt,
        stateOrder: appState.stateOrder,
        shuffleSeed: appState.shuffleSeed,
        trialQueue: appState.trialQueue,
        currentIndex: appState.currentIndex,
        answers: appState.answers
      })
    );
  } catch {
    // 忽略隐私模式存储受限
  }
}

function loadLocalDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (data && data.survey_version === SURVEY_VERSION && Array.isArray(data.trialQueue) && data.trialQueue.length === SURVEY_ITEMS.length) {
      return data;
    }
    return null;
  } catch {
    return null;
  }
}

function clearLocalDraft() {
  try {
    localStorage.removeItem(DRAFT_STORAGE_KEY);
  } catch {
    // ignore
  }
}

async function fetchBackendState() {
  try {
    const res = await fetch('/api/responses', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    if (data && data.ok) {
      appState.backendRecords = Array.isArray(data.records) ? data.records : [];
      if (data.nextSlot) {
        appState.nextSlot = data.nextSlot;
        if (!presetPid && appState.step === 'welcome') {
          appState.participantId = data.nextSlot.participantId || 'P01';
        }
      }
    }
  } catch {
    // 纯静态打开时静默降级
  }
}

function buildSubmissionPayload(status = 'completed') {
  const nowIso = new Date().toISOString();
  const startedMs = appState.startedAt ? Date.parse(appState.startedAt) : Date.now();
  const durationSec = Math.max(1, Math.round((Date.now() - startedMs) / 1000));

  const trials = appState.trialQueue.map((itemId, idx) => {
    const item = ITEM_BY_ID.get(itemId);
    const st = STATES[item.state_code];
    const ans = appState.answers[itemId] || {};
    const q1 = ans.q1 || '';
    const q2 = q1 === 'none' ? 'skipped' : (ans.q2 || '');
    const q3 = ans.q3 || '';
    return {
      trial_order: idx + 1,
      block_index: Math.floor(idx / 3) + 1,
      state_code: item.state_code,
      state_label: st.label,
      motion_type: st.motion_type,
      load_level: st.load_level,
      value_tier: item.value_tier,
      value_label: item.value_label,
      item_id: item.id,
      orig_id: item.orig_id,
      app_label: item.app_label,
      q1_first_display: q1,
      q1_label: optionLabelOf(Q1_OPTIONS, q1),
      q2_exit_mode: q2,
      q2_label: q2 === 'skipped' ? '跳过（不主动显示）' : optionLabelOf(Q2_OPTIONS, q2),
      q3_retention: q3,
      q3_label: optionLabelOf(Q3_OPTIONS, q3),
      preview_switches: ans.preview_switches || 0,
      response_time_ms: ans.response_time_ms ?? '',
      presented_at: ans.presented_at || '',
      answered_at: ans.answered_at || ''
    };
  });

  return {
    id: appState.recordId,
    survey_version: SURVEY_VERSION,
    participant_id: appState.participantId,
    collection_batch: appState.collectionBatch,
    respondent_note: appState.respondentNote,
    run_mode: appState.runMode,
    status,
    state_order: appState.stateOrder,
    shuffle_seed: appState.shuffleSeed,
    started_at: appState.startedAt,
    submitted_at: status === 'completed' ? nowIso : '',
    duration_sec: durationSec,
    trials,
    post_feedback: appState.postFeedback
  };
}

async function persistToServer(payload) {
  try {
    const res = await fetch('/api/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || '提交失败');
    appState.serverSaved = true;
    appState.saveError = '';
    await fetchBackendState();
    return true;
  } catch (err) {
    appState.serverSaved = false;
    appState.saveError = err?.message || '无法连接存储接口';
    return false;
  }
}

function updateTopbarPill() {
  const pill = document.getElementById('topbar-participant-pill');
  if (!pill) return;
  if (appState.step === 'trial' || appState.step === 'guide' || appState.step === 'done') {
    pill.hidden = false;
    pill.textContent = `${appState.participantId}${appState.runMode === 'test' ? ' · 测试' : ''}`;
  } else {
    pill.hidden = true;
  }
}

function renderOnboardingStepper(activeIdx) {
  const steps = ['确认编号与批次', '了解三种首显形态', '完成 12 条通知评估'];
  return `
    <nav class="onboarding-stepper" aria-label="问卷进度步骤">
      ${steps
        .map((label, i) => {
          const cls = i < activeIdx ? 'is-done' : i === activeIdx ? 'is-active' : '';
          const sep = i < steps.length - 1 ? '<span class="stepper-sep" aria-hidden="true"></span>' : '';
          return `
            <span class="stepper-item ${cls}" ${i === activeIdx ? 'aria-current="step"' : ''}>
              <span class="stepper-badge">${i < activeIdx ? '✓' : i + 1}</span>
              <span>${label}</span>
            </span>${sep}
          `;
        })
        .join('')}
    </nav>
  `;
}

// ---------- Step 1: Welcome ----------
function renderWelcomeStep(root) {
  const draft = loadLocalDraft();
  const completedFormalPids = new Set(
    appState.backendRecords
      .filter((r) => (r.run_mode || 'formal') === 'formal' && r.status === 'completed')
      .map((r) => String(r.participant_id || '').toUpperCase())
  );

  const slots = Array.from({ length: 10 }, (_, i) => `P${String(i + 1).padStart(2, '0')}`);

  root.innerHTML = `
    <div class="survey-narrow stack-md">
      ${
        draft
          ? `
        <div class="resume-banner">
          <div>
            <strong>检测到未完成的本地填答草稿</strong>
            <div class="muted">编号 ${escapeHtml(draft.participantId)} · 已作答 ${Object.keys(draft.answers || {}).length} / ${SURVEY_ITEMS.length} 题</div>
          </div>
          <div style="display:flex;gap:8px;">
            <button type="button" class="ghost-btn" id="btn-discard-draft">清除草稿</button>
            <button type="button" class="primary-btn" id="btn-resume-draft">继续填写</button>
          </div>
        </div>
      `
          : ''
      }

      <div class="surface surface-pad-lg stack-lg">
        ${renderOnboardingStepper(0)}

        <div>
          <div class="eyebrow">A6 智能眼镜通知呈现与留存偏好研究</div>
          <h1 class="page-title" tabindex="-1">实机体验后的通知呈现方式评估</h1>
          <p class="lead">
            感谢你参加智能眼镜实验。本问卷包含 <strong>12 条</strong> 你在四类真实任务状态（静坐高负荷、静坐低负荷、行走低负荷、行走高负荷）中遇到过的代表性通知，每条需完成 <strong>3 道单选题</strong>，全程约 <strong>5—6 分钟</strong>。
          </p>
        </div>

        <form id="welcome-form" class="stack-md" novalidate>
          ${
            !isSurveyOnlyMode
              ? `
            <div>
              <span class="field-label">快捷选择被试编号（P01—P10，绿点表示已完成正式填答）</span>
              <div class="slot-grid">
                ${slots
                  .map((pid) => {
                    const done = completedFormalPids.has(pid);
                    const seq = resolveStateOrder(pid).join('→');
                    const selected = appState.participantId.toUpperCase() === pid;
                    return `
                      <button type="button" class="slot-btn ${selected ? 'is-selected' : ''}" data-slot-pid="${pid}">
                        <div class="slot-id">
                          <span>${pid}</span>
                          <span class="slot-dot ${done ? 'is-done' : ''}" title="${done ? '已完成' : '未完成'}"></span>
                        </div>
                        <div class="slot-seq">${seq}</div>
                      </button>
                    `;
                  })
                  .join('')}
              </div>
            </div>
          `
              : ''
          }

          <div class="field-row">
            <div>
              <label class="field-label" for="input-pid">被试编号 <span aria-hidden="true">*</span></label>
              <input
                type="text"
                id="input-pid"
                name="participant_id"
                class="text-input"
                value="${escapeHtml(appState.participantId)}"
                placeholder="例如 P01"
                required
                autocorrect="off"
                autocapitalize="characters"
                spellcheck="false"
                enterkeyhint="next"
              />
            </div>

            <div>
              <label class="field-label" for="select-batch">填答批次</label>
              <select id="select-batch" name="collection_batch" class="select-input">
                ${COLLECTION_BATCHES.map(
                  (b) => `<option value="${b.key}" ${appState.collectionBatch === b.key ? 'selected' : ''}>${escapeHtml(b.label)}</option>`
                ).join('')}
              </select>
            </div>
          </div>

          <div>
            <label class="field-label" for="input-note">备注（选填，例如姓名缩写或回访说明）</label>
            <input
              type="text"
              id="input-note"
              name="respondent_note"
              class="text-input"
              value="${escapeHtml(appState.respondentNote)}"
              placeholder="选填，不影响匿名编号统计"
              enterkeyhint="done"
            />
          </div>

          <div class="premise-callout">
            <strong>填答前提：</strong>请结合你实际佩戴雷鸟光学透视智能眼镜时的视野感受作答。以下 12 条通知均假设<strong>系统已经决定在合适时机向你传递</strong>，请你专注评估最希望眼镜采用的<strong>首显信息量、退出方式与留存入口</strong>。
          </div>

          <div class="row-between" style="padding-top:4px;">
            <span class="muted">提交后数据自动保存，刷新页面也会保留本地草稿。</span>
            <button type="submit" class="primary-btn" enterkeyhint="next">下一步：查看首显形态示例</button>
          </div>
        </form>
      </div>
    </div>
  `;

  root.querySelectorAll('[data-slot-pid]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.participantId = btn.dataset.slotPid;
      const input = document.getElementById('input-pid');
      if (input) input.value = appState.participantId;
      root.querySelectorAll('[data-slot-pid]').forEach((b) =>
        b.classList.toggle('is-selected', b.dataset.slotPid === appState.participantId)
      );
    });
  });

  const discardBtn = document.getElementById('btn-discard-draft');
  if (discardBtn) {
    discardBtn.addEventListener('click', () => {
      clearLocalDraft();
      renderSurvey();
      showToast('已清除本地草稿');
    });
  }

  const resumeBtn = document.getElementById('btn-resume-draft');
  if (resumeBtn && draft) {
    resumeBtn.addEventListener('click', () => {
      appState.recordId = draft.recordId;
      appState.participantId = draft.participantId;
      appState.collectionBatch = draft.collectionBatch || 'immediate_after_a5';
      appState.runMode = draft.runMode || 'formal';
      appState.respondentNote = draft.respondentNote || '';
      appState.startedAt = draft.startedAt;
      appState.stateOrder = draft.stateOrder;
      appState.shuffleSeed = draft.shuffleSeed;
      appState.trialQueue = draft.trialQueue;
      appState.currentIndex = Math.min(draft.currentIndex || 0, SURVEY_ITEMS.length - 1);
      appState.answers = draft.answers || {};
      appState.step = 'trial';
      appState.trialPresentedAt = Date.now();
      const curItem = appState.trialQueue[appState.currentIndex];
      appState.currentPreviewMode = appState.answers[curItem]?.q1 || 'full';
      renderSurvey();
    });
  }

  const form = document.getElementById('welcome-form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const pidInput = document.getElementById('input-pid');
    const batchSel = document.getElementById('select-batch');
    const noteInput = document.getElementById('input-note');
    const pid = (pidInput.value || '').trim().toUpperCase();
    if (!pid) {
      pidInput.focus();
      showToast('请先填写被试编号（例如 P01）');
      return;
    }
    appState.participantId = pid;
    appState.collectionBatch = batchSel.value;
    appState.runMode = batchSel.value === 'pilot_debug' ? 'test' : 'formal';
    appState.respondentNote = (noteInput.value || '').trim();
    appState.step = 'guide';
    appState.guidePreviewMode = 'full';
    renderSurvey();
  });
}

// ---------- Step 2: Guide & Interactive 4-Mode Demo ----------
function renderGuideStep(root) {
  const demoItem = ITEM_BY_ID.get('A6-SL-M'); // 飞猪出票最能直观演示三档差异
  root.innerHTML = `
    <div class="survey-guide-wrap stack-md">
      <div class="surface surface-pad-lg stack-lg">
        ${renderOnboardingStepper(1)}

        <div>
          <div class="eyebrow">作答前说明</div>
          <h1 class="page-title" tabindex="-1">先体验智能眼镜的 4 种首显形态</h1>
          <p class="lead">
            每条通知在作答时，左侧都会提供与下方一致的镜片实景预览。你可以点击下方切换按钮，提前感受“仅显示图标、核心摘要、完整信息、不主动显示”在眼镜视野中的占用差异。
          </p>
        </div>

        <div class="surface" style="overflow:hidden;">
          ${renderGlassesStageHtml(demoItem, appState.guidePreviewMode, {
            showToolbar: true,
            toolbarPrefix: 'guide'
          })}
          <div class="text-diff-strip">
            <div class="diff-row"><span class="diff-tag">仅图标</span><span>${escapeHtml(demoItem.app_label)} · ${escapeHtml(demoItem.icon_badge_text)}（不展示正文，需要时再手动展开）</span></div>
            <div class="diff-row"><span class="diff-tag">核心摘要</span><span>${escapeHtml(demoItem.summary_title)} — ${escapeHtml(demoItem.summary_body)}（仅 1—2 行要点，其余细节按需展开）</span></div>
            <div class="diff-row"><span class="diff-tag">完整信息</span><span>${escapeHtml(demoItem.full_title)} — ${escapeHtml(demoItem.full_body)}（一次看全，无需二次展开）</span></div>
          </div>
        </div>

        <div class="premise-callout">
          <strong>关于“退出视野”与“已读状态”的统一前提：</strong><br />
          1. 无论你选择“自动退出”还是“主动关闭”，系统都<strong>不会</strong>把原消息自动标记为已读，请放心按真实偏好选择。<br />
          2. 如果第 1 题选择了“不在眼镜端主动显示”，第 2 题（退出视野方式）会自动跳过，但第 3 题（保留查看入口）仍需作答。
        </div>

        <div class="row-between">
          <button type="button" class="ghost-btn" id="btn-guide-back">返回修改编号</button>
          <button type="button" class="primary-btn" id="btn-start-trials">我已了解，开始 12 条通知评估</button>
        </div>
      </div>
    </div>
  `;

  root.querySelectorAll('[data-guide-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.guidePreviewMode = btn.dataset.guideMode;
      renderGuideStep(root);
    });
  });

  document.getElementById('btn-guide-back').addEventListener('click', () => {
    appState.step = 'welcome';
    renderSurvey();
  });

  document.getElementById('btn-start-trials').addEventListener('click', () => {
    const plan = buildTrialQueue(appState.participantId);
    appState.recordId = `A6-${appState.participantId}-${Date.now().toString(36).toUpperCase()}`;
    appState.startedAt = new Date().toISOString();
    appState.stateOrder = plan.stateOrder;
    appState.shuffleSeed = plan.shuffleSeed;
    appState.trialQueue = plan.queue;
    appState.currentIndex = 0;
    appState.answers = {};
    appState.postFeedback = '';
    appState.serverSaved = false;
    appState.saveError = '';
    appState.step = 'trial';
    appState.trialPresentedAt = Date.now();
    appState.currentPreviewMode = 'full';
    saveLocalDraft();
    renderSurvey();
  });
}

// ---------- Step 3: 12 Trials ----------
function renderTrialStep(root, validationErrors = {}) {
  const total = appState.trialQueue.length;
  const idx = appState.currentIndex;
  const itemId = appState.trialQueue[idx];
  const item = ITEM_BY_ID.get(itemId);
  const st = STATES[item.state_code];
  const ans = appState.answers[itemId] || { q1: '', q2: '', q3: '', preview_switches: 0 };
  const isQ2Skipped = ans.q1 === 'none';
  const blockNum = Math.floor(idx / 3) + 1;
  const inBlockNum = (idx % 3) + 1;
  const pct = Math.round(((idx + 1) / total) * 100);

  root.innerHTML = `
    <div class="survey-wide">
      <div class="trial-header">
        <div>
          <div class="eyebrow">第 ${blockNum} / 4 类情境 · 本情境第 ${inBlockNum} / 3 条</div>
          <h1 class="section-title" tabindex="-1" style="margin-top:2px;">
            当前情境：${escapeHtml(st.label)}（${escapeHtml(st.shortLabel)}）
          </h1>
        </div>
        <div style="display:flex;align-items:center;gap:12px;">
          <span class="muted" style="font-family:var(--font-mono);font-weight:600;">总进度 ${idx + 1} / ${total}</span>
        </div>
      </div>

      <div class="progress-track" role="progressbar" aria-valuemin="1" aria-valuemax="${total}" aria-valuenow="${idx + 1}" aria-label="作答进度">
        <div class="progress-fill" style="width:${pct}%;"></div>
      </div>

      <div class="trial-grid">
        <!-- 左侧：情境描述 + 雷鸟眼镜四态交互预览 -->
        <div class="surface" style="overflow:hidden;">
          <div class="context-block">
            <div class="context-head-row">
              <span class="state-badge ${st.motion_type === 'static' ? 'is-static' : 'is-dynamic'}">
                ${escapeHtml(st.label)} · ${escapeHtml(st.shortLabel)}
              </span>
              <span class="muted">来源应用：${escapeHtml(item.app_label)}</span>
            </div>
            <div class="task-callout">
              <strong>当前正在进行的任务：</strong>${escapeHtml(st.task_desc)}
            </div>
            <p class="context-text">
              <strong>消息情境：</strong>${escapeHtml(item.micro_context)}
            </p>
          </div>

          ${renderGlassesStageHtml(item, appState.currentPreviewMode, {
            showToolbar: true,
            toolbarPrefix: 'trial'
          })}

          <div class="text-diff-strip">
            <div class="diff-row"><span class="diff-tag">仅图标</span><span>${escapeHtml(item.app_label)} · ${escapeHtml(item.icon_badge_text)}</span></div>
            <div class="diff-row"><span class="diff-tag">核心摘要</span><span>${escapeHtml(item.summary_title)}｜${escapeHtml(item.summary_body)}</span></div>
            <div class="diff-row"><span class="diff-tag">完整信息</span><span>${escapeHtml(item.full_title)}｜${escapeHtml(item.full_body)}</span></div>
          </div>
        </div>

        <!-- 右侧：语义化单选表单 Q1 -> Q2 -> Q3 -->
        <form id="trial-form" class="surface" novalidate>
          <fieldset class="question-fieldset ${validationErrors.q1 ? 'is-error' : ''}" id="fs-q1">
            <legend class="question-legend">
              <span class="q-index">Q1 · 首显信息完整度</span>
              <div class="q-title">如果再次在上述情境下收到这条通知，你希望眼镜首次呈现多少信息？</div>
              <div class="q-helper">点选下方任意选项，左侧眼镜视野会同步切换为对应首显效果。</div>
            </legend>
            <div class="radio-card-list">
              ${Q1_OPTIONS.map((opt) => {
                const inputId = `q1-${opt.key}`;
                return `
                  <div class="radio-card-wrap">
                    <input
                      class="visually-hidden"
                      type="radio"
                      id="${inputId}"
                      name="q1"
                      value="${opt.key}"
                      ${ans.q1 === opt.key ? 'checked' : ''}
                      required
                    />
                    <label class="radio-card-label" for="${inputId}">
                      <span class="radio-code">${opt.code}</span>
                      <span class="radio-text-col">
                        <span class="radio-main">${escapeHtml(opt.label)}</span>
                        <div class="radio-desc">${escapeHtml(opt.desc)}</div>
                      </span>
                    </label>
                  </div>
                `;
              }).join('')}
            </div>
            ${validationErrors.q1 ? `<p class="q-error-msg" role="alert">${escapeHtml(validationErrors.q1)}</p>` : ''}
          </fieldset>

          <fieldset class="question-fieldset ${isQ2Skipped ? 'is-skipped' : ''} ${validationErrors.q2 ? 'is-error' : ''}" id="fs-q2">
            <legend class="question-legend">
              <span class="q-index">Q2 · 视野退出方式</span>
              <div class="q-title">如果这条通知在眼镜端显示，你希望它如何退出视野？</div>
              <div class="q-helper">前提：自动退出或手动关闭均不会将原消息自动标记为已读。</div>
            </legend>
            ${
              isQ2Skipped
                ? `<div class="skip-note">你已在 Q1 选择“不在眼镜端主动显示”，本题自动跳过，请直接作答 Q3。</div>`
                : `
              <div class="radio-card-list">
                ${Q2_OPTIONS.map((opt) => {
                  const inputId = `q2-${opt.key}`;
                  return `
                    <div class="radio-card-wrap">
                      <input
                        class="visually-hidden"
                        type="radio"
                        id="${inputId}"
                        name="q2"
                        value="${opt.key}"
                        ${ans.q2 === opt.key ? 'checked' : ''}
                        required
                      />
                      <label class="radio-card-label" for="${inputId}">
                        <span class="radio-code">${opt.code}</span>
                        <span class="radio-text-col">
                          <span class="radio-main">${escapeHtml(opt.label)}</span>
                          <div class="radio-desc">${escapeHtml(opt.desc)}</div>
                        </span>
                      </label>
                    </div>
                  `;
                }).join('')}
              </div>
              ${validationErrors.q2 ? `<p class="q-error-msg" role="alert">${escapeHtml(validationErrors.q2)}</p>` : ''}
            `
            }
          </fieldset>

          <fieldset class="question-fieldset ${validationErrors.q3 ? 'is-error' : ''}" id="fs-q3">
            <legend class="question-legend">
              <span class="q-index">Q3 · 退出后的查看入口</span>
              <div class="q-title">通知退出视野（或未主动显示）后，你希望在哪里保留查看入口？</div>
              <div class="q-helper">无论 Q1 是否在眼镜端显示，本题均须作答。</div>
            </legend>
            <div class="radio-card-list">
              ${Q3_OPTIONS.map((opt) => {
                const inputId = `q3-${opt.key}`;
                return `
                  <div class="radio-card-wrap">
                    <input
                      class="visually-hidden"
                      type="radio"
                      id="${inputId}"
                      name="q3"
                      value="${opt.key}"
                      ${ans.q3 === opt.key ? 'checked' : ''}
                      required
                    />
                    <label class="radio-card-label" for="${inputId}">
                      <span class="radio-code">${opt.code}</span>
                      <span class="radio-text-col">
                        <span class="radio-main">${escapeHtml(opt.label)}</span>
                        <div class="radio-desc">${escapeHtml(opt.desc)}</div>
                      </span>
                    </label>
                  </div>
                `;
              }).join('')}
            </div>
            ${validationErrors.q3 ? `<p class="q-error-msg" role="alert">${escapeHtml(validationErrors.q3)}</p>` : ''}
          </fieldset>

          <div class="trial-footer">
            <button type="button" class="ghost-btn" id="btn-prev-trial" ${idx === 0 ? 'disabled' : ''}>
              上一条
            </button>
            <button type="submit" class="primary-btn" id="btn-next-trial">
              ${idx === total - 1 ? '提交全部 12 条评估' : '下一条通知'}
            </button>
          </div>
        </form>
      </div>
    </div>
  `;

  function ensureAns() {
    if (!appState.answers[itemId]) {
      appState.answers[itemId] = {
        q1: '',
        q2: '',
        q3: '',
        preview_switches: 0,
        presented_at: new Date(appState.trialPresentedAt || Date.now()).toISOString(),
        answered_at: '',
        response_time_ms: ''
      };
    }
    return appState.answers[itemId];
  }

  // 左侧眼镜视野预览切换（仅更新预览，记录切换次数）
  root.querySelectorAll('[data-trial-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextMode = btn.dataset.trialMode;
      if (nextMode !== appState.currentPreviewMode) {
        const cur = ensureAns();
        cur.preview_switches = (cur.preview_switches || 0) + 1;
        appState.currentPreviewMode = nextMode;
        saveLocalDraft();
        renderTrialStep(root, validationErrors);
      }
    });
  });

  // 右侧表单变更联动
  const form = document.getElementById('trial-form');
  form.querySelectorAll('input[name="q1"]').forEach((inp) => {
    inp.addEventListener('change', () => {
      const cur = ensureAns();
      cur.q1 = inp.value;
      if (cur.q1 === 'none') cur.q2 = '';
      appState.currentPreviewMode = cur.q1;
      saveLocalDraft();
      renderTrialStep(root, { ...validationErrors, q1: undefined, q2: cur.q1 === 'none' ? undefined : validationErrors.q2 });
    });
  });

  form.querySelectorAll('input[name="q2"]').forEach((inp) => {
    inp.addEventListener('change', () => {
      const cur = ensureAns();
      cur.q2 = inp.value;
      saveLocalDraft();
      if (validationErrors.q2) {
        renderTrialStep(root, { ...validationErrors, q2: undefined });
      }
    });
  });

  form.querySelectorAll('input[name="q3"]').forEach((inp) => {
    inp.addEventListener('change', () => {
      const cur = ensureAns();
      cur.q3 = inp.value;
      saveLocalDraft();
      if (validationErrors.q3) {
        renderTrialStep(root, { ...validationErrors, q3: undefined });
      }
    });
  });

  document.getElementById('btn-prev-trial').addEventListener('click', () => {
    if (appState.currentIndex > 0) {
      appState.currentIndex -= 1;
      const prevId = appState.trialQueue[appState.currentIndex];
      appState.currentPreviewMode = appState.answers[prevId]?.q1 || 'full';
      appState.trialPresentedAt = Date.now();
      saveLocalDraft();
      renderTrialStep(root);
      scrollAndFocusHeading(root);
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const cur = ensureAns();
    const errors = {};
    if (!cur.q1) errors.q1 = '请选择首显信息完整度（Q1）';
    if (cur.q1 && cur.q1 !== 'none' && !cur.q2) errors.q2 = '请选择通知退出视野的方式（Q2）';
    if (!cur.q3) errors.q3 = '请选择通知退出后的查看入口位置（Q3）';

    if (Object.keys(errors).length > 0) {
      renderTrialStep(root, errors);
      const firstKey = errors.q1 ? 'q1' : errors.q2 ? 'q2' : 'q3';
      const firstInput = root.querySelector(`input[name="${firstKey}"]`);
      if (firstInput) firstInput.focus();
      showToast('请完成当前页面的必选题目');
      return;
    }

    const now = Date.now();
    cur.answered_at = new Date(now).toISOString();
    if (!cur.response_time_ms) {
      cur.response_time_ms = Math.max(200, now - (appState.trialPresentedAt || now));
    }
    saveLocalDraft();

    if (idx < total - 1) {
      appState.currentIndex += 1;
      const nextId = appState.trialQueue[appState.currentIndex];
      appState.currentPreviewMode = appState.answers[nextId]?.q1 || 'full';
      appState.trialPresentedAt = Date.now();
      saveLocalDraft();
      renderTrialStep(root);
      scrollAndFocusHeading(root);
    } else {
      const submitBtn = document.getElementById('btn-next-trial');
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = '正在保存提交…';
      }
      const payload = buildSubmissionPayload('completed');
      const ok = await persistToServer(payload);
      clearLocalDraft();
      appState.step = 'done';
      renderSurvey();
      showToast(ok ? '评估已保存至服务器' : '本地离线模式：请点击页面按钮下载 JSON 备份');
    }
  });
}

// ---------- Step 4: Done ----------
function renderDoneStep(root) {
  const payload = buildSubmissionPayload('completed');
  const rowsHtml = payload.trials
    .map(
      (t) => `
      <tr>
        <td>${escapeHtml(t.state_label)}</td>
        <td>${escapeHtml(t.app_label)}</td>
        <td>${escapeHtml(shortLabelOf(Q1_OPTIONS, t.q1_first_display))}</td>
        <td>${t.q2_exit_mode === 'skipped' ? '<span class="muted">跳过</span>' : escapeHtml(shortLabelOf(Q2_OPTIONS, t.q2_exit_mode))}</td>
        <td>${escapeHtml(shortLabelOf(Q3_OPTIONS, t.q3_retention))}</td>
      </tr>
    `
    )
    .join('');

  root.innerHTML = `
    <div class="survey-narrow stack-md">
      <div class="surface surface-pad-lg stack-lg">
        ${renderOnboardingStepper(3)}

        <div style="display:flex;align-items:flex-start;gap:14px;">
          <span style="width:40px;height:40px;border-radius:12px;background:var(--green-tint);color:var(--green);display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;">
            ${LUCIDE_SVGS.checkCircle}
          </span>
          <div>
            <h1 class="page-title" tabindex="-1" style="margin-top:0;">全部 12 条通知评估已完成</h1>
            <p class="lead">
              编号 <strong>${escapeHtml(appState.participantId)}</strong> · 用时约 <strong>${payload.duration_sec} 秒</strong> ·
              ${
                appState.serverSaved
                  ? '<span style="color:var(--green);font-weight:600;">数据已成功保存至服务端</span>'
                  : `<span style="color:var(--amber);font-weight:600;">未检测到服务端存储（${escapeHtml(appState.saveError || '离线模式')}），请点击下方按钮下载本地备份</span>`
              }
            </p>
          </div>
        </div>

        <form id="feedback-form" class="stack-sm">
          <label class="field-label" for="post-feedback-input">补充说明或访谈速记（选填）</label>
          <textarea
            id="post-feedback-input"
            class="textarea-input"
            placeholder="例如：什么情况下只看摘要不够、哪些通知自动退出会让你担心遗漏、静坐与行走时的变化原因……"
          >${escapeHtml(appState.postFeedback)}</textarea>
          <div class="row-between">
            <span class="muted">接下来主试将结合下方作答摘要与你进行约 5 分钟简短访谈。</span>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" class="ghost-btn" id="btn-download-self-json">下载本份 JSON 备份</button>
              <button type="submit" class="primary-btn" id="btn-save-feedback">保存补充说明</button>
            </div>
          </div>
        </form>

        <div class="surface" style="overflow:hidden;">
          <div class="surface-pad" style="padding:14px 18px;border-bottom:1px solid var(--border-hairline);">
            <h2 class="section-title" style="font-size:15px;">本次 12 条作答速览（方便对照访谈追问）</h2>
          </div>
          <div class="data-table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>情境状态</th>
                  <th>来源应用</th>
                  <th>Q1 首显方式</th>
                  <th>Q2 退出方式</th>
                  <th>Q3 留存入口</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        </div>

        ${
          !isSurveyOnlyMode
            ? `
          <div class="surface surface-pad" style="background:var(--bg-subtle);">
            <div class="eyebrow">主试 5 分钟访谈追问参考</div>
            <ol class="interview-list">
              ${INTERVIEW_PROMPTS.map((q) => `<li>${escapeHtml(q)}</li>`).join('')}
            </ol>
            <div style="margin-top:16px;display:flex;gap:10px;flex-wrap:wrap;">
              <button type="button" class="ghost-btn" id="btn-next-participant">录入下一位被试</button>
              <button type="button" class="primary-btn" id="btn-goto-analytics">查看汇总偏好统计</button>
            </div>
          </div>
        `
            : ''
        }
      </div>
    </div>
  `;

  document.getElementById('btn-download-self-json').addEventListener('click', () => {
    const latest = buildSubmissionPayload('completed');
    const blob = new Blob([JSON.stringify(latest, null, 2)], { type: 'application/json;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${latest.id}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  });

  document.getElementById('feedback-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    appState.postFeedback = (document.getElementById('post-feedback-input').value || '').trim();
    const ok = await persistToServer(buildSubmissionPayload('completed'));
    showToast(ok ? '补充说明已同步保存' : '当前为离线模式，已更新至待下载 JSON');
  });

  const nextBtn = document.getElementById('btn-next-participant');
  if (nextBtn) {
    nextBtn.addEventListener('click', async () => {
      await fetchBackendState();
      appState.participantId = appState.nextSlot.participantId || 'P01';
      appState.respondentNote = '';
      appState.postFeedback = '';
      appState.step = 'welcome';
      renderSurvey();
    });
  }

  const gotoBtn = document.getElementById('btn-goto-analytics');
  if (gotoBtn) {
    gotoBtn.addEventListener('click', () => switchView('analytics'));
  }
}

// ---------- Main Survey Router ----------
function renderSurvey() {
  updateTopbarPill();
  const root = document.getElementById('survey-root');
  if (!root) return;
  if (appState.step === 'welcome') renderWelcomeStep(root);
  else if (appState.step === 'guide') renderGuideStep(root);
  else if (appState.step === 'trial') renderTrialStep(root);
  else renderDoneStep(root);
  scrollAndFocusHeading(root);
}

// ---------- Researcher View 1: 12-Item Library & 4-Mode Preview ----------
function renderLibrary() {
  const root = document.getElementById('library-root');
  if (!root) return;

  const filtered = SURVEY_ITEMS.filter((it) => {
    if (appState.libraryFilterState !== 'ALL' && it.state_code !== appState.libraryFilterState) return false;
    if (appState.libraryFilterTier !== 'ALL' && it.value_tier !== appState.libraryFilterTier) return false;
    return true;
  });

  root.innerHTML = `
    <div class="stack-md">
      <div class="surface surface-pad stack-md">
        <div class="row-between">
          <div>
            <div class="eyebrow">研究材料底表 · 4 状态 × 3 价值 = 12 条</div>
            <h1 class="page-title" style="font-size:21px;">刺激材料与镜片四态预览库</h1>
          </div>
          <span class="muted">展示 ${filtered.length} / ${SURVEY_ITEMS.length} 条</span>
        </div>

        <div class="filter-row" role="group" aria-label="按用户状态筛选">
          <span class="muted">用户状态：</span>
          ${['ALL', 'SH', 'SL', 'ML', 'MH']
            .map((code) => {
              const label = code === 'ALL' ? '全部状态' : `${STATES[code].label} (${code})`;
              return `<button type="button" class="chip ${appState.libraryFilterState === code ? 'is-active' : ''}" data-lib-state="${code}">${label}</button>`;
            })
            .join('')}
        </div>

        <div class="filter-row" role="group" aria-label="按信息价值筛选">
          <span class="muted">信息价值：</span>
          ${[
            ['ALL', '全部价值'],
            ['high', '高价值'],
            ['mid', '中价值'],
            ['low', '低价值']
          ]
            .map(
              ([tier, label]) =>
                `<button type="button" class="chip ${appState.libraryFilterTier === tier ? 'is-active' : ''}" data-lib-tier="${tier}">${label}</button>`
            )
            .join('')}
        </div>
      </div>

      <div class="library-grid">
        ${filtered
          .map((item) => {
            const st = STATES[item.state_code];
            const mode = appState.libraryPreviewModes[item.id] || 'full';
            const tierCls = item.value_tier === 'high' ? 'is-high' : item.value_tier === 'mid' ? 'is-mid' : 'is-low';
            return `
              <div class="surface" style="overflow:hidden;display:flex;flex-direction:column;">
                <div class="context-block" style="padding:16px 18px;">
                  <div class="row-between">
                    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                      <span class="state-badge ${st.motion_type === 'static' ? 'is-static' : 'is-dynamic'}">${escapeHtml(st.label)}</span>
                      <span class="tier-pill ${tierCls}">${escapeHtml(item.value_label)}</span>
                    </div>
                    <span class="muted" style="font-family:var(--font-mono);">${escapeHtml(item.id)} · 原 ${escapeHtml(item.orig_id)}</span>
                  </div>
                  <p class="context-text" style="font-size:13.5px;margin-top:8px;">${escapeHtml(item.micro_context)}</p>
                </div>
                ${renderGlassesStageHtml(item, mode, {
                  compact: true,
                  showToolbar: true,
                  toolbarPrefix: `lib-${item.id}`
                })}
              </div>
            `;
          })
          .join('')}
      </div>

      <div class="surface surface-pad">
        <div class="eyebrow">配套 5 分钟半结构化访谈提纲</div>
        <ol class="interview-list">
          ${INTERVIEW_PROMPTS.map((q) => `<li>${escapeHtml(q)}</li>`).join('')}
        </ol>
      </div>
    </div>
  `;

  root.querySelectorAll('[data-lib-state]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.libraryFilterState = btn.dataset.libState;
      renderLibrary();
    });
  });

  root.querySelectorAll('[data-lib-tier]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.libraryFilterTier = btn.dataset.libTier;
      renderLibrary();
    });
  });

  filtered.forEach((item) => {
    const attr = `data-lib-${item.id}-mode`;
    root.querySelectorAll(`[${attr}]`).forEach((btn) => {
      btn.addEventListener('click', () => {
        appState.libraryPreviewModes[item.id] = btn.getAttribute(attr);
        renderLibrary();
      });
    });
  });
}

// ---------- Researcher View 2: Analytics & Export ----------
function formatDistCells(trials, field, options) {
  const n = trials.length;
  if (!n) return '<span class="muted">暂无数据</span>';
  return `
    <div class="bar-cell">
      ${options
        .map((opt) => {
          const cnt = trials.filter((t) => t[field] === opt.key).length;
          const pct = Math.round((cnt / n) * 100);
          return `
            <div class="bar-line">
              <span style="min-width:74px;color:var(--ink-secondary);">${escapeHtml(opt.shortLabel)}</span>
              <span class="bar-track"><span class="bar-fill" style="width:${pct}%;"></span></span>
              <span style="font-family:var(--font-mono);min-width:54px;text-align:right;">${cnt}/${n} (${pct}%)</span>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

function renderAnalytics() {
  const root = document.getElementById('analytics-root');
  if (!root) return;

  const allRecords = appState.backendRecords || [];
  const formalCompleted = allRecords.filter((r) => (r.run_mode || 'formal') === 'formal' && r.status === 'completed');
  const formalTrials = formalCompleted.flatMap((r) => (Array.isArray(r.trials) ? r.trials : []));
  const immediateCnt = formalCompleted.filter((r) => r.collection_batch === 'immediate_after_a5').length;
  const retroCnt = formalCompleted.filter((r) => r.collection_batch === 'retrospective_p01_p05').length;
  const avgSec = formalCompleted.length
    ? Math.round(formalCompleted.reduce((acc, r) => acc + (Number(r.duration_sec) || 0), 0) / formalCompleted.length)
    : 0;

  const tiers = [
    ['high', '高价值通知'],
    ['mid', '中价值通知'],
    ['low', '低价值通知']
  ];

  const tierRowsHtml = tiers
    .map(([tierKey, tierName]) => {
      const sub = formalTrials.filter((t) => t.value_tier === tierKey);
      const q2Sub = sub.filter((t) => t.q1_first_display !== 'none');
      return `
        <tr>
          <td><strong>${tierName}</strong><div class="muted">试次数 n = ${sub.length}</div></td>
          <td>${formatDistCells(sub, 'q1_first_display', Q1_OPTIONS)}</td>
          <td>${formatDistCells(q2Sub, 'q2_exit_mode', Q2_OPTIONS)}</td>
          <td>${formatDistCells(sub, 'q3_retention', Q3_OPTIONS)}</td>
        </tr>
      `;
    })
    .join('');

  const stateMatrixRows = ['SH', 'SL', 'ML', 'MH']
    .map((sc) => {
      const st = STATES[sc];
      const cells = ['high', 'mid', 'low']
        .map((tk) => {
          const sub = formalTrials.filter((t) => t.state_code === sc && t.value_tier === tk);
          if (!sub.length) return '<td><span class="muted">—</span></td>';
          const counts = Q1_OPTIONS.map((o) => ({
            label: o.shortLabel,
            c: sub.filter((t) => t.q1_first_display === o.key).length
          })).sort((a, b) => b.c - a.c);
          const top = counts[0];
          const second = counts[1];
          const summary =
            second && second.c > 0
              ? `<strong>${escapeHtml(top.label)}</strong> (${top.c}/${sub.length})<div class="muted">次选：${escapeHtml(second.label)} (${second.c})</div>`
              : `<strong>${escapeHtml(top.label)}</strong> (${top.c}/${sub.length})`;
          return `<td>${summary}</td>`;
        })
        .join('');
      return `<tr><td><strong>${escapeHtml(st.label)} (${sc})</strong><div class="muted">${escapeHtml(st.shortLabel)}</div></td>${cells}</tr>`;
    })
    .join('');

  const recordsHtml = allRecords.length
    ? allRecords
        .slice()
        .reverse()
        .map((r) => {
          const batchLabel = COLLECTION_BATCHES.find((b) => b.key === r.collection_batch)?.label || r.collection_batch || '—';
          return `
            <tr>
              <td style="font-family:var(--font-mono);font-weight:600;">${escapeHtml(r.participant_id)}</td>
              <td>${r.run_mode === 'test' ? '<span class="tier-pill is-low">测试</span>' : '<span class="tier-pill is-high" style="background:var(--green-tint);color:var(--green);">正式</span>'}</td>
              <td>${escapeHtml(batchLabel)}</td>
              <td style="font-family:var(--font-mono);">${Array.isArray(r.state_order) ? r.state_order.join('→') : '—'}</td>
              <td style="font-family:var(--font-mono);">${r.duration_sec ?? '—'}s</td>
              <td>${escapeHtml(r.respondent_note || r.post_feedback || '—')}</td>
              <td><button type="button" class="danger-btn" data-del-id="${escapeHtml(r.id)}">删除</button></td>
            </tr>
          `;
        })
        .join('')
    : '<tr><td colspan="7" class="muted" style="text-align:center;padding:24px;">暂无已提交记录。完成问卷后将自动汇总至此。</td></tr>';

  root.innerHTML = `
    <div class="stack-md">
      <div class="row-between">
        <div>
          <div class="eyebrow">A6 实机后通知呈现偏好汇总</div>
          <h1 class="page-title" style="font-size:22px;">偏好频率对照与数据导出</h1>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="ghost-btn" id="btn-refresh-analytics">刷新数据</button>
          <a class="ghost-btn" href="/api/export-summary.csv" download>导出被试汇总 CSV</a>
          <a class="primary-btn" href="/api/export-long.csv" download>导出逐试次长表 CSV</a>
          <a class="ghost-btn" href="/api/export.json" download>导出 JSON</a>
        </div>
      </div>

      <div class="kpi-strip">
        <div class="kpi-tile is-primary">
          <div class="kpi-label">已完成正式样本</div>
          <div class="kpi-value">${formalCompleted.length}</div>
          <div class="kpi-sub">即时 ${immediateCnt} 人 · 回访 ${retroCnt} 人</div>
        </div>
        <div class="kpi-tile">
          <div class="kpi-label">有效评价试次</div>
          <div class="kpi-value">${formalTrials.length}</div>
          <div class="kpi-sub">每人 12 试次（4 状态 × 3 价值）</div>
        </div>
        <div class="kpi-tile">
          <div class="kpi-label">平均作答耗时</div>
          <div class="kpi-value">${avgSec}s</div>
          <div class="kpi-sub">不含实验后 5 分钟访谈</div>
        </div>
        <div class="kpi-tile">
          <div class="kpi-label">下一建议编号</div>
          <div class="kpi-value">${escapeHtml(appState.nextSlot.participantId)}</div>
          <div class="kpi-sub">总记录数（含测试）：${allRecords.length}</div>
        </div>
      </div>

      <div class="surface" style="overflow:hidden;">
        <div class="surface-pad" style="padding:16px 20px;border-bottom:1px solid var(--border-hairline);">
          <h2 class="section-title">信息价值 × 首显方式 × 退出方式 × 留存方式（正式样本汇总）</h2>
          <p class="muted" style="margin:4px 0 0;">Q2 退出方式的分母自动剔除在 Q1 选择“不在眼镜端主动显示”的试次。</p>
        </div>
        <div class="data-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>信息价值</th>
                <th>Q1 首显信息完整度</th>
                <th>Q2 视野退出方式（仅限主动显示）</th>
                <th>Q3 退出后查看入口</th>
              </tr>
            </thead>
            <tbody>${tierRowsHtml}</tbody>
          </table>
        </div>
      </div>

      <div class="surface" style="overflow:hidden;">
        <div class="surface-pad" style="padding:16px 20px;border-bottom:1px solid var(--border-hairline);">
          <h2 class="section-title">四类用户状态 × 信息价值：Q1 首显主导偏好矩阵</h2>
        </div>
        <div class="data-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>用户状态</th>
                <th>高价值</th>
                <th>中价值</th>
                <th>低价值</th>
              </tr>
            </thead>
            <tbody>${stateMatrixRows}</tbody>
          </table>
        </div>
      </div>

      <div class="surface" style="overflow:hidden;">
        <div class="surface-pad" style="padding:16px 20px;border-bottom:1px solid var(--border-hairline);">
          <h2 class="section-title">全部提交记录明细（含测试与回访批次）</h2>
        </div>
        <div class="data-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>编号</th>
                <th>性质</th>
                <th>填答批次</th>
                <th>状态顺序</th>
                <th>耗时</th>
                <th>备注 / 补充反馈</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>${recordsHtml}</tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  document.getElementById('btn-refresh-analytics').addEventListener('click', async () => {
    await fetchBackendState();
    renderAnalytics();
    showToast('已刷新最新数据');
  });

  root.querySelectorAll('[data-del-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.delId;
      if (!window.confirm(`确认删除记录 ${id} 吗？删除后 CSV 导出也会同步移除该条记录。`)) return;
      try {
        const res = await fetch(`/api/responses/${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (!res.ok) throw new Error('删除失败');
        await fetchBackendState();
        renderAnalytics();
        showToast(`已删除记录 ${id}`);
      } catch {
        showToast('删除失败，请检查服务是否运行');
      }
    });
  });
}

// ---------- Navigation & Init ----------
function switchView(viewName) {
  if (isSurveyOnlyMode && viewName !== 'survey') return;
  appState.view = viewName;
  document.querySelectorAll('.segmented-btn').forEach((btn) => {
    const active = btn.dataset.view === viewName;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  document.querySelectorAll('.view-panel').forEach((panel) => {
    panel.classList.toggle('is-active', panel.id === `view-${viewName}`);
  });
  if (viewName === 'library') renderLibrary();
  if (viewName === 'analytics') {
    fetchBackendState().then(() => renderAnalytics());
  }
}

async function init() {
  document.querySelectorAll('.segmented-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  const copyBtn = document.getElementById('btn-copy-survey-link');
  if (copyBtn) {
    copyBtn.addEventListener('click', async () => {
      const pid = appState.nextSlot.participantId || appState.participantId || 'P01';
      const u = new URL(window.location.href);
      u.search = `?mode=survey&pid=${encodeURIComponent(pid)}`;
      const ok = await copyText(u.toString());
      showToast(ok ? `已复制纯被试链接（${pid}）` : '复制失败，请手动复制地址栏链接');
    });
  }

  await fetchBackendState();
  renderSurvey();
}

init();
