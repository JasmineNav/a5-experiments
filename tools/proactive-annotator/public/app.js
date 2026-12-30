const byId = id => document.getElementById(id);
const cover = byId('cover');
const assessment = byId('assessment');
const registration = byId('registration');
const nameInput = byId('participant-name');
const startButton = byId('start');
const resumeButton = byId('resume');
const registrationError = byId('registration-error');
const scenarioHeading = byId('scenario-heading');
const ratings = byId('ratings');
const timingRatings = byId('timing-ratings');
const answers = byId('answers');
const answerError = byId('answer-error');
const previousButton = byId('previous');
const saveButton = byId('save');
const completionDialog = byId('completion-dialog');
const adminDialog = byId('admin-dialog');
const adminOpen = byId('admin-open');
const storageKey = 'a5-proactive-annotator-participant';

const valueQuestions = [
  {
    key: 'overall_value',
    prompt: '总体而言，智能眼镜主动给你看这条信息有多大帮助？',
    minimum: '完全没帮助', maximum: '帮助非常大'
  },
  {
    key: 'instrumental_value',
    prompt: '它能在多大程度上帮你省时间、少纠结，或更顺利地处理当前的事情？',
    minimum: '完全不能', maximum: '非常明显'
  },
  {
    key: 'cognitive_value',
    prompt: '它能在多大程度上为你提供有用的新知识或新信息，帮你更清楚当前情况？',
    minimum: '完全不能', maximum: '非常明显'
  },
  {
    key: 'hedonic_value',
    prompt: '它能在多大程度上贴合你的兴趣喜好，或让当下及接下来的体验更愉悦？',
    minimum: '完全不能', maximum: '非常明显'
  }
];
const timingQuestions = [
  {
    key: 'intrusion_level',
    prompt: '在当前这一刻弹出这条信息，对你造成了多大的打扰？',
    minimum: '完全不打扰', maximum: '打扰非常大'
  },
  {
    key: 'timing_appropriateness',
    prompt: '你觉得智能眼镜选择在当前这一刻主动为你提供这条信息合适吗？',
    minimum: '非常不合适', maximum: '非常合适'
  },
  {
    key: 'information_acceptance',
    prompt: '在当前这种情景下，你有多愿意接受并查看智能眼镜给出的这条信息？',
    minimum: '完全不愿意', maximum: '非常愿意'
  }
];
const questions = [...valueQuestions, ...timingQuestions];

let session = readSession();
let cases = [];
let index = 0;
let visitStarted = 0;
let saving = false;
let admin = new URL(location.href).searchParams.get('admin') === '1';
const drafts = new Map();

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

function readSession() {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey));
    if (typeof stored?.pid === 'string' && typeof stored.name === 'string') return stored;
  } catch {
    // 浏览器禁用存储时，仍可完成当前评估。
  }
  return null;
}

function keepSession(participant) {
  session = participant ? { pid: participant.pid, name: participant.name } : null;
  try {
    if (session) localStorage.setItem(storageKey, JSON.stringify(session));
    else localStorage.removeItem(storageKey);
  } catch {
    // 当前会话继续使用内存中的登记信息。
  }
  resumeButton.hidden = !session;
}

async function api(url, payload) {
  const options = payload === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
  };
  let response;
  try {
    response = await fetch(url, options);
  } catch {
    throw new Error('暂时无法连接评估服务，请稍后重试。');
  }
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '请求未完成，请稍后重试。');
  return result;
}

async function enterAssessment(pid) {
  const query = new URLSearchParams({ pid });
  if (admin) query.set('admin', '1');
  const data = await api(`/api/bootstrap?${query}`);
  if (!data.participant) {
    keepSession(null);
    throw new Error('找不到上次的登记记录，请重新登记。');
  }

  const available = new Map(data.cases.map(item => [item.id, item]));
  cases = data.participant.case_order.map(id => available.get(id)).filter(Boolean);
  if (cases.length === 0) throw new Error('当前没有可作答的题目，请联系主试。');

  keepSession(data.participant);
  const saved = new Map(data.responses.map(record => [record.case_id, record]));
  drafts.clear();
  for (const item of cases) {
    const record = saved.get(item.id);
    drafts.set(item.id, {
      values: Object.fromEntries(questions.map(({ key }) => [key, record?.[key] ?? null])),
      duration: 0
    });
  }

  const pending = cases.findIndex(item => !saved.has(item.id));
  index = pending === -1 ? cases.length - 1 : pending;
  byId('participant-badge').textContent = `${session.pid} · ${session.name}`;
  cover.hidden = true;
  assessment.hidden = false;
  renderCase();
  if (pending === -1) showCompletion();
}

