(() => {
  'use strict';

  const PAGE_ID = `exh-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const $ = (id) => document.getElementById(id);

  let latestView = null;
  let currentChoiceKey = null;
  let selectedSide = null;
  let enteredCode = '';
  let codeDigits = 2;

  // B 点选画 / 输码同页单调时钟分时记录
  let tOpenMono = null;
  let tFirstPaintingMono = null;
  let tFinalPaintingMono = null;
  let paintingChangeCount = 0;
  let tFirstDigitMono = null;
  let tLastDigitMono = null;
  let backspaceCount = 0;
  let clearCount = 0;
  let keystrokes = [];

  let actionBusy = false;
  let pollPending = false;
  let actionVersion = 0;
  let wakeLock = null;
  let cachedCount = 0;
  let totalExhibits = 0;
  let readyGroups = [];
  let connected = false;

  const preloadedImages = new Map();

  function clientTiming() {
    return { page_id: PAGE_ID, mono_ms: Math.round(performance.now()), wall_ms: Date.now() };
  }

  function updateStatusChip() {
    const dot = $('exhibit-conn-dot');
    const txt = $('exhibit-cache-text');
    if (!connected) {
      dot.className = 'dot danger';
      txt.textContent = '连接中断，自动重连中…';
      return;
    }
    if (totalExhibits > 0 && cachedCount >= totalExhibits) {
      dot.className = 'dot ok';
      txt.textContent = `展台就绪 · 已缓存 ${cachedCount}/${totalExhibits} 张油画`;
    } else if (totalExhibits > 0) {
      dot.className = 'dot warn';
      txt.textContent = `正在预缓存油画 ${cachedCount}/${totalExhibits}…`;
    } else {
      dot.className = 'dot ok';
      txt.textContent = '展台在线';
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
      // 忽略浏览器权限或不支持
    }
  }

  function loadImageWithRetry(url, attempts = 3) {
    return new Promise((resolve) => {
      let left = attempts;
      const tryOnce = () => {
        const img = new Image();
        img.decoding = 'async';
        img.onload = () => resolve({ ok: true, img });
        img.onerror = () => {
          left -= 1;
          if (left > 0) setTimeout(tryOnce, 450 * (attempts - left));
          else resolve({ ok: false, img: null });
        };
        img.src = left === attempts ? url : `${url}?r=${Date.now()}`;
      };
      tryOnce();
    });
  }

  async function preloadAllExhibits() {
    try {
      const res = await fetch('/api/exhibits/manifest', { cache: 'no-store' });
      if (!res.ok) return;
      const manifest = await res.json();
      const items = Array.isArray(manifest.items) ? manifest.items : [];
      totalExhibits = items.length;
      cachedCount = 0;
      const loadedKeys = new Set();
      updateStatusChip();

      // 并发限制为 6，避免平板网络拥塞
      let cursor = 0;
      const workers = Array.from({ length: Math.min(6, items.length) }, async () => {
        while (cursor < items.length) {
          const item = items[cursor];
          cursor += 1;
          if (!item?.url) continue;
          const r = await loadImageWithRetry(item.url, 3);
          if (r.ok) {
            preloadedImages.set(item.key, r.img);
            loadedKeys.add(item.key);
            cachedCount = loadedKeys.size;
            updateStatusChip();
          }
        }
      });
      await Promise.all(workers);

      const xKeys = items.filter((i) => i.key.startsWith('X') || i.key.startsWith('PRAC-A')).map((i) => i.key);
      const yKeys = items.filter((i) => i.key.startsWith('Y') || i.key.startsWith('PRAC-B')).map((i) => i.key);
      readyGroups = [];
      if (xKeys.length > 0 && xKeys.every((k) => loadedKeys.has(k))) readyGroups.push('X');
      if (yKeys.length > 0 && yKeys.every((k) => loadedKeys.has(k))) readyGroups.push('Y');
      updateStatusChip();
    } catch {
      // 网络波动时稍后由实时 img.onerror 兜底
    }
  }

  async function postWithRetry(url, payload, retries = 2) {
    let lastErr = null;
    for (let i = 0; i <= retries; i += 1) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          signal: AbortSignal.timeout(5000),
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || `提交失败 (${res.status})`);
        }
        return data;
      } catch (err) {
        lastErr = err;
        if (i < retries) {
          await new Promise((r) => setTimeout(r, 350 * (i + 1)));
        }
      }
    }
    throw lastErr || new Error('网络异常');
  }

  function showOnlyScreen(activeId) {
    for (const id of ['view-idle', 'view-mask', 'view-choice', 'view-submitted']) {
      $(id).classList.toggle('hidden', id !== activeId);
    }
  }

  function resetChoiceTracking(digits) {
    selectedSide = null;
    enteredCode = '';
    codeDigits = digits;
    tOpenMono = performance.now();
    tFirstPaintingMono = null;
    tFinalPaintingMono = null;
    paintingChangeCount = 0;
    tFirstDigitMono = null;
    tLastDigitMono = null;
    backspaceCount = 0;
    clearCount = 0;
    keystrokes = [];
  }

  function renderDigitSlotsAndSubmit() {
    const slotsEl = $('digit-slots');
    slotsEl.replaceChildren();
    for (let i = 0; i < codeDigits; i += 1) {
      const ch = enteredCode[i] || '';
      const slot = document.createElement('div');
      slot.className = 'digit-slot';
      if (ch) slot.classList.add('filled');
      else if (i === enteredCode.length) slot.classList.add('active-slot');
      slot.textContent = ch || '·';
      slotsEl.append(slot);
    }

    const full = enteredCode.length >= codeDigits;
    document.querySelectorAll('#numpad-grid [data-digit]').forEach((btn) => {
      btn.disabled = !selectedSide || full || actionBusy;
    });
    const backBtn = document.querySelector('#numpad-grid [data-action="backspace"]');
    const clearBtn = document.querySelector('#numpad-grid [data-action="clear"]');
    if (backBtn) backBtn.disabled = enteredCode.length === 0 || actionBusy;
    if (clearBtn) clearBtn.disabled = enteredCode.length === 0 || actionBusy;

    const ready = Boolean(selectedSide) && enteredCode.length === codeDigits;
    $('btn-submit-exhibit').disabled = !ready || actionBusy;

    const hint = $('keypad-status-hint');
    if (!selectedSide) {
      hint.textContent = `请先选画，再输入 ${codeDigits} 位编号`;
    } else if (enteredCode.length < codeDigits) {
      hint.textContent = `已选${selectedSide === 'left' ? '左展品' : '右展品'}，还需输入 ${codeDigits - enteredCode.length} 位数字`;
    } else {
      hint.textContent = `已选${selectedSide === 'left' ? '左展品' : '右展品'} · 已输 ${codeDigits} 位编号，请点击「确认提交」`;
    }
  }

  function updatePaintingSelectionVisuals() {
    document.querySelectorAll('#paintings-row .painting-card').forEach((card) => {
      const side = card.dataset.side;
      const isSel = side === selectedSide;
      card.classList.toggle('selected', isSel);
      card.setAttribute('aria-pressed', isSel ? 'true' : 'false');
      const cap = card.querySelector('.painting-caption');
      if (cap) {
        const base = side === 'left' ? '左展品' : '右展品';
        cap.textContent = isSel ? `${base} · 已选中` : base;
      }
    });
    renderDigitSlotsAndSubmit();
  }

  function renderChoiceStage(view) {
    const c = view.choice;
    if (!c) return;
    const key = `${view.session_id}:${view.trial_index}`;
    if (key === currentChoiceKey) return;

    currentChoiceKey = key;
    resetChoiceTracking(Number(c.code_digits || 2));

    const loadChip = $('choice-load-chip');
    const rulePill = $('keypad-rule-pill');
    if (view.load_condition === 'MH') {
      loadChip.className = 'chip warn';
      loadChip.textContent = c.number_rule_mode === 'backward' ? 'MH · 5 位倒序输入' : 'MH · 5 位顺序输入';
      rulePill.className = c.number_rule_mode === 'backward' ? 'keypad-rule-pill backward' : 'keypad-rule-pill';
    } else {
      loadChip.className = 'chip accent';
      loadChip.textContent = 'ML · 2 位顺序输入';
      rulePill.className = 'keypad-rule-pill';
    }
    rulePill.textContent = c.keypad_prompt || `请输入 ${codeDigits} 位藏品编号`;
    $('choice-header').textContent = `${view.is_practice ? '练习轮' : `第 ${view.trial_index} / 9 轮`} · 请先点选目标画作，再用右侧数字键盘输入编号`;

    const row = $('paintings-row');
    row.replaceChildren();
    for (const p of c.paintings || []) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'painting-card';
      btn.dataset.side = p.side;
      btn.setAttribute('aria-pressed', 'false');

      const wrap = document.createElement('div');
      wrap.className = 'painting-img-wrap';
      const img = document.createElement('img');
      img.alt = p.label || (p.side === 'left' ? '左展品' : '右展品');
      img.decoding = 'async';
      let imgRetry = 0;
      img.onerror = () => {
        if (imgRetry < 3 && p.url) {
          imgRetry += 1;
          setTimeout(() => {
            img.src = `${p.url}?retry=${imgRetry}-${Date.now()}`;
          }, 300 * imgRetry);
        }
      };
      img.src = p.url || '';
      wrap.append(img);

      const cap = document.createElement('div');
      cap.className = 'painting-caption';
      cap.textContent = p.label || (p.side === 'left' ? '左展品' : '右展品');

      btn.append(wrap, cap);
      btn.addEventListener('click', () => {
        if (actionBusy) return;
        const now = performance.now();
        if (selectedSide === null) {
          tFirstPaintingMono = now;
          tFinalPaintingMono = now;
        } else if (selectedSide !== p.side) {
          paintingChangeCount += 1;
          tFinalPaintingMono = now;
        }
        selectedSide = p.side;
        updatePaintingSelectionVisuals();
      });
      row.append(btn);
    }

    renderDigitSlotsAndSubmit();
  }

  function renderView(view) {
    latestView = view;
    if (!view || !view.has_session) {
      currentChoiceKey = null;
      $('idle-title').textContent = '美术馆电子展台已就绪';
      $('idle-sub').textContent = '等待主控台创建 ML 或 MH 实验会话后自动进入展品待机状态';
      showOnlyScreen('view-idle');
      return;
    }

    const st = view.exhibit_state;
    if (st === 'STANDBY_MASK') {
      currentChoiceKey = null;
      $('mask-prompt').textContent = view.standby_prompt || '请走到展台前，轻点屏幕查看展品';
      showOnlyScreen('view-mask');
      return;
    }

    if (st === 'OPEN_CHOICE' && view.choice) {
      renderChoiceStage(view);
      showOnlyScreen('view-choice');
      return;
    }

    if (st === 'LOCKED_SUBMITTED') {
      currentChoiceKey = null;
      $('submitted-prompt').textContent =
        view.submitted_prompt || '本轮寻访任务已完成，无需再记忆展品信息，请自然步行前往终点评价台';
      showOnlyScreen('view-submitted');
      return;
    }

    currentChoiceKey = null;
    $('idle-title').textContent =
      view.phase === 'COMPLETED'
        ? '本场观展寻访已全部完成'
        : view.phase === 'NASA_TLX'
          ? '请在随行终端完成最后的主观负荷评分'
          : `准备就绪（${view.load_condition} · ${view.participant_id}）`;
    $('idle-sub').textContent =
      view.phase === 'TRIAL_CONTEXT'
        ? '被试正在起点查看寻访卡，出发后将自动进入展台待机画面'
        : '等待下一轮开始';
    showOnlyScreen('view-idle');
  }

  async function poll() {
    if (actionBusy || pollPending) return;
    pollPending = true;
    const version = actionVersion;
    try {
      const qs = location.search ? location.search : '';
      const res = await fetch(`/api/exhibit/current${qs}`, { cache: 'no-store', signal: AbortSignal.timeout(4000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const view = await res.json();
      if (version !== actionVersion) return;
      connected = true;
      updateStatusChip();
      renderView(view);
    } catch {
      if (version !== actionVersion) return;
      connected = false;
      updateStatusChip();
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
          role: 'exhibit',
          page_id: PAGE_ID,
          cached_exhibits: cachedCount,
          total_exhibits: totalExhibits,
          ready_groups: readyGroups,
          screen: latestView?.exhibit_state || 'IDLE',
        }),
      });
    } catch {
      // 忽略单次心跳失败
    }
  }

  function bindEvents() {
    $('btn-fullscreen').addEventListener('click', async () => {
      try {
        if (!document.fullscreenElement) {
          await document.documentElement.requestFullscreen();
        } else {
          await document.exitFullscreen();
        }
      } catch {
        // 某些平板浏览器可能限制全屏 API
      }
      requestWakeLock();
    });

    $('view-mask').addEventListener('click', async () => {
      if (actionBusy || !latestView?.has_session || latestView.exhibit_state !== 'STANDBY_MASK') return;
      actionBusy = true;
      actionVersion++;
      requestWakeLock();
      try {
        const view = await postWithRetry(`/api/sessions/${encodeURIComponent(latestView.session_id)}/exhibit-open`, {
          event_id: `${latestView.session_id}-exopen-${latestView.trial_index}`,
          trial_index: latestView.trial_index,
          client: clientTiming(),
        });
        renderView(view);
      } catch {
        // 下次轮询会自动同步
      } finally {
        actionBusy = false;
      }
    });

    // 内置大数字键盘事件（绝不调用系统输入法）
    $('numpad-grid').addEventListener('click', (e) => {
      const btn = e.target.closest('.numpad-key');
      if (!btn || btn.disabled || actionBusy || !selectedSide) return;
      const now = performance.now();
      const relMs = Math.max(0, Math.round(now - (tOpenMono ?? now)));

      if (btn.dataset.digit !== undefined) {
        if (enteredCode.length >= codeDigits) return;
        if (tFirstDigitMono === null) tFirstDigitMono = now;
        tLastDigitMono = now;
        enteredCode += btn.dataset.digit;
        keystrokes.push({ key: btn.dataset.digit, rel_ms: relMs });
        renderDigitSlotsAndSubmit();
        return;
      }

      if (btn.dataset.action === 'backspace') {
        if (!enteredCode.length) return;
        enteredCode = enteredCode.slice(0, -1);
        backspaceCount += 1;
        tLastDigitMono = now;
        keystrokes.push({ key: 'BS', rel_ms: relMs });
        renderDigitSlotsAndSubmit();
        return;
      }

      if (btn.dataset.action === 'clear') {
        if (!enteredCode.length) return;
        enteredCode = '';
        clearCount += 1;
        tLastDigitMono = now;
        keystrokes.push({ key: 'CLR', rel_ms: relMs });
        renderDigitSlotsAndSubmit();
      }
    });

    $('btn-submit-exhibit').addEventListener('click', async () => {
      if (actionBusy || !latestView?.has_session || latestView.exhibit_state !== 'OPEN_CHOICE') return;
      if (!selectedSide || enteredCode.length !== codeDigits) return;
      actionBusy = true;
      actionVersion++;
      renderDigitSlotsAndSubmit();

      const tSubmitMono = performance.now();
      let submitError = '';
      try {
        const view = await postWithRetry(
          `/api/sessions/${encodeURIComponent(latestView.session_id)}/exhibit-submit`,
          {
            event_id: `${latestView.session_id}-exsub-${latestView.trial_index}`,
            trial_index: latestView.trial_index,
            painting_choice_side: selectedSide,
            entered_code: enteredCode,
            exhibit_timing: {
              page_id: PAGE_ID,
              t_open_mono: tOpenMono,
              t_first_painting_mono: tFirstPaintingMono,
              t_final_painting_mono: tFinalPaintingMono,
              painting_change_count: paintingChangeCount,
              t_first_digit_mono: tFirstDigitMono,
              t_last_digit_mono: tLastDigitMono,
              t_submit_mono: tSubmitMono,
              backspace_count: backspaceCount,
              clear_count: clearCount,
              keystrokes,
            },
            client: clientTiming(),
          },
          2,
        );
        renderView(view);
      } catch (err) {
        submitError = `提交未确认（${err.message}），请再点一次「确认提交」`;
      } finally {
        actionBusy = false;
        if (latestView?.exhibit_state === 'OPEN_CHOICE') {
          renderDigitSlotsAndSubmit();
          if (submitError) $('keypad-status-hint').textContent = submitError;
        }
      }
    });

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
  preloadAllExhibits();
  poll();
  sendHeartbeat();
  setInterval(poll, 700);
  setInterval(sendHeartbeat, 2000);
})();
