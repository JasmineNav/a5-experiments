import { progressOf } from './progress.js';
/** A5 pilot 3（3）SL 被试端与主试首页。不连接眼镜、不发消息；每次操作即时保存到本机服务器。 */
const app = document.querySelector('#app');
const save = document.querySelector('#save');
const errorBox = document.querySelector('#error');
const homeEntry = document.querySelector('#home-entry');
const token = document.querySelector('meta[name="pilot-token"]').content;
const SESSION_KEY = 'a5-pilot3sl-session';
const FIELD_DEBOUNCE_MS = 250;
let current = null, chain = Promise.resolve(), pending = 0;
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
      try { current = await api(`/api/sessions/${current.id}/command`, { method: 'POST', body }); clearError(); after?.(current); break; }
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

/* ---------- 进度条 ---------- */
function progressMarkup(v) {
  if (!v.progress?.enabled) return '';
  const p = progressOf(v);
  return `<section id="progress" class="progress" role="progressbar" aria-label="任务进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p.value}"><div class="progress-bar">${p.segments.map(s => `<div class="seg"><span data-w="${Math.round(s * 100)}"></span></div>`).join('')}</div><div class="seg-labels">${v.progress.nodes.map((label, i) => `<span class="${p.segments[i] > 0 ? 'reached' : ''}">${escape(label)}</span>`).join('')}</div></section>`;
}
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
function render() { renderPage(); applyWidths(); }
function renderPage() {
  homeEntry.hidden = false;
  const v = current;
  const head = `<p class="hint">${v.practice ? '练习' : `正式任务 ${v.trial_number - 1}`} · ${escape(v.task.title)}</p>`;
  if (v.stage === 'scenario') {
    app.innerHTML = `${progressMarkup(v)}<section class="card">${head}<h2>情景</h2><div class="scenario-text">${v.task.scenario.split('\n').map(p => `<p>${escape(p)}</p>`).join('')}</div><button id="start" type="button">开始任务</button></section>`;
    document.querySelector('#start').onclick = () => go({ type: 'start' });
  } else if (v.stage === 'stage1') {
    const s = v.task.stage1, n = v.task.notices.length, multi = s.select_count > 1;
    const l = v.labels;
    const options = selected => `<option value="">${escape(l.select_placeholder)}</option>${v.task.notices.map(x => `<option value="${x.id}" ${selected === x.id ? 'selected' : ''}>${escape(l.item)}${x.id}</option>`).join('')}`;
    app.innerHTML = `${progressMarkup(v)}<section class="card">${head}<h2>第一步：${escape(s.heading)}</h2>${instruction(s.instruction)}</section>
      <div class="grid2"><section class="card"><h3>${escape(l.list_title)}</h3><p class="hint">${escape(l.list_hint.replace('{n}', n))}</p>${v.task.notices.map(x => noticeMarkup(x, l)).join('')}</section>
      <section class="card"><h3>排序答题区</h3><p class="hint">${escape(s.sort_label)}</p>${v.order.map((x, i) => `<label class="sort-row"><span>第${i + 1}项</span><select data-slot="${i}" aria-label="第${i + 1}项">${options(x)}</select></label>`).join('')}
      <h3 class="select-title">${escape(s.select_label)}</h3><p class="hint">${escape(s.select_hint)}</p><div class="choice-row">${v.task.notices.map(x => `<label><input type="${multi ? 'checkbox' : 'radio'}" name="select" data-select value="${x.id}" ${v.selected.includes(x.id) ? 'checked' : ''}>${escape(l.item)}${x.id}</label>`).join('')}</div>
      <p id="counter" class="counter"></p><div id="stage-notice" class="notice-box" hidden></div><button id="confirm" type="button">确认完成</button></section></div>`;
    document.querySelectorAll('[data-slot]').forEach(sel => sel.onchange = () => { refreshLive(); command({ type: 'sort', slot: Number(sel.dataset.slot), notice: sel.value ? Number(sel.value) : null }); });
    document.querySelectorAll('[data-select]').forEach(box => box.onchange = () => {
      refreshLive();
      command({ type: 'select', notice: Number(box.value), checked: box.checked });
    });
    document.querySelector('#confirm').onclick = () => go({ type: 'confirm_stage1' });
    refreshLive();
  } else if (v.stage === 'stage2') {
    const s = v.task.stage2, byId = Object.fromEntries(v.task.notices.map(x => [x.id, x]));
    app.innerHTML = `${progressMarkup(v)}<section class="card">${head}<h2>第二步：${escape(s.heading)}</h2>${instruction(s.instruction)}</section>
      <div class="records">${v.records.map((r, i) => { const x = byId[r.notice]; return `<section class="card record"><h3>活动记录 ${i + 1}</h3><div class="origin"><h3>${escape(v.labels.origin_prefix)}${x.id} · ${escape(x.title)}</h3>${x.department ? `<p class="dept">发布部门：${escape(x.department)}</p>` : ''}<p>${escape(x.text)}</p></div>${v.record_fields.map(f => `<label for="r${i}-${f.key}">${escape(f.label)}</label><input id="r${i}-${f.key}" type="text" autocomplete="off" spellcheck="false" maxlength="100" data-record="${i}" data-field="${f.key}" placeholder="${escape(f.placeholder)}" value="${escape(r.values[f.key])}">`).join('')}</section>`; }).join('')}</div>
      <section class="card"><div id="stage-notice" class="notice-box" hidden></div><button id="submit" type="button">提交登记表</button></section>`;
    document.querySelectorAll('[data-record]').forEach(input => {
      let sent = input.value;
      const flush = () => { if (input.value === sent) return; sent = input.value; command({ type: 'field', record: Number(input.dataset.record), field: input.dataset.field, value: input.value }); };
      input.addEventListener('input', () => {
        refreshLive();
        const key = input.id; clearTimeout(fieldTimers.get(key)?.timer);
        if (!sent.trim() && input.value.trim()) { fieldTimers.delete(key); flush(); return; } // 首次填入立即保存，候选时刻更准
        const fn = () => { clearTimeout(fn.timer); fieldTimers.delete(key); flush(); };
        fn.timer = setTimeout(fn, FIELD_DEBOUNCE_MS); fieldTimers.set(key, fn);
      });
      input.addEventListener('blur', () => { fieldTimers.get(input.id)?.(); });
    });
    document.querySelector('#submit').onclick = () => go({ type: 'submit_stage2' });
  } else if (v.stage === 'submitted') {
    app.innerHTML = `${progressMarkup(v)}<section class="card">${head}<h2>已提交</h2><p>${v.practice ? '练习已完成。点击“继续”进入正式任务。' : '登记表已提交。点击“继续”填写问卷。'}</p><button id="continue" type="button">继续</button></section>`;
    document.querySelector('#continue').onclick = () => go({ type: 'continue' });
  } else if (v.stage === 'questionnaire') {
    const q = v.questionnaire;
    const likert = (name, anchors) => `<div class="likert">${anchors.map((a, i) => `<label><input type="radio" name="${name}" value="${i + 1}" required><span>${i + 1}</span><span>${escape(a)}</span></label>`).join('')}</div>`;
    let k = 0;
    app.innerHTML = `<form id="q-form" class="card"><h2>${escape(q.title)}</h2><p>${escape(q.instruction)}</p>${q.stages.map(s => `<h3 class="q-section">${escape(s.title)}</h3>${q.items.map(i => `<fieldset class="q-block"><legend>${++k}. ${escape(i.name)}：${escape(i.text)}</legend>${likert(`${s.key}.${i.key}`, i.anchors ?? q.anchors)}</fieldset>`).join('')}`).join('')}<button type="submit">提交问卷</button></form>`;
    document.querySelector('#q-form').onsubmit = event => {
      event.preventDefault(); const data = new FormData(event.currentTarget);
      const values = Object.fromEntries(q.stages.map(s => [s.key, Object.fromEntries(q.items.map(i => [i.key, Number(data.get(`${s.key}.${i.key}`))]))]));
      if (q.stages.some(s => q.items.some(i => !values[s.key][i.key]))) { showError('请为两个阶段的每一题都选择一个分数。'); return; }
      go({ type: 'questionnaire', values });
    };
  } else if (v.stage === 'done') {
    localStorage.removeItem(SESSION_KEY);
    app.innerHTML = `<section class="card"><h2>全部完成</h2><p>感谢参与！请告知主试。</p><details><summary>主试访谈提纲</summary><ol>${(v.interview ?? []).map(x => `<li>${escape(x)}</li>`).join('')}</ol><p class="hint">程序不录音、不采集访谈内容。</p></details></section>`;
  }
}
async function resume(id) {
  try { current = await api(`/api/sessions/${id}`); localStorage.setItem(SESSION_KEY, id); clearError(); render(); }
  catch (error) { localStorage.removeItem(SESSION_KEY); showError(error.message); await admin(); }
}

