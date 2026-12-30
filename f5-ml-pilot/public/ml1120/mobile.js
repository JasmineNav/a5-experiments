// iPad 负责决定实验触发。眼镜只接受材料内的消息并保存原始设备回执。
import { activeMs, messageTrigger, positionAt, PRESENTED_STATUSES, span, t0MessageFields, triggerType } from './core.js';

const key = id => `a5ml1120-mobile:messages:${id}`;
const pendingHere = new Set();
const statusKinds = new Set(['accepted', 'not_sent', 'failed', 'unknown', 'unacknowledged']);
const round = value => value == null ? null : Math.round(value * 10) / 10;
const iso = () => new Date().toISOString();

export function entries(id) {
  return JSON.parse(localStorage.getItem(key(id)) ?? '[]');
}

export function remember(id, records) {
  localStorage.setItem(key(id), JSON.stringify(records));
}

function update(id, requestId, patch) {
  const records = entries(id);
  const row = records.find(item => item.request_id === requestId);
  if (!row) return;
  remember(id, records.map(item => item === row ? { ...item, ...patch } : item));
}

export async function json(url, options = {}, timeout = 4000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(new URL(url, import.meta.url), { ...options, cache: 'no-store', signal: controller.signal });
    const value = await response.json();
    if (!response.ok) throw Object.assign(new Error(value.error ?? `HTTP ${response.status}`), { server: true });
    return value;
  } finally {
    clearTimeout(timer);
  }
}

export async function confirmReadDone(state, event) {
  const requestId = event.data.request_id;
  try {
    const response = await json('api/mobile/confirm', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ML-Mobile': '1' },
      body: JSON.stringify({ session_id: state.session_id, material_version: state.material_version, request_id: requestId }),
    }, 2000);
    if (response.request_id !== requestId) throw new Error('眼镜关闭回执不匹配');
    update(state.session_id, requestId, { read_done_confirmation: { status: 'accepted', wall_utc: iso() } });
    return true;
  } catch (error) {
    update(state.session_id, requestId, { read_done_confirmation: { status: 'unacknowledged', wall_utc: iso(),
      error: error instanceof Error ? error.message : String(error) } });
    return false;
  }
}

export function evaluate(state, events, pageId, appended) {
  const id = state.session_id;
  const records = entries(id);
  const dispatch = [];
  for (const [k, condition] of (state.conditions ?? []).entries()) {
    if (!condition) continue;
    const requestId = `${id}-${condition.task_id}-${condition.message_id}`;
    if (records.some(row => row.request_id === requestId)) continue;
    const trigger = messageTrigger(events, k, condition.timing);
    if (trigger.status === 'pending') continue;
    const event = trigger.event;
    const lag = event?.page_id === pageId ? Math.max(0, performance.now() - event.mono_ms) : null;
    // 恢复页面或补传数据不触发眼镜，即便旧事件仍在 3 秒以内。
    const fresh = !!appended && event?.id === appended.id && lag !== null && lag <= state.content.timing.max_trigger_lag_ms;
    const status = trigger.status === 'not_triggered' ? 'not_triggered' : fresh ? 'send_requested' : 'not_sent';
    const row = {
      request_id: requestId, session_id: id, participant: state.participant, task_index: k, task_id: condition.task_id,
      message_id: condition.message_id, message_type: condition.type, timing: condition.timing, text: condition.text,
      trigger_seq: event?.seq ?? null, trigger_event_id: event?.id ?? null,
      trigger_type: triggerType(event),
      ...t0MessageFields(state.content, state.tasks[k]),
      trigger_elapsed_ms: event && state.tasks[k].formal ? round(span(state.tasks[k].formal.start, event)) : null,
      trigger_active_ms: event ? round(activeMs(state.tasks[k].formal, event)) : null,
      trigger_wall_utc: event ? new Date(event.wall_ms).toISOString() : null,
      trigger_position: event ? positionAt(state, state.tasks[k], event) : null,
      trigger_lag_ms: round(lag), decided_wall: iso(), decided_mono: performance.now(), status,
      reasons: trigger.reasons ?? [], error: status === 'not_sent' ? 'trigger_expired_or_restored' : null,
      send_wall: null, send_mono: null, settled_wall: null, receipt: null, source: null, device_events: [],
    };
    records.push(row);
    if (fresh && status === 'send_requested') dispatch.push([row, event]);
  }
  if (dispatch.length || records.length !== entries(id).length) remember(id, records);
  for (const [row, event] of dispatch) void transmit(state, row, event);
}

async function transmit(state, row, event) {
  const id = row.session_id, requestId = row.request_id;
  const max = state.content.timing.max_trigger_lag_ms;
  const remaining = () => Math.max(0, Math.floor(max - (performance.now() - event.mono_ms)));
  pendingHere.add(requestId);
  let posted = false;
  try {
    const permit = await json('api/mobile/permit', {}, Math.max(1, remaining()));
    const ms = remaining();
    if (!permit.ready || !permit.ticket || !ms) throw new Error('眼镜未就绪或触发已超时');
    const t_send = iso();
    update(id, requestId, { source: 'device', send_wall: t_send, send_mono: performance.now() });
    posted = true;
    const reply = await json('api/mobile/send', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ML-Mobile': '1' },
      body: JSON.stringify({ session_id: id, participant: row.participant, task_index: row.task_index,
        request_id: requestId, material_version: state.material_version, ticket: permit.ticket, remaining_ms: ms }),
    }, Math.min(5000, ms + 1500));
    if (reply.request_id !== requestId || !statusKinds.has(reply.status)) throw new Error('眼镜回执不匹配');
    const t_ack = iso();
    update(id, requestId, { status: reply.status, error: reply.error ?? null, settled_wall: t_ack,
      receipt: { request_id: requestId, device_id: reply.device_id, source: 'device', status: reply.status,
        t_send, t_ack: reply.status === 'accepted' ? t_ack : null, t_display: null, t_hide: null,
        display_time_source: 'unavailable', error: reply.error ?? null, evidence: reply.evidence ?? null } });
  } catch (error) {
    try {
      update(id, requestId, { status: posted ? 'unacknowledged' : 'not_sent', source: 'device',
        settled_wall: iso(), error: error instanceof Error ? error.message : String(error) });
    } catch { /* 保留落盘的发送意图，恢复后只核对眼镜账本。 */ }
  } finally {
    pendingHere.delete(requestId);
  }
}

export function views(id, duration, deviceEvents = []) {
  const records = entries(id);
  return records.map(row => {
    const d = new Map([...row.device_events, ...deviceEvents.filter(event => event.request_id === row.request_id)]
      .map(event => [event.event_id, event]));
    const observed = [...d.values()];
    let status = row.status;
    if (observed.some(event => ['failed', 'cue_failed'].includes(event.kind))) status = 'failed';
    else if (observed.some(event => event.kind === 'accepted')) status = 'accepted';
    else if (status === 'send_requested' && !pendingHere.has(row.request_id)) status = 'unknown';
    const showing = observed.some(event => event.kind === 'drawn')
      && !observed.some(event => event.kind === 'hidden' || event.kind === 'failed')
      && Date.now() - Date.parse(row.send_wall) < duration + 2000;
    const error = observed.findLast(event => event.error)?.error ?? row.error;
    if (observed.length !== row.device_events.length) {
      update(id, row.request_id, { device_events: observed });
    }
    return { ...row, status, error, device_events: observed, presented: PRESENTED_STATUSES.includes(status),
      showing, remaining_ms: showing ? Math.max(0, duration - (Date.now() - Date.parse(row.send_wall))) : null, log: [] };
  });
}
