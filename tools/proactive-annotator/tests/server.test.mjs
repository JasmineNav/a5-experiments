import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { inflateSync } from 'node:zlib';

const root = path.resolve(import.meta.dirname, '..');
const sampleCases = JSON.parse(await fs.readFile(path.join(root, 'data/cases.json'), 'utf8'));
const scenarios = ['S1-1', 'S1-2', 'S1-3', 'S1-4', 'S1-5', 'S1-6'];
const conditions = ['H01', 'H02', 'H03', 'L01', 'L02', 'L03'];
const expectedRows = [
  ['H01', 'H02', 'L03', 'H03', 'L02', 'L01'],
  ['H02', 'H03', 'H01', 'L01', 'L03', 'L02'],
  ['H03', 'L01', 'H02', 'L02', 'H01', 'L03'],
  ['L01', 'L02', 'H03', 'L03', 'H02', 'H01'],
  ['L02', 'L03', 'L01', 'H01', 'H03', 'H02'],
  ['L03', 'H01', 'L02', 'H02', 'L01', 'H03']
];
const visibleFields = ['id', 'scene_image', 'scene_fallback', 'card_image', 'card_position', 'card_title', 'scenario_text', 'card_body'];
const researcherFields = [
  'sub_scenario_id', 'sub_scenario_title', 'preset_level', 'timing_level', 'condition_code', 'service_type', 'generation_mode'
];
const ratingKeys = [
  'overall_value', 'instrumental_value', 'cognitive_value', 'hedonic_value',
  'intrusion_level', 'timing_appropriateness', 'information_acceptance'
];
const expectedHeader = 'pid,participant_name,latin_row,case_id,sub_scenario_id,preset_level,timing_level,overall_value,instrumental_value,cognitive_value,hedonic_value,intrusion_level,timing_appropriateness,information_acceptance,duration_ms,submitted_at';
const cardTitles = [
  ['展品解读', '观展记录'], ['展品定位', '拍摄建议'], ['路线建议', '特展预告'],
  ['互动指引', '饮水提示'], ['选购建议', '休息建议'], ['行程建议', '歌单推荐']
];

function assertTransparentCard(png, id) {
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', id);
  assert.equal(png.toString('ascii', 12, 16), 'IHDR', id);
  assert.equal(png.readUInt32BE(16), 740, id);
  const height = png.readUInt32BE(20);
  assert.ok([516, 520, 552, 602, 604, 636].includes(height), id);
  assert.equal(png[24], 8, id);
  assert.equal(png[25], 6, id);
  assert.equal(png[28], 0, id);

  const data = [];
  for (let offset = 8; offset < png.length;) {
    const size = png.readUInt32BE(offset);
    const end = offset + 12 + size;
    assert.ok(end <= png.length, id);
    if (png.toString('ascii', offset + 4, offset + 8) === 'IDAT') data.push(png.subarray(offset + 8, end - 4));
    offset = end;
  }
  assert.equal(png.toString('ascii', png.length - 8, png.length - 4), 'IEND', id);
  const rows = inflateSync(Buffer.concat(data));
  assert.equal(rows.length, height * (1 + 740 * 4), id);
  // 首行首像素没有左侧或上方像素，过滤前后的 Alpha（透明度）值相同。
  assert.equal(rows[4], 0, id);
}

