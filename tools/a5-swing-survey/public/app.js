import { icon } from './icons.js';
import {
  DIMENSIONS,
  BUSINESS_CATEGORIES,
  SPECIAL_PREFERENCES,
  PREFERENCE_SCALE_HEADERS,
  FULL_RUBRIC,
  PREFERENCE_PRIORITY_RULES,
  WEIGHT_REFERENCES,
  ENGINEERING_LIMITS,
  COGNITIVE_INTERVIEW_CHECKS,
  SAMPLE_CASES
} from './data.js';

const STORAGE_KEY = 'a5_swing_survey_records_v1';
const IS_PARTICIPANT_MODE = new URLSearchParams(window.location.search).get('mode') === 'survey';
if (IS_PARTICIPANT_MODE) {
  document.body.classList.add('mode-survey');
}

const STEPS = [
  { id: 'intro', label: '开始' },
  { id: 'part1', label: '基本信息' },
  { id: 'part2', label: '关注偏好' },
  { id: 'part3', label: '三个方面' },
  { id: 'part4', label: '比重分配' }
];

function isCurrentMethodRecord(r) {
  return r?.method_version === 'direct_100_v2';
}

function getRecordFeedback(r) {
  return r?.q7_feedback ?? r?.q8_feedback ?? '';
}

function getRecordAllocOrRaw(r) {
  return r?.q6_alloc || r?.q7_raw || { I: '', U: '', P: '' };
}

function createInitialDraft() {
  return {
    startedAt: Date.now(),
    step: 0,
    scene: 'office',
    consent: false,
    q1_age: '',
    q2_role: '',
    q2_role_other: '',
    q3_phone_habit: '',
    q3_phone_habit_other: '',
    q4_wearable: [],
    q5_1: {},
    q5_2: {},
    q6_alloc: { I: '', U: '', P: '' },
    q7_feedback: '',
    respondent_name: '',
    submittedRecord: null,
    rubricExpanded: false,
    validationMsg: ''
  };
}

const state = {
  activeView: 'survey',
  draft: createInitialDraft(),
  records: [],
  serverAvailable: false,
  methodState: {
    rubricTab: 'importance',
    caseCategory: '全部',
    caseSpecial: '全部',
    caseSearch: '',
    openCaseIds: new Set(),
    openRefIndices: new Set()
  }
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('is-visible');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove('is-visible'), 2200);
}

function getAllocState(alloc = state.draft.q6_alloc) {
  const keys = ['I', 'U', 'P'];
  let sum = 0;
  let allFilled = true;
  let allValid = true;
  const parsed = {};
  for (const k of keys) {
    const raw = alloc?.[k];
    if (raw === '' || raw === null || raw === undefined) {
      allFilled = false;
      parsed[k] = 0;
      continue;
    }
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 0 || n > 100) {
      allValid = false;
      parsed[k] = 0;
    } else {
      parsed[k] = n;
      sum += n;
    }
  }
  return { parsed, sum, remaining: 100 - sum, allFilled, allValid };
}

function computeWeightsFromAlloc(alloc) {
  const i = Number(alloc.I) || 0;
  const u = Number(alloc.U) || 0;
  const p = Number(alloc.P) || 0;
  const sum = i + u + p;
  if (!Number.isFinite(sum) || sum <= 0) return { I: 0, U: 0, P: 0 };
  return { I: i / sum, U: u / sum, P: p / sum };
}

function statsSummary(values) {
  const nums = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!nums.length) return null;
  const n = nums.length;
  const mean = nums.reduce((a, b) => a + b, 0) / n;
  const variance = nums.reduce((a, b) => a + (b - mean) ** 2, 0) / n;
  const sd = Math.sqrt(variance);
  const quantile = (q) => {
    const pos = (n - 1) * q;
    const base = Math.floor(pos);
    const rest = pos - base;
    return nums[base + 1] !== undefined ? nums[base] + rest * (nums[base + 1] - nums[base]) : nums[base];
  };
  return { n, mean, sd, median: quantile(0.5), q25: quantile(0.25), q75: quantile(0.75) };
}

// Storage & API Sync
const IS_HTTP_ORIGIN = window.location.protocol === 'http:' || window.location.protocol === 'https:';

function readLocalRecords() {
  try {
    const local = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(local) ? local : [];
  } catch {
    return [];
  }
}

function writeLocalRecords(list) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    // 忽略无痕模式写入受限
  }
}

async function postRecordWithRetry(record, maxAttempts = 3) {
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch('/api/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(record)
      });
      if (res.ok) {
        const data = await res.json();
        return data.record || record;
      }
      lastErr = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastErr = err;
    }
    if (attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, attempt * 700));
    }
  }
  throw lastErr || new Error('提交失败');
}

async function syncPendingLocalRecords() {
  if (!IS_HTTP_ORIGIN) return;
  const local = readLocalRecords();
  const unsynced = local.filter((r) => r && r.id && !r._synced);
  if (!unsynced.length) return;

  let syncedCount = 0;
  for (const item of unsynced) {
    try {
      const { _synced, ...cleanPayload } = item;
      await postRecordWithRetry(cleanPayload, 2);
      item._synced = true;
      syncedCount++;
    } catch {
      // 稍后重开页面继续自动补传
    }
  }
  if (syncedCount > 0) {
    writeLocalRecords(local);
    showToast(`已自动补传此前暂存在本设备的 ${syncedCount} 份答卷`);
  }
}

