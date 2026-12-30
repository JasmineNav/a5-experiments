const PAGE_ID = `sl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const appEl = document.getElementById('app');
const topMetaEl = document.getElementById('topMeta');
const progressFillEl = document.getElementById('progressFill');

const ICONS = {
  arrowRight:
    '<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>',
  arrowRightMd:
    '<svg class="icon icon-md" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>',
  bell:
    '<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/></svg>',
  clock:
    '<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>',
  bellOff:
    '<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M17 17H4a1 1 0 0 1-.74-1.673C4.59 13.956 6 12.499 6 8a6 6 0 0 1 .258-1.742"/><path d="m2 2 20 20"/><path d="M8.668 3.01A6 6 0 0 1 18 8c0 2.687.77 4.653 1.707 6.05"/></svg>',
  layersMd:
    '<svg class="icon icon-md" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z"/><path d="M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12"/><path d="M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17"/></svg>',
  externalLink:
    '<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>',
  fileText:
    '<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/></svg>',
};

const state = {
  sessionId: new URLSearchParams(location.search).get('session') || '',
  view: null,
  meta: null,
  sessions: [],
  busy: false,
  error: '',
  dismissToast: '',
  contextUnlocked: false,
  contextTimerId: null,
  contextTrialKey: '',
  rowFirstInputSentKey: '',
  shownEventSentKey: '',
  editingStageKey: '',
  editingRowIndex: null,
  evalTrialKey: '',
  evalPart: 1,
  evalDraft: {},
  tlxDraft: {},
};

function clientTiming() {
  return {
    page_id: PAGE_ID,
    mono_ms: Number(performance.now().toFixed(2)),
    wall_ms: Date.now(),
  };
}

function makeEventId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`);
  return data;
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function calcProgress(view) {
  if (!view) return 0;
  if (view.phase === 'INTRO') return 4;
  if (view.phase === 'NASA_TLX') return 94;
  if (view.phase === 'COMPLETED') return 100;
  const total = (view.total_formal_trials || 9) + 1;
  const pct = ((view.current_trial_index + 0.5) / total) * 88 + 4;
  return Math.min(92, Math.max(6, Math.round(pct)));
}

function fireClientEventOnce(key, kind, trialIndex, stageIndex = null, rowIndex = null) {
  if (!state.sessionId || state.shownEventSentKey === key) return;
  state.shownEventSentKey = key;
  void api(`/api/sessions/${state.sessionId}/client-event`, {
    method: 'POST',
    body: JSON.stringify({
      event_id: makeEventId('ce'),
      kind,
      trial_index: trialIndex,
      stage_index: stageIndex,
      row_index: rowIndex,
      client: clientTiming(),
    }),
  }).catch(() => {});
}

// ---------- Global Capture-Phase Escape Listener (Never Clears Focus/Input) ----------
let lastEscMono = 0;
window.addEventListener(
  'keydown',
  (ev) => {
    if (ev.key !== 'Escape' || ev.repeat) return;
    if (!state.sessionId || !state.view) return;
    const phase = state.view.phase;
    if (!['TRIAL_STAGE1', 'TRIAL_TRANSITION', 'TRIAL_STAGE2', 'TRIAL_EVAL'].includes(phase)) return;

    const now = performance.now();
    if (now - lastEscMono < 150) return;
    lastEscMono = now;

    ev.preventDefault();
    ev.stopPropagation();

    const timing = clientTiming();
    const trialIndex = state.view.current_trial_index;
    // 重置当前行首次输入标记，确保关闭眼镜通知后的恢复输入被准确记录
    state.rowFirstInputSentKey = '';

    void api(`/api/sessions/${state.sessionId}/dismiss`, {
      method: 'POST',
      body: JSON.stringify({
        event_id: makeEventId('esc'),
        trial_index: trialIndex,
        client: timing,
      }),
    })
      .then((res) => {
        if (res.view) state.view = res.view;
        if (
          res.status === 'dismiss_confirm_accepted' ||
          res.status === 'confirmed' ||
          res.status === 'already_dismissed'
        ) {
          state.dismissToast = '已关闭眼镜通知';
        } else if (res.status === 'no_message_for_trial' || res.status === 'no_active_message') {
          state.dismissToast = '当前无待关闭通知';
        } else if (res.status === 'dismiss_after_hidden') {
          state.dismissToast = '眼镜通知已自动隐藏';
        } else {
          state.dismissToast = '已记录按键';
        }
        renderTopbar();
        setTimeout(() => {
          state.dismissToast = '';
          renderTopbar();
        }, 2000);
      })
      .catch(() => {});
  },
  true,
);