async function startServer(t, seed) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'a5-proactive-test-'));
  const exportsDir = path.join(temp, 'exports');
  if (seed) {
    await fs.mkdir(exportsDir);
    await seed(exportsDir);
  }

  const child = spawn(process.execPath, [path.join(root, 'server.mjs')], {
    cwd: root,
    env: { ...process.env, PORT: '0', HOST: '127.0.0.1', A5_EXPORTS_DIR: exportsDir, A5_CASES_PATH: path.join(root, 'data/cases.json') },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const closed = once(child, 'close');
  let logs = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { logs += chunk; });
  t.after(async () => {
    child.kill();
    await closed;
    assert.equal(path.dirname(temp), os.tmpdir());
    assert.ok(path.basename(temp).startsWith('a5-proactive-test-'));
    await fs.rm(temp, { recursive: true, force: true });
  });
  const address = await new Promise((resolve, reject) => {
    let output = '';
    const timeout = setTimeout(() => reject(new Error(`服务启动超时。\n${logs}`)), 5000);
    child.stdout.setEncoding('utf8').on('data', chunk => {
      output += chunk;
      const url = output.match(/http:\/\/127\.0\.0\.1:\d+(?=\s)/)?.[0];
      if (url) {
        clearTimeout(timeout);
        resolve(url);
      }
    });
    child.once('close', code => {
      clearTimeout(timeout);
      reject(new Error(`服务已退出，退出码为 ${code}。\n${logs}`));
    });
  });
  const get = pathname => fetch(address + pathname);
  const post = (pathname, body) => fetch(address + pathname, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  return { get, post, exportsDir };
}

test('健康检查、博物馆评估页面、场景与 36 张透明卡片可以访问', async t => {
  const { get } = await startServer(t);
  const health = await get('/api/health');
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true, service: 'proactive-annotator' });
  const home = await get('/');
  assert.equal(home.status, 200);
  const html = await home.text();
  assert.match(html, /共 6 题，每题模拟博物馆参观中的一个独立环节/);
  assert.match(html, /一、信息价值评价/);
  assert.match(html, /二、当前时机与接受度评价/);
  assert.match(html, /<img id="ar-card-image" class="ar-card-image" alt="">/);
  assert.doesNotMatch(html, /id="(?:ar-card|card-title|card-body)"|class="assistant-icon"/);
  assert.doesNotMatch(html, /偏好排序|<details|type="checkbox"/);

  const scene = await get('/assets/scenes/museum_visit.png');
  assert.equal(scene.status, 200);
  assert.equal(scene.headers.get('content-type'), 'image/png');
  assert.ok((await scene.arrayBuffer()).byteLength > 0);

  const { cases } = await (await get('/api/bootstrap')).json();
  const visible = cases.find(item => item.card_body === sampleCases[0].card_body);
  const [published, original] = await Promise.all([get(visible.scene_image), get(sampleCases[0].scene_image)]);
  assert.equal(published.status, original.status);
  assert.deepEqual(await published.arrayBuffer(), await original.arrayBuffer());

  const visibleByBody = new Map(cases.map(item => [item.card_body, item]));
  for (const item of sampleCases) {
    const publicItem = visibleByBody.get(item.card_body);
    const [direct, masked] = await Promise.all([get(item.card_image), get(publicItem.card_image)]);
    for (const asset of [direct, masked]) {
      assert.equal(asset.status, 200, item.id);
      assert.equal(asset.headers.get('content-type'), 'image/png', item.id);
    }
    const png = Buffer.from(await direct.arrayBuffer());
    assertTransparentCard(png, item.id);
    assert.deepEqual(Buffer.from(await masked.arrayBuffer()), png, item.id);
  }
  assert.equal((await get('/assets/case-cards/S1-1-H01')).status, 404);
  assert.equal((await get('/assets/cards/..%2fscenes%2fmuseum_visit.png')).status, 404);
});

test('加载 36 道题，参与者初始化隐藏研究条件，主试初始化保留完整题目', async t => {
  const { get } = await startServer(t);
  const visible = await (await get('/api/bootstrap?admin=0')).json();
  const restricted = await (await get('/api/bootstrap?admin=1')).json();
  assert.equal(visible.admin, false);
  assert.equal(visible.participant, null);
  assert.deepEqual(visible.responses, []);
  assert.ok(Array.isArray(visible.fonts));
  for (const font of visible.fonts) assert.equal(font.family, 'PICO Sans SC');

  assert.equal(visible.cases.length, 36);
  assert.equal(new Set(visible.cases.map(item => item.id)).size, 36);
  for (const item of visible.cases) {
    assert.deepEqual(Object.keys(item).sort(), [...visibleFields].sort());
    assert.match(item.id, /^[a-f0-9]{16}$/);
    assert.equal(item.scene_image, `/assets/case-scenes/${item.id}`);
    assert.equal(item.card_image, `/assets/case-cards/${item.id}`);
  }
  assert.doesNotMatch(JSON.stringify(visible), /S1-[1-6]-[HL]0[1-3]/);

  assert.equal(restricted.admin, true);
  assert.deepEqual(restricted.cases, sampleCases);
  assert.deepEqual(restricted.cases.map(item => item.id), scenarios.flatMap(scenario => conditions.map(code => `${scenario}-${code}`)));
  for (const [index, item] of restricted.cases.entries()) {
    const scenarioIndex = Math.floor(index / conditions.length);
    const conditionIndex = index % conditions.length;
    const timing = ['early', 'sync', 'delay'][conditionIndex % 3];
    assert.deepEqual(Object.keys(item).sort(), [...visibleFields, ...researcherFields].sort());
    assert.equal(item.sub_scenario_id, scenarios[scenarioIndex]);
    assert.equal(item.condition_code, conditions[conditionIndex]);
    assert.equal(item.preset_level, conditionIndex < 3 ? 'high' : 'low');
    assert.equal(item.timing_level, timing);
    assert.equal(item.scene_image, `/assets/scenes/s1_${scenarioIndex + 1}_${timing}.jpg`);
    assert.equal(item.scene_fallback, '/assets/scenes/museum_visit.png');
    assert.equal(item.card_image, `/assets/cards/${item.id}.png`);
    assert.equal(item.card_position, 'top-right');
    assert.equal(item.card_title, cardTitles[scenarioIndex][Math.floor(conditionIndex / 3)]);
    assert.ok(item.card_body.length > 0, item.id);
    assert.ok(visible.cases.some(publicItem => publicItem.card_title === item.card_title &&
      publicItem.card_body === item.card_body && publicItem.scenario_text === item.scenario_text));
    const pairedIndex = index + (conditionIndex < 3 ? 3 : -3);
    assert.equal(item.scenario_text, restricted.cases[pairedIndex].scenario_text, item.id);
  }
  const byId = new Map(restricted.cases.map(item => [item.id, item]));
  assert.match(byId.get('S1-1-H01').card_body, /^您的前方十米/);
  assert.match(byId.get('S1-6-H01').card_body, /^临近闭馆还有20分钟/);
  assert.match(byId.get('S1-6-H02').card_body, /一条\n快捷/);
  assert.match(byId.get('S1-6-H03').card_body, /一条\n快捷/);
  assert.equal(byId.get('S1-6-L02').card_body, '今天的参观已经结束，回程路上可以放松一下，需要我帮你准备一份轻松舒缓的歌单吗？');
  assert.deepEqual(
    restricted.cases.filter(item => item.sub_scenario_id === 'S1-2').map(item => item.generation_mode),
    ['通用服务', '通用服务', '通用服务', '个性化服务', '个性化服务', '个性化服务']
  );
});

