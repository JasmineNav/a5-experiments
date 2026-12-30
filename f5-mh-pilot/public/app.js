import { MAX_AUDIO_BYTES, decodePcmWave, matchAudio, parseBank } from './bank.js';
import { elapsed, nextState, outcomes, startSession, summary } from './session.js';
import { getBank, getSession, listBanks, listSessions, openStorage, saveBank, saveSession } from './storage.js';
import { subtractionBanks } from './subtraction.js';
import { playClip, setPlaybackSession, stopPreview, stopVoice, unlockAudio } from './media.js';
import { strFromU8, strToU8, unzipSync, zipSync } from '/vendor/fflate.js';

const $ = id => document.getElementById(id);
const now = () => ({ at: new Date().toISOString(), tick: performance.now() });
const key = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
const statusLabels = { running: '进行中', paused: '已暂停', finished: '已结束' };
let db, session, context, clips, sampleAudio, nextTimer, dialogAction, wakeLock;
let busy = true, stale = false, savedSessions = [], banks = [], queue = Promise.resolve();

function message(text = '', error = false) {
  $('message').hidden = !text;
  $('message').textContent = text;
  $('message').toggleAttribute('data-error', error);
}

function enqueue(fn, user = false) {
  if (user && busy) return queue;
  busy = true;
  render();
  const work = queue.then(fn).catch(error => message(error?.message || '操作未完成，请重试。', true));
  queue = work;
  return work.then(() => {
    if (queue === work) { busy = false; render(); }
  });
}

function audioContext() {
  if (!context) {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) throw new Error('此浏览器不支持音频播放，请使用新版 Safari、Chrome 或 Edge。');
    context = new AudioContext();
  }
  return context;
}

async function validateAudio(questions, audio) {
  const ctx = audioContext();
  const files = new Map(audio);
  let pcmBytes = 0;
  const paths = [...new Set(questions.map(q => q.audio))];
  for (const path of paths) {
    const file = files.get(path);
    if (!(file?.byteLength || file?.size)) throw new Error(`音频文件缺失或为空：${path}`);
    let buffer;
    try {
      const bytes = file instanceof ArrayBuffer ? file : await file.arrayBuffer();
      // decodeAudioData 会分离输入，传入副本以保留本地题库及 PCM 兼容路径所需的原字节。
      try { buffer = await ctx.decodeAudioData(bytes.slice(0)); }
      catch (error) { if (!/\.wav$/i.test(path)) throw error; buffer = decodePcmWave(ctx, bytes); }
    }
    catch { throw new Error(`本机无法解码音频：${path}。可尝试改用 WAV 或 MP3。`); }
    if (!buffer.length || buffer.duration > 20) throw new Error(`音频须短于或等于 20 秒：${path}`);
    pcmBytes += buffer.length * buffer.numberOfChannels * 4;
    if (pcmBytes > 96 * 1024 * 1024) throw new Error('解码后的音频太大，请减少题数或使用单声道音频。');
  }
}

async function testAudio(playback) {
  try { await playback.started; }
  catch { throw new Error('浏览器未能开始试听，请保持页面在前台，再点一次「试听声音」。'); }
  message('正在试听示例语音…');
  if (await playback.ended !== 'ended') throw new Error('试听中断，请检查设备的音频输出后重试。');
  message('试听已结束。如果没听见，请检查媒体音量、静音和音频输出设备。');
}

function cancelNext() {
  clearTimeout(nextTimer);
  nextTimer = undefined;
}

async function commit(next) {
  const wasRunning = session?.status === 'running';
  try { session = await saveSession(db, next, session?.revision ?? 0); }
  catch (error) {
    cancelNext(); stopVoice(); releaseWakeLock(); stale = Boolean(session);
    throw new Error(`记录未保存：${error?.message || '本机存储不可用'}${stale ? '。请从「本机记录」重新打开任务。' : ''}`);
  }
  if (!wasRunning && session.status === 'running') void keepScreenAwake();
  if (wasRunning && session.status !== 'running') releaseWakeLock();
}

