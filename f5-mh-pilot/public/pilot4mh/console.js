// A5 pilot4 MH01 实验员操作台（平板/手机/笔记本浏览器）。
// 先写本机（localStorage），再按 seq 顺序补传服务器；断网时照常操作，联网后自动补传。
import { reduce, formalNext, practiceNext, span, ROUTE_LABELS, RESULT_LABELS, CALC_END_LABELS, PARTICIPANT_PATTERN } from './core.js';

const LS = { content: 'a5mh:content', index: 'a5mh:sessions', events: id => `a5mh:s:${id}`, acked: id => `a5mh:a:${id}`, voice: 'a5mh:voice' };
const SYNC_MS = 3000;
const app = document.getElementById('app'), syncBar = document.getElementById('sync');
const hex = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2, '0')).join('');
// crypto.randomUUID 只在安全上下文可用；局域网 http 下改用 getRandomValues
const uid = () => { const h = hex(16); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`; };
const PAGE_ID = uid();
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = ms => { if (ms == null) return '—'; const s = Math.max(0, Math.floor(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

let content = null, site = null, contentHash = null, contentFromCache = false;
let session = null, st = null; // session = {id, events, acked}
const ui = { said: '', note: '', armed: null, correcting: null, corr: { result: null, said: '', reason: '' }, qn: {}, iv: {}, countdown: null, participant: '', experimenter: '', storageError: null };
const sync = { online: null, error: null, busy: false, last: null };
let tts = null; // 当前播报 {token, kind, i, done, timer, endedAt}
let ttsToken = 0;

// ---------- 本机存储 ----------
const readJson = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
function writeLocal(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); ui.storageError = null; return true; }
  catch (e) { ui.storageError = `本机保存失败（${e.name}）：请立即联网同步或下载备份，不要关闭页面。`; return false; }
}
const index = () => readJson(LS.index, []);
function persist() {
  writeLocal(LS.events(session.id), session.events);
  const list = index(); const item = list.find(x => x.id === session.id);
  const meta = { id: session.id, participant: st.participant, created_wall_ms: st.created.wall_ms, stage: st.stage, count: session.events.length };
  if (item) Object.assign(item, meta); else list.push(meta);
  writeLocal(LS.index, list);
}
function append(type, data = {}) {
  const e = { id: uid(), session_id: session.id, seq: session.events.length + 1, type, wall_ms: Date.now(), mono_ms: Math.round(performance.now() * 10) / 10, page_id: PAGE_ID, data };
  session.events.push(e); st = reduce(session.events); persist(); render(); setTimeout(syncAll, 0); return e;
}
function openSession(id) {
  const events = readJson(LS.events(id), null); if (!events?.length) return false;
  session = { id, events, acked: Number(localStorage.getItem(LS.acked(id)) ?? 0) }; st = reduce(events);
  if (location.hash !== `#s=${id}`) history.replaceState(null, '', `#s=${id}`);
  render(); return true;
}
function closeSession() { stopSpeech('leave'); clearCountdown(); session = null; st = null; history.replaceState(null, '', location.pathname); render(); }
function download(name, value) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 1)], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- 同步 ----------
async function postSync(id, events) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 6000);
  try {
    const r = await fetch('/api/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session_id: id, events }), signal: ctl.signal });
    const body = await r.json(); if (!r.ok) throw Object.assign(new Error(body.error ?? `HTTP ${r.status}`), { server: true }); return body;
  } finally { clearTimeout(t); }
}
async function syncAll() {
  if (sync.busy) return; sync.busy = true;
  try {
    let anyError = null, reached = false;
    for (const item of index()) {
      const events = session?.id === item.id ? session.events : readJson(LS.events(item.id), []);
      const acked = session?.id === item.id ? session.acked : Number(localStorage.getItem(LS.acked(item.id)) ?? 0);
      if (events.length <= acked) continue;
      try {
        const r = await postSync(item.id, events.filter(e => e.seq > acked).slice(0, 500)); reached = true;
        localStorage.setItem(LS.acked(item.id), String(r.acked_through));
        if (session?.id === item.id) session.acked = r.acked_through;
        if (r.error) anyError = `会话 ${item.participant}：${r.error}`;
      } catch (e) { if (e.server) { reached = true; anyError = e.message; } else { sync.online = false; break; } }
    }
    if (reached) sync.online = true;
    if (!reached && !pendingTotal()) { try { const r = await fetch('/api/health', { signal: AbortSignal.timeout(3000) }); sync.online = r.ok; } catch { sync.online = false; } }
    sync.error = anyError; sync.last = Date.now();
  } finally { sync.busy = false; renderSync(); }
}
function pendingTotal() {
  return index().reduce((n, item) => { const ev = session?.id === item.id ? session.events.length : (readJson(LS.events(item.id), []).length); const ack = session?.id === item.id ? session.acked : Number(localStorage.getItem(LS.acked(item.id)) ?? 0); return n + Math.max(0, ev - ack); }, 0);
}
function renderSync() {
  const pending = pendingTotal(); let cls = 'ok', text;
  if (ui.storageError) { cls = 'error'; text = ui.storageError; }
  else if (sync.error) { cls = 'error'; text = `上传出错：${sync.error}（记录仍保存在本机）`; }
  else if (pending) { cls = 'pending'; text = `${sync.online === false ? '离线' : '上传中'}：待上传 ${pending} 条，记录已保存在本机，联网后自动补传。离线时请不要刷新或关闭本页。`; }
  else if (sync.online === false) { cls = 'pending'; text = '离线：没有待上传的记录。离线时请不要刷新或关闭本页。'; }
  else text = '已全部上传到实验电脑 ✓';
  syncBar.className = `sync ${cls}`; syncBar.textContent = text + (contentFromCache ? '（材料来自本机缓存）' : '');
}
setInterval(syncAll, SYNC_MS);
addEventListener('online', () => void syncAll());
addEventListener('offline', () => { sync.online = false; renderSync(); });

