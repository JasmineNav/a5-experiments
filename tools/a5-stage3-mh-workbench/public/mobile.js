(() => {
  const PAGE_ID = `mobile-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const params = new URLSearchParams(location.search);
  const pinnedSession = params.get('session') || '';

  const $ = (id) => document.getElementById(id);

  let state = null;
  let lastContextKey = '';
  let contextReadyAt = 0;
  let lastEval1Key = '';
  let lastEval2Key = '';
  let tlxRendered = false;
  let alertTimer = null;
  let wakeLock = null;
  let pollFailStreak = 0;
  let actionBusy = false;

  // 本地问卷暂存（仅针对当前轮次，换轮自动清空）
  let eval1 = { q1: null, q2: null, q2_1: null };
  let eval2 = { q3: null, q4: null };
  let tlxScores = {};

  async function requestWakeLock() {
    try {
      if ('wakeLock' in navigator && !wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => {
          wakeLock = null;
        });
      }
    } catch {
      // iOS/部分浏览器需用户手势或不支持
    }
  }

  function clientTiming() {
    return {
      page_id: PAGE_ID,
      mono_ms: Math.round(performance.now()),
      wall_ms: Date.now(),
    };
  }

  function showAlert(text, kind = 'danger', ms = 5000) {
    const el = $('mobile-alert');
    el.textContent = text;
    el.className = `banner ${kind}`;
    if (alertTimer) clearTimeout(alertTimer);
    if (ms > 0) {
      alertTimer = setTimeout(() => {
        el.className = 'banner hidden';
      }, ms);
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

  /** 带防双击锁与 Wi-Fi 瞬断幂等自动重试一次的提交封装 */
  async function postAction(url, bodyObj, btn) {
    if (actionBusy) return null;
    actionBusy = true;
    const prevDisabled = btn ? btn.disabled : false;
    if (btn) btn.disabled = true;
    const payload = JSON.stringify(bodyObj);
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          return await api(url, { method: 'POST', body: payload });
        } catch (err) {
          const isNetErr = err instanceof TypeError || /fetch|network/i.test(String(err && err.message));
          if (isNetErr && attempt === 0) {
            await new Promise((r) => setTimeout(r, 450));
            continue;
          }
          throw err;
        }
      }
      return null;
    } finally {
      actionBusy = false;
      if (btn) btn.disabled = prevDisabled;
    }
  }

  function showOnly(sectionId) {
    const ids = ['m-empty', 'm-intro', 'm-context', 'm-experimenter', 'm-eval1', 'm-eval2', 'm-tlx', 'm-done'];
    for (const id of ids) {
      $(id).classList.toggle('hidden', id !== sectionId);
    }
    // 严格防剧透：离开主试行走视图时清空主试 DOM 中的策略与条件文字
    if (sectionId !== 'm-experimenter') {
      $('exp-cond').textContent = '';
      $('exp-stim').textContent = '';
      $('exp-route').textContent = '';
    }
  }

  function buildOptionList(container, items, currentValue, onSelect, tagFn) {
    container.textContent = '';
    for (const item of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `option-btn ${currentValue === item.val ? 'selected' : ''}`;
      const tag = document.createElement('span');
      tag.className = 'option-tag';
      tag.textContent = tagFn ? tagFn(item) : String(item.val);
      const label = document.createElement('span');
      label.textContent = item.label;
      btn.appendChild(tag);
      btn.appendChild(label);
      btn.addEventListener('click', () => onSelect(item.val));
      container.appendChild(btn);
    }
  }

  function updateEval1Button() {
    const aware = eval1.q2 === 'seen_clear' || eval1.q2 === 'seen_unclear';
    $('q2-1-block').classList.toggle('hidden', !aware);
    const ready = eval1.q1 !== null && eval1.q2 !== null && (!aware || eval1.q2_1 !== null);
    $('btn-submit-eval1').disabled = !ready;
  }

  function updateEval2Button() {
    $('btn-submit-eval2').disabled = !(eval2.q3 !== null && eval2.q4 !== null);
  }

  function updateTlxButton(items) {
    const allDone = items.every((it) => tlxScores[it.key] !== undefined);
    $('btn-submit-tlx').disabled = !allDone;
  }

  function renderTopBar(view) {
    const meta = $('mobile-top-meta');
    meta.textContent = '';
    const prog = $('mobile-progress');

    if (!view.has_session) {
      $('mobile-brand').textContent = '展馆调研寻访实验';
      prog.value = 0;
      return;
    }

    const p = view.participant;
    const isExp = view.ui_mode === 'experimenter';
    $('mobile-brand').textContent = isExp ? '主试随行操控' : '展馆调研寻访实验';

    const pct =
      p.phase === 'COMPLETED'
        ? 100
        : p.phase === 'NASA_TLX'
          ? 95
          : Math.round((p.progress.formal_completed / Math.max(1, p.progress.formal_total)) * 90);
    prog.value = pct;

    if (isExp) {
      const gOk = !view.device_problem;
      const exOk = Boolean(view.clients?.exhibit?.online);
      const chipG = document.createElement('span');
      chipG.className = `chip ${gOk ? 'ok' : 'danger'}`;
      chipG.textContent = gOk ? '眼镜就绪' : '眼镜异常';
      const chipE = document.createElement('span');
      chipE.className = `chip ${exOk ? 'ok' : 'warn'}`;
      chipE.textContent = exOk ? '展台在线' : '展台离线';
      meta.appendChild(chipG);
      meta.appendChild(chipE);
    } else {
      const chip = document.createElement('span');
      chip.className = 'chip';
      chip.textContent = p.progress.is_practice
        ? '热身练习'
        : p.phase === 'NASA_TLX'
          ? '主观负荷量表'
          : p.phase === 'COMPLETED'
            ? '已完成'
            : `第 ${Math.min(p.progress.trial_index, p.progress.formal_total)} / ${p.progress.formal_total} 轮`;
      meta.appendChild(chip);
    }
  }

  function renderExperimenter(view) {
    const exp = view.experimenter;
    const p = view.participant;
    showOnly('m-experimenter');

    $('exp-title').textContent = `${exp.is_practice ? '热身练习' : `正式第 ${exp.trial_index}/9 轮`}（${exp.task_code}）`;
    const phaseMap = {
      WALK_STAGE1: '第一阶段步行中',
      EXHIBIT_OPEN: 'B 点展台核对中',
      WALK_STAGE2: '第二阶段步行中',
    };
    $('exp-phase-pill').textContent = phaseMap[p.phase] || p.phase;
    $('exp-route').textContent = `${exp.direction_label} · ${exp.exhibit_id}`;
    $('exp-cond').textContent = `${exp.condition_code} · ${exp.strategy_label}`;
    $('exp-stim').textContent = `${exp.stimulus_id} (${exp.stimulus_app_sender})`;

    const msg = exp.message;
    if (exp.strategy === 'ET3') {
      $('exp-glasses').textContent = 'ET3 静默（不弹出）';
    } else if (!msg) {
      $('exp-glasses').textContent =
        exp.strategy === 'ET0'
          ? `出发后 ${exp.et0_delay_ms / 1000}s 自动弹出`
          : `待 B 点提交后 ${exp.et2_delay_ms / 1000}s 触发`;
    } else if (msg.showing) {
      $('exp-glasses').textContent = msg.drawn ? '显示中（等待 Y 键关闭）' : '已发送，等待绘制…';
    } else if (msg.dismissed) {
      $('exp-glasses').textContent = '已按 Y 键关闭';
    } else if (msg.hidden) {
      $('exp-glasses').textContent = `已隐藏（${msg.hide_reason || 'timeout'}）`;
    } else {
      $('exp-glasses').textContent = msg.error ? `异常：${msg.error}` : msg.delivery_status;
    }

    // 阶段区显隐
    $('exp-stage1-box').classList.toggle('hidden', p.phase !== 'WALK_STAGE1');
    $('exp-exhibit-box').classList.toggle('hidden', p.phase !== 'EXHIBIT_OPEN');
    $('exp-stage2-box').classList.toggle('hidden', p.phase !== 'WALK_STAGE2');
    $('btn-arrival-end').classList.toggle('hidden', p.phase !== 'WALK_STAGE2');

    // Stage 1 自动计时状态（ET0 自动弹出 / ET2&ET3 自动记录虚拟到达）
    if (p.phase === 'WALK_STAGE1') {
      const hasPendingEt0 = Boolean(exp.pending_et0);
      $('exp-et0-countdown').classList.toggle('hidden', !hasPendingEt0);
      $('exp-et0-cancelled-box').classList.toggle('hidden', !(exp.strategy === 'ET0' && exp.et0_cancelled && !msg));
      if (hasPendingEt0) {
        $('exp-et0-label').textContent =
          exp.strategy === 'ET0' ? 'ET0 出发后自动弹出倒计时' : '第一阶段虚拟到达自动计时（本轮此处不弹）';
        $('exp-et0-sec').textContent = `${(exp.pending_et0.remaining_ms / 1000).toFixed(1)} s`;
        $('btn-cancel-et0').classList.toggle('hidden', exp.strategy !== 'ET0');
      }
      const s1Status = $('exp-s1-status');
      if (exp.stage1_crossing_marked) {
        s1Status.className = `banner ${exp.strategy === 'ET0' && msg?.showing ? 'accent' : 'ok'}`;
        s1Status.textContent =
          exp.strategy === 'ET0'
            ? msg?.showing
              ? 'ET0 通知已自动弹出（被试可按 Y 键关闭，请继续跟随前往 B 点）'
              : msg?.dismissed
                ? 'ET0 通知已由被试按 Y 键关闭，请继续前往 B 点展台。'
                : 'ET0 通知已自动触发，请继续跟随前往 B 点展台。'
            : exp.strategy === 'ET2'
              ? '已自动记录虚拟到达时刻（此处不弹），等待被试在 B 点提交后 3 秒自动弹出。'
              : '已自动记录虚拟到达时刻（ET3 全程静默），请继续跟随前往 B 点展台。';
      } else if (hasPendingEt0) {
        s1Status.className = 'banner hidden';
      } else {
        s1Status.className = 'banner';
        s1Status.textContent = '请继续跟随被试前往 B 点电子展台。';
      }
    }

    // Stage 2 ET2 倒计时与状态
    if (p.phase === 'WALK_STAGE2') {
      const hasPending = Boolean(exp.pending_et2);
      $('exp-et2-countdown').classList.toggle('hidden', !hasPending);
      $('exp-et2-cancelled-box').classList.toggle('hidden', !(exp.strategy === 'ET2' && exp.et2_cancelled && !msg));
      if (hasPending) {
        $('exp-et2-sec').textContent = `${(exp.pending_et2.remaining_ms / 1000).toFixed(1)} s`;
      }
      const s2Msg = $('exp-s2-msg-status');
      if (exp.strategy === 'ET2' && msg) {
        s2Msg.className = `banner ${msg.showing ? 'accent' : msg.dismissed || msg.hidden ? 'ok' : 'warn'}`;
        s2Msg.textContent = msg.showing
          ? 'ET2 通知正在眼镜上显示中（被试可随时按 Y 键关闭）'
          : msg.dismissed
            ? 'ET2 通知已由被试按 Y 键关闭'
            : msg.hidden
              ? `ET2 通知已自动结束（${msg.hide_reason || 'timeout'}）`
              : `ET2 通知状态：${msg.delivery_status}${msg.error ? ` (${msg.error})` : ''}`;
      } else {
        s2Msg.className = 'banner hidden';
      }
    }

    // 行为标记计数
    const markers = exp.behavior_markers || [];
    $('btn-bm-slowdown').textContent = `明显减速 (${markers.filter((m) => m.kind === 'slowdown').length})`;
    $('btn-bm-stop').textContent = `停步阅读 (${markers.filter((m) => m.kind === 'stop').length})`;
    $('btn-bm-drift').textContent = `步态偏航 (${markers.filter((m) => m.kind === 'drift').length})`;
  }

  function renderParticipant(view) {
    const p = view.participant;
    if (p.phase === 'INTRO') {
      showOnly('m-intro');
      $('intro-subtitle').textContent = p.role_card.subtitle;
      $('intro-title').textContent = p.role_card.title;
      $('intro-summary').textContent = p.role_card.summary;
      const ul = $('intro-rules');
      ul.textContent = '';
      for (const r of p.role_card.rules) {
        const li = document.createElement('li');
        li.textContent = r;
        ul.appendChild(li);
      }
      return;
    }

    if (p.phase === 'TRIAL_CONTEXT' && p.current_trial) {
      showOnly('m-context');
      const tr = p.current_trial;
      const ctxKey = `${p.session_id}:${tr.trial_index}`;
      if (lastContextKey !== ctxKey) {
        lastContextKey = ctxKey;
        contextReadyAt = Date.now() + (p.context_min_read_ms || 1200);
      }
      $('ctx-trial-pill').textContent = tr.is_practice ? '热身练习' : `第 ${tr.trial_index} / 9 轮`;
      $('ctx-direction-title').textContent = `请从 ${tr.start_point} 点出发 → 经 B 点展台 → 前往 ${tr.end_point} 点`;
      $('ctx-text').textContent = tr.context;
      $('ctx-feature').textContent = tr.search_card.feature_label;
      $('ctx-number').textContent = `No. ${tr.search_card.collection_number}`;

      const warnEl = $('ctx-device-warn');
      if (view.glasses_mode === 'device' && view.device_problem) {
        warnEl.textContent = `设备尚未就绪（防漏弹拦截）：${view.device_problem}，请主试在电脑中控台处理后再出发。`;
        warnEl.classList.remove('hidden');
      } else {
        warnEl.classList.add('hidden');
      }
      updateDepartButton();
      return;
    }

    if (p.phase === 'EVAL_PART1' && p.eval_part1_schema && p.current_trial) {
      showOnly('m-eval1');
      const tr = p.current_trial;
      const schema = p.eval_part1_schema;
      $('eval1-trial-pill').textContent = tr.is_practice ? '练习评价' : `第 ${tr.trial_index} / 9 轮`;

      const waitingCard = Boolean(p.active_card_showing);
      $('eval1-card-wait').classList.toggle('hidden', !waitingCard);
      $('eval1-form').classList.toggle('hidden', waitingCard);

      const e1Key = `${p.session_id}:${tr.trial_index}`;
      if (lastEval1Key !== e1Key) {
        lastEval1Key = e1Key;
        eval1 = { q1: null, q2: null, q2_1: null };
        renderEval1Options(schema);
      }
      return;
    }

    if (p.phase === 'EVAL_PART2' && p.eval_part2_schema && p.current_trial) {
      showOnly('m-eval2');
      const tr = p.current_trial;
      const schema = p.eval_part2_schema;
      const e2Key = `${p.session_id}:${tr.trial_index}`;
      if (lastEval2Key !== e2Key) {
        lastEval2Key = e2Key;
        eval2 = { q3: null, q4: null };
        $('reveal-img').src = schema.reveal.card_url;
        $('reveal-text').textContent = `${schema.reveal.app}｜${schema.reveal.sender}：${schema.reveal.body}`;
        $('reveal-strategy').textContent = `本次实际处理方式：${schema.reveal.strategy_label} — ${schema.reveal.strategy_description}`;
        $('btn-submit-eval2').textContent =
          tr.trial_index >= 9 ? '提交并进入总体负荷量表' : tr.is_practice ? '提交练习并进入正式第 1 轮' : '提交并进入下一轮';
        renderEval2Options(schema);
      }
      return;
    }

    if (p.phase === 'NASA_TLX' && p.nasa_tlx_schema) {
      showOnly('m-tlx');
      $('tlx-title').textContent = p.nasa_tlx_schema.title;
      if (!tlxRendered) {
        tlxRendered = true;
        tlxScores = {};
        renderTlxItems(p.nasa_tlx_schema.items);
      }
      return;
    }

    if (p.phase === 'COMPLETED') {
      showOnly('m-done');
    }
  }

  function renderEval1Options(schema) {
    $('q1-title').textContent = `Q1. ${schema.q1.question}`;
    buildOptionList(
      $('q1-options'),
      schema.q1.options.map((o) => ({ val: o.value, label: o.label })),
      eval1.q1,
      (v) => {
        eval1.q1 = v;
        renderEval1Options(schema);
      },
    );

    $('q2-title').textContent = `Q2. ${schema.q2.question}`;
    buildOptionList(
      $('q2-options'),
      schema.q2.options.map((o, idx) => ({ val: o.code, label: o.label, tag: String(idx + 1) })),
      eval1.q2,
      (v) => {
        eval1.q2 = v;
        if (v !== 'seen_clear' && v !== 'seen_unclear') eval1.q2_1 = null;
        renderEval1Options(schema);
      },
      (it) => it.tag,
    );

    $('q2-1-title').textContent = `Q2-1. ${schema.q2_1.question}`;
    buildOptionList(
      $('q2-1-options'),
      schema.q2_1.options.map((o) => ({ val: o.key, label: o.text })),
      eval1.q2_1,
      (v) => {
        eval1.q2_1 = v;
        renderEval1Options(schema);
      },
    );
    updateEval1Button();
  }

  function renderEval2Options(schema) {
    $('q3-title').textContent = `Q3. ${schema.q3.question}`;
    buildOptionList(
      $('q3-options'),
      schema.q3.options.map((o) => ({ val: o.value, label: o.label })),
      eval2.q3,
      (v) => {
        eval2.q3 = v;
        renderEval2Options(schema);
      },
    );

    $('q4-title').textContent = `Q4. ${schema.q4.question}`;
    buildOptionList(
      $('q4-options'),
      schema.q4.options.map((o, idx) => ({ val: o.code, label: o.label, tag: String(idx + 1) })),
      eval2.q4,
      (v) => {
        eval2.q4 = v;
        renderEval2Options(schema);
      },
      (it) => it.tag,
    );
    updateEval2Button();
  }

  function renderTlxItems(items) {
    const wrap = $('tlx-items');
    wrap.textContent = '';
    for (const item of items) {
      const block = document.createElement('div');
      block.className = 'q-block';
      const title = document.createElement('p');
      title.className = 'q-title';
      title.textContent = item.label;
      const q = document.createElement('div');
      q.className = 'muted';
      q.textContent = item.question;
      const row = document.createElement('div');
      row.className = 'scale-row';

      for (const opt of item.options) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `scale-btn ${tlxScores[item.key] === opt.value ? 'selected' : ''}`;
        const strong = document.createElement('strong');
        strong.textContent = String(opt.value);
        const span = document.createElement('span');
        span.textContent = opt.label;
        btn.appendChild(strong);
        btn.appendChild(span);
        btn.addEventListener('click', () => {
          tlxScores[item.key] = opt.value;
          renderTlxItems(items);
        });
        row.appendChild(btn);
      }

      block.appendChild(title);
      block.appendChild(q);
      block.appendChild(row);
      wrap.appendChild(block);
    }
    updateTlxButton(items);
  }

  function updateDepartButton() {
    if (!state || !state.has_session || state.participant.phase !== 'TRIAL_CONTEXT') return;
    const btn = $('btn-depart');
    const remain = contextReadyAt - Date.now();
    const blockedByDevice = state.glasses_mode === 'device' && Boolean(state.device_problem);
    if (blockedByDevice) {
      btn.disabled = true;
      btn.textContent = '等待主控台就绪后出发';
    } else if (remain > 0) {
      btn.disabled = true;
      btn.textContent = `请先仔细记住特征与编号（${Math.ceil(remain / 1000)}s）`;
    } else {
      btn.disabled = false;
      btn.textContent = '已记住，开始出发（交回手机给主试）';
    }
  }

  function render(view) {
    state = view;
    renderTopBar(view);
    if (!view.has_session) {
      showOnly('m-empty');
      return;
    }
    if (view.ui_mode === 'experimenter' && view.experimenter) {
      renderExperimenter(view);
    } else {
      renderParticipant(view);
    }
  }

  // 操作事件绑定（全部采用防双击 + 瞬断幂等重试）
  $('btn-intro-start').addEventListener('click', async () => {
    void requestWakeLock();
    if (!state?.has_session) return;
    try {
      const next = await postAction(
        `/api/sessions/${encodeURIComponent(state.participant.session_id)}/intro-complete`,
        { event_id: `${state.participant.session_id}-intro`, client: clientTiming() },
        $('btn-intro-start'),
      );
      if (next) render(next);
    } catch (err) {
      showAlert(err.message);
    }
  });

  $('btn-depart').addEventListener('click', async () => {
    void requestWakeLock();
    if (!state?.has_session || !state.participant.current_trial) return;
    const sid = state.participant.session_id;
    const tIdx = state.participant.current_trial.trial_index;
    try {
      const next = await postAction(
        `/api/sessions/${encodeURIComponent(sid)}/depart`,
        { event_id: `${sid}-dep-${tIdx}`, trial_index: tIdx, client: clientTiming() },
        $('btn-depart'),
      );
      if (next) render(next);
    } catch (err) {
      showAlert(err.message, 'warn', 6000);
    }
  });

  $('btn-cancel-et0').addEventListener('click', async () => {
    if (!state?.has_session || !state.experimenter) return;
    const sid = state.participant.session_id;
    const tIdx = state.experimenter.trial_index;
    try {
      const next = await postAction(
        `/api/sessions/${encodeURIComponent(sid)}/et0-cancel`,
        { event_id: `${sid}-et0c-${tIdx}`, trial_index: tIdx, client: clientTiming() },
        $('btn-cancel-et0'),
      );
      if (next) render(next);
    } catch (err) {
      showAlert(err.message);
    }
  });

  $('btn-manual-et0').addEventListener('click', async () => {
    if (!state?.has_session || !state.experimenter) return;
    const sid = state.participant.session_id;
    const tIdx = state.experimenter.trial_index;
    try {
      const next = await postAction(
        `/api/sessions/${encodeURIComponent(sid)}/stage1-crossing`,
        { event_id: `${sid}-s1x-manual-${tIdx}`, trial_index: tIdx, client: clientTiming() },
        $('btn-manual-et0'),
      );
      if (next) render(next);
    } catch (err) {
      showAlert(err.message);
    }
  });

  $('btn-cancel-et2').addEventListener('click', async () => {
    if (!state?.has_session || !state.experimenter) return;
    const sid = state.participant.session_id;
    const tIdx = state.experimenter.trial_index;
    try {
      const next = await postAction(
        `/api/sessions/${encodeURIComponent(sid)}/et2-cancel`,
        { event_id: `${sid}-et2c-${tIdx}`, trial_index: tIdx, client: clientTiming() },
        $('btn-cancel-et2'),
      );
      if (next) render(next);
    } catch (err) {
      showAlert(err.message);
    }
  });

  $('btn-manual-et2').addEventListener('click', async () => {
    if (!state?.has_session || !state.experimenter) return;
    const sid = state.participant.session_id;
    const tIdx = state.experimenter.trial_index;
    try {
      const next = await postAction(
        `/api/sessions/${encodeURIComponent(sid)}/et2-trigger`,
        { event_id: `${sid}-et2m-${tIdx}`, trial_index: tIdx, client: clientTiming() },
        $('btn-manual-et2'),
      );
      if (next) render(next);
    } catch (err) {
      showAlert(err.message);
    }
  });

  document.querySelectorAll('.behavior-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!state?.has_session || !state.experimenter) return;
      const sid = state.participant.session_id;
      const tIdx = state.experimenter.trial_index;
      const marker = btn.getAttribute('data-marker');
      const evId = `${sid}-bm-${tIdx}-${marker}-${Date.now()}`;
      try {
        const next = await postAction(
          `/api/sessions/${encodeURIComponent(sid)}/behavior-marker`,
          { event_id: evId, trial_index: tIdx, marker, note: '', client: clientTiming() },
          btn,
        );
        if (next) render(next);
      } catch (err) {
        showAlert(err.message);
      }
    });
  });

  $('btn-arrival-end').addEventListener('click', async () => {
    if (!state?.has_session || !state.experimenter) return;
    const sid = state.participant.session_id;
    const tIdx = state.experimenter.trial_index;
    try {
      const next = await postAction(
        `/api/sessions/${encodeURIComponent(sid)}/arrival-end`,
        { event_id: `${sid}-arr-${tIdx}`, trial_index: tIdx, client: clientTiming() },
        $('btn-arrival-end'),
      );
      if (next) render(next);
    } catch (err) {
      showAlert(err.message);
    }
  });

  $('btn-eval1-recheck').addEventListener('click', async () => {
    try {
      await api('/api/device/probe', { method: 'POST', body: '{}' });
      const qs = pinnedSession ? `?session=${encodeURIComponent(pinnedSession)}` : '';
      const view = await api(`/api/mobile/current${qs}`);
      render(view);
    } catch {
      // ignore
    }
  });

  $('btn-submit-eval1').addEventListener('click', async () => {
    if (!state?.has_session || !state.participant.current_trial) return;
    const sid = state.participant.session_id;
    const tIdx = state.participant.current_trial.trial_index;
    try {
      const next = await postAction(
        `/api/sessions/${encodeURIComponent(sid)}/eval-part1`,
        {
          event_id: `${sid}-eval1-${tIdx}`,
          trial_index: tIdx,
          q1_interference: eval1.q1,
          q2_awareness: eval1.q2,
          q2_1_choice: eval1.q2_1,
          client: clientTiming(),
        },
        $('btn-submit-eval1'),
      );
      if (next) render(next);
    } catch (err) {
      showAlert(err.message);
    }
  });

  $('btn-submit-eval2').addEventListener('click', async () => {
    if (!state?.has_session || !state.participant.current_trial) return;
    const sid = state.participant.session_id;
    const tIdx = state.participant.current_trial.trial_index;
    try {
      const next = await postAction(
        `/api/sessions/${encodeURIComponent(sid)}/eval-part2`,
        {
          event_id: `${sid}-eval2-${tIdx}`,
          trial_index: tIdx,
          q3_acceptability: eval2.q3,
          q4_preferred_strategy: eval2.q4,
          client: clientTiming(),
        },
        $('btn-submit-eval2'),
      );
      if (next) render(next);
    } catch (err) {
      showAlert(err.message);
    }
  });

  $('btn-submit-tlx').addEventListener('click', async () => {
    if (!state?.has_session) return;
    const sid = state.participant.session_id;
    try {
      const next = await postAction(
        `/api/sessions/${encodeURIComponent(sid)}/nasa-tlx`,
        {
          event_id: `${sid}-tlx`,
          scores: tlxScores,
          client: clientTiming(),
        },
        $('btn-submit-tlx'),
      );
      if (next) render(next);
    } catch (err) {
      showAlert(err.message);
    }
  });

  // 备用监听：若小键盘临时配对到手机端，同样仅允许 Y 关闭、N 严格拦截（兼容中文输入法）
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const isY = e.code === 'KeyY' || e.key === 'y' || e.key === 'Y' || e.keyCode === 89;
      const isN = e.code === 'KeyN' || e.key === 'n' || e.key === 'N' || e.keyCode === 78;
      if (isY) {
        e.preventDefault();
        void api('/api/active/dismiss', {
          method: 'POST',
          body: JSON.stringify({ key: 'Y', client: clientTiming() }),
        }).catch(() => {});
      } else if (isN) {
        e.preventDefault();
        void api('/api/active/key-n-ignored', {
          method: 'POST',
          body: JSON.stringify({ client: clientTiming() }),
        }).catch(() => {});
      }
    },
    true,
  );

  document.addEventListener('pointerdown', () => {
    void requestWakeLock();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void requestWakeLock();
  });

  // 本地平滑刷新倒计时与阅读防误触倒计时
  setInterval(() => {
    updateDepartButton();
    if (state?.experimenter?.pending_et0) {
      const rem0 = Math.max(0, state.experimenter.pending_et0.fire_at_wall_ms - Date.now());
      $('exp-et0-sec').textContent = `${(rem0 / 1000).toFixed(1)} s`;
    }
    if (state?.experimenter?.pending_et2) {
      const rem2 = Math.max(0, state.experimenter.pending_et2.fire_at_wall_ms - Date.now());
      $('exp-et2-sec').textContent = `${(rem2 / 1000).toFixed(1)} s`;
    }
  }, 120);

  async function sendHeartbeat() {
    try {
      await api('/api/clients/heartbeat', {
        method: 'POST',
        body: JSON.stringify({
          role: 'mobile',
          page_id: PAGE_ID,
          view_mode: state?.ui_mode || 'participant',
        }),
      });
    } catch {
      // ignore
    }
  }

  async function pollLoop() {
    try {
      const qs = pinnedSession ? `?session=${encodeURIComponent(pinnedSession)}` : '';
      const view = await api(`/api/mobile/current${qs}`);
      pollFailStreak = 0;
      $('mobile-conn-warn').classList.add('hidden');
      render(view);
    } catch {
      pollFailStreak += 1;
      if (pollFailStreak >= 3) {
        $('mobile-conn-warn').classList.remove('hidden');
      }
    }
    const fast = state?.ui_mode === 'experimenter' || Boolean(state?.participant?.active_card_showing);
    setTimeout(pollLoop, fast ? 400 : 1200);
  }

  void requestWakeLock();
  void sendHeartbeat();
  setInterval(sendHeartbeat, 2000);
  void pollLoop();
})();
