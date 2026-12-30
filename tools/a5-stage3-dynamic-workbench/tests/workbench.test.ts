import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  NUMBER_POOL,
  buildDynamicPlan,
  evaluateEnteredCode,
  runCollisionAudit,
  validateDynamicContent,
} from '../src/content.ts';
import { loadUnifiedCardCatalog } from '../src/card-assets.ts';
import { loadExhibitAssetCatalog } from '../src/exhibit-assets.ts';
import { MockGlassesAdapter } from '@a5/glasses/adapters/mock-glasses.ts';
import { Stage3DynamicStore, type Clock } from '../src/store.ts';
import { createStage3DynamicApp } from '../src/app.ts';

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function reqJson(baseUrl: string, path: string, method = 'GET', body?: unknown): Promise<{ status: number; json: any }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  return { status: res.status, json };
}

test('1. 飞书 v14 编号池、20 张双负荷卡片、40 张油画与 200 组同轮防撞车校验', () => {
  assert.deepEqual(validateDynamicContent(), []);
  assert.equal(NUMBER_POOL.length, 11);

  const audit = runCollisionAudit();
  assert.equal(audit.ok, true);
  assert.equal(audit.checked_trial_pairs, 200);
  assert.deepEqual(audit.pool_errors, []);
  assert.deepEqual(audit.numeric_collisions, []);
  assert.deepEqual(audit.semantic_collisions, []);

  // 逐位正确率与顺序误输诊断纯函数校验
  const exact = evaluateEnteredCode('47583', '47583', '38574', 'backward');
  assert.equal(exact.code_exact_correct, true);
  assert.equal(exact.digit_exact_pos_correct_count, 5);
  assert.equal(exact.digit_exact_pos_accuracy, 1);
  assert.equal(exact.digit_pos_flags, '11111');
  assert.equal(exact.entered_forward_instead_of_backward, false);

  const partial = evaluateEnteredCode('47981', '47583', '38574', 'backward');
  assert.equal(partial.code_exact_correct, false);
  assert.equal(partial.digit_exact_pos_correct_count, 3);
  assert.equal(partial.digit_exact_pos_accuracy, 0.6);
  assert.equal(partial.digit_pos_flags, '11010');
  assert.equal(partial.digit_set_overlap_count, 3);
  assert.equal(partial.entered_forward_instead_of_backward, false);

  const forwardMistake = evaluateEnteredCode('38574', '47583', '38574', 'backward');
  assert.equal(forwardMistake.code_exact_correct, false);
  assert.equal(forwardMistake.entered_forward_instead_of_backward, true);
  assert.equal(forwardMistake.digit_set_overlap_rate, 1);

  // 20 张双负荷 PNG 通知卡片（10 ML + 10 MH）与 40 张展品油画（PRAC-A/B + X01-09 + Y01-09）
  const cards = loadUnifiedCardCatalog();
  assert.equal(cards.assets.size, 20);
  assert.deepEqual(cards.missing, []);
  assert.deepEqual(cards.invalid, []);

  const exhibits = loadExhibitAssetCatalog();
  assert.equal(exhibits.group_status.X.ready, true);
  assert.equal(exhibits.group_status.X.loaded_files, 20);
  assert.equal(exhibits.group_status.Y.ready, true);
  assert.equal(exhibits.group_status.Y.loaded_files, 20);

  // P01 的 ML 与 MH 自动互补画组与相反起始方向
  const mlPlan = buildDynamicPlan('P01', 'ML');
  const mhPlan = buildDynamicPlan('P01', 'MH');
  assert.notEqual(mlPlan.exhibit_group, mhPlan.exhibit_group);
  assert.notEqual(mlPlan.plan[1].direction, mhPlan.plan[1].direction);
  assert.equal(mlPlan.plan[0].exhibit_id, mlPlan.exhibit_group === 'X' ? 'PRAC-A' : 'PRAC-B');
  assert.equal(mhPlan.plan[0].exhibit_id, mhPlan.exhibit_group === 'X' ? 'PRAC-A' : 'PRAC-B');
});

