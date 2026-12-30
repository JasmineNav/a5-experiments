// A5 ML pilot（11.20）后台：会话、眼镜信息发送状态、拉丁方、现场位置与导出。
const root = document.getElementById('admin');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const STATUS = { send_requested: '发送中', accepted: '已发出', unacknowledged: '已发出（无回执）', unknown: '未知（重启）', failed: '失败', not_sent: '未发出', not_triggered: '未触发' };
const PHASE = { scenario: '情景', prestart: '起点', formal: '进行中', arrived: '已到终点', scales: '量表', done: '完成' };
const sec = ms => (ms == null ? '' : `${(ms / 1000).toFixed(1)} 秒`);
let content = null;
const tasksOf = p => { const g = Object.values(content.task_groups).find(x => x.participants.includes(p)); return g ? g.tasks.map(id => content.tasks.find(t => t.id === id)) : []; };
async function load() {
  const [info, sessions] = await Promise.all([fetch('/api/info').then(r => r.json()), fetch('/api/sessions').then(r => r.json())]);
  if (!content) content = (await fetch('/api/content').then(r => r.json())).content;
  const g = info.glasses, site = info.site;
  root.innerHTML = `<h1>A5 ML pilot（11.20 动态低负荷）后台</h1>
  <div class="card"><div>材料 ${esc(info.material_version)} · 理解题第2题 ${esc(info.q2_version)} · 监听 ${esc(info.host)}:${esc(info.port)} · 眼镜 <b>${g.source === 'mock' ? 'Mock（不产生呈现证据）' : `真机 ${esc(g.device_id ?? '')}`}</b>${g.problem ? ` <span class="bad">${esc(g.problem)}</span>` : ''}</div>
  <div>实验员操作台：<a href="/">/</a> · 平板访问地址：${info.lan_urls.length ? info.lan_urls.map(u => `<b>${esc(u.url)}</b>（${esc(u.name)}）`).join('、') : '<span class="warn">当前只监听本机（HOST=127.0.0.1），平板无法访问。</span>'}</div>
  <div class="small">T0：出发后满 ${content.timing.t0_after_start_ms / 1000} 秒（不含暂停）· T2：距目标2房间门口 ${content.timing.t2_distance_before_target_m ?? 5} 米 · 现场位置 ${esc(site.site_version)}${site.measured ? '' : '（<span class="warn">路标、平直路段入口与 T2 点尚未现场确定</span>）'}</div></div>
  <div class="card"><h2>拉丁方（每人 3 个任务顺序固定）</h2><div class="warn small">${esc(content.design.note)}</div><table id="latin-square"><thead><tr><th>被试</th><th>第 1 个任务</th><th>第 2 个任务</th><th>第 3 个任务</th></tr></thead><tbody>
  ${Object.entries(content.latin_square).map(([p, row]) => { const ts = tasksOf(p); return `<tr><td>${esc(p)}</td>${row.map((c, k) => `<td>${esc(ts[k]?.id)} ${esc(ts[k]?.title)}<br>${esc(ts[k]?.route.start)} → ${esc(ts[k]?.route.target1)} → ${esc(ts[k]?.route.target2)}<br>${esc(c)} · ${esc(ts[k]?.messages[c[0]].id)}</td>`).join('')}</tr>`; }).join('')}</tbody></table></div>
  <div class="card"><h2>全部会话导出（CSV）</h2><div class="row"><a href="/api/export/route.csv">路线事件（含路标）</a><a href="/api/export/info.csv">信息事件（T0/T1/T2 时刻与位置）</a><a href="/api/export/scales.csv">量表</a><a href="/api/export/summary.csv">每任务汇总（行走时间）</a></div></div>
  <div class="card"><h2>已上传的会话</h2><table id="sessions"><thead><tr><th>被试</th><th>阶段</th><th>任务 1</th><th>任务 2</th><th>任务 3</th><th>事件</th><th>下载</th></tr></thead><tbody>
  ${sessions.map(x => { const m = x.summary ?? {}; return `<tr><td><b>${esc(x.participant)}</b><div class="small muted">${esc((m.conditions ?? []).join(' / '))}</div></td><td>${esc(m.stage ?? '')}${m.aborted ? '（已终止）' : ''}${m.warnings ? `<div class="warn small">${m.warnings} 条提醒</div>` : ''}</td>
  ${(m.tasks ?? []).map(t => `<td class="small"><b>${esc(t.id)}</b> ${esc(PHASE[t.phase] ?? '未开始')}${t.trial_ms != null ? ` · 用时 ${sec(t.trial_ms)}` : ''}<br>信息：${esc(STATUS[t.message] ?? t.message ?? '—')}${t.trigger_ms != null ? `（${sec(t.trigger_ms)}）` : ''}</td>`).join('')}
  <td>${x.event_count}</td><td class="small"><a href="/api/sessions/${esc(x.session_id)}/export.json">JSON</a> · <a href="/api/sessions/${esc(x.session_id)}/route.csv">路线</a> · <a href="/api/sessions/${esc(x.session_id)}/info.csv">信息</a> · <a href="/api/sessions/${esc(x.session_id)}/scales.csv">量表</a> · <a href="/api/sessions/${esc(x.session_id)}/summary.csv">汇总</a></td></tr>`; }).join('') || `<tr><td colspan="7" class="muted">还没有会话。</td></tr>`}
  </tbody></table><p class="small muted">本页每 5 秒刷新。平板离线时的记录要等平板重新联网后才会出现；离线期间眼镜信息不会发送。</p></div>`;
}
load(); setInterval(load, 5000);