async function keepScreenAwake() {
  if (!navigator.wakeLock || document.hidden) return;
  try {
    const lock = await navigator.wakeLock.request('screen');
    if (session?.status === 'running' && !stale && !document.hidden) { releaseWakeLock(); wakeLock = lock; }
    else void lock.release();
  } catch { /* 有些 iPhone 设置或普通 HTTP 不提供保持亮屏。 */ }
}

function releaseWakeLock() {
  if (wakeLock) { void wakeLock.release().catch(() => {}); wakeLock = undefined; }
}

async function apply(action, time = now()) {
  const next = nextState(session, action, time);
  if (['pause', 'skip', 'finish'].includes(action.type)) { cancelNext(); stopVoice(); }
  await commit(next);
}

async function play(unlocked) {
  if (!session || stale || session.status !== 'running' || !['ready', 'answer'].includes(session.phase)) return;
  cancelNext();
  const { id, index } = session;
  await apply({ type: 'request_play' });
  const q = session.trials[index];
  const attempt = q.requested;
  let playback;
  try {
    if (unlocked && !(await unlocked)) throw new Error('设备未启用音频，请点击「播放当前题」重试。');
    if (document.hidden) throw new Error('请回到本页点击「播放当前题」。');
    const bytes = clips?.get(q.audio);
    if (!bytes) throw new Error('本机未载入当前题音频。');
    playback = playClip(bytes, q.audio);
    try { await playback.started; }
    catch { throw new Error('浏览器未能开始播报，请点击「播放当前题」重试。'); }
  } catch (error) {
    stopVoice();
    await apply({ type: 'play_failed', attempt, reason: error.message });
    message(error.message, true);
    return;
  }
  await apply({ type: 'play_started', attempt });
  void playback.ended.then(result => {
    if (result === 'stopped') return;
    const time = now();
    void enqueue(async () => {
      if (stale || session?.id !== id || session.index !== index || session.phase !== 'playing') return;
      if (result === 'ended') await apply({ type: 'play_ended', attempt }, time);
      else {
        const reason = '播报中断，请点击「播放当前题」重试。';
        await apply({ type: 'play_failed', attempt, reason }, time);
        message(reason, true);
      }
    });
  });
}

function scheduleNext(scoredAt) {
  if (!session.delayMs || session.phase !== 'ready') return;
  const { id, index, delayMs } = session;
  nextTimer = setTimeout(() => {
    nextTimer = undefined;
    void enqueue(async () => {
      if (session?.id === id && session.index === index && !document.hidden) await play();
    });
  }, Math.max(0, delayMs - (performance.now() - scoredAt)));
}

function pauseForBackground(reason) {
  if (session?.status !== 'running' || stale) return;
  cancelNext();
  const id = session.id;
  void enqueue(async () => {
    if (session?.id !== id || session.status !== 'running' || stale) return;
    await apply({ type: 'pause', reason });
    message('路线已暂停。请保持控制台在前台，回到页面后点「恢复」。');
  });
}

async function refreshBanks(selected = $('bank').value) {
  banks = await listBanks(db);
  $('bank').replaceChildren(new Option('请选择本机题库', ''), ...banks.map(bank => new Option(`${bank.bankId} · ${bank.title} · ${bank.count} 题`, bank.key)));
  if (banks.some(bank => bank.key === selected)) $('bank').value = selected;
}

function setBankDefaults() {
  const bank = banks.find(item => item.key === $('bank').value);
  $('bank-id').value = bank?.bankId ?? '';
  $('plan').value = Math.min(15, bank?.count ?? 15);
  $('plan').max = bank?.count ?? '';
}

async function refreshHistory() {
  const selected = $('saved').value;
  savedSessions = (await listSessions(db)).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  $('saved').replaceChildren(...savedSessions.map(s => new Option(`${s.participantId} / ${s.routeId} · ${statusLabels[s.status]} · ${new Date(s.startedAt).toLocaleString('zh-CN')}`, s.id)));
  if (savedSessions.some(s => s.id === selected)) $('saved').value = selected;
}

