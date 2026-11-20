// A5 ML pilot（11.20，动态低负荷）实验员操作台（平板/手机/笔记本浏览器）。
// 先写本机（localStorage），再按 seq 顺序立即上传实验电脑；眼镜信息由实验电脑在收到触发事件时发送
// （T0 出发后满 30 秒、不含暂停，由本页自动记录；T1 到达目标1；T2 距目标5米）。没有计算题、没有语音播报。
import { reduce, scaleStep, span, conditionsFor, activeMs, t0Wait, ROUTE_LABELS, SEGMENT_LABELS, PARTICIPANT_PATTERN } from './core.js';

const LS = { content: 'a5ml1120:content', index: 'a5ml1120:sessions', events: id => `a5ml1120:s:${id}`, acked: id => `a5ml1120:a:${id}` };
const SYNC_MS = 2000;
const app = document.getElementById('app'), syncBar = document.getElementById('sync');
const hex = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2, '0')).join('');
const uid = () => { const h = hex(16); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`; };
const PAGE_ID = uid();
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = ms => { if (ms == null) return '—'; const s = Math.max(0, Math.floor(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
const fmt1 = ms => (ms == null ? '—' : `${(ms / 1000).toFixed(1)} 秒`);
const TIMING_TEXT = { T0: 'T0 出发后满 30 秒（不含暂停）自动发送', T1: 'T1 按「到达目标1」时发送', T2: 'T2 按「距目标5米」时发送' };
const STATUS_TEXT = { send_requested: '发送中', accepted: '已发出', unacknowledged: '已发出（无回执）', unknown: '状态未知（实验电脑重启）', failed: '发送失败', not_sent: '未发出', not_triggered: '未触发' };

let content = null, site = null, contentHash = null, contentFromCache = false;
let session = null, st = null;
const ui = { note: '', armed: null, comp: {}, inter: {}, work: {}, iv: {}, participant: '', experimenter: '', storageError: null, planning: false, planAsk: false, planError: null };
const sync = { online: null, error: null, busy: false, again: false, last: null };
const glasses = { messages: [], at: null, error: null };
let t0Timer = null;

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
  const meta = { id: session.id, participant: st.participant, created_wall_ms: st.created.wall_ms, stage: st.stage, current: st.current, count: session.events.length };
  if (item) Object.assign(item, meta); else list.push(meta);
  writeLocal(LS.index, list);
}
function append(type, data = {}) {
  const e = { id: uid(), session_id: session.id, seq: session.events.length + 1, type, wall_ms: Date.now(), mono_ms: Math.round(performance.now() * 10) / 10, page_id: PAGE_ID, data };
  session.events.push(e); st = reduce(session.events); persist(); render(); armT0(); void syncAll(); return e;
}
function openSession(id) {
  const events = readJson(LS.events(id), null); if (!events?.length) return false;
  session = { id, events, acked: Number(localStorage.getItem(LS.acked(id)) ?? 0) }; st = reduce(events);
  if (location.hash !== `#s=${id}`) history.replaceState(null, '', `#s=${id}`);
  render(); armT0(); void pollGlasses(); return true;
}
function closeSession() { disarmT0(); session = null; st = null; history.replaceState(null, '', location.pathname); render(); }
function download(name, value) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 1)], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- T0：出发后满 30 秒（不含暂停）自动记录 ----------
const nowPoint = () => ({ page_id: PAGE_ID, mono_ms: performance.now(), wall_ms: Date.now(), seq: Number.MAX_SAFE_INTEGER });
function disarmT0() { if (t0Timer) { clearTimeout(t0Timer); t0Timer = null; } }
/** 按当前状态重新计时：还差多少毫秒（不含暂停）满 30 秒；到点时再核对一次，满了就记录 t0_due（实验电脑据此发送 T0 信息）。 */
function armT0() {
  disarmT0();
  if (!session || st?.stage !== 'task' || st.current < 0) return;
  const t = st.tasks[st.current]; const wait = t0Wait(st, t, nowPoint());
  if (wait == null) return;
  t0Timer = setTimeout(fireT0, Math.max(0, wait));
}
function fireT0() {
  t0Timer = null;
  if (!session || st?.stage !== 'task') return;
  const t = st.tasks[st.current]; const now = nowPoint(); const wait = t0Wait(st, t, now);
  if (wait == null) return;
  if (wait > 0) { t0Timer = setTimeout(fireT0, wait); return; }
  const active = activeMs(t.formal, now);
  append('t0_due', { task: t.index, auto: true, active_ms_at_fire: Math.round(active * 10) / 10, target_ms: content.timing.t0_after_start_ms });
  void pollGlassesSoon();
}