function renderTopbar() {
  const v = state.view;
  if (!v) {
    topMetaEl.innerHTML = `<a class="btn btn-ghost" href="/admin">主试控制台 ${ICONS.externalLink}</a>`;
    progressFillEl.style.width = '0%';
    return;
  }
  progressFillEl.style.width = `${calcProgress(v)}%`;

  const trialChip =
    v.phase === 'INTRO'
      ? '实验说明'
      : v.phase === 'NASA_TLX'
        ? '任务负荷评价'
        : v.phase === 'COMPLETED'
          ? '已完成'
          : v.is_practice
            ? '练习试次'
            : `试次 ${v.current_trial_index} / ${v.total_formal_trials}`;

  const toastHtml = state.dismissToast
    ? `<span class="meta-chip"><span class="status-dot ok"></span>${escapeHtml(state.dismissToast)}</span>`
    : '';

  topMetaEl.innerHTML = `
    ${toastHtml}
    <span class="meta-chip subtle">${escapeHtml(v.participant_id)}</span>
    <span class="meta-chip subtle">${escapeHtml(trialChip)}</span>
    <span class="meta-chip subtle"><kbd>Esc</kbd> 关闭眼镜通知</span>
  `;
}

// ---------- Landing ----------
function renderLanding() {
  const m = state.meta;
  const pidOptions = (m?.allowed_participants || ['P01', 'P02', 'P03', 'P04', 'P05', 'TEST'])
    .map((p) => `<option value="${p}">${p === 'TEST' ? 'TEST（流程预演）' : p}</option>`)
    .join('');

  const activeSessions = (state.sessions || []).filter((s) => s.phase !== 'COMPLETED');
  const resumeHtml = activeSessions.length
    ? `
      <div class="protocol-list">
        ${activeSessions
          .slice(0, 5)
          .map(
            (s) => `
          <div class="protocol-row">
            <div class="protocol-num">${escapeHtml(s.participant_id)}</div>
            <div class="link-group">
              <span>${escapeHtml(s.session_id)}（正式进度 ${s.formal_completed}/${s.formal_total}）</span>
              <a class="btn btn-secondary btn-sm" href="/sl?session=${encodeURIComponent(s.session_id)}">继续会话</a>
            </div>
          </div>`,
          )
          .join('')}
      </div>`
    : '';

  appEl.innerHTML = `
    <div class="surface">
      <p class="eyebrow">A5 Stage 3 · Static Low-Load (SL)</p>
      <h1>静态低负荷实验入口</h1>
      <p class="lead">活动物料数量加总与登记任务（两位数加一位数、无进位）。请选择被试编号开启新会话，或直接从主试控制台创建会话。</p>
      ${m?.device_problem ? `<div class="banner-err">${escapeHtml(m.device_problem)}</div>` : ''}
      ${state.error ? `<div class="banner-err">${escapeHtml(state.error)}</div>` : ''}
      <div class="form-inline actions-bottom">
        <div class="field">
          <label class="field-label" for="landPid">被试编号</label>
          <select id="landPid" class="select-input">${pidOptions}</select>
        </div>
        <button id="startSlBtn" class="btn btn-primary" ${state.busy || Boolean(m?.device_problem) ? 'disabled' : ''}>开始实验 ${ICONS.arrowRight}</button>
        <a class="btn btn-secondary" href="/admin">主试控制台 ${ICONS.externalLink}</a>
      </div>
      ${resumeHtml}
    </div>
  `;

  document.getElementById('startSlBtn')?.addEventListener('click', async () => {
    const pid = document.getElementById('landPid').value;
    state.busy = true;
    state.error = '';
    renderLanding();
    try {
      const res = await api('/api/sessions', {
        method: 'POST',
        body: JSON.stringify({ participant_id: pid }),
      });
      history.replaceState(null, '', `/sl?session=${encodeURIComponent(res.session_id)}`);
      state.sessionId = res.session_id;
      state.view = res.view;
      state.busy = false;
      render();
    } catch (err) {
      state.busy = false;
      state.error = err.message;
      renderLanding();
    }
  });
}

// ---------- Intro (Role Card & Instructions) ----------
function renderIntro(v) {
  const rc = v.role_card || { title: '任务背景', paragraphs: [], instructions: [] };
  const bgHtml = (rc.paragraphs || []).map((p) => `<p>${escapeHtml(p)}</p>`).join('');
  const listHtml = (rc.instructions || [])
    .map(
      (item, idx) => `
      <div class="protocol-row">
        <div class="protocol-num">0${idx + 1}</div>
        <div>
          <div class="protocol-title">${escapeHtml(item.title)}</div>
          <div class="protocol-desc">${escapeHtml(item.desc)}</div>
        </div>
      </div>`,
    )
    .join('');

  appEl.innerHTML = `
    <div class="surface">
      <p class="eyebrow">Experiment Protocol · 统一角色卡与操作说明</p>
      <h1>活动物料数量加总与登记任务</h1>
      <div class="tlx-intro-stack">${bgHtml}</div>
      <h2>操作说明</h2>
      <div class="protocol-list">${listHtml}</div>
      ${state.error ? `<div class="banner-err">${escapeHtml(state.error)}</div>` : ''}
      <div class="actions">
        <button id="introNextBtn" class="btn btn-primary" ${state.busy ? 'disabled' : ''}>我已了解规则，进入练习试次 ${ICONS.arrowRight}</button>
      </div>
    </div>
  `;

  document.getElementById('introNextBtn')?.addEventListener('click', async () => {
    state.busy = true;
    state.error = '';
    renderIntro(v);
    try {
      state.view = await api(`/api/sessions/${state.sessionId}/intro-complete`, {
        method: 'POST',
        body: JSON.stringify({ event_id: makeEventId('intro'), client: clientTiming() }),
      });
      state.busy = false;
      render();
      window.scrollTo({ top: 0, behavior: 'auto' });
    } catch (err) {
      state.busy = false;
      state.error = err.message;
      renderIntro(v);
    }
  });
}