// ---------- 语音 ----------
const synth = () => ('speechSynthesis' in window ? window.speechSynthesis : null);
function voices() { return synth()?.getVoices?.() ?? []; }
function pickVoice() {
  const all = voices(), saved = localStorage.getItem(LS.voice);
  return all.find(v => v.voiceURI === saved) ?? all.find(v => /^zh[-_]CN/i.test(v.lang) && v.localService) ?? all.find(v => /^zh[-_]CN/i.test(v.lang)) ?? all.find(v => /^(zh|cmn)/i.test(v.lang)) ?? null;
}
const voiceInfo = v => (v ? { name: v.name, lang: v.lang, local: v.localService, uri: v.voiceURI } : null);
if (synth()) synth().addEventListener?.('voiceschanged', () => { if (!session) render(); });
function say(text, onStart, onEnd) {
  const ss = synth(); if (!ss) { onEnd({ ok: false, error: 'unsupported' }); return () => {}; }
  ss.cancel();
  const u = new SpeechSynthesisUtterance(text); const v = pickVoice();
  u.lang = content.timing.tts_lang; if (v) u.voice = v; u.rate = content.timing.tts_rate;
  let done = false; const fin = r => { if (done) return; done = true; clearTimeout(timer); onEnd(r); };
  u.onstart = () => onStart(voiceInfo(v)); u.onend = () => fin({ ok: true }); u.onerror = ev => fin({ ok: false, error: ev.error ?? 'error' });
  const timer = setTimeout(() => fin({ ok: false, error: 'timeout' }), text.length * 400 + 5000); // 部分浏览器不触发 onend
  ss.speak(u);
  return () => { fin({ ok: false, error: 'cancelled', cancelled: true }); ss.cancel(); };
}
function questionsOf(kind) { return kind === 'practice' ? st.practice.questions : st.formal.questions; }
function speakQuestion(kind, i, replay, cause) {
  stopSpeech('restart'); clearCountdown();
  const q = questionsOf(kind)[i];
  append('q_play', { kind, i, replay, cause });
  const token = ++ttsToken; const cur = { token, kind, i, done: false, endedAt: null };
  tts = cur;
  cur.cancel = say(q.text, voice => { if (tts === cur) append('tts_start', { kind, i, voice }); }, r => {
    cur.done = true; cur.endedAt = performance.now();
    if (session) append('tts_end', { kind, i, ok: r.ok, ...(r.error ? { error: r.error } : {}), ...(r.cancelled ? { cancelled: true } : {}) });
  });
}
function stopSpeech() { if (tts && !tts.done) tts.cancel?.(); }

// ---------- 倒计时（记完对错后自动播下一题） ----------
function startCountdown(fn) {
  clearCountdown(); const ms = content.timing.auto_next_ms;
  ui.countdown = { until: performance.now() + ms, timer: setTimeout(() => { ui.countdown = null; fn(); }, ms), fn };
  render();
}
function clearCountdown() { if (ui.countdown) { clearTimeout(ui.countdown.timer); ui.countdown = null; } }
function skipCountdown() { const c = ui.countdown; if (!c) return; clearCountdown(); c.fn(); }

