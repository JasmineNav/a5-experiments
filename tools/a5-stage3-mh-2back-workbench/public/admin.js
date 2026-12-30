const $ = (id) => document.getElementById(id);

const ADMIN_PAGE_ID =
  typeof crypto !== 'undefined' && crypto.randomUUID
    ? `adm-${crypto.randomUUID().slice(0, 10)}`
    : `adm-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;

const state = {
  bootstrap: null,
  selectedSessionId: null,
  currentView: null,
  sse: null,
  pollTimer: null,
  nKeyHeld: false,
  ctrlNActive: false,
  nReleasedSinceUnlock: true,
  lastUnlockedTrialId: null,
};

function nowAdminClock() {
  return {
    clock_source: 'admin_pc_mono',
    client_page_id: ADMIN_PAGE_ID,
    client_mono_ms: performance.now(),
    client_wall_ms: Date.now(),
  };
}

async function api(path, method = 'GET', body = null) {
  const opts = { method, headers: {} };
  if (body !== null) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(path, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function showAlert(msg, kind = 'danger') {
  const el = $('adm-alert');
  if (!msg) {
    el.classList.add('hidden');
    el.textContent = '';
    return;
  }
  el.className = `status-banner ${kind}`;
  el.textContent = msg;
  el.classList.remove('hidden');
}

function renderHeader(b) {
  $('adm-mode').textContent = b.mode === 'device' ? '真机无线模式' : '模拟调试模式';
  $('adm-mode').className = b.mode === 'device' ? 'pill ok' : 'pill warn';

  const gOk = b.mode === 'mock' || !b.device_problem;
  $('adm-glasses').textContent = b.mode === 'mock' ? '眼镜：模拟就绪' : gOk ? '眼镜：真机就绪' : `眼镜异常：${b.device_problem}`;
  $('adm-glasses').className = gOk ? 'pill ok' : 'pill danger';

  $('adm-cards').textContent = `卡片 PNG：${b.cards.loaded_count}/${b.cards.total_cards} (${b.cards.width_px}px)`;
  $('adm-cards').className = b.cards.missing.length === 0 ? 'pill ok' : 'pill warn';
  $('card-width-input').value = b.cards.width_px;
  $('card-missing-info').textContent =
    b.cards.missing.length > 0 ? `缺少 PNG：${b.cards.missing.join(', ')}` : '全部 10 张 PNG 已就绪';

  const urls = b.lan_urls || [];
  $('adm-lan-urls').innerHTML = urls.length
    ? urls
        .map((u) => `<div>主试手机局域网入口：<code>${u.mobile}</code> ｜ 后台：<code>${u.admin}</code></div>`)
        .join('')
    : '<div>本机入口：<code>http://127.0.0.1:5199/mobile</code></div>';
}

function renderSessionList(sessions) {
  const box = $('adm-session-list');
  box.innerHTML = '';
  if (!sessions.length) {
    box.innerHTML = '<div class="muted">暂无会话，请选择被试编号点击「创建新会话」。</div>';
    return;
  }
  for (const s of sessions) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = s.session_id === state.selectedSessionId ? 'primary' : 'ghost';
    btn.style.textAlign = 'left';
    btn.textContent = `${s.participant_id} ｜ ${s.phase} ｜ 轮次 ${s.current_trial_index} ｜ ${s.session_id}`;
    btn.onclick = () => selectSession(s.session_id);
    box.appendChild(btn);
  }
}

async function refreshBootstrap() {
  try {
    const b = await api('/api/bootstrap');
    state.bootstrap = b;
    renderHeader(b);
    renderSessionList(b.sessions);
    if (!state.selectedSessionId && b.sessions.length > 0) {
      selectSession(b.sessions[b.sessions.length - 1].session_id);
    }
  } catch (err) {
    showAlert(err.message);
  }
}

function selectSession(sessionId) {
  state.selectedSessionId = sessionId;
  if (state.sse) state.sse.close();
  if (state.pollTimer) clearInterval(state.pollTimer);

  state.sse = new EventSource(`/api/sessions/${encodeURIComponent(sessionId)}/stream`);
  state.sse.onmessage = () => void refreshMonitor();
  state.pollTimer = setInterval(() => void refreshMonitor(), 1000);
  void refreshMonitor();
  if (state.bootstrap) renderSessionList(state.bootstrap.sessions);
}

async function refreshMonitor() {
  if (!state.selectedSessionId) return;
  try {
    const v = await api(`/api/sessions/${encodeURIComponent(state.selectedSessionId)}/view?role=admin`);
    const prevUnlocked = Boolean(state.currentView?.trial?.n_unlocked);
    state.currentView = v;
    if (v.trial?.n_unlocked && (!prevUnlocked || state.lastUnlockedTrialId !== v.trial.trial_id)) {
      state.lastUnlockedTrialId = v.trial.trial_id;
      state.nReleasedSinceUnlock = !state.nKeyHeld;
    }
    $('adm-monitor').classList.remove('hidden');
    $('mon-title').textContent = `实时监控：${v.participant_id}（${v.session_id}）`;
    $('mon-raw-link').href = `/api/sessions/${encodeURIComponent(v.session_id)}/export/raw.jsonl`;
    $('mon-full-link').href = `/api/sessions/${encodeURIComponent(v.session_id)}/export/full.json`;

    $('mon-phase').textContent = v.phase;
    $('mon-trial').textContent = v.trial.is_practice ? '练习轮 (0)' : `正式 ${v.current_trial_index} / 9`;
    $('mon-cond').textContent = `${v.trial.condition_cn || '—'} ｜ ${v.trial.notification?.id || '—'} ｜ ${v.trial.sequence_id || '—'}(${v.trial.target_pattern || ''})`;
    $('mon-unlock').textContent = `${v.trial.n_unlocked ? `已解锁(${v.trial.n_unlock_trigger})` : '未解锁'} ｜ 提前按 N: ${v.trial.early_continue_press_count}`;

    $('mon-timeout-banner').classList.toggle('hidden', !v.trial.hide_receipt_timeout_pending);

    const tbody = $('mon-trials-tbody');
    tbody.innerHTML = '';
    for (const row of v.completed_trials_summary) {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${row.is_practice ? '练习' : `第 ${row.trial_index} 轮`}</td>
        <td>${row.is_practice ? '练习' : '正式'}</td>
        <td>${row.status}</td>
        <td>${row.condition_cn}</td>
        <td><code>${row.notification_id || '—'}</code></td>
        <td>${row.anomalies_count}</td>
      `;
      tbody.appendChild(tr);
    }
  } catch (err) {
    showAlert(err.message);
  }
}