// ---------- Trial Context ----------
function renderContext(v) {
  const trialKey = `ctx-${v.current_trial_index}`;
  fireClientEventOnce(trialKey, 'context_shown', v.current_trial_index);

  if (state.contextTrialKey !== trialKey) {
    state.contextTrialKey = trialKey;
    state.contextUnlocked = false;
    if (state.contextTimerId) clearTimeout(state.contextTimerId);
    const delay = Number(v.context_min_read_ms || 3000);
    state.contextTimerId = setTimeout(() => {
      state.contextUnlocked = true;
      const btn = document.getElementById('startStage1Btn');
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = `开始第一份清单登记 ${ICONS.arrowRight}`;
      }
    }, delay);
  }

  const label = v.is_practice ? '练习试次 · 前置情境' : `试次 ${v.current_trial_index} / ${v.total_formal_trials} · 前置情境`;

  appEl.innerHTML = `
    <div class="surface">
      <p class="eyebrow">${escapeHtml(label)}</p>
      <h1>请先阅读本轮情境背景</h1>
      <p class="lead">本轮物料主题：<strong>${escapeHtml(v.task_theme || '')}</strong>。请自然代入下方生活或工作背景，阅读完成后点击开始登记。</p>
      <div class="context-band">${escapeHtml(v.micro_context || '')}</div>
      ${state.error ? `<div class="banner-err">${escapeHtml(state.error)}</div>` : ''}
      <div class="actions">
        <button id="startStage1Btn" class="btn btn-primary" ${state.busy || !state.contextUnlocked ? 'disabled' : ''}>
          ${state.contextUnlocked ? `开始第一份清单登记 ${ICONS.arrowRight}` : '请先阅读情境背景…'}
        </button>
      </div>
    </div>
  `;

  document.getElementById('startStage1Btn')?.addEventListener('click', async () => {
    state.busy = true;
    state.error = '';
    renderContext(v);
    try {
      state.rowFirstInputSentKey = '';
      state.view = await api(`/api/sessions/${state.sessionId}/stage1-start`, {
        method: 'POST',
        body: JSON.stringify({
          event_id: makeEventId('s1'),
          trial_index: v.current_trial_index,
          client: clientTiming(),
        }),
      });
      state.busy = false;
      render();
      window.scrollTo({ top: 0, behavior: 'auto' });
    } catch (err) {
      state.busy = false;
      state.error = err.message;
      renderContext(v);
    }
  });
}

