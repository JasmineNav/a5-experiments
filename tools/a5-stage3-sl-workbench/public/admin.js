const adminApp = document.getElementById('adminApp');
const adminTopMeta = document.getElementById('adminTopMeta');

const ICONS = {
  refresh:
    '<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg>',
  externalLink:
    '<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>',
  send:
    '<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.03 15.76a3 3 0 0 0-1.8-1.8l-5.71-2.08a1 1 0 0 1 .1-1.8l17-7a1 1 0 0 1 1.3 1.3l-7 17a1 1 0 0 1-1.86-.04z"/><path d="M20.7 3.3 9.34 14.66"/></svg>',
  x:
    '<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
  download:
    '<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/></svg>',
  arrowRight:
    '<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>',
  upload:
    '<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="m17 8-5-5-5 5"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/></svg>',
  sun:
    '<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>',
};

const SCALE_PRESETS = [
  { label: '0.6×', px: 253 },
  { label: '0.7×（默认）', px: 295 },
  { label: '0.8×', px: 338 },
  { label: '1.0×', px: 422 },
];

const state = {
  meta: null,
  sessions: [],
  busy: false,
  notice: '',
  error: '',
  selectedCardId: 'SL-P0',
  selectedPid: 'P01',
  widthDraft: null,
  lastTestRequestId: '',
};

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

function fmtTime(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleTimeString('zh-CN', { hour12: false });
  } catch {
    return iso;
  }
}

function fmtMs(v) {
  return typeof v === 'number' && Number.isFinite(v) ? `${Math.round(v)} ms` : '—';
}

function phaseLabel(phase, idx) {
  const map = {
    INTRO: '角色卡与说明',
    TRIAL_CONTEXT: idx === 0 ? '练习 · 情境' : `试次 ${idx} · 情境`,
    TRIAL_STAGE1: idx === 0 ? '练习 · 第一份清单' : `试次 ${idx} · 第一份清单`,
    TRIAL_TRANSITION: idx === 0 ? '练习 · 过渡' : `试次 ${idx} · 过渡`,
    TRIAL_STAGE2: idx === 0 ? '练习 · 第二份清单' : `试次 ${idx} · 第二份清单`,
    TRIAL_EVAL: idx === 0 ? '练习 · 评价问卷' : `试次 ${idx} · 评价问卷`,
    NASA_TLX: '任务负荷问卷',
    COMPLETED: '已完成',
  };
  return map[phase] || phase;
}

function renderTopbar() {
  const m = state.meta;
  if (!m) {
    adminTopMeta.innerHTML = '';
    return;
  }
  const modeChip =
    m.glasses_mode === 'device'
      ? m.device_problem
        ? '<span class="meta-chip"><span class="status-dot danger"></span>真机未就绪</span>'
        : '<span class="meta-chip"><span class="status-dot ok"></span>雷鸟真机在线</span>'
      : '<span class="meta-chip"><span class="status-dot accent"></span>Mock 预演模式</span>';

  adminTopMeta.innerHTML = `
    ${modeChip}
    <a class="btn btn-ghost" href="/sl" target="_blank">被试端入口 ${ICONS.externalLink}</a>
    <button id="refreshBtn" class="btn btn-secondary btn-sm">${ICONS.refresh} 刷新</button>
  `;
  document.getElementById('refreshBtn')?.addEventListener('click', () => void refresh());
}