// ---------- 同步（立即上传；带上发出时刻，实验电脑据此判断触发事件是否「即时」到达） ----------
async function postSync(id, events) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 6000);
  try {
    const r = await fetch('/api/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session_id: id, events, page_id: PAGE_ID, sent_mono_ms: Math.round(performance.now() * 10) / 10 }), signal: ctl.signal });
    const body = await r.json(); if (!r.ok) throw Object.assign(new Error(body.error ?? `HTTP ${r.status}`), { server: true }); return body;
  } finally { clearTimeout(t); }
}
async function syncAll() {
  if (sync.busy) { sync.again = true; return; } sync.busy = true;
  try {
    do {
      sync.again = false;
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
      if (anyError || sync.online === false) break;
    } while (sync.again);
  } finally { sync.busy = false; renderSync(); }
}
function pendingTotal() {
  return index().reduce((n, item) => { const ev = session?.id === item.id ? session.events.length : (readJson(LS.events(item.id), []).length); const ack = session?.id === item.id ? session.acked : Number(localStorage.getItem(LS.acked(item.id)) ?? 0); return n + Math.max(0, ev - ack); }, 0);
}
function renderSync() {
  const pending = pendingTotal(); let cls = 'ok', text;
  if (ui.storageError) { cls = 'error'; text = ui.storageError; }
  else if (sync.error) { cls = 'error'; text = `上传出错：${sync.error}（记录仍保存在本机）`; }
  else if (pending) { cls = 'pending'; text = `${sync.online === false ? '离线' : '上传中'}：待上传 ${pending} 条，记录已保存在本机，联网后自动补传。离线时眼镜信息不会发送；请不要刷新或关闭本页。`; }
  else if (sync.online === false) { cls = 'pending'; text = '离线：没有待上传的记录。离线时眼镜信息不会发送；请不要刷新或关闭本页。'; }
  else text = '已全部上传到实验电脑 ✓';
  syncBar.className = `sync ${cls}`; syncBar.textContent = text + (contentFromCache ? '（材料来自本机缓存）' : '');
}
setInterval(syncAll, SYNC_MS);
addEventListener('online', () => void syncAll());
addEventListener('offline', () => { sync.online = false; renderSync(); });

// ---------- 眼镜信息状态（只给实验员看） ----------
async function pollGlasses() {
  if (!session) return;
  try {
    const r = await fetch(`/api/sessions/${session.id}/messages`, { signal: AbortSignal.timeout(2500) });
    if (r.status === 404) { glasses.messages = []; glasses.error = null; }
    else { const b = await r.json(); glasses.messages = b.messages ?? []; glasses.error = null; }
    glasses.at = Date.now();
  } catch { glasses.error = '无法连接实验电脑'; }
  const el = document.getElementById('glasses'); if (el && st?.current >= 0) el.outerHTML = glassesPanel(st.tasks[st.current]);
}
setInterval(() => { if (session && st?.stage === 'task') void pollGlasses(); }, 1000);
async function pollGlassesSoon() { await new Promise(r => setTimeout(r, 400)); await pollGlasses(); }
const msgOf = k => glasses.messages.find(m => m.task_index === k) ?? null;

// ---------- 操作 ----------
function armed(key) {
  const now = Date.now();
  if (ui.armed?.key === key && ui.armed.until > now) { ui.armed = null; return true; }
  ui.armed = { key, until: now + content.timing.confirm_window_ms };
  setTimeout(() => { if (ui.armed?.key === key && ui.armed.until <= Date.now()) { ui.armed = null; render(); } }, content.timing.confirm_window_ms + 50);
  render(); return false;
}
const cur = () => st.tasks[st.current];
function routeMark(m) {
  if (!armed(`route:${m}`)) return;
  append('route', { task: cur().index, mark: m });
  void pollGlassesSoon();
}
/** 路标：位置辅助记录，点一次即记（可撤销）。 */
function landmark(key) { append('route', { task: cur().index, mark: 'landmark', key }); }
function voidRoute(id) {
  if (!armed(`void:${id}`)) return;
  append('void_route', { task: cur().index, target: id, reason: ui.note.trim() || '误按' }); ui.note = '';
}
function createSession() {
  const participant = ui.participant.trim().toUpperCase(), experimenter = ui.experimenter.trim();
  if (!PARTICIPANT_PATTERN.test(participant) || !conditionsFor(content, participant)) { alert('被试编号只能是拉丁方中的 P01—P06。'); return; }
  if (index().some(x => x.participant === participant) && !confirm(`本机已有被试 ${participant} 的记录，仍要新建吗？`)) return;
  const id = uid(); session = { id, events: [], acked: 0 };
  append('session_created', { participant, experimenter, content, site, content_hash: contentHash, user_agent: navigator.userAgent, screen: `${screen.width}x${screen.height}`, content_from_cache: contentFromCache });
  history.replaceState(null, '', `#s=${id}`); ui.participant = ''; render();
}
/** 到达终点后开始量表：先把记录全部上传，再向实验电脑查询本任务眼镜信息是否已发出；查不到时由实验员选择。 */
async function startScales() {
  const t = cur(); if (ui.planning) return; ui.planning = true; ui.planError = null; render();
  try {
    for (let n = 0; n < 4; n++) {
      await syncAll();
      if (!pendingTotal()) { await pollGlasses(); const m = msgOf(t.index); if (m && !glasses.error) { append('scale_plan', { task: t.index, message_presented: !!m.presented, basis: `server:${m.status}`, request_id: m.request_id }); return; } }
      await new Promise(r => setTimeout(r, 500));
    }
    ui.planAsk = true; ui.planError = '暂时无法从实验电脑确认本任务的眼镜信息是否已发出。';
  } finally { ui.planning = false; render(); }
}
function planManual(presented) { const t = cur(); ui.planAsk = false; append('scale_plan', { task: t.index, message_presented: presented, basis: 'experimenter' }); }