// ---------- Stage 1 & Stage 2 Inventory Table (With Same-Stage Backtrack / Revise) ----------
function renderStage(v) {
  const st = v.stage;
  if (!st) return;

  const stageKey = `${v.session_id}:${v.current_trial_index}:${st.stage_index}`;
  if (state.editingStageKey !== stageKey) {
    state.editingStageKey = stageKey;
    state.editingRowIndex = null;
  }
  if (state.editingRowIndex !== null && state.editingRowIndex >= st.current_row_index) {
    state.editingRowIndex = null;
  }

  const isStage1 = st.stage_index === 1;
  const isEditing = state.editingRowIndex !== null;
  const trialTitle = v.is_practice
    ? `练习试次 · 第${isStage1 ? '一' : '二'}份清单`
    : `试次 ${v.current_trial_index} / ${v.total_formal_trials} · 第${isStage1 ? '一' : '二'}份清单`;

  const rowsHtml = st.rows
    .map((row) => {
      const idxLabel = row.row_index + 1;
      const isRowEditing = row.state === 'locked' && state.editingRowIndex === row.row_index;
      const rowCls = isRowEditing ? 'editing' : row.state;
      let totalCell = '';

      if (isRowEditing) {
        totalCell = `
          <div class="inv-input-wrap">
            <input id="editRowInput" class="inv-input" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" value="${escapeHtml(row.submitted_value)}" aria-label="修改${escapeHtml(row.item_name)}合计数量" />
            <button id="saveEditBtn" type="button" class="btn btn-secondary btn-sm" ${state.busy ? 'disabled' : ''}>Enter 确认</button>
          </div>`;
      } else if (row.state === 'locked') {
        totalCell = `
          <div class="inv-locked-wrap">
            <span class="inv-locked-val">${escapeHtml(row.submitted_value)} ${escapeHtml(row.unit)}</span>
            <button type="button" class="btn btn-ghost btn-revert" data-edit-row="${row.row_index}" ${state.busy ? 'disabled' : ''}>修改</button>
          </div>`;
      } else if (row.state === 'active') {
        if (isEditing) {
          totalCell = '<span class="inv-pending">确认修改后继续填写</span>';
        } else {
          totalCell = `
            <div class="inv-input-wrap">
              <input id="activeRowInput" class="inv-input" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" placeholder="输入合计" aria-label="${escapeHtml(row.item_name)}合计数量" />
              <button id="confirmRowBtn" type="button" class="btn btn-secondary btn-sm" ${state.busy ? 'disabled' : ''}>Enter 确认</button>
            </div>`;
        }
      } else {
        totalCell = '<span class="inv-pending">待按序填写</span>';
      }

      return `
        <tr class="inv-row ${rowCls}">
          <td class="inv-col-idx"><span class="step-index">${idxLabel}</span></td>
          <td class="inv-col-name"><strong>${escapeHtml(row.item_name)}</strong><span class="muted">（${escapeHtml(row.unit)}）</span></td>
          <td class="inv-col-num">${row.batch1}</td>
          <td class="inv-col-num">+ ${row.batch2}</td>
          <td class="inv-col-total">${totalCell}</td>
        </tr>`;
    })
    .join('');

  const completeLabel = isStage1 ? '提交并继续' : '完成本轮任务';
  const subTip = isEditing
    ? `正在修改第 ${state.editingRowIndex + 1} 行：输入更正后的合计数量后按 Enter 确认并返回继续填写。`
    : st.all_rows_locked
      ? `本份清单全部 ${st.rows.length} 项已填写，核对无误后点击「${completeLabel}」；如需更正可点击对应行右侧的「修改」。`
      : '输入当前高亮行的合计数量后按 Enter 键确认；本清单提交前如误触，可点击对应行右侧的「修改」更正。';

  appEl.innerHTML = `
    <div class="surface">
      <div class="section-head">
        <div>
          <p class="eyebrow">${escapeHtml(trialTitle)} · ${escapeHtml(st.theme)}</p>
          <h1>${escapeHtml(st.stage_title)}</h1>
        </div>
        <span class="meta-chip subtle">已完成 ${Math.min(st.current_row_index, st.rows.length)} / ${st.rows.length} 项</span>
      </div>
      <p class="muted card-sub">${escapeHtml(subTip)}</p>

      <div class="table-wrap inv-table-wrap">
        <table class="inv-table">
          <thead>
            <tr>
              <th>序</th>
              <th>物料名称</th>
              <th>第一批</th>
              <th>第二批</th>
              <th>合计数量</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>

      ${state.error ? `<div class="banner-err">${escapeHtml(state.error)}</div>` : ''}

      <div class="actions">
        <button id="completeStageBtn" class="btn btn-primary" ${state.busy || !st.all_rows_locked || isEditing ? 'disabled' : ''}>
          ${completeLabel} ${ICONS.arrowRight}
        </button>
      </div>
    </div>
  `;

  const inputEl = document.getElementById('activeRowInput');
  const confirmBtn = document.getElementById('confirmRowBtn');
  const editInputEl = document.getElementById('editRowInput');
  const saveEditBtn = document.getElementById('saveEditBtn');
  const completeBtn = document.getElementById('completeStageBtn');

  const submitCurrentRow = async () => {
    if (state.busy || !inputEl) return;
    const raw = inputEl.value.trim();
    if (!/^\d{1,3}$/.test(raw)) {
      state.error = '请输入有效的非负整数合计数量。';
      renderStage(v);
      return;
    }
    state.busy = true;
    state.error = '';
    try {
      state.view = await api(`/api/sessions/${state.sessionId}/row-submit`, {
        method: 'POST',
        body: JSON.stringify({
          event_id: makeEventId('row'),
          trial_index: v.current_trial_index,
          stage_index: st.stage_index,
          row_index: st.current_row_index,
          value: Number(raw),
          client: clientTiming(),
        }),
      });
      state.busy = false;
      render();
    } catch (err) {
      state.busy = false;
      state.error = err.message;
      renderStage(v);
    }
  };

  const saveEditedRow = async () => {
    if (state.busy || !editInputEl || state.editingRowIndex === null) return;
    const raw = editInputEl.value.trim();
    if (!/^\d{1,3}$/.test(raw)) {
      state.error = '请输入有效的非负整数合计数量。';
      renderStage(v);
      return;
    }
    const targetRow = state.editingRowIndex;
    state.busy = true;
    state.error = '';
    try {
      state.view = await api(`/api/sessions/${state.sessionId}/row-revise`, {
        method: 'POST',
        body: JSON.stringify({
          event_id: makeEventId('rev'),
          trial_index: v.current_trial_index,
          stage_index: st.stage_index,
          row_index: targetRow,
          value: Number(raw),
          client: clientTiming(),
        }),
      });
      state.editingRowIndex = null;
      state.busy = false;
      render();
    } catch (err) {
      state.busy = false;
      state.error = err.message;
      renderStage(v);
    }
  };

  appEl.querySelectorAll('[data-edit-row]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.busy) return;
      state.editingRowIndex = Number(btn.dataset.editRow);
      state.error = '';
      renderStage(v);
    });
  });

  saveEditBtn?.addEventListener('click', () => void saveEditedRow());

  if (editInputEl) {
    editInputEl.focus();
    editInputEl.select();
    editInputEl.addEventListener('input', () => {
      const cleaned = editInputEl.value.replace(/[^\d]/g, '').slice(0, 3);
      if (editInputEl.value !== cleaned) editInputEl.value = cleaned;
    });
    editInputEl.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        void saveEditedRow();
      }
    });
  } else if (inputEl) {
    inputEl.focus();
    inputEl.addEventListener('input', () => {
      const cleaned = inputEl.value.replace(/[^\d]/g, '').slice(0, 3);
      if (inputEl.value !== cleaned) inputEl.value = cleaned;
      if (!cleaned) return;
      const fiKey = `${v.current_trial_index}-${st.stage_index}-${st.current_row_index}`;
      if (state.rowFirstInputSentKey !== fiKey) {
        state.rowFirstInputSentKey = fiKey;
        void api(`/api/sessions/${state.sessionId}/client-event`, {
          method: 'POST',
          body: JSON.stringify({
            event_id: makeEventId('fi'),
            kind: 'row_first_input',
            trial_index: v.current_trial_index,
            stage_index: st.stage_index,
            row_index: st.current_row_index,
            client: clientTiming(),
          }),
        }).catch(() => {});
      }
    });
    inputEl.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        void submitCurrentRow();
      } else if (ev.key === 'ArrowUp' && inputEl.value === '' && st.current_row_index > 0) {
        ev.preventDefault();
        state.editingRowIndex = st.current_row_index - 1;
        state.error = '';
        renderStage(v);
      }
    });
  } else if (st.all_rows_locked && completeBtn) {
    completeBtn.focus();
  }

  confirmBtn?.addEventListener('click', () => void submitCurrentRow());

  completeBtn?.addEventListener('click', async () => {
    if (state.busy || !st.all_rows_locked || state.editingRowIndex !== null) return;
    state.busy = true;
    state.error = '';
    renderStage(v);
    try {
      state.rowFirstInputSentKey = '';
      state.editingRowIndex = null;
      state.view = await api(`/api/sessions/${state.sessionId}/stage-complete`, {
        method: 'POST',
        body: JSON.stringify({
          event_id: makeEventId('stg'),
          trial_index: v.current_trial_index,
          stage_index: st.stage_index,
          client: clientTiming(),
        }),
      });
      state.busy = false;
      render();
      window.scrollTo({ top: 0, behavior: 'auto' });
    } catch (err) {
      state.busy = false;
      state.error = err.message;
      renderStage(v);
    }
  });
}

