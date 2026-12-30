(() => {
  'use strict';

  const PAGE_ID = `mob-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const $ = (id) => document.getElementById(id);

  let latestView = null;
  let renderedEval1Key = null;
  let renderedEval2Key = null;
  let renderedTlxKey = null;
  let renderedIntroKey = null;

  let q1Val = null;
  let q2Code = null;
  let q21Key = null;
  let q3Val = null;
  let q4Code = null;
  let tlxScores = {};

  // MH 起点限时展示本地高频倒计时（仅用于平滑展示与到期瞬间本地遮罩，权威判定在服务端）
  let revealKey = null;
  let revealDeadlinePerf = null;
  let revealTotalMs = 4500;
  let localRevealExpiredKey = null;

  // 行走期 ET0 / ET2 本地倒计时显示锚点
  let localEt0Deadline = null;
  let localEt2Deadline = null;

  let actionBusy = false;
  let pollPending = false;
  let actionVersion = 0;
  let wakeLock = null;
  let pollFailCount = 0;

  function clientTiming() {
    return { page_id: PAGE_ID, mono_ms: Math.round(performance.now()), wall_ms: Date.now() };
  }

  function showAlert(msg) {
    const el = $('mobile-alert');
    if (!msg) {
      el.classList.add('hidden');
      el.textContent = '';
      return;
    }
    el.classList.remove('hidden');
    el.textContent = msg;
  }

  function showOnlyScreen(activeId) {
    const ids = ['m-empty', 'm-intro', 'm-context', 'm-experimenter', 'm-eval1', 'm-eval2', 'm-tlx', 'm-done'];
    for (const id of ids) {
      $(id).classList.toggle('hidden', id !== activeId);
    }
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
      // 忽略浏览器不支持
    }
  }

  async function postAction(url, body, retries = 1) {
    if (actionBusy) return null;
    actionBusy = true;
    actionVersion++;
    showAlert('');
    let lastErr = null;
    try {
      for (let i = 0; i <= retries; i += 1) {
        try {
          const res = await fetch(url, {
            method: 'POST',
            signal: AbortSignal.timeout(5000),
            cache: 'no-store',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...body, client: clientTiming() }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            throw new Error(data.error || `操作失败 (${res.status})`);
          }
          pollFailCount = 0;
          $('mobile-conn-warn').classList.add('hidden');
          actionBusy = false;
          renderView(data);
          return data;
        } catch (err) {
          lastErr = err;
          // 业务校验错误（非网络断开）不重试
          const isNetErr = err instanceof TypeError;
          if (!isNetErr || i >= retries) break;
          await new Promise((r) => setTimeout(r, 400));
        }
      }
      if (lastErr) showAlert(lastErr.message);
      return null;
    } finally {
      actionBusy = false;
    }
  }

  function makeChip(className, text) {
    const s = document.createElement('span');
    s.className = className;
    s.textContent = text;
    return s;
  }

  function renderTopbar(view) {
    const brand = $('mobile-brand');
    const meta = $('mobile-top-meta');
    const prog = $('mobile-progress');
    meta.replaceChildren();

    if (!view || !view.has_session) {
      brand.textContent = 'A5 统一动态实验';
      prog.value = 0;
      meta.append(makeChip('chip', '等待会话'));
      return;
    }

    const p = view.participant;
    const isMh = p.load_condition === 'MH';
    brand.textContent = isMh ? '展馆调研寻访（MH）' : '美术馆观展寻访（ML）';

    const doneFormal = p.progress?.formal_completed || 0;
    const totalFormal = p.progress?.formal_total || 9;
    const pct = p.phase === 'COMPLETED' ? 100 : Math.min(98, Math.round((doneFormal / Math.max(1, totalFormal)) * 100));
    prog.value = pct;

    meta.append(
      makeChip(isMh ? 'chip warn' : 'chip accent', p.load_condition),
      makeChip('chip mono', p.participant_id),
      makeChip('chip mono', `${doneFormal}/${totalFormal}`),
    );
    if (view.ui_mode === 'experimenter') {
      meta.append(makeChip('chip slate', '主试视图'));
    }
  }

  function renderIntro(p) {
    const key = `${p.session_id}:INTRO`;
    if (key !== renderedIntroKey) {
      renderedIntroKey = key;
      const rc = p.role_card || {};
      $('intro-subtitle').textContent = rc.subtitle || '';
      $('intro-title').textContent = rc.title || '实验说明';
      $('intro-summary').textContent = rc.summary || '';
      const ul = $('intro-rules');
      ul.replaceChildren();
      for (const line of rc.rules || []) {
        const li = document.createElement('li');
        li.textContent = line;
        ul.append(li);
      }
    }
    showOnlyScreen('m-intro');
  }

  function renderContext(view) {
    const p = view.participant;
    const ct = p.current_trial;
    if (!ct) return;
    const sc = ct.search_card;

    $('ctx-kicker').textContent = ct.is_practice ? '练习轮 · 生活情境' : `正式第 ${ct.trial_index} / 9 轮 · 生活情境`;
    $('ctx-direction-title').textContent = `行走路线：${ct.direction_label}`;
    $('ctx-trial-pill').textContent = ct.is_practice ? '练习轮' : `正式 ${ct.trial_index}/9`;
    $('ctx-text').textContent = ct.context || '';

    const warnEl = $('ctx-device-warn');
    if (view.device_problem) {
      warnEl.classList.remove('hidden');
      warnEl.textContent = `设备提醒：${view.device_problem}`;
    } else {
      warnEl.classList.add('hidden');
      warnEl.textContent = '';
    }

    const departBtn = $('btn-depart');

    if (sc.start_reveal_limit_ms === null) {
      // ML 模式：2 位编号常亮展示
      $('ctx-search-kicker').textContent = '本轮展品寻访卡（请记住 1 项画作特征与 2 位藏品编号）';
      $('ctx-ml-pair').classList.remove('hidden');
      $('ctx-mh-block').classList.add('hidden');
      $('ctx-feature-ml').textContent = sc.feature_label;
      $('ctx-number-ml').textContent = sc.shown_code || '--';
      departBtn.disabled = actionBusy;
      departBtn.textContent = '已记住，开始出发（交回手机）';
      revealKey = null;
      revealDeadlinePerf = null;
    } else {
      // MH 模式：先看特征，再点击限时展示 5 位编号（服务端权威计时）
      const tKey = `${p.session_id}:${ct.trial_index}`;
      const limitSec = (sc.start_reveal_limit_ms / 1000).toFixed(1).replace(/\.0$/, '');
      const ruleText = sc.number_rule_mode === 'backward' ? '到 B 点请倒序输入（从最后一位往前输）' : '到 B 点请顺序输入';

      $('ctx-search-kicker').textContent = '本轮展品寻访卡（先看特征，再点击限时记忆 5 位编号）';
      $('ctx-ml-pair').classList.add('hidden');
      $('ctx-mh-block').classList.remove('hidden');
      $('ctx-feature-mh').textContent = sc.feature_label;
      $('mh-reveal-rule-label').textContent = `5 位藏品编号（限时 ${limitSec} 秒 · ${ruleText}）`;

      const panel = $('mh-reveal-panel');
      const digitsEl = $('mh-reveal-digits');
      const progEl = $('mh-reveal-progress');
      const chipEl = $('mh-reveal-timer-chip');
      const revBtn = $('btn-reveal-code');
      const hintEl = $('mh-reveal-hint');

      const effectiveState =
        sc.code_reveal_state === 'REVEALING' && localRevealExpiredKey === tKey ? 'HIDDEN' : sc.code_reveal_state;

      if (effectiveState === 'LOCKED') {
        revealKey = null;
        revealDeadlinePerf = null;
        localRevealExpiredKey = null;
        panel.className = 'code-reveal-panel';
        digitsEl.className = 'reveal-digits-display masked';
        digitsEl.textContent = '• • • • •';
        progEl.classList.add('hidden');
        chipEl.className = 'chip mono';
        chipEl.textContent = '待查看';
        revBtn.classList.remove('hidden');
        revBtn.disabled = actionBusy;
        revBtn.textContent = `点击查看 5 位编号（限时 ${limitSec} 秒）`;
        hintEl.textContent = '请先读完上方生活情境与画作特征，准备好后再点击查看编号（仅可查看一次）。';
        departBtn.disabled = true;
        departBtn.textContent = '请先点击上方查看 5 位编号';
      } else if (effectiveState === 'REVEALING' && sc.shown_code) {
        revealTotalMs = sc.start_reveal_limit_ms;
        if (revealKey !== tKey || revealDeadlinePerf === null) {
          revealKey = tKey;
          revealDeadlinePerf = performance.now() + Math.max(0, Number(sc.reveal_remaining_ms ?? sc.start_reveal_limit_ms));
        } else if (typeof sc.reveal_remaining_ms === 'number') {
          // 以服务端剩余时间为准校准防漂移（只缩不延）
          const serverDeadline = performance.now() + Math.max(0, sc.reveal_remaining_ms);
          if (serverDeadline < revealDeadlinePerf) revealDeadlinePerf = serverDeadline;
        }
        panel.className = 'code-reveal-panel revealing';
        digitsEl.className = 'reveal-digits-display';
        digitsEl.textContent = String(sc.shown_code).split('').join(' ');
        progEl.classList.remove('hidden');
        revBtn.classList.add('hidden');
        hintEl.textContent = `正在限时展示 5 位编号，${ruleText}；时间到后将自动隐藏并提示起步。`;
        departBtn.disabled = true;
        departBtn.textContent = '编号隐藏后即可出发';
        updateRevealTickerVisuals();
      } else {
        // HIDDEN
        revealKey = null;
        revealDeadlinePerf = null;
        panel.className = 'code-reveal-panel hidden-done';
        digitsEl.className = 'reveal-digits-display masked';
        digitsEl.textContent = '• • • • •';
        progEl.classList.add('hidden');
        chipEl.className = 'chip ok';
        chipEl.textContent = '已隐藏';
        revBtn.classList.add('hidden');
        hintEl.textContent = `编号已隐藏（${ruleText}），请立刻起步走向 B 点展台，并将手机交回主试。`;
        departBtn.disabled = actionBusy;
        departBtn.textContent = '编号已隐藏，开始出发（交回手机）';
      }
    }

    showOnlyScreen('m-context');
  }

  function updateRevealTickerVisuals() {
    if (!revealKey || revealDeadlinePerf === null) return;
    if (!latestView?.has_session || latestView.participant?.phase !== 'TRIAL_CONTEXT') return;
    const rem = Math.max(0, revealDeadlinePerf - performance.now());
    const chipEl = $('mh-reveal-timer-chip');
    const progEl = $('mh-reveal-progress');
    if (rem <= 0) {
      // 到期瞬间立即在本地抹除数字并切换隐藏态，绝不等待下一次轮询
      localRevealExpiredKey = revealKey;
      revealKey = null;
      revealDeadlinePerf = null;
      $('mh-reveal-panel').className = 'code-reveal-panel hidden-done';
      $('mh-reveal-digits').className = 'reveal-digits-display masked';
      $('mh-reveal-digits').textContent = '• • • • •';
      progEl.classList.add('hidden');
      chipEl.className = 'chip ok';
      chipEl.textContent = '已隐藏';
      $('btn-reveal-code').classList.add('hidden');
      $('mh-reveal-hint').textContent = '编号已隐藏，请立刻起步走向 B 点展台，并将手机交回主试。';
      $('btn-depart').disabled = actionBusy;
      $('btn-depart').textContent = '编号已隐藏，开始出发（交回手机）';
      poll();
      return;
    }
    chipEl.className = 'chip accent mono';
    chipEl.textContent = `剩余 ${(rem / 1000).toFixed(1)} s`;
    progEl.value = Math.max(0, Math.min(1000, Math.round((rem / Math.max(1, revealTotalMs)) * 1000)));
  }

  function renderExperimenter(view) {
    const p = view.participant;
    const exp = view.experimenter;
    if (!exp) return;

    const phaseMap = {
      WALK_STAGE1: '第一阶段：去程记忆行走',
      EXHIBIT_OPEN: 'B 点展台：选画 + 输码',
      WALK_STAGE2: '第二阶段：完成后平稳直行',
    };
    $('exp-title').textContent = `${exp.is_practice ? '练习轮' : `正式第 ${exp.trial_index} / 9 轮`} · ${exp.load_condition}`;
    $('exp-phase-pill').textContent = phaseMap[p.phase] || p.phase;
    $('exp-route').textContent = `${exp.load_condition} · ${exp.direction_label} · ${exp.exhibit_id}`;
    $('exp-cond').textContent = `${exp.condition_code} (${exp.strategy_label})`;
    $('exp-stim').textContent = `${exp.stimulus_id} · ${exp.stimulus_app_sender}`;

    const m = exp.message;
    if (exp.strategy === 'ET3') {
      $('exp-glasses').textContent = 'ET3 不主动弹出';
    } else if (!m) {
      $('exp-glasses').textContent = '待触发';
    } else {
      const stateBits = [m.delivery_status];
      if (m.drawn) stateBits.push('已绘制');
      if (m.showing) stateBits.push('显示中');
      else if (m.hide_reason) stateBits.push(m.hide_reason);
      $('exp-glasses').textContent = stateBits.join(' · ');
    }

    // 三个阶段区块显示
    $('exp-stage1-box').classList.toggle('hidden', p.phase !== 'WALK_STAGE1');
    $('exp-exhibit-box').classList.toggle('hidden', p.phase !== 'EXHIBIT_OPEN');
    $('exp-stage2-box').classList.toggle('hidden', p.phase !== 'WALK_STAGE2');
    $('btn-arrival-end').classList.toggle('hidden', p.phase !== 'WALK_STAGE2');

    // ET0 倒计时与状态
    if (p.phase === 'WALK_STAGE1') {
      if (exp.pending_et0) {
        localEt0Deadline = performance.now() + Math.max(0, exp.pending_et0.remaining_ms);
        $('exp-et0-countdown').classList.remove('hidden');
        $('exp-et0-cancelled-box').classList.add('hidden');
        $('exp-et0-sec').textContent = `${(exp.pending_et0.remaining_ms / 1000).toFixed(1)} s`;
      } else {
        localEt0Deadline = null;
        $('exp-et0-countdown').classList.add('hidden');
        $('exp-et0-cancelled-box').classList.toggle('hidden', !(exp.et0_cancelled && exp.strategy === 'ET0' && !m));
      }

      const s1 = $('exp-s1-status');
      if (exp.strategy === 'ET0') {
        s1.textContent = m
          ? `ET0 即时通知已触发（${m.delivery_status}${m.drawn ? ' · 眼镜已绘制' : ''}${m.showing ? ' · 显示中' : ''}）。`
          : exp.pending_et0
            ? '出发后已进入 ET0 全自动触发倒计时，主试无需手动操作。'
            : 'ET0 自动触发已取消，如需补发请点击上方「手动补发 ET0」。';
      } else if (exp.strategy === 'ET2') {
        s1.textContent = '本轮为 ET2（延迟至节点介入），去程不弹通知；被试在 B 点提交后将自动延时弹出。';
      } else {
        s1.textContent = '本轮为 ET3（不主动弹出），全程不弹通知。';
      }
    } else {
      localEt0Deadline = null;
    }

    // ET2 倒计时与状态
    if (p.phase === 'WALK_STAGE2') {
      if (exp.pending_et2) {
        localEt2Deadline = performance.now() + Math.max(0, exp.pending_et2.remaining_ms);
        $('exp-et2-countdown').classList.remove('hidden');
        $('exp-et2-cancelled-box').classList.add('hidden');
        $('exp-et2-sec').textContent = `${(exp.pending_et2.remaining_ms / 1000).toFixed(1)} s`;
      } else {
        localEt2Deadline = null;
        $('exp-et2-countdown').classList.add('hidden');
        $('exp-et2-cancelled-box').classList.toggle('hidden', !(exp.et2_cancelled && exp.strategy === 'ET2' && !m));
      }

      const s2 = $('exp-s2-msg-status');
      s2.classList.remove('hidden');
      if (exp.strategy === 'ET2') {
        s2.textContent = m
          ? `ET2 节点通知已触发（${m.delivery_status}${m.drawn ? ' · 眼镜已绘制' : ''}${m.showing ? ' · 显示中' : ''}）。`
          : exp.pending_et2
            ? 'B 点已提交，正在自动延时触发 ET2 通知…'
            : 'ET2 自动触发已取消，可直接跟随至终点或点击上方手动补发。';
      } else if (exp.strategy === 'ET0') {
        s2.textContent = '本轮为 ET0（已于去程处理），请自然跟随被试走到终点评价台。';
      } else {
        s2.textContent = '本轮为 ET3（不主动弹出），请自然跟随被试走到终点评价台。';
      }
    } else {
      localEt2Deadline = null;
    }

    // 行为标记计数
    const counts = { slowdown: 0, stop: 0, drift: 0 };
    for (const bm of exp.behavior_markers || []) {
      if (counts[bm.kind] !== undefined) counts[bm.kind] += 1;
    }
    $('btn-bm-slowdown').textContent = `明显减速 (${counts.slowdown})`;
    $('btn-bm-stop').textContent = `停步阅读 (${counts.stop})`;
    $('btn-bm-drift').textContent = `步态偏航 (${counts.drift})`;

    showOnlyScreen('m-experimenter');
  }

  function updateWalkCountdowns() {
    if (localEt0Deadline !== null) {
      const rem = Math.max(0, localEt0Deadline - performance.now());
      $('exp-et0-sec').textContent = `${(rem / 1000).toFixed(1)} s`;
    }
    if (localEt2Deadline !== null) {
      const rem = Math.max(0, localEt2Deadline - performance.now());
      $('exp-et2-sec').textContent = `${(rem / 1000).toFixed(1)} s`;
    }
  }

  function buildOptionButton(tag, label, isSelected, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = isSelected ? 'option-btn selected' : 'option-btn';
    const tagEl = document.createElement('span');
    tagEl.className = 'option-tag';
    tagEl.textContent = tag;
    const textEl = document.createElement('span');
    textEl.textContent = label;
    btn.append(tagEl, textEl);
    btn.addEventListener('click', onClick);
    return btn;
  }

  function updateEval1SubmitState() {
    const aware = q2Code === 'seen_clear' || q2Code === 'seen_unclear';
    $('q2-1-block').classList.toggle('hidden', !aware);
    const ready = q1Val !== null && q2Code !== null && (!aware || q21Key !== null);
    $('btn-submit-eval1').disabled = !ready || actionBusy;
  }

  function renderEval1(view) {
    const p = view.participant;
    const ct = p.current_trial;
    const sch = p.eval_part1_schema;
    if (!ct || !sch) return;

    $('eval1-trial-pill').textContent = ct.is_practice ? '练习轮' : `正式 ${ct.trial_index}/9`;
    const showing = Boolean(p.active_card_showing);
    $('eval1-card-wait').classList.toggle('hidden', !showing);
    $('eval1-form').classList.toggle('hidden', showing);

    const key = `${p.session_id}:E1:${ct.trial_index}`;
    if (key !== renderedEval1Key) {
      renderedEval1Key = key;
      q1Val = null;
      q2Code = null;
      q21Key = null;

      $('q1-title').textContent = `Q1. ${sch.q1.question}`;
      const q1Box = $('q1-options');
      q1Box.replaceChildren();
      for (const opt of sch.q1.options) {
        q1Box.append(
          buildOptionButton(String(opt.value), opt.label, false, () => {
            q1Val = opt.value;
            q1Box.querySelectorAll('.option-btn').forEach((b, idx) => {
              b.classList.toggle('selected', sch.q1.options[idx].value === q1Val);
            });
            updateEval1SubmitState();
          }),
        );
      }

      $('q2-title').textContent = `Q2. ${sch.q2.question}`;
      const q2Box = $('q2-options');
      q2Box.replaceChildren();
      sch.q2.options.forEach((opt, idx) => {
        const tag = String.fromCharCode(65 + idx);
        q2Box.append(
          buildOptionButton(tag, opt.label, false, () => {
            q2Code = opt.code;
            if (q2Code !== 'seen_clear' && q2Code !== 'seen_unclear') {
              q21Key = null;
              $('q2-1-options').querySelectorAll('.option-btn').forEach((b) => b.classList.remove('selected'));
            }
            q2Box.querySelectorAll('.option-btn').forEach((b, i2) => {
              b.classList.toggle('selected', sch.q2.options[i2].code === q2Code);
            });
            updateEval1SubmitState();
          }),
        );
      });

      $('q2-1-title').textContent = `Q2-1. ${sch.q2_1.question}`;
      const q21Box = $('q2-1-options');
      q21Box.replaceChildren();
      for (const opt of sch.q2_1.options) {
        q21Box.append(
          buildOptionButton(opt.key, opt.text, false, () => {
            q21Key = opt.key;
            q21Box.querySelectorAll('.option-btn').forEach((b, i2) => {
              b.classList.toggle('selected', sch.q2_1.options[i2].key === q21Key);
            });
            updateEval1SubmitState();
          }),
        );
      }
      updateEval1SubmitState();
    }

    showOnlyScreen('m-eval1');
  }

  function updateEval2SubmitState() {
    $('btn-submit-eval2').disabled = !(q3Val !== null && q4Code !== null) || actionBusy;
  }

  function renderEval2(view) {
    const p = view.participant;
    const ct = p.current_trial;
    const sch = p.eval_part2_schema;
    if (!ct || !sch) return;

    const key = `${p.session_id}:E2:${ct.trial_index}`;
    if (key !== renderedEval2Key) {
      renderedEval2Key = key;
      q3Val = null;
      q4Code = null;

      $('reveal-img').src = sch.reveal.card_url || '';
      $('reveal-text').textContent = `${sch.reveal.app}｜${sch.reveal.sender}：${sch.reveal.body}`;
      $('reveal-strategy').textContent = `本轮处理方式：${sch.reveal.strategy_label} — ${sch.reveal.strategy_description}`;

      $('q3-title').textContent = `Q3. ${sch.q3.question}`;
      const q3Box = $('q3-options');
      q3Box.replaceChildren();
      for (const opt of sch.q3.options) {
        q3Box.append(
          buildOptionButton(String(opt.value), opt.label, false, () => {
            q3Val = opt.value;
            q3Box.querySelectorAll('.option-btn').forEach((b, i2) => {
              b.classList.toggle('selected', sch.q3.options[i2].value === q3Val);
            });
            updateEval2SubmitState();
          }),
        );
      }

      $('q4-title').textContent = `Q4. ${sch.q4.question}`;
      const q4Box = $('q4-options');
      q4Box.replaceChildren();
      sch.q4.options.forEach((opt, idx) => {
        q4Box.append(
          buildOptionButton(String.fromCharCode(65 + idx), opt.label, false, () => {
            q4Code = opt.code;
            q4Box.querySelectorAll('.option-btn').forEach((b, i2) => {
              b.classList.toggle('selected', sch.q4.options[i2].code === q4Code);
            });
            updateEval2SubmitState();
          }),
        );
      });

      $('btn-submit-eval2').textContent =
        ct.trial_index >= (p.progress?.total_trials || 10) - 1 ? '提交并进入最后的主观负荷量表' : '提交并进入下一轮';
      updateEval2SubmitState();
    }

    showOnlyScreen('m-eval2');
  }

  function updateTlxSubmitState(items) {
    const allDone = items.every((it) => Number.isInteger(tlxScores[it.key]));
    $('btn-submit-tlx').disabled = !allDone || actionBusy;
  }

  function renderNasaTlx(view) {
    const p = view.participant;
    const sch = p.nasa_tlx_schema;
    if (!sch) return;

    const key = `${p.session_id}:TLX`;
    if (key !== renderedTlxKey) {
      renderedTlxKey = key;
      tlxScores = {};
      $('tlx-title').textContent = sch.title;
      $('tlx-subtitle').textContent =
        p.load_condition === 'MH'
          ? '请回顾刚才整组动态高负荷（MH · 5 位限时倒输）展馆调研寻访任务的整体感受，对以下 6 个维度分别评分。'
          : '请回顾刚才整组动态低负荷（ML · 2 位顺输）观展寻访任务的整体感受，对以下 6 个维度分别评分。';

      const container = $('tlx-items');
      container.replaceChildren();
      for (const item of sch.items) {
        const block = document.createElement('div');
        block.className = 'q-block';
        const title = document.createElement('p');
        title.className = 'q-title';
        title.textContent = item.label;
        const desc = document.createElement('div');
        desc.className = 'muted';
        desc.textContent = item.question;
        const row = document.createElement('div');
        row.className = 'scale-row';

        for (const opt of item.options) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'scale-btn';
          const strong = document.createElement('strong');
          strong.textContent = String(opt.value);
          const lbl = document.createElement('span');
          lbl.textContent = opt.label;
          btn.append(strong, lbl);
          btn.addEventListener('click', () => {
            tlxScores[item.key] = opt.value;
            row.querySelectorAll('.scale-btn').forEach((b, idx) => {
              b.classList.toggle('selected', item.options[idx].value === opt.value);
            });
            updateTlxSubmitState(sch.items);
          });
          row.append(btn);
        }

        block.append(title, desc, row);
        container.append(block);
      }
      updateTlxSubmitState(sch.items);
    }

    showOnlyScreen('m-tlx');
  }

  function renderView(view) {
    latestView = view;
    renderTopbar(view);

    if (!view || !view.has_session) {
      revealKey = null;
      revealDeadlinePerf = null;
      showOnlyScreen('m-empty');
      return;
    }

    const p = view.participant;
    if (view.ui_mode === 'experimenter') {
      revealKey = null;
      revealDeadlinePerf = null;
      renderExperimenter(view);
      return;
    }

    if (p.phase === 'INTRO') {
      renderIntro(p);
    } else if (p.phase === 'TRIAL_CONTEXT') {
      renderContext(view);
    } else if (p.phase === 'EVAL_PART1') {
      renderEval1(view);
    } else if (p.phase === 'EVAL_PART2') {
      renderEval2(view);
    } else if (p.phase === 'NASA_TLX') {
      renderNasaTlx(view);
    } else if (p.phase === 'COMPLETED') {
      const label = p.load_condition === 'MH' ? '动态高负荷（MH）' : '动态低负荷（ML）';
      $('done-banner').textContent = `本场${label}实验（${p.participant_id}）已全部完成，所有数据已安全保存，感谢您的参与！`;
      showOnlyScreen('m-done');
    }
  }

  async function poll() {
    if (actionBusy || pollPending) return;
    pollPending = true;
    const version = actionVersion;
    try {
      const qs = location.search ? location.search : '';
      const res = await fetch(`/api/mobile/current${qs}`, { cache: 'no-store', signal: AbortSignal.timeout(4000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const view = await res.json();
      if (version !== actionVersion) return;
      pollFailCount = 0;
      $('mobile-conn-warn').classList.add('hidden');
      renderView(view);
    } catch {
      if (version !== actionVersion) return;
      pollFailCount += 1;
      if (pollFailCount >= 2) {
        $('mobile-conn-warn').classList.remove('hidden');
      }
    } finally {
      pollPending = false;
    }
  }

  async function sendHeartbeat() {
    try {
      await fetch('/api/clients/heartbeat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role: 'mobile',
          page_id: PAGE_ID,
          view_mode: latestView?.ui_mode || 'idle',
          screen: latestView?.participant?.phase || 'EMPTY',
        }),
      });
    } catch {
      // 忽略单次心跳失败
    }
  }

  function bindEvents() {
    $('btn-intro-start').addEventListener('click', () => {
      if (!latestView?.has_session) return;
      const sid = latestView.participant.session_id;
      postAction(`/api/sessions/${encodeURIComponent(sid)}/intro-complete`, { event_id: `${sid}-intro` });
    });

    $('btn-reveal-code').addEventListener('click', () => {
      if (!latestView?.has_session) return;
      const p = latestView.participant;
      const ct = p.current_trial;
      if (!ct) return;
      postAction(`/api/sessions/${encodeURIComponent(p.session_id)}/reveal-code`, {
        event_id: `${p.session_id}-rev-${ct.trial_index}`,
        trial_index: ct.trial_index,
      });
    });

    $('btn-depart').addEventListener('click', () => {
      if (!latestView?.has_session) return;
      const p = latestView.participant;
      const ct = p.current_trial;
      if (!ct) return;
      postAction(`/api/sessions/${encodeURIComponent(p.session_id)}/depart`, {
        event_id: `${p.session_id}-dep-${ct.trial_index}`,
        trial_index: ct.trial_index,
      });
    });

    $('btn-cancel-et0').addEventListener('click', () => {
      if (!latestView?.has_session || !latestView.experimenter) return;
      const sid = latestView.participant.session_id;
      const ti = latestView.experimenter.trial_index;
      postAction(`/api/sessions/${encodeURIComponent(sid)}/et0-cancel`, {
        event_id: `${sid}-et0c-${ti}-${Date.now()}`,
        trial_index: ti,
      });
    });

    $('btn-manual-et0').addEventListener('click', () => {
      if (!latestView?.has_session || !latestView.experimenter) return;
      const sid = latestView.participant.session_id;
      const ti = latestView.experimenter.trial_index;
      postAction(`/api/sessions/${encodeURIComponent(sid)}/stage1-crossing`, {
        event_id: `${sid}-s1x-${ti}`,
        trial_index: ti,
      });
    });

    $('btn-cancel-et2').addEventListener('click', () => {
      if (!latestView?.has_session || !latestView.experimenter) return;
      const sid = latestView.participant.session_id;
      const ti = latestView.experimenter.trial_index;
      postAction(`/api/sessions/${encodeURIComponent(sid)}/et2-cancel`, {
        event_id: `${sid}-et2c-${ti}-${Date.now()}`,
        trial_index: ti,
      });
    });

    $('btn-manual-et2').addEventListener('click', () => {
      if (!latestView?.has_session || !latestView.experimenter) return;
      const sid = latestView.participant.session_id;
      const ti = latestView.experimenter.trial_index;
      postAction(`/api/sessions/${encodeURIComponent(sid)}/et2-trigger`, {
        event_id: `${sid}-et2m-${ti}-${Date.now()}`,
        trial_index: ti,
      });
    });

    document.querySelectorAll('.behavior-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!latestView?.has_session || !latestView.experimenter) return;
        const sid = latestView.participant.session_id;
        const ti = latestView.experimenter.trial_index;
        postAction(`/api/sessions/${encodeURIComponent(sid)}/behavior-marker`, {
          event_id: `${sid}-bm-${ti}-${btn.dataset.marker}-${Date.now()}`,
          trial_index: ti,
          marker: btn.dataset.marker,
        });
      });
    });

    $('btn-arrival-end').addEventListener('click', () => {
      if (!latestView?.has_session || !latestView.experimenter) return;
      const sid = latestView.participant.session_id;
      const ti = latestView.experimenter.trial_index;
      postAction(`/api/sessions/${encodeURIComponent(sid)}/arrival-end`, {
        event_id: `${sid}-arr-${ti}`,
        trial_index: ti,
      });
    });

    $('btn-eval1-recheck').addEventListener('click', () => {
      poll();
    });

    $('btn-submit-eval1').addEventListener('click', () => {
      if (!latestView?.has_session) return;
      const p = latestView.participant;
      const ct = p.current_trial;
      if (!ct) return;
      postAction(`/api/sessions/${encodeURIComponent(p.session_id)}/eval-part1`, {
        event_id: `${p.session_id}-eval1-${ct.trial_index}`,
        trial_index: ct.trial_index,
        q1_interference: q1Val,
        q2_awareness: q2Code,
        q2_1_choice: q21Key,
      });
    });

    $('btn-submit-eval2').addEventListener('click', () => {
      if (!latestView?.has_session) return;
      const p = latestView.participant;
      const ct = p.current_trial;
      if (!ct) return;
      postAction(`/api/sessions/${encodeURIComponent(p.session_id)}/eval-part2`, {
        event_id: `${p.session_id}-eval2-${ct.trial_index}`,
        trial_index: ct.trial_index,
        q3_acceptability: q3Val,
        q4_preferred_strategy: q4Code,
      });
    });

    $('btn-submit-tlx').addEventListener('click', () => {
      if (!latestView?.has_session) return;
      const sid = latestView.participant.session_id;
      postAction(`/api/sessions/${encodeURIComponent(sid)}/nasa-tlx`, {
        event_id: `${sid}-tlx`,
        scores: tlxScores,
      });
    });

    // 备份：手机焦点下跨输入法捕获 Y / 粘贴(Ctrl+V) 与 N / 复制(Ctrl+C)
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.repeat || e.altKey) return;
        const mod = e.ctrlKey || e.metaKey;
        const isY =
          (!mod && (e.code === 'KeyY' || e.key === 'y' || e.key === 'Y' || e.keyCode === 89)) ||
          (mod && (e.code === 'KeyV' || e.key === 'v' || e.key === 'V' || e.keyCode === 86));
        const isN =
          (!mod && (e.code === 'KeyN' || e.key === 'n' || e.key === 'N' || e.keyCode === 78)) ||
          (mod && (e.code === 'KeyC' || e.key === 'c' || e.key === 'C' || e.keyCode === 67));
        if (isY) {
          e.preventDefault();
          fetch('/api/active/dismiss', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ event_id: `mob-y-${Date.now()}`, key: 'Y', client: clientTiming() }),
          }).catch(() => {});
        } else if (isN) {
          e.preventDefault();
          fetch('/api/active/key-n-ignored', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ event_id: `mob-n-${Date.now()}`, client: clientTiming() }),
          }).catch(() => {});
        }
      },
      true,
    );

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        requestWakeLock();
        poll();
      }
    });
    window.addEventListener('pointerdown', requestWakeLock, { passive: true });
  }

  bindEvents();
  requestWakeLock();
  poll();
  sendHeartbeat();
  setInterval(poll, 850);
  setInterval(sendHeartbeat, 2000);
  setInterval(() => {
    updateRevealTickerVisuals();
    updateWalkCountdowns();
  }, 50);
})();
