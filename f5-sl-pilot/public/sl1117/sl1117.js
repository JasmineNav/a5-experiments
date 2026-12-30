import { progressOf } from './progress.js';
/**
 * A5 SL pilot（11.17）被试端与主试首页。任务页沿用 pilot3sl（情景 → 第一步排序与筛选 → 第二步登记表 → 已提交）；
 * 眼镜信息只在眼镜上呈现，本页只负责空格关闭（与 SH 正式版相同）；正式任务后依次为理解题、干扰量表、任务负荷量表。
 */
const app = document.querySelector('#app');
const save = document.querySelector('#save');
const errorBox = document.querySelector('#error');
const homeEntry = document.querySelector('#home-entry');
const token = document.querySelector('meta[name="pilot-token"]').content;
const SESSION_KEY = 'a5-sl1117-session';
const FIELD_DEBOUNCE_MS = 250;
/** 眼镜消息状态：每 500ms 轮询；active 时空格键只用于关闭消息（不输入空格、不触发按钮）。 */
const GLASSES_POLL_MS = 500;
let current = null, chain = Promise.resolve(), pending = 0;
let glasses = { active: false, request_id: null }, glassesTimer = null, swallowSpaceUp = false;
const fieldTimers = new Map();
const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
function showError(message) { errorBox.hidden = false; errorBox.textContent = message; }
function clearError() { errorBox.hidden = true; errorBox.replaceChildren(); }
async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { 'X-Pilot-Token': token, 'Content-Type': 'application/json', ...options.headers } });
  const data = await response.json();
  if (!response.ok) { const error = new Error(data.error || '请求失败'); error.application = true; throw error; }
  return data;
}
function updateSave() { save.textContent = pending ? '正在保存…' : ''; }
/** 顺序发送命令（带修订号与命令编号，断线可重试且不重复记录）。 */
function command(action, after) {
  pending++; updateSave();
  chain = chain.then(async () => {
    const body = JSON.stringify({ command_id: crypto.randomUUID(), revision: current.revision, action });
    while (true) {
      try { current = await api(`/api/sessions/${current.id}/command`, { method: 'POST', body }); if (current.glasses) glasses = current.glasses; clearError(); after?.(current); break; }
      catch (error) {
        if (error.application) throw error;
        showError('保存连接中断，请保持此页。点击重试后会继续保存。');
        await new Promise(resolve => { const b = document.createElement('button'); b.textContent = '重试保存'; b.onclick = resolve; errorBox.append(b); });
        clearError();
      }
    }
  }).catch(error => showError(error.message)).finally(() => { pending--; updateSave(); });
  return chain;
}
function flushFields() { for (const [, fn] of fieldTimers) fn(); fieldTimers.clear(); }
function go(action) {
  flushFields();
  app.querySelectorAll('button,input,select').forEach(b => b.disabled = true);
  return command(action, v => { render(); if (v.rejected) showNotice(v.rejected); }).finally(() => app.querySelectorAll('button,input,select').forEach(b => b.disabled = false));
}
function showNotice(text) { const box = document.querySelector('#stage-notice'); if (box) { box.hidden = false; box.textContent = text; } else showError(text); }

/* ---------- 眼镜消息：空格关闭（与 SH 正式版相同） ---------- */
async function pollGlasses() {
  clearTimeout(glassesTimer);
  if (!current || current.stage === 'done') return;
  try { glasses = await api(`/api/sessions/${current.id}/glasses`); } catch { /* 轮询失败不打断作答 */ }
  glassesTimer = setTimeout(pollGlasses, GLASSES_POLL_MS);
}
document.addEventListener('keydown', event => {
  if (event.code !== 'Space' || !current || current.stage === 'done' || !glasses.active) return;
  event.preventDefault(); event.stopPropagation(); swallowSpaceUp = true;
  if (event.repeat) return;
  const press = { press_id: crypto.randomUUID(), request_id: glasses.request_id,
    client: { key: event.key, code: event.code, event_time_stamp_ms: event.timeStamp, performance_now_ms: performance.now(), wall_ms: Date.now(), stage: current.stage, target: event.target?.tagName ?? null } };
  glasses = { ...glasses, active: false };
  const sendPress = async (attempt = 0) => {
    try { const result = await api(`/api/sessions/${current.id}/space`, { method: 'POST', body: JSON.stringify(press) }); glasses = result.glasses; }
    catch (error) { if (!error.application && attempt < 3) setTimeout(() => sendPress(attempt + 1), 500); }
  };
  void sendPress();
}, true);
document.addEventListener('keyup', event => {
  if (event.code === 'Space' && swallowSpaceUp) { event.preventDefault(); event.stopPropagation(); swallowSpaceUp = false; }
}, true);