// ---------- 操作 ----------
const parseSaid = v => { const t = String(v ?? '').trim(); if (!t) return null; const n = Number(t); return Number.isFinite(n) ? n : t.slice(0, 20); };
function mark(kind, i, result) {
  if (questionsOf(kind)[i].mark) return;
  clearCountdown(); stopSpeech();
  append('q_mark', { kind, i, result, said: parseSaid(ui.said) }); ui.said = '';
  if (kind === 'formal') { const nx = formalNext(st); if (nx.kind === 'next' && !st.formal.paused) startCountdown(() => speakQuestion('formal', nx.i, false, 'auto')); }
  else { const nx = practiceNext(st); if (nx.kind === 'next') startCountdown(() => speakQuestion('practice', nx.i, false, 'auto')); }
}
function armed(key) {
  const now = Date.now();
  if (ui.armed?.key === key && ui.armed.until > now) { ui.armed = null; return true; }
  ui.armed = { key, until: now + content.timing.confirm_window_ms };
  setTimeout(() => { if (ui.armed?.key === key && ui.armed.until <= Date.now()) { ui.armed = null; render(); } }, content.timing.confirm_window_ms + 50);
  render(); return false;
}
function routeMark(m) {
  if (!armed(`route:${m}`)) return;
  const before = formalNext(st).kind;
  append('route', { mark: m });
  if (before !== 'ended' && formalNext(st).kind === 'ended') { clearCountdown(); stopSpeech(); render(); }
}
function voidRoute(id) {
  if (!armed(`void:${id}`)) return;
  const before = formalNext(st).kind;
  append('void_route', { target: id, reason: ui.note.trim() || '误按' }); ui.note = '';
  const nx = formalNext(st);
  if (before === 'ended' && nx.kind !== 'ended' && !st.formal.target2 && !st.formal.paused) {
    if (nx.kind === 'await') startCountdown(() => speakQuestion('formal', nx.i, true, 'resume_after_void'));
    else if (nx.kind === 'next') startCountdown(() => speakQuestion('formal', nx.i, false, 'resume_after_void'));
  }
  render();
}
function pause() { stopSpeech(); clearCountdown(); append('pause', {}); }
function resume() {
  append('resume', {});
  const nx = formalNext(st);
  if (nx.kind === 'await') speakQuestion('formal', nx.i, true, 'resume');
  else if (nx.kind === 'next') startCountdown(() => speakQuestion('formal', nx.i, false, 'resume'));
}
function saveCorrection() {
  const c = ui.correcting; if (!c || !ui.corr.result) return;
  append('correct_mark', { target: c, result: ui.corr.result, said: parseSaid(ui.corr.said), reason: ui.corr.reason.trim() });
  ui.correcting = null; ui.corr = { result: null, said: '', reason: '' }; render();
}
function createSession() {
  const participant = ui.participant.trim(), experimenter = ui.experimenter.trim();
  if (!PARTICIPANT_PATTERN.test(participant)) { alert('被试编号只能用字母、数字、下划线或短横线，例如 P01。'); return; }
  if (index().some(x => x.participant === participant) && !confirm(`本机已有被试 ${participant} 的记录，仍要新建吗？`)) return;
  const id = uid(); session = { id, events: [], acked: 0 };
  append('session_created', { participant, experimenter, content, site, content_hash: contentHash, voice: voiceInfo(pickVoice()), user_agent: navigator.userAgent, screen: `${screen.width}x${screen.height}`, content_from_cache: contentFromCache });
  history.replaceState(null, '', `#s=${id}`); ui.participant = ''; render();
}

// ---------- 页面 ----------
function elapsedNow() {
  const start = st?.formal?.start; if (!start) return null;
  return start.page_id === PAGE_ID ? performance.now() - start.mono_ms : Date.now() - start.wall_ms;
}
const btn = (act, label, { cls = '', disabled = false, arg = '' } = {}) => `<button data-act="${act}" data-arg="${esc(arg)}" class="${cls}"${disabled ? ' disabled' : ''}>${label}</button>`;
const armedCls = key => (ui.armed?.key === key && ui.armed.until > Date.now() ? 'armed' : '');