// ---------- 页面 ----------
function elapsedNow(t) {
  const start = t?.formal?.start; if (!start) return null;
  return start.page_id === PAGE_ID ? performance.now() - start.mono_ms : Date.now() - start.wall_ms;
}
const btn = (act, label, { cls = '', disabled = false, arg = '' } = {}) => `<button data-act="${act}" data-arg="${esc(arg)}" class="${cls}"${disabled ? ' disabled' : ''}>${label}</button>`;
const armedCls = key => (ui.armed?.key === key && ui.armed.until > Date.now() ? 'armed' : '');
const stageName = (s, k) => ({ intro: '共用情景', task: k >= 0 ? `任务 ${st?.tasks?.[k]?.id ?? (k + 1)}` : '任务', interview: '访谈', done: '已完成' })[s] ?? s;
const orderText = () => `任务顺序固定：${Object.entries(content.task_groups).map(([k, g]) => `${g.participants[0]}—${g.participants.at(-1)}（${content.message_type_labels[k]}）${g.tasks.join(' → ')}`).join('；')}`;
const condText = c => c ? `${content.message_type_labels[c.type]} · ${c.timing} · ${c.message_id}` : '—';

function viewHome() {
  const list = index().sort((a, b) => b.created_wall_ms - a.created_wall_ms);
  return `<h1>A5 ML pilot（11.20 动态低负荷）· 实验员操作台</h1>
  <div class="card"><div class="muted">材料 ${esc(content.material_version)} · 理解题第2题 ${esc(content.q2_version)} · 现场位置 ${esc(site.site_version)}${site.measured ? '' : '（<span class="warn">路标与 5 米点尚未现场确定</span>）'} · ${esc(orderText())}</div><div class="small warn">${esc(content.design.note)}</div></div>
  <div class="card"><h2>新建被试</h2>
  <label>被试编号（P01—P06）</label><input data-field="participant" value="${esc(ui.participant)}" placeholder="例如 P01" autocomplete="off">
  <label>实验员（可不填）</label><input data-field="experimenter" value="${esc(ui.experimenter)}" autocomplete="off">
  ${(() => { const c = conditionsFor(content, ui.participant.trim().toUpperCase()); return c ? `<div class="cond">本被试：${c.map(x => `${esc(x.task_id)} ${esc(condText(x))}`).join('；')}</div>` : ''; })()}
  <div class="row">${btn('create', '新建并进入共用情景', { cls: 'big' })}</div></div>
  <div class="card"><h2>本机记录</h2>${list.length ? `<ul class="records">${list.map(x => { const ack = Number(localStorage.getItem(LS.acked(x.id)) ?? 0); const p = Math.max(0, (x.count ?? 0) - ack); return `<li><span><b>${esc(x.participant)}</b> · ${new Date(x.created_wall_ms).toLocaleString('zh-CN', { hour12: false })} · ${esc(stageName(x.stage, x.current))} · ${p ? `<span class="warn">待上传 ${p} 条</span>` : '<span class="ok">已上传</span>'}</span>${btn('open', '继续', { arg: x.id })}${btn('backup', '下载备份', { cls: 'secondary', arg: x.id })}</li>`; }).join('')}</ul>` : '<div class="muted">还没有记录。</div>'}</div>`;
}
function header() {
  const t = st.current >= 0 ? st.tasks[st.current] : null;
  return `<div class="row"><h2>${esc(st.participant)} · ${esc(stageName(st.stage, st.current))}${st.aborted ? ' <span class="bad">（已终止）</span>' : ''}</h2>
  ${btn('home', '返回首页', { cls: 'secondary' })}${btn('backup', '下载本机备份', { cls: 'secondary', arg: st.session_id })}</div>
  ${t && st.stage === 'task' && t.phase !== 'scales' ? `<div class="cond">实验员：${esc(t.id)} 条件 ${esc(condText(t.condition))}（${esc(TIMING_TEXT[t.condition?.timing] ?? '')}）</div>` : ''}`;
}
function viewIntro() {
  const c = content.intro;
  return `${header()}<div class="card"><h2>${esc(c.title)}（请被试阅读或由实验员读给被试）</h2>${c.paragraphs.map(p => `<p>${esc(p)}</p>`).join('')}</div>
  <div class="card cond">本被试 3 个任务：${st.conditions.map(x => `${esc(x.task_id)} ${esc(condText(x))}`).join('；')}</div>
  <div class="card row">${btn('open-task', `被试已读完，打开 ${esc(st.tasks[0].id)}`, { cls: 'big', arg: '0' })}</div>`;
}
const stops = t => `<div class="route">${[['起点', t.meta.route.start], ['目标1', t.meta.route.target1], ['目标2（终点）', t.meta.route.target2]].map(([l, v]) => `<div class="stop"><span class="muted">${l}</span><b>${esc(v)}</b></div>`).join('')}</div>`;
const siteNote = t => { const p = site.tasks[t.id]; return `<div class="small muted">${esc(p.flat_entry.label)}：${esc(p.flat_entry.description)}<br>${esc(p.t2_point.label)}：${esc(p.t2_point.description)}</div>`; };
function viewTaskScenario(t) {
  const m = t.meta;
  return `${header()}<div class="card"><h2>${esc(m.id)}：${esc(m.title)}（请被试阅读或由实验员读给被试）</h2><h3>情景导入</h3>${m.scenario.map(p => `<p>${esc(p)}</p>`).join('')}
  <h3>任务要求</h3><ol>${m.requirements.map(r => `<li>${esc(r)}</li>`).join('')}</ol><p>${esc(m.closing)}</p></div>
  <div class="card row">${btn('phase', '被试已读完，去起点', { cls: 'big', arg: 'prestart' })}</div>`;
}
function viewPreStart(t) {
  return `${header()}<div class="card"><h2>${esc(t.id)} ${esc(t.meta.title)}：在起点准备出发</h2>${stops(t)}${siteNote(t)}
  <p>按下「出发」后开始计时。出发后满 ${content.timing.t0_after_start_ms / 1000} 秒（不含安全暂停）本页自动记录 T0；路上经过路标时点一下对应按钮（位置辅助记录）。</p>
  <p class="small muted">眼镜信息：${esc(TIMING_TEXT[t.condition.timing])}；只显示文字并响一声提示音，15 秒后自动消失，被试不用操作。请保持本页打开，不要刷新。</p></div>
  <div class="card row">${btn('start', '出发（开始计时）', { cls: 'big' })}</div>`;
}
function glassesPanel(t) {
  const m = msgOf(t.index); const c = t.condition;
  let cls = 'glasses', text;
  if (glasses.error && !m) text = `眼镜信息（${esc(c.timing)} ${esc(c.message_id)}）：${esc(glasses.error)}，暂时无法查看状态`;
  else if (!m) text = `眼镜信息（${esc(c.timing)} ${esc(c.message_id)}）：等待时机 · ${esc(TIMING_TEXT[c.timing])}`;
  else {
    text = `眼镜信息（${esc(c.timing)} ${esc(m.message_id)}）：${esc(STATUS_TEXT[m.status] ?? m.status)}`;
    if (m.showing) { cls += ' showing'; text += ` · 正在显示，约 ${Math.ceil((m.remaining_ms ?? 0) / 1000)} 秒后消失`; }
    else if (m.presented) cls += ' sent';
    else cls += ' bad';
    if (m.trigger_elapsed_ms != null) text += ` · 触发 ${fmt1(m.trigger_elapsed_ms)}`;
    if (m.trigger_position) text += ` · ${esc(SEGMENT_LABELS[m.trigger_position.segment] ?? '')}${m.trigger_position.last_landmark ? `，最近路标 ${esc(m.trigger_position.last_landmark.label)}` : ''}`;
    if (m.reasons?.length) text += ` · ${esc(m.reasons.join('；'))}`;
    if (m.source === 'mock') text += ' · Mock';
  }
  return `<div id="glasses" class="${cls}">${text}<div class="small">「${esc(c.text)}」</div></div>`;
}
function routeButtons(t) {
  const f = t.formal, done = m => f.route.find(r => r.mark === m && !r.voided);
  const ended = !!f.target2;
  const can = { target1: !ended, flat_entry: !ended && !!f.target1, t2_point: !ended && !!f.target1, target2: !ended };
  const p = site.tasks[t.id];
  const label = m => ({ target1: `到达目标1 ${esc(t.meta.route.target1)}（T1）`, flat_entry: `进入${esc(p.flat_entry.label)}（只记录）`, t2_point: `${esc(p.t2_point.label)}（T2）`, target2: `到达目标2 ${esc(t.meta.route.target2)}` })[m];
  return `<div class="grid4">${['target1', 'flat_entry', 't2_point', 'target2'].map(m => {
    const d = done(m); const a = armedCls(`route:${m}`);
    return d ? btn('noop', `${label(m)} ✓ ${fmt(span(f.start, d.event))}`, { cls: 'done', disabled: true }) : btn('route', a ? '再点一次确认' : label(m), { cls: `big ${a}`, arg: m, disabled: !can[m] });
  }).join('')}</div><div class="muted small">路线按钮需连点两次确认（${content.timing.confirm_window_ms / 1000} 秒内），防止误按。「进入平直路段」与「距目标5米」在到达目标1后才可用；「进入平直路段」只作记录，不是必需。</div>`;
}
function landmarkButtons(t) {
  const f = t.formal; const lms = site.tasks[t.id].landmarks; if (!lms.length) return '';
  const ended = !!f.target2; const seg = f.target1 ? 'to_target2' : 'to_target1';
  const group = (s, title) => { const list = lms.filter(l => l.segment === s); if (!list.length) return '';
    return `<div class="small muted">${title}${s === seg && !ended ? '（当前路段）' : ''}</div><div class="grid4">${list.map(l => {
      const n = f.route.filter(r => r.mark === 'landmark' && r.key === l.key && !r.voided).at(-1);
      return btn('landmark', `${esc(l.label)}${n ? ` ✓ ${fmt(span(f.start, n.event))}` : ''}`, { cls: `${n ? 'done' : ''} ${s === seg ? '' : 'secondary'}`, arg: l.key, disabled: ended });
    }).join('')}</div>`; };
  return `<div class="card"><h3>路标（经过时点一下；只作位置辅助记录，不影响发送）</h3>${group('to_target1', `起点 ${esc(t.meta.route.start)} → 目标1 ${esc(t.meta.route.target1)}`)}${group('to_target2', `目标1 ${esc(t.meta.route.target1)} → 目标2 ${esc(t.meta.route.target2)}`)}
  <div class="small muted">${lms.map(l => `${esc(l.label)}：${esc(l.description)}`).join('<br>')}</div></div>`;
}
const posText = p => (p ? `${esc(p.segment_label)}${p.last_landmark ? `，最近路标 ${esc(p.last_landmark.label)}（之后 ${fmt1(p.since_landmark_ms)}）` : '，尚未点路标'}` : '');
function momentsPanel(t) {
  const m = t.formal.moments; const one = (k, x, unmet) => `<li>${k} ${x ? `✓ 出发后 ${fmt1(x.ms)}（不含暂停 ${fmt1(x.active_ms)}）· ${posText(x.position)}` : esc(unmet.join('、'))}</li>`;
  return `<div class="small">候选时刻（三种都记录，只有本任务指定时机会发信息）：<ul>${one('T0', m.T0, m.T0_unmet)}${one('T1', m.T1, m.T1_unmet)}${one('T2', m.T2, m.T2_unmet)}</ul></div>`;
}
function recordsPanel(t) {
  const f = t.formal; const items = [];
  const lmLabel = key => site.tasks[t.id].landmarks.find(l => l.key === key)?.label ?? key;
  for (const r of f.route) items.push({ seq: r.event.seq, html: `<li><span class="${r.voided ? 'voided' : ''}">${fmt(span(f.start, r.event))} ${esc(r.mark === 'landmark' ? `经过路标：${lmLabel(r.key)}` : ROUTE_LABELS[r.mark])}${r.voided ? `（已撤销：${esc(r.voided.data.reason)}）` : ''}</span>${r.voided ? '' : btn('void', armedCls(`void:${r.event.id}`) ? '再点一次撤销' : '撤销（误按）', { cls: `secondary ${armedCls(`void:${r.event.id}`)}`, arg: r.event.id })}</li>` });
  for (const e of f.t0_due) items.push({ seq: e.seq, html: `<li><span>${fmt(span(f.start, e))} T0 自动记录（不含暂停 ${fmt1(activeMs(f, e))}）</span></li>` });
  for (const p of f.pauses) { items.push({ seq: p.start.seq, html: `<li><span>${fmt(span(f.start, p.start))} 安全暂停</span></li>` }); if (p.end) items.push({ seq: p.end.seq, html: `<li><span>${fmt(span(f.start, p.end))} 继续</span></li>` }); }
  for (const n of st.notes.filter(n => n.data.task === t.index)) items.push({ seq: n.seq, html: `<li><span>${fmt(span(f.start, n))} 备注：${esc(n.data.text)}</span></li>` });
  items.sort((a, b) => b.seq - a.seq);
  return `<div class="card"><h3>记录（最新在上；撤销会保留原记录）</h3><ul class="records">${items.map(x => x.html).join('') || '<li class="muted">暂无</li>'}</ul></div>`;
}
function viewFormal(t) {
  const f = t.formal; const arrived = !!f.target2;
  const wait = t0Wait(st, t, nowPoint());
  return `${header()}
  <div class="card row"><div><span class="muted">${esc(t.id)} 已用时</span> <span id="clock" class="clock">${fmt(elapsedNow(t))}</span> <span class="muted small" id="t0wait">${wait != null ? `T0 还差 ${fmt1(wait)}` : ''}</span></div>
  <div>${f.paused ? btn('resume', '继续', { cls: 'big' }) : btn('pause', '安全暂停', { cls: 'big danger', disabled: arrived })}</div></div>
  ${f.paused ? '<div class="paused-banner">已暂停：T0 计时已停止（暂停时间不计入 30 秒）。确认安全后按「继续」。</div>' : ''}
  <div class="card">${glassesPanel(t)}</div>
  ${arrived ? viewArrived(t) : ''}
  <div class="card"><h3>路线事件</h3>${stops(t)}${routeButtons(t)}${siteNote(t)}${momentsPanel(t)}</div>
  ${arrived ? '' : landmarkButtons(t)}
  <div class="card"><label>备注 / 异常记录（也用作撤销或终止的原因）</label><div class="row"><input data-field="note" value="${esc(ui.note)}" autocomplete="off">${btn('note', '记录备注', { cls: 'secondary' })}${btn('abort', armedCls('abort') ? '再点一次终止' : '终止本次实验', { cls: `danger ${armedCls('abort')}` })}</div></div>
  ${recordsPanel(t)}`;
}
function viewArrived(t) {
  const f = t.formal, s = f.stats;
  return `<div class="card"><div class="status ok">已到达终点 ${esc(t.meta.route.target2)}（${fmt(span(f.start, f.target2))}）</div>
  <div>行走时间：出发→目标1 ${fmt1(s.target1_ms)}，目标1→目标2 ${fmt1(s.target1_to_target2_ms)}，合计 ${fmt1(s.trial_ms)}（不含暂停 ${fmt1(s.trial_excl_pause_ms)}）。确认记录无误后把平板交给被试填写量表。</div>
  ${ui.planAsk ? `<div class="warn">${esc(ui.planError ?? '')}请根据刚才眼镜上是否出现过本任务的信息选择：</div><div class="row">${btn('plan-manual', '信息已出现（填写完整量表）', { arg: '1' })}${btn('plan-manual', '信息没有出现（只填任务负荷量表）', { cls: 'secondary', arg: '0' })}</div>`
    : `<div class="row">${btn('scales', ui.planning ? '正在向实验电脑确认…' : '开始量表（交给被试）', { cls: 'big', disabled: ui.planning })}</div>`}</div>`;
}
function rating(group, key, anchors, value) {
  return `<div class="grid7">${anchors.map((a, n) => btn('rate', `${n + 1}<br><span class="small">${esc(a)}</span>`, { cls: value === n + 1 ? 'sel' : 'secondary', arg: `${group}:${key}:${n + 1}` })).join('')}</div>`;
}
function interferenceSections(type) {
  const qn = content.questionnaire.interference; const rep = qn.variants.proactive.replace;
  return qn.sections.map(s => ({ title: s.title, items: s.items.map(i => (type === 'A' && rep[i.key] ? rep[i.key] : i)) }));
}
function viewScales(t) {
  const step = scaleStep(t); const qn = content.questionnaire; const k = t.index;
  const head = `<div class="participant"><div class="muted">任务 ${k + 1}/3 · 请根据刚才做任务时的实际情况作答</div>`;
  if (step === 'comprehension') {
    const c = qn.comprehension; const q2 = t.meta.messages[t.condition.type].q2; const done = ui.comp.q1 && ui.comp.q2;
    return `${head}<h1>${esc(c.title)}</h1><div class="card">${esc(c.instruction)}</div>
    <div class="card"><h3>第1题：${esc(c.q1.question)}</h3><div class="opts">${c.q1.options.map(o => btn('comp', esc(o.text), { cls: ui.comp.q1 === o.key ? 'sel' : '', arg: `q1:${o.key}` })).join('')}</div></div>
    <div class="card"><h3>第2题：${esc(q2.question)}</h3><div class="opts">${q2.options.map(o => btn('comp', `${esc(o.key)} ${esc(o.text)}`, { cls: ui.comp.q2 === o.key ? 'sel' : '', arg: `q2:${o.key}` })).join('')}</div></div>
    <div class="card row">${btn('comp-submit', done ? '下一步' : '请先完成两道题', { cls: 'big', disabled: !done })}</div></div>`;
  }
  if (step === 'interference') {
    const c = qn.interference; const secs = interferenceSections(t.condition.type); const keys = secs.flatMap(s => s.items.map(i => i.key)); const done = keys.every(x => ui.inter[x]);
    return `${head}<h1>${esc(c.title)}</h1><div class="card">${esc(c.review_hint)}<div class="review"><b>刚才的任务：</b>${t.meta.scenario.map(esc).join('')}</div><div class="review"><b>眼镜中的信息：</b>${esc(t.condition.text)}</div>
    <div class="small muted">1：强烈不同意 … 7：强烈同意</div></div>
    ${secs.map(s => `<div class="card"><h2>${esc(s.title)}</h2>${s.items.map(i => `<div class="card"><div>${esc(i.text)}</div>${rating('inter', i.key, c.anchors, ui.inter[i.key])}</div>`).join('')}</div>`).join('')}
    <div class="card row">${btn('inter-submit', done ? '下一步' : '请先完成全部题目', { cls: 'big', disabled: !done })}</div></div>`;
  }
  if (step === 'workload') {
    const c = qn.workload; const done = c.items.every(i => ui.work[i.key]);
    return `${head}<h1>${esc(c.title)}</h1><div class="card small muted">1：完全没有 … 7：极高</div>
    ${c.items.map(i => `<div class="card"><div>${esc(i.text)}</div>${rating('work', i.key, c.anchors, ui.work[i.key])}</div>`).join('')}
    <div class="card row">${btn('work-submit', done ? '提交' : '请先完成全部题目', { cls: 'big', disabled: !done })}</div></div>`;
  }
  return '';
}
function viewTaskDone(t) {
  const last = t.index === st.tasks.length - 1; const nx = last ? null : st.tasks[t.index + 1].meta;
  return `${header()}<div class="card"><h2>${esc(t.id)} 量表已完成，请把平板交回实验员。</h2>
  <p>${last ? '3 个任务都已完成，接下来进行访谈。' : `下一个任务：${esc(nx.id)} ${esc(nx.title)}（起点 ${esc(nx.route.start)}）。请带被试到起点后打开。`}</p></div>
  <div class="card row">${last ? btn('stage', '进入访谈', { cls: 'big', arg: 'interview' }) : btn('open-task', `打开 ${esc(nx.id)}`, { cls: 'big', arg: String(t.index + 1) })}</div>`;
}
function viewTask() {
  const t = cur();
  if (t.phase === 'scenario') return viewTaskScenario(t);
  if (t.phase === 'prestart') return viewPreStart(t);
  if (t.phase === 'formal' || t.phase === 'arrived') return viewFormal(t);
  if (t.phase === 'scales') return viewScales(t);
  return viewTaskDone(t);
}
function taskSummaryRows() {
  return st.tasks.map(t => { const f = t.formal; const m = msgOf(t.index); const pm = f && t.condition ? f.moments[t.condition.timing] : null;
    return `<tr><td>${esc(t.id)}</td><td>${esc(condText(t.condition))}</td><td>${esc(t.condition?.text ?? '')}</td>
    <td>${m ? `${esc(STATUS_TEXT[m.status] ?? m.status)}${m.trigger_elapsed_ms != null ? `（${fmt1(m.trigger_elapsed_ms)}）` : ''}${m.reasons?.length ? `：${esc(m.reasons.join('；'))}` : ''}` : '—'}</td>
    <td>${pm ? posText(pm.position) : '—'}</td><td>${f?.stats.trial_ms != null ? `${fmt1(f.stats.trial_ms)}（目标1 ${fmt1(f.stats.target1_ms)}）` : '—'}</td></tr>`; }).join('');
}
const SUMMARY_HEAD = '<thead><tr><th>任务</th><th>条件</th><th>眼镜信息</th><th>发送</th><th>指定时机位置</th><th>行走时间</th></tr></thead>';
function viewInterview() {
  const iv = content.interview; const type = st.message_type;
  const sections = iv.sections.filter(s => !s.only || (s.only === 'proactive' && type === 'A'));
  return `${header()}<div class="card"><h2>访谈（3 个任务全部结束后，一次）</h2><div class="warn small">${esc(iv.note)}</div></div>
  <div class="card"><h3>按 ${esc(st.tasks.map(t => t.id).join(' → '))} 逐个回顾</h3><table class="cond-table">${SUMMARY_HEAD}<tbody>${taskSummaryRows()}</tbody></table></div>
  ${sections.map((s, si) => `<div class="card"><h2>${esc(s.title)}</h2>${s.items.map((q, qi) => `<label>${esc(q)}</label><textarea data-field="iv.s${si}q${qi}">${esc(ui.iv[`s${si}q${qi}`] ?? '')}</textarea>`).join('')}</div>`).join('')}
  <div class="card"><label>其他记录</label><textarea data-field="iv.notes">${esc(ui.iv.notes ?? '')}</textarea></div>
  <div class="card row">${btn('iv-save', '保存访谈并结束', { cls: 'big' })}</div>`;
}
function viewDone() {
  return `${header()}<div class="card"><h2>${st.aborted ? '本次实验已终止' : '本次实验完成'}</h2>
  <table class="cond-table">${SUMMARY_HEAD}<tbody>${taskSummaryRows()}</tbody></table>
  <p class="muted">请确认顶部显示「已全部上传」后再关闭页面。</p></div>`;
}
function render() {
  if (!content) return;
  const active = document.activeElement?.dataset?.field;
  if (!session) app.innerHTML = viewHome();
  else app.innerHTML = { intro: viewIntro, task: viewTask, interview: viewInterview, done: viewDone }[st.stage]();
  if (active) { const el = app.querySelector(`[data-field="${active}"]`); if (el) { el.focus(); if (el.setSelectionRange && typeof el.value === 'string') el.setSelectionRange(el.value.length, el.value.length); } }
  renderSync();
}
// 每 250ms 只更新计时与 T0 倒计时，不重绘整页
setInterval(() => {
  const t = st?.current >= 0 ? st.tasks[st.current] : null;
  const clock = document.getElementById('clock'); if (clock && t?.formal) clock.textContent = fmt(elapsedNow(t));
  const w = document.getElementById('t0wait'); if (w && t?.formal) { const x = t0Wait(st, t, nowPoint()); w.textContent = x != null ? `T0 还差 ${fmt1(x)}` : ''; }
  // 兜底：计时器被浏览器延后时，到点即记录 T0
  if (t?.formal && st.stage === 'task' && t0Wait(st, t, nowPoint()) === 0) { disarmT0(); fireT0(); }
}, 250);