$('btn-probe').onclick = async () => {
  showAlert('');
  try {
    const res = await api('/api/device/probe', 'POST', {});
    await refreshBootstrap();
    if (res.device_problem) showAlert(`眼镜未就绪：${res.device_problem}`, 'danger');
    else showAlert(`眼镜已就绪（${res.glasses?.device_id ?? ''} · ${res.glasses?.route ?? ''}）`, 'ok');
  } catch (err) {
    showAlert(err.message, 'danger');
  }
};
$('btn-wake').onclick = async () => {
  showAlert('正在唤醒眼镜并拉起显示端…', 'warn');
  try {
    const res = await api('/api/device/wake', 'POST', {});
    await refreshBootstrap();
    if (res.device_problem) showAlert(`唤醒后仍未就绪：${res.device_problem}`, 'danger');
    else showAlert(`唤醒成功，显示端已就绪（${res.glasses?.device_id ?? ''}）`, 'ok');
  } catch (err) {
    showAlert(err.message, 'danger');
  }
};
$('btn-reload-cards').onclick = async () => {
  await api('/api/cards/reload', 'POST', {});
  await refreshBootstrap();
  showAlert('已重新加载全部卡片 PNG', 'ok');
};
$('btn-sync-cards').onclick = async () => {
  showAlert('正在同步 10 张卡片到眼镜…', 'warn');
  try {
    const res = await api('/api/cards/sync', 'POST', {});
    showAlert(`同步完成：${res.result.synced}/${res.result.total}`, 'ok');
    await refreshBootstrap();
  } catch (err) {
    showAlert(err.message, 'danger');
  }
};
$('btn-test-card').onclick = async () => {
  showAlert('正在向眼镜发送测试卡 MH2-P0…', 'warn');
  try {
    const res = await api('/api/glasses/test', 'POST', { session_id: state.selectedSessionId, stimulus_id: 'MH2-P0' });
    showAlert(`测试卡已下发至眼镜：${res.message.stimulus_id}（宽 ${res.message.card_width_px}px，显示 ${Math.round(res.message.duration_ms / 1000)} 秒）`, 'ok');
  } catch (err) {
    showAlert(err.message, 'danger');
  }
};
$('btn-set-width').onclick = async () => {
  const w = Number($('card-width-input').value);
  await api('/api/cards/width', 'POST', { width_px: w });
  await refreshBootstrap();
};
$('btn-adm-create').onclick = async () => {
  showAlert('');
  try {
    const res = await api('/api/sessions', 'POST', { participant_id: $('adm-pid').value });
    state.selectedSessionId = res.session.session_id;
    await refreshBootstrap();
    selectSession(res.session.session_id);
  } catch (err) {
    showAlert(err.message);
  }
};
$('btn-adm-refresh').onclick = () => void refreshBootstrap();
$('btn-adm-delete').onclick = async () => {
  if (!state.selectedSessionId || !window.confirm('确认软删除该会话？（数据库原始记录仍保留）')) return;
  await api(`/api/sessions/${encodeURIComponent(state.selectedSessionId)}`, 'DELETE');
  state.selectedSessionId = null;
  $('adm-monitor').classList.add('hidden');
  await refreshBootstrap();
};
$('btn-adm-override').onclick = async () => {
  if (!state.selectedSessionId) return;
  await api(`/api/sessions/${encodeURIComponent(state.selectedSessionId)}/trial/manual-unlock-after-timeout`, 'POST', {
    note: '后台确认眼镜通知已消失并人工放行',
    role: 'admin',
  });
  await refreshMonitor();
};
$('btn-adm-pause').onclick = async () => {
  if (!state.selectedSessionId) return;
  await api(`/api/sessions/${encodeURIComponent(state.selectedSessionId)}/trial/pause`, 'POST', {
    reason: 'admin_hide_timeout_pause',
    note: '18 秒超时且未确认隐藏，后台暂停本轮',
    role: 'admin',
  });
  await refreshMonitor();
};
$('btn-adm-dismiss').onclick = async () => {
  if (state.selectedSessionId) {
    await api(`/api/sessions/${encodeURIComponent(state.selectedSessionId)}/glasses/dismiss`, 'POST', {
      reason: 'admin_manual_dismiss',
      role: 'admin',
    });
    await refreshMonitor();
  } else {
    await api('/api/glasses/dismiss-active', 'POST', { reason: 'admin_manual_dismiss' });
  }
  showAlert('已发送关闭当前眼镜通知指令', 'ok');
};
$('btn-test-dismiss').onclick = async () => {
  try {
    const res = await api('/api/glasses/dismiss-active', 'POST', {
      session_id: state.selectedSessionId ?? null,
      reason: 'admin_manual_dismiss',
    });
    showAlert(res.dismissed ? '已手动关闭当前眼镜通知' : '当前眼镜无正在显示的通知', res.dismissed ? 'ok' : 'warn');
  } catch (err) {
    showAlert(`关闭失败：${err.message}`, 'danger');
  }
};
$('btn-adm-emergency-pause').onclick = async () => {
  if (!state.selectedSessionId) return;
  await api(`/api/sessions/${encodeURIComponent(state.selectedSessionId)}/trial/pause`, 'POST', {
    reason: 'admin_emergency_pause',
    note: '电脑后台远程暂停',
    role: 'admin',
  });
  await refreshMonitor();
};