async function loadRecords() {
  if (!IS_HTTP_ORIGIN) {
    state.serverAvailable = false;
    state.records = readLocalRecords();
    updateDataTabBadge();
    return;
  }
  try {
    const res = await fetch('/api/responses', { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      if (data.ok && Array.isArray(data.records)) {
        state.serverAvailable = true;
        state.records = data.records;
        updateDataTabBadge();
        return;
      }
    }
  } catch {
    // 仅影响当前查看，不影响后续提交重试
  }
  state.serverAvailable = false;
  state.records = readLocalRecords();
  updateDataTabBadge();
}

async function persistRecord(record) {
  if (IS_HTTP_ORIGIN) {
    try {
      const saved = await postRecordWithRetry(record, 3);
      state.serverAvailable = true;
      if (!IS_PARTICIPANT_MODE) {
        await loadRecords();
      }
      return saved;
    } catch (err) {
      // 暂存本地防丢失，同时向上抛出错误提醒用户重试，绝不假装提交成功
      const existing = readLocalRecords();
      if (!existing.some((x) => x.id === record.id)) {
        existing.push({ ...record, _synced: false });
        writeLocalRecords(existing);
      }
      throw err;
    }
  }
  const existing = readLocalRecords();
  existing.push(record);
  writeLocalRecords(existing);
  state.records = existing;
  updateDataTabBadge();
  return record;
}

async function deleteRecord(id) {
  if (state.serverAvailable) {
    try {
      await fetch(`/api/responses/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await loadRecords();
      renderDataView();
      showToast('已删除该条试填记录');
      return;
    } catch {
      // ignore
    }
  }
  const kept = state.records.filter((r) => r.id !== id);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(kept));
  state.records = kept;
  updateDataTabBadge();
  renderDataView();
  showToast('已删除该条试填记录');
}

function buildCsvText(records) {
  const bKeys = BUSINESS_CATEGORIES.map((b) => b.key);
  const sKeys = SPECIAL_PREFERENCES.map((s) => s.key);
  const headers = [
    'id', 'method_version', 'respondent_name', 'submitted_at', 'duration_sec', 'mode',
    'q1_age', 'q2_role', 'q2_role_other', 'q3_phone_habit', 'q3_phone_habit_other', 'q4_wearable',
    ...bKeys.map((k) => `q5_1_${k}`),
    ...sKeys.map((k) => `q5_2_${k}`),
    'q6_alloc_I', 'q6_alloc_U', 'q6_alloc_P',
    'w_I', 'w_U', 'w_P',
    'feedback'
  ];
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.join(',')];
  for (const r of records) {
    const alloc = getRecordAllocOrRaw(r);
    lines.push([
      r.id, r.method_version || 'swing_v1', r.respondent_name || '', r.submitted_at, r.duration_sec, r.mode || 'trial',
      r.q1_age, r.q2_role, r.q2_role_other || '', r.q3_phone_habit, r.q3_phone_habit_other || '',
      Array.isArray(r.q4_wearable) ? r.q4_wearable.join('|') : '',
      ...bKeys.map((k) => r.q5_1?.[k] ?? ''),
      ...sKeys.map((k) => r.q5_2?.[k] ?? ''),
      alloc.I ?? '', alloc.U ?? '', alloc.P ?? '',
      r.weights?.I != null ? r.weights.I.toFixed(4) : '',
      r.weights?.U != null ? r.weights.U.toFixed(4) : '',
      r.weights?.P != null ? r.weights.P.toFixed(4) : '',
      getRecordFeedback(r)
    ].map(esc).join(','));
  }
  return '\uFEFF' + lines.join('\r\n');
}

function triggerDownload(filename, text, mime) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Top Bar Setup
function initTopbar() {
  document.getElementById('brand-icon').innerHTML = icon('glasses', 'icon');
  document.getElementById('tab-survey').innerHTML = `${icon('clipboard-list', 'icon-sm')}<span>预调研问卷</span>`;
  document.getElementById('tab-method').innerHTML = `${icon('book-open', 'icon-sm')}<span>方法与标准</span>`;
  document.getElementById('tab-data').innerHTML = `${icon('bar-chart-3', 'icon-sm')}<span>实时数据</span><span class="badge" id="data-count-badge">0</span>`;

  const copyBtn = document.getElementById('btn-copy-link');
  copyBtn.innerHTML = `${icon('copy', 'icon-sm')}<span>复制被试链接</span>`;
  copyBtn.addEventListener('click', async () => {
    const url = new URL(window.location.href);
    url.searchParams.set('mode', 'survey');
    try {
      await navigator.clipboard.writeText(url.toString());
      showToast('已复制纯被试作答链接');
    } catch {
      showToast('链接：' + url.toString());
    }
  });

  document.querySelectorAll('.segmented-btn[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchView(btn.dataset.view);
    });
  });
}

function updateDataTabBadge() {
  const el = document.getElementById('data-count-badge');
  if (el) el.textContent = String(state.records.filter(isCurrentMethodRecord).length);
}

function switchView(view) {
  state.activeView = view;
  document.querySelectorAll('.segmented-btn[data-view]').forEach((btn) => {
    const active = btn.dataset.view === view;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.view-panel').forEach((panel) => {
    panel.classList.toggle('is-active', panel.id === `view-${view}`);
  });
  if (view === 'method') renderMethodView();
  if (view === 'data') renderDataView();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ============================================================
// 视图 1：阶段一摆动赋权预调研问卷
// ============================================================

function renderStepper() {
  const el = document.getElementById('survey-stepper');
  if (state.draft.submittedRecord) {
    el.innerHTML = '';
    return;
  }
  el.innerHTML = STEPS.map((s, idx) => {
    const cls = idx < state.draft.step ? 'is-done' : idx === state.draft.step ? 'is-current' : '';
    const disabled = idx > state.draft.step ? 'disabled' : '';
    return `
      <button type="button" class="step-pill ${cls}" data-step="${idx}" ${disabled}>
        <span class="step-bar"><span class="step-bar-fill"></span></span>
        <span class="step-label">${escapeHtml(s.label)}</span>
      </button>
    `;
  }).join('');

  el.querySelectorAll('.step-pill:not([disabled])').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.draft.step = Number(btn.dataset.step);
      state.draft.validationMsg = '';
      renderSurveyStage();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });
}

function validateStep(stepIdx) {
  const d = state.draft;
  if (stepIdx === 0) {
    if (!d.consent) return '请先勾选知情同意项后继续作答。';
  }
  if (stepIdx === 1) {
    if (!d.q1_age) return '请完成 Q1（年龄段）。';
    if (!d.q2_role) return '请完成 Q2（身份或日常状态）。';
    if (d.q2_role === '其他' && !d.q2_role_other.trim()) return '请在 Q2“其他”项中补充简短说明。';
    if (!d.q3_phone_habit) return '请完成 Q3（手机应用通知权限管理习惯）。';
    if (d.q3_phone_habit === '其他' && !d.q3_phone_habit_other.trim()) return '请在 Q3“其他”项中补充简短说明。';
    if (!d.q4_wearable.length) return '请完成 Q4（可穿戴通知设备使用经验）。';
  }
  if (stepIdx === 2) {
    const missingB = BUSINESS_CATEGORIES.find((b) => !d.q5_1[b.key]);
    if (missingB) return `请完成 Q5-1 中“${missingB.name}”的评分。`;
    const missingS = SPECIAL_PREFERENCES.find((s) => !d.q5_2[s.key]);
    if (missingS) return `请完成 Q5-2 中“${missingS.name}”的评分（如无相关经历可选“不适用”）。`;
  }
  if (stepIdx === 4) {
    const st = getAllocState(d.q6_alloc);
    if (!st.allValid) {
      return '请在 Q6 中为三个维度填写 0 至 100 之间的整数分值。';
    }
    if (!st.allFilled) {
      const missingNames = ['I', 'U', 'P']
        .filter((k) => d.q6_alloc[k] === '' || d.q6_alloc[k] === null || d.q6_alloc[k] === undefined)
        .map((k) => DIMENSIONS[k].name)
        .join('、');
      return `请完成 Q6 中“${missingNames}”的分数填写（如不分配可填 0）。`;
    }
    if (st.sum !== 100) {
      return st.remaining > 0
        ? `Q6 当前已分配 ${st.sum} 分，还剩 ${st.remaining} 分，请分配满 100 分后再提交。`
        : `Q6 当前已分配 ${st.sum} 分，超出 ${-st.remaining} 分，请调减至合计 100 分后再提交。`;
    }
    if (!d.q7_feedback.trim()) {
      return '请在 Q7 中简单说明您分配 100 分的主要考虑。';
    }
  }
  return '';
}

function renderSurveyStage() {
  renderStepper();
  const root = document.getElementById('survey-stage');
  const d = state.draft;

  if (d.submittedRecord) {
    root.innerHTML = renderCompletionStep(d.submittedRecord);
    bindCompletionEvents();
    return;
  }

  let html = '';
  if (d.step === 0) html = renderStepIntro();
  else if (d.step === 1) html = renderStepPart1();
  else if (d.step === 2) html = renderStepPart2();
  else if (d.step === 3) html = renderStepPart3();
  else if (d.step === 4) html = renderStepPart4();

  root.innerHTML = html;
  bindSurveyEvents();
}

function renderStepIntro() {
  const d = state.draft;
  const scenes = {
    office: {
      variant: 'mail',
      img: './assets/scene-office.jpg',
      iconPath: './assets/icon-gmail.svg',
      source: '邮箱',
      title: '本周活动数据汇总',
      meta: '含 2 份附件 · 长文可转手机查看',
      lines: [],
      caption: '邮箱通知示例'
    },
    walk: {
      variant: 'feishu',
      img: './assets/scene-street-walk.jpg',
      iconPath: './assets/icon-feishu.png',
      source: '飞书｜方案评审小组',
      title: '',
      meta: '',
      lines: ['张敏：今天下班前把明日', '计划填到共享文档中。'],
      caption: '工作群通知示例'
    }
  };
  const current = scenes[d.scene] || scenes.office;

  return `
    <div class="panel">
      <p class="section-kicker" style="font-size: 15px; color: var(--text); margin-bottom: 16px;">智能眼镜通知信息价值调研</p>
      <div class="intro-grid">
        <div>
          <p class="intro-lead">您好！感谢您参与本次调研。</p>
          <p class="intro-lead">
            请想象您在日常工作、学习或出行时佩戴一副智能眼镜。手机收到的聊天消息、日程提醒、出行动态等通知，可以通过眼镜以文字卡片的形式呈现在您的视野中。
          </p>
          <p class="intro-lead" style="color: var(--text-secondary);">
            不同的通知对您而言有着不同的价值。本次调研希望了解您对各类通知的关注偏好，以及您在判断通知价值时主要考虑的因素。
          </p>
          <p class="intro-lead" style="color: var(--text-secondary); margin-bottom: 20px;">
            请结合您的日常经历和实际感受作答。
          </p>

          <label class="consent-box ${d.consent ? 'is-checked' : ''}">
            <input type="checkbox" id="consent-check" ${d.consent ? 'checked' : ''} />
            <span style="font-size: 13.5px;">我已了解上述说明，同意参与本次匿名调研。</span>
          </label>
        </div>

        <div class="glasses-preview">
          <div class="glasses-viewport">
            <img src="${current.img}" alt="智能眼镜通知卡片示例" />
            <div class="ost-card-anchor">
              <div class="ost-card ost-card--${current.variant}">
                <img class="ost-app-icon" src="${current.iconPath}" alt="${escapeHtml(current.source)}" />
                <div class="ost-content">
                  <div class="ost-source">${escapeHtml(current.source)}</div>
                  ${current.title ? `<div class="ost-card-title">${escapeHtml(current.title)}</div>` : ''}
                  ${current.meta ? `<div class="ost-card-meta">${icon('paperclip', 'icon-sm')}<span>${escapeHtml(current.meta)}</span></div>` : ''}
                  ${current.lines.length ? `<div class="ost-card-body-lines">${current.lines.map((line) => `<span class="ost-line">${escapeHtml(line)}</span>`).join('')}</div>` : ''}
                </div>
              </div>
            </div>
          </div>
          <div class="glasses-caption">
            <span>${escapeHtml(current.caption)}</span>
            <span class="scene-switch">
              <button type="button" class="scene-chip ${d.scene === 'office' ? 'is-active' : ''}" data-scene="office">样例一</button>
              <button type="button" class="scene-chip ${d.scene === 'walk' ? 'is-active' : ''}" data-scene="walk">样例二</button>
            </span>
          </div>
        </div>
      </div>

      ${d.validationMsg ? `<div class="inline-alert inline-alert-error">${icon('alert-circle', 'icon')}<span>${escapeHtml(d.validationMsg)}</span></div>` : ''}

      <div class="action-bar">
        <span style="font-size: 12.5px; color: var(--text-muted);">匿名作答</span>
        <button type="button" class="btn btn-primary" id="btn-next">开始作答 ${icon('arrow-right', 'icon-sm')}</button>
      </div>
    </div>
  `;
}

function renderStepPart1() {
  const d = state.draft;
  const ages = ['18—24 岁', '25—30 岁', '31—40 岁', '41 岁及以上'];
  const roles = ['在校本科生 / 研究生', '企业或机构在职人员', '自由职业者', '其他'];
  const habits = [
    '保持绝大多数应用开启，很少主动管理',
    '平时默认开启，只在感到打扰时关闭个别应用，或按需要开启静音/勿扰模式',
    '会主动筛选，仅保留重要应用或联系人的通知，关闭大多数营销与资讯推送',
    '关闭了绝大多数通知提醒，仅在主动使用手机时查看',
    '其他'
  ];
  const wearables = [
    '智能手表或智能手环（用于接收消息提醒）',
    '具有信息显示功能的智能眼镜（可在镜片上看到文字或画面）',
    '无屏幕的音频智能眼镜，或使用蓝牙耳机语音播报通知',
    '头戴式虚拟/混合现实设备（如 Vision Pro、Quest、PICO 等）',
    '以上均未体验过'
  ];

  return `
    <div class="panel">
      <h2 class="section-title" style="margin-bottom: 20px;">基本信息与通知习惯</h2>

      <div class="q-block">
        <p class="q-label"><span class="q-num">Q1.</span> 您的年龄段是？</p>
        <div class="option-grid">
          ${ages.map((v) => `
            <label class="choice-item ${d.q1_age === v ? 'is-selected' : ''}">
              <input type="radio" name="q1_age" value="${escapeHtml(v)}" ${d.q1_age === v ? 'checked' : ''} />
              <span>${escapeHtml(v)}</span>
            </label>
          `).join('')}
        </div>
      </div>

      <div class="q-block">
        <p class="q-label"><span class="q-num">Q2.</span> 您目前的主要身份是？</p>
        <div class="option-grid">
          ${roles.map((v) => `
            <label class="choice-item ${d.q2_role === v ? 'is-selected' : ''}">
              <input type="radio" name="q2_role" value="${escapeHtml(v)}" ${d.q2_role === v ? 'checked' : ''} />
              <span>${escapeHtml(v)}</span>
            </label>
          `).join('')}
        </div>
        ${d.q2_role === '其他' ? `<input type="text" class="inline-input" id="q2-other" placeholder="请注明您的身份" value="${escapeHtml(d.q2_role_other)}" />` : ''}
      </div>

      <div class="q-block">
        <p class="q-label"><span class="q-num">Q3.</span> 您平时如何管理手机应用的通知权限？</p>
        <div class="option-stack">
          ${habits.map((v) => `
            <label class="choice-item ${d.q3_phone_habit === v ? 'is-selected' : ''}">
              <input type="radio" name="q3_phone_habit" value="${escapeHtml(v)}" ${d.q3_phone_habit === v ? 'checked' : ''} />
              <span>${escapeHtml(v)}</span>
            </label>
          `).join('')}
        </div>
        ${d.q3_phone_habit === '其他' ? `<input type="text" class="inline-input" id="q3-other" placeholder="请简述您平时的管理方式" value="${escapeHtml(d.q3_phone_habit_other)}" />` : ''}
      </div>

      <div class="q-block">
        <p class="q-label"><span class="q-num">Q4.</span> 您使用或体验过以下哪些设备？（可多选）</p>
        <div class="option-stack">
          ${wearables.map((v) => {
            const checked = d.q4_wearable.includes(v);
            return `
              <label class="choice-item ${checked ? 'is-selected' : ''}">
                <input type="checkbox" name="q4_wearable" value="${escapeHtml(v)}" ${checked ? 'checked' : ''} />
                <span>${escapeHtml(v)}</span>
              </label>
            `;
          }).join('')}
        </div>
      </div>

      ${d.validationMsg ? `<div class="inline-alert inline-alert-error">${icon('alert-circle', 'icon')}<span>${escapeHtml(d.validationMsg)}</span></div>` : ''}

      <div class="action-bar">
        <button type="button" class="btn btn-secondary" id="btn-prev">${icon('arrow-left', 'icon-sm')} 上一步</button>
        <button type="button" class="btn btn-primary" id="btn-next">下一步 ${icon('arrow-right', 'icon-sm')}</button>
      </div>
    </div>
  `;
}

function renderStepPart2() {
  const d = state.draft;
  return `
    <div class="panel">
      <h2 class="section-title">您平时对哪些通知比较关注？</h2>
      <p class="section-sub">以下通知均无需立即处理，偶尔错过也不会对您的日常安排产生明显影响。</p>

      <div class="q-block">
        <p class="q-label"><span class="q-num">Q5-1.</span> 各类通知的关注程度：对于以下各类通知，每收到 10 条，您通常希望了解其中多少条？</p>
        <p class="q-hint">
          请以各类别中的一般消息为例，特别关注的联系人、订阅内容及营销信息将在下一题中单独评价。
        </p>
        <div class="table-scroll">
          <table class="matrix-table">
            <thead>
              <tr>
                <th style="min-width: 240px;">通知类别</th>
                ${PREFERENCE_SCALE_HEADERS.map((h) => `<th class="score-col">${h.label}<span>${h.sub}</span></th>`).join('')}
              </tr>
            </thead>
            <tbody>
              ${BUSINESS_CATEGORIES.map((b, idx) => `
                <tr>
                  <td>
                    <div class="matrix-title">${idx + 1}. ${escapeHtml(b.name)}</div>
                    <div class="matrix-sub">如：${escapeHtml(b.example)}</div>
                  </td>
                  ${PREFERENCE_SCALE_HEADERS.map((h) => `
                    <td class="radio-cell">
                      <label class="radio-dot" aria-label="${escapeHtml(b.name)} ${h.label}（${h.sub}）">
                        <input type="radio" name="q5_1_${b.key}" value="${h.score}" ${Number(d.q5_1[b.key]) === h.score ? 'checked' : ''} />
                      </label>
                    </td>
                  `).join('')}
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="q-block">
        <p class="q-label"><span class="q-num">Q5-2.</span> 特定来源与内容的关注程度：对于以下特定来源或内容的通知，每收到 10 条，您通常希望了解其中多少条？</p>
        <div class="table-scroll" style="margin-top: 12px;">
          <table class="matrix-table">
            <thead>
              <tr>
                <th style="min-width: 240px;">通知来源与内容</th>
                ${PREFERENCE_SCALE_HEADERS.map((h) => `<th class="score-col">${h.label}<span>${h.sub}</span></th>`).join('')}
                <th class="score-col">不适用<span>无此类通知</span></th>
              </tr>
            </thead>
            <tbody>
              ${SPECIAL_PREFERENCES.map((s) => `
                <tr>
                  <td>
                    <div class="matrix-title">${escapeHtml(s.name)}</div>
                    <div class="matrix-sub">${escapeHtml(s.desc)}</div>
                  </td>
                  ${PREFERENCE_SCALE_HEADERS.map((h) => `
                    <td class="radio-cell">
                      <label class="radio-dot" aria-label="${escapeHtml(s.name)} ${h.label}（${h.sub}）">
                        <input type="radio" name="q5_2_${s.key}" value="${h.score}" ${String(d.q5_2[s.key]) === String(h.score) ? 'checked' : ''} />
                      </label>
                    </td>
                  `).join('')}
                  <td class="radio-cell">
                    <label class="radio-dot" aria-label="${escapeHtml(s.name)} 不适用">
                      <input type="radio" name="q5_2_${s.key}" value="NA" ${d.q5_2[s.key] === 'NA' ? 'checked' : ''} />
                    </label>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>

      ${d.validationMsg ? `<div class="inline-alert inline-alert-error">${icon('alert-circle', 'icon')}<span>${escapeHtml(d.validationMsg)}</span></div>` : ''}

      <div class="action-bar">
        <button type="button" class="btn btn-secondary" id="btn-prev">${icon('arrow-left', 'icon-sm')} 上一步</button>
        <button type="button" class="btn btn-primary" id="btn-next">下一步 ${icon('arrow-right', 'icon-sm')}</button>
      </div>
    </div>
  `;
}

function renderStepPart3() {
  const d = state.draft;
  const dims = [DIMENSIONS.I, DIMENSIONS.U, DIMENSIONS.P];

  return `
    <div class="panel">
      <h2 class="section-title">判断通知价值的三个方面</h2>
      <p class="section-sub">在接下来的问题中，您将从以下三个方面比较通知的价值。</p>

      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th style="width: 118px;" class="nowrap">判断维度</th>
              <th>含义说明</th>
            </tr>
          </thead>
          <tbody>
            ${dims.map((dim) => `
              <tr>
                <td class="nowrap"><span class="dim-dot" style="background:${dim.color};"></span><strong>${dim.name}</strong></td>
                <td>
                  <div style="color: var(--text);">${escapeHtml(dim.definition)}</div>
                  <div style="font-size: 12.5px; color: var(--text-secondary); margin-top: 3px;">${escapeHtml(dim.focusHint)}</div>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>

      <div class="collapsible ${d.rubricExpanded ? 'is-open' : ''}" id="rubric-collapsible">
        <button type="button" class="collapsible-trigger" id="toggle-rubric">
          <span>${icon('info', 'icon-sm')} 查看完整 1—5 分参考评分标准（选看）</span>
          <span class="collapsible-chevron">${icon('chevron-down', 'icon-sm')}</span>
        </button>
        <div class="collapsible-body" style="padding-top: 14px;">
          <div class="table-scroll" style="margin-bottom: 14px;">
            <table class="data-table">
              <thead>
                <tr><th style="width:108px;" class="nowrap">重要性</th><th>具体判断标准</th><th>参考情境</th></tr>
              </thead>
              <tbody>
                ${FULL_RUBRIC.importance.map((r) => `<tr><td class="nowrap"><strong>${r.score} 分</strong>（${r.level}）</td><td>${escapeHtml(r.rule)}</td><td style="color:var(--text-secondary);">${escapeHtml(r.example)}</td></tr>`).join('')}
              </tbody>
            </table>
          </div>
          <div class="table-scroll" style="margin-bottom: 14px;">
            <table class="data-table">
              <thead>
                <tr><th style="width:108px;" class="nowrap">紧迫性</th><th style="width:170px;" class="nowrap">剩余可等待时间</th><th>具体判断标准</th></tr>
              </thead>
              <tbody>
                ${FULL_RUBRIC.urgency.map((r) => `<tr><td class="nowrap"><strong>${r.score} 分</strong>（${r.level}）</td><td class="nowrap">${escapeHtml(r.window)}</td><td>${escapeHtml(r.rule)}</td></tr>`).join('')}
              </tbody>
            </table>
          </div>
          <div class="table-scroll">
            <table class="data-table">
              <thead>
                <tr><th style="width:108px;" class="nowrap">个人偏好</th><th style="width:170px;" class="nowrap">日常关注比例</th><th>具体判断标准</th></tr>
              </thead>
              <tbody>
                ${FULL_RUBRIC.preference.map((r) => `<tr><td class="nowrap"><strong>${r.score} 分</strong>（${r.level}）</td><td class="nowrap">${escapeHtml(r.ratio)}</td><td>${escapeHtml(r.rule)}</td></tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="action-bar">
        <button type="button" class="btn btn-secondary" id="btn-prev">${icon('arrow-left', 'icon-sm')} 上一步</button>
        <button type="button" class="btn btn-primary" id="btn-next">继续作答 ${icon('arrow-right', 'icon-sm')}</button>
      </div>
    </div>
  `;
}

function renderAllocStatusHtml(st) {
  if (!st.allValid) {
    return `<span class="alloc-status-pill is-over">请输入 0—100 之间的整数</span>`;
  }
  if (st.remaining > 0) {
    return `<span class="alloc-status-pill">还剩 ${st.remaining} 分</span>`;
  }
  if (st.remaining < 0) {
    return `<span class="alloc-status-pill is-over">已超出 ${-st.remaining} 分，请调减</span>`;
  }
  if (!st.allFilled) {
    return `<span class="alloc-status-pill is-warn">已满 100 分 · 请补全未填项（可填 0）</span>`;
  }
  return `<span class="alloc-status-pill is-complete">${icon('check', 'icon-sm')} 合计 100 分 · 可以提交</span>`;
}

function renderStepPart4() {
  const d = state.draft;
  const st = getAllocState(d.q6_alloc);
  const keys = ['I', 'U', 'P'];
  const scaleDenom = Math.max(100, st.sum);

  return `
    <div class="panel">
      <h2 class="section-title">三个方面分别占多大比重？</h2>

      <div class="q-block" style="padding-top: 0; border-top: 0;">
        <p class="q-label"><span class="q-num">Q6.</span> 在判断一条通知的整体价值时，结合上述三个维度的含义及评分标准，请根据您认为各维度对整体价值判断的影响大小，分配 100 分。</p>
        <p class="q-hint">请为每个维度输入 0 至 100 之间的整数（允许相同分值），三项合计为 100 分后即可提交。</p>

        <div class="alloc-summary" id="alloc-summary">
          <div class="alloc-summary-head">
            <span class="alloc-total-text" id="alloc-total-text">已分配 ${st.sum} 分 / 100 分</span>
            <span id="alloc-status-wrap">${renderAllocStatusHtml(st)}</span>
          </div>
          <div class="alloc-bar ${st.sum > 100 ? 'is-over' : ''}" id="alloc-bar">
            ${keys.map((k) => {
              const dim = DIMENSIONS[k];
              const pct = (st.parsed[k] / scaleDenom) * 100;
              return `<div class="alloc-bar-seg" data-alloc-seg="${k}" style="width:${pct.toFixed(2)}%; background:${dim.color};"></div>`;
            }).join('')}
          </div>
          <div class="alloc-bar-legend" id="alloc-legend">
            ${keys.map((k) => {
              const dim = DIMENSIONS[k];
              const raw = d.q6_alloc[k];
              const shown = raw === '' ? '未填' : `${raw} 分`;
              return `<span><span class="dim-dot" style="background:${dim.color};"></span>${dim.name}：<strong data-alloc-legend="${k}">${shown}</strong></span>`;
            }).join('')}
          </div>
        </div>

        <div class="alloc-rows">
          ${keys.map((k) => {
            const dim = DIMENSIONS[k];
            const val = d.q6_alloc[k] === null || d.q6_alloc[k] === undefined ? '' : d.q6_alloc[k];
            const sliderVal = val === '' ? 0 : Math.max(0, Math.min(100, Number(val) || 0));
            return `
              <div class="alloc-row">
                <div>
                  <div class="score-row-name"><span class="dim-dot" style="background:${dim.color};"></span>${dim.name}</div>
                  <div class="score-row-desc">${escapeHtml(dim.definition)}</div>
                </div>
                <div class="range-wrap">
                  <input type="range" class="range-input" min="0" max="100" step="1" data-alloc-range="${k}" value="${sliderVal}" style="accent-color:${dim.color};" />
                  <div class="range-scale"><span>0 分</span><span>50 分</span><span>100 分</span></div>
                </div>
                <div class="score-num-wrap">
                  <input type="number" class="score-num-input" min="0" max="100" step="1" inputmode="numeric" placeholder="0–100" data-alloc-num="${k}" value="${val}" />
                  <span style="font-size:13px; color:var(--text-muted);">分</span>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <div class="q-block">
        <p class="q-label"><span class="q-num">Q7.</span> 您的判断依据：您在刚才分配 100 分时，主要考虑了什么？</p>
        <textarea class="textarea" id="q7-feedback" placeholder="可以结合您的日常经历简单说明。">${escapeHtml(d.q7_feedback)}</textarea>
      </div>

      <div class="respondent-note-box">
        <div class="respondent-note-meta">
          <label class="respondent-note-label" for="respondent-name">
            填写人备注
            <span class="badge">选填</span>
          </label>
          <p class="respondent-note-hint">仅用于本次预研究记录核对，可填写称呼、昵称或编号，留空则按匿名保存。</p>
        </div>
        <input
          type="text"
          class="inline-input respondent-note-input"
          id="respondent-name"
          maxlength="40"
          autocomplete="off"
          placeholder="填写姓名 / 昵称 / 编号"
          value="${escapeHtml(d.respondent_name)}"
        />
      </div>

      ${d.validationMsg ? `<div class="inline-alert inline-alert-error">${icon('alert-circle', 'icon')}<span>${escapeHtml(d.validationMsg)}</span></div>` : ''}

      <div class="action-bar">
        <button type="button" class="btn btn-secondary" id="btn-prev">${icon('arrow-left', 'icon-sm')} 上一步</button>
        <button type="button" class="btn btn-primary" id="btn-submit">提交本份答卷 ${icon('check', 'icon-sm')}</button>
      </div>
    </div>
  `;
}

function renderCompletionStep(record) {
  const w = record.weights || { I: 0, U: 0, P: 0 };
  return `
    <div class="panel">
      <div class="done-box">
        <div class="done-mark">${icon('check-circle-2', 'icon-lg')}</div>
        <h2 class="section-title">答卷已提交，感谢您的参与</h2>
        <p class="section-sub" style="margin-bottom: 12px;">
          记录编号 <strong>${escapeHtml(record.id)}</strong>${record.respondent_name ? ` · 填写人 <strong>${escapeHtml(record.respondent_name)}</strong>` : ''} · 用时 ${record.duration_sec} 秒
          ${state.serverAvailable ? ' · 已同步写入服务端导出文件' : ' · 已保存至当前浏览器本地记录'}
        </p>

        ${!IS_PARTICIPANT_MODE ? `
          <div class="done-weights">
            <div style="font-size:12.5px; font-weight:600; color:var(--text-secondary); margin-bottom:10px;">本份作答的个体权重分配（研究者视图可见）</div>
            <div class="chart-list">
              ${['I', 'U', 'P'].map((k) => {
                const dim = DIMENSIONS[k];
                const pct = (w[k] * 100).toFixed(1);
                const pts = getRecordAllocOrRaw(record)[k];
                return `
                  <div class="chart-row" style="grid-template-columns: 92px 1fr 96px;">
                    <span class="chart-label">${dim.name}</span>
                    <div class="chart-track"><div class="chart-fill" style="width:${pct}%; background:${dim.color};"></div></div>
                    <span class="chart-val">${pct}% (${pts}分)</span>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        ` : ''}

        <div style="display:flex; justify-content:center; gap:10px; flex-wrap:wrap; margin-top:20px;">
          <button type="button" class="btn btn-secondary" id="btn-new-trial">${icon('rotate-ccw', 'icon-sm')} ${IS_PARTICIPANT_MODE ? '重新填写' : '开始下一位填写'}</button>
          ${!IS_PARTICIPANT_MODE ? `<button type="button" class="btn btn-primary" id="btn-goto-data">${icon('bar-chart-3', 'icon-sm')} 查看实时汇总数据</button>` : ''}
        </div>
      </div>
    </div>
  `;
}

function bindSurveyEvents() {
  const d = state.draft;

  document.querySelectorAll('.scene-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      d.scene = btn.dataset.scene;
      renderSurveyStage();
    });
  });

  const consent = document.getElementById('consent-check');
  if (consent) {
    consent.addEventListener('change', (e) => {
      d.consent = e.target.checked;
      d.validationMsg = '';
      renderSurveyStage();
    });
  }

  document.querySelectorAll('input[name="q1_age"]').forEach((el) => {
    el.addEventListener('change', (e) => {
      d.q1_age = e.target.value;
      d.validationMsg = '';
      renderSurveyStage();
    });
  });

  document.querySelectorAll('input[name="q2_role"]').forEach((el) => {
    el.addEventListener('change', (e) => {
      d.q2_role = e.target.value;
      d.validationMsg = '';
      renderSurveyStage();
    });
  });

  const q2Other = document.getElementById('q2-other');
  if (q2Other) {
    q2Other.addEventListener('input', (e) => {
      d.q2_role_other = e.target.value;
    });
  }

  document.querySelectorAll('input[name="q3_phone_habit"]').forEach((el) => {
    el.addEventListener('change', (e) => {
      d.q3_phone_habit = e.target.value;
      d.validationMsg = '';
      renderSurveyStage();
    });
  });

  const q3Other = document.getElementById('q3-other');
  if (q3Other) {
    q3Other.addEventListener('input', (e) => {
      d.q3_phone_habit_other = e.target.value;
    });
  }

  document.querySelectorAll('input[name="q4_wearable"]').forEach((el) => {
    el.addEventListener('change', (e) => {
      const val = e.target.value;
      if (val === '以上均未体验过') {
        d.q4_wearable = e.target.checked ? ['以上均未体验过'] : [];
      } else {
        const next = new Set(d.q4_wearable.filter((x) => x !== '以上均未体验过'));
        if (e.target.checked) next.add(val);
        else next.delete(val);
        d.q4_wearable = [...next];
      }
      d.validationMsg = '';
      renderSurveyStage();
    });
  });

  document.querySelectorAll('td.radio-cell').forEach((cell) => {
    cell.addEventListener('click', (e) => {
      if (e.target.tagName === 'INPUT') return;
      const input = cell.querySelector('input[type="radio"]');
      if (input && !input.checked) {
        input.checked = true;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
  });

  BUSINESS_CATEGORIES.forEach((b) => {
    document.querySelectorAll(`input[name="q5_1_${b.key}"]`).forEach((el) => {
      el.addEventListener('change', (e) => {
        d.q5_1[b.key] = Number(e.target.value);
        d.validationMsg = '';
      });
    });
  });

  SPECIAL_PREFERENCES.forEach((s) => {
    document.querySelectorAll(`input[name="q5_2_${s.key}"]`).forEach((el) => {
      el.addEventListener('change', (e) => {
        d.q5_2[s.key] = e.target.value === 'NA' ? 'NA' : Number(e.target.value);
        d.validationMsg = '';
      });
    });
  });

  const toggleRubric = document.getElementById('toggle-rubric');
  if (toggleRubric) {
    toggleRubric.addEventListener('click', () => {
      d.rubricExpanded = !d.rubricExpanded;
      document.getElementById('rubric-collapsible').classList.toggle('is-open', d.rubricExpanded);
    });
  }

  document.querySelectorAll('[data-alloc-range]').forEach((el) => {
    el.addEventListener('input', (e) => {
      const k = e.target.dataset.allocRange;
      const v = Number(e.target.value);
      d.q6_alloc[k] = v;
      d.validationMsg = '';
      const numEl = document.querySelector(`[data-alloc-num="${k}"]`);
      if (numEl) numEl.value = String(v);
      updateAllocSummaryUI();
    });
  });

  document.querySelectorAll('[data-alloc-num]').forEach((el) => {
    el.addEventListener('input', (e) => {
      const k = e.target.dataset.allocNum;
      const raw = e.target.value.trim();
      d.validationMsg = '';
      if (raw === '') {
        d.q6_alloc[k] = '';
        const rangeEl = document.querySelector(`[data-alloc-range="${k}"]`);
        if (rangeEl) rangeEl.value = '0';
      } else {
        const clamped = Math.max(0, Math.min(100, Math.round(Number(raw))));
        if (!Number.isNaN(clamped)) {
          d.q6_alloc[k] = clamped;
          const rangeEl = document.querySelector(`[data-alloc-range="${k}"]`);
          if (rangeEl) rangeEl.value = String(clamped);
        }
      }
      updateAllocSummaryUI();
    });
  });

  const q7 = document.getElementById('q7-feedback');
  if (q7) {
    q7.addEventListener('input', (e) => {
      d.q7_feedback = e.target.value;
    });
  }

  const respondentInput = document.getElementById('respondent-name');
  if (respondentInput) {
    respondentInput.addEventListener('input', (e) => {
      d.respondent_name = e.target.value;
    });
  }

  const prevBtn = document.getElementById('btn-prev');
  if (prevBtn) {
    prevBtn.addEventListener('click', () => {
      d.step = Math.max(0, d.step - 1);
      d.validationMsg = '';
      renderSurveyStage();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  const nextBtn = document.getElementById('btn-next');
  if (nextBtn) {
    nextBtn.addEventListener('click', () => {
      const err = validateStep(d.step);
      if (err) {
        d.validationMsg = err;
        renderSurveyStage();
        return;
      }
      d.validationMsg = '';
      d.step = Math.min(STEPS.length - 1, d.step + 1);
      renderSurveyStage();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  const submitBtn = document.getElementById('btn-submit');
  if (submitBtn) {
    submitBtn.addEventListener('click', async () => {
      const err = validateStep(4);
      if (err) {
        d.validationMsg = err;
        renderSurveyStage();
        return;
      }
      submitBtn.disabled = true;
      submitBtn.textContent = '正在提交至云端…';
      const alloc = {
        I: Number(d.q6_alloc.I),
        U: Number(d.q6_alloc.U),
        P: Number(d.q6_alloc.P)
      };
      const record = {
        id: d._pendingSubmitId || `R-${Date.now().toString(36).toUpperCase()}`,
        method_version: 'direct_100_v2',
        submitted_at: new Date().toISOString(),
        duration_sec: Math.max(1, Math.round((Date.now() - d.startedAt) / 1000)),
        mode: IS_PARTICIPANT_MODE ? 'participant' : 'trial',
        q1_age: d.q1_age,
        q2_role: d.q2_role,
        q2_role_other: d.q2_role_other.trim(),
        q3_phone_habit: d.q3_phone_habit,
        q3_phone_habit_other: d.q3_phone_habit_other.trim(),
        q4_wearable: [...d.q4_wearable],
        q5_1: { ...d.q5_1 },
        q5_2: { ...d.q5_2 },
        q6_alloc: alloc,
        weights: computeWeightsFromAlloc(alloc),
        q7_feedback: d.q7_feedback.trim(),
        respondent_name: d.respondent_name.trim()
      };
      d._pendingSubmitId = record.id;
      try {
        const saved = await persistRecord(record);
        d.submittedRecord = saved;
        d.validationMsg = '';
        renderSurveyStage();
        showToast('答卷已提交保存');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch {
        d.validationMsg = '网络波动，答卷暂未同步至云端（已暂存本设备防丢失）。请稍候 2 秒再次点击“提交本份答卷”重试。';
        renderSurveyStage();
      }
    });
  }
}

function updateAllocSummaryUI() {
  const d = state.draft;
  const st = getAllocState(d.q6_alloc);
  const scaleDenom = Math.max(100, st.sum);

  const totalEl = document.getElementById('alloc-total-text');
  if (totalEl) totalEl.textContent = `已分配 ${st.sum} 分 / 100 分`;

  const statusWrap = document.getElementById('alloc-status-wrap');
  if (statusWrap) statusWrap.innerHTML = renderAllocStatusHtml(st);

  const barEl = document.getElementById('alloc-bar');
  if (barEl) barEl.classList.toggle('is-over', st.sum > 100);

  ['I', 'U', 'P'].forEach((k) => {
    const seg = document.querySelector(`[data-alloc-seg="${k}"]`);
    if (seg) seg.style.width = `${((st.parsed[k] / scaleDenom) * 100).toFixed(2)}%`;
    const leg = document.querySelector(`[data-alloc-legend="${k}"]`);
    if (leg) leg.textContent = d.q6_alloc[k] === '' ? '未填' : `${d.q6_alloc[k]} 分`;
  });
}

function bindCompletionEvents() {
  const newBtn = document.getElementById('btn-new-trial');
  if (newBtn) {
    newBtn.addEventListener('click', () => {
      state.draft = createInitialDraft();
      renderSurveyStage();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }
  const gotoData = document.getElementById('btn-goto-data');
  if (gotoData) {
    gotoData.addEventListener('click', () => switchView('data'));
  }
}

// ============================================================
// 视图 2：研究方法、标准与 32 条真实通知素材库
// ============================================================

function renderMethodView() {
  const root = document.getElementById('method-root');
  const ms = state.methodState;
  const totalCorpus = BUSINESS_CATEGORIES.reduce((s, c) => s + c.corpusCount, 0);
  const maxCorpus = Math.max(...BUSINESS_CATEGORIES.map((c) => c.corpusCount));

  const filteredCases = SAMPLE_CASES.filter((c) => {
    if (ms.caseCategory !== '全部' && c.category !== ms.caseCategory) return false;
    if (ms.caseSpecial !== '全部' && c.special !== ms.caseSpecial) return false;
    if (ms.caseSearch.trim()) {
      const q = ms.caseSearch.trim().toLowerCase();
      const hay = `${c.id} ${c.orig} ${c.category} ${c.special} ${c.text} ${c.bg}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  root.innerHTML = `
    <div class="summary-strip">
      <div class="metric-box">
        <div class="metric-label">核心综合价值判定公式（三维度加权）</div>
        <div class="metric-val" style="font-size: 22px;">V = w<sub>I</sub>·I + w<sub>U</sub>·U + w<sub>P</sub>·P</div>
        <div class="metric-note">高价值即时介入 · 中价值等待 A/B 类可识别候选节点 · 低价值不在眼镜端主动介入</div>
      </div>
      <div class="metric-box">
        <div class="metric-label">阶段一核心方法</div>
        <div class="metric-val" style="font-size: 21px;">直接点数分配法（100 分）</div>
        <div class="metric-note">前置三维度 1—5 分范围说明 → 直接分配 100 分（恒定总和法）→ 除以 100 得个体权重</div>
      </div>
      <div class="metric-box">
        <div class="metric-label">真实案例素材口径</div>
        <div class="metric-val">${totalCorpus} <span style="font-size:14px; font-weight:500; color:var(--text-muted);">原始条目 / 32 抽样池</span></div>
        <div class="metric-note">源自《竞品案例补充库》第 1 表（已严格排除第 3 表主动服务 ACT-*）</div>
      </div>
    </div>

    <div class="split-2">
      <div class="panel">
        <p class="section-kicker">个人偏好分层判定规则</p>
        <h2 class="section-title" style="font-size:18px;">四步优先匹配与操作系统工程边界</h2>
        <p class="section-sub">每条外部通知按以下优先顺序仅取唯一一个个人偏好分 P，不重复累加；已关闭渠道与强制紧急白名单直接遵循硬规则跳过加权。</p>

        <div class="table-scroll" style="margin-bottom: 16px;">
          <table class="data-table">
            <thead>
              <tr><th style="width:52px;" class="nowrap">顺序</th><th>匹配条件</th><th style="width:196px;" class="nowrap">个人偏好分取值</th><th style="width:68px;" class="nowrap">来源</th></tr>
            </thead>
            <tbody>
              ${PREFERENCE_PRIORITY_RULES.map((r) => `
                <tr>
                  <td class="nowrap"><strong>${r.step}</strong></td>
                  <td>
                    <div>${escapeHtml(r.condition)}</div>
                    <div class="matrix-sub">${escapeHtml(r.note)}</div>
                  </td>
                  <td class="nowrap"><strong>${escapeHtml(r.target)}</strong></td>
                  <td class="nowrap"><span class="badge">${r.source}</span></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>

        <div style="font-size:12.5px; font-weight:600; color:var(--text-secondary); margin-bottom:8px;">Android 与 Apple 操作系统真实获取边界</div>
        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr><th style="width:150px;">系统能力</th><th style="width:96px;">可用状态</th><th>真实边界说明</th></tr>
            </thead>
            <tbody>
              ${ENGINEERING_LIMITS.map((e) => `
                <tr>
                  <td><strong>${escapeHtml(e.platform)}</strong></td>
                  <td><span class="badge">${escapeHtml(e.status)}</span></td>
                  <td style="color:var(--text-secondary);">${escapeHtml(e.detail)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="panel">
        <p class="section-kicker">原始通知库分布（N = ${totalCorpus}）</p>
        <h2 class="section-title" style="font-size:18px;">8 类已校准通知业务真实案例占比</h2>
        <p class="section-sub">数据直接来自《竞品案例补充库 (2).xlsx》第 1 工作表（NOT-001 至 NOT-102），未做虚构补齐。</p>

        <div class="chart-list" style="margin-bottom: 20px;">
          ${[...BUSINESS_CATEGORIES].sort((a, b) => b.corpusCount - a.corpusCount).map((c) => {
            const wPct = (c.corpusCount / maxCorpus) * 100;
            const share = ((c.corpusCount / totalCorpus) * 100).toFixed(1);
            return `
              <div class="chart-row" title="${escapeHtml(c.name)}：${c.corpusCount} 条（占 ${share}%，来源：${c.source}）">
                <span class="chart-label">${escapeHtml(c.name)}</span>
                <div class="chart-track">
                  <div class="chart-fill" style="width:${wPct.toFixed(1)}%; background:${c.source === '设备原生' ? '#5856D6' : '#007AFF'};"></div>
                </div>
                <span class="chart-val">${c.corpusCount} 条 (${share}%)</span>
              </div>
            `;
          }).join('')}
        </div>

        <div style="display:flex; gap:14px; font-size:12px; color:var(--text-muted); padding-top:12px; border-top:1px solid var(--border); margin-bottom:20px;">
          <span><span class="dim-dot" style="background:#007AFF;"></span>第三方镜像（90 条）</span>
          <span><span class="dim-dot" style="background:#5856D6;"></span>设备原生（12 条）</span>
        </div>

        <div style="font-size:12.5px; font-weight:600; color:var(--text-secondary); margin-bottom:8px;">3—5 人认知访谈核心检查清单</div>
        <div class="table-scroll">
          <table class="data-table">
            <thead><tr><th style="width:130px;">核查项</th><th>判断标准</th></tr></thead>
            <tbody>
              ${COGNITIVE_INTERVIEW_CHECKS.map((ck) => `<tr><td><strong>${escapeHtml(ck.item)}</strong></td><td style="color:var(--text-secondary);">${escapeHtml(ck.criterion)}</td></tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <!-- 完整五级评分标准 -->
    <div class="panel">
      <div class="toolbar" style="margin-bottom:16px;">
        <div>
          <p class="section-kicker">操作化评分标准（研究文档完整版）</p>
          <h2 class="section-title" style="font-size:18px; margin-bottom:0;">三维度 1—5 分行为与事件判据</h2>
        </div>
        <div class="segmented" role="tablist">
          <button type="button" class="segmented-btn ${ms.rubricTab === 'importance' ? 'is-active' : ''}" data-rubric="importance">重要性 I</button>
          <button type="button" class="segmented-btn ${ms.rubricTab === 'urgency' ? 'is-active' : ''}" data-rubric="urgency">紧迫性 U</button>
          <button type="button" class="segmented-btn ${ms.rubricTab === 'preference' ? 'is-active' : ''}" data-rubric="preference">个人偏好 P</button>
        </div>
      </div>

      ${ms.rubricTab === 'importance' ? `
        <div class="table-scroll">
          <table class="data-table">
            <thead><tr><th style="width:92px;">分值 / 等级</th><th>具体判断标准</th><th>真实通知情境示例</th></tr></thead>
            <tbody>
              ${FULL_RUBRIC.importance.map((r) => `<tr><td><strong>${r.score} 分</strong> · ${r.level}</td><td>${escapeHtml(r.rule)}</td><td style="color:var(--text-secondary);">${escapeHtml(r.example)}</td></tr>`).join('')}
            </tbody>
          </table>
        </div>
      ` : ms.rubricTab === 'urgency' ? `
        <p class="section-sub" style="margin-bottom:12px;">量化公式：剩余可等待时间 T = 有效截止时间 − 通知到达时间 − 必要准备及处理耗时（仅用于信息价值分级，不直接等同于眼镜端延迟时长）。</p>
        <div class="table-scroll">
          <table class="data-table">
            <thead><tr><th style="width:92px;">分值 / 等级</th><th style="width:170px;">剩余可等待时间</th><th>具体判断标准</th><th>真实通知情境示例</th></tr></thead>
            <tbody>
              ${FULL_RUBRIC.urgency.map((r) => `<tr><td><strong>${r.score} 分</strong> · ${r.level}</td><td><strong>${escapeHtml(r.window)}</strong></td><td>${escapeHtml(r.rule)}</td><td style="color:var(--text-secondary);">${escapeHtml(r.example)}</td></tr>`).join('')}
            </tbody>
          </table>
        </div>
      ` : `
        <div class="table-scroll">
          <table class="data-table">
            <thead><tr><th style="width:92px;">分值 / 等级</th><th style="width:150px;">辅助理解比例</th><th>具体判断标准</th></tr></thead>
            <tbody>
              ${FULL_RUBRIC.preference.map((r) => `<tr><td><strong>${r.score} 分</strong> · ${r.level}</td><td><strong>${escapeHtml(r.ratio)}</strong></td><td>${escapeHtml(r.rule)}</td></tr>`).join('')}
            </tbody>
          </table>
        </div>
      `}
    </div>

    <!-- 专利与文献权重依据（点击展开边界说明） -->
    <div class="panel">
      <p class="section-kicker">证据溯源与对照基线</p>
      <h2 class="section-title" style="font-size:18px;">专利、国际标准与核心文献依据（点击任意行展开适用边界）</h2>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr><th style="width:240px;">依据来源</th><th>原有方法或权重设置</th><th style="width:155px;">原始场景</th><th>本研究采纳方式</th></tr>
          </thead>
          <tbody>
            ${WEIGHT_REFERENCES.map((ref, idx) => {
              const open = ms.openRefIndices.has(idx);
              return `
                <tr class="row-clickable" data-ref-toggle="${idx}">
                  <td><strong>${escapeHtml(ref.source)}</strong></td>
                  <td>${escapeHtml(ref.setting)}</td>
                  <td style="color:var(--text-secondary);">${escapeHtml(ref.scene)}</td>
                  <td>${escapeHtml(ref.adoption)}</td>
                </tr>
                <tr class="detail-row ${open ? 'is-open' : ''}">
                  <td colspan="4" style="font-size:12.5px; color:var(--text-secondary);">
                    <strong>适用边界声明：</strong>${escapeHtml(ref.boundary)}
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>

    <!-- 32 条阶段二真实通知抽样素材库（筛选、搜索、展开） -->
    <div class="panel">
      <p class="section-kicker">阶段二备查素材库</p>
      <h2 class="section-title" style="font-size:18px;">32 条清洗抽样通知素材检索（当前显示 <span id="case-count-num">${filteredCases.length}</span> / ${SAMPLE_CASES.length} 条）</h2>
      <p class="section-sub">点击任意行展开中性化补充背景、客观处理期限与可能后果；已标明原表编号与分层偏好来源。</p>

      <div class="toolbar">
        <div class="filter-chips">
          ${['全部', ...BUSINESS_CATEGORIES.map((b) => b.name)].map((cat) => `
            <button type="button" class="chip ${ms.caseCategory === cat ? 'is-active' : ''}" data-case-cat="${escapeHtml(cat)}">${escapeHtml(cat)}</button>
          `).join('')}
        </div>
        <div class="search-wrap">
          ${icon('search', 'icon')}
          <input type="search" class="search-input" id="case-search" placeholder="搜索编号、文案或情境..." value="${escapeHtml(ms.caseSearch)}" />
        </div>
      </div>

      <div class="filter-chips" style="margin-bottom: 14px;">
        <span style="font-size:12px; color:var(--text-muted); align-self:center; margin-right:4px;">特殊偏好标签：</span>
        ${['全部', '无', '特别关注联系人', '主动订阅内容', '营销推广'].map((sp) => `
          <button type="button" class="chip ${ms.caseSpecial === sp ? 'is-active' : ''}" data-case-sp="${escapeHtml(sp)}">${escapeHtml(sp)}</button>
        `).join('')}
      </div>

      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th style="width:72px;" class="nowrap">抽样号</th>
              <th style="width:94px;" class="nowrap">原编号</th>
              <th style="width:162px;" class="nowrap">业务类别</th>
              <th>改编后通知文案</th>
              <th style="width:136px;" class="nowrap">特殊偏好标签</th>
              <th style="width:68px;" class="nowrap">P 来源</th>
            </tr>
          </thead>
          <tbody id="cases-tbody">
            ${renderCaseRowsHtml(filteredCases)}
          </tbody>
        </table>
      </div>
    </div>
  `;

  root.querySelectorAll('[data-rubric]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ms.rubricTab = btn.dataset.rubric;
      renderMethodView();
    });
  });

  root.querySelectorAll('[data-ref-toggle]').forEach((row) => {
    row.addEventListener('click', () => {
      const idx = Number(row.dataset.refToggle);
      if (ms.openRefIndices.has(idx)) ms.openRefIndices.delete(idx);
      else ms.openRefIndices.add(idx);
      renderMethodView();
    });
  });

  root.querySelectorAll('[data-case-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ms.caseCategory = btn.dataset.caseCat;
      root.querySelectorAll('[data-case-cat]').forEach((b) => b.classList.toggle('is-active', b.dataset.caseCat === ms.caseCategory));
      refreshCasesTable();
    });
  });

  root.querySelectorAll('[data-case-sp]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ms.caseSpecial = btn.dataset.caseSp;
      root.querySelectorAll('[data-case-sp]').forEach((b) => b.classList.toggle('is-active', b.dataset.caseSp === ms.caseSpecial));
      refreshCasesTable();
    });
  });

  const searchEl = document.getElementById('case-search');
  if (searchEl) {
    let composing = false;
    searchEl.addEventListener('compositionstart', () => { composing = true; });
    searchEl.addEventListener('compositionend', (e) => {
      composing = false;
      ms.caseSearch = e.target.value;
      refreshCasesTable();
    });
    searchEl.addEventListener('input', (e) => {
      if (composing) return;
      ms.caseSearch = e.target.value;
      refreshCasesTable();
    });
  }

  bindCaseRowToggles();
}

function getFilteredCases() {
  const ms = state.methodState;
  return SAMPLE_CASES.filter((c) => {
    if (ms.caseCategory !== '全部' && c.category !== ms.caseCategory) return false;
    if (ms.caseSpecial !== '全部' && c.special !== ms.caseSpecial) return false;
    if (ms.caseSearch.trim()) {
      const q = ms.caseSearch.trim().toLowerCase();
      const hay = `${c.id} ${c.orig} ${c.category} ${c.special} ${c.text} ${c.bg}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderCaseRowsHtml(cases) {
  const ms = state.methodState;
  if (!cases.length) {
    return `<tr><td colspan="6" style="text-align:center; color:var(--text-muted); padding:28px;">未找到符合当前筛选条件的通知案例</td></tr>`;
  }
  return cases.map((c) => {
    const open = ms.openCaseIds.has(c.id);
    const badgeCls = c.special === '特别关注联系人' ? 'badge-accent' : c.special === '主动订阅内容' ? 'badge-pref' : c.special === '营销推广' ? 'badge-urgency' : '';
    return `
      <tr class="row-clickable" data-case-toggle="${c.id}">
        <td class="nowrap"><strong>${c.id}</strong></td>
        <td class="nowrap" style="color:var(--text-muted);">${c.orig}</td>
        <td class="nowrap">${escapeHtml(c.category)}</td>
        <td>${escapeHtml(c.text)}</td>
        <td class="nowrap"><span class="badge ${badgeCls}">${escapeHtml(c.special)}</span></td>
        <td class="nowrap"><span class="badge">${c.pSource}</span></td>
      </tr>
      <tr class="detail-row ${open ? 'is-open' : ''}">
        <td colspan="6">
          <dl class="detail-grid">
            <div><dt>必要客观背景</dt><dd>${escapeHtml(c.bg)}</dd></div>
            <div><dt>客观处理期限</dt><dd>${escapeHtml(c.deadline)}</dd></div>
            <div><dt>客观可能后果</dt><dd>${escapeHtml(c.consequence)}</dd></div>
          </dl>
        </td>
      </tr>
    `;
  }).join('');
}

function refreshCasesTable() {
  const filtered = getFilteredCases();
  const countEl = document.getElementById('case-count-num');
  if (countEl) countEl.textContent = String(filtered.length);
  const tbody = document.getElementById('cases-tbody');
  if (tbody) tbody.innerHTML = renderCaseRowsHtml(filtered);
  bindCaseRowToggles();
}

function bindCaseRowToggles() {
  const ms = state.methodState;
  document.querySelectorAll('#cases-tbody [data-case-toggle]').forEach((row) => {
    row.addEventListener('click', () => {
      const id = row.dataset.caseToggle;
      if (ms.openCaseIds.has(id)) ms.openCaseIds.delete(id);
      else ms.openCaseIds.add(id);
      refreshCasesTable();
    });
  });
}

// ============================================================
// 视图 3：实时真实数据汇总（严禁任何虚构实验结果）
// ============================================================

function renderLegacyArchiveSection(legacyRecords) {
  if (!legacyRecords.length) return '';
  return `
    <div class="panel" style="margin-top: 20px;">
      <p class="section-kicker">历史预试归档（已自动隔离，不计入新版均值）</p>
      <h3 class="section-title" style="font-size:17px;">旧版摆动赋权预试记录（${legacyRecords.length} 条）</h3>
      <p class="section-sub">为保持方法口径一致，旧版摆动赋权试填数据单独归档保留，不与新版直接点数分配法数据混合统计。</p>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>编号 / 备注</th>
              <th>提交时间</th>
              <th>用时</th>
              <th>旧版原始分（I / U / P）</th>
              <th>旧版归一化权重（I / U / P）</th>
              <th>判断依据</th>
              <th style="width:52px;">操作</th>
            </tr>
          </thead>
          <tbody>
            ${[...legacyRecords].reverse().map((r) => {
              const dt = new Date(r.submitted_at);
              const ts = Number.isNaN(dt.getTime()) ? r.submitted_at : dt.toLocaleString('zh-CN', { hour12: false });
              const raw = getRecordAllocOrRaw(r);
              return `
                <tr>
                  <td>
                    <strong>${escapeHtml(r.id)}</strong>
                    <div style="font-size:12px; color:${r.respondent_name ? 'var(--text)' : 'var(--text-muted)'}; margin-top:2px;">${r.respondent_name ? escapeHtml(r.respondent_name) : '匿名'}</div>
                  </td>
                  <td style="color:var(--text-secondary); white-space:nowrap;">${escapeHtml(ts)}</td>
                  <td>${r.duration_sec}s</td>
                  <td>${raw.I} / ${raw.U} / ${raw.P}</td>
                  <td><strong>${((r.weights?.I || 0) * 100).toFixed(1)}%</strong> / <strong>${((r.weights?.U || 0) * 100).toFixed(1)}%</strong> / <strong>${((r.weights?.P || 0) * 100).toFixed(1)}%</strong></td>
                  <td style="max-width:260px; color:var(--text-secondary);">${escapeHtml(getRecordFeedback(r))}</td>
                  <td>
                    <button type="button" class="btn btn-ghost" style="padding:4px 8px;" data-del-record="${escapeHtml(r.id)}" title="删除此条归档记录">${icon('trash-2', 'icon-sm')}</button>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderDataView() {
  const root = document.getElementById('data-root');
  const allRecords = state.records;
  const records = allRecords.filter(isCurrentMethodRecord);
  const legacyRecords = allRecords.filter((r) => !isCurrentMethodRecord(r));

  if (!records.length) {
    root.innerHTML = `
      <div class="summary-strip">
        <div class="metric-box">
          <div class="metric-label">新版预研究进度（直接点数分配法）</div>
          <div class="metric-val">0 <span style="font-size:15px; color:var(--text-muted); font-weight:500;">/ 20 份目标</span></div>
          <div class="metric-note">当前尚未采集新版真实作答数据${legacyRecords.length ? `（另有 ${legacyRecords.length} 条旧版预试记录已单独归档）` : ''}</div>
        </div>
        <div class="metric-box">
          <div class="metric-label">三维度实证权重（wI · wU · wP）</div>
          <div class="metric-val" style="color:var(--text-muted);">待实测</div>
          <div class="metric-note">未完成实验绝不填入虚构数值</div>
        </div>
        <div class="metric-box">
          <div class="metric-label">数据存储通道</div>
          <div class="metric-val" style="font-size:20px;">${state.serverAvailable ? '服务端持久化' : '浏览器本地缓存'}</div>
          <div class="metric-note">${state.serverAvailable ? '云端私有存储 / 本地导出文件自动同步' : '支持随时导出 CSV / JSON 文件'}</div>
        </div>
      </div>

      <div class="panel">
        <div class="empty-state">
          <div class="empty-icon">${icon('bar-chart-3', 'icon-lg')}</div>
          <h3>尚未收到新版预研究数据</h3>
          <p>
            为确保研究数据的客观真实性，本页面在未完成真实作答前不预设任何模拟权重或虚构图表。完成至少 1 份新版问卷（100 分直接分配法）提交后，系统将自动计算个体与群体权重、8 类业务偏好排序并支持一键导出。
          </p>
          <button type="button" class="btn btn-primary" id="btn-empty-goto-survey">前往问卷页开始填写</button>
        </div>
      </div>

      ${renderLegacyArchiveSection(legacyRecords)}
    `;
    const btn = document.getElementById('btn-empty-goto-survey');
    if (btn) btn.addEventListener('click', () => switchView('survey'));
    root.querySelectorAll('[data-del-record]').forEach((b) => {
      b.addEventListener('click', () => {
        if (confirm('确定删除这条归档记录吗？')) deleteRecord(b.dataset.delRecord);
      });
    });
    return;
  }

  const wStats = {
    I: statsSummary(records.map((r) => r.weights?.I)),
    U: statsSummary(records.map((r) => r.weights?.U)),
    P: statsSummary(records.map((r) => r.weights?.P))
  };
  const durStats = statsSummary(records.map((r) => r.duration_sec));
  const topCounts = { I: 0, U: 0, P: 0, tie: 0 };
  records.forEach((r) => {
    const alloc = getRecordAllocOrRaw(r);
    const entries = [
      ['I', Number(alloc.I) || 0],
      ['U', Number(alloc.U) || 0],
      ['P', Number(alloc.P) || 0]
    ];
    const maxVal = Math.max(...entries.map(([, v]) => v));
    const winners = entries.filter(([, v]) => v === maxVal);
    if (winners.length === 1) topCounts[winners[0][0]]++;
    else topCounts.tie++;
  });

  const bizStats = BUSINESS_CATEGORIES.map((b) => ({
    ...b,
    stat: statsSummary(records.map((r) => Number(r.q5_1?.[b.key])).filter((x) => !Number.isNaN(x)))
  })).sort((a, b) => (b.stat?.mean || 0) - (a.stat?.mean || 0));

  const spStats = SPECIAL_PREFERENCES.map((s) => {
    const naCount = records.filter((r) => r.q5_2?.[s.key] === 'NA').length;
    const nums = records.map((r) => r.q5_2?.[s.key]).filter((v) => typeof v === 'number');
    return { ...s, naCount, stat: statsSummary(nums) };
  });

  root.innerHTML = `
    <div class="toolbar">
      <div>
        <h2 class="section-title" style="font-size:20px; margin-bottom:2px;">实时预研究数据汇总（直接点数分配法 · N = ${records.length}）</h2>
        <p class="section-sub" style="margin-bottom:0;">所有指标均由新版真实答卷实时计算，不含任何虚构数据${legacyRecords.length ? `，且已隔离 ${legacyRecords.length} 条旧版摆动赋权预试记录` : ''}。</p>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <button type="button" class="btn btn-secondary" id="btn-export-csv">${icon('download', 'icon-sm')} 导出 Excel CSV</button>
        <button type="button" class="btn btn-secondary" id="btn-export-json">${icon('file-text', 'icon-sm')} 导出 JSON</button>
      </div>
    </div>

    <div class="summary-strip">
      <div class="metric-box">
        <div class="metric-label">已回收新版答卷 / 目标</div>
        <div class="metric-val">${records.length} <span style="font-size:15px; color:var(--text-muted); font-weight:500;">/ 20 份</span></div>
        <div class="metric-note">中位作答用时：${durStats ? Math.round(durStats.median) : '-'} 秒（范围 ${Math.min(...records.map((r) => r.duration_sec))}—${Math.max(...records.map((r) => r.duration_sec))} 秒）</div>
      </div>
      <div class="metric-box">
        <div class="metric-label">当前群体均值权重（I · U · P）</div>
        <div class="metric-val" style="font-size:21px;">
          ${(wStats.I.mean * 100).toFixed(1)}% · ${(wStats.U.mean * 100).toFixed(1)}% · ${(wStats.P.mean * 100).toFixed(1)}%
        </div>
        <div class="metric-note">按每位被试分配分数除以 100 后求群体均值</div>
      </div>
      <div class="metric-box">
        <div class="metric-label">最高分维度归属频次</div>
        <div class="metric-val" style="font-size:18px;">
          重要 ${topCounts.I} · 紧迫 ${topCounts.U} · 偏好 ${topCounts.P}${topCounts.tie ? ` · 并列 ${topCounts.tie}` : ''}
        </div>
        <div class="metric-note">反映各维度获得最高分数的频次分布</div>
      </div>
    </div>

    <div class="split-2">
      <div class="panel">
        <p class="section-kicker">直接点数分配结果（恒定总和 100 分）</p>
        <h3 class="section-title" style="font-size:17px;">三维度权重均值与离散区间</h3>
        <p class="section-sub">实心条为群体均值，圆点为每位参与者的个体权重，虚线为三维等权基准（33.3%）。</p>
        <div class="chart-list">
          ${['I', 'U', 'P'].map((k) => {
            const dim = DIMENSIONS[k];
            const st = wStats[k];
            const pct = (st.mean * 100).toFixed(1);
            const dots = records.map((r) => {
              const x = ((r.weights?.[k] || 0) * 100).toFixed(1);
              return `<span title="${escapeHtml(r.respondent_name || r.id)}: ${x}%" style="position:absolute; left:calc(${x}% - 4px); top:1px; width:8px; height:8px; border-radius:999px; background:#FFFFFF; border:2px solid ${dim.color};"></span>`;
            }).join('');
            return `
              <div>
                <div class="chart-row" style="grid-template-columns: 96px 1fr 140px;">
                  <span class="chart-label"><span class="dim-dot" style="background:${dim.color};"></span>${dim.name}</span>
                  <div class="chart-track" style="height:10px; overflow:visible;">
                    <span title="三维等权基线 33.3%" style="position:absolute; left:33.33%; top:-4px; bottom:-4px; width:1px; border-left:1px dashed rgba(0,0,0,0.28);"></span>
                    <div class="chart-fill" style="width:${pct}%; background:${dim.color}; opacity:0.85;"></div>
                    ${dots}
                  </div>
                  <span class="chart-val">${pct}% <span style="font-weight:400; color:var(--text-muted);">(±${(st.sd * 100).toFixed(1)}%)</span></span>
                </div>
                <div style="font-size:11.5px; color:var(--text-muted); margin:4px 0 0 108px;">
                  中位数 ${(st.median * 100).toFixed(1)}% · 四分位距 ${(st.q25 * 100).toFixed(1)}%—${(st.q75 * 100).toFixed(1)}%
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <div class="panel">
        <p class="section-kicker">个人偏好均值排序（1—5 分）</p>
        <h3 class="section-title" style="font-size:17px;">8 类基础业务与 3 项特殊偏好分布</h3>
        <div class="chart-list" style="margin-bottom:18px;">
          ${bizStats.map((b) => {
            const m = b.stat?.mean || 0;
            return `
              <div class="chart-row">
                <span class="chart-label">${escapeHtml(b.name)}</span>
                <div class="chart-track"><div class="chart-fill" style="width:${(m / 5 * 100).toFixed(1)}%;"></div></div>
                <span class="chart-val">${m.toFixed(2)} 分</span>
              </div>
            `;
          }).join('')}
        </div>
        <div style="font-size:12px; font-weight:600; color:var(--text-secondary); padding-top:12px; border-top:1px solid var(--border); margin-bottom:10px;">Q5-2 特定发送者与内容特征</div>
        <div class="chart-list">
          ${spStats.map((s) => {
            const m = s.stat ? s.stat.mean : null;
            return `
              <div class="chart-row">
                <span class="chart-label">${escapeHtml(s.name)}</span>
                <div class="chart-track"><div class="chart-fill" style="width:${m !== null ? (m / 5 * 100).toFixed(1) : 0}%; background:#34C759;"></div></div>
                <span class="chart-val">${m !== null ? m.toFixed(2) + ' 分' : '全不适用'}${s.naCount ? ` · NA:${s.naCount}` : ''}</span>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    </div>

    <div class="panel">
      <p class="section-kicker">逐份原始记录</p>
      <h3 class="section-title" style="font-size:17px;">新版真实作答明细（共 ${records.length} 条）</h3>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>编号 / 备注</th>
              <th>提交时间</th>
              <th>用时</th>
              <th>100 分分配（重要 / 紧迫 / 偏好）</th>
              <th>个体权重（I / U / P）</th>
              <th>Q7 判断依据与反馈</th>
              <th style="width:52px;">操作</th>
            </tr>
          </thead>
          <tbody>
            ${[...records].reverse().map((r) => {
              const dt = new Date(r.submitted_at);
              const ts = Number.isNaN(dt.getTime()) ? r.submitted_at : dt.toLocaleString('zh-CN', { hour12: false });
              const alloc = getRecordAllocOrRaw(r);
              return `
                <tr>
                  <td>
                    <strong>${escapeHtml(r.id)}</strong>
                    <div style="font-size:12px; color:${r.respondent_name ? 'var(--text)' : 'var(--text-muted)'}; margin-top:2px;">${r.respondent_name ? escapeHtml(r.respondent_name) : '匿名'}</div>
                  </td>
                  <td style="color:var(--text-secondary); white-space:nowrap;">${escapeHtml(ts)}</td>
                  <td>${r.duration_sec}s</td>
                  <td><strong>${alloc.I}</strong> / <strong>${alloc.U}</strong> / <strong>${alloc.P}</strong></td>
                  <td>${((r.weights?.I || 0) * 100).toFixed(0)}% / ${((r.weights?.U || 0) * 100).toFixed(0)}% / ${((r.weights?.P || 0) * 100).toFixed(0)}%</td>
                  <td style="max-width:260px; color:var(--text-secondary);">${escapeHtml(getRecordFeedback(r))}</td>
                  <td>
                    <button type="button" class="btn btn-ghost" style="padding:4px 8px;" data-del-record="${escapeHtml(r.id)}" title="删除此条记录">${icon('trash-2', 'icon-sm')}</button>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>

    ${renderLegacyArchiveSection(legacyRecords)}
  `;

  document.getElementById('btn-export-csv').addEventListener('click', () => {
    if (state.serverAvailable) {
      window.location.href = '/api/export.csv';
    } else {
      triggerDownload('a5-1-value-survey-responses.csv', buildCsvText(records), 'text/csv;charset=utf-8');
    }
  });

  document.getElementById('btn-export-json').addEventListener('click', () => {
    triggerDownload('a5-1-value-survey-responses.json', JSON.stringify(records, null, 2), 'application/json;charset=utf-8');
  });

  root.querySelectorAll('[data-del-record]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (confirm('确定删除这条记录吗？')) {
        deleteRecord(btn.dataset.delRecord);
      }
    });
  });
}

// Bootstrap
async function init() {
  initTopbar();
  renderSurveyStage();
  await syncPendingLocalRecords();
  if (!IS_PARTICIPANT_MODE) {
    await loadRecords();
  }
}

init();