app.addEventListener('input', e => {
  const f = e.target.dataset?.field; if (!f) return;
  if (f.startsWith('iv.')) ui.iv[f.slice(3)] = e.target.value;
  else { ui[f] = e.target.value; if (f === 'participant') { const pos = e.target.selectionStart; render(); const el = app.querySelector('[data-field="participant"]'); el?.setSelectionRange(pos, pos); } }
});
app.addEventListener('click', e => {
  const b = e.target.closest('button[data-act]'); if (!b || b.disabled) return;
  const act = b.dataset.act, arg = b.dataset.arg;
  switch (act) {
    case 'create': return createSession();
    case 'open': return void openSession(arg);
    case 'home': return closeSession();
    case 'backup': { const ev = session?.id === arg ? session.events : readJson(LS.events(arg), []); return download(`ml-1120-backup-${ev[0]?.data.participant ?? 'x'}-${arg.slice(0, 8)}.json`, { session_id: arg, events: ev }); }
    case 'stage': return void append('stage', { to: arg });
    case 'open-task': return void append('task_open', { task: Number(arg) });
    case 'phase': return void append('phase', { task: st.current, to: arg });
    case 'start': { const t = cur(); if (!t.formal) append('trial_start', { task: t.index }); return; }
    case 'route': return routeMark(arg);
    case 'landmark': return landmark(arg);
    case 'void': return voidRoute(arg);
    case 'pause': return void append('pause', { task: st.current });
    case 'resume': return void append('resume', { task: st.current });
    case 'note': if (ui.note.trim()) { const t = ui.note.trim(); ui.note = ''; append('note', { text: t, ...(st.stage === 'task' ? { task: st.current } : {}) }); } return;
    case 'abort': if (armed('abort')) { append('abort', { reason: ui.note.trim() || '实验员终止', ...(st.stage === 'task' ? { task: st.current } : {}) }); ui.note = ''; } return;
    case 'scales': return void startScales();
    case 'plan-manual': return planManual(arg === '1');
    case 'comp': { const [q, v] = arg.split(':'); ui.comp[q] = v; return render(); }
    case 'comp-submit': { const t = cur(); append('comprehension', { task: t.index, q1: ui.comp.q1, q2: ui.comp.q2, message_id: t.condition.message_id }); ui.comp = {}; return void scrollTo(0, 0); }
    case 'rate': { const [g, key, v] = arg.split(':'); (g === 'inter' ? ui.inter : ui.work)[key] = Number(v); return render(); }
    case 'inter-submit': { const t = cur(); append('interference', { task: t.index, message_type: t.condition.type, values: { ...ui.inter } }); ui.inter = {}; return void scrollTo(0, 0); }
    case 'work-submit': { const t = cur(); append('workload', { task: t.index, values: { ...ui.work } }); ui.work = {}; return void scrollTo(0, 0); }
    case 'iv-save': { const type = st.message_type; append('interview', { answers: { ...ui.iv }, sections: content.interview.sections.filter(s => !s.only || (s.only === 'proactive' && type === 'A')).map(s => s.title) }); ui.iv = {}; return void append('stage', { to: 'done' }); }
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
