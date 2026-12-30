const PAGE_ID = `sh-ux-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const appEl = document.getElementById('app');
const topMetaEl = document.getElementById('topMeta');
const rulerBarEl = document.getElementById('rulerBar');
const rulerInnerEl = document.getElementById('rulerInner');
const liveAnnouncerEl = document.getElementById('liveAnnouncer');

const ICONS = {
  arrowRight:
    '<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>',
  arrowRightMd:
    '<svg class="icon icon-md" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>',
  bell:
    '<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/></svg>',
  clock:
    '<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>',
  bellOff:
    '<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M17 17H4a1 1 0 0 1-.74-1.673C4.59 13.956 6 12.499 6 8a6 6 0 0 1 .258-1.742"/><path d="m2 2 20 20"/><path d="M8.668 3.01A6 6 0 0 1 18 8c0 2.687.77 4.653 1.707 6.05"/></svg>',
  fileText:
    '<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/></svg>',
  layersMd:
    '<svg class="icon icon-md" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z"/><path d="M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12"/><path d="M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17"/></svg>',
  externalLink:
    '<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>',
};

const RULER_LABELS = ['练', '01', '02', '03', '04', '05', '06', '07', '08', '09', '负荷'];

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

function announce(text) {
  if (!liveAnnouncerEl) return;
  liveAnnouncerEl.textContent = '';
  requestAnimationFrame(() => {
    liveAnnouncerEl.textContent = text;
  });
}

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
    if (!['TRIAL_STAGE1', 'TRIAL_TRANSITION', 'TRIAL_STAGE2'].includes(phase)) return;

    const now = performance.now();
    if (now - lastEscMono < 150) return;
    lastEscMono = now;

    ev.preventDefault();
    ev.stopPropagation();

    const timing = clientTiming();
    const trialIndex = state.view.current_trial_index;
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
        } else if (res.status === 'no_active_message') {
          state.dismissToast = '当前无待关闭消息';
        } else {
          state.dismissToast = '已记录按键';
        }
        announce(state.dismissToast);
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

// ---------- Topbar & Segmented Trial Ruler ----------
function renderTopbar() {
  const v = state.view;
  if (!v) {
    topMetaEl.innerHTML = `<a class="btn btn-ghost" href="/admin">主试控制台 ${ICONS.externalLink}</a>`;
    rulerBarEl.classList.add('is-hidden');
    return;
  }

  const chips = [`<span class="chip">${escapeHtml(v.participant_id)}</span>`];
  if (['TRIAL_STAGE1', 'TRIAL_TRANSITION', 'TRIAL_STAGE2'].includes(v.phase)) {
    if (state.dismissToast) {
      chips.push(`<span class="chip accent">${escapeHtml(state.dismissToast)}</span>`);
    } else {
      chips.push('<span class="chip">读完眼镜消息按 <kbd>Esc</kbd> 关闭</span>');
    }
  }
  topMetaEl.innerHTML = chips.join('');

  // Render 11-segment precision ruler: 练, 01..09, 负荷
  rulerBarEl.classList.remove('is-hidden');
  let activeSeg = -1;
  if (v.phase === 'COMPLETED') activeSeg = 11;
  else if (v.phase === 'NASA_TLX') activeSeg = 10;
  else if (v.phase === 'INTRO') activeSeg = -1;
  else activeSeg = v.current_trial_index;

  rulerInnerEl.innerHTML = RULER_LABELS.map((lbl, idx) => {
    const cls = idx < activeSeg ? 'done' : idx === activeSeg ? 'current' : '';
    const aria = idx === activeSeg ? ' aria-current="step"' : '';
    return `
      <div class="ruler-seg ${cls}"${aria}>
        <div class="ruler-tick"></div>
        <div class="ruler-lbl">${lbl}</div>
      </div>`;
  }).join('');
}

function wrapSwissSheet(railBlocks, railNote, bodyHtml) {
  const railHtml = railBlocks
    .map(
      (b) => `
      <div class="rail-block">
        <span class="rail-k">${escapeHtml(b.k)}</span>
        <span class="rail-v">${escapeHtml(b.v)}</span>
      </div>`,
    )
    .join('');

  return `
    <div class="swiss-sheet">
      <aside class="sheet-rail" aria-label="当前任务信息">
        ${railHtml}
        ${railNote ? `<div class="rail-note">${railNote}</div>` : ''}
      </aside>
      <section class="sheet-body">
        ${bodyHtml}
      </section>
    </div>
  `;
}

function showErrorSummary(msg) {
  state.error = msg;
  const host = document.getElementById('errSummaryHost');
  if (host) {
    host.innerHTML = msg
      ? `<div id="errSummary" class="alert-summary" role="alert" tabindex="-1">${escapeHtml(msg)}</div>`
      : '';
    if (msg) {
      const el = document.getElementById('errSummary');
      el?.focus();
    }
  }
}

// ---------- Native Accessible Radio Renderers (<fieldset> + <legend> + <input type="radio">) ----------
function renderScaleFieldset(name, code, title, desc, options, selectedValue) {
  const optsHtml = options
    .map(
      (opt) => `
      <label class="scale-opt">
        <input class="visually-hidden" type="radio" name="${escapeHtml(name)}" value="${opt.value}" ${selectedValue === opt.value ? 'checked' : ''} />
        <span class="scale-num" aria-hidden="true">${opt.value}</span>
        <span class="scale-lbl">${escapeHtml(opt.label)}</span>
      </label>`,
    )
    .join('');

  return `
    <fieldset class="q-fieldset">
      <legend class="q-legend"><span class="q-code">${escapeHtml(code)}</span>${escapeHtml(title)}</legend>
      ${desc ? `<p class="q-hint">${escapeHtml(desc)}</p>` : ''}
      <div class="scale-group">${optsHtml}</div>
    </fieldset>
  `;
}

function renderChoiceFieldset(name, code, title, desc, options, selectedValue, extraClass = '') {
  const optsHtml = options
    .map((opt) => {
      const val = opt.code ?? opt.value ?? opt;
      const label = opt.label ?? opt;
      return `
        <label class="choice-opt">
          <input class="visually-hidden" type="radio" name="${escapeHtml(name)}" value="${escapeHtml(val)}" ${selectedValue === val ? 'checked' : ''} />
          <span class="choice-mark" aria-hidden="true"><span class="choice-dot"></span></span>
          <span>${escapeHtml(label)}</span>
        </label>`;
    })
    .join('');

  return `
    <fieldset class="q-fieldset ${extraClass}">
      <legend class="q-legend"><span class="q-code">${escapeHtml(code)}</span>${escapeHtml(title)}</legend>
      ${desc ? `<p class="q-hint">${escapeHtml(desc)}</p>` : ''}
      <div class="choice-group">${optsHtml}</div>
    </fieldset>
  `;
}

// ---------- Screens ----------
function renderLauncher() {
  const options = (state.meta?.allowed_participants || ['P01', 'P02', 'P03', 'P04', 'P05', 'TEST'])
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
        ? `<span class="chip"><span class="dot danger"></span>真机未就绪：${escapeHtml(state.meta.device_problem)}</span>`
        : '<span class="chip"><span class="dot ok"></span>雷鸟眼镜真机已就绪</span>'
      : '<span class="chip"><span class="dot accent"></span>Mock 预演模式</span>';

  appEl.innerHTML = `
    <div class="panel">
      <p class="eyebrow">A5 Stage 3 · Static High Load · Swiss UX Edition</p>
      <h1>静态高负荷验证实验</h1>
      <p class="lead">选择被试编号开启新会话，或从下方恢复未完成的实验进度。正式采集前请确认主试控制台中的眼镜连接状态正常。</p>
      <div class="badge-row">${modeChip}</div>
      <div id="errSummaryHost">${state.error ? `<div id="errSummary" class="alert-summary" role="alert" tabindex="-1">${escapeHtml(state.error)}</div>` : ''}</div>
      <div class="form-inline">
        <div class="field">
          <label class="field-label" for="pidSelect">被试编号</label>
          <select id="pidSelect" class="select-input">${options}</select>
        </div>
        <button id="startNewBtn" class="btn btn-primary" ${state.busy ? 'disabled' : ''}>开始实验 ${ICONS.arrowRight}</button>
      </div>
    </div>
    ${
      recentRows
        ? `<div class="panel panel-compact">
            <p class="eyebrow">Recent Sessions</p>
            <h2>最近会话</h2>
            <div class="table-wrap">
              <table>
                <caption class="visually-hidden">最近创建的实验会话列表</caption>
                <tbody>${recentRows}</tbody>
              </table>
            </div>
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
  const body = `
    <p class="eyebrow">Protocol Overview</p>
    <h1>实验说明</h1>
    <p class="lead">本场包含 <strong>1 轮练习</strong> 与 <strong>${v.total_formal_trials} 轮正式任务</strong>。请想象你在普通工作日工位佩戴智能眼镜专注处理心算任务，手机静音放在桌旁。</p>
    <div id="errSummaryHost">${state.error ? `<div id="errSummary" class="alert-summary" role="alert" tabindex="-1">${escapeHtml(state.error)}</div>` : ''}</div>
    <div class="protocol-list">
      <div class="protocol-row">
        <div class="protocol-num">01</div>
        <div>
          <div class="protocol-title">纯心算完成，不使用草稿纸</div>
          <div class="protocol-desc">每轮任务分为 2 个小阶段，每阶段依次完成 3 步连环计算，输入整数后按回车提交。</div>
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
          <div class="protocol-title">每轮结束后填写两步体验评价</div>
          <div class="protocol-desc">先评价任务体验与通知察觉，再阅读完整通知与处理方式并评价可接受度，如实反馈即可。</div>
        </div>
      </div>
    </div>
    <div class="actions">
      <button id="beginPracticeBtn" class="btn btn-primary" ${state.busy ? 'disabled' : ''}>进入练习试次 ${ICONS.arrowRight}</button>
    </div>
  `;

  appEl.innerHTML = wrapSwissSheet(
    [
      { k: 'Participant', v: v.participant_id },
      { k: 'Condition', v: '静态高负荷 · SH' },
      { k: 'Structure', v: `1 练习 + ${v.total_formal_trials} 正式` },
    ],
    '请确认智能眼镜佩戴稳固且视线清晰。',
    body,
  );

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

  const body = `
    <p class="eyebrow">${v.is_practice ? 'Practice Context' : `Trial ${String(v.current_trial_index).padStart(2, '0')} · Context`}</p>
    <h1>${title}</h1>
    <p class="lead">请先阅读并代入下方工作情境，准备好后点击按钮进入心算阶段。</p>
    <div class="context-band">${escapeHtml(v.micro_context)}</div>
    <div id="errSummaryHost">${state.error ? `<div id="errSummary" class="alert-summary" role="alert" tabindex="-1">${escapeHtml(state.error)}</div>` : ''}</div>
    <div class="actions between">
      <span class="muted" id="ctxHint">${state.contextUnlocked ? '已准备好，点击右侧开始' : '请先仔细阅读当前情境…'}</span>
      <button id="startCalcBtn" class="btn btn-primary" ${state.contextUnlocked && !state.busy ? '' : 'disabled'}>开始阶段 1 计算 ${ICONS.arrowRight}</button>
    </div>
  `;

  appEl.innerHTML = wrapSwissSheet(
    [
      { k: 'Participant', v: v.participant_id },
      { k: 'Trial', v: v.is_practice ? '练习试次' : `${String(v.current_trial_index).padStart(2, '0')} / 0${v.total_formal_trials}` },
      { k: 'Phase', v: '情境代入' },
    ],
    '请充分代入文字中的时间与身份背景。',
    body,
  );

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
        <span class="var-name">${escapeHtml(item.name)}</span>
        <span class="var-val">${item.value}</span>
      </div>`,
    )
    .join('');

  const stepsHtml = st.steps
    .map((sp) => {
      const numStr = String(sp.step_index + 1).padStart(2, '0');
      if (sp.state === 'locked') {
        return `
          <div class="eq-row locked">
            <div class="eq-left">
              <span class="eq-num">${numStr}</span>
              <span class="eq-formula">${escapeHtml(sp.formula)}</span>
            </div>
            <span class="eq-val">${sp.submitted_value === null ? '—' : sp.submitted_value}</span>
          </div>`;
      }
      if (sp.state === 'active') {
        const btnText = sp.step_index === 2 ? (stageNum === 1 ? '提交阶段 1' : '提交本轮计算') : '下一步';
        return `
          <div class="eq-row active">
            <div class="eq-left">
              <span class="eq-num">${numStr}</span>
              <label class="eq-formula" for="activeStepInput">${escapeHtml(sp.formula)}</label>
            </div>
            <div class="eq-input-wrap">
              <input id="activeStepInput" class="num-input" type="text" inputmode="numeric" autocomplete="off" aria-label="${escapeHtml(sp.formula)} 结果" placeholder="?" />
              <button id="submitStepBtn" class="btn btn-primary" ${state.busy ? 'disabled' : ''}>${btnText}</button>
            </div>
          </div>`;
      }
      return `
        <div class="eq-row upcoming">
          <div class="eq-left">
            <span class="eq-num">${numStr}</span>
            <span class="eq-formula">待上一步提交后解锁</span>
          </div>
        </div>`;
    })
    .join('');

  const body = `
    <p class="eyebrow">${v.is_practice ? 'Practice' : `Trial ${String(v.current_trial_index).padStart(2, '0')}`} · Stage ${stageNum} / 2</p>
    <h1>阶段 ${stageNum}：请依次心算并填入整数</h1>
    <div class="var-matrix" aria-label="本阶段变量数值">${varsHtml}</div>
    <div id="errSummaryHost">${state.error ? `<div id="errSummary" class="alert-summary" role="alert" tabindex="-1">${escapeHtml(state.error)}</div>` : ''}</div>
    <div class="eq-list">${stepsHtml}</div>
  `;

  appEl.innerHTML = wrapSwissSheet(
    [
      { k: 'Participant', v: v.participant_id },
      { k: 'Trial', v: v.is_practice ? '练习试次' : `${String(v.current_trial_index).padStart(2, '0')} / 0${v.total_formal_trials}` },
      { k: 'Stage', v: `阶段 ${stageNum} / 2` },
      { k: 'Step', v: `步骤 ${st.current_step_index + 1} / 3` },
    ],
    '输入整数后按 <kbd>Enter</kbd> 提交；若眼镜出现通知，读完后按 <kbd>Esc</kbd> 关闭。',
    body,
  );

  const input = document.getElementById('activeStepInput');
  const submitBtn = document.getElementById('submitStepBtn');
  if (input) {
    input.focus();
    const stepKey = `${v.session_id}:${v.current_trial_index}:${stageNum}:${st.current_step_index}`;
    input.addEventListener('input', () => {
      input.value = input.value.replace(/[^\d-]/g, '');
      if (state.error) showErrorSummary('');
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
      }
    });
  }

  submitBtn?.addEventListener('click', async () => {
    const raw = (input?.value || '').trim();
    if (!/^-?\d+$/.test(raw)) {
      showErrorSummary('请先输入有效的整数得数。');
      input?.setAttribute('aria-invalid', 'true');
      input?.focus();
      return;
    }
    input?.removeAttribute('aria-invalid');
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
      showErrorSummary(err.message);
    }
  });
}