async function storeBank(parsed, audio, title, bankId, bankKey = key()) {
  if ([...audio.values()].reduce((total, file) => total + file.size, 0) > MAX_AUDIO_BYTES) throw new Error('题库音频合计不能超过 48 MB。');
  // 直接存音频字节，避免 Safari 持久化从网络或「文件」取得的 Blob 时失败。
  const localAudio = await Promise.all([...audio].map(async ([path, file]) => [path, await file.arrayBuffer()]));
  await validateAudio(parsed.questions, localAudio);
  const bank = { ...parsed, key: bankKey, bankId, title, audio: localAudio };
  try { await saveBank(db, bank); }
  catch (error) { throw new Error(`题库无法保存在本机：${error?.message || '本机存储不可用'}`); }
  await refreshBanks(bank.key);
  setBankDefaults();
  message(`已保存 ${bank.questions.length} 道题及音频，现在可以离线开始。`);
}

async function loadSubtractionBanks() {
  await refreshBanks();
  for (const [i, { id, title }] of subtractionBanks.entries()) {
    const bankKey = `builtin-${id}-v1`;
    if (banks.some(bank => bank.key === bankKey)) continue;
    message(`正在载入减法第 ${i + 1} 套（共 ${subtractionBanks.length} 套）…`);
    const response = await fetch(`/subtraction/${id}.zip`);
    if (!response.ok) throw new Error(`${title}载入失败，请联网后重试。`);
    const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
    if (!files['bank.json']) throw new Error(`${title}缺少题库文件。`);
    const parsed = parseBank(strFromU8(files['bank.json']), 'json');
    if (parsed.bankId !== id) throw new Error(`${title}的题库编号不匹配。`);
    const audio = new Map(parsed.questions.map(q => {
      if (!files[q.audio]?.length) throw new Error(`${title}缺少题目 ${q.id} 的音频。`);
      return [q.audio, new Blob([files[q.audio]])];
    }));
    await storeBank(parsed, audio, title, id, bankKey);
  }
  $('bank').value = `builtin-${subtractionBanks[0].id}-v1`;
  setBankDefaults();
  message('5 套减法题及音频已保存在本机，可离线使用。请在「本机题库」选择套题。');
}

async function fetchDemo(path) {
  const response = await fetch(`/demo/${path}`);
  if (!response.ok) throw new Error(`示例资源无法载入：${path}`);
  return response;
}

async function loadSample() {
  sampleAudio = await (await fetchDemo('audio/M01.wav')).arrayBuffer();
}

function showOfflineReadiness() {
  const worker = navigator.serviceWorker.controller;
  if (!worker) return;
  const channel = new MessageChannel();
  const timeout = setTimeout(() => channel.port1.close(), 2000);
  channel.port1.onmessage = ({ data }) => {
    clearTimeout(timeout);
    channel.port1.close();
    if (data === 'a5-mh-shell-v9' && worker === navigator.serviceWorker.controller) {
      $('offline').textContent = '已准备离线重开 · Safari 分享菜单可添加到主屏幕';
    }
  };
  worker.postMessage('a5-offline-version', [channel.port2]);
}

function formatTime(ms) {
  const seconds = Math.floor(ms / 1000);
  const two = value => String(value).padStart(2, '0');
  return `${two(Math.floor(seconds / 60))}:${two(seconds % 60)}`;
}

function renderTimer() { if (session) $('timer').value = formatTime(elapsed(session, performance.now())); }

function renderReviews() {
  const rows = session.trials.filter(q => q.original).map(q => {
    const row = document.createElement('div'); row.className = 'review-row';
    const text = document.createElement('p');
    text.textContent = `${q.id} · ${q.expression}｜原评：${outcomes[q.original.result]}${q.review ? `｜复核：${outcomes[q.review.result]}` : ''}`;
    const button = document.createElement('button'); button.type = 'button'; button.textContent = '复核'; button.disabled = busy || stale;
    button.addEventListener('click', () => promptAction({ type: 'review', questionId: q.id }, `复核 ${q.id}`, '', q.review?.result ?? q.original.result));
    row.append(text, button); return row;
  });
  $('review-list').replaceChildren(...rows);
  if (!rows.length) $('review-list').textContent = '没有已评分的题目。';
}