// ---------- Stage Transition ----------
function renderTransition(v) {
  fireClientEventOnce(`tr-${v.current_trial_index}`, 'transition_shown', v.current_trial_index);
  const label = v.is_practice ? '练习试次 · 阶段切换' : `试次 ${v.current_trial_index} / ${v.total_formal_trials} · 阶段切换`;

  appEl.innerHTML = `
    <div class="surface">
      <div class="center-panel">
        <div class="center-icon">${ICONS.arrowRightMd}</div>
        <p class="eyebrow">${escapeHtml(label)}</p>
        <h1>第一份清单已提交</h1>
        <p class="lead center-lead">若眼镜端此刻出现通知，请先阅读并按 <kbd>Esc</kbd> 键关闭，再点击下方按钮继续完成下一份清单。</p>
        ${state.error ? `<div class="banner-err">${escapeHtml(state.error)}</div>` : ''}
        <button id="startStage2Btn" class="btn btn-primary" ${state.busy ? 'disabled' : ''}>进入第二阶段 ${ICONS.arrowRight}</button>
      </div>
    </div>
  `;

  document.getElementById('startStage2Btn')?.addEventListener('click', async () => {
    state.busy = true;
    state.error = '';
    renderTransition(v);
    try {
      state.rowFirstInputSentKey = '';
      state.view = await api(`/api/sessions/${state.sessionId}/stage2-start`, {
        method: 'POST',
        body: JSON.stringify({
          event_id: makeEventId('s2'),
          trial_index: v.current_trial_index,
          client: clientTiming(),
        }),
      });
      state.busy = false;
      render();
      window.scrollTo({ top: 0, behavior: 'auto' });
    } catch (err) {
      state.busy = false;
      state.error = err.message;
      renderTransition(v);
    }
  });
}

