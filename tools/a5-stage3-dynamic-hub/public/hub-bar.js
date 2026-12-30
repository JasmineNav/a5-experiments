(() => {
  'use strict';

  const modeMeta = document.querySelector('meta[name="a5-hub-mode"]');
  const roleMeta = document.querySelector('meta[name="a5-hub-role"]');
  const PAGE_MODE = modeMeta?.getAttribute('content') === 'ml' ? 'ml' : 'mh';
  const PAGE_ROLE = roleMeta?.getAttribute('content') || 'admin';

  const MODE_LABEL = {
    mh: '动态高负荷（MH · 2-back）',
    ml: '动态低负荷（ML · 寻访 5 位倒序）',
  };

  async function hubApi(path, method = 'GET', body = null) {
    const opts = { method, headers: {} };
    if (body !== null) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(path, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `HTTP ${res.status}`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function escapeHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ---------- Non-Admin Clients (/mobile, /exhibit): Compact Strip + Auto Mode Sync ----------
  if (PAGE_ROLE !== 'admin') {
    const strip = document.createElement('div');
    strip.className = 'a5-hub-client-strip';
    strip.innerHTML = `
      <span>当前模式：<strong>${escapeHtml(MODE_LABEL[PAGE_MODE])}</strong></span>
      <span id="a5-hub-sync-note">已连接统一动态台</span>
    `;
    if (PAGE_ROLE === 'mobile') {
      document.body.prepend(strip);
    }

    let switching = false;
    setInterval(async () => {
      if (switching) return;
      try {
        const res = await fetch('/api/hub/mode', { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        if (data.mode && data.mode !== PAGE_MODE) {
          switching = true;
          const note = document.getElementById('a5-hub-sync-note');
          if (note) note.textContent = `中控台已切换至 ${MODE_LABEL[data.mode] || data.mode}，正在切换…`;
          window.location.reload();
        }
      } catch {
        // transient Wi-Fi blip; keep current page intact
      }
    }, 1500);
    return;
  }

  // ---------- Admin Unified Control Bar + Save Snapshot + Live Report Dialog ----------
  const bar = document.createElement('div');
  bar.className = 'a5-hub-bar';
  bar.innerHTML = `
    <div class="a5-hub-bar-inner">
      <div class="a5-hub-group">
        <span class="a5-hub-brand">A5 动态统一中控台</span>
        <nav class="a5-hub-mode-nav" aria-label="动态实验负荷模式切换">
          <button type="button" class="a5-hub-mode-btn" id="hub-mode-mh" aria-pressed="${PAGE_MODE === 'mh'}">动态高负荷（MH · 2-back）</button>
          <button type="button" class="a5-hub-mode-btn" id="hub-mode-ml" aria-pressed="${PAGE_MODE === 'ml'}">动态低负荷（ML · 寻访5位倒序）</button>
        </nav>
        <span id="hub-glasses-pill" class="a5-hub-pill">眼镜检查中…</span>
        <button type="button" class="a5-hub-btn" id="hub-btn-wake">唤醒眼镜</button>
        <button type="button" class="a5-hub-btn" id="hub-btn-sync-all">同步全部30张卡</button>
      </div>
      <div class="a5-hub-group">
        <span id="hub-autosave-meta" class="a5-hub-autosave-meta">自动保存就绪</span>
        <button type="button" class="a5-hub-btn is-info" id="hub-btn-report">查看被试作答情况</button>
        <button type="button" class="a5-hub-btn is-save" id="hub-btn-save">保存当前被试作答到本地</button>
      </div>
    </div>
    <div id="hub-toast" class="a5-hub-toast" role="status" aria-live="polite" hidden></div>
  `;
  document.body.prepend(bar);

  const dialog = document.createElement('dialog');
  dialog.id = 'hub-report-dialog';
  dialog.className = 'a5-hub-dialog';
  dialog.setAttribute('closedby', 'any');
  dialog.innerHTML = `
    <div class="a5-hub-dialog-head">
      <h3 class="a5-hub-dialog-title" id="hub-dlg-title">被试作答情况实况</h3>
      <div class="a5-hub-group">
        <label for="hub-dlg-session" class="a5-hub-dlg-label">切换被试：</label>
        <select id="hub-dlg-session" class="a5-hub-select"></select>
        <button type="button" class="a5-hub-btn is-save" id="hub-dlg-save">保存该被试作答到本地</button>
        <button type="button" class="a5-hub-btn" id="hub-dlg-close">关闭</button>
      </div>
    </div>
    <div class="a5-hub-dialog-body" id="hub-dlg-body">
      <p>正在加载作答数据…</p>
    </div>
  `;
  document.body.append(dialog);

  const toastEl = document.getElementById('hub-toast');
  let toastTimer = null;
  let latestHubStatus = null;

  function showToast(msg, isError = false, durationMs = 7000) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.toggle('is-error', isError);
    toastEl.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
    }, durationMs);
  }

  function currentTargetSessionId() {
    if (window.__A5_HUB_SELECTED_SESSION_ID__) {
      return window.__A5_HUB_SELECTED_SESSION_ID__;
    }
    const bucket = latestHubStatus?.[PAGE_MODE];
    return bucket?.active_session_id || null;
  }

  function renderStatus(st) {
    latestHubStatus = st;
    const pill = document.getElementById('hub-glasses-pill');
    if (pill) {
      const ready = Boolean(st.glasses?.ready) && !st.device_problem;
      pill.classList.toggle('is-ok', ready);
      pill.classList.toggle('is-warn', !ready);
      const route = st.glasses?.route ? ` (${st.glasses.route})` : '';
      pill.textContent = ready
        ? `眼镜 READY${route}`
        : `眼镜未就绪：${st.device_problem || st.glasses?.error || '离线'}`;
    }

    const snap = st[PAGE_MODE]?.last_snapshot;
    const metaEl = document.getElementById('hub-autosave-meta');
    if (metaEl) {
      if (snap) {
        const tag = snap.trigger === 'manual' ? '手动已存' : snap.trigger === 'auto' ? '自动已存' : '启动已备份';
        const who = snap.participant_id ? `${snap.participant_id} (${snap.formal_completed}/${snap.formal_total})` : `共 ${snap.total_sessions_backed_up} 人`;
        const hhmmss = (snap.saved_at_local || '').split(' ')[1] || snap.saved_at_local;
        metaEl.textContent = `${tag}：${who} · ${hhmmss}`;
        metaEl.title = snap.snapshot_dir || snap.latest_all_dir || '';
      } else {
        metaEl.textContent = '自动保存就绪';
      }
    }

    // If another admin window switched mode, follow automatically
    if (st.active_mode && st.active_mode !== PAGE_MODE) {
      window.location.reload();
    }
  }

  async function refreshHubStatus() {
    try {
      const st = await hubApi('/api/hub/status');
      renderStatus(st);
    } catch {
      // ignore transient errors
    }
  }

  async function switchMode(targetMode) {
    if (targetMode === PAGE_MODE) return;
    try {
      await hubApi('/api/hub/mode', 'POST', { mode: targetMode, force: false });
      window.location.reload();
    } catch (err) {
      if (err.status === 409) {
        const ok = window.confirm(`${err.message}\n\n确定仍要强制切换至「${MODE_LABEL[targetMode]}」吗？`);
        if (ok) {
          await hubApi('/api/hub/mode', 'POST', { mode: targetMode, force: true });
          window.location.reload();
        }
      } else {
        showToast(`切换失败：${err.message}`, true);
      }
    }
  }

  async function triggerManualSave(sessionIdOverride = null) {
    const btn = document.getElementById('hub-btn-save');
    const dlgBtn = document.getElementById('hub-dlg-save');
    if (btn) btn.disabled = true;
    if (dlgBtn) dlgBtn.disabled = true;
    try {
      const sid = sessionIdOverride ?? currentTargetSessionId();
      const res = await hubApi('/api/hub/save-snapshot', 'POST', {
        mode: PAGE_MODE,
        session_id: sid,
      });
      if (res.status) renderStatus(res.status);
      const snap = res.snapshot;
      const who = snap.participant_id
        ? `${snap.participant_id}（正式 ${snap.formal_completed}/${snap.formal_total}${snap.has_tlx ? ' + 量表' : ''}）`
        : `全员 ${snap.total_sessions_backed_up} 份会话`;
      const pathHint = snap.snapshot_dir || snap.latest_all_dir;
      showToast(`已保存 ${who} 作答快照与全量 CSV 至本地：${pathHint}`, false, 10000);
    } catch (err) {
      showToast(`保存作答失败：${err.message}`, true, 9000);
    } finally {
      if (btn) btn.disabled = false;
      if (dlgBtn) dlgBtn.disabled = false;
    }
  }

  function renderReportIntoDialog(report) {
    const titleEl = document.getElementById('hub-dlg-title');
    const selEl = document.getElementById('hub-dlg-session');
    const bodyEl = document.getElementById('hub-dlg-body');
    if (!titleEl || !selEl || !bodyEl) return;

    titleEl.textContent = `${report.mode_label} · 作答实况${report.participant_id ? `（${report.participant_id}）` : ''}`;

    selEl.replaceChildren();
    for (const s of report.sessions || []) {
      const opt = document.createElement('option');
      opt.value = s.session_id;
      const extra = s.load_condition ? ` [${s.load_condition}/${s.exhibit_group || '-'}]` : '';
      opt.textContent = `${s.participant_id}${extra} · ${s.phase} (${s.formal_completed}/9) · ${s.session_id}`;
      if (s.session_id === report.selected_session_id) opt.selected = true;
      selEl.append(opt);
    }

    if (!report.selected_session_id) {
      bodyEl.innerHTML = '<p>当前模式下暂无会话记录。</p>';
      return;
    }

    const tlxText = report.nasa_tlx
      ? `已填（均分 ${report.nasa_tlx.mean_perf_reversed ?? '—'}）`
      : '未填';

    let tableHtml = '';
    if (report.mode === 'mh') {
      const rows = (report.trials || [])
        .map((r) => {
          const idxLabel = r.is_practice ? '0 (练)' : String(r.trial_index);
          const s1 = r.s1_targets > 0 ? `${r.s1_hits}/${r.s1_targets} (${r.s1_fas})` : '—';
          const notif =
            r.s1_notif_targets > 0
              ? `${r.s1_notif_hits}/${r.s1_notif_targets}${r.s1_notif_mean_rt_ms !== null ? ` · ${Math.round(r.s1_notif_mean_rt_ms)}ms` : ''}`
              : '—';
          const s2 = r.s2_targets > 0 ? `${r.s2_hits}/${r.s2_targets} (${r.s2_fas})` : '—';
          const dur =
            r.strategy === 'ET3'
              ? '未弹出'
              : r.glasses_display_duration_ms !== null
                ? `${(r.glasses_display_duration_ms / 1000).toFixed(2)}s`
                : r.message_status || '—';
          const q21 = r.q2_1_choice ? `${r.q2_1_choice}(${r.q2_1_correct ? '对' : '错'})` : '—';
          return `<tr>
            <td>${escapeHtml(idxLabel)}</td>
            <td>${escapeHtml(r.condition_code)}</td>
            <td>${escapeHtml(r.notification_id)}</td>
            <td>${escapeHtml(s1)}</td>
            <td>${escapeHtml(notif)}</td>
            <td>${escapeHtml(s2)}</td>
            <td>${escapeHtml(dur)}</td>
            <td>${escapeHtml(r.q1_interference ?? '—')}</td>
            <td>${escapeHtml(r.q2_notice ?? '—')}</td>
            <td>${escapeHtml(q21)}</td>
            <td>${escapeHtml(r.q3_acceptability ?? '—')}</td>
            <td>${escapeHtml(r.q4_preference ?? '—')}</td>
            <td>${escapeHtml(r.anomalies_count)}</td>
          </tr>`;
        })
        .join('');
      tableHtml = `
        <div class="a5-hub-table-wrap" tabindex="0" role="region" aria-label="高负荷逐轮作答汇总">
          <table class="a5-hub-table">
            <thead>
              <tr>
                <th>轮次</th><th>条件</th><th>通知</th><th>S1命中(误报)</th><th>通知窗/RT</th><th>S2命中(误报)</th><th>眼镜亮屏</th><th>Q1干扰</th><th>Q2察觉</th><th>Q2.1理解</th><th>Q3接受</th><th>Q4偏好</th><th>异常</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      `;
    } else {
      const rows = (report.trials || [])
        .map((r) => {
          const idxLabel = r.is_practice ? '0 (练)' : String(r.trial_index);
          const paint = r.painting_correct === null ? '—' : r.painting_correct ? '对' : '错';
          const code = r.entered_code !== null ? `${r.entered_code}/${r.expected_input || ''}(${r.code_exact_correct ? '对' : '错'})` : '—';
          const acc = r.digit_exact_pos_accuracy !== null ? `${Math.round(r.digit_exact_pos_accuracy * 100)}%` : '—';
          const dur =
            r.strategy === 'ET3'
              ? '未弹出'
              : r.glasses_display_duration_ms !== null
                ? `${(r.glasses_display_duration_ms / 1000).toFixed(2)}s`
                : r.message_status || '—';
          const q21 = r.q2_1_choice ? `${r.q2_1_choice}(${r.q2_1_correct ? '对' : '错'})` : '—';
          return `<tr>
            <td>${escapeHtml(idxLabel)}</td>
            <td>${escapeHtml(r.condition_code)}</td>
            <td>${escapeHtml(r.stimulus_id)}</td>
            <td>${escapeHtml(paint)}</td>
            <td>${escapeHtml(code)}</td>
            <td>${escapeHtml(acc)}</td>
            <td>${escapeHtml(dur)}</td>
            <td>${escapeHtml(r.q1_interference ?? '—')}</td>
            <td>${escapeHtml(r.q2_awareness ?? '—')}</td>
            <td>${escapeHtml(q21)}</td>
            <td>${escapeHtml(r.q3_acceptability ?? '—')}</td>
            <td>${escapeHtml(r.q4_preferred_strategy ?? '—')}</td>
            <td>${escapeHtml(r.anomalies_count)}</td>
          </tr>`;
        })
        .join('');
      tableHtml = `
        <div class="a5-hub-table-wrap" tabindex="0" role="region" aria-label="低负荷逐轮作答汇总">
          <table class="a5-hub-table">
            <thead>
              <tr>
                <th>轮次</th><th>条件</th><th>通知</th><th>选画</th><th>输码(实/应)</th><th>逐位准确率</th><th>眼镜亮屏</th><th>Q1干扰</th><th>Q2察觉</th><th>Q2.1理解</th><th>Q3接受</th><th>Q4偏好</th><th>异常</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      `;
    }

    let tlxHtml = '<div class="a5-hub-tlx-box"><h4>NASA-TLX 与访谈</h4><p class="a5-hub-muted-p">尚未提交负荷量表。</p></div>';
    if (report.nasa_tlx) {
      const sc = report.nasa_tlx.scores || {};
      const scoreLine = `脑力 ${sc.mental ?? '—'} · 体力 ${sc.physical ?? '—'} · 时间 ${sc.temporal ?? '—'} · 绩效 ${sc.performance ?? '—'} · 努力 ${sc.effort ?? '—'} · 挫败 ${sc.frustration ?? '—'}（反向均分 ${report.nasa_tlx.mean_perf_reversed ?? '—'}）`;
      const notes = report.nasa_tlx.interview_notes;
      const notesHtml = notes
        ? `<ol class="a5-hub-interview-list">${[1, 2, 3, 4, 5]
            .map((i) => `<li><strong>Q${i}：</strong>${escapeHtml(notes[`q${i}`] || '（空）')}</li>`)
            .join('')}</ol>`
        : '';
      tlxHtml = `<div class="a5-hub-tlx-box"><h4>NASA-TLX 评分与实验后访谈</h4><div>${escapeHtml(scoreLine)}</div>${notesHtml}</div>`;
    }

    bodyEl.innerHTML = `
      <div class="a5-hub-summary-row">
        <span class="a5-hub-stat-chip"><strong>被试：</strong>${escapeHtml(report.participant_id)}</span>
        <span class="a5-hub-stat-chip"><strong>阶段：</strong>${escapeHtml(report.phase)}</span>
        <span class="a5-hub-stat-chip"><strong>正式进度：</strong>${escapeHtml(report.formal_completed)} / ${escapeHtml(report.formal_total)}</span>
        <span class="a5-hub-stat-chip"><strong>异常：</strong>${escapeHtml(report.anomalies_total)}</span>
        <span class="a5-hub-stat-chip"><strong>NASA-TLX：</strong>${escapeHtml(tlxText)}</span>
        <span class="a5-hub-stat-chip"><strong>生成时间：</strong>${escapeHtml(report.generated_at_local)}</span>
      </div>
      ${tableHtml}
      ${tlxHtml}
    `;
  }

  async function openReportDialog(sessionIdOverride = null) {
    if (!dialog.open) dialog.showModal();
    const bodyEl = document.getElementById('hub-dlg-body');
    if (bodyEl) bodyEl.innerHTML = '<p>正在拉取最新作答情况…</p>';
    try {
      const sid = sessionIdOverride ?? currentTargetSessionId();
      const qs = new URLSearchParams({ mode: PAGE_MODE });
      if (sid) qs.set('session_id', sid);
      const report = await hubApi(`/api/hub/report?${qs.toString()}`);
      renderReportIntoDialog(report);
    } catch (err) {
      if (bodyEl) bodyEl.innerHTML = `<p class="a5-hub-error-p">拉取作答情况失败：${escapeHtml(err.message)}</p>`;
    }
  }

  document.getElementById('hub-mode-mh')?.addEventListener('click', () => void switchMode('mh'));
  document.getElementById('hub-mode-ml')?.addEventListener('click', () => void switchMode('ml'));

  document.getElementById('hub-btn-wake')?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    try {
      const st = await hubApi('/api/hub/device/wake', 'POST', {});
      renderStatus(st);
      showToast(st.glasses?.ready ? '眼镜已唤醒并就绪（READY）' : `已尝试唤醒，当前状态：${st.device_problem || '未就绪'}`, !st.glasses?.ready);
    } catch (err) {
      showToast(`唤醒失败：${err.message}`, true);
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('hub-btn-sync-all')?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    try {
      const res = await hubApi('/api/hub/cards/sync-all', 'POST', {});
      if (res.status) renderStatus(res.status);
      showToast(`卡片同步完成：高负荷 ${res.mh.synced}/${res.mh.total} 张，低负荷 ${res.ml.synced}/${res.ml.total} 张`);
    } catch (err) {
      showToast(`同步卡片失败：${err.message}`, true);
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('hub-btn-save')?.addEventListener('click', () => void triggerManualSave(null));
  document.getElementById('hub-btn-report')?.addEventListener('click', () => void openReportDialog(null));
  document.getElementById('hub-dlg-close')?.addEventListener('click', () => dialog.close());
  document.getElementById('hub-dlg-session')?.addEventListener('change', (ev) => {
    const sid = ev.target.value;
    if (sid) void openReportDialog(sid);
  });
  document.getElementById('hub-dlg-save')?.addEventListener('click', () => {
    const sel = document.getElementById('hub-dlg-session');
    void triggerManualSave(sel?.value || null);
  });

  // In ML mode, guarantee the dynamic workbench dropdown defaults to yesterday's adjusted 5-digit backward config (stored as MH)
  if (PAGE_MODE === 'ml') {
    const ensureMlDefault = () => {
      const sel = document.getElementById('select-load');
      if (sel && sel.value !== 'MH') {
        sel.value = 'MH';
        sel.dispatchEvent(new Event('change'));
      }
    };
    window.addEventListener('load', () => {
      setTimeout(ensureMlDefault, 350);
    });
  }

  void refreshHubStatus();
  setInterval(() => void refreshHubStatus(), 3000);
})();