function render() {
  renderTopbar();
  const m = state.meta;
  if (!m) {
    adminApp.innerHTML = '<div class="surface"><p class="muted">正在加载控制台状态…</p></div>';
    return;
  }

  const gs = m.glasses_status || {};
  const cd = m.card_display || null;
  const isDevice = m.glasses_mode === 'device';
  const isImageMode = cd?.render_mode === 'image';
  const caps = gs.capabilities;
  const appVer = gs.device_info?.app_version ? `v${gs.device_info.app_version}` : '';
  const cardProgress = cd ? `已导入 ${cd.loaded_count}/${cd.total_cards} 张` : '—';
  const capSummary = !isDevice
    ? `Mock 预演模式 · SL 卡片 ${cardProgress}（ET0 进入第 3 行后 ${m.et0_row3_delay_ms}ms 触发）`
    : caps
      ? `${gs.protocol || 'unknown'} ${appVer} · show_image=${gs.image_protocol ? '支持' : '缺失'} · confirm=${caps.commands?.includes('confirm') ? '支持' : '缺失'} · tone=${caps.tone ? '支持' : '缺失'}`
      : '尚未探测到设备能力';

  const renderSpecText =
    isImageMode && cd
      ? `Figma 图片卡片（show_image）· ${cd.width_px} px（${cd.scale.toFixed(2)}× / 基准 ${cd.base_width_px} px）· ${m.display_duration_ms / 1000}s`
      : `show_text · ${m.display_mode} · ${m.display_duration_ms / 1000}s`;

  const pidList = m.allowed_participants || [];
  if (!pidList.includes(state.selectedPid) && pidList.length) state.selectedPid = pidList[0];
  const pidOptions = pidList
    .map(
      (p) =>
        `<option value="${p}" ${p === state.selectedPid ? 'selected' : ''}>${p === 'TEST' ? 'TEST（流程预演）' : p}</option>`,
    )
    .join('');

  const cards = cd?.cards || [];
  if (cards.length && !cards.some((c) => c.stimulus_id === state.selectedCardId)) {
    state.selectedCardId = cards[0].stimulus_id;
  }
  const selectedCard = cards.find((c) => c.stimulus_id === state.selectedCardId) || null;
  const cardOptions = cards.length
    ? cards
        .map(
          (c) =>
            `<option value="${escapeHtml(c.stimulus_id)}" ${c.stimulus_id === state.selectedCardId ? 'selected' : ''}>${escapeHtml(c.label)}（${escapeHtml(c.value_label)}）${c.synced ? ' · 已同步' : ''}</option>`,
        )
        .join('')
    : '<option value="SL-P0">卡片尚未导入（等待 Figma 导图完成后点击重新扫描）</option>';

  const currentWidthPx = state.widthDraft !== null ? state.widthDraft : (cd?.width_px ?? 295);
  const scaleLocked = state.busy || m.has_active_formal_trial || Boolean(m.active_showing);
  const testDisabled =
    state.busy || m.has_active_formal_trial || Boolean(m.active_showing) || (isDevice && Boolean(m.device_problem));
  const latestTest = m.latest_manual_test || null;
  const dismissRequestId = state.lastTestRequestId || (latestTest?.showing ? latestTest.request_id : '');

  const scalePresetBtns = SCALE_PRESETS.map((p) => {
    const active = cd && cd.width_px === p.px;
    return `<button type="button" class="scale-pill${active ? ' active' : ''}" data-scale-px="${p.px}" ${scaleLocked ? 'disabled' : ''}>${escapeHtml(p.label)} · ${p.px}px</button>`;
  }).join('');

  const testTelemetryHtml = latestTest
    ? `
      <div class="telemetry-strip">
        <div class="telemetry-head">
          <span>最近试发：<strong>${escapeHtml(latestTest.stimulus_id)}</strong>${latestTest.image_width_px ? ` · ${latestTest.image_width_px}px` : ''}</span>
          <span class="meta-chip subtle"><span class="status-dot ${latestTest.error ? 'danger' : latestTest.dismissed || latestTest.hide_reason ? 'ok' : 'accent'}"></span>${escapeHtml(latestTest.delivery_status)}${latestTest.hide_reason ? ` / ${escapeHtml(latestTest.hide_reason)}` : ''}</span>
        </div>
        <div class="telemetry-grid">
          <div><span class="muted">drawn</span><strong>${fmtMs(latestTest.drawn_mono_ms)}</strong></div>
          <div><span class="muted">cue</span><strong>${fmtMs(latestTest.cue_mono_ms)}</strong></div>
          <div><span class="muted">confirmed</span><strong>${fmtMs(latestTest.confirmed_mono_ms)}</strong></div>
          <div><span class="muted">hidden</span><strong>${fmtMs(latestTest.hidden_mono_ms)}</strong></div>
          <div><span class="muted">关闭前显示</span><strong>${fmtMs(latestTest.device_active_dismiss_display_ms)}</strong></div>
        </div>
        ${latestTest.error ? `<div class="telemetry-err">错误：${escapeHtml(latestTest.error)}</div>` : ''}
      </div>`
    : '';

  const rowsHtml = state.sessions.length
    ? state.sessions
        .map((s) => {
          const lm = s.latest_message;
          const msgInfo = lm
            ? `${escapeHtml(lm.stimulus_id)} (${escapeHtml(lm.strategy)}) · ${escapeHtml(lm.delivery_status)}${lm.dismissed ? ' · 已关闭' : lm.showing ? ' · 在显' : ''}`
            : '<span class="muted">尚无发送</span>';
          const dotClass = s.phase === 'COMPLETED' ? 'ok' : 'accent';
          const statusCell = `<span class="meta-chip subtle"><span class="status-dot ${dotClass}"></span>${escapeHtml(phaseLabel(s.phase, s.current_trial_index))}</span>`;
          return `
            <tr>
              <td><strong>${escapeHtml(s.participant_id)}</strong><div class="muted">${fmtTime(s.created_at_wall)}</div></td>
              <td>${statusCell}</td>
              <td>${s.formal_completed} / ${s.formal_total}</td>
              <td>${msgInfo}</td>
              <td>${s.nasa_tlx_mean !== null ? s.nasa_tlx_mean.toFixed(2) : '—'}</td>
              <td>${s.anomalies_count > 0 ? `<span class="meta-chip subtle"><span class="status-dot warn"></span>${s.anomalies_count}</span>` : '<span class="muted">0</span>'}</td>
              <td>
                <div class="link-group">
                  <a class="btn btn-secondary btn-sm" href="/sl?session=${encodeURIComponent(s.session_id)}" target="_blank">打开</a>
                  <a class="btn btn-ghost" href="/api/sessions/${encodeURIComponent(s.session_id)}/export/trials.csv">CSV</a>
                  <a class="btn btn-ghost" href="/api/sessions/${encodeURIComponent(s.session_id)}/export/full.json">JSON</a>
                  <button class="btn btn-danger-ghost" data-del="${escapeHtml(s.session_id)}">归档</button>
                </div>
              </td>
            </tr>`;
        })
        .join('')
    : '<tr><td colspan="7" class="muted empty-cell">暂无会话，请在上方创建首个静态低负荷被试会话。</td></tr>';

  adminApp.innerHTML = `
    <div class="admin-grid">
      <div class="surface surface-compact">
        <p class="eyebrow">Hardware &amp; Image Card Telemetry · SL</p>
        <h2>雷鸟眼镜联调与 SL 卡片管理</h2>
        <div class="kv-table">
          <div class="kv-row"><div class="kv-k">运行模式</div><div class="kv-v">${isDevice ? '真机（glasses-display/2 图片卡片）' : 'Mock 预演'}</div></div>
          <div class="kv-row"><div class="kv-k">设备标识 / 路由</div><div class="kv-v">${escapeHtml(gs.device_id || gs.route || '—')}</div></div>
          <div class="kv-row"><div class="kv-k">呈现与触发</div><div class="kv-v">${escapeHtml(renderSpecText)} · ET0 第3行+${m.et0_row3_delay_ms}ms</div></div>
          <div class="kv-row"><div class="kv-k">卡片与能力</div><div class="kv-v">${escapeHtml(capSummary)}${cd ? ` · 本地 ${cd.loaded_count}/${cd.total_cards} 张${isDevice ? ` · 已同步 ${cd.synced_count}/${cd.total_cards} 张` : ''}` : ''}</div></div>
        </div>
        ${m.device_problem ? `<div class="banner-err banner-flush">${escapeHtml(m.device_problem)}</div>` : ''}

        ${isImageMode && cd ? `
        <div class="card-tuning-box">
          <div class="tuning-row">
            <label class="field-label" for="cardWidthInput">眼镜端显示宽度（单眼画布 640×480，允许 100–600 px）</label>
            <div class="scale-pills">${scalePresetBtns}</div>
            <div class="width-apply-row">
              <input id="cardWidthInput" class="text-input width-input" type="number" min="100" max="600" step="1" value="${escapeHtml(currentWidthPx)}" ${scaleLocked ? 'disabled' : ''}>
              <button id="applyWidthBtn" class="btn btn-secondary btn-sm" ${scaleLocked ? 'disabled' : ''}>应用宽度（px）</button>
              <button id="reloadCardsBtn" class="btn btn-secondary btn-sm" ${state.busy ? 'disabled' : ''}>${ICONS.refresh} 重新扫描卡片</button>
              <span class="muted">当前折合 ${(cd.width_px / cd.base_width_px).toFixed(2)}× · 占单眼宽 ${Math.round((cd.width_px / 640) * 100)}%</span>
            </div>
          </div>
          <div class="tuning-row">
            <label class="field-label" for="testCardSelect">选择试发卡片（透明底 2× 高清 PNG）</label>
            <select id="testCardSelect" class="select-input">${cardOptions}</select>
          </div>
          ${selectedCard ? `
          <div class="waveguide-stage" aria-label="单眼 640×480 光波导居中比例预览">
            <div class="waveguide-label">单眼 640×480 视野占比模拟（${cd.width_px} px）</div>
            <img id="waveguidePreviewImg" class="waveguide-card-img" src="${escapeHtml(selectedCard.url_path)}" alt="${escapeHtml(selectedCard.label)}">
          </div>` : `
          <div class="card-empty-state">
            SL 透明底卡片待导入（当前 ${cd.loaded_count}/${cd.total_cards} 张）。待 Figma 导图存入 <code>assets/cards/</code> 后，点击「重新扫描卡片」或刷新页面即可自动加载。
          </div>`}
        </div>` : ''}

        <div class="link-group actions-bottom">
          ${isDevice ? `<button id="wakeBtn" class="btn btn-secondary btn-sm" ${scaleLocked ? 'disabled' : ''}>${ICONS.sun} 唤醒并打开显示端</button><button id="probeBtn" class="btn btn-secondary btn-sm">${ICONS.refresh} 重新探测</button><button id="syncCardsBtn" class="btn btn-secondary btn-sm" ${scaleLocked || !cd?.ready_all_cards ? 'disabled' : ''}>${ICONS.upload} 预传 10 张卡片</button><button id="reconnectBtn" class="btn btn-secondary btn-sm">重连</button>` : ''}
          <button id="testSendBtn" class="btn btn-primary btn-sm" ${testDisabled ? 'disabled' : ''}>${ICONS.send} 发送选中卡片（15秒）</button>
          ${dismissRequestId ? `<button id="testDismissBtn" class="btn btn-secondary btn-sm">${ICONS.x} 关闭消息（Esc）</button>` : ''}
        </div>
        <div class="muted note-mt">测试发卡时，可直接按键盘 <strong>Esc</strong> 键立即关闭眼镜通知并校验关闭时间戳。</div>
        ${testTelemetryHtml}
        ${m.has_active_formal_trial ? '<div class="muted note-mt">正式试次进行中，已自动锁定宽度调节与手动测试发镜。</div>' : ''}
      </div>

      <div class="surface surface-compact">
        <p class="eyebrow">New SL Session</p>
        <h2>开启静态低负荷会话</h2>
        <p class="muted card-sub">创建时自动冻结材料版本（${escapeHtml(m.material_version)}）、当前卡片宽度（${cd ? `${cd.width_px}px / ${cd.scale.toFixed(2)}×` : '默认'}）与首批 5 人官方排班序列。</p>
        <div class="form-inline">
          <div class="field">
            <label class="field-label" for="adminPid">被试编号</label>
            <select id="adminPid" class="select-input">${pidOptions}</select>
          </div>
        </div>
        <div class="actions actions-bottom">
          <button id="createSessionBtn" class="btn btn-primary" ${state.busy || Boolean(m.device_problem) ? 'disabled' : ''}>创建并打开被试端 ${ICONS.arrowRight}</button>
        </div>
      </div>
    </div>

    ${state.notice ? `<div class="banner-info banner-flush">${escapeHtml(state.notice)}</div>` : ''}
    ${state.error ? `<div class="banner-err banner-flush">${escapeHtml(state.error)}</div>` : ''}

    <div class="surface surface-compact">
      <div class="section-head">
        <div>
          <p class="eyebrow">SL Sessions &amp; Export</p>
          <h2>实验进度与数据导出</h2>
        </div>
        <div class="link-group">
          <a class="btn btn-secondary btn-sm" href="/api/export/trials.csv">${ICONS.download} 导出逐试次 CSV</a>
          <a class="btn btn-secondary btn-sm" href="/api/export/nasa-tlx.csv">${ICONS.download} 导出 NASA-TLX CSV</a>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>被试</th>
              <th>当前状态</th>
              <th>正式进度</th>
              <th>最新消息状态</th>
              <th>负荷均值</th>
              <th>异常</th>
              <th>操作与导出</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    </div>
  `;

  const previewImg = document.getElementById('waveguidePreviewImg');
  if (previewImg && cd) {
    const pct = Math.min(94, Math.max(15, (cd.width_px / 640) * 100));
    previewImg.style.width = `${pct.toFixed(1)}%`;
  }

  document.getElementById('adminPid')?.addEventListener('change', (ev) => {
    state.selectedPid = ev.target.value;
  });

  document.getElementById('testCardSelect')?.addEventListener('change', (ev) => {
    state.selectedCardId = ev.target.value;
    render();
  });

  document.getElementById('cardWidthInput')?.addEventListener('input', (ev) => {
    state.widthDraft = ev.target.value;
  });

  const applyWidth = async (px) => {
    state.busy = true;
    state.error = '';
    state.notice = '';
    render();
    try {
      const res = await api('/api/device/card-width', {
        method: 'POST',
        body: JSON.stringify({ width_px: Number(px) }),
      });
      state.widthDraft = null;
      const w = res.card_display?.width_px ?? px;
      const sc = res.card_display?.scale ?? w / 422;
      state.notice = `眼镜端图片显示宽度已更新为 ${w} px（折合 ${Number(sc).toFixed(2)}×）。`;
    } catch (err) {
      state.error = err.message;
    } finally {
      state.busy = false;
      await refresh();
    }
  };

  adminApp.querySelectorAll('[data-scale-px]').forEach((btn) => {
    btn.addEventListener('click', () => void applyWidth(Number(btn.dataset.scalePx)));
  });

  document.getElementById('applyWidthBtn')?.addEventListener('click', () => {
    const inputEl = document.getElementById('cardWidthInput');
    if (inputEl) void applyWidth(Number(inputEl.value));
  });

  document.getElementById('reloadCardsBtn')?.addEventListener('click', async () => {
    state.busy = true;
    state.error = '';
    state.notice = '';
    render();
    try {
      const res = await api('/api/device/reload-cards', { method: 'POST' });
      const info = res.card_display;
      state.notice = `已重新扫描 SL 卡片目录：载入 ${info.loaded_count}/${info.total_cards} 张。`;
    } catch (err) {
      state.error = err.message;
    } finally {
      state.busy = false;
      await refresh();
    }
  });

  document.getElementById('wakeBtn')?.addEventListener('click', async () => {
    state.busy = true;
    state.error = '';
    state.notice = '';
    render();
    try {
      await api('/api/device/wake', { method: 'POST' });
      state.notice = '已发送唤醒指令并拉起 v2.4.1 共享显示端。';
    } catch (err) {
      state.error = err.message;
    } finally {
      state.busy = false;
      await refresh();
    }
  });

  document.getElementById('syncCardsBtn')?.addEventListener('click', async () => {
    state.busy = true;
    state.error = '';
    state.notice = '';
    render();
    try {
      const res = await api('/api/device/sync-cards', { method: 'POST' });
      state.notice = `已向眼镜预传全部 ${res.synced}/${res.total} 张 SL 透明底卡片并完成逐张解码验证。`;
    } catch (err) {
      state.error = err.message;
    } finally {
      state.busy = false;
      await refresh();
    }
  });

  document.getElementById('probeBtn')?.addEventListener('click', async () => {
    state.busy = true;
    state.error = '';
    state.notice = '';
    render();
    try {
      await api('/api/device/probe', { method: 'POST' });
      state.notice = '设备探测完成。';
    } catch (err) {
      state.error = err.message;
    } finally {
      state.busy = false;
      await refresh();
    }
  });

  document.getElementById('reconnectBtn')?.addEventListener('click', async () => {
    state.busy = true;
    state.error = '';
    state.notice = '';
    render();
    try {
      await api('/api/device/reconnect', { method: 'POST' });
      state.notice = '已重新连接眼镜设备。';
    } catch (err) {
      state.error = err.message;
    } finally {
      state.busy = false;
      await refresh();
    }
  });

  document.getElementById('testSendBtn')?.addEventListener('click', async () => {
    state.busy = true;
    state.error = '';
    state.notice = '';
    render();
    try {
      const res = await api('/api/device/test-send', {
        method: 'POST',
        body: JSON.stringify({ stimulus_id: state.selectedCardId }),
      });
      state.lastTestRequestId = res.request_id || '';
      const widthInfo = res.image_width_px ? ` · ${res.image_width_px}px（${Number(res.card_scale).toFixed(2)}×）` : '';
      state.notice = `已提交测试卡片 ${res.stimulus_id}${widthInfo}（${res.request_id}）。请戴上眼镜确认观感与音画同步，按 Esc 可立即关闭。`;
    } catch (err) {
      state.error = err.message;
    } finally {
      state.busy = false;
      await refresh();
    }
  });

  document.getElementById('testDismissBtn')?.addEventListener('click', () => {
    void dismissActiveFromAdmin(dismissRequestId, false);
  });

  document.getElementById('createSessionBtn')?.addEventListener('click', async () => {
    const pid = document.getElementById('adminPid').value;
    state.error = '';
    state.notice = '';
    try {
      const res = await api('/api/sessions', {
        method: 'POST',
        body: JSON.stringify({ participant_id: pid }),
      });
      state.notice = `已为 ${res.participant_id} 创建静态低负荷会话（${res.session_id}）。`;
      window.open(`/sl?session=${encodeURIComponent(res.session_id)}`, '_blank');
      await refresh();
    } catch (err) {
      state.error = err.message;
      render();
    }
  });

  adminApp.querySelectorAll('[data-del]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.del;
      if (!confirm(`确认归档（软删除）会话 ${id}？（原始 SQLite 记录不会物理删除）`)) return;
      try {
        await api(`/api/sessions/${encodeURIComponent(id)}/delete`, { method: 'POST' });
        state.notice = `已归档会话 ${id}。`;
        await refresh();
      } catch (err) {
        state.error = err.message;
        render();
      }
    });
  });
}