/* ---------- 主试首页 ---------- */
function sessionRows(sessions, deleted = false) {
  return sessions.map(s => `<div class="session"><span>${escape(s.participant)} · ${escape(s.task_id)} · ${escape(s.stage)} · ${escape(s.material_version)}</span><span>${deleted ? `<button data-restore="${s.id}" class="secondary">恢复记录</button>` : `<button data-resume="${s.id}" class="secondary">${s.stage === 'done' ? '查看完成页' : '恢复'}</button>`}<button data-export="${s.id}" class="secondary">导出</button>${deleted ? '' : `<button data-delete="${s.id}" data-participant="${escape(s.participant)}" class="danger">删除</button>`}</span></div>`).join('');
}
async function admin() {
  homeEntry.hidden = true; current = null;
  try {
    const data = await api('/api/sessions');
    const m = data.candidate_moments;
    app.innerHTML = `<div class="setup"><h1>pilot 3（3）SL · 主试设置</h1><p>练习（处理并登记工作信息）→ SL01 工作信息筛选与登记 → 认知负荷量表（两个阶段分别打分）→ 访谈。全部被试都有进度条；本 pilot <strong>不连接眼镜、不发消息</strong>。</p>
      <form id="create" class="card"><div class="field-row"><label for="participant">被试编号</label><input id="participant" name="participant" type="text" required maxlength="20" placeholder="如 P01" autocomplete="off"><button type="submit">开始练习</button></div>
      <p class="hint">材料版本 ${escape(data.material_version)}，创建会话时写入快照。同一编号只能有一条未删除记录。</p>
      <p class="hint">记录的候选时刻（不发消息）：T0 ${escape(m.T0.description)}；T1 ${escape(m.T1.description)}；T2 ${escape(m.T2.description)}。</p></form>
      <section class="card"><h2>已有会话</h2>${sessionRows(data.sessions) || '<p>暂无会话</p>'}</section>
      <details id="deleted-records" class="card"><summary>已删除记录（${data.deleted_sessions.length}）</summary>${sessionRows(data.deleted_sessions, true) || '<p>暂无已删除记录</p>'}</details></div>`;
    document.querySelector('#create').onsubmit = async event => {
      event.preventDefault();
      try { current = await api('/api/sessions', { method: 'POST', body: JSON.stringify({ participant: new FormData(event.currentTarget).get('participant').trim() }) }); localStorage.setItem(SESSION_KEY, current.id); clearError(); render(); }
      catch (error) { showError(error.message); }
    };
    app.querySelectorAll('[data-resume]').forEach(b => b.onclick = () => resume(b.dataset.resume));
    app.querySelectorAll('[data-export]').forEach(b => b.onclick = async () => {
      try { const data = await api(`/api/sessions/${b.dataset.export}/export`); const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
        const a = document.createElement('a'); a.href = url; a.download = `sl-pilot3-${data.participant}-${b.dataset.export}.json`; a.click(); URL.revokeObjectURL(url); } catch (error) { showError(error.message); }
    });
    app.querySelectorAll('[data-delete]').forEach(b => b.onclick = async () => { if (!confirm(`删除 ${b.dataset.participant} 的记录？删除后可在“已删除记录”中恢复。`)) return; try { await api(`/api/sessions/${b.dataset.delete}`, { method: 'DELETE' }); await admin(); } catch (error) { showError(error.message); } });
    app.querySelectorAll('[data-restore]').forEach(b => b.onclick = async () => { try { await api(`/api/sessions/${b.dataset.restore}/restore`, { method: 'POST', body: '{}' }); await admin(); } catch (error) { showError(error.message); } });
  } catch (error) { showError(error.message); }
}
homeEntry.onclick = () => { flushFields(); chain.finally(() => admin()); };
window.addEventListener('pagehide', flushFields);
const saved = localStorage.getItem(SESSION_KEY);
if (saved && location.pathname !== '/admin') resume(saved); else admin();