test('2. 统一端到端：同一服务与库内完整跑通 ML（2位顺输）与 MH（限时4.5s+5位倒输）、分时记录、防剧透、Y/N 键与统一导出', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'a5-stage3-dynamic-test-'));
  const dbPath = join(dir, 'dynamic.sqlite');
  let wallOffsetMs = 0;
  const clock: Clock = {
    wall: () => Date.now() + wallOffsetMs,
    mono: () => performance.now(),
  };

  const adapter = new MockGlassesAdapter();
  const store = new Stage3DynamicStore(dbPath, adapter, 'mock', clock, {
    renderMode: 'image',
    et0DelayMs: 60,
    et2DelayMs: 60,
    mhRevealMs: 4500,
    mhRuleMode: 'backward',
  });
  const server = createStage3DynamicApp(store);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;

  try {
    // /api/meta 与静态页可访问
    const metaRes = await reqJson(base, '/api/meta');
    assert.equal(metaRes.status, 200);
    assert.equal(metaRes.json.card_display.loaded_count, 20);
    assert.equal(metaRes.json.collision_audit.checked_trial_pairs, 200);

    // ---------- Part A: ML 会话（P01，自动画组 X，2 位顺输） ----------
    const mlCreated = await reqJson(base, '/api/sessions', 'POST', {
      participant_id: 'P01',
      load_condition: 'ML',
    });
    assert.equal(mlCreated.status, 201);
    const mlSid = mlCreated.json.session_id as string;
    assert.equal(mlCreated.json.load_condition, 'ML');
    assert.equal(mlCreated.json.exhibit_group, 'X');

    const mlDetailInit = (await reqJson(base, `/api/sessions/${mlSid}/admin-detail`)).json.session;
    await reqJson(base, `/api/sessions/${mlSid}/intro-complete`, 'POST', { event_id: `${mlSid}-intro` });

    for (let i = 0; i < 10; i += 1) {
      const trPlan = mlDetailInit.trials[i].plan;
      const exSpec = mlDetailInit.snapshot.exhibits[trPlan.exhibit_id];
      const mView = (await reqJson(base, `/api/sessions/${mlSid}/mobile-view`)).json;
      assert.equal(mView.participant.current_trial.search_card.code_reveal_state, 'ALWAYS_SHOWN');
      assert.equal(mView.participant.current_trial.search_card.shown_code, exSpec.shown_code);
      assert.equal(exSpec.code_digits, 2);

      // 出发
      const dep = await reqJson(base, `/api/sessions/${mlSid}/depart`, 'POST', {
        event_id: `${mlSid}-dep-${i}`,
        trial_index: i,
      });
      assert.equal(dep.status, 200);
      assert.equal(dep.json.ui_mode, 'experimenter');

      if (trPlan.strategy === 'ET0') {
        await sleep(110);
        await store.pollDevice();
        // N 键不应关闭
        const nRes = await reqJson(base, '/api/active/key-n-ignored', 'POST', { event_id: `n-ml-${i}` });
        assert.equal(nRes.json.ignored, true);
        assert.ok(store.getActiveShowingMessage(), 'N 键不得关闭通知');
        // Y 键必须关闭
        const yRes = await reqJson(base, '/api/active/dismiss', 'POST', { event_id: `y-ml-${i}`, key: 'Y' });
        assert.equal(yRes.json.action, 'dismissed');
        await store.pollDevice();
        assert.equal(store.getActiveShowingMessage(), null);
      }

      // B 点展开与自绘大数字键盘提交（含选画/输码分时）
      const openRes = await reqJson(base, `/api/sessions/${mlSid}/exhibit-open`, 'POST', {
        event_id: `${mlSid}-exopen-${i}`,
        trial_index: i,
      });
      assert.equal(openRes.status, 200);
      assert.equal(openRes.json.choice.code_digits, 2);
      assert.equal(openRes.json.choice.number_rule_mode, 'forward');

      const subRes = await reqJson(base, `/api/sessions/${mlSid}/exhibit-submit`, 'POST', {
        event_id: `${mlSid}-exsub-${i}`,
        trial_index: i,
        painting_choice_side: exSpec.painting_correct_side,
        entered_code: exSpec.expected_input,
        exhibit_timing: {
          page_id: 'exh-test',
          t_open_mono: 1000,
          t_first_painting_mono: 1850,
          t_final_painting_mono: 1850,
          painting_change_count: 0,
          t_first_digit_mono: 2400,
          t_last_digit_mono: 3100,
          t_submit_mono: 3600,
          backspace_count: 0,
          clear_count: 0,
          keystrokes: [
            { key: exSpec.expected_input[0], rel_ms: 1400 },
            { key: exSpec.expected_input[1], rel_ms: 2100 },
          ],
        },
      });
      assert.equal(subRes.status, 200);
      assert.equal(subRes.json.exhibit_state, 'LOCKED_SUBMITTED');

      if (trPlan.strategy === 'ET2') {
        await sleep(110);
        await store.pollDevice();
        assert.ok(store.getActiveShowingMessage(), 'ET2 提交后应自动弹出');
        await reqJson(base, '/api/active/dismiss', 'POST', { event_id: `y-ml2-${i}`, key: 'Y' });
        await store.pollDevice();
      } else if (trPlan.strategy === 'ET3') {
        await sleep(90);
        assert.equal(store.getLatestMessageForTrial(mlSid, i), null, 'ET3 不得发送任何通知');
      }

      // 到达终点
      await reqJson(base, `/api/sessions/${mlSid}/arrival-end`, 'POST', {
        event_id: `${mlSid}-arr-${i}`,
        trial_index: i,
      });

      // 防剧透锁定检验：未提交 Part 1 时拒绝 Part 2
      const badP2 = await reqJson(base, `/api/sessions/${mlSid}/eval-part2`, 'POST', {
        event_id: `${mlSid}-badp2-${i}`,
        trial_index: i,
        q3_acceptability: 4,
        q4_preferred_strategy: 'ET2',
      });
      assert.equal(badP2.status, 400);

      // 提交 Part 1
      const isEt3 = trPlan.strategy === 'ET3';
      const stim = mlDetailInit.snapshot.stimuli[trPlan.stimulus_id];
      const p1 = await reqJson(base, `/api/sessions/${mlSid}/eval-part1`, 'POST', {
        event_id: `${mlSid}-e1-${i}`,
        trial_index: i,
        q1_interference: isEt3 ? 1 : 2,
        q2_awareness: isEt3 ? 'not_seen' : 'seen_clear',
        q2_1_choice: isEt3 ? null : stim.q2_1_correct_option,
      });
      assert.equal(p1.status, 200);
      assert.equal(p1.json.participant.phase, 'EVAL_PART2');

      // Part 1 提交后锁定，不得重复修改
      const dupP1 = await reqJson(base, `/api/sessions/${mlSid}/eval-part1`, 'POST', {
        event_id: `${mlSid}-e1dup-${i}`,
        trial_index: i,
        q1_interference: 5,
        q2_awareness: 'not_seen',
        q2_1_choice: null,
      });
      assert.equal(dupP1.status, 400);

      // 提交 Part 2
      const p2 = await reqJson(base, `/api/sessions/${mlSid}/eval-part2`, 'POST', {
        event_id: `${mlSid}-e2-${i}`,
        trial_index: i,
        q3_acceptability: 4,
        q4_preferred_strategy: 'ET2',
      });
      assert.equal(p2.status, 200);
    }

    const mlTlx = await reqJson(base, `/api/sessions/${mlSid}/nasa-tlx`, 'POST', {
      event_id: `${mlSid}-tlx`,
      scores: { mental: 2, physical: 2, temporal: 2, performance: 4, effort: 2, frustration: 1 },
    });
    assert.equal(mlTlx.status, 200);
    assert.equal(mlTlx.json.participant.phase, 'COMPLETED');

    // ---------- Part B: MH 会话（同一被试 P01，自动互补画组 Y，限时 4.5s + 5 位倒输） ----------
    const mhCreated = await reqJson(base, '/api/sessions', 'POST', {
      participant_id: 'P01',
      load_condition: 'MH',
    });
    assert.equal(mhCreated.status, 201);
    const mhSid = mhCreated.json.session_id as string;
    assert.equal(mhCreated.json.load_condition, 'MH');
    assert.equal(mhCreated.json.exhibit_group, 'Y');

    const mhDetailInit = (await reqJson(base, `/api/sessions/${mhSid}/admin-detail`)).json.session;
    await reqJson(base, `/api/sessions/${mhSid}/intro-complete`, 'POST', { event_id: `${mhSid}-intro` });

    for (let i = 0; i < 10; i += 1) {
      const trPlan = mhDetailInit.trials[i].plan;
      const exSpec = mhDetailInit.snapshot.exhibits[trPlan.exhibit_id];
      assert.equal(exSpec.code_digits, 5);
      assert.equal(exSpec.number_rule_mode, 'backward');

      // 1) 未点击限时查看前：编号被服务端隐藏，且禁止出发
      const lockedView = (await reqJson(base, `/api/sessions/${mhSid}/mobile-view`)).json;
      assert.equal(lockedView.participant.current_trial.search_card.code_reveal_state, 'LOCKED');
      assert.equal(lockedView.participant.current_trial.search_card.shown_code, null);
      const blockedDepart = await reqJson(base, `/api/sessions/${mhSid}/depart`, 'POST', {
        event_id: `${mhSid}-dep-early-${i}`,
        trial_index: i,
      });
      assert.equal(blockedDepart.status, 400);

      // 2) 点击限时查看 5 位编号：返回 REVEALING 与真实 5 位编号
      const revRes = await reqJson(base, `/api/sessions/${mhSid}/reveal-code`, 'POST', {
        event_id: `${mhSid}-rev-${i}`,
        trial_index: i,
      });
      assert.equal(revRes.status, 200);
      assert.equal(revRes.json.participant.current_trial.search_card.code_reveal_state, 'REVEALING');
      assert.equal(revRes.json.participant.current_trial.search_card.shown_code, exSpec.shown_code);
      const early = await reqJson(base, `/api/sessions/${mhSid}/depart`, 'POST', { trial_index: i });
      assert.equal(early.status, 400);
      assert.match(early.json.error, /编号隐藏后/);

      // 3) 4.5 秒到期后（快进可控时钟）：服务端自动隐藏，刷新页面也绝不再返回明文
      wallOffsetMs += 4600;
      const hiddenView = (await reqJson(base, `/api/sessions/${mhSid}/mobile-view`)).json;
      assert.equal(hiddenView.participant.current_trial.search_card.code_reveal_state, 'HIDDEN');
      assert.equal(hiddenView.participant.current_trial.search_card.shown_code, null);

      // 4) 出发
      const dep = await reqJson(base, `/api/sessions/${mhSid}/depart`, 'POST', {
        event_id: `${mhSid}-dep-${i}`,
        trial_index: i,
      });
      assert.equal(dep.status, 200);

      if (trPlan.strategy === 'ET0') {
        await sleep(110);
        await store.pollDevice();
        await reqJson(base, '/api/active/dismiss', 'POST', { event_id: `y-mh-${i}`, key: 'Y' });
        await store.pollDevice();
      }

      // 5) B 点展台提交：第 1 轮故意部分答对(3/5)，第 2 轮故意顺输误操作，其余全对
      await reqJson(base, `/api/sessions/${mhSid}/exhibit-open`, 'POST', {
        event_id: `${mhSid}-exopen-${i}`,
        trial_index: i,
      });
      let entered = exSpec.expected_input;
      if (i === 1) {
        // 改动第 3、5 位（保证 3/5 对）
        const d2 = exSpec.expected_input[2] === '9' ? '1' : '9';
        const d4 = exSpec.expected_input[4] === '9' ? '1' : '9';
        entered = `${exSpec.expected_input.slice(0, 2)}${d2}${exSpec.expected_input[3]}${d4}`;
      } else if (i === 2) {
        // 故意按正序输入，检验 entered_forward_instead_of_backward
        entered = exSpec.shown_code;
      }

      const subRes = await reqJson(base, `/api/sessions/${mhSid}/exhibit-submit`, 'POST', {
        event_id: `${mhSid}-exsub-${i}`,
        trial_index: i,
        painting_choice_side: exSpec.painting_correct_side,
        entered_code: entered,
        exhibit_timing: {
          page_id: 'exh-mh',
          t_open_mono: 2000,
          t_first_painting_mono: 2900,
          t_final_painting_mono: 3100,
          painting_change_count: 1,
          t_first_digit_mono: 3500,
          t_last_digit_mono: 6800,
          t_submit_mono: 7400,
          backspace_count: 1,
          clear_count: 0,
          keystrokes: entered.split('').map((k: string, idx: number) => ({ key: k, rel_ms: 1500 + idx * 650 })),
        },
      });
      assert.equal(subRes.status, 200);

      if (trPlan.strategy === 'ET2') {
        await sleep(110);
        await store.pollDevice();
        await reqJson(base, '/api/active/dismiss', 'POST', { event_id: `y-mh2-${i}`, key: 'Y' });
        await store.pollDevice();
      }

      await reqJson(base, `/api/sessions/${mhSid}/arrival-end`, 'POST', {
        event_id: `${mhSid}-arr-${i}`,
        trial_index: i,
      });
      const isEt3 = trPlan.strategy === 'ET3';
      const stim = mhDetailInit.snapshot.stimuli[trPlan.stimulus_id];
      await reqJson(base, `/api/sessions/${mhSid}/eval-part1`, 'POST', {
        event_id: `${mhSid}-e1-${i}`,
        trial_index: i,
        q1_interference: isEt3 ? 2 : 4,
        q2_awareness: isEt3 ? 'not_seen' : 'seen_clear',
        q2_1_choice: isEt3 ? null : stim.q2_1_correct_option,
      });
      await reqJson(base, `/api/sessions/${mhSid}/eval-part2`, 'POST', {
        event_id: `${mhSid}-e2-${i}`,
        trial_index: i,
        q3_acceptability: 3,
        q4_preferred_strategy: 'ET2',
      });
    }

    const mhTlx = await reqJson(base, `/api/sessions/${mhSid}/nasa-tlx`, 'POST', {
      event_id: `${mhSid}-tlx`,
      scores: { mental: 4, physical: 2, temporal: 4, performance: 3, effort: 4, frustration: 3 },
    });
    assert.equal(mhTlx.status, 200);
    assert.equal(mhTlx.json.participant.phase, 'COMPLETED');

    // 验证 MH 分时与逐位正确率入库精确度
    const mhFinal = store.getSession(mhSid);
    assert.equal(mhFinal.trials[1].exhibit_submission?.digit_exact_pos_correct_count, 3);
    assert.equal(mhFinal.trials[1].exhibit_submission?.digit_pos_flags, '11010');
    assert.equal(mhFinal.trials[1].exhibit_submission?.painting_select_browser_ms, 900);
    assert.equal(mhFinal.trials[1].exhibit_submission?.digit_entry_browser_ms, 3900);
    assert.equal(mhFinal.trials[1].exhibit_submission?.exhibit_total_browser_ms, 5400);
    assert.equal(mhFinal.trials[2].exhibit_submission?.entered_forward_instead_of_backward, true);

    // 验证导出 UTF-8 BOM 原始字节 + 统一/筛选 CSV + ML/MH 对比汇总 CSV
    const allCsvRes = await fetch(`${base}/api/export/all-trials.csv`);
    const allCsvBuf = Buffer.from(await allCsvRes.arrayBuffer());
    assert.deepEqual([...allCsvBuf.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
    const allLines = allCsvBuf.subarray(3).toString('utf8').trim().split('\n');
    assert.equal(allLines.length, 21); // 1 header + 10 ML + 10 MH
    assert.ok(allLines[0].includes('painting_select_browser_ms'));
    assert.ok(allLines[0].includes('digit_exact_pos_accuracy'));
    assert.ok(allLines[0].includes('entered_forward_instead_of_backward'));

    const mlOnlyLines = (await (await fetch(`${base}/api/export/all-trials.csv?load=ML`)).text()).trim().split('\n');
    const mhOnlyLines = (await (await fetch(`${base}/api/export/all-trials.csv?load=MH`)).text()).trim().split('\n');
    assert.equal(mlOnlyLines.length, 11);
    assert.equal(mhOnlyLines.length, 11);

    const sumText = await (await fetch(`${base}/api/export/summary.csv`)).text();
    assert.ok(sumText.includes('load_condition,ML'));
    assert.ok(sumText.includes('load_condition,MH'));

    // 验证 SQLite 追加式只读防篡改触发器
    assert.throws(() => store.db.exec("UPDATE dyn_events SET kind = 'hacked'"), /append-only/);
    assert.throws(() => store.db.exec('DELETE FROM dyn_events'), /append-only/);
  } finally {
    await store.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 60 });
  }
});