function viewHome() {
  const list = index().sort((a, b) => b.created_wall_ms - a.created_wall_ms);
  const vs = voices().filter(v => /^(zh|cmn)/i.test(v.lang)); const cur = pickVoice();
  return `<h1>A5 pilot4（2）MH01 · 实验员操作台</h1>
  <div class="card"><div class="muted">材料 ${esc(content.material_version)} · 现场位置 ${esc(site.site_version)}${site.measured ? '' : '（<span class="warn">尚未现场测量</span>）'} · 本 pilot 不连接眼镜、不呈现信息</div>
  <div class="route">${['start', 'target1', 'target2'].map((k, n) => `<div class="stop"><span class="muted">${['起点', '目标1', '目标2（终点）'][n]}</span><b>${esc(content.route[k].name)}</b><span class="muted">${esc(content.route[k].detail)}</span></div>`).join('')}</div></div>
  <div class="card"><h2>新建试次</h2>
  <label>被试编号</label><input data-field="participant" value="${esc(ui.participant)}" placeholder="例如 P01" autocomplete="off">
  <label>实验员（可不填）</label><input data-field="experimenter" value="${esc(ui.experimenter)}" autocomplete="off">
  <div class="muted small">路线 ${esc(content.route.id)}（${esc(content.route.task_id)} ${esc(content.route.title)}）· 条件：${esc(content.condition.label)} · 题库：${esc(content.bank.label)}</div>
  <label>播报语音（平板自带语音合成，用本机外放）</label>
  ${vs.length ? `<select data-field="voice">${vs.map(v => `<option value="${esc(v.voiceURI)}"${cur?.voiceURI === v.voiceURI ? ' selected' : ''}>${esc(v.name)}（${esc(v.lang)}${v.localService ? '，本地' : '，需联网'}）</option>`).join('')}</select>` : `<div class="warn">${synth() ? '暂未找到中文语音（有的浏览器稍后才列出；也可能需要在系统设置里下载中文语音）。' : '此浏览器不支持语音合成，请换用平板自带浏览器。'}</div>`}
  ${cur && !cur.localService ? '<div class="warn small">所选语音需要联网，断网时可能无法播报；请优先选「本地」语音。</div>' : ''}
  <div class="row">${btn('try-voice', '试听语音', { cls: 'secondary' })}${btn('create', '新建并进入情景', { cls: 'big' })}</div></div>
  <div class="card"><h2>本机记录</h2>${list.length ? `<ul class="records">${list.map(x => { const ack = Number(localStorage.getItem(LS.acked(x.id)) ?? 0); const p = Math.max(0, (x.count ?? 0) - ack); return `<li><span><b>${esc(x.participant)}</b> · ${new Date(x.created_wall_ms).toLocaleString('zh-CN', { hour12: false })} · ${esc(stageName(x.stage))} · ${p ? `<span class="warn">待上传 ${p} 条</span>` : '<span class="ok">已上传</span>'}</span>${btn('open', '继续', { arg: x.id })}${btn('backup', '下载备份', { cls: 'secondary', arg: x.id })}</li>`; }).join('')}</ul>` : '<div class="muted">还没有记录。</div>'}</div>`;
}
const stageName = s => ({ scenario: '情景导入', practice: '练习', formal: '正式任务', questionnaire: '问卷', interview: '访谈', done: '已完成' })[s] ?? s;

