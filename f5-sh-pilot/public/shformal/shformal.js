import { fields, progressOf } from './rules.js';
/** SH 正式版（2026-11-15）被试端与主试首页。任务页沿用 pilot3 卡片界面；眼镜消息只在眼镜上呈现，本页只负责空格关闭。 */
const labels = { qualified: '合格方案编号', A: 'A方案总费用', B: 'B方案总费用', C: 'C方案总费用', D: 'D方案总费用' };
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const app = document.querySelector('#app');
const save = document.querySelector('#save');
const errorBox = document.querySelector('#error');
const homeEntry = document.querySelector('#home-entry');
const token = document.querySelector('meta[name="pilot-token"]').content;
const SESSION_KEY = 'a5-sh-formal-session';
let current = null, chain = Promise.resolve(), pending = 0, loadingTimer = null;
const SCRATCHPAD_DEBOUNCE_MS = 500;
let scratchTimer = null, scratchSent = null;
/** 眼镜消息状态：每 500ms 轮询；active 时空格键用于关闭消息（不输入空格、不触发按钮）。 */
const GLASSES_POLL_MS = 500;
let glasses = { active: false, request_id: null }, glassesTimer = null, swallowSpaceUp = false;
function showError(message) { errorBox.hidden = false; errorBox.textContent = message; }
function clearError() { errorBox.hidden = true; errorBox.replaceChildren(); }
async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { 'X-Pilot-Token': token, 'Content-Type': 'application/json', ...options.headers } });
  const data = await response.json();
  if (!response.ok) { const error = new Error(data.error || '请求失败'); error.application = true; throw error; }
  return data;
}
function updateSaveStatus() { save.textContent = current && current.stage !== 'done' ? '' : (pending ? '正在保存…' : ''); }
function command(action, rerender = false) {
  pending++; updateSaveStatus();
  chain = chain.then(async () => {
    const body = JSON.stringify({ command_id: crypto.randomUUID(), revision: current.revision, action });
    while (true) {
      try {
        current = await api(`/api/sessions/${current.id}/command`, { method: 'POST', body });
        if (current.glasses) glasses = current.glasses;
        clearError(); if (rerender) render(); break;
      } catch (error) {
        if (error.application) throw error;
        showError('保存连接中断，请保持此页。点击重试后会继续保存；刷新可能丢失尚未发送的输入。');
        await new Promise(resolve => { const button = document.createElement('button'); button.textContent = '重试保存'; button.onclick = resolve; errorBox.append(button); });
        clearError();
      }
    }
  }).catch(error => showError(error.message)).finally(() => { pending--; updateSaveStatus(); });
  return chain;
}
function flushScratchpad({ leaving = false } = {}) {
  clearTimeout(scratchTimer); scratchTimer = null;
  const notebook = document.querySelector('#scratchpad');
  if (!notebook || !current || current.stage !== 'compute' || notebook.value === scratchSent) return;
  const value = notebook.value; scratchSent = value;
  if (leaving && !pending) {
    fetch(`/api/sessions/${current.id}/command`, { method: 'POST', keepalive: true, headers: { 'X-Pilot-Token': token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ command_id: crypto.randomUUID(), revision: current.revision, action: { type: 'scratchpad', value } }) }).catch(() => {});
    return;
  }
  command({ type: 'scratchpad', value });
}
function bindScratchpad() {
  const notebook = document.querySelector('#scratchpad'); if (!notebook) return;
  scratchSent = notebook.value;
  notebook.addEventListener('input', () => { clearTimeout(scratchTimer); scratchTimer = setTimeout(flushScratchpad, SCRATCHPAD_DEBOUNCE_MS); });
  notebook.addEventListener('blur', () => flushScratchpad());
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushScratchpad(); });
window.addEventListener('pagehide', () => flushScratchpad({ leaving: true }));
window.addEventListener('pageshow', event => { if (event.persisted && current && current.stage !== 'done') resume(current.id); });