test('3. 提前到 B 点取消未触发 ET0 & 服务重启挂起消息标 unknown 且不重放', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'a5-stage3-dynamic-edge-'));
  const dbPath = join(dir, 'edge.sqlite');
  const adapter = new MockGlassesAdapter();
  const store = new Stage3DynamicStore(dbPath, adapter, 'mock', undefined, {
    et0DelayMs: 600,
    et2DelayMs: 600,
  });

  let storeClosed = false;
  try {
    const created = store.createSession('TEST', 'ML', { exhibitGroup: 'X' });
    store.completeIntro(created.session_id, 'e-intro', null);
    // 练习轮策略就是 ET0；出发后立刻在 600ms 到期前到达 B 点展台
    store.markDeparture(created.session_id, 'e-dep-0', 0, null);
    assert.ok(store.getPendingEt0Timer(created.session_id, 0));
    store.openExhibit(created.session_id, 'e-open-0', 0, null);
    assert.equal(store.getPendingEt0Timer(created.session_id, 0), null, '展开 B 点展台应立刻取消未到期 ET0');
    await sleep(650);
    assert.equal(store.getLatestMessageForTrial(created.session_id, 0), null, '已取消的 ET0 绝不得过期补弹');

    // 模拟数据库存在一条 sending 态未完结消息，重启后必须标 unknown 且绝不重放
    store.db
      .prepare(
        `INSERT INTO dyn_messages (request_id, session_id, trial_index, is_test, condition_code, strategy, stimulus_id, text, duration_ms, display_mode, device_id, server_run_id, created_mono_ms, created_wall_utc)
         VALUES ('req-crash-1', ?, 0, 0, 'PRAC-ET0', 'ET0', 'ML-P0', 'x', 15000, 'tone_timed_confirmable', 'mock-1', 'old-run', 1, '2026-12-28T00:00:00Z')`,
      )
      .run(created.session_id);
    store.db
      .prepare(
        `INSERT INTO dyn_message_log (request_id, kind, server_run_id, server_mono_ms, server_wall_utc, data_json)
         VALUES ('req-crash-1', 'send_requested', 'old-run', 1, '2026-12-28T00:00:00Z', '{}')`,
      )
      .run();
    await store.close();
    storeClosed = true;

    const store2 = new Stage3DynamicStore(dbPath, new MockGlassesAdapter(), 'mock');
    try {
      const msgs = store2.getMessagesForSession(created.session_id);
      const recovered = msgs.find((m) => m.record.request_id === 'req-crash-1');
      assert.equal(recovered?.delivery_status, 'unknown');
      assert.equal(recovered?.showing, false);
    } finally {
      await store2.close();
    }
  } finally {
    if (!storeClosed) await store.close().catch(() => {});
    rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 60 });
  }
});