function render() {
  const active = session && session.status !== 'finished';
  const orphan = savedSessions.some(s => s.status !== 'finished');
  $('setup').hidden = Boolean(session) && !stale;
  $('run').hidden = !session || stale;
  $('history').hidden = !savedSessions.length || Boolean(active && !stale);
  $('open').disabled = busy;
  $('demo').disabled = !$('demo').dataset.ready || busy;
  $('subtraction-banks').disabled = !db || busy;
  $('audio-check').disabled = busy;
  $('import-form').querySelector('button').disabled = !db || busy;
  $('start').disabled = !db || busy || orphan || stale || !$('bank').value;
  $('start-hint').textContent = orphan ? '有一条未结束的路线，请从「本机记录」打开。' : '自动模式会在开始路线后播第一题，每道题播完后等实验员评分。';
  if (!session || stale) return;
  const paused = session.status === 'paused', running = session.status === 'running';
  const q = session.trials[session.index];
  $('run-heading').textContent = `路线${statusLabels[session.status]}`;
  $('meta').textContent = `${session.participantId} / ${session.routeId} · ${session.bankId}`;
  renderTimer();
  const { presented, correct, rate } = summary(session);
  $('presented').textContent = `${presented} / ${session.trials.length}`;
  $('correct').textContent = correct;
  $('rate').textContent = rate === null ? '—' : `${Math.round(rate * 1000) / 10}%`;
  $('question-panel').hidden = !active;
  $('phase').textContent = q ? `第 ${session.index + 1} / ${session.trials.length} 题 · ${q.id}` : '题目已处理完毕';
  $('question').textContent = q ? q.expression.replace('-', ' − ').replace('+', ' + ') : '可以继续记录路线';
  $('answer').textContent = !q ? '到达后确认目标房间，并结束路线。' : session.phase === 'answer' ? `标准答案：${q.answer}${paused ? ' · 恢复后评分' : ' · 等待作答并评分'}` :
    ['starting', 'playing'].includes(session.phase) ? '正在播报…' : nextTimer !== undefined ? '即将自动播报' : paused ? '路线已暂停' : '等待播报';
  $('play').hidden = !running || !['ready', 'answer'].includes(session.phase) || nextTimer !== undefined;
  $('play').textContent = session.phase === 'answer' ? '重播本题' : '播放当前题';
  $('play').classList.toggle('primary', session.phase !== 'answer');
  $('play').disabled = busy;
  $('scoring').hidden = !running || session.phase !== 'answer';
  $('scoring').querySelectorAll('button').forEach(button => { button.disabled = busy; });
  $('controls').hidden = !active;
  $('pause').textContent = paused ? '恢复' : '暂停';
  $('pause').disabled = busy;
  $('paused-audio-check').hidden = !paused;
  $('paused-audio-check').disabled = busy;
  $('pause-reason').hidden = !paused;
  $('pause-reason').disabled = busy;
  $('skip').disabled = busy || !q;
  $('stairs').textContent = session.stairOpen ? '离开楼梯' : '进入楼梯';
  $('stairs').disabled = busy;
  $('target').disabled = busy || Boolean(session.targetAt);
  $('markers').textContent = `${session.stairOpen ? '楼梯阶段中' : '未在楼梯阶段'} · ${session.targetAt ? '目标房间已确认' : '目标房间待确认'}`;
  $('finish').textContent = q ? '提前结束' : '完成任务';
  $('finish').classList.toggle('danger', Boolean(q));
  $('finish').disabled = busy;
  $('early-after-plan').hidden = Boolean(q);
  $('early-after-plan').disabled = busy;
  $('exports').hidden = Boolean(active);
  $('share').hidden = typeof navigator.canShare !== 'function' || typeof navigator.share !== 'function';
  $('reviews').hidden = Boolean(active);
  if (!active) renderReviews();
}

function promptAction(action, title, reason = '', review) {
  if (busy || stale) return;
  if (['skip', 'finish'].includes(action.type)) { cancelNext(); render(); }
  dialogAction = action;
  $('dialog-title').textContent = title;
  $('reason').value = reason;
  $('review-result-label').hidden = !review;
  if (review) $('review-result').value = review;
  $('action-dialog').showModal();
}