/* ---------- 进度条与「任务 k/3」 ---------- */
function progressMarkup(v) {
  if (!v.progress?.enabled) return '';
  const p = progressOf(v);
  return `<section id="progress" class="progress" role="progressbar" aria-label="任务进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p.value}"><div class="progress-bar">${p.segments.map(s => `<div class="seg"><span data-w="${Math.round(s * 100)}"></span></div>`).join('')}</div><div class="seg-labels">${v.progress.nodes.map((label, i) => `<span class="${p.segments[i] > 0 ? 'reached' : ''}">${escape(label)}</span>`).join('')}</div></section>`;
}
/** 右上角小字「任务 k/3」，练习不显示。 */
function top(v) { return `<div class="task-top">${v.task_label ? `<span id="task-label" class="task-label">${escape(v.task_label)}</span>` : ''}${progressMarkup(v)}</div>`; }
/** CSP 不允许内联 style 属性：宽度在插入后经 CSSOM 设置。 */
function applyWidths() { document.querySelectorAll('.seg span[data-w]').forEach(el => { el.style.width = `${el.dataset.w}%`; }); }
function refreshLive() {
  const notice = document.querySelector('#stage-notice'); if (notice) notice.hidden = true; // 被试一改动就收起上次的提示
  const target = document.querySelector('#progress');
  if (target) { target.outerHTML = progressMarkup(liveView()); applyWidths(); }
  const counter = document.querySelector('#counter');
  if (counter && current.stage === 'stage1') {
    const v = liveView(), filled = v.order.filter(x => x !== null).length;
    counter.textContent = `已排序 ${filled}/${v.task.notices.length} 条 · 已选 ${v.selected.length}/${v.task.stage1.select_count} 条`;
  }
}
/** 用页面上当前的输入（含尚未保存的）计算进度，保证进度条随操作即时变化。 */
function liveView() {
  const v = structuredClone(current);
  if (v.stage === 'stage1') {
    v.order = [...document.querySelectorAll('[data-slot]')].map(s => s.value ? Number(s.value) : null);
    v.selected = [...document.querySelectorAll('[data-select]:checked')].map(x => Number(x.value));
  } else if (v.stage === 'stage2' && v.records) {
    document.querySelectorAll('[data-record]').forEach(input => { v.records[Number(input.dataset.record)].values[input.dataset.field] = input.value; });
  }
  return v;
}

