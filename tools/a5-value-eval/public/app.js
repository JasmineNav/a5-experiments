import { icon } from './icons.js';
import {
  IMPORTANCE_OPTIONS,
  URGENCY_OPTIONS,
  VALUE_LEVEL_OPTIONS,
  CODER_ORDERS,
  ITEMS_70
} from './items.js';

const DRAFT_KEY = 'a5_stage2_coder_draft_v1';
const PENDING_KEY = 'a5_stage2_coder_pending_v1';
const IS_CODER_ONLY = new URLSearchParams(window.location.search).get('mode') === 'coder';
const IS_HTTP_ORIGIN = window.location.protocol === 'http:' || window.location.protocol === 'https:';

if (IS_CODER_ONLY) {
  document.body.classList.add('mode-coder');
}

const ITEM_BY_BLIND = new Map(ITEMS_70.map((x) => [x.blindId, x]));

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function getDeckForRole(role) {
  if (CODER_ORDERS[role]) return [...CODER_ORDERS[role]];
  return shuffle(ITEMS_70.map((x) => x.blindId));
}

function createInitialDraft(role = 'coder1') {
  return {
    id: `CD-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
    startedAt: Date.now(),
    phase: 'intro', // intro | code | done
    coder_role: role,
    coder_name: '',
    deck: getDeckForRole(role),
    currentIndex: 0,
    itemShownAt: Date.now(),
    answers: {}, // { [blindId]: { importance, urgency, value_level, note, rt_ms } }
    validationMsg: '',
    submittedRecord: null
  };
}

function loadDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return createInitialDraft();
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.deck) && parsed.deck.length === 70 && parsed.phase !== 'done') {
      parsed.validationMsg = '';
      parsed.itemShownAt = Date.now();
      return parsed;
    }
  } catch {
    // ignore corrupted draft
  }
  return createInitialDraft();
}

function saveDraft() {
  try {
    if (state.draft.phase === 'done') {
      localStorage.removeItem(DRAFT_KEY);
    } else {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(state.draft));
    }
  } catch {
    // ignore storage quota errors
  }
}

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
  showToast._t = setTimeout(() => el.classList.remove('is-visible'), 2400);
}

const state = {
  activeView: 'code',
  draft: loadDraft(),
  showRubric: false,
  showNav: false,
  submissions: [],
  dataFilter: 'all', // all | review | notes | na | boundary
  dataSearch: ''
};

// ============================================================
// 提交与防丢补传机制
// ============================================================

function loadPending() {
  try {
    const raw = localStorage.getItem(PENDING_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function savePending(arr) {
  try {
    if (!arr.length) localStorage.removeItem(PENDING_KEY);
    else localStorage.setItem(PENDING_KEY, JSON.stringify(arr));
  } catch {
    // ignore
  }
}

async function postSubmissionWithRetry(payload, maxRetries = 3) {
  let lastErr = null;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      const res = await fetch('/api/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data?.ok) throw new Error(data?.error || '服务端保存失败');
      return data;
    } catch (err) {
      lastErr = err;
      if (attempt < maxRetries) await new Promise((r) => setTimeout(r, 800 * attempt));
    }
  }
  throw lastErr || new Error('提交失败');
}

async function syncPendingSubmissions() {
  if (!IS_HTTP_ORIGIN) return;
  const pending = loadPending();
  if (!pending.length) return;
  const stillPending = [];
  let synced = 0;
  for (const item of pending) {
    try {
      await postSubmissionWithRetry(item, 2);
      synced += 1;
    } catch {
      stillPending.push(item);
    }
  }
  savePending(stillPending);
  if (synced > 0) {
    showToast(`已自动补传 ${synced} 份待上传编码记录`);
    await fetchSubmissions();
  }
}

async function fetchSubmissions() {
  if (!IS_HTTP_ORIGIN || IS_CODER_ONLY) return;
  try {
    const res = await fetch('/api/responses', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    if (data?.ok && Array.isArray(data.records)) {
      state.submissions = data.records;
      if (state.activeView === 'data') renderDataView();
    }
  } catch {
    // non-fatal
  }
}

// ============================================================
// 统计工具（纯实测，零虚构）
// ============================================================

function isItemComplete(ans) {
  return Boolean(ans && ans.importance && ans.urgency && ans.value_level);
}

function countCompleted(answers = {}) {
  return ITEMS_70.reduce((acc, it) => acc + (isItemComplete(answers[it.blindId]) ? 1 : 0), 0);
}

function medianOf(nums) {
  const arr = nums.filter((n) => typeof n === 'number' && Number.isFinite(n)).sort((a, b) => a - b);
  if (!arr.length) return null;
  const m = Math.floor(arr.length / 2);
  return arr.length % 2 ? arr[m] : (arr[m - 1] + arr[m]) / 2;
}

function rangeOf(nums) {
  const arr = nums.filter((n) => typeof n === 'number' && Number.isFinite(n));
  if (arr.length < 2) return 0;
  return Math.max(...arr) - Math.min(...arr);
}

function quadraticWeightedKappa(pairs, minScore = 1, maxScore = 5) {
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
  const span = (K - 1) ** 2;
  let num = 0;
  let den = 0;
  for (let i = 0; i < K; i++) {
    for (let j = 0; j < K; j++) {
      const w = ((i - j) ** 2) / span;
      const exp = (rowSum[i] * colSum[j]) / n;
      num += w * obs[i][j];
      den += w * exp;
    }
  }
  if (den === 0) return num === 0 ? 1 : 0;
  return 1 - num / den;
}

function computeAgreementMetrics(submissions) {
  if (submissions.length < 2) {
    return { ready: false };
  }
  const maps = submissions.map((s) => {
    const m = new Map();
    for (const r of s.ratings || []) m.set(r.blind_id, r);
    return m;
  });

  const impKappas = [];
  const urgKappas = [];
  let impWithin1 = 0;
  let impPairs = 0;
  let urgWithin1 = 0;
  let urgPairs = 0;
  let valExact = 0;
  let valPairs = 0;

  for (let a = 0; a < maps.length; a++) {
    for (let b = a + 1; b < maps.length; b++) {
      const iPairs = [];
      const uPairs = [];
      for (const it of ITEMS_70) {
        const ra = maps[a].get(it.blindId);
        const rb = maps[b].get(it.blindId);
        if (!ra || !rb) continue;
        const ia = Number(ra.importance);
        const ib = Number(rb.importance);
        if (Number.isFinite(ia) && Number.isFinite(ib)) {
          iPairs.push([ia, ib]);
          impPairs += 1;
          if (Math.abs(ia - ib) <= 1) impWithin1 += 1;
        }
        if (ra.urgency !== 'NA' && rb.urgency !== 'NA') {
          const ua = Number(ra.urgency);
          const ub = Number(rb.urgency);
          if (Number.isFinite(ua) && Number.isFinite(ub)) {
            uPairs.push([ua, ub]);
            urgPairs += 1;
            if (Math.abs(ua - ub) <= 1) urgWithin1 += 1;
          }
        }
        if (ra.value_level && rb.value_level) {
          valPairs += 1;
          if (ra.value_level === rb.value_level) valExact += 1;
        }
      }
      const ik = quadraticWeightedKappa(iPairs, 1, 5);
      const uk = quadraticWeightedKappa(uPairs, 1, 5);
      if (ik !== null) impKappas.push(ik);
      if (uk !== null) urgKappas.push(uk);
    }
  }

  const avg = (arr) => (arr.length ? arr.reduce((x, y) => x + y, 0) / arr.length : null);
  return {
    ready: true,
    impKappa: avg(impKappas),
    impWithin1Rate: impPairs ? (impWithin1 / impPairs) * 100 : null,
    urgKappa: avg(urgKappas),
    urgWithin1Rate: urgPairs ? (urgWithin1 / urgPairs) * 100 : null,
    valExactRate: valPairs ? (valExact / valPairs) * 100 : null
  };
}

// ============================================================
// 渲染：编码工作台
// ============================================================

function roleLabel(role) {
  if (role === 'coder1') return '编码员 1';
  if (role === 'coder2') return '编码员 2';
  if (role === 'coder3') return '编码员 3';
  return '其他编码员';
}

function renderRubricDrawerHtml() {
  return `
    <div class="helper-drawer">
      <div class="helper-drawer-title">
        <span>操作化评分标准速查</span>
        <span style="font-weight:400; color:var(--text-muted);">暂不考虑个人兴趣，仅据当前情境与通知内容客观判断</span>
      </div>
      <div class="rubric-cols">
        <div>
          <div style="font-weight:600; margin-bottom:6px;">重要性（后果严重度与补救成本）</div>
          <ul class="rubric-list">
            ${IMPORTANCE_OPTIONS.slice().reverse().map((o) => `<li><strong>${o.label}</strong>：${o.desc}</li>`).join('')}
          </ul>
        </div>
        <div>
          <div style="font-weight:600; margin-bottom:6px;">紧迫性（剩余可等待时间）</div>
          <ul class="rubric-list">
            ${URGENCY_OPTIONS.slice().reverse().map((o) => `<li><strong>${o.label}</strong>（${o.window}）：${o.desc}</li>`).join('')}
          </ul>
        </div>
      </div>
      <div class="formula-line">
        <strong>剩余可等待时间推算口径</strong>：有效截止时间 − 当前时间 − 必要准备/步行/处理耗时（简短文字回复的几秒可忽略）。仅凭当前信息确实无法确定剩余时间时，请选择「无法判断」并在备注说明原因。
      </div>
    </div>
  `;
}

function renderIntro() {
  const d = state.draft;
  const doneCount = countCompleted(d.answers);
  return `
    <div class="panel">
      <h1 class="section-title">A5-1 阶段二：70 条通知独立编码</h1>
      <p class="section-sub">
        请在不与他人讨论的前提下，依据下方操作化标准，逐条对 70 条智能眼镜通知完成客观编码。本页面仅围绕价值等级进行打分，无需判断业务分类。
      </p>

      ${doneCount > 0 ? `
        <div class="inline-alert inline-alert-info">
          <div>
            <strong>检测到本设备有未完成的编码草稿</strong>（${escapeHtml(d.coder_name || roleLabel(d.coder_role))}，已完成 ${doneCount} / 70 条）。您可以直接继续，或清空重新开始。
          </div>
          <div style="display:flex; gap:8px; flex-shrink:0;">
            <button class="btn btn-primary btn-sm" id="btn-resume">继续编码</button>
            <button class="btn btn-secondary btn-sm" id="btn-reset-draft">清空重来</button>
          </div>
        </div>
      ` : ''}

      <ul class="premise-list">
        <li><strong>共用前提</strong>：所有通知均发生在普通工作日；除情境中特别说明的地点外，当事人正位于公司或学校的室内楼宇中。</li>
        <li><strong>彼此独立</strong>：每条通知的情境相互独立，请仅依据当前显示的文字内容与情境作答，不做额外假设。</li>
        <li><strong>盲化随机</strong>：系统按您选择的编码员槽位加载独立随机顺序，界面仅显示中性编号（N01—N70），不泄露原分组与类别。</li>
        <li><strong>实时暂存</strong>：每次点选均自动保存至本机浏览器，中途可随时暂停或关闭，重开后自动续编。</li>
      </ul>

      ${renderRubricDrawerHtml()}

      <div class="field-row">
        <div>
          <label class="field-label" for="coder-role">编码员编号</label>
          <select class="select-input" id="coder-role">
            <option value="coder1" ${d.coder_role === 'coder1' ? 'selected' : ''}>编码员 1（盲化序列 1）</option>
            <option value="coder2" ${d.coder_role === 'coder2' ? 'selected' : ''}>编码员 2（盲化序列 2）</option>
            <option value="coder3" ${d.coder_role === 'coder3' ? 'selected' : ''}>编码员 3（盲化序列 3）</option>
            <option value="other" ${d.coder_role === 'other' ? 'selected' : ''}>其他编码员（独立随机）</option>
          </select>
        </div>
        <div>
          <label class="field-label" for="coder-name">您的姓名或代号（必填）</label>
          <input class="text-input" id="coder-name" type="text" placeholder="例如：张雨欣 / Coder-A" value="${escapeHtml(d.coder_name)}" />
        </div>
      </div>

      ${d.validationMsg ? `<div class="inline-alert inline-alert-error"><span>${escapeHtml(d.validationMsg)}</span></div>` : ''}

      <div class="action-bar" style="justify-content:flex-end;">
        <button class="btn btn-primary" id="btn-start">
          <span>${doneCount > 0 ? '继续独立编码' : '开始独立编码'}</span>
          ${icon('arrow-right', 'icon-sm')}
        </button>
      </div>
    </div>
  `;
}

function renderCodeStep() {
  const d = state.draft;
  const idx = d.currentIndex;
  const blindId = d.deck[idx];
  const item = ITEM_BY_BLIND.get(blindId);
  const ans = d.answers[blindId] || {};
  const doneCount = countCompleted(d.answers);
  const pct = Math.round(((idx + 1) / 70) * 100);
  const isLast = idx === 69;

  return `
    <div class="panel">
      <div class="progress-head">
        <div>
          <strong>第 ${idx + 1} / 70 条</strong>
          <span style="margin:0 8px; color:var(--border-strong);">|</span>
          <span>编号 ${escapeHtml(blindId)}</span>
          <span style="margin:0 8px; color:var(--border-strong);">|</span>
          <span>已完成 ${doneCount} / 70</span>
        </div>
        <div class="progress-tools">
          <button class="icon-btn ${state.showRubric ? 'is-open' : ''}" id="btn-toggle-rubric" type="button">
            ${icon('info', 'icon-sm')}
            <span>评分标准</span>
          </button>
          <button class="icon-btn ${state.showNav ? 'is-open' : ''}" id="btn-toggle-nav" type="button">
            ${icon('sliders-horizontal', 'icon-sm')}
            <span>题号总览</span>
          </button>
        </div>
      </div>

      <div class="progress-track">
        <div class="progress-fill" style="width:${pct}%;"></div>
      </div>

      ${state.showRubric ? renderRubricDrawerHtml() : ''}

      ${state.showNav ? `
        <div class="helper-drawer">
          <div class="helper-drawer-title">
            <span>全部 70 题进度总览（点击题号快速跳转）</span>
            <span style="font-weight:400; color:var(--text-muted);">蓝底 = 已完成 · 橙点 = 含备注</span>
          </div>
          <div class="nav-grid">
            ${d.deck.map((bid, i) => {
              const a = d.answers[bid];
              const cls = [
                'nav-dot',
                isItemComplete(a) ? 'is-done' : '',
                i === idx ? 'is-current' : '',
                a?.note?.trim() ? 'has-note' : ''
              ].filter(Boolean).join(' ');
              return `<button class="${cls}" type="button" data-jump="${i}" title="第 ${i + 1} 条 (${bid})">${i + 1}</button>`;
            }).join('')}
          </div>
        </div>
      ` : ''}

      <!-- 纯文本刺激区：严格不加任何信息框、卡片框或配图 -->
      <div class="stimulus-plain">
        <div class="stim-eyebrow">当前情境</div>
        <p class="stim-context">${escapeHtml(item.context)}</p>
        <div class="stim-eyebrow">通知内容</div>
        <p class="stim-notice">${escapeHtml(item.text)}</p>
      </div>

      <!-- 1. 重要性 -->
      <div class="q-section">
        <div class="q-label">1. 重要性评分（1—5 分）</div>
        <p class="q-hint">仅评估错过该通知对任务目标、实际利益及既定安排的影响与补救成本（不考虑时间长短与个人兴趣）。</p>
        <div class="scale-list">
          ${IMPORTANCE_OPTIONS.map((opt) => `
            <button
              type="button"
              class="scale-btn ${ans.importance === opt.score ? 'is-selected' : ''}"
              data-field="importance"
              data-val="${opt.score}"
            >
              <span class="scale-score">${opt.label}</span>
              <span class="scale-desc">${opt.desc}</span>
            </button>
          `).join('')}
        </div>
      </div>

      <!-- 2. 紧迫性 -->
      <div class="q-section">
        <div class="q-label">2. 紧迫性评分（1—5 分）</div>
        <p class="q-hint">按剩余可等待时间（有效截止时间 − 当前时间 − 必要准备/步行/处理耗时）判断；不考虑损失大小。</p>
        <div class="scale-list">
          ${URGENCY_OPTIONS.map((opt) => `
            <button
              type="button"
              class="scale-btn ${ans.urgency === opt.score ? 'is-selected' : ''}"
              data-field="urgency"
              data-val="${opt.score}"
            >
              <span class="scale-score">${opt.label}</span>
              <span class="scale-window">${opt.window}</span>
              <span class="scale-desc">${opt.desc}</span>
            </button>
          `).join('')}
          <button
            type="button"
            class="scale-btn scale-btn-na ${ans.urgency === 'NA' ? 'is-selected' : ''}"
            data-field="urgency"
            data-val="NA"
          >
            <span class="scale-score">无法判断</span>
            <span class="scale-desc">仅凭当前通知与情境无法确定剩余可等待时间（建议在下方备注简述原因）</span>
          </button>
        </div>
      </div>

      <!-- 3. 综合信息价值等级 -->
      <div class="q-section">
        <div class="q-label">3. 综合信息价值等级</div>
        <p class="q-hint">综合该通知在智能眼镜日常场景中的整体重要性与时效要求，判定其客观价值等级。</p>
        <div class="value-trio">
          ${VALUE_LEVEL_OPTIONS.map((opt) => `
            <button
              type="button"
              class="value-btn ${ans.value_level === opt.value ? 'is-selected' : ''}"
              data-field="value_level"
              data-val="${opt.value}"
            >
              <div class="value-btn-title">${opt.label}</div>
              <p class="value-btn-desc">${opt.desc}</p>
            </button>
          `).join('')}
        </div>
      </div>

      <!-- 4. 歧义或修改备注（选填） -->
      <div class="q-section">
        <label class="q-label" for="item-note" style="display:block;">4. 歧义或修改备注（选填）</label>
        <p class="q-hint">若认为本条存在时间矛盾、情境不清、表述生硬或选“无法判断”的理由，可简短记录。</p>
        <input
          class="text-input"
          id="item-note"
          type="text"
          placeholder="无问题可留空"
          value="${escapeHtml(ans.note || '')}"
        />
      </div>

      ${d.validationMsg ? `<div class="inline-alert inline-alert-error"><span>${escapeHtml(d.validationMsg)}</span></div>` : ''}

      <div class="action-bar">
        <div style="display:flex; gap:8px;">
          <button class="btn btn-ghost" id="btn-back-intro" type="button">返回说明</button>
          <button class="btn btn-secondary" id="btn-prev" type="button" ${idx === 0 ? 'disabled' : ''}>上一条</button>
        </div>
        <div style="display:flex; gap:8px;">
          ${isLast || doneCount === 70 ? `
            <button class="btn btn-primary" id="btn-submit-all" type="button">
              ${icon('check', 'icon-sm')}
              <span>提交全部 70 条编码</span>
            </button>
          ` : `
            <button class="btn btn-primary" id="btn-next" type="button">
              <span>下一条</span>
              ${icon('arrow-right', 'icon-sm')}
            </button>
          `}
        </div>
      </div>
    </div>
  `;
}

function renderDone() {
  const rec = state.draft.submittedRecord || {};
  return `
    <div class="panel">
      <div class="center-box">
        <div class="center-mark">${icon('check', 'icon-lg')}</div>
        <h2 class="section-title">已完成并提交 70 条独立编码</h2>
        <p class="section-sub" style="max-width:520px; margin:0 auto 20px;">
          感谢您的独立编码！您的全部 70 条评分与备注已成功保存（编码员：${escapeHtml(rec.coder_name || '')}，编号：${escapeHtml(rec.id || '')}，耗时约 ${Math.max(1, Math.round((rec.duration_sec || 0) / 60))} 分钟）。
        </p>
        <div style="display:inline-flex; gap:10px; flex-wrap:wrap; justify-content:center;">
          ${!IS_CODER_ONLY ? `<button class="btn btn-primary" id="btn-go-data" type="button">查看编码汇总与一致性</button>` : ''}
          <button class="btn btn-secondary" id="btn-new-coder" type="button">开启新的编码会话</button>
        </div>
      </div>
    </div>
  `;
}

function renderCodeStage() {
  const root = document.getElementById('code-stage');
  if (!root) return;
  if (state.draft.phase === 'intro') root.innerHTML = renderIntro();
  else if (state.draft.phase === 'code') root.innerHTML = renderCodeStep();
  else root.innerHTML = renderDone();
  bindCodeStageEvents();
}

function recordItemRt(blindId) {
  const now = Date.now();
  const delta = Math.max(0, Math.min(300000, now - (state.draft.itemShownAt || now)));
  const cur = state.draft.answers[blindId] || {};
  cur.rt_ms = (cur.rt_ms || 0) + delta;
  state.draft.answers[blindId] = cur;
  state.draft.itemShownAt = now;
}

function bindCodeStageEvents() {
  const d = state.draft;

  if (d.phase === 'intro') {
    const roleEl = document.getElementById('coder-role');
    const nameEl = document.getElementById('coder-name');
    if (roleEl) {
      roleEl.addEventListener('change', () => {
        const prevCount = countCompleted(d.answers);
        d.coder_role = roleEl.value;
        if (prevCount === 0) {
          d.deck = getDeckForRole(d.coder_role);
          d.currentIndex = 0;
        }
        saveDraft();
      });
    }
    if (nameEl) {
      nameEl.addEventListener('input', () => {
        d.coder_name = nameEl.value;
        d.validationMsg = '';
        saveDraft();
      });
    }
    const startFn = () => {
      if (!d.coder_name.trim()) {
        d.validationMsg = '请先填写您的姓名或编码员代号。';
        renderCodeStage();
        return;
      }
      d.validationMsg = '';
      d.phase = 'code';
      d.itemShownAt = Date.now();
      saveDraft();
      renderCodeStage();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };
    document.getElementById('btn-start')?.addEventListener('click', startFn);
    document.getElementById('btn-resume')?.addEventListener('click', startFn);
    document.getElementById('btn-reset-draft')?.addEventListener('click', () => {
      if (!confirm('确定清空当前本机暂存的编码进度并重新开始吗？')) return;
      state.draft = createInitialDraft(d.coder_role);
      saveDraft();
      renderCodeStage();
    });
    return;
  }

  if (d.phase === 'code') {
    const blindId = d.deck[d.currentIndex];
    const ensureAns = () => {
      if (!d.answers[blindId]) d.answers[blindId] = { note: '', rt_ms: 0 };
      return d.answers[blindId];
    };

    document.getElementById('btn-toggle-rubric')?.addEventListener('click', () => {
      state.showRubric = !state.showRubric;
      renderCodeStage();
    });
    document.getElementById('btn-toggle-nav')?.addEventListener('click', () => {
      state.showNav = !state.showNav;
      renderCodeStage();
    });

    document.querySelectorAll('[data-jump]').forEach((btn) => {
      btn.addEventListener('click', () => {
        recordItemRt(blindId);
        d.currentIndex = Number(btn.dataset.jump);
        d.validationMsg = '';
        saveDraft();
        renderCodeStage();
      });
    });

    document.querySelectorAll('[data-field]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const field = btn.dataset.field;
        const raw = btn.dataset.val;
        const ans = ensureAns();
        if (field === 'importance') ans.importance = Number(raw);
        else if (field === 'urgency') ans.urgency = raw === 'NA' ? 'NA' : Number(raw);
        else if (field === 'value_level') ans.value_level = raw;
        d.validationMsg = '';
        saveDraft();
        renderCodeStage();
      });
    });

    const noteEl = document.getElementById('item-note');
    if (noteEl) {
      noteEl.addEventListener('input', () => {
        ensureAns().note = noteEl.value;
        saveDraft();
      });
    }

    document.getElementById('btn-back-intro')?.addEventListener('click', () => {
      recordItemRt(blindId);
      d.phase = 'intro';
      saveDraft();
      renderCodeStage();
    });

    document.getElementById('btn-prev')?.addEventListener('click', () => {
      if (d.currentIndex > 0) {
        recordItemRt(blindId);
        d.currentIndex -= 1;
        d.validationMsg = '';
        saveDraft();
        renderCodeStage();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });

    document.getElementById('btn-next')?.addEventListener('click', () => {
      const cur = d.answers[blindId];
      if (!isItemComplete(cur)) {
        d.validationMsg = '请完成本条的「重要性」「紧迫性」与「综合信息价值等级」三项必选评分后再进入下一条。';
        renderCodeStage();
        return;
      }
      recordItemRt(blindId);
      d.currentIndex = Math.min(69, d.currentIndex + 1);
      d.validationMsg = '';
      saveDraft();
      renderCodeStage();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    document.getElementById('btn-submit-all')?.addEventListener('click', async () => {
      recordItemRt(blindId);
      const firstMissingIdx = d.deck.findIndex((bid) => !isItemComplete(d.answers[bid]));
      if (firstMissingIdx !== -1) {
        d.currentIndex = firstMissingIdx;
        d.validationMsg = `第 ${firstMissingIdx + 1} 条（编号 ${d.deck[firstMissingIdx]}）尚未完成全部 3 项必选评分，已为您定位到该条。`;
        saveDraft();
        renderCodeStage();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      const btn = document.getElementById('btn-submit-all');
      if (btn) {
        btn.disabled = true;
        btn.textContent = '正在提交编码结果…';
      }

      const payload = {
        id: d.id,
        coder_role: d.coder_role,
        coder_name: d.coder_name.trim(),
        submitted_at: new Date().toISOString(),
        duration_sec: Math.max(1, Math.round((Date.now() - d.startedAt) / 1000)),
        ratings: d.deck.map((bid, i) => {
          const a = d.answers[bid];
          const meta = ITEM_BY_BLIND.get(bid);
          return {
            order_idx: i + 1,
            blind_id: bid,
            item_id: meta?.id || '',
            importance: a.importance,
            urgency: a.urgency,
            value_level: a.value_level,
            note: (a.note || '').trim(),
            rt_ms: a.rt_ms || 0
          };
        })
      };

      try {
        await postSubmissionWithRetry(payload, 3);
        d.phase = 'done';
        d.submittedRecord = payload;
        d.validationMsg = '';
        saveDraft();
        renderCodeStage();
        await fetchSubmissions();
        showToast('70 条编码已成功保存');
      } catch (err) {
        const pending = loadPending().filter((p) => p.id !== payload.id);
        pending.push(payload);
        savePending(pending);
        d.validationMsg = `网络提交失败（${err.message}），您的全部 70 条编码已安全暂存在本机不会丢失。请检查网络后再次点击「提交全部 70 条编码」，或刷新后将自动补传。`;
        renderCodeStage();
      }
    });
    return;
  }

  if (d.phase === 'done') {
    document.getElementById('btn-go-data')?.addEventListener('click', () => switchView('data'));
    document.getElementById('btn-new-coder')?.addEventListener('click', () => {
      state.draft = createInitialDraft('coder1');
      saveDraft();
      renderCodeStage();
    });
  }
}

// ============================================================
// 渲染：负责人汇总与一致性后台（仅非 coder 模式可见）
// ============================================================

function buildConsensusRows(submissions) {
  const labels = submissions.map((s, i) => s.coder_name || roleLabel(s.coder_role) || `编码员${i + 1}`);
  const maps = submissions.map((s) => {
    const m = new Map();
    for (const r of s.ratings || []) m.set(r.blind_id, r);
    return m;
  });

  return ITEMS_70.map((it) => {
    const entries = maps
      .map((m, i) => ({ label: labels[i], rec: m.get(it.blindId) }))
      .filter((x) => x.rec);

    const impNums = entries.map((e) => Number(e.rec.importance)).filter(Number.isFinite);
    const urgNaCnt = entries.filter((e) => e.rec.urgency === 'NA').length;
    const urgNums = entries.filter((e) => e.rec.urgency !== 'NA').map((e) => Number(e.rec.urgency)).filter(Number.isFinite);
    const vals = entries.map((e) => e.rec.value_level).filter(Boolean);

    const impMed = medianOf(impNums);
    const impRng = rangeOf(impNums);
    const urgMed = medianOf(urgNums);
    const urgRng = rangeOf(urgNums);
    const valAllAgree = vals.length >= 2 ? new Set(vals).size === 1 : true;
    const notes = entries.filter((e) => (e.rec.note || '').trim()).map((e) => `[${e.label}] ${e.rec.note.trim()}`);
    const hasUrgSplit = urgNaCnt > 0 && urgNums.length > 0;
    const needsReview = entries.length >= 2 && (impRng >= 2 || urgRng >= 2 || hasUrgSplit || !valAllAgree || notes.length > 0);

    return {
      item: it,
      entries,
      impMed,
      impRng,
      urgMed,
      urgRng,
      urgNaCnt,
      vals,
      valAllAgree,
      notes,
      needsReview
    };
  });
}

function renderMatrixHtml(rows) {
  const grid = Array.from({ length: 5 }, () => Array(5).fill(0));
  let naCount = 0;
  for (const r of rows) {
    if (!r.entries.length) continue;
    if (r.urgMed === null) {
      naCount += 1;
      continue;
    }
    const iIdx = Math.min(5, Math.max(1, Math.round(r.impMed))) - 1;
    const uIdx = Math.min(5, Math.max(1, Math.round(r.urgMed))) - 1;
    grid[iIdx][uIdx] += 1;
  }

  return `
    <div class="panel">
      <div class="toolbar" style="margin-bottom:12px;">
        <div>
          <h3 style="margin:0 0 2px; font-size:16px;">重要性 × 紧迫性二维覆盖矩阵（基于已提交编码员中位数）</h3>
          <div style="font-size:12.5px; color:var(--text-muted);">
            格子数字为落入该档位的通知条数${naCount ? `；另有 ${naCount} 条紧迫性全部被判为“无法判断”` : ''}。
          </div>
        </div>
      </div>
      <div class="table-scroll">
        <table class="matrix-grid">
          <thead>
            <tr>
              <th>重要性 ＼ 紧迫性</th>
              <th>1 分（>24h）</th>
              <th>2 分（3–24h）</th>
              <th>3 分（1–3h）</th>
              <th>4 分（5m–1h）</th>
              <th>5 分（0–5m）</th>
            </tr>
          </thead>
          <tbody>
            ${[5, 4, 3, 2, 1].map((impScore) => `
              <tr>
                <th>重要性 ${impScore} 分</th>
                ${[1, 2, 3, 4, 5].map((urgScore) => {
                  const cnt = grid[impScore - 1][urgScore - 1];
                  return `<td class="${cnt ? 'matrix-cell-num' : 'matrix-cell-zero'}">${cnt}</td>`;
                }).join('')}
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderDataView() {
  const root = document.getElementById('data-root');
  if (!root || IS_CODER_ONLY) return;

  const subs = state.submissions;
  const totalRatings = subs.reduce((acc, s) => acc + (s.ratings?.length || 0), 0);
  const metrics = computeAgreementMetrics(subs);
  const rows = buildConsensusRows(subs);
  const reviewCnt = rows.filter((r) => r.needsReview).length;
  const notesCnt = rows.filter((r) => r.notes.length > 0).length;
  const naCnt = rows.filter((r) => r.urgNaCnt > 0).length;
  const boundaryCnt = rows.filter((r) => r.item.sampleKind === '边界').length;

  const q = state.dataSearch.trim().toLowerCase();
  const filtered = rows.filter((r) => {
    if (state.dataFilter === 'review' && !r.needsReview) return false;
    if (state.dataFilter === 'notes' && !r.notes.length) return false;
    if (state.dataFilter === 'na' && !r.urgNaCnt) return false;
    if (state.dataFilter === 'boundary' && r.item.sampleKind !== '边界') return false;
    if (q) {
      const hay = `${r.item.id} ${r.item.blindId} ${r.item.categoryName} ${r.item.text} ${r.notes.join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const fmtK = (v) => (v === null || v === undefined ? '待计算' : v.toFixed(3));
  const fmtPct = (v) => (v === null || v === undefined ? '—' : `${v.toFixed(1)}%`);

  root.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">已完成编码员</div>
        <div class="kpi-val">${subs.length} / 3 人</div>
        <div class="kpi-sub">${subs.length ? subs.map((s) => escapeHtml(s.coder_name || roleLabel(s.coder_role))).join('、') : '等待编码员提交'}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">已收回编码条次</div>
        <div class="kpi-val">${totalRatings} / 210</div>
        <div class="kpi-sub">需三人复核分歧：${subs.length >= 2 ? `${reviewCnt} 条` : '待 2 人以上计算'}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">重要性一致度（加权 Kappa）</div>
        <div class="kpi-val">${metrics.ready ? fmtK(metrics.impKappa) : '待实测'}</div>
        <div class="kpi-sub">${metrics.ready ? `±1 分一致率：${fmtPct(metrics.impWithin1Rate)}` : '需至少 2 位编码员提交'}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">紧迫性 Kappa / 价值一致率</div>
        <div class="kpi-val">${metrics.ready ? `${fmtK(metrics.urgKappa)}` : '待实测'}</div>
        <div class="kpi-sub">${metrics.ready ? `价值等级完全一致率：${fmtPct(metrics.valExactRate)}` : '需至少 2 位编码员提交'}</div>
      </div>
    </div>

    ${subs.length > 0 ? `
      <div class="panel">
        <div class="toolbar">
          <h3 style="margin:0; font-size:16px;">已提交编码员列表</h3>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <a class="btn btn-primary btn-sm" href="/api/export-consensus.csv" download>导出 70 条共识与分歧 CSV</a>
            <a class="btn btn-secondary btn-sm" href="/api/export-long.csv" download>导出编码长表 CSV</a>
            <button class="btn btn-secondary btn-sm" id="btn-export-json" type="button">导出 JSON</button>
          </div>
        </div>
        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th>编码员</th>
                <th>槽位</th>
                <th>提交时间</th>
                <th>完成条数</th>
                <th>耗时</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              ${subs.map((s) => `
                <tr>
                  <td><strong>${escapeHtml(s.coder_name || '未填姓名')}</strong></td>
                  <td>${escapeHtml(roleLabel(s.coder_role))}</td>
                  <td>${escapeHtml(new Date(s.submitted_at).toLocaleString('zh-CN', { hour12: false }))}</td>
                  <td>${(s.ratings || []).length} / 70</td>
                  <td>${Math.max(1, Math.round((s.duration_sec || 0) / 60))} 分钟</td>
                  <td>
                    <button class="btn btn-ghost btn-sm" data-del-id="${escapeHtml(s.id)}" type="button" style="color:#C8231A;">删除</button>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
      ${renderMatrixHtml(rows)}
    ` : `
      <div class="panel">
        <div class="empty-state">
          <div style="font-size:16px; font-weight:600; color:var(--text); margin-bottom:6px;">尚未收到编码员提交数据</div>
          <p style="margin:0 0 14px;">点击右上角「复制纯编码员链接」发给 3 位编码员独立完成编码；本页将在收到真实数据后自动计算加权 Kappa、二维分布矩阵与分歧条目。</p>
        </div>
      </div>
    `}

    <div class="panel">
      <div class="toolbar">
        <div class="filter-pills">
          <button class="pill-btn ${state.dataFilter === 'all' ? 'is-active' : ''}" data-filter="all" type="button">全部 70 条</button>
          <button class="pill-btn ${state.dataFilter === 'review' ? 'is-active' : ''}" data-filter="review" type="button">需复核分歧 (${reviewCnt})</button>
          <button class="pill-btn ${state.dataFilter === 'notes' ? 'is-active' : ''}" data-filter="notes" type="button">含备注 (${notesCnt})</button>
          <button class="pill-btn ${state.dataFilter === 'na' ? 'is-active' : ''}" data-filter="na" type="button">含无法判断 (${naCnt})</button>
          <button class="pill-btn ${state.dataFilter === 'boundary' ? 'is-active' : ''}" data-filter="boundary" type="button">边界样本 (${boundaryCnt})</button>
        </div>
        <input
          class="text-input"
          id="data-search"
          type="search"
          placeholder="搜索编号、通知文案或备注…"
          value="${escapeHtml(state.dataSearch)}"
          style="width:240px; padding:7px 11px; font-size:13px;"
        />
      </div>

      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>编号 / 盲号</th>
              <th>通知内容</th>
              <th>重要性 (I)</th>
              <th>紧迫性 (U)</th>
              <th>价值等级</th>
              <th>状态 / 编码员备注</th>
            </tr>
          </thead>
          <tbody>
            ${filtered.map((r) => `
              <tr class="${r.needsReview ? 'row-flag' : ''}">
                <td style="white-space:nowrap;">
                  <strong>${escapeHtml(r.item.id)}</strong>
                  <div style="font-size:11.5px; color:var(--text-muted);">${escapeHtml(r.item.blindId)} · ${escapeHtml(r.item.group)}</div>
                  ${r.item.sampleKind === '边界' ? '<span class="badge badge-mid" style="margin-top:4px;">边界</span>' : ''}
                </td>
                <td style="max-width:300px;">
                  <div style="font-weight:500;">${escapeHtml(r.item.text)}</div>
                  <div style="font-size:11.5px; color:var(--text-muted); margin-top:2px;">${escapeHtml(r.item.categoryName)}</div>
                </td>
                <td>
                  ${r.entries.length ? `
                    <div><strong>中位 ${r.impMed?.toFixed(1)}</strong>${r.entries.length >= 2 ? ` <span style="color:var(--text-muted);">(差${r.impRng})</span>` : ''}</div>
                    <div style="font-size:11.5px; color:var(--text-secondary);">${r.entries.map((e) => `${escapeHtml(e.label)}:${e.rec.importance}`).join(' / ')}</div>
                  ` : '<span style="color:var(--text-muted);">—</span>'}
                </td>
                <td>
                  ${r.entries.length ? `
                    <div><strong>${r.urgMed !== null ? `中位 ${r.urgMed.toFixed(1)}` : '全无法判断'}</strong>${r.urgNaCnt ? ` <span class="badge badge-mid">NA×${r.urgNaCnt}</span>` : ''}</div>
                    <div style="font-size:11.5px; color:var(--text-secondary);">${r.entries.map((e) => `${escapeHtml(e.label)}:${e.rec.urgency === 'NA' ? 'NA' : e.rec.urgency}`).join(' / ')}</div>
                  ` : '<span style="color:var(--text-muted);">—</span>'}
                </td>
                <td>
                  ${r.entries.length ? `
                    <div style="font-size:12px;">${r.entries.map((e) => `${escapeHtml(e.label)}:${escapeHtml(e.rec.value_level)}`).join(' / ')}</div>
                  ` : '<span style="color:var(--text-muted);">—</span>'}
                </td>
                <td style="max-width:240px;">
                  ${r.entries.length >= 2
                    ? (r.needsReview ? '<span class="badge badge-high">需复核</span>' : '<span class="badge badge-low">一致</span>')
                    : ''}
                  ${r.notes.length ? `<div style="font-size:12px; color:var(--text-secondary); margin-top:4px;">${r.notes.map((n) => escapeHtml(n)).join('<br/>')}</div>` : ''}
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  root.querySelectorAll('[data-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.dataFilter = btn.dataset.filter;
      renderDataView();
    });
  });

  document.getElementById('data-search')?.addEventListener('input', (e) => {
    state.dataSearch = e.target.value;
    renderDataView();
  });

  document.getElementById('btn-export-json')?.addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state.submissions, null, 2)], { type: 'application/json;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'a5-1-coder-submissions.json';
    a.click();
    URL.revokeObjectURL(a.href);
  });

  root.querySelectorAll('[data-del-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.delId;
      if (!confirm(`确定删除编码记录 ${id} 吗？删除后无法恢复。`)) return;
      try {
        const res = await fetch(`/api/responses/${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        showToast('已删除该条编码记录');
        await fetchSubmissions();
      } catch (err) {
        showToast(`删除失败：${err.message}`);
      }
    });
  });
}

// ============================================================
// 初始化与视图切换
// ============================================================

function switchView(view) {
  if (IS_CODER_ONLY && view === 'data') return;
  state.activeView = view;
  document.querySelectorAll('.segmented-btn').forEach((b) => {
    const active = b.dataset.view === view;
    b.classList.toggle('is-active', active);
    b.setAttribute('aria-selected', String(active));
  });
  document.getElementById('view-code')?.classList.toggle('is-active', view === 'code');
  document.getElementById('view-data')?.classList.toggle('is-active', view === 'data');
  if (view === 'data') {
    fetchSubmissions();
    renderDataView();
  }
}

function initChrome() {
  const brandIcon = document.getElementById('brand-icon');
  if (brandIcon) brandIcon.innerHTML = icon('glasses', 'icon');

  const tabCode = document.getElementById('tab-code');
  if (tabCode) tabCode.innerHTML = `${icon('clipboard-list', 'icon-sm')}<span>编码工作台</span>`;

  const tabData = document.getElementById('tab-data');
  if (tabData) tabData.innerHTML = `${icon('bar-chart-3', 'icon-sm')}<span>编码汇总与一致性</span>`;

  const copyBtn = document.getElementById('btn-copy-link');
  if (copyBtn) {
    copyBtn.innerHTML = `${icon('copy', 'icon-sm')}<span>复制纯编码员链接</span>`;
    copyBtn.addEventListener('click', async () => {
      const url = `${window.location.origin}${window.location.pathname}?mode=coder`;
      try {
        await navigator.clipboard.writeText(url);
        showToast('已复制纯编码员链接（隐藏汇总后台）');
      } catch {
        prompt('请复制纯编码员链接：', url);
      }
    });
  }

  document.querySelectorAll('.segmented-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });
}

initChrome();
renderCodeStage();
syncPendingSubmissions();
if (!IS_CODER_ONLY) fetchSubmissions();