async function dismissActiveFromAdmin(explicitRequestId = '', viaEsc = false) {
  const activeId =
    explicitRequestId ||
    state.meta?.active_showing?.request_id ||
    state.lastTestRequestId ||
    (state.meta?.latest_manual_test?.showing ? state.meta.latest_manual_test.request_id : '');
  if (!activeId) return;
  state.error = '';
  state.notice = '';
  try {
    const res = await api('/api/device/test-dismiss', {
      method: 'POST',
      body: JSON.stringify({ request_id: activeId }),
    });
    const prefix = viaEsc ? '已按 Esc 提交关闭命令' : '关闭命令已提交';
    state.notice = `${prefix}（结果：${res.status}）。`;
    await refresh();
  } catch (err) {
    state.error = err.message;
    render();
  }
}

let lastAdminEscMs = 0;
window.addEventListener(
  'keydown',
  (ev) => {
    if (ev.key !== 'Escape' || ev.repeat) return;
    const activeId =
      state.meta?.active_showing?.request_id ||
      (state.meta?.latest_manual_test?.showing ? state.meta.latest_manual_test.request_id : '') ||
      state.lastTestRequestId;
    if (!activeId) return;
    const now = performance.now();
    if (now - lastAdminEscMs < 150) return;
    lastAdminEscMs = now;
    ev.preventDefault();
    ev.stopPropagation();
    void dismissActiveFromAdmin(activeId, true);
  },
  true,
);

let pollHandle = null;
function scheduleRefresh() {
  if (pollHandle) clearTimeout(pollHandle);
  const showing = Boolean(state.meta?.active_showing || state.meta?.latest_manual_test?.showing);
  pollHandle = setTimeout(async () => {
    await refresh();
    scheduleRefresh();
  }, showing ? 600 : 2500);
}

async function refresh() {
  try {
    const [meta, list] = await Promise.all([api('/api/meta'), api('/api/sessions')]);
    state.meta = meta;
    state.sessions = list.sessions || [];
  } catch (err) {
    state.error = err.message;
  }
  render();
}

void refresh().then(() => scheduleRefresh());