async function startOrResume(resume) {
  startButton.disabled = true;
  resumeButton.disabled = true;
  registrationError.textContent = '';
  try {
    if (!resume) {
      const { participant } = await api('/api/participants/register', { name: nameInput.value });
      keepSession(participant);
    }
    if (session) await enterAssessment(session.pid);
  } catch (error) {
    registrationError.textContent = error.message;
  } finally {
    startButton.disabled = false;
    resumeButton.disabled = false;
  }
}

function currentDraft() {
  return drafts.get(cases[index].id);
}

function showScene(item) {
  const image = new Image();
  image.id = 'scene-image';
  image.alt = '';
  image.hidden = true;
  byId('scene-image').replaceWith(image);
  image.addEventListener('load', () => { image.hidden = false; });
  if (item.scene_fallback && item.scene_image !== item.scene_fallback) {
    image.addEventListener('error', () => { image.src = item.scene_fallback; }, { once: true });
  }
  if (item.scene_image || item.scene_fallback) image.src = item.scene_image || item.scene_fallback;
}

function renderRatings(container, sectionQuestions, offset, draft) {
  container.replaceChildren(...sectionQuestions.map(({ key, prompt, minimum, maximum }, index) => {
    const group = element('fieldset', 'rating');
    const legend = element('legend', '', `${offset + index + 1}. ${prompt}`);
    const scale = element('div', 'scale');
    for (let value = 1; value <= 5; value++) {
      const label = element('label');
      const radio = element('input');
      radio.type = 'radio';
      radio.name = key;
      radio.value = value;
      radio.checked = draft.values[key] === value;
      if (value === 1) radio.setAttribute('aria-label', `1 ${minimum}`);
      if (value === 5) radio.setAttribute('aria-label', `5 ${maximum}`);
      radio.addEventListener('change', () => {
        draft.values[key] = value;
        answerError.textContent = '';
      });
      label.append(radio, element('span', '', value));
      scale.append(label);
    }
    const options = element('div', 'rating-options');
    options.append(scale, element('span', 'scale-minimum', `1 ${minimum}`), element('span', 'scale-maximum', `5 ${maximum}`));
    group.append(legend, options);
    return group;
  }));
}

function createStateIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'scenario-state-icon');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const pin = document.createElementNS(ns, 'path');
  pin.setAttribute('d', 'M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z');
  const dot = document.createElementNS(ns, 'circle');
  dot.setAttribute('cx', '12');
  dot.setAttribute('cy', '10');
  dot.setAttribute('r', '3');
  svg.append(pin, dot);
  return svg;
}

function renderScenarioText(text) {
  const container = byId('scenario-text');
  const lines = String(text || '').split('\n').filter(Boolean);
  if (lines.length <= 1) {
    container.textContent = text;
    return;
  }
  const nodes = lines.map((line, lineIndex) => {
    const lineNode = element('span', lineIndex === lines.length - 1 ? 'scenario-line scenario-current' : 'scenario-line');
    const prefix = '你当前的状态：';
    if (line.startsWith(prefix)) {
      const label = element('strong', 'scenario-state-label');
      label.append(createStateIcon(), prefix);
      lineNode.append(label, element('span', 'scenario-state-body', line.slice(prefix.length)));
    } else {
      lineNode.textContent = line;
    }
    return lineNode;
  });
  container.replaceChildren(...nodes);
}