// ---------- Shared Likert & Radio Helpers (Identical to SH) ----------
function renderLikertButtons(name, options, selectedVal) {
  return `
    <div class="likert-grid">
      ${options
        .map(
          (opt) => `
        <button type="button" class="likert-btn${selectedVal === opt.value ? ' selected' : ''}" data-likert="${escapeHtml(name)}" data-val="${opt.value}">
          <span class="likert-num">${opt.value}</span>
          <span class="likert-label">${escapeHtml(opt.label)}</span>
        </button>`,
        )
        .join('')}
    </div>`;
}

function renderRadioRows(groupKey, options, selectedValue, withLetterPrefix = false) {
  return `
    <div class="radio-list">
      ${options
        .map((opt, idx) => {
          const val = opt.code ?? opt.value ?? opt;
          const rawLabel = opt.label ?? opt;
          const label = withLetterPrefix ? `${String.fromCharCode(65 + idx)}. ${rawLabel}` : rawLabel;
          const isSel = selectedValue === val;
          return `
            <button
              type="button"
              class="radio-row${isSel ? ' selected' : ''}"
              data-radio="${escapeHtml(groupKey)}"
              data-val="${escapeHtml(val)}"
            >
              <span class="radio-circle"><span class="radio-dot"></span></span>
              <span>${escapeHtml(label)}</span>
            </button>`;
        })
        .join('')}
    </div>`;
}