test('每组六人各使用一行，按参观顺序覆盖所有条件并保留续答顺序', async t => {
  const { get, post, exportsDir } = await startServer(t);
  assert.equal((await post('/api/participants/register', { name: '  ' })).status, 400);
  const { cases: publicItems } = await (await get('/api/bootstrap')).json();
  const publicByCard = new Map(publicItems.map(item => [item.card_body, item.id]));
  const casesById = new Map(sampleCases.map(item => [item.id, item]));
  const participants = [];
  const registered = [];

  for (let index = 0; index < 12; index++) {
    const response = await post('/api/participants/register', { name: `  参与者 ${index + 1}  ` });
    assert.equal(response.status, 201);
    const { participant } = await response.json();
    const pid = `U${String(index + 1).padStart(3, '0')}`;
    assert.equal(participant.pid, pid);
    assert.equal(participant.name, `参与者 ${index + 1}`);
    assert.equal(Object.hasOwn(participant, 'latin_row'), false);
    registered.push(participant);

    const adminData = await (await get(`/api/bootstrap?pid=${pid}&admin=1`)).json();
    const assigned = adminData.participant;
    participants.push(assigned);
    assert.equal(assigned.pid, pid);
    const items = assigned.case_order.map(id => casesById.get(id));
    assert.deepEqual(items.map(item => item.sub_scenario_id), scenarios);
    assert.deepEqual(items.map(item => item.condition_code), expectedRows[assigned.latin_row]);
    assert.deepEqual(items.map(item => item.condition_code).sort(), conditions);
    assert.deepEqual(participant.case_order, items.map(item => publicByCard.get(item.card_body)));
  }

  for (const block of [participants.slice(0, 6), participants.slice(6)]) {
    assert.deepEqual(block.map(item => item.latin_row).sort(), [0, 1, 2, 3, 4, 5]);
    for (const [index, scenario] of scenarios.entries()) {
      assert.deepEqual(block.map(item => item.case_order[index]).sort(), conditions.map(code => `${scenario}-${code}`));
    }
    const transitions = new Set();
    for (const { latin_row } of block) {
      const row = expectedRows[latin_row];
      for (let index = 1; index < row.length; index++) transitions.add(`${row[index - 1]}-${row[index]}`);
    }
    assert.equal(transitions.size, 30);
  }

  const resumed = await post('/api/participants/register', { name: '参与者 1', pid: 'U001' });
  assert.equal(resumed.status, 200);
  assert.deepEqual((await resumed.json()).participant, registered[0]);
  const resumedData = await (await get('/api/bootstrap?pid=U001')).json();
  assert.deepEqual(resumedData.participant, registered[0]);
  const onDisk = JSON.parse(await fs.readFile(path.join(exportsDir, 'participants.json'), 'utf8'));
  assert.deepEqual(onDisk, participants);
});

