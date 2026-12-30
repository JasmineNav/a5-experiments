// A5 pilot4 MH01 后台：查看已上传的会话、下载导出、显示平板访问地址。
const root = document.getElementById('admin');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const REASON = { flat_entry: '进入平直路段', all_done: '15 题全部完成', target2: '到达目标2' };
const STAGE = { scenario: '情景导入', practice: '练习', formal: '正式任务', questionnaire: '问卷', interview: '访谈', done: '已完成' };
async function load() {
  const [info, sessions] = await Promise.all([fetch('/api/info').then(r => r.json()), fetch('/api/sessions').then(r => r.json())]);
  const s = info.site;
  root.innerHTML = `<h1>A5 pilot4（2）MH01 后台</h1>
  <div class="card"><div>材料 ${esc(info.material_version)} · 监听 ${esc(info.host)}:${esc(info.port)} · 不连接眼镜、不呈现信息</div>
  <div>本机操作台：<a href="/">/</a></div>
  <div>平板访问地址：${info.lan_urls.length ? info.lan_urls.map(u => `<b>${esc(u.url)}</b>（${esc(u.name)}）`).join('、') : '<span class="warn">当前只监听本机（HOST=127.0.0.1），平板无法访问；需要平板时用 HOST=0.0.0.0 启动。</span>'}</div>
  <div class="small muted">现场位置 ${esc(s.site_version)}${s.measured ? '' : '（<span class="warn">尚未现场测量</span>）'}：${esc(s.t0_spot.label)}＝${esc(s.t0_spot.description)}；${esc(s.flat_entry.label)}＝${esc(s.flat_entry.description)}</div></div>
  <div class="card"><h2>全部会话导出（CSV，Excel 可直接打开）</h2><div class="row">
  <a href="/api/export/questions.csv">逐题记录</a><a href="/api/export/route.csv">路线事件</a><a href="/api/export/info.csv">信息事件（候选时刻）</a><a href="/api/export/summary.csv">试次汇总</a></div></div>
  <div class="card"><h2>已上传的会话</h2><table><thead><tr><th>被试</th><th>创建（平板时间）</th><th>阶段</th><th>已上传事件</th><th>最后上传</th><th>记录题数</th><th>正确率</th><th>计算结束</th><th>T2</th><th>下载</th></tr></thead><tbody>
  ${sessions.map(x => { const m = x.summary ?? {}; return `<tr><td><b>${esc(x.participant)}</b><div class="small muted">${esc(x.material_version)}</div></td><td>${new Date(x.created_wall_ms).toLocaleString('zh-CN', { hour12: false })}</td><td>${esc(STAGE[m.stage] ?? m.stage ?? '')}${m.aborted ? '（已终止）' : ''}${m.warnings ? `<div class="warn small">${m.warnings} 条提醒</div>` : ''}</td><td>${x.event_count}</td><td>${x.last_received_at ? new Date(x.last_received_at).toLocaleTimeString('zh-CN', { hour12: false }) : ''}</td><td>${m.marked ?? '—'}</td><td>${m.accuracy == null ? '—' : `${Math.round(m.accuracy * 100)}%`}</td><td>${esc(REASON[m.calc_end_reason] ?? '—')}</td><td>${m.T2 == null ? '—' : m.T2 ? '✓' : '未触发'}</td>
  <td class="small"><a href="/api/sessions/${esc(x.session_id)}/export.json">JSON</a> · <a href="/api/sessions/${esc(x.session_id)}/questions.csv">逐题</a> · <a href="/api/sessions/${esc(x.session_id)}/route.csv">路线</a> · <a href="/api/sessions/${esc(x.session_id)}/info.csv">信息</a> · <a href="/api/sessions/${esc(x.session_id)}/summary.csv">汇总</a></td></tr>`; }).join('') || '<tr><td colspan="10" class="muted">还没有会话。平板上的记录联网后会自动上传到这里。</td></tr>'}
  </tbody></table><p class="small muted">本页每 5 秒刷新。表中只显示已上传的部分；平板离线时的记录要等平板重新联网后才会出现。</p></div>`;
}
load(); setInterval(load, 5000);