// ---------- Two-Part Anti-Spoiler Trial Evaluation (Identical Style to SH) ----------
function renderEval(v) {
  const ep = v.eval_prompt;
  if (!ep) return;

  const evalKey = `${v.session_id}:${v.current_trial_index}`;
  fireClientEventOnce(`ev:${evalKey}`, 'eval_shown', v.current_trial_index);
  if (state.evalTrialKey !== evalKey) {
    state.evalTrialKey = evalKey;
    state.evalPart = 1;
    state.evalDraft = {};
    state.error = '';
  }

  const d = state.evalDraft;
  const showQ21 = Boolean(ep.part1.q2_1_eligible && d.q2_awareness === 'seen_clear' && ep.part1.q2_1);

  if (state.evalPart === 1) {
    appEl.innerHTML = `
      <div class="surface">
        <div class="part-head">
          <p class="eyebrow">${v.is_practice ? 'Practice Evaluation' : `Trial ${v.current_trial_index} Evaluation`}</p>
          <span class="part-step-tag">第 1 / 2 部分</span>
        </div>
        <h1>第一部分 · 任务体验评价</h1>
        <p class="lead">请先根据刚才完成物料登记时的实际感受回答以下问题。确认后将进入第二部分查看本轮通知处理方式。</p>

        <div class="question-block">
          <p class="q-title"><span class="q-code">Q1</span>${escapeHtml(ep.part1.q1.question)}</p>
          <div class="q-spacer"></div>
          ${renderLikertButtons('q1_interference', ep.part1.q1.options, d.q1_interference)}
        </div>

        <div class="question-block">
          <p class="q-title"><span class="q-code">Q2</span>${escapeHtml(ep.part1.q2.question)}</p>
          <div class="q-spacer"></div>
          ${renderRadioRows('q2_awareness', ep.part1.q2.options, d.q2_awareness)}
        </div>

        ${
          showQ21
            ? `<div class="question-block adaptive-sub">
                <p class="q-title"><span class="q-code">Q2-1</span>${escapeHtml(ep.part1.q2_1.question)}</p>
                <p class="q-desc">请根据刚才在眼镜上看到的通知内容作答。</p>
                ${renderRadioRows('q2_1_choice', ep.part1.q2_1.options, d.q2_1_choice, true)}
              </div>`
            : ''
        }

        ${state.error ? `<div class="banner-err">${escapeHtml(state.error)}</div>` : ''}

        <div class="actions">
          <button id="toPart2Btn" class="btn btn-primary" ${state.busy ? 'disabled' : ''}>继续：通知处理方式评价 ${ICONS.arrowRight}</button>
        </div>
      </div>
    `;

    appEl.querySelectorAll('[data-likert="q1_interference"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.evalDraft.q1_interference = Number(btn.dataset.val);
        state.error = '';
        renderEval(v);
      });
    });

    appEl.querySelectorAll('[data-radio="q2_awareness"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.evalDraft.q2_awareness = btn.dataset.val;
        if (btn.dataset.val !== 'seen_clear') state.evalDraft.q2_1_choice = null;
        state.error = '';
        renderEval(v);
      });
    });

    appEl.querySelectorAll('[data-radio="q2_1_choice"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.evalDraft.q2_1_choice = btn.dataset.val;
        state.error = '';
        renderEval(v);
      });
    });

    document.getElementById('toPart2Btn')?.addEventListener('click', () => {
      if (!d.q1_interference) {
        state.error = '请先回答 Q1：任务过程中受到的干扰程度。';
        renderEval(v);
        return;
      }
      if (!d.q2_awareness) {
        state.error = '请先回答 Q2：是否在眼镜上看到了新通知。';
        renderEval(v);
        return;
      }
      if (showQ21 && !d.q2_1_choice) {
        state.error = '请先完成 Q2-1 关键信息获取题。';
        renderEval(v);
        return;
      }
      state.error = '';
      state.evalPart = 2;
      fireClientEventOnce(`evp2:${evalKey}`, 'eval_part2_shown', v.current_trial_index);
      renderEval(v);
      window.scrollTo({ top: 0, behavior: 'auto' });
    });
    return;
  }

  // Part 2: Reveal notification & handling strategy (Identical disclosure panel to SH)
  const stratIcon = ep.strategy === 'ET0' ? ICONS.bell : ep.strategy === 'ET2' ? ICONS.clock : ICONS.bellOff;
  const nextLabel = v.is_practice
    ? '结束练习，进入第 1 正式试次'
    : v.current_trial_index < v.total_formal_trials
      ? '提交并进入下一试次'
      : '提交并进入任务负荷问卷';

  appEl.innerHTML = `
    <div class="surface">
      <div class="part-head">
        <p class="eyebrow">${v.is_practice ? 'Practice Evaluation' : `Trial ${v.current_trial_index} Evaluation`}</p>
        <span class="part-step-tag">第 2 / 2 部分</span>
      </div>
      <h1>第二部分 · 通知处理方式评价</h1>
      <p class="lead">请阅读以下本轮完整通知内容及处理方式，结合刚才的物料登记任务进行评价。</p>

      <div class="disclosure-panel">
        <div class="disclosure-row">
          <div class="disclosure-k">${ICONS.fileText} 通知内容</div>
          <div class="disclosure-card-text">${escapeHtml(ep.part2.card_text)}</div>
        </div>
        <div class="disclosure-row">
          <div class="disclosure-k">${stratIcon} 本轮通知处理方式</div>
          <div class="disclosure-strategy-text">
            <span class="disclosure-strategy-tag">${escapeHtml(ep.part2.strategy_label)}</span>
            <span>${escapeHtml(ep.part2.strategy_description)}</span>
          </div>
        </div>
      </div>

      <div class="question-block">
        <p class="q-title"><span class="q-code">Q3</span>${escapeHtml(ep.part2.q3.question)}</p>
        <div class="q-spacer"></div>
        ${renderLikertButtons('q3_acceptability', ep.part2.q3.options, d.q3_acceptability)}
      </div>

      <div class="question-block">
        <p class="q-title"><span class="q-code">Q4</span>${escapeHtml(ep.part2.q4.question)}</p>
        <div class="q-spacer"></div>
        ${renderRadioRows('q4_preferred_strategy', ep.part2.q4.options, d.q4_preferred_strategy)}
      </div>

      ${state.error ? `<div class="banner-err">${escapeHtml(state.error)}</div>` : ''}

      <div class="actions">
        <button id="submitEvalBtn" class="btn btn-primary" ${state.busy ? 'disabled' : ''}>${nextLabel} ${ICONS.arrowRight}</button>
      </div>
    </div>
  `;

  appEl.querySelectorAll('[data-likert="q3_acceptability"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.evalDraft.q3_acceptability = Number(btn.dataset.val);
      state.error = '';
      renderEval(v);
    });
  });

  appEl.querySelectorAll('[data-radio="q4_preferred_strategy"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.evalDraft.q4_preferred_strategy = btn.dataset.val;
      state.error = '';
      renderEval(v);
    });
  });

  document.getElementById('submitEvalBtn')?.addEventListener('click', async () => {
    if (!d.q3_acceptability) {
      state.error = '请先完成 Q3 可接受程度评分。';
      renderEval(v);
      return;
    }
    if (!d.q4_preferred_strategy) {
      state.error = '请先选择 Q4 期望处理方式。';
      renderEval(v);
      return;
    }
    state.busy = true;
    state.error = '';
    renderEval(v);
    try {
      state.view = await api(`/api/sessions/${state.sessionId}/eval-submit`, {
        method: 'POST',
        body: JSON.stringify({
          event_id: makeEventId('eval'),
          trial_index: v.current_trial_index,
          q1_interference: d.q1_interference,
          q2_awareness: d.q2_awareness,
          q2_1_choice: showQ21 ? d.q2_1_choice : null,
          q3_acceptability: d.q3_acceptability,
          q4_preferred_strategy: d.q4_preferred_strategy,
          client: clientTiming(),
        }),
      });
      state.evalDraft = {};
      state.evalPart = 1;
      state.evalTrialKey = '';
      state.contextUnlocked = false;
      state.busy = false;
      render();
      window.scrollTo({ top: 0, behavior: 'auto' });
    } catch (err) {
      state.busy = false;
      state.error = err.message;
      renderEval(v);
    }
  });
}