test('校验七项整数评分，按参与者和题目合并重答，并按指定列导出', async t => {
  const { get, post, exportsDir } = await startServer(t);
  const { participant } = await (await post('/api/participants/register', { name: '林,小"雨' })).json();
  const scores = {
    overall_value: 4, instrumental_value: 5, cognitive_value: 3, hedonic_value: 2,
    intrusion_level: 1, timing_appropriateness: 4, information_acceptance: 5
  };
  const [firstId, secondId] = participant.case_order;
  const original = { pid: participant.pid, case_id: firstId, ...scores, duration_ms: 1234 };
  for (const key of ratingKeys) {
    for (const invalid of [undefined, 0, 6, 2.5, '3']) {
      const rejected = await post('/api/responses', { ...original, [key]: invalid });
      assert.equal(rejected.status, 400, `${key} 等于 ${invalid}`);
      assert.match((await rejected.json()).error, /七个问题/);
    }
  }
  for (const invalid of [
    { pid: 'U999' }, { case_id: '未知题目' }, { case_id: 'S1-1-H02' }, { duration_ms: -1 }
  ]) {
    assert.equal((await post('/api/responses', { ...original, ...invalid })).status, 400);
  }
  assert.deepEqual((await (await get('/api/bootstrap?pid=U001')).json()).responses, []);

  const first = await post('/api/responses', original);
  assert.equal(first.status, 200);
  const firstSaved = (await first.json()).response;
  assert.deepEqual(firstSaved, { case_id: firstId, ...scores, duration_ms: 1234, submitted_at: firstSaved.submitted_at });
  const second = await post('/api/responses', { ...original, case_id: secondId, duration_ms: undefined });
  assert.equal(second.status, 200);
  const secondSaved = (await second.json()).response;
  assert.equal(secondSaved.duration_ms, null);
  const revised = await post('/api/responses', { ...original, overall_value: 5, information_acceptance: 1, duration_ms: 2500 });
  assert.equal(revised.status, 200);
  const latest = (await revised.json()).response;

  const bootstrap = await (await get('/api/bootstrap?pid=U001')).json();
  assert.deepEqual(bootstrap.responses, [latest, secondSaved]);
  const adminData = await (await get('/api/bootstrap?pid=U001&admin=1')).json();
  const [firstCase, secondCase] = adminData.participant.case_order;
  assert.deepEqual(adminData.responses, [
    { ...latest, case_id: firstCase }, { ...secondSaved, case_id: secondCase }
  ]);
  const listing = await (await get('/api/participants')).json();
  assert.deepEqual(listing.participants, [{ ...adminData.participant, response_count: 2 }]);

  const log = (await fs.readFile(path.join(exportsDir, 'responses.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(log.map(record => record.case_id), [firstCase, secondCase, firstCase]);
  assert.equal(log[0].overall_value, 4);
  assert.equal(log[2].overall_value, 5);
  assert.equal(log[2].latin_row, adminData.participant.latin_row);

  const download = await get('/api/export.csv');
  assert.equal(download.status, 200);
  assert.equal(download.headers.get('content-disposition'), 'attachment; filename="responses.csv"');
  const csv = Buffer.from(await download.arrayBuffer()).toString('utf8');
  assert.equal(csv, await fs.readFile(path.join(exportsDir, 'responses.csv'), 'utf8'));
  assert.deepEqual(csv.split('\r\n'), [
    `\uFEFF${expectedHeader}`,
    `U001,"林,小""雨",0,S1-1-H01,S1-1,high,early,5,5,3,2,1,4,1,2500,${latest.submitted_at}`,
    `U001,"林,小""雨",0,S1-2-H02,S1-2,high,sync,4,5,3,2,1,4,5,,${secondSaved.submitted_at}`,
    ''
  ]);
});

test('已有餐厅记录保留在原始文件中，博物馆评估只读取当前题目', async t => {
  const oldParticipant = { pid: 'U001', name: '原参与者', seed: 1, case_order: ['S01-01-H'] };
  const oldResponse = JSON.stringify({ pid: 'U001', case_id: 'S01-01-H', overall_value: 4 }) + '\n';
  const { get, post, exportsDir } = await startServer(t, async directory => {
    await fs.writeFile(path.join(directory, 'participants.json'), JSON.stringify([oldParticipant]));
    await fs.writeFile(path.join(directory, 'responses.jsonl'), oldResponse);
  });
  const bootstrap = await (await get('/api/bootstrap?pid=U001')).json();
  assert.equal(bootstrap.participant, null);
  assert.deepEqual(bootstrap.responses, []);

  const registered = await post('/api/participants/register', { name: '博物馆参与者' });
  assert.equal(registered.status, 201);
  assert.equal((await registered.json()).participant.pid, 'U002');
  const persisted = JSON.parse(await fs.readFile(path.join(exportsDir, 'participants.json'), 'utf8'));
  assert.deepEqual(persisted[0], oldParticipant);
  assert.equal(await fs.readFile(path.join(exportsDir, 'responses.jsonl'), 'utf8'), oldResponse);
  assert.equal(await (await get('/api/export.csv')).text(), expectedHeader + '\r\n');
});