function header() {
  return `<div class="row"><h2>${esc(st.participant)} · ${esc(st.route_id)} ${esc(st.task_id)} · ${esc(stageName(st.stage))}${st.aborted ? ' <span class="bad">（已终止）</span>' : ''}</h2>
  ${btn('home', '返回首页', { cls: 'secondary' })}${btn('backup', '下载本机备份', { cls: 'secondary', arg: st.session_id })}</div>`;
}
function viewScenario() {
  const c = content, sc = c.scenario;
  return `${header()}<div class="card"><h2>情景导入（请被试阅读或由实验员读给被试）</h2><p><b>${esc(sc.time)}</b></p>${sc.paragraphs.map(p => `<p>${esc(p)}</p>`).join('')}
  <h3>任务要求</h3><ol>${sc.requirements.map(r => `<li>${esc(r)}</li>`).join('')}</ol><p>${esc(sc.closing)}</p></div>
  <div class="card row">${btn('stage', '进入练习', { cls: 'big', arg: 'practice' })}</div>`;
}
function questionPanel(kind) {
  const qs = questionsOf(kind); const nx = kind === 'practice' ? practiceNext(st) : formalNext(st);
  const total = qs.length; const paused = kind === 'formal' && st.formal.paused;
  if (nx.kind === 'ended') {
    const f = st.formal;
    return `<div class="card"><div class="status ok">计算已结束：${esc(CALC_END_LABELS[f.calc_end.reason])}</div><div>已记录 ${f.stats.marked} / ${total} 题，剩余 ${f.stats.remaining} 题${f.interrupted != null ? `；第 ${esc(f.questions[f.interrupted].no)} 题播报中被打断` : ''}。请被试继续寻路。</div></div>`;
  }
  if (nx.kind === 'finished') return `<div class="card"><div class="status ok">练习 ${total} 题已完成。</div><div class="row">${btn('practice-restart', '重新练习', { cls: 'secondary' })}</div></div>`;
  const i = nx.i; const q = qs[i]; const awaiting = nx.kind === 'await';
  const speaking = tts && !tts.done && tts.kind === kind && tts.i === i;
  let status;
  if (paused) status = '<span class="warn">已暂停</span>';
  else if (ui.countdown) status = `<span id="countdown">即将播放第 ${esc(q.no)} 题</span>`;
  else if (speaking) status = '正在播报…';
  else if (awaiting) status = `<span id="hint">等待被试作答</span>`;
  else status = `下一题：第 ${esc(q.no)} 题`;
  const lastTts = q.tts.at(-1); const ttsBad = lastTts?.type === 'tts_end' && !lastTts.data.ok && !lastTts.data.cancelled;
  return `<div class="card"><div class="row"><div class="status">${kind === 'practice' ? '练习' : '正式'} 第 ${esc(q.no)} 题（${i + 1} / ${total}）· ${status}</div></div>
  ${ttsBad ? `<div class="bad">语音播报失败（${esc(lastTts.data.error)}）：请重播；仍不行就由实验员读题，并在备注里记一笔。</div>` : ''}
  <div class="qtext">${esc(q.text)}</div><div>正确答案：<span class="answer">${esc(q.answer)}</span></div>
  ${awaiting ? `<label>被试说的数（可不填）</label><input data-field="said" inputmode="numeric" value="${esc(ui.said)}" autocomplete="off">
  <div class="grid3">${btn('mark', '正确', { cls: 'big correct', arg: `${kind}:${i}:correct`, disabled: paused })}${btn('mark', '错误', { cls: 'big wrong', arg: `${kind}:${i}:wrong`, disabled: paused })}${btn('mark', '未作答', { cls: 'big none', arg: `${kind}:${i}:none`, disabled: paused })}</div>
  <div class="row">${btn('play', speaking ? '重新播报' : '重播本题', { cls: 'secondary', arg: `${kind}:${i}:replay`, disabled: paused })}</div>`
    : ui.countdown ? `<div class="row">${btn('skip-countdown', '立即播放下一题', { cls: 'secondary' })}</div>`
      : `<div class="row">${btn('play', `播放第 ${esc(q.no)} 题`, { cls: 'big', arg: `${kind}:${i}:${i === 0 ? 'start' : 'manual'}`, disabled: paused })}</div>`}</div>`;
}
function viewPractice() {
  return `${header()}<div class="card"><h2>${esc(content.practice.title)}</h2><div class="muted">${esc(content.practice.instruction)}（第 ${st.practice.attempt} 轮）</div></div>
  ${questionPanel('practice')}
  <div class="card row">${btn('practice-restart', '重新练习', { cls: 'secondary' })}${btn('stage', '练习结束，进入正式任务', { arg: 'formal' })}</div>`;
}
function viewPreStart() {
  return `${header()}<div class="card"><h2>正式任务：${esc(content.route.task_id)} ${esc(content.route.title)}</h2>
  <div class="route">${['start', 'target1', 'target2'].map((k, n) => `<div class="stop"><span class="muted">${['起点', '目标1', '目标2（终点）'][n]}</span><b>${esc(content.route[k].name)}</b><span class="muted">${esc(content.route[k].detail)}</span></div>`).join('')}</div>
  <p class="muted">${esc(content.route.path_hint)}</p>${siteNote()}
  <p>按下「出发」后开始计时并播放第 1 题。之后每记录一题，${content.timing.auto_next_ms / 1000} 秒后自动播放下一题。</p></div>
  <div class="card row">${btn('start', '出发（开始计时并播放第 1 题）', { cls: 'big' })}</div>`;
}
const siteNote = () => `<div class="small muted">${esc(site.t0_spot.label)}：${esc(site.t0_spot.description)}<br>${esc(site.flat_entry.label)}：${esc(site.flat_entry.description)}</div>`;
function routeButtons() {
  const f = st.formal, done = m => f.route.find(r => r.mark === m && !r.voided);
  const ended = !!f.target2;
  const can = { t0_spot: !ended, target1: !ended, flat_entry: !ended && !!f.target1, direction: !ended && !!f.target1, target2: !ended };
  const label = m => ({ t0_spot: `到达 ${esc(site.t0_spot.label)}（T0）`, target1: `到达目标1 ${esc(content.route.target1.name)}`, flat_entry: `进入${esc(site.flat_entry.label)}`, direction: '目标方向已确认', target2: `到达目标2 ${esc(content.route.target2.name)}` })[m];
  return `<div class="grid5">${['t0_spot', 'target1', 'flat_entry', 'direction', 'target2'].map(m => {
    const d = done(m); const a = armedCls(`route:${m}`);
    return d ? btn('noop', `${label(m)} ✓ ${fmt(span(f.start, d.event))}`, { cls: 'done', disabled: true }) : btn('route', a ? '再点一次确认' : label(m), { cls: `big ${a}`, arg: m, disabled: !can[m] });
  }).join('')}</div><div class="muted small">路线按钮需连点两次确认（${content.timing.confirm_window_ms / 1000} 秒内），防止误按。平直路段与方向确认在到达目标1后才可用。</div>`;
}
function momentsPanel() {
  const m = st.formal.moments;
  return `<div class="small">候选时刻（只记录，不呈现信息）：
  T0 ${m.T0 ? `✓ ${fmt(m.T0.ms)}（计算${m.T0.during_calc ? '进行中' : '<span class="warn">已结束</span>'}）` : '—'} ·
  T1 ${m.T1 ? `✓ ${fmt(m.T1.ms)}` : '—'} ·
  T2 ${m.T2 ? `✓ ${fmt(m.T2.ms)}` : `未满足：${esc(m.T2_unmet.join('、'))}`}</div>`;
}
function recordsPanel() {
  const f = st.formal; const items = [];
  for (const q of f.questions) if (q.mark) items.push({ seq: q.mark.seq, html: correctionRow(q) });
  for (const r of f.route) items.push({ seq: r.event.seq, html: `<li><span class="${r.voided ? 'voided' : ''}">${fmt(span(f.start, r.event))} ${esc(ROUTE_LABELS[r.mark])}${r.voided ? `（已撤销：${esc(r.voided.data.reason)}）` : ''}</span>${r.voided ? '' : btn('void', armedCls(`void:${r.event.id}`) ? '再点一次撤销' : '撤销（误按）', { cls: `secondary ${armedCls(`void:${r.event.id}`)}`, arg: r.event.id })}</li>` });
  for (const n of st.notes) items.push({ seq: n.seq, html: `<li><span>${fmt(span(f.start, n))} 备注：${esc(n.data.text)}</span></li>` });
  items.sort((a, b) => b.seq - a.seq);
  return `<div class="card"><h3>记录（最新在上；更正和撤销会保留原记录）</h3><ul class="records">${items.map(x => x.html).join('') || '<li class="muted">暂无</li>'}</ul></div>`;
}
function correctionRow(q) {
  const f = st.formal; const fm = q.final; const orig = q.mark.data;
  const text = `${fmt(span(f.start, q.mark))} 第 ${esc(q.no)} 题：${esc(RESULT_LABELS[fm.result])}${fm.said != null ? `（说 ${esc(fm.said)}）` : ''}${q.corrections.length ? ` <span class="warn">已更正，原为 ${esc(RESULT_LABELS[orig.result])}${orig.said != null ? `（说 ${esc(orig.said)}）` : ''}</span>` : ''}`;
  if (ui.correcting !== q.mark.id) return `<li><span>${text}</span>${btn('correct-open', '更正', { cls: 'secondary', arg: q.mark.id })}</li>`;
  return `<li><span>${text}</span></li><li><div class="grid3">${['correct', 'wrong', 'none'].map(r => btn('corr-result', RESULT_LABELS[r], { cls: `${r} ${ui.corr.result === r ? 'armed' : ''}`, arg: r })).join('')}</div>
  <label>被试说的数（可不填）</label><input data-field="corr.said" inputmode="numeric" value="${esc(ui.corr.said)}"><label>更正原因（可不填）</label><input data-field="corr.reason" value="${esc(ui.corr.reason)}">
  <div class="row">${btn('corr-save', '保存更正', { disabled: !ui.corr.result })}${btn('corr-cancel', '取消', { cls: 'secondary' })}</div></li>`;
}
function viewFormal() {
  if (!st.formal) return viewPreStart();
  const f = st.formal;
  const arrived = !!f.target2;
  return `${header()}
  <div class="card row"><div><span class="muted">已用时</span> <span id="clock" class="clock">${fmt(elapsedNow())}</span></div>
  <div>${f.paused ? btn('resume', '继续', { cls: 'big' }) : btn('pause', '安全暂停', { cls: 'big danger', disabled: arrived })}</div></div>
  ${f.paused ? '<div class="paused-banner">已暂停：语音和自动播放已停止。确认安全后按「继续」（未作答的题会重播）。</div>' : ''}
  ${arrived ? `<div class="card"><div class="status ok">已到达终点 ${esc(content.route.target2.name)}（${fmt(span(f.start, f.target2))}）</div><div>已记录 ${f.stats.marked} 题，剩余 ${f.stats.remaining} 题，正确 ${f.stats.correct} 题。确认记录无误后交给被试填问卷。</div><div class="row">${btn('stage', '进入问卷（交给被试）', { cls: 'big', arg: 'questionnaire' })}</div></div>` : questionPanel('formal')}
  <div class="card"><h3>路线事件</h3>${routeButtons()}${siteNote()}${momentsPanel()}</div>
  <div class="card"><label>备注 / 异常记录（也用作撤销或终止的原因）</label><div class="row"><input data-field="note" value="${esc(ui.note)}" autocomplete="off">${btn('note', '记录备注', { cls: 'secondary' })}${btn('abort', armedCls('abort') ? '再点一次终止' : '终止本试次', { cls: `danger ${armedCls('abort')}` })}</div></div>
  ${recordsPanel()}`;
}
function viewQuestionnaire() {
  const qn = content.questionnaire; const complete = qn.items.every(i => ui.qn[i.key]);
  return `<h1>${esc(qn.title)}</h1><div class="card">${esc(qn.instruction)}</div>
  ${qn.items.map(i => { const a = i.anchors ?? qn.anchors; return `<div class="card"><h3>${esc(i.name)}</h3><div>${esc(i.text)}</div><div class="grid7">${a.map((t, n) => btn('qn', `${n + 1}<br><span class="small">${esc(t)}</span>`, { cls: ui.qn[i.key] === n + 1 ? 'sel' : 'secondary', arg: `${i.key}:${n + 1}` })).join('')}</div></div>`; }).join('')}
  <div class="card row">${btn('qn-submit', complete ? '提交' : '请先完成全部题目', { cls: 'big', disabled: !complete })}</div>`;
}
function viewInterview() {
  const iv = content.interview;
  return `${header()}<div class="card"><h2>${esc(iv.title)}</h2><div class="warn small">${esc(iv.note)}</div></div>
  ${iv.outline.map(o => `<div class="card"><label>${esc(o.text)}</label><textarea data-field="iv.${esc(o.key)}">${esc(ui.iv[o.key] ?? '')}</textarea></div>`).join('')}
  <div class="card"><label>其他记录</label><textarea data-field="iv.notes">${esc(ui.iv.notes ?? '')}</textarea></div>
  <div class="card row">${btn('iv-save', '保存访谈并结束', { cls: 'big' })}</div>`;
}
function viewDone() {
  const f = st.formal, s = f?.stats;
  return `${header()}<div class="card"><h2>${st.aborted ? '本试次已终止' : '本试次完成'}</h2>
  ${s ? `<div>记录 ${s.marked} / ${s.total} 题，剩余 ${s.remaining} 题；正确 ${s.correct}、错误 ${s.wrong}、未作答 ${s.none}；正确率 ${s.accuracy == null ? '—' : `${Math.round(s.accuracy * 100)}%`}；重播 ${s.replays} 次。</div>
  <div>计算结束：${s.calc_end_reason ? `${esc(CALC_END_LABELS[s.calc_end_reason])}，${fmt(s.calc_end_ms)}` : '—'}；到达目标1 ${fmt(s.target1_ms)}；到达终点 ${fmt(s.target2_ms)}；计算结束到终点 ${s.calc_end_to_target2_ms == null ? '—' : `${(s.calc_end_to_target2_ms / 1000).toFixed(1)} 秒`}。</div>
  <div>T0 ${f.moments.T0 ? fmt(f.moments.T0.ms) : '—'} · T1 ${f.moments.T1 ? fmt(f.moments.T1.ms) : '—'} · T2 ${f.moments.T2 ? `${fmt(f.moments.T2.ms)}（距终点 ${(f.moments.T2.window_ms / 1000).toFixed(1)} 秒）` : `未触发：${esc(f.moments.T2_unmet.join('、'))}`}</div>` : '<div>未开始正式任务。</div>'}
  <p class="muted">请确认顶部显示「已全部上传」后再关闭页面。</p></div>`;
}
function render() {
  if (!content) return;
  const active = document.activeElement?.dataset?.field;
  if (!session) app.innerHTML = viewHome();
  else app.innerHTML = { scenario: viewScenario, practice: viewPractice, formal: viewFormal, questionnaire: viewQuestionnaire, interview: viewInterview, done: viewDone }[st.stage]();
  if (active) { const el = app.querySelector(`[data-field="${active}"]`); if (el) { el.focus(); if (el.setSelectionRange && typeof el.value === 'string') el.setSelectionRange(el.value.length, el.value.length); } }
  renderSync();
}
// 每 250ms 只更新计时、倒计时与未作答提示，不重绘整页
setInterval(() => {
  const clock = document.getElementById('clock'); if (clock && st?.formal) clock.textContent = fmt(elapsedNow());
  const cd = document.getElementById('countdown'); if (cd && ui.countdown) cd.textContent = `${Math.max(0, (ui.countdown.until - performance.now()) / 1000).toFixed(1)} 秒后播放下一题`;
  const hint = document.getElementById('hint');
  if (hint && tts?.done && tts.endedAt != null) { const w = performance.now() - tts.endedAt; hint.textContent = w > content.timing.no_answer_hint_ms ? `等待作答 ${Math.floor(w / 1000)} 秒：可判「未作答」` : '等待被试作答'; hint.className = w > content.timing.no_answer_hint_ms ? 'warn' : ''; }
}, 250);