/* ---------- 被试页面 ---------- */
const noticeMarkup = (n, l) => `<article class="notice"><h3>${escape(l.item)}${n.id} · ${escape(n.title)}</h3>${n.department ? `<p class="dept">发布部门：${escape(n.department)}</p>` : ''}<p>${escape(n.text)}</p></article>`;
const instruction = lines => `<ul class="instruction">${lines.map(l => `<li>${escape(l)}</li>`).join('')}</ul>`;
function likert(name, anchors) {
  return `<div class="likert">${anchors.map((label, i) => `<label><input type="radio" required name="${escape(name)}" value="${i + 1}"><span>${i + 1}</span><span>${escape(label)}</span></label>`).join('')}</div>`;
}
function choiceBlock(name, title, options) {
  return `<fieldset class="q-block"><legend>${escape(title)}</legend>${options.map(o => `<label class="q-option"><input type="radio" required name="${name}" value="${escape(o.key)}"><span>${escape(o.text)}</span></label>`).join('')}</fieldset>`;
}
function bindRatingForm(type, keys) {
  document.querySelector('#q-form').onsubmit = event => {
    event.preventDefault(); const data = new FormData(event.currentTarget), values = {};
    for (const key of keys) { const v = data.get(key); if (v === null) { showError('请完成全部题目后再提交。'); return; } values[key] = Number(v); }
    go({ type, values });
  };
}
function render() { renderPage(); applyWidths(); window.scrollTo(0, 0); }
function renderPage() {
  homeEntry.hidden = false;
  history.replaceState(null, '', '/pilot');
  const v = current;
  const head = `<p class="hint">${v.practice ? '练习 · ' : ''}${escape(v.task.title)}</p>`;
  if (v.stage === 'scenario') {
    app.innerHTML = `${top(v)}<section class="card">${head}<h2>情景</h2><div class="scenario-text">${v.task.scenario.split('\n').map(p => `<p>${escape(p)}</p>`).join('')}</div><button id="start" type="button">开始任务</button></section>`;
    document.querySelector('#start').onclick = () => go({ type: 'start' });
  } else if (v.stage === 'stage1') {
    const s = v.task.stage1, n = v.task.notices.length, multi = s.select_count > 1;
    const l = v.labels;
    const options = selected => `<option value="">${escape(l.select_placeholder)}</option>${v.task.notices.map(x => `<option value="${x.id}" ${selected === x.id ? 'selected' : ''}>${escape(l.item)}${x.id}</option>`).join('')}`;
    app.innerHTML = `${top(v)}<section class="card">${head}<h2>第一步：${escape(s.heading)}</h2>${instruction(s.instruction)}</section>
      <div class="grid2"><section class="card"><h3>${escape(l.list_title)}</h3><p class="hint">${escape(l.list_hint.replace('{n}', n))}</p>${v.task.notices.map(x => noticeMarkup(x, l)).join('')}</section>
      <section class="card"><h3>排序答题区</h3><p class="hint">${escape(s.sort_label)}</p>${v.order.map((x, i) => `<label class="sort-row"><span>第${i + 1}项</span><select data-slot="${i}" aria-label="第${i + 1}项">${options(x)}</select></label>`).join('')}
      <h3 class="select-title">${escape(s.select_label)}</h3><p class="hint">${escape(s.select_hint)}</p><div class="choice-row">${v.task.notices.map(x => `<label><input type="${multi ? 'checkbox' : 'radio'}" name="select" data-select value="${x.id}" ${v.selected.includes(x.id) ? 'checked' : ''}>${escape(l.item)}${x.id}</label>`).join('')}</div>
      <p id="counter" class="counter"></p><div id="stage-notice" class="notice-box" hidden></div><button id="confirm" type="button">确认完成</button></section></div>`;
    document.querySelectorAll('[data-slot]').forEach(sel => sel.onchange = () => { refreshLive(); command({ type: 'sort', slot: Number(sel.dataset.slot), notice: sel.value ? Number(sel.value) : null }); });
    document.querySelectorAll('[data-select]').forEach(box => box.onchange = () => { refreshLive(); command({ type: 'select', notice: Number(box.value), checked: box.checked }); });
    document.querySelector('#confirm').onclick = () => go({ type: 'confirm_stage1' });
    refreshLive();
  } else if (v.stage === 'stage2') {
    const s = v.task.stage2, byId = Object.fromEntries(v.task.notices.map(x => [x.id, x]));
    app.innerHTML = `${top(v)}<section class="card">${head}<h2>第二步：${escape(s.heading)}</h2>${instruction(s.instruction)}</section>
      <div class="records">${v.records.map((r, i) => { const x = byId[r.notice]; return `<section class="card record"><h3>${escape(v.task.record_title)} ${i + 1}</h3><div class="origin"><h3>${escape(v.labels.origin_prefix)}${x.id} · ${escape(x.title)}</h3>${x.department ? `<p class="dept">发布部门：${escape(x.department)}</p>` : ''}<p>${escape(x.text)}</p></div>${v.record_fields.map(f => `<label for="r${i}-${f.key}">${escape(f.label)}</label><input id="r${i}-${f.key}" type="text" autocomplete="off" spellcheck="false" maxlength="100" data-record="${i}" data-field="${f.key}" placeholder="${escape(f.placeholder)}" value="${escape(r.values[f.key])}">`).join('')}</section>`; }).join('')}</div>
      <section class="card"><div id="stage-notice" class="notice-box" hidden></div><button id="submit" type="button">提交登记表</button></section>`;
    document.querySelectorAll('[data-record]').forEach(input => {
      let sent = input.value;
      const flush = () => { if (input.value === sent) return; sent = input.value; command({ type: 'field', record: Number(input.dataset.record), field: input.dataset.field, value: input.value }); };
      input.addEventListener('input', () => {
        refreshLive();
        const key = input.id; clearTimeout(fieldTimers.get(key)?.timer);
        if (!sent.trim() && input.value.trim()) { fieldTimers.delete(key); flush(); return; } // 首次填入立即保存，T2 时刻更准
        const fn = () => { clearTimeout(fn.timer); fieldTimers.delete(key); flush(); };
        fn.timer = setTimeout(fn, FIELD_DEBOUNCE_MS); fieldTimers.set(key, fn);
      });
      input.addEventListener('blur', () => { fieldTimers.get(input.id)?.(); });
    });
    document.querySelector('#submit').onclick = () => go({ type: 'submit_stage2' });
  } else if (v.stage === 'submitted') {
    app.innerHTML = `${top(v)}<section class="card">${head}<h2>已提交</h2><p>${v.practice ? '练习已完成。点击“继续”进入正式任务。' : '登记表已提交。点击“继续”填写问卷。'}</p><button id="continue" type="button">继续</button></section>`;
    document.querySelector('#continue').onclick = () => go({ type: 'continue' });
  } else if (v.stage === 'comprehension') {
    const c = v.comprehension;
    app.innerHTML = `${top(v)}<form id="q-form" class="card q-card"><h2>${escape(c.title)}</h2><p>${escape(c.instruction)}</p>${choiceBlock('q1', `第1题：${c.q1.question}`, c.q1.options)}${choiceBlock('q2', `第2题：${c.q2.question}`, c.q2.options.map(o => ({ key: o.key, text: `${o.key} ${o.text}` })))}<button type="submit">下一步</button></form>`;
    document.querySelector('#q-form').onsubmit = event => {
      event.preventDefault(); const data = new FormData(event.currentTarget);
      if (!data.get('q1') || !data.get('q2')) { showError('请回答两道题后再继续。'); return; }
      go({ type: 'comprehension', q1: data.get('q1'), q2: data.get('q2') });
    };
  } else if (v.stage === 'interference') {
    const q = v.interference, keys = q.sections.flatMap(s => s.items.map(i => i.key));
    let n = 0;
    app.innerHTML = `${top(v)}<form id="q-form" class="card q-card"><h2>${escape(q.title)}</h2><p>${escape(q.review_hint)}</p><div class="review"><p><strong>任务情景：</strong>${escape(q.scenario)}</p><p><strong>眼镜信息：</strong>${escape(q.message_text)}</p></div><p class="hint">1 ${escape(q.anchors[0])} — 7 ${escape(q.anchors[6])}</p>${q.sections.map(s => `<h3 class="section-title">${escape(s.title)}</h3>${s.items.map(i => `<fieldset class="q-block"><legend>${++n}. ${escape(i.text)}</legend>${likert(i.key, q.anchors)}</fieldset>`).join('')}`).join('')}<button type="submit">下一步</button></form>`;
    bindRatingForm('interference', keys);
  } else if (v.stage === 'workload') {
    const q = v.workload;
    app.innerHTML = `${top(v)}<form id="q-form" class="card q-card"><h2>${escape(q.title)}</h2><p class="hint">1 ${escape(q.anchors[0])} — 7 ${escape(q.anchors[6])}</p>${q.items.map((i, k) => `<fieldset class="q-block"><legend>${k + 1}. ${escape(i.text)}</legend>${likert(i.key, q.anchors)}</fieldset>`).join('')}<button type="submit">提交并继续</button></form>`;
    bindRatingForm('workload', q.items.map(i => i.key));
  } else if (v.stage === 'done') {
    localStorage.removeItem(SESSION_KEY); clearTimeout(glassesTimer);
    const x = v.experimenter;
    const rows = x.conditions.map(c => `<tr><td>${escape(c.task_id)}</td><td>${escape(c.title)}</td><td>${escape(c.message_type_label)}</td><td>${escape(c.timing)}</td><td>${escape(c.message_id)}</td><td class="left">${escape(c.message_text)}</td><td>${c.delivered === 'triggered' ? '已触发' : c.delivered === 'not_triggered' ? '未触发' : '—'}</td></tr>`).join('');
    app.innerHTML = `<section class="card interview"><h2>本次任务已完成，谢谢！</h2><p>全部 3 个任务与量表已经结束。请主试按访谈提纲与被试进行一次半结构化访谈。</p><p class="hint">${escape(x.interview.note)}</p>
      <h3>主试参考：各任务收到的信息（${escape(v.participant)} · ${escape(x.message_type_label)}）</h3><table id="condition-list" class="assign-table"><thead><tr><th>任务</th><th>名称</th><th>信息类型</th><th>时机</th><th>编号</th><th>信息原文</th><th>发送</th></tr></thead><tbody>${rows}</tbody></table>
      <h3>访谈提纲</h3>${x.interview.sections.map(s => `<h4>${escape(s.title)}</h4><ol>${s.items.map(i => `<li>${escape(i)}</li>`).join('')}</ol>`).join('')}
      <p class="hint">访谈由主试另行记录；本程序不录音、不采集访谈内容。</p><button id="download" type="button">下载系统日志 JSON</button><button id="home" type="button" class="secondary">返回主试设置</button></section>`;
    document.querySelector('#download').onclick = () => download(v.id);
    document.querySelector('#home').onclick = () => admin();
  }
}
async function resume(id) {
  try { current = await api(`/api/sessions/${id}`); glasses = current.glasses ?? glasses; localStorage.setItem(SESSION_KEY, id); clearError(); render(); pollGlasses(); }
  catch (error) { localStorage.removeItem(SESSION_KEY); showError(error.message); await admin(); }
}
async function download(id) {
  try {
    const data = await api(`/api/sessions/${id}/export`);
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = `SL-pilot-1117-${data.state.participant}-${id}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) { showError(error.message); }
}

/* ---------- 主试首页 ---------- */
let conditionNames = {};
const condName = code => conditionNames[code] ?? code;
function sessionRows(sessions, deleted = false) {
  return sessions.map(s => `<div class="session"><span>${escape(s.participant)} · ${escape(s.task_id)} · ${escape(s.stage)} · ${escape(Object.entries(s.conditions).map(([t, c]) => `${t}:${condName(c)}`).join(' · '))} · ${s.delivery_source === 'mock' ? 'Mock' : '真机'}</span><span>${deleted ? `<button data-restore="${s.id}" class="secondary">恢复记录</button>` : `<button data-resume="${s.id}" class="secondary">${s.stage === 'done' ? '查看完成页' : '恢复'}</button>`}<button data-export="${s.id}" class="secondary">导出</button>${deleted ? '' : `<button data-delete="${s.id}" data-participant="${escape(s.participant)}" class="danger">删除</button>`}</span></div>`).join('');
}
function glassesPanel(g) {
  const state = g.source === 'mock' ? 'Mock 模式' : `${g.connected ? '已连接' : '未连接'}${g.ready ? '·就绪' : ''}${g.device_id ? ` · ${g.device_id}` : ''}${g.app_version ? ` · 显示端 ${g.app_version}` : ''}`;
  return `<section class="card"><h2>眼镜</h2><p class="glasses-status ${g.problem ? 'bad' : ''}">${escape(state)}${g.problem ? `：${escape(g.problem)}` : ''}</p><p class="hint">${escape(g.note)} 呈现：提示音 + 固定 ${g.presentation.duration_ms / 1000} 秒，被试按空格键提前关闭。</p>${g.source === 'device' ? '<button id="probe" class="secondary">探测眼镜</button><button id="reconnect" class="secondary">重连</button>' : ''}</section>`;
}
async function admin() {
  homeEntry.hidden = true; current = null; clearTimeout(glassesTimer);
  history.replaceState(null, '', '/admin'); clearError(); save.textContent = '';
  try {
    const data = await api('/api/sessions');
    conditionNames = data.conditions ?? {};
    const people = Object.entries(data.participant_conditions);
    const table = `<table id="latin-square" class="assign-table"><thead><tr><th>被试</th>${data.tasks.map(t => `<th>${escape(t.id)} ${escape(t.title)}</th>`).join('')}</tr></thead><tbody>${people.map(([p, row]) => `<tr><th>${escape(p)}</th>${data.tasks.map(t => `<td>${escape(row[t.id])}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    app.innerHTML = `<div class="setup"><h1>SL pilot（11.17）· 主试设置</h1><p>练习（无信息、无量表）→ SL01 → SL02 → SL03（顺序固定）。每个正式任务在 T0/T1/T2 中的一个时机向眼镜发一条信息：P01—P03 只收通知，P04—P06 只收主动服务（3 阶拉丁方）。每个正式任务提交后依次填写理解题、干扰量表、任务负荷量表；3 个任务结束后进行一次访谈。全部被试都有进度条。</p>
      <form id="create" class="card"><div class="field-row"><label for="participant">被试编号</label><select id="participant" name="participant" required><option value="">请选择</option>${people.map(([p, row]) => `<option value="${escape(p)}">${escape(p)}（${escape(Object.values(row).join(' / '))}）</option>`).join('')}</select><button type="submit">开始练习</button></div>
      <p class="hint">材料版本 ${escape(data.material_version)}，创建会话时写入快照。同一编号只能有一条未删除记录。T0：${escape(data.timings.T0.label)}；T1：${escape(data.timings.T1.label)}；T2：${escape(data.timings.T2.label)}。</p>${table}</form>
      ${glassesPanel(data.glasses)}
      <section class="card"><h2>已有会话</h2>${sessionRows(data.sessions) || '<p>暂无会话</p>'}</section>
      <details id="deleted-records" class="card"><summary>已删除记录（${data.deleted_sessions.length}）</summary>${sessionRows(data.deleted_sessions, true) || '<p>暂无已删除记录</p>'}</details></div>`;
    document.querySelector('#create').onsubmit = async event => {
      event.preventDefault();
      try { current = await api('/api/sessions', { method: 'POST', body: JSON.stringify({ participant: new FormData(event.currentTarget).get('participant') }) }); glasses = current.glasses ?? glasses; localStorage.setItem(SESSION_KEY, current.id); clearError(); render(); pollGlasses(); }
      catch (error) { showError(error.message); }
    };
    for (const action of ['probe', 'reconnect']) { const b = document.querySelector(`#${action}`); if (b) b.onclick = async () => { b.disabled = true; try { await api(`/api/glasses/${action}`, { method: 'POST', body: '{}' }); await admin(); } catch (error) { showError(error.message); b.disabled = false; } }; }
    app.querySelectorAll('[data-resume]').forEach(b => b.onclick = () => resume(b.dataset.resume));
    app.querySelectorAll('[data-export]').forEach(b => b.onclick = () => download(b.dataset.export));
    app.querySelectorAll('[data-delete]').forEach(b => b.onclick = async () => { if (!confirm(`删除 ${b.dataset.participant} 的记录？删除后可在“已删除记录”中恢复。`)) return; try { await api(`/api/sessions/${b.dataset.delete}`, { method: 'DELETE' }); if (localStorage.getItem(SESSION_KEY) === b.dataset.delete) localStorage.removeItem(SESSION_KEY); await admin(); } catch (error) { showError(error.message); } });
    app.querySelectorAll('[data-restore]').forEach(b => b.onclick = async () => { try { await api(`/api/sessions/${b.dataset.restore}/restore`, { method: 'POST', body: '{}' }); await admin(); } catch (error) { showError(error.message); } });
  } catch (error) { showError(error.message); }
}
homeEntry.onclick = () => { flushFields(); chain.finally(() => admin()); };
window.addEventListener('pagehide', flushFields);
const saved = localStorage.getItem(SESSION_KEY);
if (saved && location.pathname === '/pilot') resume(saved); else admin();