function renderCase() {
  const item = cases[index];
  const draft = currentDraft();
  byId('progress').textContent = `第 ${index + 1} / ${cases.length} 题`;
  renderScenarioText(item.scenario_text);
  const cardImage = new Image();
  cardImage.id = 'ar-card-image';
  cardImage.className = 'ar-card-image';
  cardImage.alt = `${item.card_title}：${item.card_body}`;
  cardImage.src = item.card_image;
  byId(cardImage.id).replaceWith(cardImage);
  showScene(item);
  renderRatings(ratings, valueQuestions, 0, draft);
  renderRatings(timingRatings, timingQuestions, valueQuestions.length, draft);
  previousButton.disabled = index === 0;
  saveButton.textContent = index === cases.length - 1 ? '完成并提交' : '保存并下一题';
  answerError.textContent = '';
  visitStarted = performance.now();
  window.scrollTo(0, 0);
  scenarioHeading.focus({ preventScroll: true });
}

function addVisitTime(draft) {
  const now = performance.now();
  draft.duration += now - visitStarted;
  visitStarted = now;
}

async function save(event) {
  event.preventDefault();
  if (saving) return;
  const draft = currentDraft();
  const missing = questions.find(({ key }) => draft.values[key] === null);
  if (missing) {
    answerError.textContent = '请为七个问题分别评分。';
    answers.querySelector(`input[name="${missing.key}"]`).focus();
    return;
  }

  saving = true;
  answers.inert = true;
  saveButton.disabled = true;
  answerError.textContent = '';
  addVisitTime(draft);
  try {
    await api('/api/responses', {
      pid: session.pid, case_id: cases[index].id, ...draft.values,
      duration_ms: Math.round(draft.duration)
    });
  } catch (error) {
    answerError.textContent = error.message;
    return;
  } finally {
    saving = false;
    answers.inert = false;
    saveButton.disabled = false;
    if (answerError.textContent) saveButton.focus();
  }

  draft.duration = 0;
  if (index === cases.length - 1) showCompletion();
  else {
    index++;
    renderCase();
  }
}

function showCompletion() {
  completionDialog.returnValue = '';
  completionDialog.showModal();
}

function setAdmin(enabled) {
  admin = enabled;
  const url = new URL(location.href);
  if (enabled) url.searchParams.set('admin', '1');
  else url.searchParams.delete('admin');
  history.replaceState(null, '', url);
  adminOpen.hidden = !enabled;
  if (!enabled && adminDialog.open) adminDialog.close();
}

async function showAdmin() {
  if (!admin) return;
  const status = byId('admin-status');
  const table = byId('participants-table');
  status.textContent = '正在读取参与者记录。';
  table.hidden = true;
  adminDialog.showModal();
  try {
    const { participants } = await api('/api/participants');
    byId('participants-list').replaceChildren(...participants.map(item => {
      const row = element('tr');
      for (const value of [item.pid, item.name, item.response_count]) row.append(element('td', '', value));
      return row;
    }));
    status.textContent = participants.length ? `已登记 ${participants.length} 人` : '暂无登记记录。';
    table.hidden = participants.length === 0;
  } catch (error) {
    status.textContent = error.message;
  }
}

registration.addEventListener('submit', event => {
  event.preventDefault();
  startOrResume(false);
});
resumeButton.addEventListener('click', () => startOrResume(true));
answers.addEventListener('submit', save);
previousButton.addEventListener('click', () => {
  addVisitTime(currentDraft());
  index--;
  renderCase();
});
completionDialog.addEventListener('close', () => {
  visitStarted = performance.now();
  if (completionDialog.returnValue === 'home') {
    assessment.hidden = true;
    cover.hidden = false;
    nameInput.value = '';
    resumeButton.focus();
  }
});
byId('instructions-open').addEventListener('click', () => byId('instructions-dialog').showModal());
byId('admin-entry').addEventListener('click', () => {
  setAdmin(true);
  showAdmin();
});
adminOpen.addEventListener('click', showAdmin);
byId('admin-exit').addEventListener('click', () => {
  setAdmin(false);
  (cover.hidden ? byId('instructions-open') : byId('admin-entry')).focus();
});

resumeButton.hidden = !session;
if (admin) {
  adminOpen.hidden = false;
  showAdmin();
}
