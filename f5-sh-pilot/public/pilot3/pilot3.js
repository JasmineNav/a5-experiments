import { fields, labels, escape } from './feedback.js';
import { taskProgress } from './rules.js';
/** pilot 3（2）被试端与主试首页。任务页沿用 pilot1108 R11 卡片界面；眼镜消息只在眼镜上呈现，本页只负责空格关闭。 */
const app = document.querySelector('#app');
const save = document.querySelector('#save');
const errorBox = document.querySelector('#error');
const homeEntry = document.querySelector('#home-entry');
const token = document.querySelector('meta[name="pilot-token"]').content;
const SESSION_KEY = 'a5-pilot3-session';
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
function inputFields(answers, keys = fields, compact = false) {
  return keys.map(f => `<label class="field">${compact && f !== 'qualified' ? `${f}方案` : `${labels[f]}${f === 'qualified' ? '' : '（万元）'}`}<input type="text" autocomplete="off" spellcheck="false" maxlength="100" ${f === 'qualified' ? '' : 'inputmode="decimal"'} data-field="${f}" value="${escape(answers[f])}"></label>`).join('');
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
function calculationTable(task, answers) {
  const headers = task.tableHeaders ?? ['基本报价（万元）', '其他费用（万元）', '筹备时间（天）', '每场接待（人）'];
  return `<div class="calculation-table-scroll"><table class="calculation-table"><thead><tr><th scope="col">方案</th>${headers.map(h => `<th scope="col">${escape(h)}</th>`).join('')}<th scope="col">总费用（万元）</th></tr></thead><tbody>${task.rows.map(r => `<tr><th scope="row">${r.plan}</th><td>${r.base.toFixed(2)}</td><td>${r.extra.toFixed(2)}</td><td>${r.days}</td><td>${r.people}</td><td><input type="text" autocomplete="off" spellcheck="false" inputmode="decimal" maxlength="100" data-field="${r.plan}" aria-label="${r.plan}方案总费用（万元）" value="${escape(answers[r.plan])}"></td></tr>`).join('')}</tbody></table></div>`;
}
function sourceTable(source) {
  return `<table class="source-table"><thead><tr><th scope="col">项目</th><th scope="col">结果</th></tr></thead><tbody>${fields.map(f => `<tr><th scope="row">${labels[f]}</th><td>${escape(source[f])}${f === 'qualified' ? '' : ' 万元'}</td></tr>`).join('')}</tbody></table>`;
}
function taskHero(v) {
  if (v.task.taskHeader === 'hidden') return '';
  if (v.task.taskProgress === 'substeps-v2') return progressMarkup(v.stage, v.answers);
  return '<div class="task-progress task-progress-space" aria-hidden="true"><svg viewBox="0 0 600 68"></svg></div>';
}
function progressMarkup(stage, answers) {
  const progress = taskProgress(['comprehension', 'interference', 'workload'].includes(stage) ? 'submitted' : stage, answers, 'substeps-v2'), percent = Math.round(progress.value * 100) / 100;
  const nodes = ['开始任务', '完成筛选', '提交完成'];
  return `<section id="task-progress" class="task-progress" role="progressbar" aria-label="任务进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}" aria-valuetext="${percent}%，${progress.submitted ? '提交完成' : progress.value >= 50 ? '完成筛选，正在提交' : '计算与筛选'}"><svg viewBox="0 0 600 68" aria-hidden="true"><path class="task-progress-track" d="M50 16H550"/><path class="task-progress-fill" d="M50 16H550" pathLength="100" stroke-dasharray="${progress.value} 100"/>${nodes.map((label, i) => `<g class="task-progress-node${progress.value >= i * 50 ? ' reached' : ''}"><circle cx="${50 + i * 250}" cy="16" r="6"/><text x="${50 + i * 250}" y="52" text-anchor="middle">${label}</text></g>`).join('')}</svg></section>`;
}
function updateTaskProgress() {
  const target = document.querySelector('#task-progress');
  if (!target || current?.task.taskProgress !== 'substeps-v2') return;
  const answers = { ...current.answers };
  app.querySelectorAll('[data-field]').forEach(input => { answers[input.dataset.field] = input.value; });
  if (current.stage === 'compute') answers.qualified = [...app.querySelectorAll('[type=checkbox]:checked')].map(input => input.value).join('、');
  target.outerHTML = progressMarkup(current.stage, answers);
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
function render() {
  clearTimeout(loadingTimer);
  homeEntry.hidden = false;
  history.replaceState(null, '', '/pilot');
  const v = current, task = v.task, hero = taskHero(v);
  document.body.classList.toggle('modern-page', v.stage !== 'done');
  if (v.stage === 'done') {
    localStorage.removeItem(SESSION_KEY); clearTimeout(glassesTimer);
    app.innerHTML = `<h1>本次任务已完成，谢谢！</h1><section class="panel interview"><h2>请主试进行半结构化访谈</h2><p>全部任务与量表已经结束。请主试按访谈提纲与被试进行半结构化访谈。</p><p class="hint">访谈由主试另行记录；本程序不录音、不采集访谈内容。</p><button id="download">下载系统日志 JSON</button><button id="home" class="secondary">返回主试设置</button></section>`;
    document.querySelector('#download').onclick = () => download(v.id);
    document.querySelector('#home').onclick = home; return;
  }
  if (v.stage === 'scenario') {
    app.innerHTML = `${hero}<section class="task-card"><h2>情景引入</h2><p class="task-intro">${escape(task.requirements.context)}</p><div class="task-actions end"><button id="scenario-next">下一步：阅读任务要求</button></div></section>`;
    document.querySelector('#scenario-next').onclick = () => go({ type: 'requirements' });
  } else if (v.stage === 'requirements') {
    const { formula } = conditionDetails(task);
    app.innerHTML = `${hero}<section class="task-card"><h2>查看任务要求</h2><p class="task-intro">${escape(task.requirements.premise)}</p>${conditionCard(task)}<p class="standalone-formula">${escape(formula)}</p><p>请计算A、B、C、D四个方案的总费用，并选出所有符合条件的方案。费用保留两位小数。</p><div class="task-actions end"><button id="compute">开始计算</button></div></section>`;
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
    app.innerHTML = `${hero}<div class="task-submit-grid"><section class="task-card task-submit-form"><h2>${escape(task.confirmationTitle)}</h2><p class="task-intro">${escape(task.transcribePrompt)}</p>${inputFields(v.answers, ['qualified'])}<h3>各方案总费用（万元）</h3><p class="hint">保留两位小数</p>${inputFields(v.answers, ['A', 'B', 'C', 'D'], true)}<div class="task-actions"><button id="next">提交结果</button></div></section><section class="task-card task-source"><h2>方案筛选结果</h2>${sourceTable(v.source)}</section></div>`;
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
  window.scrollTo(0, 0);
}
async function download(id) {
  try {
    const data = await api(`/api/sessions/${id}/export`);
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = `SH-pilot3-${data.state.participant}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) { showError(error.message); }
}
const assignText = a => Object.entries(a).map(([task, timing]) => `${task}:${timing}`).join(' · ');
let messageTypes = { notification: '通知信息', proactive: '主动服务信息' };
const typeName = t => messageTypes[t ?? 'notification'] ?? t ?? '';
function sessionRows(sessions, deleted = false) {
  return sessions.map(s => `<div class="session"><span>${escape(s.participant)} · ${escape(s.stage)} · ${escape(assignText(s.assignment))} · ${escape(typeName(s.message_type))} · ${s.delivery_source === 'mock' ? 'Mock' : '真机'}</span><span>${deleted ? `<button data-restore="${s.id}" class="secondary">恢复记录</button>` : `<button data-resume="${s.id}" class="secondary">${s.stage === 'done' ? '查看完成页' : '恢复'}</button>`}<button data-export="${s.id}" class="secondary">导出</button>${deleted ? '' : `<button data-delete="${s.id}" data-participant="${escape(s.participant)}" class="danger">删除</button>`}</span></div>`).join('');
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
    messageTypes = data.message_types ?? messageTypes;
    const kind = p => typeName(data.participant_message_type?.[p]);
    const tasks = Object.keys(Object.values(data.assignments)[0] ?? {});
    const table = `<table class="assign-table"><thead><tr><th>被试</th>${tasks.map(t => `<th>${escape(t)}</th>`).join('')}<th>信息类型</th></tr></thead><tbody>${Object.entries(data.assignments).map(([p, row]) => `<tr><th>${escape(p)}</th>${tasks.map(t => `<td>${escape(row[t])}</td>`).join('')}<td>${escape(kind(p))}</td></tr>`).join('')}</tbody></table>`;
    app.innerHTML = `<div class="setup"><h1>pilot 3（2）· 主试设置</h1><p>练习（无消息、无量表）→ SH01 活动执行 → SH02 场地布置 → SH03 设备租赁。每个正式任务按分配的时机向眼镜发送 1 条消息（P01—P03 收通知信息，P04—P06 收主动服务信息）；提交后依次填写理解题、干扰量表、任务负荷量表。</p><form id="create" class="panel"><label class="field">被试编号<select name="participant" required><option value="">请选择</option>${Object.keys(data.assignments).map(p => `<option value="${escape(p)}">${escape(p)}（${escape(assignText(data.assignments[p]))}，${escape(kind(p))}）</option>`).join('')}</select></label><p class="hint">时机分配按拉丁方表固定（材料版本 ${escape(data.material_version)}），创建会话时写入快照。T0：计算页首次打开满60秒；T1：计算页点「下一步」；T2：表单页开始填写方案B总费用。</p>${table}<button type="submit">开始练习</button></form>${glassesPanel(data.glasses)}<section class="panel"><h2>已有会话</h2>${sessionRows(data.sessions) || '<p>暂无会话</p>'}</section><details id="deleted-records" class="panel"><summary>已删除记录（${(data.deleted_sessions ?? []).length}）</summary><p class="hint">删除的记录可恢复或导出。同一编号一次只能保留一条未删除记录。</p>${sessionRows(data.deleted_sessions ?? [], true) || '<p>暂无已删除记录</p>'}</details></div>`;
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