/* ---------- 眼镜消息：空格关闭 ---------- */
async function pollGlasses() {
  clearTimeout(glassesTimer);
  if (!current || current.stage === 'done') return;
  try { glasses = await api(`/api/sessions/${current.id}/glasses`); } catch { /* 轮询失败不打断作答 */ }
  glassesTimer = setTimeout(pollGlasses, GLASSES_POLL_MS);
}
document.addEventListener('keydown', event => {
  if (event.code !== 'Space' || !current || current.stage === 'done' || !glasses.active) return;
  // 消息在显示：空格只用于关闭，不输入字符、不激活按钮。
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

/* ---------- 任务页（沿用 pilot1108 R11 卡片界面） ---------- */
function go(action) {
  flushScratchpad();
  app.querySelectorAll('button,input,select,textarea').forEach(b => b.disabled = true);
  return command(action, true).finally(() => app.querySelectorAll('button,input,select,textarea').forEach(b => b.disabled = false));
}
function inputFields(answers, keys = fields, compact = false, unit = '万元') {
  return keys.map(f => `<label class="field">${compact && f !== 'qualified' ? `${f}方案` : `${labels[f]}${f === 'qualified' ? '' : `（${unit}）`}`}<input type="text" autocomplete="off" spellcheck="false" maxlength="100" ${f === 'qualified' ? '' : 'inputmode="decimal"'} data-field="${f}" value="${escape(answers[f])}"></label>`).join('');
}
function taskConditions(task) { const r = task.requirements; return [r.cost, r.time, r.capacity]; }
function conditionDetails(task) {
  const conditions = taskConditions(task), split = conditions[0].indexOf('（');
  return { conditions: [split < 0 ? conditions[0] : conditions[0].slice(0, split), ...conditions.slice(1)], formula: split < 0 ? '' : conditions[0].slice(split + 1).replace(/）$/, '') };
}
function conditionCard(task, compact = false) {
  const details = conditionDetails(task);
  return `<div ${compact ? 'id="calculation-conditions"' : ''} class="task-conditions ${compact ? 'compact-conditions' : ''}">${compact ? '' : '<h3>筛选条件</h3>'}<ul>${details.conditions.map(text => `<li>${escape(text)}</li>`).join('')}</ul>${compact && details.formula ? `<p class="task-formula">${escape(details.formula)}</p>` : ''}</div>`;
}
const money = (task, v) => Number(v).toFixed(task.money_decimals);
function calculationTable(task, answers) {
  const headers = task.tableHeaders;
  return `<div class="calculation-table-scroll"><table class="calculation-table"><thead><tr><th scope="col">方案</th>${headers.map(h => `<th scope="col">${escape(h)}</th>`).join('')}<th scope="col">总费用（${escape(task.unit)}）</th></tr></thead><tbody>${task.rows.map(r => `<tr><th scope="row">${r.plan}</th><td>${money(task, r.base)}</td><td>${money(task, r.extra)}</td><td>${escape(r.c3)}</td><td>${escape(r.c4)}</td><td><input type="text" autocomplete="off" spellcheck="false" inputmode="decimal" maxlength="100" data-field="${r.plan}" aria-label="${r.plan}方案总费用（${escape(task.unit)}）" value="${escape(answers[r.plan])}"></td></tr>`).join('')}</tbody></table></div>`;
}
function sourceTable(source, unit) {
  return `<table class="source-table"><thead><tr><th scope="col">项目</th><th scope="col">结果</th></tr></thead><tbody>${fields.map(f => `<tr><th scope="row">${labels[f]}</th><td>${escape(source[f])}${f === 'qualified' ? '' : ` ${escape(unit)}`}</td></tr>`).join('')}</tbody></table>`;
}
/**
 * 任务内进度（参照 SL pilot 3（3））：三段「计算总费用 / 选出合格方案 / 填写并提交表单」，每段随操作推进，提交后满格；
 * 右上角小字「任务 k/7」，练习不显示。进度只表示操作进度，不表示答案正确。
 */
function taskHero(v) {
  const label = v.task_label ? `<span id="task-label" class="task-label">${escape(v.task_label)}</span>` : '';
  return `<div class="task-top">${label}${progressMarkup(v.progress.nodes, progressOf(v.stage, v.stage === 'transcribe' ? null : v.answers, v.stage === 'transcribe' ? v.answers : null, v.task.fee_format))}</div>`;
}
function progressMarkup(nodes, p) {
  return `<section id="task-progress" class="sf-progress" role="progressbar" aria-label="任务进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p.value}"><div class="sf-progress-bar">${p.segments.map(x => `<div class="sf-seg"><span data-w="${Math.round(x * 1000) / 10}"></span></div>`).join('')}</div><div class="sf-seg-labels">${nodes.map((label, i) => `<span class="${p.segments[i] > 0 ? 'reached' : ''}">${escape(label)}</span>`).join('')}</div></section>`;
}
/** CSP 不允许内联 style 属性：宽度在插入后经 CSSOM 设置。 */
function applyWidths() { document.querySelectorAll('.sf-seg span[data-w]').forEach(el => { el.style.width = `${el.dataset.w}%`; }); }
function updateTaskProgress() {
  const target = document.querySelector('#task-progress');
  if (!target || !current) return;
  const answers = { ...current.answers };
  app.querySelectorAll('[data-field]').forEach(input => { answers[input.dataset.field] = input.value; });
  if (current.stage === 'compute') answers.qualified = [...app.querySelectorAll('[type=checkbox]:checked')].map(input => input.value).join('、');
  const p = progressOf(current.stage, current.stage === 'transcribe' ? null : answers, current.stage === 'transcribe' ? answers : null, current.task.fee_format);
  target.outerHTML = progressMarkup(current.progress.nodes, p); applyWidths();
}
function bindInputs() {
  app.querySelectorAll('[data-field]').forEach(input => input.addEventListener('input', () => { command({ type: 'input', field: input.dataset.field, value: input.value }); updateTaskProgress(); }));
}
function likert(name, anchors) {
  return `<div class="likert">${anchors.map((label, i) => `<label><input type="radio" required name="${name}" value="${i + 1}"><span>${i + 1}</span><span>${escape(label)}</span></label>`).join('')}</div>`;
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
/** 费用填写格式提示：万元任务必须两位小数；元任务整数或最多两位小数。 */
function feeRule(task) { return task.fee_format === 'two_decimals' ? `费用单位为${task.unit}，保留两位小数（例如 12.30）。` : `费用单位为${task.unit}，按实际结果填写，有小数时最多保留两位（例如 128 或 96.50）。`; }
function render() {
  clearTimeout(loadingTimer);
  homeEntry.hidden = false;
  history.replaceState(null, '', '/pilot');
  const v = current, task = v.task, hero = taskHero(v);
  document.body.classList.toggle('modern-page', v.stage !== 'done');
  if (v.stage === 'done') {
    localStorage.removeItem(SESSION_KEY); clearTimeout(glassesTimer);
    const x = v.experimenter;
    const rows = x ? x.conditions.map(c => `<tr><td>${escape(c.task_id)}</td><td>${escape(c.title)}</td><td>${escape(c.message_type_label)}</td><td>${escape(c.timing ?? '—')}</td><td>${escape(c.message_id ?? '—')}</td><td class="left">${escape(c.message_text ?? '（本任务没有信息）')}</td></tr>`).join('') : '';
    app.innerHTML = `<h1>本次任务已完成，谢谢！</h1><section class="panel interview"><h2>请主试进行半结构化访谈</h2><p>全部 7 个任务与量表已经结束。请主试按访谈提纲与被试进行一次半结构化访谈。</p>${x ? `<p class="hint">${escape(x.interview_note)}</p><h3>主试参考：各任务收到的信息（配置 ${x.config_number}）</h3><table id="condition-list" class="assign-table"><thead><tr><th>任务</th><th>名称</th><th>信息类型</th><th>时机</th><th>编号</th><th>信息原文</th></tr></thead><tbody>${rows}</tbody></table>` : ''}<p class="hint">访谈由主试另行记录；本程序不录音、不采集访谈内容。</p><button id="download">下载系统日志 JSON</button><button id="home" class="secondary">返回主试设置</button></section>`;
    document.querySelector('#download').onclick = () => download(v.id);
    document.querySelector('#home').onclick = home; return;
  }
  if (v.stage === 'scenario') {
    app.innerHTML = `${hero}<section class="task-card"><h2>情景引入</h2><p class="task-intro">${escape(task.requirements.context)}</p><div class="task-actions end"><button id="scenario-next">下一步：阅读任务要求</button></div></section>`;
    document.querySelector('#scenario-next').onclick = () => go({ type: 'requirements' });
  } else if (v.stage === 'requirements') {
    const { formula } = conditionDetails(task);
    app.innerHTML = `${hero}<section class="task-card"><h2>查看任务要求</h2><p class="task-intro">${escape(task.requirements.premise)}</p>${conditionCard(task)}<p class="standalone-formula">${escape(formula)}</p><p>请计算A、B、C、D四个方案的总费用，并选出所有符合条件的方案。${escape(feeRule(task))}</p><div class="task-actions end"><button id="compute">开始计算</button></div></section>`;
    document.querySelector('#compute').onclick = () => go({ type: 'compute' });
  } else if (v.stage === 'compute') {
    const selected = v.answers.qualified.toUpperCase();
    app.innerHTML = `${hero}<section class="task-card calculation-card"><h2>计算费用并筛选方案</h2>${conditionCard(task, true)}<div class="task-compute-grid"><section class="task-subcard"><h3>方案资料与计算记录</h3>${calculationTable(task, v.answers)}<fieldset class="plan-choices"><legend>符合条件的方案（可多选）</legend>${['A', 'B', 'C', 'D'].map(f => `<label class="check"><input type="checkbox" value="${f}" ${selected.includes(f) ? 'checked' : ''}><span>${f}</span></label>`).join('')}</fieldset><div class="task-actions"><button id="requirements" class="link-button">返回任务要求</button><button id="next">下一步</button></div></section><section class="task-subcard task-notebook" aria-labelledby="scratchpad-title"><h3 id="scratchpad-title">草稿本</h3><textarea id="scratchpad" aria-label="草稿本" rows="12" maxlength="5000" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" writingsuggestions="false">${escape(v.scratchpad)}</textarea></section></div></section>`;
    bindInputs(); bindScratchpad();
    app.querySelectorAll('[type=checkbox]').forEach(input => input.onchange = () => {
      command({ type: 'input', field: 'qualified', value: [...app.querySelectorAll('[type=checkbox]:checked')].map(i => i.value).join('、') }); updateTaskProgress();
    });
    document.querySelector('#requirements').onclick = () => go({ type: 'requirements' });
    document.querySelector('#next').onclick = () => go({ type: 'next' });
  } else if (v.stage === 'loading') {
    app.innerHTML = `${hero}<section id="transcription-loading" class="task-card loading-panel" role="status" aria-label="加载中" aria-busy="true"><span class="loading-spinner" aria-hidden="true"></span></section>`;
    loadingTimer = setTimeout(() => go({ type: 'transcribe' }), v.loading_remaining_ms ?? 2000);
  } else if (v.stage === 'transcribe') {
    app.innerHTML = `${hero}<div class="task-submit-grid"><section class="task-card task-submit-form"><h2>${escape(task.confirmationTitle)}</h2><p class="task-intro">${escape(task.transcribePrompt)}</p>${inputFields(v.answers, ['qualified'])}<h3>各方案总费用（${escape(task.unit)}）</h3><p class="hint">${escape(feeRule(task))}</p>${inputFields(v.answers, ['A', 'B', 'C', 'D'], true, task.unit)}<div class="task-actions"><button id="next">提交结果</button></div></section><section class="task-card task-source"><h2>方案筛选结果</h2>${sourceTable(v.source, task.unit)}</section></div>`;
    bindInputs(); document.querySelector('#next').onclick = () => go({ type: 'next' });
  } else if (v.stage === 'submitted') {
    app.innerHTML = `${hero}<section id="submission-success" class="task-card submission-success"><svg class="success-icon" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="28" fill="#e7f3fa"/><path d="m19 32 9 9 18-19" fill="none" stroke="#1476a5" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg><h2>已提交</h2><button id="continue">继续</button></section>`;
    document.querySelector('#continue').onclick = () => go({ type: 'continue' });
  } else if (v.stage === 'comprehension') {
    const c = v.comprehension;
    app.innerHTML = `${hero}<form id="q-form" class="task-card q-card"><h2>${escape(c.title)}</h2><p>${escape(c.instruction)}</p>${choiceBlock('q1', `第1题：${c.q1.question}`, c.q1.options)}${choiceBlock('q2', `第2题：${c.q2.question}`, c.q2.options.map(o => ({ key: o.key, text: `${o.key} ${o.text}` })))}<div class="task-actions end"><button type="submit">下一步</button></div></form>`;
    document.querySelector('#q-form').onsubmit = event => {
      event.preventDefault(); const data = new FormData(event.currentTarget);
      if (!data.get('q1') || !data.get('q2')) { showError('请回答两道题后再继续。'); return; }
      go({ type: 'comprehension', q1: data.get('q1'), q2: data.get('q2') });
    };
  } else if (v.stage === 'interference') {
    const q = v.interference, keys = q.sections.flatMap(s => s.items.map(i => i.key));
    let n = 0;
    app.innerHTML = `${hero}<form id="q-form" class="task-card q-card"><h2>${escape(q.title)}</h2><p>${escape(q.review_hint)}</p><div class="review"><p><strong>任务情景：</strong>${escape(q.scenario)}</p><p><strong>眼镜信息：</strong>${escape(q.message_text)}</p></div><p class="hint">1 ${escape(q.anchors[0])} — 7 ${escape(q.anchors[6])}</p>${q.sections.map(s => `<h3 class="section-title">${escape(s.title)}</h3>${s.items.map(i => `<fieldset class="q-block"><legend>${++n}. ${escape(i.text)}</legend>${likert(i.key, q.anchors)}</fieldset>`).join('')}`).join('')}<div class="task-actions end"><button type="submit">下一步</button></div></form>`;
    bindRatingForm('interference', keys);
  } else if (v.stage === 'workload') {
    const q = v.workload;
    app.innerHTML = `${hero}<form id="q-form" class="task-card q-card"><h2>${escape(q.title)}</h2><p class="hint">1 ${escape(q.anchors[0])} — 7 ${escape(q.anchors[6])}</p>${q.items.map((i, k) => `<fieldset class="q-block"><legend>${k + 1}. ${escape(i.text)}</legend>${likert(i.key, q.anchors)}</fieldset>`).join('')}<div class="task-actions end"><button type="submit">提交并继续</button></div></form>`;
    bindRatingForm('workload', q.items.map(i => i.key));
  }
  applyWidths(); window.scrollTo(0, 0);
}
async function download(id) {
  try {
    const data = await api(`/api/sessions/${id}/export`);
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = `SH-formal-${data.state.participant}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) { showError(error.message); }
}
let conditionNames = {};
const condName = code => conditionNames[code] ?? code;
const assignText = a => Object.entries(a ?? {}).map(([task, code]) => `${task}:${condName(code)}`).join(' · ');
function sessionRows(sessions, deleted = false) {
  return sessions.map(s => `<div class="session"><span>${escape(s.participant)} · ${escape(s.stage)} · 配置${escape(s.config_number)} · ${escape(assignText(s.conditions))} · ${s.delivery_source === 'mock' ? 'Mock' : '真机'}</span><span>${deleted ? `<button data-restore="${s.id}" class="secondary">恢复记录</button>` : `<button data-resume="${s.id}" class="secondary">${s.stage === 'done' ? '查看完成页' : '恢复'}</button>`}<button data-export="${s.id}" class="secondary">导出</button>${deleted ? '' : `<button data-delete="${s.id}" data-participant="${escape(s.participant)}" class="danger">删除</button>`}</span></div>`).join('');
}
async function changeRecord(button, id, action) {
  button.disabled = true;
  try {
    await api(`/api/sessions/${id}${action === 'restore' ? '/restore' : ''}`, action === 'restore' ? { method: 'POST', body: '{}' } : { method: 'DELETE' });
    if (action === 'delete' && localStorage.getItem(SESSION_KEY) === id) localStorage.removeItem(SESSION_KEY);
    await home();
  } catch (error) { showError(error.message); button.disabled = false; }
}
function glassesPanel(g) {
  const state = g.source === 'mock' ? 'Mock 模式' : `${g.connected ? '已连接' : '未连接'}${g.ready ? '·就绪' : ''}${g.device_id ? ` · ${g.device_id}` : ''}${g.app_version ? ` · 显示端 ${g.app_version}` : ''}`;
  return `<section class="panel"><h2>眼镜</h2><p class="glasses-status ${g.problem ? 'bad' : ''}">${escape(state)}${g.problem ? `：${escape(g.problem)}` : ''}</p><p class="hint">${escape(g.note)} 呈现：提示音 + 固定 ${g.presentation.duration_ms / 1000} 秒，被试按空格键提前关闭。</p>${g.source === 'device' ? '<button id="probe" class="secondary">探测眼镜</button><button id="reconnect" class="secondary">重连</button>' : ''}</section>`;
}
async function home() {
  document.body.classList.remove('modern-page');
  clearTimeout(loadingTimer); clearTimeout(glassesTimer);
  homeEntry.hidden = true;
  history.replaceState(null, '', '/admin');
  clearError(); save.textContent = ''; current = null;
  try {
    const data = await api('/api/sessions');
    conditionNames = data.conditions ?? {};
    const tasks = Object.keys(data.rotation), configs = data.rotation[tasks[0]].map((_, k) => k + 1);
    const byConfig = k => Object.entries(data.participant_config).filter(([, n]) => n === k).map(([p]) => p).join('、');
    const table = `<table class="assign-table"><thead><tr><th>任务</th>${configs.map(k => `<th>配置${k}<br><small>${escape(byConfig(k))}</small></th>`).join('')}</tr></thead><tbody>${tasks.map(t => `<tr><th>${escape(t)}</th>${data.rotation[t].map(code => `<td>${escape(condName(code))}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    app.innerHTML = `<div class="setup"><h1>A5 SH 正式实验 · 主试设置</h1><p>练习（无信息、无量表）→ SH01—SH07（顺序固定）。每个正式任务按轮转表的条件处理：通知或主动服务信息在 T0/T1/T2 中的一个时机发到眼镜，或不发信息（无信息任务）。有信息的任务提交后依次填写理解题、干扰量表、任务负荷量表；无信息任务只填任务负荷量表。7 个任务结束后进行一次访谈。</p><form id="create" class="panel"><label class="field">被试编号<select name="participant" required><option value="">请选择</option>${Object.keys(data.participant_config).map(p => `<option value="${escape(p)}">${escape(p)}（配置${data.participant_config[p]}）</option>`).join('')}</select></label><p class="hint">P01—P07 对应配置 1—7，P08 起循环（材料版本 ${escape(data.material_version)}），创建会话时写入快照。T0：计算页首次打开满 ${data.timings.T0.delay_ms / 1000} 秒；T1：计算页点「下一步」；T2：表单页开始填写方案B总费用。</p><details><summary>轮转表（7×7）</summary>${table}</details><button type="submit">开始练习</button></form>${glassesPanel(data.glasses)}<section class="panel"><h2>已有会话</h2>${sessionRows(data.sessions) || '<p>暂无会话</p>'}</section><details id="deleted-records" class="panel"><summary>已删除记录（${(data.deleted_sessions ?? []).length}）</summary><p class="hint">删除的记录可恢复或导出。同一编号一次只能保留一条未删除记录。</p>${sessionRows(data.deleted_sessions ?? [], true) || '<p>暂无已删除记录</p>'}</details></div>`;
    const form = document.querySelector('#create');
    form.onsubmit = async event => {
      event.preventDefault(); clearError(); const button = form.querySelector('button'); button.disabled = true;
      try {
        current = await api('/api/sessions', { method: 'POST', body: JSON.stringify({ participant: new FormData(form).get('participant') }) });
        localStorage.setItem(SESSION_KEY, current.id); glasses = current.glasses ?? glasses; render(); pollGlasses();
      } catch (error) { showError(error.message); button.disabled = false; }
    };
    for (const action of ['probe', 'reconnect']) { const b = document.querySelector(`#${action}`); if (b) b.onclick = async () => { b.disabled = true; try { await api(`/api/glasses/${action}`, { method: 'POST', body: '{}' }); await home(); } catch (error) { showError(error.message); b.disabled = false; } }; }
    app.querySelectorAll('[data-resume]').forEach(button => button.onclick = () => resume(button.dataset.resume));
    app.querySelectorAll('[data-export]').forEach(button => button.onclick = () => download(button.dataset.export));
    app.querySelectorAll('[data-delete]').forEach(button => button.onclick = () => {
      if (confirm(`删除 ${button.dataset.participant} 的这条记录？删除后可在“已删除记录”中恢复，原始数据会保留。`)) return changeRecord(button, button.dataset.delete, 'delete');
    });
    app.querySelectorAll('[data-restore]').forEach(button => button.onclick = () => changeRecord(button, button.dataset.restore, 'restore'));
  } catch (error) { showError(error.message); }
}
async function resume(id) {
  try { current = await api(`/api/sessions/${id}`); glasses = current.glasses ?? glasses; localStorage.setItem(SESSION_KEY, id); render(); pollGlasses(); }
  catch (error) { localStorage.removeItem(SESSION_KEY); await home(); showError(error.message); }
}
homeEntry.onclick = async () => {
  clearTimeout(loadingTimer); flushScratchpad();
  homeEntry.disabled = true;
  app.querySelectorAll('button,input,select,textarea').forEach(control => control.disabled = true);
  try { await chain; await home(); }
  finally { homeEntry.disabled = false; app.querySelectorAll('button,input,select,textarea').forEach(control => control.disabled = false); }
};
const session = localStorage.getItem(SESSION_KEY);
if (session && location.pathname === '/pilot') await resume(session); else await home();
