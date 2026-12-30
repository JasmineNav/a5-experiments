(() => {
  const PAGE_ID = `admin-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  let metaCache = null;
  let sessionsCache = [];
  let activeDetailCache = null;
  let alertTimer = null;
  let yDismissBusy = false;
  let wakeLock = null;

  const $ = (id) => document.getElementById(id);

  async function requestWakeLock() {
    try {
      if ('wakeLock' in navigator && !wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => {
          wakeLock = null;
        });
      }
    } catch {
      // ignore if unsupported
    }
  }

  function updateFocusBanner() {
    const el = $('focus-warn');
    if (!el) return;
    const focused = document.visibilityState === 'visible' && document.hasFocus();
    el.classList.toggle('hidden', focused);
  }

  function clientTiming() {
    return {
      page_id: PAGE_ID,
      mono_ms: Math.round(performance.now()),
      wall_ms: Date.now(),
    };
  }

  function showAlert(text, kind = 'accent', durationMs = 4500) {
    const el = $('admin-alert');
    el.textContent = text;
    el.className = `banner ${kind}`;
    if (alertTimer) clearTimeout(alertTimer);
    if (durationMs > 0) {
      alertTimer = setTimeout(() => {
        el.className = 'banner hidden';
      }, durationMs);
    }
  }

  async function api(url, opts = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json' },
      ...opts,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `请求失败（${res.status}）`);
    return data;
  }

  function makeEl(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k === 'href') node.href = v;
      else if (k === 'target') node.target = v;
      else if (k === 'type') node.type = v;
      else if (k === 'value') node.value = v;
      else if (k === 'disabled') node.disabled = Boolean(v);
      else if (k.startsWith('data-')) node.setAttribute(k, String(v));
      else if (k === 'onClick') node.addEventListener('click', v);
    }
    for (const ch of children) {
      if (typeof ch === 'string') node.appendChild(document.createTextNode(ch));
      else if (ch) node.appendChild(ch);
    }
    return node;
  }

  function setDot(dotId, state) {
    const d = $(dotId);
    if (!d) return;
    d.className = `dot ${state || ''}`;
  }

  function phaseLabel(phase) {
    const map = {
      INTRO: '实验说明',
      TRIAL_CONTEXT: '看情境与寻访卡',
      WALK_STAGE1: '第一阶段行走（记忆中）',
      EXHIBIT_OPEN: 'B 点展台核对中',
      WALK_STAGE2: '第二阶段行走（已核对）',
      EVAL_PART1: '终点评价（第一部分）',
      EVAL_PART2: '终点评价（揭晓与第二部分）',
      NASA_TLX: 'NASA-TLX 填写中',
      COMPLETED: '已完成',
    };
    return map[phase] || phase;
  }

  function renderLanUrls(meta) {
    const box = $('lan-box');
    box.textContent = '';
    const urls = meta.lan_urls && meta.lan_urls.length > 0 ? meta.lan_urls : [];
    const primary = urls[0] || {
      admin: `${location.origin}/admin`,
      mobile: `${location.origin}/mobile`,
      exhibit: `${location.origin}/exhibit`,
    };
    const items = [
      { label: '主试随行手机端（/mobile）', url: primary.mobile },
      { label: 'B 点平板电子展台（/exhibit · 横屏全屏）', url: primary.exhibit },
      { label: '局域网主控台（/admin）', url: primary.admin },
    ];
    for (const it of items) {
      box.appendChild(
        makeEl('div', { class: 'lan-item' }, [
          makeEl('div', { class: 'kicker', text: it.label }),
          makeEl('a', { href: it.url, target: '_blank', text: it.url }),
        ]),
      );
    }
  }

  function renderMeta(meta) {
    metaCache = meta;
    $('meta-version').textContent = `${meta.glasses_mode === 'device' ? '真机模式' : '模拟模式'} · ${meta.material_version}`;

    // 1. 眼镜状态
    const g = meta.glasses_status || {};
    const prob = meta.device_problem;
    let gState = 'ok';
    let gVal = meta.glasses_mode === 'mock' ? '模拟眼镜就绪' : '无线/USB 真机就绪';
    let gSub = '';
    if (meta.glasses_mode === 'device') {
      const transportLabel = g.transport === 'wireless' ? 'Wi-Fi 无线 ADB' : 'USB 调试';
      if (prob) {
        gState = g.connected ? 'warn' : 'danger';
        gVal = g.connected ? '需唤醒（疑似弹窗遮挡）' : '眼镜未连接';
        gSub = `${transportLabel} · ${g.route || '未配置序列号'} · ${prob}`;
      } else {
        gVal = `${transportLabel} · 已就绪`;
        gSub = `路由 ${g.route || '-'} · ID ${g.device_id || '-'} · ${g.busy ? '显示中' : '空闲待命'}`;
      }
    } else {
      gSub = '演练模式（不连接真实雷鸟眼镜）';
    }
    setDot('dot-glasses', gState);
    setDot('tile-dot-glasses', gState);
    $('txt-glasses').textContent = gState === 'ok' ? '眼镜就绪' : gVal;
    $('tile-val-glasses').textContent = gVal;
    $('tile-sub-glasses').textContent = gSub;
    $('chip-glasses').className = `chip ${gState === 'ok' ? 'ok' : gState}`;

    // 2. B 点平板展台
    const exClient = meta.clients?.exhibit;
    const exOnline = Boolean(exClient?.online);
    setDot('dot-exhibit', exOnline ? 'ok' : 'warn');
    setDot('tile-dot-exhibit', exOnline ? 'ok' : 'warn');
    $('chip-exhibit').className = `chip ${exOnline ? 'ok' : 'warn'}`;
    $('txt-exhibit').textContent = exOnline
      ? `展台在线 (${exClient.cached_exhibits}/${exClient.total_exhibits})`
      : 'B 点展台离线';
    $('tile-val-exhibit').textContent = exOnline ? '已在线联动' : '尚未接入';
    $('tile-sub-exhibit').textContent = exOnline
      ? `本地画作预缓存 ${exClient.cached_exhibits}/${exClient.total_exhibits} · 就绪画组：${(exClient.ready_groups || []).join('/') || '加载中'}`
      : '请用 B 点平板浏览器打开上方 /exhibit 链接';

    // 3. 随行手机端
    const mClient = meta.clients?.mobile;
    const mOnline = Boolean(mClient?.online);
    setDot('dot-mobile', mOnline ? 'ok' : 'warn');
    setDot('tile-dot-mobile', mOnline ? 'ok' : 'warn');
    $('chip-mobile').className = `chip ${mOnline ? 'ok' : 'warn'}`;
    $('txt-mobile').textContent = mOnline ? '随行手机在线' : '随行手机离线';
    $('tile-val-mobile').textContent = mOnline ? '已在线联动' : '尚未接入';
    $('tile-sub-mobile').textContent = mOnline
      ? `当前视图：${mClient.view_mode === 'experimenter' ? '主试随行操控' : '纯净被试页面'}`
      : '请用随行手机打开上方 /mobile 链接';

    // 4. 无线小键盘（Y 关闭 / N 拦截）
    const kp = meta.keypad || {};
    const yTested = (kp.total_y_count || 0) > 0;
    const yState = !yTested ? 'warn' : kp.last_y_action === 'failed' ? 'danger' : 'ok';
    setDot('dot-keypad', yState);
    setDot('tile-dot-keypad', yState);
    $('chip-keypad').className = `chip ${yState}`;
    $('txt-keypad').textContent = yTested
      ? `Y 键正常 (${kp.last_y_round_trip_ms ?? 0}ms)`
      : 'Y 键待测';
    $('tile-val-keypad').textContent = yTested
      ? `Y 键累计 ${kp.total_y_count} 次 · 最近 ${kp.last_y_round_trip_ms ?? 0} ms`
      : '等待按 Y 键自检';
    $('tile-sub-keypad').textContent = `N 键防误触已拦截 ${kp.total_n_ignored_count || 0} 次 · 最近状态：${kp.last_y_status || '未触发'}`;

    // 5. 素材状态
    const cd = meta.card_display;
    const exStat = meta.exhibits?.group_status;
    const xOk = Boolean(exStat?.X?.ready);
    const yOk = Boolean(exStat?.Y?.ready);
    const assetsOk = cd.ready_all_cards && xOk;
    setDot('tile-dot-assets', assetsOk ? 'ok' : 'danger');
    $('tile-val-assets').textContent = `通知卡 ${cd.loaded_count}/${cd.total_cards} · 画组 X ${exStat?.X?.loaded_files ?? 0}/${exStat?.X?.expected_files ?? 20}`;
    $('tile-sub-assets').textContent = `画组 Y：${exStat?.Y?.loaded_files ?? 0}/${exStat?.Y?.expected_files ?? 20}${yOk ? '（已就绪）' : '（待补图）'} · 眼镜已同步 ${cd.synced_count} 张`;

    // 更新测试卡下拉框（仅初始化一次）
    const testSel = $('select-test-card');
    if (testSel.options.length === 0 && cd.items) {
      for (const item of cd.items) {
        testSel.appendChild(makeEl('option', { value: item.stimulus_id, text: `${item.stimulus_id} (${item.source_width}×${item.source_height})` }));
      }
      testSel.value = 'MH-P0';
    }

    // 手动测试结果与音画同步显示
    const mt = meta.latest_manual_test;
    if (mt) {
      const statusText = `${mt.stimulus_id} · ${mt.delivery_status} · ${mt.showing ? '显示中（请按 Y 键测试关闭）' : mt.dismissed ? '已按 Y 键关闭' : mt.hide_reason || '已结束'}`;
      $('manual-test-status').textContent = statusText;
      const parts = [];
      if (mt.image_width_px) parts.push(`宽 ${mt.image_width_px}px`);
      if (mt.drawn_mono_ms !== null) parts.push('已绘制');
      if (mt.cue_mono_ms !== null) parts.push('已发提示音');
      if (mt.cue_to_drawn_ms !== null) parts.push(`音画差 ${mt.cue_to_drawn_ms}ms`);
      if (mt.device_active_dismiss_display_ms !== null) parts.push(`关闭前显示 ${mt.device_active_dismiss_display_ms}ms`);
      if (mt.error) parts.push(`错误：${mt.error}`);
      $('manual-test-detail').textContent = parts.join(' · ') || '等待设备事件回执…';
    }

    // 宽度与 ET2 参数回显
    if (document.activeElement !== $('input-width-px')) {
      $('input-width-px').value = String(cd.width_px);
    }
    document.querySelectorAll('#width-preset-row [data-width]').forEach((btn) => {
      btn.classList.toggle('active-preset', Number(btn.getAttribute('data-width')) === cd.width_px);
    });
    if (document.activeElement !== $('input-et0-ms')) {
      $('input-et0-ms').value = String(meta.et0_delay_ms);
    }
    document.querySelectorAll('#et0-preset-row [data-et0]').forEach((btn) => {
      btn.classList.toggle('active-preset', Number(btn.getAttribute('data-et0')) === meta.et0_delay_ms);
    });
    if (document.activeElement !== $('input-et2-ms')) {
      $('input-et2-ms').value = String(meta.et2_delay_ms);
    }
    document.querySelectorAll('#et0-preset-row [data-et0]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ms = Number(btn.getAttribute('data-et0'));
      try {
        const r = await api('/api/device/et0-delay', { method: 'POST', body: JSON.stringify({ et0_delay_ms: ms }) });
        showAlert(`ET0 自动触发延时已设为出发后 ${r.et0_delay_ms} ms。`, 'ok');
        await refreshAll();
      } catch (err) {
        showAlert(err.message, 'danger');
      }
    });
  });

  $('btn-apply-et0').addEventListener('click', async () => {
    try {
      const ms = Number($('input-et0-ms').value);
      const r = await api('/api/device/et0-delay', { method: 'POST', body: JSON.stringify({ et0_delay_ms: ms }) });
      showAlert(`ET0 自动触发延时已设为出发后 ${r.et0_delay_ms} ms。`, 'ok');
      await refreshAll();
    } catch (err) {
      showAlert(err.message, 'danger');
    }
  });

  document.querySelectorAll('#et2-preset-row [data-et2]').forEach((btn) => {
      btn.classList.toggle('active-preset', Number(btn.getAttribute('data-et2')) === meta.et2_delay_ms);
    });

    // 被试编号列表（仅初始化一次）
    const pSel = $('select-participant');
    if (pSel.options.length === 0 && meta.allowed_participants) {
      for (const pid of meta.allowed_participants) {
        pSel.appendChild(makeEl('option', { value: pid, text: pid === 'TEST' ? 'TEST（联调演练）' : pid }));
      }
      updateParticipantHint();
    } else {
      updateParticipantHint(false);
    }

    renderLanUrls(meta);
  }

  function updateParticipantHint(autoSetGroup = true) {
    if (!metaCache) return;
    const pid = $('select-participant').value;
    const pMeta = metaCache.participant_meta?.[pid];
    if (!pMeta) return;
    const exStat = metaCache.exhibits?.group_status;
    if (autoSetGroup) {
      const rec = pMeta.recommended_exhibit_group;
      $('select-exhibit-group').value = exStat?.[rec]?.ready ? rec : 'X';
    }
    const chosen = $('select-exhibit-group').value;
    const rec = pMeta.recommended_exhibit_group;
    const dir1 = pMeta.trial1_direction === 'A_TO_C' ? 'A→B→C' : 'C→B→A';
    const dir0 = pMeta.practice_direction === 'A_TO_C' ? 'A→B→C' : 'C→B→A';
    let note = `${pMeta.state_order_note}｜练习 ${dir0}，试次 1 ${dir1}`;
    if (rec === 'Y' && !exStat?.Y?.ready && chosen === 'X') {
      note += '｜提示：画组 Y 尚未补图，当前已显式选择画组 X（将原样记录在 CSV 中）';
    }
    $('participant-schedule-hint').textContent = note;
  }

  function renderActiveSession(detail) {
    activeDetailCache = detail;
    const card = $('active-session-card');
    if (!detail || !detail.session || detail.session.phase === 'COMPLETED') {
      card.classList.add('hidden');
      return;
    }
    card.classList.remove('hidden');
    const s = detail.session;
    const tr = s.trials[s.current_trial_index];
    const msg = detail.messages
      .filter((m) => m.record.trial_index === s.current_trial_index)
      .slice(-1)[0];

    $('active-session-title').textContent = `当前活动会话：${s.participant_id}（画组 ${s.exhibit_group}）`;
    $('active-session-sub').textContent = `会话 ID：${s.session_id} · ET0 出发后 ${s.et0_delay_ms} ms / ET2 提交后 ${s.et2_delay_ms} ms 自动触发`;
    $('link-active-mobile').href = `/mobile?session=${encodeURIComponent(s.session_id)}`;
    $('link-active-exhibit').href = `/exhibit?session=${encodeURIComponent(s.session_id)}`;

    const body = $('active-session-body');
    body.textContent = '';
    const tiles = [
      { k: '当前试次与阶段', v: `${tr ? tr.plan.task_code : '-'} · ${phaseLabel(s.phase)}`, s: tr?.plan.is_practice ? '热身练习' : `正式第 ${s.current_trial_index}/9 轮` },
      { k: '行走方向与展品', v: tr ? `${tr.plan.direction_label} · ${tr.plan.exhibit_id}` : '-', s: tr ? `${tr.plan.condition_code} (${tr.plan.strategy_label}) · ${tr.plan.stimulus_id}` : '' },
      {
        k: '自动触发倒计时',
        v: detail.pending_et0
          ? `ET0：${(detail.pending_et0.remaining_ms / 1000).toFixed(1)} s 后自动触发`
          : detail.pending_et2
            ? `ET2：${(detail.pending_et2.remaining_ms / 1000).toFixed(1)} s 后自动弹出`
            : tr?.et0_cancelled
              ? 'ET0 已手动取消'
              : tr?.et2_cancelled
                ? 'ET2 已手动取消'
                : '无待触发计时',
        s: tr?.stage1_crossing_server_ms !== null ? '第一阶段虚拟到达已自动记录' : '等待出发后自动计时',
      },
      {
        k: '本轮眼镜通知状态',
        v: msg ? `${msg.delivery_status}${msg.showing ? ' · 显示中' : msg.dismissed ? ' · 已按 Y 关闭' : ''}` : tr?.plan.strategy === 'ET3' ? 'ET3 静默对照' : '尚未触发',
        s: msg?.drawn_event ? `drawn=${Math.round(msg.drawn_event.device_monotonic_ms)}ms` : msg?.error || '等待发送/回执',
      },
    ];
    for (const t of tiles) {
      body.appendChild(
        makeEl('div', { class: 'stat-tile' }, [
          makeEl('div', { class: 'stat-label', text: t.k }),
          makeEl('div', { class: 'stat-value', text: t.v }),
          makeEl('div', { class: 'stat-sub', text: t.s }),
        ]),
      );
    }

    const ctrl = $('active-session-controls');
    ctrl.textContent = '';
    if (s.phase === 'WALK_STAGE1' && detail.pending_et0 && tr?.plan.strategy === 'ET0') {
      ctrl.appendChild(
        makeEl('button', {
          class: 'btn danger sm',
          text: '取消本轮 ET0 自动弹出',
          onClick: async () => {
            try {
              await api(`/api/sessions/${encodeURIComponent(s.session_id)}/et0-cancel`, {
                method: 'POST',
                body: JSON.stringify({ trial_index: tr.plan.trial_index, client: clientTiming() }),
              });
              showAlert('已取消本轮 ET0 自动弹出。', 'warn');
              await refreshAll();
            } catch (err) {
              showAlert(err.message, 'danger');
            }
          },
        }),
      );
    }
    if (s.phase === 'WALK_STAGE1' && tr && tr.stage1_crossing_server_ms === null) {
      ctrl.appendChild(
        makeEl('button', {
          class: 'btn sm',
          text: '手动立即触发去程节点',
          onClick: async () => {
            try {
              await api(`/api/sessions/${encodeURIComponent(s.session_id)}/stage1-crossing`, {
                method: 'POST',
                body: JSON.stringify({ trial_index: tr.plan.trial_index, client: clientTiming() }),
              });
              showAlert('已手动记录第一阶段到达。', 'ok');
              await refreshAll();
            } catch (err) {
              showAlert(err.message, 'danger');
            }
          },
        }),
      );
    }
    if (s.phase === 'WALK_STAGE2' && detail.pending_et2) {
      ctrl.appendChild(
        makeEl('button', {
          class: 'btn danger sm',
          text: '取消本轮 ET2 自动弹出',
          onClick: async () => {
            try {
              await api(`/api/sessions/${encodeURIComponent(s.session_id)}/et2-cancel`, {
                method: 'POST',
                body: JSON.stringify({ trial_index: tr.plan.trial_index, client: clientTiming() }),
              });
              showAlert('已取消本轮 ET2 自动弹出。', 'warn');
              await refreshAll();
            } catch (err) {
              showAlert(err.message, 'danger');
            }
          },
        }),
      );
    }
    if (s.phase === 'WALK_STAGE2') {
      ctrl.appendChild(
        makeEl('button', {
          class: 'btn sm',
          text: '备份操作：标记到达终点进入评价',
          onClick: async () => {
            try {
              await api(`/api/sessions/${encodeURIComponent(s.session_id)}/arrival-end`, {
                method: 'POST',
                body: JSON.stringify({ trial_index: tr.plan.trial_index, client: clientTiming() }),
              });
              showAlert('已切换为终点评价（第一部分）。', 'ok');
              await refreshAll();
            } catch (err) {
              showAlert(err.message, 'danger');
            }
          },
        }),
      );
    }
    if (msg?.showing) {
      ctrl.appendChild(
        makeEl('button', {
          class: 'btn sm primary',
          text: '关闭当前眼镜通知 (Y)',
          onClick: () => triggerKeyY('admin-button'),
        }),
      );
    }
  }

  function renderSessions(list) {
    sessionsCache = list;
    const tb = $('sessions-tbody');
    tb.textContent = '';
    if (!list.length) {
      tb.appendChild(
        makeEl('tr', {}, [makeEl('td', { text: '暂无实验会话，请在上方选择被试编号创建。' })]),
      );
      return;
    }
    for (const s of list) {
      const sid = encodeURIComponent(s.session_id);
      const msgText = s.latest_message
        ? `${s.latest_message.stimulus_id} (${s.latest_message.delivery_status})`
        : '—';
      const tr = makeEl('tr', {}, [
        makeEl('td', {}, [
          makeEl('strong', { text: `${s.participant_id} · 画组 ${s.exhibit_group}` }),
          makeEl('div', { class: 'muted mono', text: s.session_id }),
        ]),
        makeEl('td', { text: `${phaseLabel(s.phase)} (T${s.current_trial_index})` }),
        makeEl('td', { text: `${s.current_direction || '-'} · ${s.current_condition || '-'}` }),
        makeEl('td', { class: 'mono', text: `${s.formal_completed}/${s.formal_total}` }),
        makeEl('td', { text: msgText }),
        makeEl('td', { class: 'mono', text: s.nasa_tlx_mean !== null ? String(s.nasa_tlx_mean) : '—' }),
        makeEl('td', { class: 'mono', text: String(s.anomalies_count) }),
        makeEl('td', {}, [
          makeEl('div', { class: 'btn-row' }, [
            makeEl('a', { class: 'btn sm', href: `/mobile?session=${sid}`, target: '_blank', text: '手机' }),
            makeEl('a', { class: 'btn sm', href: `/exhibit?session=${sid}`, target: '_blank', text: '展台' }),
            makeEl('a', { class: 'btn sm', href: `/api/sessions/${sid}/export/trials.csv`, text: 'CSV' }),
            makeEl('a', { class: 'btn sm', href: `/api/sessions/${sid}/export/full.json`, text: 'JSON' }),
            makeEl('button', {
              class: 'btn sm danger',
              text: '删除',
              onClick: async () => {
                if (!window.confirm(`确认软删除会话 ${s.session_id}？（数据库原始事件仍会保留，仅从列表隐藏）`)) return;
                await api(`/api/sessions/${sid}`, { method: 'DELETE' });
                showAlert(`已软删除会话 ${s.session_id}`, 'warn');
                await refreshAll();
              },
            }),
          ]),
        ]),
      ]);
      tb.appendChild(tr);
    }
  }

  async function triggerKeyY(sourceLabel = 'keyboard') {
    if (yDismissBusy) return;
    yDismissBusy = true;
    try {
      const res = await api('/api/active/dismiss', {
        method: 'POST',
        body: JSON.stringify({
          key: 'Y',
          event_id: `y-${sourceLabel}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          client: clientTiming(),
        }),
      });
      if (res.action === 'dismissed') {
        showAlert(`Y 键关闭已确认（${res.status} · 往返 ${res.round_trip_ms} ms）`, 'ok', 3500);
      } else if (res.action === 'idle_test') {
        showAlert(`无线 Y 键连通正常（当前无显示中卡片，累计 ${res.keypad.total_y_count} 次）`, 'ok', 2800);
      } else {
        showAlert(`Y 键关闭返回异常：${res.status}`, 'warn', 4500);
      }
      await refreshAll();
    } catch (err) {
      showAlert(`Y 键关闭失败：${err.message}`, 'danger');
    } finally {
      yDismissBusy = false;
    }
  }

  async function recordKeyN() {
    try {
      const res = await api('/api/active/key-n-ignored', {
        method: 'POST',
        body: JSON.stringify({
          event_id: `n-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          client: clientTiming(),
        }),
      });
      showAlert(`已拦截 N 键防误触（累计 ${res.keypad.total_n_ignored_count} 次，未关闭通知）`, 'accent', 2200);
      await refreshAll();
    } catch {
      // 忽略网络瞬断
    }
  }

  // 全局无条件捕获无线双键：仅 Y 键关闭，N 键严格拦截不关闭（兼容中文输入法与下拉框失焦保护）
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const isY = e.code === 'KeyY' || e.key === 'y' || e.key === 'Y' || e.keyCode === 89;
      const isN = e.code === 'KeyN' || e.key === 'n' || e.key === 'N' || e.keyCode === 78;
      if (isY) {
        e.preventDefault();
        e.stopPropagation();
        void triggerKeyY('wireless-key');
      } else if (isN) {
        e.preventDefault();
        e.stopPropagation();
        void recordKeyN();
      }
    },
    true,
  );

  // 点击按钮或切换下拉框后自动释放焦点，避免键盘事件被控件截获
  document.addEventListener('change', (e) => {
    if (e.target && e.target.tagName === 'SELECT') e.target.blur();
  });
  document.addEventListener('pointerdown', () => {
    void requestWakeLock();
  });
  window.addEventListener('focus', updateFocusBanner);
  window.addEventListener('blur', updateFocusBanner);
  document.addEventListener('visibilitychange', () => {
    updateFocusBanner();
    if (document.visibilityState === 'visible') void requestWakeLock();
  });

  async function refreshAll() {
    try {
      const [meta, sess] = await Promise.all([api('/api/meta'), api('/api/sessions')]);
      renderMeta(meta);
      renderSessions(sess.sessions || []);
      if (meta.active_session_id) {
        const detail = await api(`/api/sessions/${encodeURIComponent(meta.active_session_id)}/admin-detail`);
        renderActiveSession(detail);
      } else {
        renderActiveSession(null);
      }
    } catch (err) {
      showAlert(`刷新状态失败：${err.message}`, 'danger', 5000);
    }
  }

  async function sendHeartbeat() {
    try {
      await api('/api/clients/heartbeat', {
        method: 'POST',
        body: JSON.stringify({ role: 'admin', page_id: PAGE_ID }),
      });
    } catch {
      // ignore
    }
  }

  // 事件绑定
  $('select-participant').addEventListener('change', () => updateParticipantHint(true));
  $('select-exhibit-group').addEventListener('change', () => updateParticipantHint(false));
  $('select-test-card').addEventListener('change', (e) => {
    $('test-card-img').src = `/cards/${encodeURIComponent(e.target.value)}.png`;
  });

  $('btn-probe').addEventListener('click', async () => {
    try {
      await api('/api/device/probe', { method: 'POST', body: '{}' });
      showAlert('已完成眼镜探测。', 'ok');
      await refreshAll();
    } catch (err) {
      showAlert(err.message, 'danger');
    }
  });

  $('btn-wake').addEventListener('click', async () => {
    try {
      showAlert('正在唤醒眼镜并清理前台弹窗…', 'accent', 8000);
      await api('/api/device/wake', { method: 'POST', body: '{}' });
      showAlert('已完成眼镜唤醒与显示端置顶。', 'ok');
      await refreshAll();
    } catch (err) {
      showAlert(err.message, 'danger');
    }
  });

  $('btn-sync-cards').addEventListener('click', async () => {
    try {
      showAlert('正在预传 10 张 MH 透明卡片到雷鸟眼镜…', 'accent', 15000);
      const r = await api('/api/device/sync-cards', { method: 'POST', body: '{}' });
      showAlert(`预传完成：${r.synced}/${r.total} 张卡片已同步至 ${r.storage_directory}`, 'ok');
      await refreshAll();
    } catch (err) {
      showAlert(err.message, 'danger');
    }
  });

  $('btn-reload-assets').addEventListener('click', async () => {
    try {
      await api('/api/device/reload-assets', { method: 'POST', body: '{}' });
      showAlert('已重新扫描通知卡与画作素材目录。', 'ok');
      await refreshAll();
    } catch (err) {
      showAlert(err.message, 'danger');
    }
  });

  $('btn-reconnect').addEventListener('click', async () => {
    try {
      await api('/api/device/reconnect', { method: 'POST', body: '{}' });
      showAlert('已执行眼镜重连。', 'ok');
      await refreshAll();
    } catch (err) {
      showAlert(err.message, 'danger');
    }
  });

  $('btn-test-send').addEventListener('click', async () => {
    try {
      const stimulusId = $('select-test-card').value || 'MH-P0';
      const r = await api('/api/device/test-send', {
        method: 'POST',
        body: JSON.stringify({ stimulus_id: stimulusId }),
      });
      showAlert(`已发送测试卡片 ${r.stimulus_id}（宽 ${r.image_width_px}px），请按手持 Y 键测试关闭。`, 'ok');
      await refreshAll();
    } catch (err) {
      showAlert(err.message, 'danger');
    }
  });

  $('btn-test-dismiss').addEventListener('click', () => triggerKeyY('admin-manual-btn'));

  document.querySelectorAll('#width-preset-row [data-width]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const w = Number(btn.getAttribute('data-width'));
      try {
        const r = await api('/api/device/card-width', { method: 'POST', body: JSON.stringify({ width_px: w }) });
        showAlert(`眼镜卡片宽度已更新为 ${r.card_display.width_px} px (${r.card_display.scale}×)。`, 'ok');
        await refreshAll();
      } catch (err) {
        showAlert(err.message, 'danger');
      }
    });
  });

  $('btn-apply-width').addEventListener('click', async () => {
    try {
      const w = Number($('input-width-px').value);
      const r = await api('/api/device/card-width', { method: 'POST', body: JSON.stringify({ width_px: w }) });
      showAlert(`眼镜卡片宽度已更新为 ${r.card_display.width_px} px (${r.card_display.scale}×)。`, 'ok');
      await refreshAll();
    } catch (err) {
      showAlert(err.message, 'danger');
    }
  });

  document.querySelectorAll('#et0-preset-row [data-et0]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ms = Number(btn.getAttribute('data-et0'));
      try {
        const r = await api('/api/device/et0-delay', { method: 'POST', body: JSON.stringify({ et0_delay_ms: ms }) });
        showAlert(`ET0 自动触发延时已设为出发后 ${r.et0_delay_ms} ms。`, 'ok');
        await refreshAll();
      } catch (err) {
        showAlert(err.message, 'danger');
      }
    });
  });

  $('btn-apply-et0').addEventListener('click', async () => {
    try {
      const ms = Number($('input-et0-ms').value);
      const r = await api('/api/device/et0-delay', { method: 'POST', body: JSON.stringify({ et0_delay_ms: ms }) });
      showAlert(`ET0 自动触发延时已设为出发后 ${r.et0_delay_ms} ms。`, 'ok');
      await refreshAll();
    } catch (err) {
      showAlert(err.message, 'danger');
    }
  });

  document.querySelectorAll('#et2-preset-row [data-et2]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ms = Number(btn.getAttribute('data-et2'));
      try {
        const r = await api('/api/device/et2-delay', { method: 'POST', body: JSON.stringify({ et2_delay_ms: ms }) });
        showAlert(`ET2 自动触发延时已设为 ${r.et2_delay_ms} ms。`, 'ok');
        await refreshAll();
      } catch (err) {
        showAlert(err.message, 'danger');
      }
    });
  });

  $('btn-apply-et2').addEventListener('click', async () => {
    try {
      const ms = Number($('input-et2-ms').value);
      const r = await api('/api/device/et2-delay', { method: 'POST', body: JSON.stringify({ et2_delay_ms: ms }) });
      showAlert(`ET2 自动触发延时已设为 ${r.et2_delay_ms} ms。`, 'ok');
      await refreshAll();
    } catch (err) {
      showAlert(err.message, 'danger');
    }
  });

  $('btn-create-session').addEventListener('click', async () => {
    try {
      const pid = $('select-participant').value;
      const group = $('select-exhibit-group').value;
      const r = await api('/api/sessions', {
        method: 'POST',
        body: JSON.stringify({ participant_id: pid, exhibit_group: group }),
      });
      showAlert(`已创建会话 ${r.session_id}（画组 ${r.exhibit_group}，ET2 ${r.et2_delay_ms}ms），手机与展台已自动绑定。`, 'ok');
      await refreshAll();
    } catch (err) {
      showAlert(err.message, 'danger', 7000);
    }
  });

  async function pollLoop() {
    await refreshAll();
    const fast = Boolean(
      metaCache?.active_showing ||
        metaCache?.pending_et0 ||
        metaCache?.pending_et2 ||
        activeDetailCache?.pending_et0 ||
        activeDetailCache?.pending_et2,
    );
    setTimeout(pollLoop, fast ? 450 : 1200);
  }

  void requestWakeLock();
  updateFocusBanner();
  void sendHeartbeat();
  setInterval(sendHeartbeat, 3000);
  void pollLoop();
})();