// Global Bluetooth keypad listener on /admin:
// - N 键 或 复制 (Ctrl+C / Cmd+C) -> 'N'（数字判断相同 / 进入第二组）
// - Y 键 或 粘贴 (Ctrl+V / Cmd+V) -> 'Y'（关闭当前眼镜通知）
function extractAdminKey(e, edge) {
  const mod = e.ctrlKey || e.metaKey;
  if (!mod && !e.altKey) {
    if (e.code === 'KeyN' || e.key === 'n' || e.key === 'N' || e.keyCode === 78) return 'N';
    if (e.code === 'KeyY' || e.key === 'y' || e.key === 'Y' || e.keyCode === 89) return 'Y';
  }
  const isC = e.code === 'KeyC' || e.key === 'c' || e.key === 'C' || e.keyCode === 67;
  const isV = e.code === 'KeyV' || e.key === 'v' || e.key === 'V' || e.keyCode === 86;
  if (isC && !e.altKey && (mod || (edge === 'up' && state.ctrlNActive))) return 'N';
  if (isV && !e.altKey && mod) return 'Y';
  return null;
}

let adminDismissBusy = false;
async function handleAdminKey(e, edge) {
  const tag = (e.target?.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  const key = extractAdminKey(e, edge);
  if (!key) return;
  e.preventDefault();
  e.stopPropagation();

  const isRepeat = Boolean(e.repeat);
  const clk = nowAdminClock();

  if (key === 'N') {
    const isC = e.code === 'KeyC' || e.key === 'c' || e.key === 'C' || e.keyCode === 67;
    if (edge === 'down' && !isRepeat) {
      state.nKeyHeld = true;
      if (isC) state.ctrlNActive = true;
    }
    if (edge === 'up') {
      state.nKeyHeld = false;
      if (isC) state.ctrlNActive = false;
      state.nReleasedSinceUnlock = true;
    }
  }

  const v = state.currentView;
  const phase = v?.phase ?? null;
  const inWalk = phase === 'WALK_STAGE1' || phase === 'STAGE_BOUNDARY' || phase === 'WALK_STAGE2';

  if (state.selectedSessionId && inWalk) {
    if (key === 'N' && edge === 'down' && !isRepeat && phase === 'STAGE_BOUNDARY' && v?.trial?.n_unlocked) {
      if (!state.nReleasedSinceUnlock) {
        showAlert('请先松开小键盘 N 键再重新按下进入第二组', 'warn');
        return;
      }
    }
    try {
      const stageNum = phase === 'WALK_STAGE1' ? 1 : phase === 'WALK_STAGE2' ? 2 : null;
      const res = await api(`/api/sessions/${encodeURIComponent(state.selectedSessionId)}/trial/keypad`, 'POST', {
        key,
        edge,
        is_repeat: isRepeat,
        phase_at_client: phase,
        stage_at_client: stageNum,
        clock: clk,
      });
      if (edge === 'down' && !isRepeat) {
        if (key === 'N') {
          if (res.action === 'start_stage2') showAlert('电脑已收到小键盘 N 键 → 已启动第二组播报！', 'ok');
          else if (res.action === 'blocked_locked') showAlert('电脑已收到小键盘 N 键（方案 B 锁定拦截：请先关闭通知并等语音播毕）', 'warn');
          else showAlert(`电脑已收到小键盘 N 键（已记录第 ${stageNum ?? ''} 组数字判断）`, 'ok');
        } else if (key === 'Y') {
          showAlert(res.action === 'dismiss_glasses' ? '电脑已收到小键盘 Y 键 → 已关闭眼镜通知' : '电脑已收到小键盘 Y 键（当前无显示中通知）', 'ok');
        }
      }
      void refreshMonitor();
    } catch (err) {
      showAlert(`小键盘 ${key} 键上报失败：${err.message}`, 'danger');
    }
    return;
  }

  // Outside walking phases (PREP / TRIAL_CONTEXT / EVAL / idle): allow Y dismiss & N diagnostic feedback
  if (edge !== 'down' || isRepeat) return;
  if (key === 'Y') {
    if (adminDismissBusy) return;
    adminDismissBusy = true;
    try {
      if (state.selectedSessionId && phase === 'PREP') {
        api(`/api/sessions/${encodeURIComponent(state.selectedSessionId)}/prep-check`, 'POST', {
          check: 'y_key_tested',
          value: true,
          clock: clk,
        }).catch(() => {});
      }
      const res = await api('/api/glasses/dismiss-active', 'POST', {
        session_id: state.selectedSessionId ?? null,
        reason: 'user_y_key',
        clock: clk,
      });
      if (res.dismissed) showAlert('电脑已收到小键盘 Y 键 → 已关闭当前眼镜通知', 'ok');
      else showAlert('电脑已收到小键盘 Y 键（当前眼镜无显示中通知，小键盘连接正常）', 'ok');
    } catch (err) {
      showAlert(`Y 键关闭失败：${err.message}`, 'danger');
    } finally {
      adminDismissBusy = false;
    }
  } else if (key === 'N') {
    if (state.selectedSessionId && phase === 'PREP') {
      api(`/api/sessions/${encodeURIComponent(state.selectedSessionId)}/prep-check`, 'POST', {
        check: 'n_key_tested',
        value: true,
        clock: clk,
      }).catch(() => {});
      api(`/api/sessions/${encodeURIComponent(state.selectedSessionId)}/demo-key`, 'POST', {
        key: 'N',
      }).catch(() => {});
    }
    showAlert('电脑已收到小键盘 N 键（已实时同步至手机试听，开始行走后将自动计入 2-back 判断）', 'ok');
  }
}

window.addEventListener('keydown', (e) => void handleAdminKey(e, 'down'), true);
window.addEventListener('keyup', (e) => void handleAdminKey(e, 'up'), true);

void refreshBootstrap();