app.addEventListener('input', e => {
  const f = e.target.dataset?.field; if (!f) return;
  if (f.startsWith('iv.')) ui.iv[f.slice(3)] = e.target.value;
  else if (f === 'corr.said') ui.corr.said = e.target.value; else if (f === 'corr.reason') ui.corr.reason = e.target.value;
  else if (f === 'voice') { localStorage.setItem(LS.voice, e.target.value); render(); }
  else ui[f] = e.target.value;
});
app.addEventListener('change', e => { if (e.target.dataset?.field === 'voice') { localStorage.setItem(LS.voice, e.target.value); render(); } });
app.addEventListener('click', e => {
  const b = e.target.closest('button[data-act]'); if (!b || b.disabled) return;
  const act = b.dataset.act, arg = b.dataset.arg;
  const [kind, i, extra] = arg.split(':');
  switch (act) {
    case 'create': return createSession();
    case 'try-voice': return void say('第一批已有28份，再补17份，一共多少份？', () => {}, () => {});
    case 'open': return void openSession(arg);
    case 'home': return closeSession();
    case 'backup': { const ev = session?.id === arg ? session.events : readJson(LS.events(arg), []); return download(`mh-pilot4-backup-${ev[0]?.data.participant ?? 'x'}-${arg.slice(0, 8)}.json`, { session_id: arg, events: ev }); }
    case 'stage': clearCountdown(); stopSpeech(); return void append('stage', { to: arg });
    case 'practice-restart': clearCountdown(); stopSpeech(); return void append('practice_restart', {});
    case 'start': if (!st.formal) { append('trial_start', {}); speakQuestion('formal', 0, false, 'start'); } return;
    case 'play': return speakQuestion(kind, Number(i), extra === 'replay', extra);
    case 'mark': return mark(kind, Number(i), extra);
    case 'skip-countdown': return skipCountdown();
    case 'route': return routeMark(arg);
    case 'void': return voidRoute(arg);
    case 'pause': return pause();
    case 'resume': return resume();
    case 'note': if (ui.note.trim()) { const t = ui.note.trim(); ui.note = ''; append('note', { text: t }); } return;
    case 'abort': if (armed('abort')) { clearCountdown(); stopSpeech(); append('abort', { reason: ui.note.trim() || '实验员终止' }); ui.note = ''; } return;
    case 'correct-open': ui.correcting = arg; ui.corr = { result: null, said: '', reason: '' }; return render();
    case 'corr-result': ui.corr.result = arg; return render();
    case 'corr-save': return saveCorrection();
    case 'corr-cancel': ui.correcting = null; return render();
    case 'qn': ui.qn[kind] = Number(i); return render();
    case 'qn-submit': append('questionnaire', { scale: content.questionnaire.scale, answers: { ...ui.qn } }); ui.qn = {}; return void append('stage', { to: 'interview' });
    case 'iv-save': append('interview', { answers: { ...ui.iv }, outline_is_placeholder: true }); ui.iv = {}; return void append('stage', { to: 'done' });
  }
});

// ---------- 启动 ----------
async function boot() {
  try {
    const r = await fetch('/api/content', { signal: AbortSignal.timeout(4000) }); if (!r.ok) throw new Error();
    const body = await r.json(); ({ content, site } = body); contentHash = body.content_hash; writeLocal(LS.content, body); sync.online = true;
  } catch {
    const cached = readJson(LS.content, null);
    if (!cached) { app.innerHTML = '<div class="card bad">无法连接实验电脑，本机也没有缓存的材料。请先在联网状态下打开本页一次。</div>'; syncBar.textContent = '离线'; return; }
    ({ content, site } = cached); contentHash = cached.content_hash; contentFromCache = true; sync.online = false;
  }
  const m = /^#s=([A-Za-z0-9-]+)$/.exec(location.hash);
  if (!(m && openSession(m[1]))) render();
  void syncAll();
}
void boot();
