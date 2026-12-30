const adminApp = document.getElementById('adminApp');
const adminTopMeta = document.getElementById('adminTopMeta');

const ICONS = {
  refresh:
    '<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg>',
  externalLink:
    '<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>',
  send:
    '<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.03 15.76a3 3 0 0 0-1.8-1.8l-5.71-2.08a1 1 0 0 1 .1-1.8l17-7a1 1 0 0 1 1.3 1.3l-7 17a1 1 0 0 1-1.86-.04z"/><path d="M20.7 3.3 9.34 14.66"/></svg>',
  x:
    '<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
  download:
    '<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/></svg>',
  arrowRight:
    '<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>',
};

const state = {
  meta: null,
  sessions: [],
  busy: false,
  notice: '',
  error: '',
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

function phaseLabel(phase, idx) {
  const map = {
    INTRO: '实验说明',
    TRIAL_CONTEXT: idx === 0 ? '练习 · 情境' : `试次 ${idx} · 情境`,
    TRIAL_STAGE1: idx === 0 ? '练习 · 阶段 1' : `试次 ${idx} · 阶段 1`,
    TRIAL_TRANSITION: idx === 0 ? '练习 · 过渡' : `试次 ${idx} · 过渡`,
    TRIAL_STAGE2: idx === 0 ? '练习 · 阶段 2' : `试次 ${idx} · 阶段 2`,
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
        ? '<span class="chip"><span class="dot danger"></span>真机未就绪</span>'
        : '<span class="chip"><span class="dot ok"></span>雷鸟真机在线</span>'
      : '<span class="chip"><span class="dot accent"></span>Mock 预演模式</span>';

  adminTopMeta.innerHTML = `
    ${modeChip}
    <a class="btn btn-ghost" href="/sh" target="_blank">被试端入口 ${ICONS.externalLink}</a>
    <button id="refreshBtn" class="btn btn-secondary btn-sm">${ICONS.refresh} 刷新</button>
  `;
  document.getElementById('refreshBtn')?.addEventListener('click', () => void refresh());
}

function render() {
  renderTopbar();
  const m = state.meta;
  if (!m) {
    adminApp.innerHTML = '<div class="panel"><p class="muted">正在加载控制台状态…</p></div>';
    return;
  }

  const gs = m.glasses_status || {};
  const isDevice = m.glasses_mode === 'device';
  const caps = gs.capabilities;
  const capSummary = !isDevice
    ? 'Mock 模式（仅流程预演，不产生真机证据）'
    : caps
      ? `${gs.protocol || 'unknown'} · show_text=${caps.commands?.includes('show_text') ? '支持' : '缺失'} · timed_confirmable=${caps.display_modes?.includes('timed_confirmable') ? '支持' : '缺失'} · tone=${caps.tone ? '支持' : '缺失'}`
      : '尚未探测到设备能力';

  const totalSessions = state.sessions.length;
  const completedCount = state.sessions.filter((s) => s.phase === 'COMPLETED').length;
  const activeCount = totalSessions - completedCount;
  const totalAnomalies = state.sessions.reduce((acc, s) => acc + (s.anomalies_count || 0), 0);

  const pidOptions = (m.allowed_participants || [])
    .map((p) => `<option value="${p}">${p === 'TEST' ? 'TEST（流程预演）' : p}</option>`)
    .join('');

  const rowsHtml = state.sessions.length
    ? state.sessions
        .map((s) => {
          const lm = s.last_message;
          const msgInfo = lm
            ? `${escapeHtml(lm.stimulus_id)} (${escapeHtml(lm.strategy)}) · ${escapeHtml(lm.delivery_status)}${lm.dismissed ? ' · 已关闭' : lm.showing ? ' · 在显' : ''}`
            : '<span class="muted">尚无发送</span>';
          const dotClass = s.phase === 'COMPLETED' ? 'ok' : 'accent';
          const statusCell = `<span class="chip plain"><span class="dot ${dotClass}"></span>${escapeHtml(phaseLabel(s.phase, s.current_trial_index))}</span>`;
          return `
            <tr>
              <td><strong>${escapeHtml(s.participant_id)}</strong><div class="muted">${fmtTime(s.created_at_wall)}</div></td>
              <td>${statusCell}</td>
              <td>${s.formal_completed} / ${s.formal_total}</td>
              <td>${msgInfo}</td>
              <td>${s.nasa_tlx_mean !== null ? s.nasa_tlx_mean.toFixed(2) : '—'}</td>
              <td>${s.anomalies_count > 0 ? `<span class="chip plain"><span class="dot warn"></span>${s.anomalies_count}</span>` : '<span class="muted">0</span>'}</td>
              <td>
                <div class="link-group">
                  <a class="btn btn-secondary btn-sm" href="/sh?session=${encodeURIComponent(s.session_id)}" target="_blank">打开</a>
                  <a class="btn btn-ghost" href="/api/sessions/${encodeURIComponent(s.session_id)}/export/trials.csv">CSV</a>
                  <a class="btn btn-ghost" href="/api/sessions/${encodeURIComponent(s.session_id)}/export/full.json">JSON</a>
                  <button class="btn btn-danger-ghost" data-del="${escapeHtml(s.session_id)}">归档</button>
                </div>
              </td>
            </tr>`;
        })
        .join('')
    : '<tr><td colspan="7" class="muted empty-cell">暂无会话，请在上方创建首个被试会话。</td></tr>';

  const testDisabled = state.busy || m.has_active_formal_trial || Boolean(m.active_showing);

  adminApp.innerHTML = `
    <section class="kpi-strip" aria-label="实验运行概览">
      <div class="kpi-cell"><div class="kpi-k">Sessions</div><div class="kpi-v">${totalSessions}</div></div>
      <div class="kpi-cell"><div class="kpi-k">In Progress</div><div class="kpi-v">${activeCount}</div></div>
      <div class="kpi-cell"><div class="kpi-k">Completed</div><div class="kpi-v">${completedCount}</div></div>
      <div class="kpi-cell"><div class="kpi-k">Anomalies</div><div class="kpi-v">${totalAnomalies}</div></div>
    </section>

    <div class="admin-grid">
      <section class="panel panel-compact">
        <p class="eyebrow">Hardware Telemetry</p>
        <h2>雷鸟眼镜联调状态</h2>
        <div class="kv-table">
          <div class="kv-row"><div class="kv-k">运行模式</div><div class="kv-v">${isDevice ? '真机（SharedGlassesAdapter）' : 'Mock 预演'}</div></div>
          <div class="kv-row"><div class="kv-k">设备标识 / 路由</div><div class="kv-v">${escapeHtml(gs.device_id || gs.route || '—')}</div></div>
          <div class="kv-row"><div class="kv-k">呈现规格</div><div class="kv-v">show_text · ${escapeHtml(m.display_mode)} · ${m.display_duration_ms / 1000}s</div></div>
          <div class="kv-row"><div class="kv-k">能力核验</div><div class="kv-v">${escapeHtml(capSummary)}</div></div>
        </div>
        ${m.device_problem ? `<div class="alert-summary" role="alert">${escapeHtml(m.device_problem)}</div>` : ''}
        <div class="link-group actions-bottom">
          ${isDevice ? `<button id="probeBtn" class="btn btn-secondary btn-sm">${ICONS.refresh} 重新探测</button><button id="reconnectBtn" class="btn btn-secondary btn-sm">重连设备</button>` : ''}
          <button id="testSendBtn" class="btn btn-primary btn-sm" ${testDisabled ? 'disabled' : ''}>${ICONS.send} 发送 15 秒测试消息</button>
          ${state.lastTestRequestId ? `<button id="testDismissBtn" class="btn btn-secondary btn-sm">${ICONS.x} 测试关闭消息</button>` : ''}
        </div>
        ${m.has_active_formal_trial ? '<div class="muted note-mt">正式试次进行中，已自动锁定手动测试发镜。</div>' : ''}
      </section>

      <section class="panel panel-compact">
        <p class="eyebrow">Session Launcher</p>
        <h2>开启被试会话</h2>
        <p class="muted card-sub">创建时自动冻结材料版本（${escapeHtml(m.material_version)}）与位置平衡拉丁方分配。</p>
        <div class="form-inline">
          <div class="field">
            <label class="field-label" for="adminPid">被试编号</label>
            <select id="adminPid" class="select-input">${pidOptions}</select>
          </div>
        </div>
        <div class="actions actions-bottom">
          <button id="createSessionBtn" class="btn btn-primary" ${state.busy || Boolean(m.device_problem) ? 'disabled' : ''}>创建并打开被试端 ${ICONS.arrowRight}</button>
        </div>
      </section>
    </div>

    ${state.notice ? `<div class="notice-bar" role="status">${escapeHtml(state.notice)}</div>` : ''}
    ${state.error ? `<div class="alert-summary" role="alert">${escapeHtml(state.error)}</div>` : ''}

    <section class="panel panel-compact">
      <div class="section-head">
        <div>
          <p class="eyebrow">Sessions & Export</p>
          <h2>实验进度与数据导出</h2>
        </div>
        <div class="link-group">
          <a class="btn btn-secondary btn-sm" href="/api/export/trials.csv">${ICONS.download} 导出逐试次 CSV</a>
          <a class="btn btn-secondary btn-sm" href="/api/export/nasa-tlx.csv">${ICONS.download} 导出 NASA-TLX CSV</a>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <caption class="visually-hidden">全部被试会话状态与数据导出表</caption>
          <thead>
            <tr>
              <th scope="col">被试</th>
              <th scope="col">当前状态</th>
              <th scope="col">正式进度</th>
              <th scope="col">最新消息状态</th>
              <th scope="col">负荷均值</th>
              <th scope="col">异常</th>
              <th scope="col">操作与导出</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    </section>
  `;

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
      const res = await api('/api/device/test-send', { method: 'POST' });
      state.lastTestRequestId = res.request_id || '';
      state.notice = `测试消息已发送（${res.request_id}，状态：${res.delivery_status}）。请在眼镜确认显示并测试关闭。`;
    } catch (err) {
      state.error = err.message;
    } finally {
      state.busy = false;
      await refresh();
    }
  });

  document.getElementById('testDismissBtn')?.addEventListener('click', async () => {
    if (!state.lastTestRequestId) return;
    state.error = '';
    state.notice = '';
    try {
      const res = await api('/api/device/test-dismiss', {
        method: 'POST',
        body: JSON.stringify({ request_id: state.lastTestRequestId }),
      });
      state.notice = `测试关闭命令已提交（结果：${res.status}）。`;
      await refresh();
    } catch (err) {
      state.error = err.message;
      render();
    }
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
      state.notice = `已为 ${res.participant_id} 创建会话（${res.session_id}）。`;
      window.open(`/sh?session=${encodeURIComponent(res.session_id)}`, '_blank');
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

refresh();
setInterval(refresh, 3000);