function renderTransition(v) {
  fireClientEventOnce(`tr:${v.session_id}:${v.current_trial_index}`, 'transition_shown', v.current_trial_index);

  const body = `
    <div class="center-stage">
      <div class="stage-badge-icon">${ICONS.arrowRightMd}</div>
      <p class="eyebrow">Stage 1 Submitted</p>
      <h1>阶段 1 已提交</h1>
      <p class="lead">若眼镜端此刻出现通知，请先读完并按 <kbd>Esc</kbd> 关闭，再点击下方按钮进入阶段 2（全新变量表）。</p>
      <div id="errSummaryHost">${state.error ? `<div id="errSummary" class="alert-summary" role="alert" tabindex="-1">${escapeHtml(state.error)}</div>` : ''}</div>
      <div class="actions">
        <button id="goStage2Btn" class="btn btn-primary" ${state.busy ? 'disabled' : ''}>进入阶段 2 ${ICONS.arrowRight}</button>
      </div>
    </div>
  `;

  appEl.innerHTML = wrapSwissSheet(
    [
      { k: 'Participant', v: v.participant_id },
      { k: 'Trial', v: v.is_practice ? '练习试次' : `${String(v.current_trial_index).padStart(2, '0')} / 0${v.total_formal_trials}` },
      { k: 'Phase', v: '阶段切换' },
    ],
    '准备就绪后进入阶段 2。',
    body,
  );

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
      showErrorSummary(err.message);
    }
  });
}

