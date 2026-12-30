const PAGE_ID = `sh-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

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
  fileText:
    '<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/></svg>',
  layersMd:
    '<svg class="icon icon-md" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z"/><path d="M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12"/><path d="M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17"/></svg>',
  externalLink:
    '<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>',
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
  stepFirstInputSentKey: '',
  shownEventSentKey: '',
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

function fireClientEventOnce(key, kind, trialIndex, stageIndex = null, stepIndex = null) {
  if (!state.sessionId || state.shownEventSentKey === key) return;
  state.shownEventSentKey = key;
  void api(`/api/sessions/${state.sessionId}/client-event`, {
    method: 'POST',
    body: JSON.stringify({
      event_id: makeEventId('ce'),
      kind,
      trial_index: trialIndex,
      stage_index: stageIndex,
      step_index: stepIndex,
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
    // 重置当步首次键入标记，确保关闭眼镜消息后的恢复输入被准确记作打断恢复点
    state.stepFirstInputSentKey = '';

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
          state.dismissToast = '已关闭眼镜消息';
        } else if (res.status === 'no_message_for_trial' || res.status === 'no_active_message') {
          state.dismissToast = '当前无待关闭消息';
        } else if (res.status === 'dismiss_after_hidden') {
          state.dismissToast = '眼镜消息已自动关闭';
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

// ---------- Topbar ----------
function renderTopbar() {
  const v = state.view;
  if (!v) {
    topMetaEl.innerHTML = `<a class="btn btn-ghost" href="/admin">主试控制台 ${ICONS.externalLink}</a>`;
    progressFillEl.style.width = '0%';
    return;
  }

  progressFillEl.style.width = `${calcProgress(v)}%`;
  const chips = [];
  chips.push(`<span class="meta-chip">${escapeHtml(v.participant_id)}</span>`);

  if (['TRIAL_CONTEXT', 'TRIAL_STAGE1', 'TRIAL_TRANSITION', 'TRIAL_STAGE2', 'TRIAL_EVAL'].includes(v.phase)) {
    const label = v.is_practice ? '练习试次' : `第 ${v.current_trial_index} / ${v.total_formal_trials} 试次`;
    chips.push(`<span class="meta-chip active">${label}</span>`);
  } else if (v.phase === 'NASA_TLX') {
    chips.push('<span class="meta-chip active">任务负荷问卷</span>');
  }

  if (['TRIAL_STAGE1', 'TRIAL_TRANSITION', 'TRIAL_STAGE2'].includes(v.phase)) {
    if (state.dismissToast) {
      chips.push(`<span class="meta-chip active">${escapeHtml(state.dismissToast)}</span>`);
    } else {
      chips.push('<span class="meta-chip">读完眼镜消息按 <kbd>Esc</kbd> 关闭</span>');
    }
  }

  topMetaEl.innerHTML = chips.join('');
}

// ---------- Reusable Likert & Radio Renderers ----------
function renderLikertButtons(scaleKey, options, selectedValue) {
  return `
    <div class="likert-grid">
      ${options
        .map(
          (opt) => `
        <button
          type="button"
          class="likert-btn ${selectedValue === opt.value ? 'selected' : ''}"
          data-likert="${escapeHtml(scaleKey)}"
          data-val="${opt.value}"
        >
          <span class="likert-num">${opt.value}</span>
          <span class="likert-label">${escapeHtml(opt.label)}</span>
        </button>`,
        )
        .join('')}
    </div>`;
}

function renderRadioRows(groupKey, options, selectedValue) {
  return `
    <div class="radio-list">
      ${options
        .map((opt) => {
          const val = opt.code ?? opt.value ?? opt;
          const label = opt.label ?? opt;
          const isSel = selectedValue === val;
          return `
            <button
              type="button"
              class="radio-row ${isSel ? 'selected' : ''}"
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

// ---------- Screen Renderers ----------
function renderLauncher() {
  const options = (state.meta?.allowed_participants || ['P01', 'P02', 'P03', 'P04', 'P05', 'P06', 'P07', 'P08', 'P09', 'P10', 'TEST'])
    .map((p) => `<option value="${p}">${p === 'TEST' ? 'TEST（流程预演）' : p}</option>`)
    .join('');

  const recentRows = (state.sessions || [])
    .slice(0, 6)
    .map(
      (s) => `
      <tr>
        <td><strong>${escapeHtml(s.participant_id)}</strong></td>
        <td class="muted">${escapeHtml(s.phase)} · 正式 ${s.formal_completed}/${s.formal_total}</td>
        <td class="text-right">
          <a class="btn btn-secondary btn-sm" href="/sh?session=${encodeURIComponent(s.session_id)}">继续会话</a>
        </td>
      </tr>`,
    )
    .join('');

  const modeChip =
    state.meta?.glasses_mode === 'device'
      ? state.meta?.device_problem
        ? `<span class="meta-chip"><span class="status-dot danger"></span>真机未就绪：${escapeHtml(state.meta.device_problem)}</span>`
        : '<span class="meta-chip"><span class="status-dot ok"></span>雷鸟眼镜真机已就绪</span>'
      : '<span class="meta-chip"><span class="status-dot accent"></span>Mock 预演模式</span>';

  appEl.innerHTML = `
    <div class="surface">
      <p class="eyebrow">A5 Stage 3 · Static High Load</p>
      <h1>静态高负荷验证实验</h1>
      <p class="lead">选择被试编号开启新会话，或从下方恢复未完成的实验进度。正式采集前请确认主试控制台中的眼镜连接状态正常。</p>
      <div class="badge-row">${modeChip}</div>
      <div class="form-inline">
        <div class="field">
          <label class="field-label" for="pidSelect">被试编号</label>
          <select id="pidSelect" class="select-input">${options}</select>
        </div>
        <button id="startNewBtn" class="btn btn-primary" ${state.busy ? 'disabled' : ''}>开始实验 ${ICONS.arrowRight}</button>
      </div>
      ${state.error ? `<div class="banner-err">${escapeHtml(state.error)}</div>` : ''}
    </div>
    ${
      recentRows
        ? `<div class="surface surface-compact">
            <p class="eyebrow">Recent Sessions</p>
            <h2>最近会话</h2>
            <div class="table-wrap"><table><tbody>${recentRows}</tbody></table></div>
          </div>`
        : ''
    }
  `;

  document.getElementById('startNewBtn')?.addEventListener('click', async () => {
    const pid = document.getElementById('pidSelect').value;
    state.busy = true;
    state.error = '';
    render();
    try {
      const res = await api('/api/sessions', {
        method: 'POST',
        body: JSON.stringify({ participant_id: pid }),
      });
      history.replaceState(null, '', `/sh?session=${encodeURIComponent(res.session_id)}`);
      state.sessionId = res.session_id;
      state.view = res.view;
      state.busy = false;
      render();
    } catch (err) {
      state.busy = false;
      state.error = err.message;
      render();
    }
  });
}

function renderIntro(v) {
  appEl.innerHTML = `
    <div class="surface">
      <p class="eyebrow">Protocol · ${escapeHtml(v.participant_id)}</p>
      <h1>实验说明</h1>
      <p class="lead">本场包含 <strong>1 轮练习</strong> 与 <strong>${v.total_formal_trials} 轮正式任务</strong>。请想象你在普通工作日工位佩戴智能眼镜专注处理心算任务，手机静音放在桌旁。</p>
      <div class="protocol-list">
        <div class="protocol-row">
          <div class="protocol-num">01</div>
          <div>
            <div class="protocol-title">纯心算完成，不使用草稿纸</div>
            <div class="protocol-desc">每轮任务分为 2 个小阶段，每阶段按顺序完成 3 步连环计算，输入整数后按回车提交；本阶段提交前如误触，可点击前序步骤右侧的「修改」更正。</div>
          </div>
        </div>
        <div class="protocol-row">
          <div class="protocol-num">02</div>
          <div>
            <div class="protocol-title">眼镜收到通知后，读完按 <kbd>Esc</kbd> 关闭</div>
            <div class="protocol-desc">任务期间眼镜端可能提示新通知，扫视阅读后按键盘左上角 <kbd>Esc</kbd> 键即可关闭并继续当前计算。</div>
          </div>
        </div>
        <div class="protocol-row">
          <div class="protocol-num">03</div>
          <div>
            <div class="protocol-title">每轮结束后填写简短体验评价</div>
            <div class="protocol-desc">评价包含任务体验与通知处理方式两部分，请结合刚才的真实感受如实作答。</div>
          </div>
        </div>
      </div>
      ${state.error ? `<div class="banner-err">${escapeHtml(state.error)}</div>` : ''}
      <div class="actions">
        <button id="beginPracticeBtn" class="btn btn-primary" ${state.busy ? 'disabled' : ''}>进入练习试次 ${ICONS.arrowRight}</button>
      </div>
    </div>
  `;

  document.getElementById('beginPracticeBtn')?.addEventListener('click', async () => {
    state.busy = true;
    state.error = '';
    render();
    try {
      state.view = await api(`/api/sessions/${state.sessionId}/intro-complete`, {
        method: 'POST',
        body: JSON.stringify({ event_id: makeEventId('intro'), client: clientTiming() }),
      });
      state.busy = false;
      state.contextUnlocked = false;
      render();
    } catch (err) {
      state.busy = false;
      state.error = err.message;
      render();
    }
  });
}

function renderContext(v) {
  fireClientEventOnce(`ctx:${v.session_id}:${v.current_trial_index}`, 'context_shown', v.current_trial_index);
  const title = v.is_practice ? '练习试次 · 情境代入' : `第 ${v.current_trial_index} 轮 · 情境代入`;

  appEl.innerHTML = `
    <div class="surface">
      <p class="eyebrow">${v.is_practice ? 'Practice' : `Trial ${v.current_trial_index} of ${v.total_formal_trials}`}</p>
      <h1>${title}</h1>
      <p class="lead">请先阅读并代入下方工作情境，准备好后点击按钮开始计算。</p>
      <div class="context-band">${escapeHtml(v.micro_context)}</div>
      ${state.error ? `<div class="banner-err">${escapeHtml(state.error)}</div>` : ''}
      <div class="actions between">
        <span class="muted" id="ctxHint">${state.contextUnlocked ? '已准备好，点击右侧开始' : '请先仔细阅读当前情境…'}</span>
        <button id="startCalcBtn" class="btn btn-primary" ${state.contextUnlocked && !state.busy ? '' : 'disabled'}>开始阶段 1 计算 ${ICONS.arrowRight}</button>
      </div>
    </div>
  `;

  if (!state.contextUnlocked) {
    setTimeout(() => {
      if (state.view?.phase === 'TRIAL_CONTEXT' && state.view.current_trial_index === v.current_trial_index) {
        state.contextUnlocked = true;
        const btn = document.getElementById('startCalcBtn');
        const hint = document.getElementById('ctxHint');
        if (btn) btn.disabled = false;
        if (hint) hint.textContent = '已准备好，点击右侧开始';
      }
    }, v.context_min_read_ms || 3000);
  }

  document.getElementById('startCalcBtn')?.addEventListener('click', async () => {
    state.busy = true;
    state.error = '';
    render();
    try {
      state.view = await api(`/api/sessions/${state.sessionId}/stage1-start`, {
        method: 'POST',
        body: JSON.stringify({
          event_id: makeEventId('s1start'),
          trial_index: v.current_trial_index,
          client: clientTiming(),
        }),
      });
      state.busy = false;
      render();
    } catch (err) {
      state.busy = false;
      state.error = err.message;
      render();
    }
  });
}

function renderStage(v) {
  const st = v.stage;
  const stageNum = st.stage_index;
  const varsHtml = st.vars
    .map(
      (item) => `
      <div class="var-cell">
        <div class="var-name">${escapeHtml(item.name)}</div>
        <div class="var-val">${item.value}</div>
      </div>`,
    )
    .join('');

  const stepsHtml = st.steps
    .map((sp) => {
      if (sp.state === 'locked') {
        const revertBtn = sp.can_revert
          ? `<button type="button" class="btn btn-ghost btn-revert" data-revert-step="${sp.step_index}" ${state.busy ? 'disabled' : ''}>修改</button>`
          : '';
        return `
          <div class="step-row locked">
            <div class="step-left">
              <span class="step-index">${sp.step_index + 1}</span>
              <span class="step-formula">${escapeHtml(sp.formula)}</span>
            </div>
            <div class="step-locked-right">
              <span class="step-locked-val">${sp.submitted_value === null ? '—' : sp.submitted_value}</span>
              ${revertBtn}
            </div>
          </div>`;
      }
      if (sp.state === 'active') {
        const btnText = sp.step_index === 2 ? (stageNum === 1 ? '提交阶段 1' : '提交本轮计算') : '下一步';
        const initialVal = sp.initial_value !== null && sp.initial_value !== undefined ? String(sp.initial_value) : '';
        return `
          <div class="step-row active">
            <div class="step-left">
              <span class="step-index">${sp.step_index + 1}</span>
              <span class="step-formula">${escapeHtml(sp.formula)}</span>
            </div>
            <div class="step-input-wrap">
              <input id="activeStepInput" class="num-input" type="text" inputmode="numeric" autocomplete="off" placeholder="?" value="${escapeHtml(initialVal)}" />
              <button id="submitStepBtn" class="btn btn-primary" ${state.busy ? 'disabled' : ''}>${btnText}</button>
            </div>
          </div>`;
      }
      return `
        <div class="step-row upcoming">
          <div class="step-left">
            <span class="step-index">${sp.step_index + 1}</span>
            <span class="step-formula">完成上一步后解锁</span>
          </div>
        </div>`;
    })
    .join('');

  appEl.innerHTML = `
    <div class="surface">
      <p class="eyebrow">${v.is_practice ? 'Practice' : `Trial ${v.current_trial_index} / ${v.total_formal_trials}`} · Stage ${stageNum} of 2</p>
      <h2>阶段 ${stageNum}：请依次心算并填入整数</h2>
      <div class="var-band">${varsHtml}</div>
      <div class="step-stack">${stepsHtml}</div>
      ${state.error ? `<div class="banner-err">${escapeHtml(state.error)}</div>` : ''}
    </div>
  `;

  const input = document.getElementById('activeStepInput');
  const submitBtn = document.getElementById('submitStepBtn');
  if (input) {
    input.focus();
    if (input.value) input.select();
    const stepKey = `${v.session_id}:${v.current_trial_index}:${stageNum}:${st.current_step_index}`;
    input.addEventListener('input', () => {
      input.value = input.value.replace(/[^\d-]/g, '');
      if (input.value.trim() && state.stepFirstInputSentKey !== stepKey) {
        state.stepFirstInputSentKey = stepKey;
        void api(`/api/sessions/${state.sessionId}/client-event`, {
          method: 'POST',
          body: JSON.stringify({
            event_id: makeEventId('fi'),
            kind: 'step_first_input',
            trial_index: v.current_trial_index,
            stage_index: stageNum,
            step_index: st.current_step_index,
            client: clientTiming(),
          }),
        }).catch(() => {});
      }
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        submitBtn?.click();
      } else if (e.key === 'ArrowUp' && input.value === '' && st.current_step_index > 0) {
        e.preventDefault();
        appEl.querySelector(`[data-revert-step="${st.current_step_index - 1}"]`)?.click();
      }
    });
  }

  submitBtn?.addEventListener('click', async () => {
    const raw = (input?.value || '').trim();
    if (!/^-?\d+$/.test(raw)) {
      state.error = '请先输入有效的整数得数。';
      render();
      return;
    }
    state.busy = true;
    state.error = '';
    const timing = clientTiming();
    try {
      state.view = await api(`/api/sessions/${state.sessionId}/step-submit`, {
        method: 'POST',
        body: JSON.stringify({
          event_id: makeEventId('step'),
          trial_index: v.current_trial_index,
          stage_index: stageNum,
          step_index: st.current_step_index,
          value: Number(raw),
          client: timing,
        }),
      });
      state.busy = false;
      render();
    } catch (err) {
      state.busy = false;
      state.error = err.message;
      render();
    }
  });

  appEl.querySelectorAll('[data-revert-step]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const targetStep = Number(btn.dataset.revertStep);
      state.busy = true;
      state.error = '';
      state.stepFirstInputSentKey = '';
      const timing = clientTiming();
      try {
        state.view = await api(`/api/sessions/${state.sessionId}/step-revert`, {
          method: 'POST',
          body: JSON.stringify({
            event_id: makeEventId('rev'),
            trial_index: v.current_trial_index,
            stage_index: stageNum,
            target_step_index: targetStep,
            client: timing,
          }),
        });
        state.busy = false;
        render();
      } catch (err) {
        state.busy = false;
        state.error = err.message;
        render();
      }
    });
  });
}

function renderTransition(v) {
  fireClientEventOnce(`tr:${v.session_id}:${v.current_trial_index}`, 'transition_shown', v.current_trial_index);

  appEl.innerHTML = `
    <div class="surface">
      <div class="center-panel">
        <div class="center-icon">${ICONS.arrowRightMd}</div>
        <p class="eyebrow">Stage 1 Submitted</p>
        <h1>阶段 1 已提交</h1>
        <p class="lead center-lead">
          若眼镜端此刻出现通知，请先读完并按 <kbd>Esc</kbd> 关闭，再点击下方按钮进入阶段 2（全新变量表）。
        </p>
        ${state.error ? `<div class="banner-err">${escapeHtml(state.error)}</div>` : ''}
        <button id="goStage2Btn" class="btn btn-primary" ${state.busy ? 'disabled' : ''}>进入阶段 2 ${ICONS.arrowRight}</button>
      </div>
    </div>
  `;

  document.getElementById('goStage2Btn')?.addEventListener('click', async () => {
    state.busy = true;
    state.error = '';
    render();
    try {
      state.view = await api(`/api/sessions/${state.sessionId}/stage2-start`, {
        method: 'POST',
        body: JSON.stringify({
          event_id: makeEventId('s2start'),
          trial_index: v.current_trial_index,
          client: clientTiming(),
        }),
      });
      state.busy = false;
      render();
    } catch (err) {
      state.busy = false;
      state.error = err.message;
      render();
    }
  });
}

// ---------- Two-Part Evaluation Questionnaire (Part 1 → Part 2 Anti-Spoiler) ----------
function renderEval(v) {
  const trialKey = `${v.session_id}:${v.current_trial_index}`;
  if (state.evalTrialKey !== trialKey) {
    state.evalTrialKey = trialKey;
    state.evalPart = 1;
    state.evalDraft = {};
    state.error = '';
  }

  fireClientEventOnce(`ev:${trialKey}`, 'eval_shown', v.current_trial_index);
  const ep = v.eval_prompt;
  const draft = state.evalDraft;

  if (state.evalPart === 1) {
    const showQ2_1 = Boolean(ep.part1.q2_1_eligible && ep.part1.q2_1 && draft.q2_awareness === 'seen_clear');

    appEl.innerHTML = `
      <div class="surface">
        <div class="part-head">
          <p class="eyebrow">${v.is_practice ? 'Practice Evaluation' : `Trial ${v.current_trial_index} Evaluation`}</p>
          <span class="part-step-tag">第 1 / 2 部分</span>
        </div>
        <h1>第一部分 · 任务体验评价</h1>
        <p class="lead">请根据刚才完成任务时的实际感受，回答以下问题。</p>

        <div class="question-block">
          <p class="q-title"><span class="q-code">Q1</span>${escapeHtml(ep.part1.q1.question)}</p>
          <div class="q-spacer"></div>
          ${renderLikertButtons('q1_interference', ep.part1.q1.options, draft.q1_interference)}
        </div>

        <div class="question-block">
          <p class="q-title"><span class="q-code">Q2</span>${escapeHtml(ep.part1.q2.question)}</p>
          <div class="q-spacer"></div>
          ${renderRadioRows('q2_awareness', ep.part1.q2.options, draft.q2_awareness)}
        </div>

        ${
          showQ2_1
            ? `<div class="question-block adaptive-sub">
                <p class="q-title"><span class="q-code">Q2-1</span>${escapeHtml(ep.part1.q2_1.question)}</p>
                <p class="q-desc">请根据刚才在眼镜上看到的通知内容作答。</p>
                ${renderRadioRows('q2_1_choice', ep.part1.q2_1.options, draft.q2_1_choice)}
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
        const val = btn.dataset.val;
        state.evalDraft.q2_awareness = val;
        if (val !== 'seen_clear') delete state.evalDraft.q2_1_choice;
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
      if (!draft.q1_interference) {
        state.error = '请先回答 Q1：任务过程中受到的干扰程度。';
        renderEval(v);
        return;
      }
      if (!draft.q2_awareness) {
        state.error = '请先回答 Q2：是否在眼镜上看到了新通知。';
        renderEval(v);
        return;
      }
      if (showQ2_1 && !draft.q2_1_choice) {
        state.error = '请先完成 Q2-1 关键信息获取题。';
        renderEval(v);
        return;
      }
      state.error = '';
      state.evalPart = 2;
      fireClientEventOnce(`evp2:${trialKey}`, 'eval_part2_shown', v.current_trial_index);
      renderEval(v);
      window.scrollTo({ top: 0, behavior: 'auto' });
    });
    return;
  }

  // Part 2: 通知处理方式评价（锁定第一部分，此时才完整呈现通知内容与本轮处理方式）
  const strategyIcon =
    ep.strategy === 'ET0' ? ICONS.bell : ep.strategy === 'ET2' ? ICONS.clock : ICONS.bellOff;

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
      <p class="lead">请阅读以下通知内容及本轮的通知处理方式，结合刚才的任务情境进行评价。</p>

      <div class="disclosure-panel">
        <div class="disclosure-row">
          <div class="disclosure-k">${ICONS.fileText} 通知内容</div>
          <div class="disclosure-card-text">${escapeHtml(ep.part2.card_text)}</div>
        </div>
        <div class="disclosure-row">
          <div class="disclosure-k">${strategyIcon} 本轮通知处理方式</div>
          <div class="disclosure-strategy-text">
            <span class="disclosure-strategy-tag">${escapeHtml(ep.part2.strategy_label)}</span>
            <span>${escapeHtml(ep.part2.strategy_description)}</span>
          </div>
        </div>
      </div>

      <div class="question-block">
        <p class="q-title"><span class="q-code">Q3</span>${escapeHtml(ep.part2.q3.question)}</p>
        <div class="q-spacer"></div>
        ${renderLikertButtons('q3_acceptability', ep.part2.q3.options, draft.q3_acceptability)}
      </div>

      <div class="question-block">
        <p class="q-title"><span class="q-code">Q4</span>${escapeHtml(ep.part2.q4.question)}</p>
        <div class="q-spacer"></div>
        ${renderRadioRows('q4_preferred_strategy', ep.part2.q4.options, draft.q4_preferred_strategy)}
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
    if (!draft.q3_acceptability) {
      state.error = '请先回答 Q3：对本次通知处理方式的可接受程度。';
      renderEval(v);
      return;
    }
    if (!draft.q4_preferred_strategy) {
      state.error = '请先回答 Q4：如果再次遇到相同情况希望如何处理。';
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
          q1_interference: draft.q1_interference,
          q2_awareness: draft.q2_awareness,
          q2_1_choice: draft.q2_1_choice ?? null,
          q3_acceptability: draft.q3_acceptability,
          q4_preferred_strategy: draft.q4_preferred_strategy,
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

// ---------- Complete NASA-TLX Workload Questionnaire ----------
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

function renderCompleted() {
  appEl.innerHTML = `
    <div class="surface">
      <div class="center-panel">
        <div class="center-icon">${ICONS.layersMd}</div>
        <p class="eyebrow">Session Complete</p>
        <h1>静态高负荷场景已全部完成</h1>
        <p class="lead center-lead">
          非常感谢你的认真配合！请告知主试人员，稍作休息 5 分钟后进入下一环节。
        </p>
        <div class="link-group">
          <a class="btn btn-secondary" href="/admin">返回主试控制台</a>
        </div>
      </div>
    </div>
  `;
}

function render() {
  renderTopbar();
  const v = state.view;
  if (!v) {
    renderLauncher();
    return;
  }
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
      renderCompleted();
      break;
    default:
      renderLauncher();
  }
}

async function boot() {
  try {
    state.meta = await api('/api/meta');
    if (state.sessionId) {
      state.view = await api(`/api/sessions/${encodeURIComponent(state.sessionId)}/view`);
    } else {
      const list = await api('/api/sessions');
      state.sessions = list.sessions || [];
    }
  } catch (err) {
    state.error = err.message;
  }
  render();
}

boot();
