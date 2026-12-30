(() => {
  const PAGE_ID = `exhibit-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const params = new URLSearchParams(location.search);
  const pinnedSession = params.get('session') || '';

  const $ = (id) => document.getElementById(id);

  const preloadedImages = new Map();
  let manifestTotal = 0;
  let cachedCount = 0;
  let readyGroups = [];
  let currentView = null;
  let renderedChoiceKey = '';
  let selectedPaintingSide = null;
  let selectedNumberSide = null;
  let submitting = false;
  let opening = false;
  let wakeLock = null;

  function clientTiming() {
    return {
      page_id: PAGE_ID,
      mono_ms: Math.round(performance.now()),
      wall_ms: Date.now(),
    };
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
      // 部分浏览器需用户交互后授权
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

  async function postWithRetry(url, bodyObj) {
    const payload = JSON.stringify(bodyObj);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        return await api(url, { method: 'POST', body: payload });
      } catch (err) {
        const isNetErr = err instanceof TypeError || /fetch|network/i.test(String(err && err.message));
        if (isNetErr && attempt === 0) {
          await new Promise((r) => setTimeout(r, 400));
          continue;
        }
        throw err;
      }
    }
    return null;
  }

  function updateCacheBadge(online = true) {
    const dot = $('exhibit-conn-dot');
    const txt = $('exhibit-cache-text');
    const chip = $('exhibit-cache-chip');
    if (!online) {
      dot.className = 'dot danger';
      chip.className = 'chip danger';
      txt.textContent = '与主控台连接中断，正在重连…';
      return;
    }
    const done = manifestTotal > 0 && cachedCount >= manifestTotal;
    dot.className = `dot ${done ? 'ok' : 'warn'}`;
    chip.className = `chip ${done ? 'ok' : 'warn'}`;
    txt.textContent = done
      ? `画作已预缓存 ${cachedCount}/${manifestTotal}`
      : `正在预缓存画作 ${cachedCount}/${manifestTotal}…`;
  }

  async function preloadAllExhibits() {
    try {
      const manifest = await api('/api/exhibits/manifest');
      const items = manifest.items || [];
      manifestTotal = items.length;
      readyGroups = Object.entries(manifest.group_status || {})
        .filter(([, st]) => st.ready)
        .map(([g]) => g);
      updateCacheBadge(true);

      const loadOneWithRetry = async (item) => {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const ok = await new Promise((resolve) => {
            const img = new Image();
            img.decoding = 'async';
            img.onload = async () => {
              try {
                if (img.decode) await img.decode();
              } catch {
                // ignore decode error
              }
              preloadedImages.set(item.key, img);
              resolve(true);
            };
            img.onerror = () => resolve(false);
            img.src = attempt === 0 ? item.url : `${item.url}?r=${attempt}`;
          });
          if (ok) {
            cachedCount += 1;
            updateCacheBadge(true);
            return;
          }
          await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
        }
      };

      await Promise.all(items.map((item) => loadOneWithRetry(item)));
      void sendHeartbeat();
    } catch {
      updateCacheBadge(false);
    }
  }

  async function sendHeartbeat() {
    try {
      await api('/api/clients/heartbeat', {
        method: 'POST',
        body: JSON.stringify({
          role: 'exhibit',
          page_id: PAGE_ID,
          cached_exhibits: cachedCount,
          total_exhibits: manifestTotal,
          ready_groups: readyGroups,
          screen: `${window.innerWidth}x${window.innerHeight}`,
        }),
      });
    } catch {
      // ignore
    }
  }

  function showOnly(id) {
    for (const viewId of ['view-idle', 'view-mask', 'view-choice', 'view-submitted']) {
      $(viewId).classList.toggle('hidden', viewId !== id);
    }
  }

  function updateSubmitButton() {
    const btn = $('btn-submit-exhibit');
    btn.disabled = submitting || !selectedPaintingSide || !selectedNumberSide;
    btn.textContent = submitting ? '正在提交…' : '确认提交';
  }

  function renderChoice(view) {
    const key = `${view.session_id}:${view.trial_index}`;
    if (renderedChoiceKey === key) return;
    renderedChoiceKey = key;
    selectedPaintingSide = null;
    selectedNumberSide = null;
    submitting = false;

    const pRow = $('paintings-row');
    const nRow = $('placards-row');
    pRow.textContent = '';
    nRow.textContent = '';

    for (const p of view.choice.paintings) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'painting-card';
      card.setAttribute('data-side', p.side);

      const wrap = document.createElement('div');
      wrap.className = 'painting-img-wrap';
      const img = document.createElement('img');
      img.alt = p.label;
      let retried = false;
      img.onerror = () => {
        if (retried || !p.url) return;
        retried = true;
        img.src = `${p.url}?retry=${Date.now()}`;
      };
      img.src = p.url || '';
      wrap.appendChild(img);

      const cap = document.createElement('div');
      cap.className = 'painting-caption';
      cap.textContent = p.label;

      card.appendChild(wrap);
      card.appendChild(cap);
      card.addEventListener('click', () => {
        if (submitting) return;
        selectedPaintingSide = p.side;
        pRow.querySelectorAll('.painting-card').forEach((el) => {
          el.classList.toggle('selected', el.getAttribute('data-side') === selectedPaintingSide);
        });
        updateSubmitButton();
      });
      pRow.appendChild(card);
    }

    for (const n of view.choice.numbers) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'placard-btn';
      btn.setAttribute('data-side', n.side);
      btn.textContent = `No. ${n.value}`;
      btn.addEventListener('click', () => {
        if (submitting) return;
        selectedNumberSide = n.side;
        nRow.querySelectorAll('.placard-btn').forEach((el) => {
          el.classList.toggle('selected', el.getAttribute('data-side') === selectedNumberSide);
        });
        updateSubmitButton();
      });
      nRow.appendChild(btn);
    }

    updateSubmitButton();
  }

  function renderView(view) {
    currentView = view;
    if (!view.has_session) {
      renderedChoiceKey = '';
      $('idle-title').textContent = '美术馆电子展台已就绪';
      $('idle-sub').textContent = '等待主控台创建会话后自动进入本轮展品待机状态';
      showOnly('view-idle');
      return;
    }

    $('mask-prompt').textContent = view.standby_prompt;
    $('submitted-prompt').textContent = view.submitted_prompt;

    if (view.exhibit_state === 'STANDBY_MASK') {
      renderedChoiceKey = '';
      opening = false;
      showOnly('view-mask');
    } else if (view.exhibit_state === 'OPEN_CHOICE' && view.choice) {
      renderChoice(view);
      showOnly('view-choice');
    } else if (view.exhibit_state === 'LOCKED_SUBMITTED') {
      renderedChoiceKey = '';
      showOnly('view-submitted');
    } else {
      renderedChoiceKey = '';
      $('idle-title').textContent =
        view.phase === 'COMPLETED' ? '本场观展寻访实验已完成' : '请稍候，等待下一轮寻访出发';
      $('idle-sub').textContent =
        view.phase === 'COMPLETED'
          ? '感谢参与，展台已自动锁屏待机'
          : `当前被试：${view.participant_id} · 出发后屏幕将自动切至待机遮罩`;
      showOnly('view-idle');
    }
  }

  $('view-mask').addEventListener('click', async () => {
    void requestWakeLock();
    if (!currentView || !currentView.has_session || currentView.exhibit_state !== 'STANDBY_MASK' || opening) return;
    opening = true;
    try {
      const next = await postWithRetry(`/api/sessions/${encodeURIComponent(currentView.session_id)}/exhibit-open`, {
        trial_index: currentView.trial_index,
        event_id: `${currentView.session_id}-exopen-${currentView.trial_index}`,
        client: clientTiming(),
      });
      if (next) renderView(next);
    } catch {
      opening = false;
    }
  });

  $('btn-submit-exhibit').addEventListener('click', async () => {
    if (
      !currentView ||
      !currentView.has_session ||
      currentView.exhibit_state !== 'OPEN_CHOICE' ||
      !selectedPaintingSide ||
      !selectedNumberSide ||
      submitting
    ) {
      return;
    }
    submitting = true;
    updateSubmitButton();
    try {
      const next = await postWithRetry(`/api/sessions/${encodeURIComponent(currentView.session_id)}/exhibit-submit`, {
        trial_index: currentView.trial_index,
        event_id: `${currentView.session_id}-exsub-${currentView.trial_index}`,
        painting_choice_side: selectedPaintingSide,
        number_choice_side: selectedNumberSide,
        client: clientTiming(),
      });
      if (next) renderView(next);
    } catch {
      submitting = false;
      updateSubmitButton();
    }
  });

  $('btn-fullscreen').addEventListener('click', async () => {
    void requestWakeLock();
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        $('btn-fullscreen').textContent = '退出全屏';
      } else {
        await document.exitFullscreen();
        $('btn-fullscreen').textContent = '全屏';
      }
    } catch {
      // iPad Safari fallback
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void requestWakeLock();
  });

  async function pollLoop() {
    try {
      const qs = pinnedSession ? `?session=${encodeURIComponent(pinnedSession)}` : '';
      const view = await api(`/api/exhibit/current${qs}`);
      updateCacheBadge(true);
      renderView(view);
    } catch {
      updateCacheBadge(false);
    }
    const active = currentView?.exhibit_state === 'STANDBY_MASK' || currentView?.exhibit_state === 'OPEN_CHOICE';
    setTimeout(pollLoop, active ? 350 : 900);
  }

  void preloadAllExhibits();
  void sendHeartbeat();
  setInterval(sendHeartbeat, 2000);
  void pollLoop();
})();