// ---------- Two-Part Evaluation Questionnaire (Native Radio + Focusable Error Summary) ----------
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
    const canShowQ2_1 = Boolean(ep.part1.q2_1_eligible && ep.part1.q2_1);
    const showQ2_1 = canShowQ2_1 && draft.q2_awareness === 'seen_clear';

    const body = `
      <p class="eyebrow">Evaluation · Part 1 of 2</p>
      <h1>第一部分 · 任务体验评价</h1>
      <p class="lead">请根据刚才完成任务时的实际感受，回答以下问题。</p>
      <div id="errSummaryHost">${state.error ? `<div id="errSummary" class="alert-summary" role="alert" tabindex="-1">${escapeHtml(state.error)}</div>` : ''}</div>

      ${renderScaleFieldset('q1_interference', 'Q1', ep.part1.q1.question, '', ep.part1.q1.options, draft.q1_interference)}
      ${renderChoiceFieldset('q2_awareness', 'Q2', ep.part1.q2.question, '', ep.part1.q2.options, draft.q2_awareness)}

      <div id="q2_1Mount">
        ${
          showQ2_1
            ? renderChoiceFieldset(
                'q2_1_choice',
                'Q2-1',
                ep.part1.q2_1.question,
                '请根据刚才在眼镜上看到的通知内容作答。',
                ep.part1.q2_1.options,
                draft.q2_1_choice,
                'adaptive-sub',
              )
            : ''
        }
      </div>

      <div class="actions">
        <button id="toPart2Btn" class="btn btn-primary" ${state.busy ? 'disabled' : ''}>继续：通知处理方式评价 ${ICONS.arrowRight}</button>
      </div>
    `;

    appEl.innerHTML = wrapSwissSheet(
      [
        { k: 'Participant', v: v.participant_id },
        { k: 'Trial', v: v.is_practice ? '练习试次' : `${String(v.current_trial_index).padStart(2, '0')} / 0${v.total_formal_trials}` },
        { k: 'Survey', v: '第 1 / 2 部分' },
      ],
      '本部分提交后即锁定，随后展示完整通知内容。支持方向键切换单选项。',
      body,
    );

    const bindQ2_1Listeners = () => {
      appEl.querySelectorAll('input[name="q2_1_choice"]').forEach((inp) => {
        inp.addEventListener('change', () => {
          state.evalDraft.q2_1_choice = inp.value;
          if (state.error) showErrorSummary('');
        });
      });
    };

    appEl.querySelectorAll('input[name="q1_interference"]').forEach((inp) => {
      inp.addEventListener('change', () => {
        state.evalDraft.q1_interference = Number(inp.value);
        if (state.error) showErrorSummary('');
      });
    });

    appEl.querySelectorAll('input[name="q2_awareness"]').forEach((inp) => {
      inp.addEventListener('change', () => {
        const val = inp.value;
        state.evalDraft.q2_awareness = val;
        if (val !== 'seen_clear') delete state.evalDraft.q2_1_choice;
        if (state.error) showErrorSummary('');

        // 只增量更新 Q2-1 挂载容器，保持 Q2 单选框焦点不丢失（WCAG 键盘无障碍）
        const mount = document.getElementById('q2_1Mount');
        if (mount) {
          if (canShowQ2_1 && val === 'seen_clear') {
            mount.innerHTML = renderChoiceFieldset(
              'q2_1_choice',
              'Q2-1',
              ep.part1.q2_1.question,
              '请根据刚才在眼镜上看到的通知内容作答。',
              ep.part1.q2_1.options,
              state.evalDraft.q2_1_choice,
              'adaptive-sub',
            );
            bindQ2_1Listeners();
            announce('已展开 Q2-1 关键信息获取题');
          } else {
            mount.innerHTML = '';
          }
        }
      });
    });

    bindQ2_1Listeners();

    document.getElementById('toPart2Btn')?.addEventListener('click', () => {
      const d = state.evalDraft;
      const needQ2_1 = canShowQ2_1 && d.q2_awareness === 'seen_clear';
      if (!d.q1_interference) {
        showErrorSummary('请先完成 Q1：刚才完成任务的过程中，你受到的干扰有多大？');
        return;
      }
      if (!d.q2_awareness) {
        showErrorSummary('请先完成 Q2：刚才执行任务的过程中，你有没有在眼镜上看到新通知？');
        return;
      }
      if (needQ2_1 && !d.q2_1_choice) {
        showErrorSummary('请先完成 Q2-1 关键信息获取题。');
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

  // Part 2: 通知处理方式评价
  const strategyIcon =
    ep.strategy === 'ET0' ? ICONS.bell : ep.strategy === 'ET2' ? ICONS.clock : ICONS.bellOff;

  const nextLabel = v.is_practice
    ? '结束练习，进入第 1 正式试次'
    : v.current_trial_index < v.total_formal_trials
      ? '提交并进入下一试次'
      : '提交并进入任务负荷问卷';

  const body = `
    <p class="eyebrow">Evaluation · Part 2 of 2</p>
    <h1>第二部分 · 通知处理方式评价</h1>
    <p class="lead">请阅读以下通知内容及本轮的通知处理方式，结合刚才的任务情境进行评价。</p>
    <div id="errSummaryHost">${state.error ? `<div id="errSummary" class="alert-summary" role="alert" tabindex="-1">${escapeHtml(state.error)}</div>` : ''}</div>

    <div class="disclosure-box">
      <div class="disclosure-row">
        <div class="disclosure-k">${ICONS.fileText} 通知内容</div>
        <div class="disclosure-card-text">${escapeHtml(ep.part2.card_text)}</div>
      </div>
      <div class="disclosure-row">
        <div class="disclosure-k">${strategyIcon} 本轮通知处理方式</div>
        <div class="disclosure-strategy">
          <span class="strategy-tag">${escapeHtml(ep.part2.strategy_label)}</span>
          <span>${escapeHtml(ep.part2.strategy_description)}</span>
        </div>
      </div>
    </div>

    ${renderScaleFieldset('q3_acceptability', 'Q3', ep.part2.q3.question, '', ep.part2.q3.options, draft.q3_acceptability)}
    ${renderChoiceFieldset('q4_preferred_strategy', 'Q4', ep.part2.q4.question, '', ep.part2.q4.options, draft.q4_preferred_strategy)}

    <div class="actions">
      <button id="submitEvalBtn" class="btn btn-primary" ${state.busy ? 'disabled' : ''}>${nextLabel} ${ICONS.arrowRight}</button>
    </div>
  `;

  appEl.innerHTML = wrapSwissSheet(
    [
      { k: 'Participant', v: v.participant_id },
      { k: 'Trial', v: v.is_practice ? '练习试次' : `${String(v.current_trial_index).padStart(2, '0')} / 0${v.total_formal_trials}` },
      { k: 'Survey', v: '第 2 / 2 部分' },
      { k: 'Part 1', v: '已锁定' },
    ],
    '请结合本轮情境与通知内容如实反馈。',
    body,
  );

  appEl.querySelectorAll('input[name="q3_acceptability"]').forEach((inp) => {
    inp.addEventListener('change', () => {
      state.evalDraft.q3_acceptability = Number(inp.value);
      if (state.error) showErrorSummary('');
    });
  });

  appEl.querySelectorAll('input[name="q4_preferred_strategy"]').forEach((inp) => {
    inp.addEventListener('change', () => {
      state.evalDraft.q4_preferred_strategy = inp.value;
      if (state.error) showErrorSummary('');
    });
  });

  document.getElementById('submitEvalBtn')?.addEventListener('click', async () => {
    const d = state.evalDraft;
    if (!d.q3_acceptability) {
      showErrorSummary('请先完成 Q3：对本次通知处理方式的可接受程度。');
      return;
    }
    if (!d.q4_preferred_strategy) {
      showErrorSummary('请先完成 Q4：如果再次遇到相同的情况，你最希望眼镜如何处理这条通知？');
      return;
    }

    state.busy = true;
    state.error = '';
    const btn = document.getElementById('submitEvalBtn');
    if (btn) btn.disabled = true;
    try {
      state.view = await api(`/api/sessions/${state.sessionId}/eval-submit`, {
        method: 'POST',
        body: JSON.stringify({
          event_id: makeEventId('eval'),
          trial_index: v.current_trial_index,
          q1_interference: d.q1_interference,
          q2_awareness: d.q2_awareness,
          q2_1_choice: d.q2_1_choice ?? null,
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
      if (btn) btn.disabled = false;
      showErrorSummary(err.message);
    }
  });
}

// ---------- Complete NASA-TLX Workload Questionnaire ----------
function renderNasaTlx(v) {
  const items = v.nasa_tlx_items || [];
  const draft = state.tlxDraft;

  const blocksHtml = items
    .map((item, idx) =>
      renderScaleFieldset(`tlx_${item.key}`, `Q${idx + 1}`, item.label, item.question, item.options, draft[item.key]),
    )
    .join('');

  const body = `
    <p class="eyebrow">Post-Condition Workload · NASA-TLX</p>
    <h1>任务负荷评价问卷</h1>
    <div class="tlx-guide">
      <p>请回顾刚才完成的全部 ${v.total_formal_trials} 轮正式任务，根据整个任务阶段的实际体验回答以下问题。</p>
      <p>请综合考虑你在任务执行过程中的感受，包括任务进行期间接收通知的体验。请不要仅依据最后一轮任务进行评价，也不需要考虑填写问卷本身带来的负担。</p>
    </div>
    <div id="errSummaryHost">${state.error ? `<div id="errSummary" class="alert-summary" role="alert" tabindex="-1">${escapeHtml(state.error)}</div>` : ''}</div>
    ${blocksHtml}
    <div class="actions">
      <button id="submitTlxBtn" class="btn btn-primary" ${state.busy ? 'disabled' : ''}>提交并结束本场景 ${ICONS.arrowRight}</button>
    </div>
  `;

  appEl.innerHTML = wrapSwissSheet(
    [
      { k: 'Participant', v: v.participant_id },
      { k: 'Scale', v: 'NASA-TLX (1–5)' },
      { k: 'Items', v: '6 项维度' },
    ],
    '请基于整组任务的综合体验评分。',
    body,
  );

  for (const item of items) {
    appEl.querySelectorAll(`input[name="tlx_${item.key}"]`).forEach((inp) => {
      inp.addEventListener('change', () => {
        state.tlxDraft[item.key] = Number(inp.value);
        if (state.error) showErrorSummary('');
      });
    });
  }

  document.getElementById('submitTlxBtn')?.addEventListener('click', async () => {
    for (const item of items) {
      if (!state.tlxDraft[item.key]) {
        showErrorSummary(`请先完成「${item.label}」评分。`);
        return;
      }
    }
    state.busy = true;
    state.error = '';
    const btn = document.getElementById('submitTlxBtn');
    if (btn) btn.disabled = true;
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
      if (btn) btn.disabled = false;
      showErrorSummary(err.message);
    }
  });
}

function renderCompleted(v) {
  const body = `
    <div class="center-stage">
      <div class="stage-badge-icon">${ICONS.layersMd}</div>
      <p class="eyebrow">Session Complete</p>
      <h1>静态高负荷场景已全部完成</h1>
      <p class="lead">非常感谢你的认真配合！请告知主试人员，稍作休息 5 分钟后进入下一环节。</p>
      <div class="actions">
        <a class="btn btn-secondary" href="/admin">返回主试控制台</a>
      </div>
    </div>
  `;

  appEl.innerHTML = wrapSwissSheet(
    [
      { k: 'Participant', v: v.participant_id },
      { k: 'Status', v: '已全部提交' },
    ],
    '所有操作时间戳与量表数据已写入本地日志。',
    body,
  );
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
      renderCompleted(v);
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