function exportFile(kind) {
  const { trials, events } = session.exports;
  const data = kind === 'zip' ? zipSync({ 'trials.csv': strToU8(trials), 'events.csv': strToU8(events) }) : kind === 'trials' ? trials : events;
  const prefix = [session.participantId, session.routeId].map(value => value.replace(/[^\p{L}\p{N}_-]/gu, '_')).join('-');
  const filename = `${prefix}-${session.id.slice(0, 8)}-${kind === 'zip' ? '数据.zip' : `${kind}.csv`}`;
  return new File([data], filename, { type: kind === 'zip' ? 'application/zip' : 'text/csv;charset=utf-8' });
}

function download(kind) {
  const file = exportFile(kind);
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url; link.download = file.name;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

async function finish(action) {
  await apply(action);
  message('逐题 CSV 和事件 CSV 已自动生成并保存在本机。若没有下载文件，请点「下载两个 CSV」。');
  try { download('zip'); } catch { /* CSV 已保存在本机，可手动下载。 */ }
  await refreshHistory();
}

$('bank').addEventListener('change', () => { setBankDefaults(); render(); });
for (const id of ['audio-check', 'paused-audio-check']) $(id).addEventListener('click', () => {
  if (busy) return;
  if (!sampleAudio) {
    message('正在准备试听音频…');
    void enqueue(async () => {
      await loadSample();
      message('试听音频已准备好，请再点一次「试听声音」。');
    }, true);
    return;
  }
  message('正在启动试听…');
  setPlaybackSession();
  const playback = playClip(sampleAudio, 'M01.wav', { preview: true });
  void enqueue(() => testAudio(playback), true);
});
$('demo').addEventListener('click', () => void enqueue(async () => {
  message('正在载入示例题库和语音…');
  const existing = banks.find(bank => bank.title === '内置普通话示例');
  if (existing) { $('bank').value = existing.key; setBankDefaults(); message('已选择本机示例题库。'); return; }
  const parsed = parseBank(await (await fetchDemo('bank.json')).text(), 'json');
  const audio = new Map(await Promise.all(parsed.questions.map(async q => [q.audio, await (await fetchDemo(q.audio)).blob()])));
  await storeBank(parsed, audio, '内置普通话示例', parsed.bankId);
}, true));
$('subtraction-banks').addEventListener('click', () => void enqueue(loadSubtractionBanks, true));
$('import-form').addEventListener('submit', e => {
  e.preventDefault();
  void enqueue(async () => {
    const file = $('bank-file').files[0];
    if (!file) throw new Error('请选择 CSV 或 JSON 题库文件。已保存的五套减法题可直接从「本机题库」选择。');
    if (!$('audio-files').files.length) throw new Error('请选择与题库配套的音频文件。');
    if (file.size > 1024 * 1024) throw new Error('题库文件不能超过 1 MB。');
    const parsed = parseBank(await file.text(), file.name.split('.').at(-1).toLowerCase());
    const title = file.name.replace(/\.(json|csv)$/i, '').slice(0, 64).trim() || '导入题库';
    message('正在校验题目和音频…');
    await storeBank(parsed, matchAudio(parsed.questions, $('audio-files').files), title, parsed.bankId || title);
    e.target.reset();
  }, true);
});
$('start-form').addEventListener('submit', e => {
  e.preventDefault();
  if (busy || $('start').disabled) return;
  const unlock = unlockAudio();
  const setup = { id: key(), participantId: $('participant').value, routeId: $('route').value, bankId: $('bank-id').value, plan: $('plan').valueAsNumber, delayMs: Number($('delay').value) };
  void enqueue(async () => {
    if (!(await unlock)) throw new Error('设备未启用音频，请在前台重试。');
    message('正在为本条路线预载音频…');
    const bank = await getBank(db, $('bank').value);
    if (!bank) throw new Error('请选择本机题库。');
    startSession(setup, bank, now()); // 先校验输入，预载完成后再启动路线计时。
    clips = new Map(bank.audio);
    if (document.hidden) throw new Error('请回到控制台后再开始路线。');
    await commit(startSession(setup, bank, now()));
    message();
    if (document.hidden) await apply({ type: 'pause', reason: '开始路线时控制台退到后台' });
    else if (setup.delayMs) await play();
  }, true);
});
$('play').addEventListener('click', () => { if (!busy) { const unlock = unlockAudio(); void enqueue(() => play(unlock), true); } });
$('scoring').addEventListener('click', e => {
  const result = e.target.closest('button')?.dataset.score;
  if (!result || busy) return;
  const time = now();
  void enqueue(async () => { await apply({ type: 'score', result }, time); message(); scheduleNext(time.tick); }, true);
});
$('pause').addEventListener('click', () => session.status === 'paused'
  ? promptAction({ type: 'resume' }, '恢复路线', '继续实验')
  : void enqueue(() => apply({ type: 'pause', reason: '实验员手动暂停' }), true));
$('pause-reason').addEventListener('click', () => promptAction({ type: 'pause_reason' }, '补记暂停原因'));
$('skip').addEventListener('click', () => promptAction({ type: 'skip' }, '跳过本题'));
$('stairs').addEventListener('click', () => void enqueue(() => apply({ type: session.stairOpen ? 'stair_end' : 'stair_start' }), true));
$('target').addEventListener('click', () => void enqueue(() => apply({ type: 'target' }), true));
$('finish').addEventListener('click', () => session.phase !== 'done'
  ? promptAction({ type: 'finish', early: true }, '提前结束路线')
  : void enqueue(() => finish({ type: 'finish', early: false }), true));
$('early-after-plan').addEventListener('click', () => promptAction({ type: 'finish', early: true }, '提前结束路线'));
$('cancel').addEventListener('click', () => $('action-dialog').close());
$('action-form').addEventListener('submit', e => {
  e.preventDefault();
  if (busy || stale || !$('reason').value.trim()) return;
  const action = { ...dialogAction, reason: $('reason').value, result: $('review-result').value };
  const unlock = action.type === 'resume' ? unlockAudio() : null;
  $('action-dialog').close();
  void enqueue(async () => {
    if (unlock && (!(await unlock) || document.hidden)) throw new Error('设备音频未就绪，请回到前台重试。');
    if (action.type === 'finish') await finish(action);
    else {
      await apply(action);
      message(action.type === 'review' ? '已保存复核结果并重新生成 CSV。' : action.type === 'pause_reason' ? '已保存暂停原因。' : '');
    }
  }, true);
});
for (const kind of ['zip', 'trials', 'events']) $(kind).addEventListener('click', () => download(kind));
$('share').addEventListener('click', async () => {
  try {
    const payload = { files: [exportFile('zip')] };
    if (navigator.canShare(payload)) await navigator.share(payload);
    else download('zip');
  } catch (error) {
    if (error.name !== 'AbortError') message('未能打开分享菜单，请点「下载两个 CSV」。', true);
  }
});
$('new').addEventListener('click', () => void enqueue(async () => { session = null; clips = null; await refreshHistory(); message(); }, true));
$('open').addEventListener('click', () => void enqueue(async () => {
  if (session && session.status !== 'finished' && !stale) return;
  const saved = await getSession(db, $('saved').value);
  if (!saved) throw new Error('找不到此路线。');
  let loaded = null;
  if (saved.status !== 'finished') {
    const bank = await getBank(db, saved.bankKey);
    if (!bank) throw new Error('本机缺少这条路线的音频题库。');
    loaded = new Map(bank.audio);
  }
  session = saved; clips = loaded; stale = false;
  if (saved.status === 'running') await apply({ type: 'recover' });
  message(saved.status !== 'finished' ? '已打开未结束的路线。请点「恢复」后继续。' : '');
}, true));
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  stopPreview();
  pauseForBackground('控制台退到后台或设备锁屏');
});
setInterval(renderTimer, 250);

try {
  db = await openStorage();
  await Promise.all([refreshBanks(), refreshHistory()]);
  void loadSample().catch(() => {});
  if (banks.length) { $('bank').value = banks[0].key; setBankDefaults(); }
  $('demo').dataset.ready = 'true';
  $('offline').textContent = '题库载入后，保持此页打开即可离线运行';
  if (window.isSecureContext && 'serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', showOfflineReadiness);
    void navigator.serviceWorker.register('/sw.js').then(showOfflineReadiness).catch(() => {});
  }
} catch (error) { message(`无法使用本机存储：${error.message}。请使用普通浏览窗口并允许站点保存数据。`, true); }
busy = false;
render();
