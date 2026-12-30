const CLIENT_PAGE_ID =
  typeof crypto !== 'undefined' && crypto.randomUUID
    ? `mob-${crypto.randomUUID().slice(0, 10)}`
    : `mob-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;

const AUDIO_IDS = [
  'digit_1', 'digit_2', 'digit_3', 'digit_4', 'digit_5',
  'digit_6', 'digit_7', 'digit_8', 'digit_9',
  'cue_stage1_done', 'cue_ready_next', 'cue_stage2_start',
  'cue_trial_done', 'cue_demo_done',
];

const state = {
  bootstrap: null,
  sessionId: null,
  view: null,
  sse: null,
  pollTimer: null,
  uiTickTimer: null,
  audioCtx: null,
  audioBuffers: new Map(),
  audioBlobUrls: new Map(),
  mediaEl: null,
  mediaElUnlocked: false,
  audioReady: false,
  wakeLock: null,
  // Local monotonic scheduling state for active trial
  activeTrialId: null,
  stage1Scheduled: false,
  stage2Scheduled: false,
  scheduledTimers: [],
  activeSources: new Set(),
  nKeyHeld: false,
  ctrlNActive: false,
  nReleasedSinceUnlock: true,
  lastUnlockedTrialId: null,
  localStartPhoneMono: null,
  currentStageOnPhone: null,
  currentDigitPosOnPhone: 0,
  // Stationary Demo state
  demoRunning: false,
  demoWaitingContinue: false,
  demoTimers: [],
  demoResults: [],
  demoCurrentStage: 0,
  demoCurrentIndex: -1,
  demoCurrentOnsetMono: 0,
  demoCurrentResponded: false,
  // Prep key tests
  prepNTested: false,
  prepYTested: false,
  // Prevent re-rendering eval forms while user is filling them
  renderedEvalKey: null,
};

const $ = (id) => document.getElementById(id);

function nowClock() {
  return {
    clock_source: 'phone_audio_mono',
    client_page_id: CLIENT_PAGE_ID,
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
  const el = $('global-alert');
  if (!msg) {
    el.classList.add('hidden');
    el.textContent = '';
    return;
  }
  el.className = `status-banner ${kind}`;
  el.textContent = msg;
  el.classList.remove('hidden');
}

function flashPill(id, text) {
  const el = $(id);
  if (!el) return;
  el.textContent = text;
  el.classList.add('flash');
  setTimeout(() => el.classList.remove('flash'), 260);
}

// ---------- Audio Engine (iOS/HarmonyOS/Desktop Media-Channel Safe + Web Audio Fallback) ----------
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRjIAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhDgAAAAAAAAAAAAAAAAAAAAAA';

function blessAudioSync() {
  // Switch iOS 17+ Safari AudioSession to 'playback' so the physical mute switch NEVER silences cues!
  try {
    if ('audioSession' in navigator && navigator.audioSession) {
      navigator.audioSession.type = 'playback';
    }
  } catch {
    // ignore on browsers without AudioSession API
  }

  // Synchronously create & unlock ONE persistent HTMLAudioElement inside the user click gesture
  // (HTML5 <audio> uses the iOS media playback channel and works out loud even with silent switch ON!)
  try {
    if (!state.mediaEl) {
      const el = new Audio();
      el.playsInline = true;
      el.preload = 'auto';
      el.volume = 1.0;
      state.mediaEl = el;
    }
    if (!state.mediaElUnlocked) {
      state.mediaEl.src = SILENT_WAV_DATA_URI;
      const p = state.mediaEl.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          state.mediaElUnlocked = true;
          try {
            state.mediaEl.pause();
          } catch {}
        }).catch(() => {});
      } else {
        state.mediaElUnlocked = true;
      }
    }
  } catch {
    // fallback handled by AudioContext below
  }

  // Also synchronously create & unlock Web Audio API inside the exact same click tick
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      if (!state.audioCtx) {
        state.audioCtx = new AudioCtx();
        state.audioCtx.onstatechange = () => {
          handleAudioContextStateChange();
        };
      }
      if (state.audioCtx.state === 'suspended') {
        state.audioCtx.resume().catch(() => {});
      }
      const silentBuf = state.audioCtx.createBuffer(1, 1, 22050);
      const src = state.audioCtx.createBufferSource();
      src.buffer = silentBuf;
      src.connect(state.audioCtx.destination);
      src.start(0);
    }
  } catch {
    // ignore
  }
}

async function unlockAndPreloadAudio() {
  blessAudioSync();
  if (state.audioCtx && state.audioCtx.state === 'suspended') {
    await state.audioCtx.resume().catch(() => {});
  }
  const detail = $('audio-status-detail');
  detail.textContent = '正在加载并解码 14 条普通话语音 WAV…';
  let loaded = 0;
  for (const id of AUDIO_IDS) {
    if (state.audioBlobUrls.has(id)) {
      loaded += 1;
      continue;
    }
    const resp = await fetch(`/audio/${id}.wav?v=xiaoxiao-24k`, { cache: 'no-store' });
    if (!resp.ok) throw new Error(`音频加载失败: ${id}.wav`);
    const arr = await resp.arrayBuffer();
    const blob = new Blob([arr], { type: 'audio/wav' });
    state.audioBlobUrls.set(id, URL.createObjectURL(blob));
    if (state.audioCtx) {
      try {
        const buf = await state.audioCtx.decodeAudioData(arr.slice(0));
        state.audioBuffers.set(id, buf);
      } catch {
        // HTMLAudio Blob URL already loaded; Web Audio backup optional
      }
    }
    loaded += 1;
    detail.textContent = `已预载语音 ${loaded} / ${AUDIO_IDS.length}`;
  }
  state.audioReady = true;
  $('pill-audio').textContent = `音频就绪 ${loaded}/${AUDIO_IDS.length}`;
  $('pill-audio').className = 'pill ok';
  detail.textContent = '全部 14 条语音已预载就绪（内存直播 · 兼容 iOS/鸿蒙外放）。';
  requestWakeLock();
}

async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator && !state.wakeLock) {
      state.wakeLock = await navigator.wakeLock.request('screen');
      state.wakeLock.addEventListener('release', () => {
        state.wakeLock = null;
      });
    }
  } catch {
    // Graceful degradation on browsers without Wake Lock
  }
}

function stopAllScheduledAudio() {
  for (const t of state.scheduledTimers) clearTimeout(t);
  state.scheduledTimers = [];
  if (state.mediaEl) {
    try {
      state.mediaEl.onended = null;
      state.mediaEl.onerror = null;
      state.mediaEl.pause();
      state.mediaEl.currentTime = 0;
    } catch {
      // ignore
    }
  }
  for (const src of state.activeSources) {
    try {
      src.onended = null;
      src.stop();
    } catch {
      // ignore
    }
  }
  state.activeSources.clear();
}

function playViaWebAudio(id, onEnded) {
  if (!state.audioCtx || !state.audioBuffers.has(id)) {
    if (onEnded) onEnded();
    return;
  }
  if (state.audioCtx.state !== 'running') {
    state.audioCtx.resume().catch(() => {});
  }
  const src = state.audioCtx.createBufferSource();
  src.buffer = state.audioBuffers.get(id);
  src.connect(state.audioCtx.destination);
  state.activeSources.add(src);
  src.onended = () => {
    state.activeSources.delete(src);
    if (onEnded) onEnded();
  };
  src.start(0);
}

function playBufferNow(id, onEnded = null) {
  const blobUrl = state.audioBlobUrls.get(id);
  const onsetMono = performance.now();
  let finished = false;
  const finishOnce = () => {
    if (finished) return;
    finished = true;
    if (onEnded) onEnded();
  };

  if (state.mediaEl && blobUrl) {
    try {
      state.mediaEl.onended = null;
      state.mediaEl.onerror = null;
      state.mediaEl.pause();
      state.mediaEl.src = blobUrl;
      state.mediaEl.currentTime = 0;
      state.mediaEl.onended = () => {
        state.mediaEl.onended = null;
        finishOnce();
      };
      state.mediaEl.onerror = () => {
        state.mediaEl.onerror = null;
        playViaWebAudio(id, finishOnce);
      };
      const p = state.mediaEl.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          state.mediaEl.onended = null;
          playViaWebAudio(id, finishOnce);
        });
      }
      return onsetMono;
    } catch {
      // fall through to Web Audio
    }
  }

  playViaWebAudio(id, finishOnce);
  return onsetMono;
}

// Guard: Detect phone screen-lock, backgrounding, or audio interruption during active trial!
async function handleAudioInterruption(reasonText) {
  if (!state.sessionId || !state.view) return;
  const p = state.view.phase;
  if (p !== 'WALK_STAGE1' && p !== 'STAGE_BOUNDARY' && p !== 'WALK_STAGE2') return;
  // Only the active audio-scheduling device for this exact trial may pause it
  // (prevents an idle /mobile tab on another device/PC from aborting the phone's trial!)
  if (state.activeTrialId !== state.view.trial?.trial_id || (!state.stage1Scheduled && !state.stage2Scheduled)) {
    return;
  }
  stopAllScheduledAudio();
  showAlert(`检测到手机音频／前台中断（${reasonText}），已立即暂停本轮并停止计分！`);
  try {
    const v = await api(`/api/sessions/${encodeURIComponent(state.sessionId)}/trial/pause`, 'POST', {
      reason: 'audio_interrupted',
      note: reasonText,
      clock: nowClock(),
    });
    applyView(v);
  } catch (err) {
    showAlert(`音频中断暂停上报失败：${err.message}`);
  }
}

function handleAudioContextStateChange() {
  if (!state.audioCtx) return;
  if (state.audioCtx.state !== 'running') {
    if (!state.mediaElUnlocked && !state.audioBlobUrls.size) {
      $('pill-audio').textContent = `音频中断(${state.audioCtx.state})`;
      $('pill-audio').className = 'pill danger';
      void handleAudioInterruption(`AudioContext 状态变为 ${state.audioCtx.state}`);
    }
  } else if (state.audioReady) {
    $('pill-audio').textContent = `音频就绪 ${state.audioBlobUrls.size}/${AUDIO_IDS.length}`;
    $('pill-audio').className = 'pill ok';
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    void handleAudioInterruption('手机切后台或熄屏');
  } else if (state.audioReady) {
    requestWakeLock();
  }
});

// ---------- Trial Audio Schedulers (Stage 1 & Stage 2) ----------
function startStage1AudioScheduler(view) {
  stopAllScheduledAudio();
  state.activeTrialId = view.trial.trial_id;
  state.stage1Scheduled = true;
  state.stage2Scheduled = false;
  state.localStartPhoneMono = performance.now();
  state.currentStageOnPhone = 1;
  state.currentDigitPosOnPhone = 0;

  const tTiming = state.bootstrap.timing;
  const digits = view.trial.sequence_digits.stage1;
  const trialId = view.trial.trial_id;

  digits.forEach((digit, idx) => {
    const pos = idx + 1;
    const relMs = tTiming.startup_lead_ms + idx * tTiming.digit_interval_ms;
    const tid = setTimeout(() => {
      if (state.activeTrialId !== trialId || state.view?.phase !== 'WALK_STAGE1') return;
      if (!state.audioReady || document.hidden) {
        void handleAudioInterruption(`第 1 组第 ${pos} 个数字起播前音频未就绪或页面切后台`);
        return;
      }
      state.currentStageOnPhone = 1;
      state.currentDigitPosOnPhone = pos;
      const onsetMono = playBufferNow(`digit_${digit}`);
      api(`/api/sessions/${encodeURIComponent(state.sessionId)}/trial/digit-onset`, 'POST', {
        stage: 1,
        digit_pos: pos,
        scheduled_rel_ms: relMs,
        clock: { ...nowClock(), client_mono_ms: onsetMono ?? performance.now() },
      }).catch(() => {});
      updateWalkReadout();
    }, relMs);
    state.scheduledTimers.push(tid);
  });

  // 65.0s: Stage 1 ends + play cue_stage1_done.wav
  state.scheduledTimers.push(
    setTimeout(() => {
      if (state.activeTrialId !== trialId || (state.view?.phase !== 'WALK_STAGE1' && state.view?.phase !== 'STAGE_BOUNDARY')) return;
      state.currentStageOnPhone = null;
      playBufferNow('cue_stage1_done');
      api(`/api/sessions/${encodeURIComponent(state.sessionId)}/trial/stage1-ended`, 'POST', {
        clock: nowClock(),
      })
        .then((v) => applyView(v))
        .catch(() => {});
    }, tTiming.stage1_end_ms),
  );

  // 68.2s: Play unified cue_ready_next.wav ("如有通知请先关闭，准备好后按判断键继续")
  // Unlock condition ONLY checks after actual audio onended event!
  state.scheduledTimers.push(
    setTimeout(() => {
      if (state.activeTrialId !== trialId || (state.view?.phase !== 'STAGE_BOUNDARY' && state.view?.phase !== 'WALK_STAGE1')) return;
      playBufferNow('cue_ready_next', () => {
        if (state.activeTrialId !== trialId) return;
        api(`/api/sessions/${encodeURIComponent(state.sessionId)}/trial/ready-cue-ended`, 'POST', {
          clock: nowClock(),
        })
          .then((v) => applyView(v))
          .catch(() => {});
      });
    }, tTiming.ready_cue_ms),
  );
}

function startStage2AudioScheduler(view) {
  stopAllScheduledAudio();
  state.stage2Scheduled = true;
  state.currentStageOnPhone = 2;
  state.currentDigitPosOnPhone = 0;

  const tTiming = state.bootstrap.timing;
  const digits = view.trial.sequence_digits.stage2;
  const trialId = view.trial.trial_id;

  // Immediate "第二组开始" cue
  playBufferNow('cue_stage2_start');

  // Schedule Stage 2 digits #1..#N starting at +2000ms every digit_interval_ms
  digits.forEach((digit, idx) => {
    const pos = idx + 1;
    const relMs = tTiming.stage2_lead_after_n_ms + idx * tTiming.digit_interval_ms;
    const tid = setTimeout(() => {
      if (state.activeTrialId !== trialId || state.view?.phase !== 'WALK_STAGE2') return;
      if (!state.audioReady || document.hidden) {
        void handleAudioInterruption(`第 2 组第 ${pos} 个数字起播前音频未就绪或页面切后台`);
        return;
      }
      state.currentStageOnPhone = 2;
      state.currentDigitPosOnPhone = pos;
      const onsetMono = playBufferNow(`digit_${digit}`);
      api(`/api/sessions/${encodeURIComponent(state.sessionId)}/trial/digit-onset`, 'POST', {
        stage: 2,
        digit_pos: pos,
        scheduled_rel_ms: relMs,
        clock: { ...nowClock(), client_mono_ms: onsetMono ?? performance.now() },
      }).catch(() => {});
      updateWalkReadout();
    }, relMs);
    state.scheduledTimers.push(tid);
  });

  // After the final digit's full judgment window: play cue_trial_done, then enter EVAL_PART1
  const endMs = tTiming.stage2_lead_after_n_ms + digits.length * tTiming.digit_interval_ms;
  state.scheduledTimers.push(
    setTimeout(() => {
      if (state.activeTrialId !== trialId || state.view?.phase !== 'WALK_STAGE2') return;
      state.currentStageOnPhone = null;
      playBufferNow('cue_trial_done', () => {
        if (state.activeTrialId !== trialId) return;
        api(`/api/sessions/${encodeURIComponent(state.sessionId)}/trial/stage2-completed`, 'POST', {
          clock: nowClock(),
        })
          .then((v) => applyView(v))
          .catch(() => {});
      });
    }, endMs),
  );
}

// ---------- Stationary Rule Demo (6 + 6) ----------
function stopDemo() {
  state.demoRunning = false;
  state.demoWaitingContinue = false;
  for (const t of state.demoTimers) clearTimeout(t);
  state.demoTimers = [];
  stopAllScheduledAudio();
  $('demo-status').classList.add('hidden');
}

function renderDemoStrip() {
  const box = $('demo-strip');
  box.innerHTML = '';
  for (const r of state.demoResults) {
    const chip = document.createElement('span');
    chip.className = `digit-chip ${r.cls || ''}`;
    chip.textContent = `${r.digit}${r.target ? '*' : ''}${r.note ? ' ' + r.note : ''}`;
    box.appendChild(chip);
  }
}

function runStationaryDemo() {
  if (!state.audioReady) {
    showAlert('请先点击上方「解锁并预载语音」按钮再开始试听。');
    return;
  }
  stopDemo();
  state.demoRunning = true;
  state.demoWaitingContinue = false;
  state.demoResults = [];
  renderDemoStrip();
  const st = $('demo-status');
  st.className = 'status-banner';
  st.textContent = '原地试听：第一段数字（3→5→3*→8→6→8*）播放中…';
  st.classList.remove('hidden');

  const isi = state.bootstrap?.timing?.digit_interval_ms ?? 2500;
  const s1 = state.bootstrap.demo.stage1;
  s1.forEach((digit, idx) => {
    const isTarget = idx >= 2 && digit === s1[idx - 2];
    const item = { digit, target: isTarget, cls: '', note: '' };
    state.demoResults.push(item);
    state.demoTimers.push(
      setTimeout(() => {
        if (!state.demoRunning) return;
        state.demoCurrentStage = 1;
        state.demoCurrentIndex = idx;
        state.demoCurrentResponded = false;
        state.demoCurrentOnsetMono = playBufferNow(`digit_${digit}`) ?? performance.now();
        item.cls = 'active';
        renderDemoStrip();
      }, 600 + idx * isi),
    );
    state.demoTimers.push(
      setTimeout(() => {
        if (!state.demoRunning) return;
        if (idx >= 2 && !state.demoCurrentResponded) {
          item.cls = isTarget ? 'miss' : 'hit';
          item.note = isTarget ? '漏按' : '✓';
          renderDemoStrip();
        }
      }, 600 + idx * isi + Math.max(400, isi - 150)),
    );
  });

  state.demoTimers.push(
    setTimeout(() => {
      if (!state.demoRunning) return;
      state.demoCurrentStage = 0;
      st.textContent = '原地试听：播放第一组完成提示…';
      playBufferNow('cue_stage1_done', () => {
        if (!state.demoRunning) return;
        state.demoTimers.push(
          setTimeout(() => {
            if (!state.demoRunning) return;
            st.textContent = '原地试听：播放节点提示语音…';
            playBufferNow('cue_ready_next', () => {
              if (!state.demoRunning) return;
              state.demoWaitingContinue = true;
              st.className = 'status-banner ok';
              st.textContent = '请让被试按一次 N 键进入试听第二段！';
            });
          }, 900),
        );
      });
    }, 600 + s1.length * isi),
  );
}

function startDemoStage2() {
  state.demoWaitingContinue = false;
  const st = $('demo-status');
  st.className = 'status-banner';
  st.textContent = '原地试听：第二段数字（7→2→7*→4→3→4*）播放中…';
  playBufferNow('cue_stage2_start');
  const isi = state.bootstrap?.timing?.digit_interval_ms ?? 2500;
  const s2 = state.bootstrap.demo.stage2;
  const baseIdx = state.demoResults.length;
  s2.forEach((digit, idx) => {
    const isTarget = idx >= 2 && digit === s2[idx - 2];
    const item = { digit, target: isTarget, cls: '', note: '' };
    state.demoResults.push(item);
    state.demoTimers.push(
      setTimeout(() => {
        if (!state.demoRunning) return;
        state.demoCurrentStage = 2;
        state.demoCurrentIndex = baseIdx + idx;
        state.demoCurrentResponded = false;
        state.demoCurrentOnsetMono = playBufferNow(`digit_${digit}`) ?? performance.now();
        item.cls = 'active';
        renderDemoStrip();
      }, 2000 + idx * isi),
    );
    state.demoTimers.push(
      setTimeout(() => {
        if (!state.demoRunning) return;
        if (idx >= 2 && !state.demoCurrentResponded) {
          item.cls = isTarget ? 'miss' : 'hit';
          item.note = isTarget ? '漏按' : '✓';
          renderDemoStrip();
        }
      }, 2000 + idx * isi + Math.max(400, isi - 150)),
    );
  });

  state.demoTimers.push(
    setTimeout(() => {
      if (!state.demoRunning) return;
      state.demoRunning = false;
      playBufferNow('cue_demo_done');
      st.className = 'status-banner ok';
      st.textContent = '原地规则试听完成！确认被试理解后可进入练习轮。';
      if (state.sessionId) {
        api(`/api/sessions/${encodeURIComponent(state.sessionId)}/prep-check`, 'POST', {
          check: 'demo_completed',
          value: true,
          clock: nowClock(),
        }).catch(() => {});
      }
    }, 2000 + s2.length * isi),
  );
}

function handleDemoKeyN(pressMonoMs) {
  if (!state.demoRunning) return;
  if (state.demoWaitingContinue) {
    startDemoStage2();
    return;
  }
  const item = state.demoResults[state.demoCurrentIndex];
  if (item && !state.demoCurrentResponded) {
    const rt = Math.round(pressMonoMs - state.demoCurrentOnsetMono);
    const rtMax = state.bootstrap?.timing?.rt_window_max_ms ?? 2500;
    if (rt >= 200 && rt < rtMax) {
      state.demoCurrentResponded = true;
      item.cls = item.target ? 'hit' : 'fa';
      item.note = item.target ? `命中 ${rt}ms` : '误按';
      renderDemoStrip();
    }
  }
}

// ---------- Bluetooth HID Dual-Key Listener (N / Ctrl+C & Y / Ctrl+V) ----------
function extractKey(e, edge) {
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

function isTypingField(target) {
  if (!target) return false;
  const tag = (target.tagName || '').toUpperCase();
  return tag === 'TEXTAREA' || (tag === 'INPUT' && ['text', 'search', 'number'].includes(target.type));
}

async function handleKeyEvent(e, edge) {
  if (isTypingField(e.target)) return;
  const key = extractKey(e, edge);
  if (!key) {
    const isModifierOnly = e.key === 'Control' || e.key === 'Meta' || e.key === 'Shift' || e.key === 'Alt';
    if (!isModifierOnly && edge === 'down' && !e.repeat && state.view?.phase === 'PREP') {
      const box = $('prep-key-status');
      if (box) {
        box.textContent = `检测到未映射按键（code=${e.code || '空'}，key=${e.key || '空'}，keyCode=${e.keyCode ?? '空'}）。程序支持 N/Ctrl+C 与 Y/Ctrl+V。`;
      }
    }
    return;
  }
  e.preventDefault();
  e.stopPropagation();

  const clk = nowClock();
  const isRepeat = Boolean(e.repeat);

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

  if (edge === 'down' && !isRepeat) {
    flashPill(key === 'N' ? 'pill-key-n' : 'pill-key-y', `${key} 键按下`);
    if (state.view?.phase === 'PREP') {
      if (key === 'N' && !state.prepNTested) {
        state.prepNTested = true;
        $('pill-key-n').className = 'pill ok';
        $('pill-key-n').textContent = 'N 键正常';
        api(`/api/sessions/${encodeURIComponent(state.sessionId)}/prep-check`, 'POST', {
          check: 'n_key_tested',
          value: true,
          clock: clk,
        }).catch(() => {});
      }
      if (key === 'Y') {
        if (!state.prepYTested) {
          state.prepYTested = true;
          $('pill-key-y').className = 'pill ok';
          $('pill-key-y').textContent = 'Y 键正常';
          api(`/api/sessions/${encodeURIComponent(state.sessionId)}/prep-check`, 'POST', {
            check: 'y_key_tested',
            value: true,
            clock: clk,
          }).catch(() => {});
        }
        // Also allow Y key to dismiss test glasses notification during PREP!
        api('/api/glasses/dismiss-active', 'POST', {
          session_id: state.sessionId ?? null,
          reason: 'user_y_key',
          clock: clk,
        }).catch(() => {});
      }
      // Demo interaction
      if (state.demoRunning && key === 'N') {
        handleDemoKeyN(clk.client_mono_ms);
      }
      updatePrepStatus();
      return;
    }
  }

  if (!state.sessionId || !state.view) {
    // Even before selecting a session, allow Y key to close any showing test card on glasses!
    if (key === 'Y' && edge === 'down' && !isRepeat) {
      api('/api/glasses/dismiss-active', 'POST', {
        session_id: null,
        reason: 'user_y_key',
        clock: clk,
      }).catch(() => {});
    }
    return;
  }
  const phase = state.view.phase;
  if (phase !== 'WALK_STAGE1' && phase !== 'STAGE_BOUNDARY' && phase !== 'WALK_STAGE2') {
    if (key === 'Y' && edge === 'down' && !isRepeat) {
      api('/api/glasses/dismiss-active', 'POST', {
        session_id: state.sessionId,
        reason: 'user_y_key',
        clock: clk,
      }).catch(() => {});
    }
    return;
  }

  // Plan B anti-hold guard on phone: if N was still held down when unlock arrived, require release first!
  if (key === 'N' && edge === 'down' && !isRepeat && phase === 'STAGE_BOUNDARY' && state.view.trial.n_unlocked) {
    if (!state.nReleasedSinceUnlock) {
      return; // Must release and press anew!
    }
  }

  try {
    const res = await api(`/api/sessions/${encodeURIComponent(state.sessionId)}/trial/keypad`, 'POST', {
      key,
      edge,
      is_repeat: isRepeat,
      phase_at_client: phase,
      stage_at_client: state.currentStageOnPhone,
      clock: clk,
    });
    if (res.action === 'start_stage2' && res.view) {
      applyView(res.view);
    } else if (res.view) {
      applyView(res.view);
    }
  } catch (err) {
    showAlert(`按键同步失败：${err.message}`);
  }
}

window.addEventListener('keydown', (e) => void handleKeyEvent(e, 'down'), true);
window.addEventListener('keyup', (e) => void handleKeyEvent(e, 'up'), true);

// ---------- View Rendering & SSE Sync ----------
function connectSession(sessionId) {
  state.sessionId = sessionId;
  localStorage.setItem('a5_mh2_session_id', sessionId);
  if (state.sse) state.sse.close();
  if (state.pollTimer) clearInterval(state.pollTimer);

  state.sse = new EventSource(`/api/sessions/${encodeURIComponent(sessionId)}/stream`);
  state.sse.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'demo_key') {
        if (msg.key === 'N') {
          flashPill('pill-key-n', 'N 键按下(电脑)');
          handleDemoKeyN(performance.now());
        } else if (msg.key === 'Y') {
          flashPill('pill-key-y', 'Y 键按下(电脑)');
        }
        return;
      }
    } catch {
      // fall through to refreshView
    }
    void refreshView();
  };
  state.pollTimer = setInterval(() => {
    void refreshView();
  }, 500);
  void refreshView();
}

async function refreshView() {
  if (!state.sessionId) return;
  try {
    const v = await api(`/api/sessions/${encodeURIComponent(state.sessionId)}/view?role=mobile`);
    applyView(v);
  } catch (err) {
    showAlert(`拉取会话状态失败：${err.message}`);
  }
}

function updatePrepStatus() {
  const pc = state.view?.prep_checks;
  const nOk = state.prepNTested || pc?.n_key_tested;
  const yOk = state.prepYTested || pc?.y_key_tested;
  $('pill-key-n').textContent = nOk ? 'N 键正常' : 'N 键待测';
  $('pill-key-n').className = nOk ? 'pill ok' : 'pill';
  $('pill-key-y').textContent = yOk ? 'Y 键正常' : 'Y 键待测';
  $('pill-key-y').className = yOk ? 'pill ok' : 'pill';
  $('prep-key-status').className = nOk && yOk ? 'status-banner ok' : 'status-banner';
  $('prep-key-status').innerHTML =
    nOk && yOk
      ? '蓝牙双键确认通过：<strong>N 键（判断/继续）</strong> 与 <strong>Y 键（关闭通知）</strong> 均已收到真实按键事件。'
      : `蓝牙手柄检测：N 键（${nOk ? '已通过' : '未按'}） ｜ Y 键（${yOk ? '已通过' : '未按'}）。请让被试各按一次。`;
}

function updateWalkReadout() {
  if (!state.view) return;
  const t = state.view.trial;
  if (state.localStartPhoneMono !== null && (state.view.phase === 'WALK_STAGE1' || state.view.phase === 'STAGE_BOUNDARY' || state.view.phase === 'WALK_STAGE2')) {
    const sec = ((performance.now() - state.localStartPhoneMono) / 1000).toFixed(1);
    $('walk-elapsed').textContent = `${sec} s`;
  } else if (t.elapsed_since_start_ms !== null) {
    $('walk-elapsed').textContent = `${(t.elapsed_since_start_ms / 1000).toFixed(1)} s`;
  }

  const totalPerStage = state.bootstrap?.timing?.digits_per_stage ?? 24;
  if (state.view.phase === 'WALK_STAGE1') {
    $('walk-digit-progress').textContent =
      state.currentDigitPosOnPhone > 0 ? `第 1 组 · ${state.currentDigitPosOnPhone}/${totalPerStage}` : '起步 5 秒';
  } else if (state.view.phase === 'STAGE_BOUNDARY') {
    $('walk-digit-progress').textContent = '阶段过渡中';
  } else if (state.view.phase === 'WALK_STAGE2') {
    $('walk-digit-progress').textContent =
      state.currentDigitPosOnPhone > 0 ? `第 2 组 · ${state.currentDigitPosOnPhone}/${totalPerStage}` : '第二组起步 2 秒';
  }
}

function applyView(v) {
  const prevPhase = state.view?.phase;
  const prevUnlocked = Boolean(state.view?.trial?.n_unlocked);
  state.view = v;

  $('view-select').classList.add('hidden');
  $('view-active').classList.remove('hidden');
  $('pill-session').textContent = `${v.participant_id} · ${v.trial.is_practice ? '练习' : `正式 ${v.current_trial_index}/9`}`;
  $('pill-session').className = 'pill ok';

  const gOk = v.mode === 'mock' || (v.glasses?.connected && v.glasses?.ready);
  $('pill-glasses').textContent = v.mode === 'mock' ? '眼镜模拟' : gOk ? '眼镜就绪' : '眼镜未就绪';
  $('pill-glasses').className = gOk ? 'pill ok' : 'pill danger';

  // Track anti-hold state right when unlock transitions false -> true
  if (v.trial.n_unlocked && (!prevUnlocked || state.lastUnlockedTrialId !== v.trial.trial_id)) {
    state.lastUnlockedTrialId = v.trial.trial_id;
    state.nReleasedSinceUnlock = !state.nKeyHeld;
  }

  // Trigger local Stage 2 scheduler the instant server enters WALK_STAGE2
  if (v.phase === 'WALK_STAGE2' && prevPhase !== 'WALK_STAGE2' && !state.stage2Scheduled) {
    startStage2AudioScheduler(v);
  }
  if (v.phase !== 'WALK_STAGE1' && v.phase !== 'STAGE_BOUNDARY' && v.phase !== 'WALK_STAGE2') {
    if (prevPhase === 'WALK_STAGE1' || prevPhase === 'STAGE_BOUNDARY' || prevPhase === 'WALK_STAGE2') {
      stopAllScheduledAudio();
    }
  }

  // Toggle panels
  const panelIds = [
    'panel-prep', 'panel-context', 'panel-walk', 'panel-paused',
    'panel-eval1', 'panel-eval2', 'panel-prac-fb', 'panel-tlx', 'panel-done',
  ];
  for (const id of panelIds) $(id).classList.add('hidden');

  const showEmg = v.phase === 'WALK_STAGE1' || v.phase === 'STAGE_BOUNDARY' || v.phase === 'WALK_STAGE2';
  $('emergency-bar').classList.toggle('hidden', !showEmg);
  $('btn-emg-keypad-toggle').textContent = v.keypad_disconnected ? '标记手柄已恢复' : '标手柄断连';
  $('btn-emg-keypad-toggle').className = v.keypad_disconnected ? 'danger' : 'ghost';

  // 18s Hide-Receipt Timeout Modal (Plan B Strict!)
  const dlg = $('dialog-timeout');
  if (v.phase === 'STAGE_BOUNDARY' && v.trial.hide_receipt_timeout_pending) {
    if (!dlg.open) dlg.showModal();
  } else if (dlg.open) {
    dlg.close();
  }

  if (v.phase === 'PREP') {
    $('panel-prep').classList.remove('hidden');
    updatePrepStatus();
  } else if (v.phase === 'TRIAL_CONTEXT') {
    $('panel-context').classList.remove('hidden');
    $('ctx-heading').textContent = v.trial.is_practice
      ? '练习轮前置情境'
      : `正式第 ${v.current_trial_index} / 9 轮 · 前置情境`;
    $('ctx-direction').textContent = `起步方向：${v.trial.start_direction}`;
    $('ctx-text').textContent = v.trial.context;
  } else if (showEmg) {
    $('panel-walk').classList.remove('hidden');
    $('walk-heading').textContent = v.trial.is_practice ? '练习轮进行中' : `正式第 ${v.current_trial_index} / 9 轮进行中`;
    const banner = $('walk-banner');
    const bBox = $('boundary-checklist');
    if (v.phase === 'WALK_STAGE1') {
      $('walk-stage-pill').textContent = '第一组 2-back';
      $('walk-unlock-state').textContent = '数字判断';
      banner.className = 'status-banner';
      const isiSec = ((state.bootstrap?.timing?.digit_interval_ms ?? 2500) / 1000).toFixed(1).replace(/\.0$/, '');
      banner.textContent = v.active_card_showing
        ? '第一组进行中 · 眼镜端通知正在显示（按 Y 关闭，数字判断照常）'
        : `第一组进行中 · 请保持自然往返行走，自动每 ${isiSec} 秒播报数字`;
      bBox.classList.add('hidden');
      $('btn-manual-n-continue').classList.add('hidden');
    } else if (v.phase === 'STAGE_BOUNDARY') {
      $('walk-stage-pill').textContent = '任务阶段边界（方案 B）';
      bBox.classList.remove('hidden');
      $('chk-s1').className = v.trial.stage1_ended ? 'pill ok' : 'pill';
      $('chk-cue').className = v.trial.ready_cue_ended ? 'pill ok' : 'pill warn';
      const cardOk = v.trial.n_unlocked || v.trial.et2_card_hidden_confirmed || v.trial.manual_override_approved || !v.active_card_showing;
      $('chk-card').className = v.trial.n_unlocked ? 'pill ok' : v.active_card_showing ? 'pill danger' : 'pill warn';
      $('chk-rel').className = !state.nKeyHeld ? 'pill ok' : 'pill danger';
      $('chk-early-count').textContent = `锁定期间拦截提前按 N 次数：${v.trial.early_continue_press_count}`;

      if (v.trial.n_unlocked) {
        $('walk-unlock-state').textContent = '已解锁 · 等按 N';
        banner.className = 'status-banner ok';
        banner.textContent = state.nReleasedSinceUnlock
          ? '✅ N 键已解锁！被试准备好后按 N 键即可进入第二组。'
          : '⚠️ 请先松开 N 键再重新按下进入第二组。';
        $('btn-manual-n-continue').classList.remove('hidden');
      } else {
        $('walk-unlock-state').textContent = '锁定中';
        banner.className = v.active_card_showing ? 'status-banner warn' : 'status-banner';
        banner.textContent = v.active_card_showing
          ? '🔒 眼镜通知正在显示中：按 Y 关闭通知且语音播毕后才解锁 N 键（方案 B）。'
          : '🔒 等待节点过渡语音播毕与解锁条件满足…';
        $('btn-manual-n-continue').classList.add('hidden');
      }
    } else {
      $('walk-stage-pill').textContent = '第二组 2-back';
      $('walk-unlock-state').textContent = '数字判断';
      banner.className = 'status-banner ok';
      banner.textContent = '第二组数字判断进行中（全新序列）· 结束后语音提示缓步停下';
      bBox.classList.add('hidden');
      $('btn-manual-n-continue').classList.add('hidden');
    }
    updateWalkReadout();
  } else if (v.phase === 'PAUSED') {
    $('panel-paused').classList.remove('hidden');
  } else if (v.phase === 'EVAL_PART1') {
    $('panel-eval1').classList.remove('hidden');
    renderEvalPart1(v);
  } else if (v.phase === 'EVAL_PART2') {
    $('panel-eval2').classList.remove('hidden');
    renderEvalPart2(v);
  } else if (v.phase === 'PRACTICE_FEEDBACK') {
    $('panel-prac-fb').classList.remove('hidden');
    renderPracticeFeedback(v);
  } else if (v.phase === 'NASA_TLX') {
    $('panel-tlx').classList.remove('hidden');
    renderNasaTlx(v);
  } else if (v.phase === 'COMPLETED') {
    $('panel-done').classList.remove('hidden');
  }
}

function renderEvalPart1(v) {
  const key = `eval1-${v.trial.trial_id}`;
  if (state.renderedEvalKey === key) return;
  state.renderedEvalKey = key;
  $('eval1-heading').textContent = `${v.trial.is_practice ? '练习轮' : `正式第 ${v.current_trial_index}/9 轮`} · 评价第一页`;

  const q1Box = $('eval1-q1');
  q1Box.innerHTML = '';
  for (const opt of state.bootstrap.q1_options) {
    const lbl = document.createElement('label');
    lbl.className = 'radio-option';
    lbl.innerHTML = `<input type="radio" name="q1" value="${opt.value}" required /><span>${opt.label}</span>`;
    q1Box.appendChild(lbl);
  }

  const q2Box = $('eval1-q2');
  q2Box.innerHTML = '';
  for (const opt of state.bootstrap.q2_options) {
    const lbl = document.createElement('label');
    lbl.className = 'radio-option';
    lbl.innerHTML = `<input type="radio" name="q2" value="${opt.key}" data-q21="${opt.triggers_q2_1 ? '1' : '0'}" required /><span>${opt.key}. ${opt.label}</span>`;
    q2Box.appendChild(lbl);
  }

  $('eval1-q21-box').classList.add('hidden');
  $('eval1-q21-prompt').textContent = `Q2.1 ${v.trial.q2_1.prompt}`;
  const q21Box = $('eval1-q21');
  q21Box.innerHTML = '';
  for (const opt of v.trial.q2_1.options) {
    const lbl = document.createElement('label');
    lbl.className = 'radio-option';
    lbl.innerHTML = `<input type="radio" name="q21" value="${opt.key}" /><span>${opt.key}. ${opt.text}</span>`;
    q21Box.appendChild(lbl);
  }

  q2Box.onchange = (e) => {
    const inp = e.target;
    const need = inp?.dataset?.q21 === '1';
    $('eval1-q21-box').classList.toggle('hidden', !need);
    q21Box.querySelectorAll('input').forEach((r) => {
      r.required = need;
      if (!need) r.checked = false;
    });
  };
}

function renderEvalPart2(v) {
  const key = `eval2-${v.trial.trial_id}`;
  if (state.renderedEvalKey === key) return;
  state.renderedEvalKey = key;

  $('eval2-notif-title').textContent = v.trial.notification?.title ?? '';
  $('eval2-notif-body').innerHTML = (v.trial.notification?.body_lines ?? []).join('<br>');
  $('eval2-disclosure').textContent = state.bootstrap.disclosure_texts[v.trial.strategy] ?? '';

  const q3Box = $('eval2-q3');
  q3Box.innerHTML = '';
  for (const opt of state.bootstrap.q3_options) {
    const lbl = document.createElement('label');
    lbl.className = 'radio-option';
    lbl.innerHTML = `<input type="radio" name="q3" value="${opt.value}" required /><span>${opt.label}</span>`;
    q3Box.appendChild(lbl);
  }

  const q4Box = $('eval2-q4');
  q4Box.innerHTML = '';
  for (const opt of state.bootstrap.q4_options) {
    const lbl = document.createElement('label');
    lbl.className = 'radio-option';
    lbl.innerHTML = `<input type="radio" name="q4" value="${opt.key}" required /><span>${opt.label}</span>`;
    q4Box.appendChild(lbl);
  }
}

function renderPracticeFeedback(v) {
  const fb = v.practice_feedback;
  if (!fb) return;
  $('prac-summary').innerHTML = `
    <div class="metric-tile"><div class="label">第一组命中 / 误报</div><div class="val">${fb.stage1.hits}/3 · 误报 ${fb.stage1.fas}</div></div>
    <div class="metric-tile"><div class="label">第二组命中 / 误报</div><div class="val">${fb.stage2.hits}/3 · 误报 ${fb.stage2.fas}</div></div>
  `;
  const renderRow = (elId, stage) => {
    const box = $(elId);
    box.innerHTML = `<span class="pill">第 ${stage} 组</span>`;
    for (const d of fb.digits.filter((x) => x.stage === stage)) {
      const chip = document.createElement('span');
      const cls = d.outcome === 'hit' ? 'hit' : d.outcome === 'miss' || d.outcome === 'fa' ? 'miss' : '';
      chip.className = `digit-chip ${cls}`;
      chip.textContent = `${d.digit_value}${d.is_target ? '*' : ''}${d.outcome === 'miss' ? '漏' : d.outcome === 'fa' ? '误' : ''}`;
      box.appendChild(chip);
    }
  };
  renderRow('prac-digits-s1', 1);
  renderRow('prac-digits-s2', 2);
}

function renderNasaTlx(v) {
  const key = `tlx-${v.session_id}`;
  if (state.renderedEvalKey === key) return;
  state.renderedEvalKey = key;
  $('tlx-title').textContent = state.bootstrap.nasa_tlx_title;
  const box = $('tlx-fields');
  box.innerHTML = '';
  for (const item of state.bootstrap.nasa_tlx_items) {
    const fs = document.createElement('fieldset');
    fs.innerHTML = `<legend>${item.label}</legend><p class="muted" style="margin:0 0 0.45rem;">${item.desc}</p>`;
    const row = document.createElement('div');
    row.className = 'scale-row';
    for (let val = 1; val <= 5; val += 1) {
      const lbl = document.createElement('label');
      lbl.className = 'scale-cell';
      const hint = val === 1 ? item.low : val === 5 ? item.high : '';
      lbl.innerHTML = `<input type="radio" name="tlx_${item.key}" value="${val}" required /><span>${val}</span><small class="muted">${hint}</small>`;
      row.appendChild(lbl);
    }
    fs.appendChild(row);
    box.appendChild(fs);
  }
  const intBox = $('interview-fields');
  intBox.innerHTML = '';
  state.bootstrap.interview_prompts.forEach((p, idx) => {
    const wrap = document.createElement('div');
    wrap.style.marginBottom = '0.65rem';
    wrap.innerHTML = `<label for="int_q${idx + 1}" style="display:block;font-weight:600;margin-bottom:0.25rem;">${p}</label><textarea id="int_q${idx + 1}" name="int_q${idx + 1}" rows="2" placeholder="主试简记要点…"></textarea>`;
    intBox.appendChild(wrap);
  });
}

async function refreshSessionList() {
  const data = await api('/api/bootstrap');
  state.bootstrap = data;
  $('guidance-box').innerHTML = data.guidance.map((p) => `<p style="margin:0.35rem 0;">${p}</p>`).join('');
  const list = $('session-list');
  list.innerHTML = '';
  if (!data.sessions.length) {
    list.innerHTML = '<div class="muted">暂无已有会话，可在下方新建或从电脑后台创建。</div>';
    return;
  }
  for (const s of data.sessions) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ghost';
    btn.style.textAlign = 'left';
    btn.textContent = `${s.participant_id} ｜ 阶段 ${s.phase} ｜ 轮次 ${s.current_trial_index} ｜ ${s.session_id}`;
    btn.onclick = () => connectSession(s.session_id);
    list.appendChild(btn);
  }
}

// ---------- Wire DOM Events ----------
$('btn-unlock-audio').onclick = () => {
  showAlert('');
  unlockAndPreloadAudio().catch((err) => showAlert(err.message));
};
$('btn-refresh-sessions').onclick = () => void refreshSessionList();
$('btn-create-session').onclick = async () => {
  showAlert('');
  try {
    const pid = $('new-pid').value;
    const res = await api('/api/sessions', 'POST', { participant_id: pid });
    connectSession(res.session.session_id);
  } catch (err) {
    showAlert(err.message);
  }
};
$('btn-switch-session').onclick = () => {
  stopDemo();
  stopAllScheduledAudio();
  if (state.sse) state.sse.close();
  state.sessionId = null;
  state.view = null;
  $('view-active').classList.add('hidden');
  $('view-select').classList.remove('hidden');
  void refreshSessionList();
};
$('btn-test-audio').onclick = async () => {
  blessAudioSync();
  showAlert('');
  try {
    if (!state.audioReady) await unlockAndPreloadAudio();
    playBufferNow('digit_3');
    showAlert('已播放数字“三”。如仍未听到声音，请调大手机媒体音量，并确认手机蓝牙没有误连耳机或眼镜音频。', 'ok');
    if (state.sessionId) {
      api(`/api/sessions/${encodeURIComponent(state.sessionId)}/prep-check`, 'POST', {
        check: 'audio_tested',
        value: true,
        clock: nowClock(),
      }).catch(() => {});
    }
  } catch (err) {
    showAlert(`试播失败：${err.message}`, 'danger');
  }
};
$('btn-test-glasses').onclick = async () => {
  showAlert('');
  try {
    await api('/api/glasses/test', 'POST', { session_id: state.sessionId, stimulus_id: 'MH2-P0' });
    if (state.sessionId) {
      await api(`/api/sessions/${encodeURIComponent(state.sessionId)}/prep-check`, 'POST', {
        check: 'glasses_tested',
        value: true,
        clock: nowClock(),
      });
    }
  } catch (err) {
    showAlert(err.message);
  }
};
$('btn-test-dismiss').onclick = async () => {
  if (!state.sessionId) return;
  await api(`/api/sessions/${encodeURIComponent(state.sessionId)}/glasses/dismiss`, 'POST', {
    reason: 'manual_prep_dismiss',
    clock: nowClock(),
  }).catch(() => {});
};
$('btn-run-demo').onclick = async () => {
  blessAudioSync();
  if (!state.audioReady) {
    try {
      await unlockAndPreloadAudio();
    } catch (err) {
      showAlert(err.message, 'danger');
      return;
    }
  }
  runStationaryDemo();
};
$('btn-stop-demo').onclick = () => stopDemo();
$('btn-enter-practice').onclick = async () => {
  stopDemo();
  if (!state.audioReady) {
    try {
      await unlockAndPreloadAudio();
    } catch (err) {
      showAlert(err.message);
      return;
    }
  }
  const v = await api(`/api/sessions/${encodeURIComponent(state.sessionId)}/enter-context`, 'POST', { trial_index: 0 });
  applyView(v);
};

$('btn-start-trial').onclick = async () => {
  blessAudioSync();
  showAlert('');
  try {
    if (!state.audioReady) await unlockAndPreloadAudio();
    if (state.audioCtx && state.audioCtx.state === 'suspended') await state.audioCtx.resume().catch(() => {});
    await requestWakeLock();
    const v = await api(`/api/sessions/${encodeURIComponent(state.sessionId)}/trial/start`, 'POST', {
      clock: nowClock(),
    });
    applyView(v);
    startStage1AudioScheduler(v);
  } catch (err) {
    showAlert(err.message);
  }
};

$('btn-manual-y').onclick = () => {
  void handleKeyEvent({ code: 'KeyY', key: 'y', repeat: false, target: null, preventDefault() {} }, 'down');
};
$('btn-manual-n-continue').onclick = () => {
  state.nKeyHeld = false;
  state.nReleasedSinceUnlock = true;
  void handleKeyEvent({ code: 'KeyN', key: 'n', repeat: false, target: null, preventDefault() {} }, 'down');
};

$('btn-emg-pause').onclick = async () => {
  stopAllScheduledAudio();
  const v = await api(`/api/sessions/${encodeURIComponent(state.sessionId)}/trial/pause`, 'POST', {
    reason: 'experimenter_pause',
    note: '主试手动暂停',
    clock: nowClock(),
  });
  applyView(v);
};
$('btn-emg-stop-flag').onclick = async () => {
  const note = window.prompt('请输入现场异常备注（例如：主动停步 / 走偏 / 路人干扰）：', '主动停步');
  if (note === null) return;
  const v = await api(`/api/sessions/${encodeURIComponent(state.sessionId)}/trial/anomaly`, 'POST', {
    kind: 'field_behavior',
    note,
    clock: nowClock(),
  });
  applyView(v);
};
$('btn-emg-keypad-toggle').onclick = async () => {
  const next = !Boolean(state.view?.keypad_disconnected);
  const v = await api(`/api/sessions/${encodeURIComponent(state.sessionId)}/keypad-connection`, 'POST', {
    disconnected: next,
    note: next ? '主试标记蓝牙手柄断连' : '主试标记蓝牙手柄恢复连接',
    clock: nowClock(),
  });
  applyView(v);
};
$('btn-emg-abort').onclick = async () => {
  if (!window.confirm('确认安全终止本轮并停止音频？')) return;
  stopAllScheduledAudio();
  const v = await api(`/api/sessions/${encodeURIComponent(state.sessionId)}/trial/pause`, 'POST', {
    reason: 'experimenter_abort_request',
    note: '主试点击安全终止进入确认页',
    clock: nowClock(),
  });
  applyView(v);
};

$('btn-abort-retry').onclick = async () => {
  stopAllScheduledAudio();
  const v = await api(`/api/sessions/${encodeURIComponent(state.sessionId)}/trial/abort`, 'POST', {
    note: '暂停后作废重测本轮',
    go_to_eval: false,
    clock: nowClock(),
  });
  applyView(v);
};
$('btn-abort-eval').onclick = async () => {
  stopAllScheduledAudio();
  const v = await api(`/api/sessions/${encodeURIComponent(state.sessionId)}/trial/abort`, 'POST', {
    note: '暂停后终止并进入评价',
    go_to_eval: true,
    clock: nowClock(),
  });
  applyView(v);
};

$('btn-timeout-override').onclick = async () => {
  const note = $('timeout-note').value;
  const v = await api(`/api/sessions/${encodeURIComponent(state.sessionId)}/trial/manual-unlock-after-timeout`, 'POST', {
    note,
    clock: nowClock(),
  });
  $('dialog-timeout').close();
  applyView(v);
};
$('btn-timeout-pause').onclick = async () => {
  stopAllScheduledAudio();
  const v = await api(`/api/sessions/${encodeURIComponent(state.sessionId)}/trial/pause`, 'POST', {
    reason: 'hide_timeout_unconfirmed_pause',
    note: '18 秒超时且无法确认眼镜通知已消失，主试暂停本轮',
    clock: nowClock(),
  });
  $('dialog-timeout').close();
  applyView(v);
};

$('form-eval1').onsubmit = async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const v = await api(`/api/sessions/${encodeURIComponent(state.sessionId)}/eval/part1`, 'POST', {
    q1_interference: Number(fd.get('q1')),
    q2_notice: fd.get('q2'),
    q2_1_choice: fd.get('q21') || null,
    clock: nowClock(),
  });
  applyView(v);
};

$('form-eval2').onsubmit = async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const v = await api(`/api/sessions/${encodeURIComponent(state.sessionId)}/eval/part2`, 'POST', {
    q3_acceptability: Number(fd.get('q3')),
    q4_preference: fd.get('q4'),
    clock: nowClock(),
  });
  applyView(v);
};

$('btn-finish-prac-fb').onclick = async () => {
  const v = await api(`/api/sessions/${encodeURIComponent(state.sessionId)}/practice-feedback-done`, 'POST', {});
  applyView(v);
};

$('form-tlx').onsubmit = async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const scores = {};
  for (const item of state.bootstrap.nasa_tlx_items) {
    scores[item.key] = Number(fd.get(`tlx_${item.key}`));
  }
  const interview_notes = {};
  state.bootstrap.interview_prompts.forEach((_, idx) => {
    interview_notes[`q${idx + 1}`] = String(fd.get(`int_q${idx + 1}`) || '').trim();
  });
  const v = await api(`/api/sessions/${encodeURIComponent(state.sessionId)}/nasa-tlx`, 'POST', {
    scores,
    interview_notes,
    clock: nowClock(),
  });
  applyView(v);
};

$('btn-done-back').onclick = () => $('btn-switch-session').click();

state.uiTickTimer = setInterval(updateWalkReadout, 150);
void refreshSessionList();
