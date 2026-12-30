(() => {
  'use strict';

  const PAGE_ID = `adm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const $ = (id) => document.getElementById(id);

  let latestMeta = null;
  let latestSessions = [];
  let activeDetail = null;
  let activeSessionId = null;
  let lastTestCardListSig = '';
  let lastParticipantsSig = '';
  let userEditedWidth = false;
  let userEditedEt0 = false;
  let userEditedEt2 = false;
  let wakeLock = null;
  let keyBusy = false;

  const PHASE_LABELS = {
    INTRO: '实验说明',
    TRIAL_CONTEXT: '情境与寻访卡',
    WALK_STAGE1: '去程行走（记忆保持）',
    EXHIBIT_OPEN: 'B 点展台（选画 + 输码）',
    WALK_STAGE2: '后程行走（任务完成）',
    EVAL_PART1: '终点评价 · 第一部分',
    EVAL_PART2: '终点评价 · 第二部分',
    NASA_TLX: 'NASA-TLX 负荷量表',
    COMPLETED: '已完成',
  };

  function clientTiming() {
    return { page_id: PAGE_ID, mono_ms: Math.round(performance.now()), wall_ms: Date.now() };
  }

  function showAlert(msg, level = 'warn') {
    const el = $('admin-alert');
    if (!msg) {
      el.className = 'banner hidden';
      el.textContent = '';
      return;
    }
    el.className = `banner ${level}`;
    el.textContent = msg;
  }

  function setDot(id, level) {
    const el = $(id);
    if (!el) return;
    el.className = level ? `dot ${level}` : 'dot';
  }

  function setChip(id, level) {
    const el = $(id);
    if (!el) return;
    el.className = level ? `chip ${level}` : 'chip';
  }

  function makeEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }

  async function apiFetch(url, options = {}) {
    const res = await fetch(url, {
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `请求失败 (${res.status})`);
    }
    return data;
  }

  async function requestWakeLock() {
    try {
      if ('wakeLock' in navigator && !wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => {
          wakeLock = null;
        });
      }
    } catch {
      // 忽略浏览器不支持或权限限制
    }
  }

  function updateFocusWarning() {
    const warn = $('focus-warn');
    if (!warn) return;
    const focused = document.hasFocus() && document.visibilityState === 'visible';
    warn.classList.toggle('hidden', focused);
  }

  function syncParticipantScheduleHint(autoSelectGroup = false) {
    if (!latestMeta) return;
    const load = $('select-load').value === 'MH' ? 'MH' : 'ML';
    const pid = $('select-participant').value;
    const hint = $('participant-schedule-hint');
    const groupSel = $('select-exhibit-group');
    const pm = latestMeta.participant_meta?.[pid];
    if (!pm) {
      hint.textContent =
        pid === 'TEST'
          ? `联调测试被试（${load === 'ML' ? '2 位顺输' : '5 位限时倒输'}，可自由选择画组 X 或 Y，不计入正式被试编号）`
          : '请选择被试编号';
      return;
    }
    const sub = load === 'ML' ? pm.ml : pm.mh;
    if (autoSelectGroup && sub?.recommended_exhibit_group) {
      groupSel.value = sub.recommended_exhibit_group;
    }
    const chosenGroup = groupSel.value;
    const mismatchNote =
      chosenGroup !== sub.recommended_exhibit_group
        ? `（注意：当前手动选为画组 ${chosenGroup}，与平衡推荐画组 ${sub.recommended_exhibit_group} 不同）`
        : '';
    const pracDir = sub.practice_direction === 'A_TO_C' ? 'A→B→C' : 'C→B→A';
    const t1Dir = sub.trial1_direction === 'A_TO_C' ? 'A→B→C' : 'C→B→A';
    hint.textContent = `${pm.state_order_note} ｜ ${load} 推荐画组 ${sub.recommended_exhibit_group}（练习 ${pracDir}，第 1 轮 ${t1Dir}）${mismatchNote}`;
  }

  function renderLanUrls(lanUrls) {
    const box = $('lan-box');
    box.replaceChildren();
    const list = Array.isArray(lanUrls) && lanUrls.length ? lanUrls : [];
    if (!list.length) {
      const item = makeEl('div', 'lan-item');
      item.append(makeEl('div', 'kicker', '本机访问入口'));
      const a1 = makeEl('a', '', `${location.origin}/mobile`);
      a1.href = '/mobile';
      a1.target = '_blank';
      const a2 = makeEl('a', '', `${location.origin}/exhibit`);
      a2.href = '/exhibit';
      a2.target = '_blank';
      item.append(a1, a2);
      box.append(item);
      return;
    }
    for (const u of list) {
      const mobileItem = makeEl('div', 'lan-item');
      mobileItem.append(makeEl('div', 'kicker', '主试随行手机统一入口（/mobile · 自动识别 ML/MH）'));
      const am = makeEl('a', '', u.mobile);
      am.href = u.mobile;
      am.target = '_blank';
      mobileItem.append(am);

      const exhibitItem = makeEl('div', 'lan-item');
      exhibitItem.append(makeEl('div', 'kicker', 'B 点平板电子展台统一入口（/exhibit · 自绘数字键盘）'));
      const ae = makeEl('a', '', u.exhibit);
      ae.href = u.exhibit;
      ae.target = '_blank';
      exhibitItem.append(ae);

      const adminItem = makeEl('div', 'lan-item');
      adminItem.append(makeEl('div', 'kicker', '电脑主控台入口（/admin）'));
      const aa = makeEl('a', '', u.admin);
      aa.href = u.admin;
      aa.target = '_blank';
      adminItem.append(aa);

      box.append(mobileItem, exhibitItem, adminItem);
    }
  }

  function renderCollisionAudit(audit) {
    const summaryEl = $('collision-audit-summary');
    const listEl = $('collision-audit-list');
    listEl.replaceChildren();
    if (!audit) {
      summaryEl.textContent = '防撞车校验信息暂不可用';
      return;
    }
    const poolCount = (audit.pool_errors || []).length;
    const semCount = (audit.semantic_collisions || []).length;
    const numCount = (audit.numeric_collisions || []).length;
    const weakCount = (audit.semantic_weak_notes || []).length;

    summaryEl.replaceChildren();
    const badge = makeEl(
      'span',
      poolCount === 0 && semCount === 0 ? (numCount === 0 ? 'chip ok' : 'chip warn') : 'chip danger',
      poolCount === 0 && semCount === 0
        ? numCount === 0
          ? '校验全通过'
          : `编号池/语义 0 错 · 数字片段提示 ${numCount} 条`
        : `发现阻塞冲突 (${poolCount + semCount})`,
    );
    const desc = makeEl(
      'span',
      '',
      `同轮防撞车自动校验：已遍历全部 ${audit.checked_trial_pairs} 组试次（P01–P10 × ML/MH）· 编号池异常 ${poolCount} · 语义撞车 ${semCount} · 数字片段重叠 ${numCount}`,
    );
    summaryEl.append(badge, desc);

    const rows = [
      ...(audit.pool_errors || []).map((x) => `[编号池错误] ${x}`),
      ...(audit.semantic_collisions || []).map((x) => `[语义撞车] ${x}`),
      ...(audit.numeric_collisions || []).map((x) => `[数字片段提示] ${x}`),
      ...(audit.semantic_weak_notes || []).map((x) => `[弱语义提示] ${x}`),
    ];
    if (!rows.length) {
      listEl.append(makeEl('li', '', '全部 200 组试次（P01–P10 × ML + MH）无编号池违规、无语义撞车、无数字片段重叠。'));
    } else {
      for (const r of rows) {
        listEl.append(makeEl('li', 'mono', r));
      }
    }
  }

  function renderMeta(meta) {
    latestMeta = meta;
    $('meta-version').textContent = `${meta.material_version} · ${meta.glasses_mode === 'device' ? '真机无线' : '模拟模式'}`;

    renderLanUrls(meta.lan_urls);
    renderCollisionAudit(meta.collision_audit);

    // 眼镜状态
    const gs = meta.glasses_status || {};
    const glassesOk = Boolean(gs.connected && (gs.ready ?? gs.display_ready ?? true) && !meta.device_problem);
    const glassesWarn = Boolean(gs.connected && !glassesOk);
    const gLevel = glassesOk ? 'ok' : glassesWarn ? 'warn' : 'danger';
    setDot('dot-glasses', gLevel);
    setChip('chip-glasses', gLevel);
    $('txt-glasses').textContent = glassesOk
      ? `眼镜就绪 (${meta.glasses_mode === 'device' ? '无线' : 'Mock'})`
      : gs.connected
        ? '眼镜已连但未就绪'
        : '眼镜未连接';
    setDot('tile-dot-glasses', gLevel);
    $('tile-val-glasses').textContent = glassesOk ? '已连接且显示就绪' : gs.connected ? '待唤醒 / 待预传' : '未连接';
    $('tile-sub-glasses').textContent = meta.device_problem || gs.route || gs.device_id || '正常';

    // B 点展台状态
    const exClient = meta.clients?.exhibit;
    const exOnline = Boolean(exClient?.online);
    setDot('dot-exhibit', exOnline ? 'ok' : 'warn');
    setChip('chip-exhibit', exOnline ? 'ok' : '');
    $('txt-exhibit').textContent = exOnline
      ? `B 点展台在线 (${exClient.cached_exhibits}/${exClient.total_exhibits})`
      : 'B 点展台离线';
    setDot('tile-dot-exhibit', exOnline ? 'ok' : 'warn');
    $('tile-val-exhibit').textContent = exOnline ? '在线并已联动' : '未连接';
    $('tile-sub-exhibit').textContent = exOnline
      ? `已预缓存 ${exClient.cached_exhibits}/${exClient.total_exhibits} 张画作 · 页面 ${exClient.screen || 'idle'}`
      : '请用平板横屏打开 /exhibit';

    // 随行手机状态
    const mobClient = meta.clients?.mobile;
    const mobOnline = Boolean(mobClient?.online);
    setDot('dot-mobile', mobOnline ? 'ok' : 'warn');
    setChip('chip-mobile', mobOnline ? 'ok' : '');
    $('txt-mobile').textContent = mobOnline ? `手机在线 (${mobClient.view_mode || '待机'})` : '随行手机离线';
    setDot('tile-dot-mobile', mobOnline ? 'ok' : 'warn');
    $('tile-val-mobile').textContent = mobOnline ? '在线并已联动' : '未连接';
    $('tile-sub-mobile').textContent = mobOnline
      ? `当前视图 ${mobClient.view_mode || 'participant'} · ${mobClient.screen || '—'}`
      : '请用手机打开 /mobile';

    // 无线按键状态
    const kp = meta.keypad || {};
    const yTested = (kp.total_y_count || 0) > 0;
    setDot('dot-keypad', yTested ? 'ok' : 'warn');
    setChip('chip-keypad', yTested ? 'ok' : '');
    $('txt-keypad').textContent = yTested
      ? `Y 已测 ${kp.total_y_count} 次${kp.last_y_round_trip_ms !== null ? ` (${kp.last_y_round_trip_ms}ms)` : ''}`
      : 'Y 键待测';
    setDot('tile-dot-keypad', yTested ? 'ok' : 'warn');
    $('tile-val-keypad').textContent = yTested
      ? `最近 Y: ${kp.last_y_action || 'ok'} (${kp.last_y_round_trip_ms ?? '—'} ms)`
      : '等待按键实测';
    $('tile-sub-keypad').textContent = `Y 累计 ${kp.total_y_count || 0} 次 ｜ N 防误触拦截 ${kp.total_n_ignored_count || 0} 次`;

    // 素材状态（20 张通知卡 + 40 张展品油画）
    const cd = meta.card_display || {};
    const gx = meta.exhibits?.group_status?.X;
    const gy = meta.exhibits?.group_status?.Y;
    const assetsOk = Boolean(cd.ready_all_cards && gx?.ready && gy?.ready);
    setDot('tile-dot-assets', assetsOk ? 'ok' : 'danger');
    $('tile-val-assets').textContent = `通知卡 ${cd.loaded_count || 0}/${cd.total_cards || 20} · 油画 X(${gx?.loaded_files || 0}/${gx?.expected_files || 20}) / Y(${gy?.loaded_files || 0}/${gy?.expected_files || 20})`;
    $('tile-sub-assets').textContent = `已同步至眼镜 ${cd.synced_count || 0}/${cd.total_cards || 20} 张 · 宽度 ${cd.width_px || 295} px`;

    // 测试卡片下拉框（按 ML / MH 分组）
    const items = cd.items || [];
    const cardSig = items.map((i) => i.stimulus_id).join(',');
    if (cardSig && cardSig !== lastTestCardListSig) {
      lastTestCardListSig = cardSig;
      const sel = $('select-test-card');
      const prev = sel.value;
      sel.replaceChildren();
      const mlGroup = document.createElement('optgroup');
      mlGroup.label = 'ML 动态低负荷（10 张）';
      const mhGroup = document.createElement('optgroup');
      mhGroup.label = 'MH 动态高负荷（10 张）';
      for (const item of items) {
        const opt = document.createElement('option');
        opt.value = item.stimulus_id;
        opt.textContent = `${item.stimulus_id} (${item.synced_on_device ? '已同步' : '待同步'})`;
        if (item.load_condition === 'MH') mhGroup.append(opt);
        else mlGroup.append(opt);
      }
      sel.append(mlGroup, mhGroup);
      if (prev && items.some((i) => i.stimulus_id === prev)) sel.value = prev;
      else if (items[0]) sel.value = items[0].stimulus_id;
      $('test-card-img').src = `/cards/${sel.value}.png`;
    }

    // 手动测试结果条
    const mt = meta.latest_manual_test;
    if (mt) {
      $('manual-test-status').textContent = `${mt.stimulus_id} · 状态 ${mt.delivery_status}${mt.showing ? '（显示中）' : mt.dismissed ? '（已关闭）' : ''}`;
      const bits = [];
      if (mt.cue_to_drawn_ms !== null) bits.push(`cue→drawn ${mt.cue_to_drawn_ms} ms`);
      if (mt.device_active_dismiss_display_ms !== null) bits.push(`主动关闭耗时 ${mt.device_active_dismiss_display_ms} ms`);
      if (mt.hide_reason) bits.push(`隐藏原因 ${mt.hide_reason}`);
      if (mt.error) bits.push(`错误 ${mt.error}`);
      $('manual-test-detail').textContent = bits.length ? bits.join(' ｜ ') : '已发送，可按手中 Y 键或 N 键检验无线响应';
    }

    // 参数按钮高亮
    const w = Number(cd.width_px || 295);
    if (!userEditedWidth) $('input-width-px').value = String(w);
    document.querySelectorAll('#width-preset-row [data-width]').forEach((btn) => {
      btn.classList.toggle('active-preset', Number(btn.dataset.width) === w);
    });

    const et0 = Number(meta.et0_delay_ms ?? 4000);
    if (!userEditedEt0) $('input-et0-ms').value = String(et0);
    document.querySelectorAll('#et0-preset-row [data-et0]').forEach((btn) => {
      btn.classList.toggle('active-preset', Number(btn.dataset.et0) === et0);
    });

    const et2 = Number(meta.et2_delay_ms ?? 3000);
    if (!userEditedEt2) $('input-et2-ms').value = String(et2);
    document.querySelectorAll('#et2-preset-row [data-et2]').forEach((btn) => {
      btn.classList.toggle('active-preset', Number(btn.dataset.et2) === et2);
    });

    const mhRev = Number(meta.mh_reveal_ms ?? 4500);
    const mhRule = meta.mh_rule_mode === 'forward' ? 'forward' : 'backward';
    document.querySelectorAll('#mh-preset-row [data-mh-reveal]').forEach((btn) => {
      btn.classList.toggle('active-preset', Number(btn.dataset.mhReveal) === mhRev);
    });
    document.querySelectorAll('#mh-preset-row [data-mh-rule]').forEach((btn) => {
      btn.classList.toggle('active-preset', btn.dataset.mhRule === mhRule);
    });

    // 被试下拉框初始化
    const pids = meta.allowed_participants || [];
    const pidSig = pids.join(',');
    if (pidSig && pidSig !== lastParticipantsSig) {
      lastParticipantsSig = pidSig;
      const sel = $('select-participant');
      sel.replaceChildren();
      for (const pid of pids) {
        const opt = document.createElement('option');
        opt.value = pid;
        opt.textContent = pid === 'TEST' ? 'TEST（联调测试，不入正式编号）' : pid;
        sel.append(opt);
      }
      sel.value = pids.includes('P01') ? 'P01' : pids[0] || 'TEST';
      syncParticipantScheduleHint(true);
    } else {
      syncParticipantScheduleHint(false);
    }

    // 正式行走中禁用测试发卡
    $('btn-test-send').disabled = Boolean(meta.has_active_formal_trial);
    activeSessionId = meta.active_session_id || null;
  }

  function renderActiveSession(detail) {
    activeDetail = detail;
    const card = $('active-session-card');
    if (!detail || !detail.session) {
      card.classList.add('hidden');
      return;
    }
    const s = detail.session;
    const tr = s.trials[s.current_trial_index] || null;
    card.classList.remove('hidden');

    const loadLabel = s.load_condition === 'MH' ? 'MH 动态高负荷（5位倒输）' : 'ML 动态低负荷（2位顺输）';
    $('active-session-title').textContent = `当前活动会话：${s.participant_id} · ${loadLabel} · 画组 ${s.exhibit_group}`;
    $('active-session-sub').textContent = `会话 ${s.session_id} ｜ 当前阶段：${PHASE_LABELS[s.phase] || s.phase} ｜ ET0=${s.et0_delay_ms}ms / ET2=${s.et2_delay_ms}ms${s.load_condition === 'MH' ? ` / 限时=${s.mh_reveal_ms}ms / 规则=${s.mh_rule_mode}` : ''}`;

    const body = $('active-session-body');
    body.replaceChildren();

    const addTile = (label, val, sub) => {
      const tile = makeEl('div', 'stat-tile');
      tile.append(makeEl('div', 'stat-label', label), makeEl('div', 'stat-value', val), makeEl('div', 'stat-sub', sub || '—'));
      body.append(tile);
    };

    const trialLabel = tr ? (tr.plan.is_practice ? `练习轮 (${tr.plan.task_code})` : `正式第 ${tr.plan.trial_index} / 9 轮 (${tr.plan.task_code})`) : '已结束';
    addTile('试次与方向', trialLabel, tr ? `${tr.plan.direction_label} · 展品 ${tr.plan.exhibit_id}` : '—');
    addTile('本轮条件与素材', tr ? `${tr.plan.condition_code} (${tr.plan.strategy_label})` : '—', tr ? tr.plan.stimulus_id : '—');

    const p0 = detail.pending_et0;
    const p2 = detail.pending_et2;
    const timerVal = p0
      ? `ET0 倒计时 ${(p0.remaining_ms / 1000).toFixed(1)} s`
      : p2
        ? `ET2 倒计时 ${(p2.remaining_ms / 1000).toFixed(1)} s`
        : '无待发定时器';
    addTile('自动触发状态', timerVal, tr?.exhibit_submission ? `B点已提交：画作${tr.exhibit_submission.painting_correct ? '对' : '错'} · 编号 ${tr.exhibit_submission.digit_exact_pos_correct_count}/${tr.exhibit_submission.code_digits}` : '等待 B 点展台提交');

    const lastMsg = (detail.messages || []).filter((m) => tr && m.record.trial_index === tr.plan.trial_index).slice(-1)[0] || null;
    addTile(
      '本轮眼镜通知',
      lastMsg ? `${lastMsg.delivery_status}${lastMsg.showing ? '（显示中）' : ''}` : tr?.plan.strategy === 'ET3' ? 'ET3 不主动弹出' : '尚未发送',
      lastMsg?.drawn_event ? `已绘制 · ${lastMsg.hidden_event?.raw?.hide_reason || (lastMsg.showing ? '显示中' : '已隐藏')}` : '—',
    );

    const ctrls = $('active-session-controls');
    ctrls.replaceChildren();
    if (tr && s.phase === 'WALK_STAGE1') {
      if (p0) {
        const b = makeEl('button', 'btn danger sm', '取消本轮 ET0 自动弹出');
        b.type = 'button';
        b.onclick = () => runBackupAction(`/api/sessions/${s.session_id}/et0-cancel`, { trial_index: tr.plan.trial_index });
        ctrls.append(b);
      }
      if (tr.plan.strategy === 'ET0' && !lastMsg) {
        const b = makeEl('button', 'btn primary sm', '手动立即触发 ET0');
        b.type = 'button';
        b.onclick = () => runBackupAction(`/api/sessions/${s.session_id}/stage1-crossing`, { trial_index: tr.plan.trial_index });
        ctrls.append(b);
      }
    }
    if (tr && s.phase === 'WALK_STAGE2') {
      if (p2) {
        const b = makeEl('button', 'btn danger sm', '取消本轮 ET2 自动弹出');
        b.type = 'button';
        b.onclick = () => runBackupAction(`/api/sessions/${s.session_id}/et2-cancel`, { trial_index: tr.plan.trial_index });
        ctrls.append(b);
      }
      if (tr.plan.strategy === 'ET2' && !lastMsg) {
        const b = makeEl('button', 'btn primary sm', '手动补发 ET2');
        b.type = 'button';
        b.onclick = () => runBackupAction(`/api/sessions/${s.session_id}/et2-trigger`, { trial_index: tr.plan.trial_index });
        ctrls.append(b);
      }
      const bArr = makeEl('button', 'btn sm', '备份：标记到达终点');
      bArr.type = 'button';
      bArr.onclick = () => runBackupAction(`/api/sessions/${s.session_id}/arrival-end`, { trial_index: tr.plan.trial_index });
      ctrls.append(bArr);
    }
    if (lastMsg?.showing) {
      const bDis = makeEl('button', 'btn sm', '备份：关闭当前通知 (Y)');
      bDis.type = 'button';
      bDis.onclick = () => triggerDismissKey('Y');
      ctrls.append(bDis);
    }
  }

  async function runBackupAction(url, body) {
    try {
      await apiFetch(url, { method: 'POST', body: JSON.stringify({ ...body, client: clientTiming() }) });
      showAlert('', '');
      await refreshAll();
    } catch (err) {
      showAlert(err.message, 'danger');
    }
  }

  function renderSessions(sessions) {
    latestSessions = sessions || [];
    const tbody = $('sessions-tbody');
    tbody.replaceChildren();
    if (!latestSessions.length) {
      const tr = document.createElement('tr');
      const td = makeEl('td', 'muted', '尚无实验会话。请在上方选择 ML 或 MH 与被试编号后创建。');
      td.colSpan = 8;
      tr.append(td);
      tbody.append(tr);
      return;
    }

    for (const s of latestSessions) {
      const tr = document.createElement('tr');

      const tdId = document.createElement('td');
      const loadChip = makeEl('span', s.load_condition === 'MH' ? 'chip warn' : 'chip accent', s.load_condition);
      const pidText = makeEl('strong', '', ` ${s.participant_id} · 组 ${s.exhibit_group}`);
      const subId = makeEl('div', 'muted mono', s.session_id);
      tdId.append(loadChip, pidText, subId);

      const tdPhase = document.createElement('td');
      tdPhase.append(
        makeEl('div', '', PHASE_LABELS[s.phase] || s.phase),
        makeEl('div', 'muted mono', `试次索引 ${s.current_trial_index}`),
      );

      const tdDir = document.createElement('td');
      tdDir.append(
        makeEl('div', '', s.current_direction || '—'),
        makeEl('div', 'muted mono', s.current_condition || '—'),
      );

      const tdProg = makeEl('td', 'mono', `${s.formal_completed} / ${s.formal_total}`);

      const tdMsg = document.createElement('td');
      if (s.latest_message) {
        const m = s.latest_message;
        tdMsg.append(
          makeEl('div', 'mono', `${m.stimulus_id} (${m.strategy})`),
          makeEl('div', 'muted', `${m.delivery_status}${m.drawn ? ' · 已绘制' : ''}${m.hide_reason ? ` · ${m.hide_reason}` : ''}`),
        );
      } else {
        tdMsg.textContent = '—';
      }

      const tdTlx = makeEl('td', 'mono', s.nasa_tlx_mean !== null ? String(s.nasa_tlx_mean) : '—');
      const tdAnom = makeEl('td', 'mono', String(s.anomalies_count || 0));

      const tdAct = document.createElement('td');
      const row = makeEl('div', 'btn-row');
      const a1 = makeEl('a', 'btn sm', '试次 CSV');
      a1.href = `/api/sessions/${encodeURIComponent(s.session_id)}/export/trials.csv`;
      const a2 = makeEl('a', 'btn sm', 'JSON');
      a2.href = `/api/sessions/${encodeURIComponent(s.session_id)}/export/full.json`;
      const bDel = makeEl('button', 'btn danger sm', '隐藏');
      bDel.type = 'button';
      bDel.onclick = async () => {
        if (!window.confirm(`确定软删除（隐藏）会话 ${s.participant_id} / ${s.load_condition} (${s.session_id}) 吗？原始数据仍会保留在数据库中。`)) {
          return;
        }
        try {
          await apiFetch(`/api/sessions/${encodeURIComponent(s.session_id)}`, { method: 'DELETE' });
          await refreshAll();
        } catch (err) {
          showAlert(err.message, 'danger');
        }
      };
      row.append(a1, a2, bDel);
      tdAct.append(row);

      tr.append(tdId, tdPhase, tdDir, tdProg, tdMsg, tdTlx, tdAnom, tdAct);
      tbody.append(tr);
    }
  }

  async function triggerDismissKey(keyLabel) {
    if (keyBusy) return;
    keyBusy = true;
    try {
      const r = await apiFetch('/api/active/dismiss', {
        method: 'POST',
        body: JSON.stringify({
          event_id: `y-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          key: keyLabel,
          client: clientTiming(),
        }),
      });
      if (r.action === 'dismissed') {
        showAlert(`已响应手持 Y 键关闭当前通知（往返 ${r.round_trip_ms} ms，状态 ${r.status}）。`, 'ok');
      } else if (r.action === 'idle_test') {
        showAlert('已收到无线按键 Y 键信号（当前眼镜无显示中通知，可用于远端按键连通性测试）。', 'accent');
      } else {
        showAlert(`Y 键关闭返回状态：${r.status || 'failed'}`, 'warn');
      }
      await refreshAll();
    } catch (err) {
      showAlert(`Y 键关闭失败：${err.message}`, 'danger');
    } finally {
      keyBusy = false;
    }
  }

  async function triggerIgnoredKeyN() {
    try {
      await apiFetch('/api/active/key-n-ignored', {
        method: 'POST',
        body: JSON.stringify({
          event_id: `n-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          client: clientTiming(),
        }),
      });
      await refreshAll();
    } catch {
      // 静默忽略
    }
  }

  async function refreshAll() {
    try {
      const [meta, sessRes] = await Promise.all([apiFetch('/api/meta'), apiFetch('/api/sessions')]);
      renderMeta(meta);
      renderSessions(sessRes.sessions || []);
      if (meta.active_session_id) {
        const detail = await apiFetch(`/api/sessions/${encodeURIComponent(meta.active_session_id)}/admin-detail`);
        renderActiveSession(detail);
      } else {
        renderActiveSession(null);
      }
    } catch (err) {
      showAlert(`主控台刷新异常：${err.message}`, 'danger');
    }
  }

  async function sendHeartbeat() {
    try {
      await fetch('/api/clients/heartbeat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'admin', page_id: PAGE_ID, screen: 'admin' }),
      });
    } catch {
      // 忽略单次心跳失败
    }
  }

  function bindEvents() {
    $('select-load').addEventListener('change', (e) => {
      syncParticipantScheduleHint(true);
      e.target.blur();
    });
    $('select-participant').addEventListener('change', (e) => {
      syncParticipantScheduleHint(true);
      e.target.blur();
    });
    $('select-exhibit-group').addEventListener('change', (e) => {
      syncParticipantScheduleHint(false);
      e.target.blur();
    });
    $('select-test-card').addEventListener('change', (e) => {
      $('test-card-img').src = `/cards/${e.target.value}.png`;
      e.target.blur();
    });

    $('btn-probe').addEventListener('click', async () => {
      try {
        await apiFetch('/api/device/probe', { method: 'POST', body: '{}' });
        showAlert('已完成眼镜在线与回执探测。', 'ok');
        await refreshAll();
      } catch (err) {
        showAlert(err.message, 'danger');
      }
    });

    $('btn-wake').addEventListener('click', async () => {
      try {
        const r = await apiFetch('/api/device/wake', { method: 'POST', body: '{}' });
        showAlert(`眼镜已唤醒并置顶显示端：${r.glasses_status?.detail || '就绪'}`, 'ok');
        await refreshAll();
      } catch (err) {
        showAlert(err.message, 'danger');
      }
    });

    $('btn-sync-cards').addEventListener('click', async () => {
      const btn = $('btn-sync-cards');
      btn.disabled = true;
      btn.textContent = '正在预传 20 张卡…';
      try {
        const r = await apiFetch('/api/device/sync-cards', { method: 'POST', body: '{}' });
        showAlert(`已完成全部 ${r.synced}/${r.total} 张卡片（ML 10 + MH 10）无线预传！`, 'ok');
        await refreshAll();
      } catch (err) {
        showAlert(`预传卡片失败：${err.message}`, 'danger');
      } finally {
        btn.disabled = false;
        btn.textContent = '预传全部 20 张卡（ML+MH）';
      }
    });

    $('btn-reload-assets').addEventListener('click', async () => {
      try {
        await apiFetch('/api/device/reload-assets', { method: 'POST', body: '{}' });
        showAlert('已重新扫描 20 张通知卡与 40 张展品油画。', 'ok');
        await refreshAll();
      } catch (err) {
        showAlert(err.message, 'danger');
      }
    });

    $('btn-reconnect').addEventListener('click', async () => {
      try {
        await apiFetch('/api/device/reconnect', { method: 'POST', body: '{}' });
        showAlert('已执行眼镜重连与状态刷新。', 'ok');
        await refreshAll();
      } catch (err) {
        showAlert(err.message, 'danger');
      }
    });

    $('btn-test-send').addEventListener('click', async () => {
      try {
        const stimId = $('select-test-card').value;
        await apiFetch('/api/device/test-send', { method: 'POST', body: JSON.stringify({ stimulus_id: stimId }) });
        showAlert(`已发送测试卡 ${stimId}，请佩戴眼镜核对显示与提示音，并按手中 Y 键关闭。`, 'accent');
        await refreshAll();
      } catch (err) {
        showAlert(err.message, 'danger');
      }
    });

    $('btn-test-dismiss').addEventListener('click', () => triggerDismissKey('BTN'));

    // 卡片宽度
    $('input-width-px').addEventListener('input', () => {
      userEditedWidth = true;
    });
    document.querySelectorAll('#width-preset-row [data-width]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        userEditedWidth = false;
        try {
          await apiFetch('/api/device/card-width', { method: 'POST', body: JSON.stringify({ width_px: Number(btn.dataset.width) }) });
          await refreshAll();
        } catch (err) {
          showAlert(err.message, 'danger');
        }
      });
    });
    $('btn-apply-width').addEventListener('click', async () => {
      userEditedWidth = false;
      try {
        await apiFetch('/api/device/card-width', { method: 'POST', body: JSON.stringify({ width_px: Number($('input-width-px').value) }) });
        await refreshAll();
      } catch (err) {
        showAlert(err.message, 'danger');
      }
    });

    // ET0 延时
    $('input-et0-ms').addEventListener('input', () => {
      userEditedEt0 = true;
    });
    document.querySelectorAll('#et0-preset-row [data-et0]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        userEditedEt0 = false;
        try {
          await apiFetch('/api/device/et0-delay', { method: 'POST', body: JSON.stringify({ et0_delay_ms: Number(btn.dataset.et0) }) });
          await refreshAll();
        } catch (err) {
          showAlert(err.message, 'danger');
        }
      });
    });
    $('btn-apply-et0').addEventListener('click', async () => {
      userEditedEt0 = false;
      try {
        await apiFetch('/api/device/et0-delay', { method: 'POST', body: JSON.stringify({ et0_delay_ms: Number($('input-et0-ms').value) }) });
        await refreshAll();
      } catch (err) {
        showAlert(err.message, 'danger');
      }
    });

    // ET2 延时
    $('input-et2-ms').addEventListener('input', () => {
      userEditedEt2 = true;
    });
    document.querySelectorAll('#et2-preset-row [data-et2]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        userEditedEt2 = false;
        try {
          await apiFetch('/api/device/et2-delay', { method: 'POST', body: JSON.stringify({ et2_delay_ms: Number(btn.dataset.et2) }) });
          await refreshAll();
        } catch (err) {
          showAlert(err.message, 'danger');
        }
      });
    });
    $('btn-apply-et2').addEventListener('click', async () => {
      userEditedEt2 = false;
      try {
        await apiFetch('/api/device/et2-delay', { method: 'POST', body: JSON.stringify({ et2_delay_ms: Number($('input-et2-ms').value) }) });
        await refreshAll();
      } catch (err) {
        showAlert(err.message, 'danger');
      }
    });

    // MH 限时与规则预设
    document.querySelectorAll('#mh-preset-row [data-mh-reveal]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await apiFetch('/api/device/mh-config', { method: 'POST', body: JSON.stringify({ mh_reveal_ms: Number(btn.dataset.mhReveal) }) });
          await refreshAll();
        } catch (err) {
          showAlert(err.message, 'danger');
        }
      });
    });
    document.querySelectorAll('#mh-preset-row [data-mh-rule]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await apiFetch('/api/device/mh-config', { method: 'POST', body: JSON.stringify({ mh_rule_mode: btn.dataset.mhRule }) });
          await refreshAll();
        } catch (err) {
          showAlert(err.message, 'danger');
        }
      });
    });

    // 创建会话
    $('btn-create-session').addEventListener('click', async () => {
      const btn = $('btn-create-session');
      btn.disabled = true;
      try {
        const load = $('select-load').value;
        const pid = $('select-participant').value;
        const group = $('select-exhibit-group').value;
        const created = await apiFetch('/api/sessions', {
          method: 'POST',
          body: JSON.stringify({ participant_id: pid, load_condition: load, exhibit_group: group }),
        });
        showAlert(
          `已创建 ${created.load_condition} 会话：${created.participant_id}（画组 ${created.exhibit_group}，/mobile 与 /exhibit 已自动绑定）。`,
          'ok',
        );
        await refreshAll();
      } catch (err) {
        showAlert(`创建会话失败：${err.message}`, 'danger');
      } finally {
        btn.disabled = false;
      }
    });

    // 无条件跨输入法捕获无线小键盘：Y / 粘贴(Ctrl+V) = 关闭通知；N / 复制(Ctrl+C) = 防误触忽略
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.repeat || e.altKey) return;
        const tag = (e.target && e.target.tagName) || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        const mod = e.ctrlKey || e.metaKey;
        const isY =
          (!mod && (e.code === 'KeyY' || e.key === 'y' || e.key === 'Y' || e.keyCode === 89)) ||
          (mod && (e.code === 'KeyV' || e.key === 'v' || e.key === 'V' || e.keyCode === 86));
        const isN =
          (!mod && (e.code === 'KeyN' || e.key === 'n' || e.key === 'N' || e.keyCode === 78)) ||
          (mod && (e.code === 'KeyC' || e.key === 'c' || e.key === 'C' || e.keyCode === 67));
        if (isY) {
          e.preventDefault();
          e.stopPropagation();
          triggerDismissKey('Y');
        } else if (isN) {
          e.preventDefault();
          e.stopPropagation();
          triggerIgnoredKeyN();
        }
      },
      true,
    );

    window.addEventListener('focus', updateFocusWarning);
    window.addEventListener('blur', updateFocusWarning);
    document.addEventListener('visibilitychange', () => {
      updateFocusWarning();
      if (document.visibilityState === 'visible') requestWakeLock();
    });
    window.addEventListener('pointerdown', requestWakeLock, { passive: true });
  }

  bindEvents();
  updateFocusWarning();
  requestWakeLock();
  sendHeartbeat();
  refreshAll();
  setInterval(refreshAll, 1200);
  setInterval(sendHeartbeat, 2000);
})();