// ---------- Complete NASA-TLX (Identical to SH) ----------
function renderNasaTlx(v) {
  const items = v.nasa_tlx_items || [];
  const draft = state.tlxDraft;

  const blocks = items
    .map(
      (item, idx) => `
      <div class="question-block">
        <p class="q-title"><span class="q-code">Q${idx + 1}</span>${escapeHtml(item.label)}</p>
        <p class="q-desc">${escapeHtml(item.question)}</p>
        ${renderLikertButtons(item.key, item.options, draft[item.key])}
      </div>`,
    )
    .join('');

  appEl.innerHTML = `
    <div class="surface">
      <p class="eyebrow">Post-Condition Workload · NASA-TLX</p>
      <h1>任务负荷评价问卷</h1>
      <div class="tlx-intro-stack">
        <p>请回顾刚才完成的全部 ${v.total_formal_trials} 轮正式任务，根据整个任务阶段的实际体验回答以下问题。</p>
        <p>请综合考虑你在任务执行过程中的感受，包括任务进行期间接收通知的体验。请不要仅依据最后一轮任务进行评价，也不需要考虑填写问卷本身带来的负担。</p>
      </div>
      ${blocks}
      ${state.error ? `<div class="banner-err">${escapeHtml(state.error)}</div>` : ''}
      <div class="actions">
        <button id="submitTlxBtn" class="btn btn-primary" ${state.busy ? 'disabled' : ''}>提交并结束本场景 ${ICONS.arrowRight}</button>
      </div>
    </div>
  `;

  appEl.querySelectorAll('[data-likert]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.tlxDraft[btn.dataset.likert] = Number(btn.dataset.val);
      state.error = '';
      renderNasaTlx(v);
    });
  });

  document.getElementById('submitTlxBtn')?.addEventListener('click', async () => {
    for (const item of items) {
      if (!state.tlxDraft[item.key]) {
        state.error = `请先完成「${item.label}」评分。`;
        renderNasaTlx(v);
        return;
      }
    }
    state.busy = true;
    state.error = '';
    renderNasaTlx(v);
    try {
      state.view = await api(`/api/sessions/${state.sessionId}/nasa-tlx`, {
        method: 'POST',
        body: JSON.stringify({
          event_id: makeEventId('tlx'),
          scores: state.tlxDraft,
          client: clientTiming(),
        }),
      });
      state.busy = false;
      render();
      window.scrollTo({ top: 0, behavior: 'auto' });
    } catch (err) {
      state.busy = false;
      state.error = err.message;
      renderNasaTlx(v);
    }
  });
}

function renderCompleted(v) {
  appEl.innerHTML = `
    <div class="surface">
      <div class="center-panel">
        <div class="center-icon">${ICONS.layersMd}</div>
        <p class="eyebrow">Session Completed</p>
        <h1>静态低负荷实验已完成</h1>
        <p class="lead center-lead">感谢配合（被试 ${escapeHtml(v.participant_id)}）。所有物料登记记录、眼镜时间戳与问卷评价均已保存。</p>
        <a class="btn btn-secondary" href="/admin">返回主试控制台 ${ICONS.externalLink}</a>
      </div>
    </div>
  `;
}

function render() {
  renderTopbar();
  if (!state.sessionId || !state.view) {
    renderLanding();
    return;
  }
  const v = state.view;
  switch (v.phase) {
    case 'INTRO':
      renderIntro(v);
      break;
    case 'TRIAL_CONTEXT':
      renderContext(v);
      break;
    case 'TRIAL_STAGE1':
    case 'TRIAL_STAGE2':
      renderStage(v);
      break;
    case 'TRIAL_TRANSITION':
      renderTransition(v);
      break;
    case 'TRIAL_EVAL':
      renderEval(v);
      break;
    case 'NASA_TLX':
      renderNasaTlx(v);
      break;
    case 'COMPLETED':
      renderCompleted(v);
      break;
    default:
      renderLanding();
  }
}

async function init() {
  try {
    const [meta, list] = await Promise.all([api('/api/meta'), api('/api/sessions')]);
    state.meta = meta;
    state.sessions = list.sessions || [];
    if (state.sessionId) {
      state.view = await api(`/api/sessions/${encodeURIComponent(state.sessionId)}/view`);
    }
  } catch (err) {
    state.error = err.message;
  }
  render();
}

void init();
