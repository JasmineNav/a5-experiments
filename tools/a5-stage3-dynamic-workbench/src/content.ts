import { createHash } from 'node:crypto';

export const EXPERIMENT_ID = 'a5-stage3-dynamic-unified-v1';
export const MATERIAL_VERSION = 'a5-stage3-dynamic-feishu-v14.1-20261228';

/** 眼镜卡片默认最长显示时长（15 秒，与静态 SH/SL 及 v2.4.1 显示端能力对齐） */
export const DISPLAY_DURATION_MS = 15000;
export const DISPLAY_MODE = 'tone_timed_confirmable' as const;

/** ET0 / ET2 自动触发默认延时 */
export const DEFAULT_ET0_DELAY_MS = 4000;
export const MIN_ET0_DELAY_MS = 0;
export const MAX_ET0_DELAY_MS = 12000;
export const DEFAULT_ET2_DELAY_MS = 3000;
export const MIN_ET2_DELAY_MS = 0;
export const MAX_ET2_DELAY_MS = 10000;
export const AUDIO_PREWARM_LEAD_MS = 1500;

/** MH 起点 5 位编号限时展示时长（飞书 v14 锁定 4–5 秒，默认 4500ms） */
export const DEFAULT_MH_REVEAL_MS = 4500;
export const MIN_MH_REVEAL_MS = 3000;
export const MAX_MH_REVEAL_MS = 8000;

/** ML 前置情境与寻访卡最小阅读防误触时长 */
export const CONTEXT_MIN_READ_MS = 1200;

export const ALLOWED_PARTICIPANTS = [
  'TEST',
  'P01',
  'P02',
  'P03',
  'P04',
  'P05',
  'P06',
  'P07',
  'P08',
  'P09',
  'P10',
] as const;

export type ParticipantId = (typeof ALLOWED_PARTICIPANTS)[number];
export type LoadCondition = 'ML' | 'MH';
export type NumberRuleMode = 'forward' | 'backward';
export type ValueTier = 'high' | 'mid' | 'low' | 'practice';
export type StrategyCode = 'ET0' | 'ET2' | 'ET3';
export type AwarenessCode = 'seen_clear' | 'seen_unclear' | 'not_seen' | 'unsure';
export type WalkDirection = 'A_TO_C' | 'C_TO_A';
export type ExhibitGroup = 'X' | 'Y';
export type SideCode = 'left' | 'right';
export type BehaviorMarkerKind = 'slowdown' | 'stop' | 'drift';

export interface DynamicCondition {
  code: string;
  value_tier: ValueTier;
  value_label: string;
  strategy: StrategyCode;
  strategy_label: string;
}

export interface DynamicStimulus {
  id: string;
  load_condition: LoadCondition;
  source_ref: string;
  evidence_tier: 'stage2_validated' | 'pilot_confirm_needed' | 'practice';
  value_tier: ValueTier;
  value_label: string;
  layout_type: 'B';
  app: string;
  sender: string;
  body: string;
  glasses_text: string;
  context: string;
  q2_1_question: string;
  q2_1_options: readonly { key: 'A' | 'B' | 'C' | 'D' | 'E'; text: string }[];
  q2_1_correct_option: 'A' | 'B' | 'C' | 'D';
}

export interface NumberPoolSlot {
  slot_id: string;
  ml_2_forward: string;
  mh_5_shown: string;
  mh_5_backward: string;
}

export interface ExhibitBaseSpec {
  id: string;
  slot_id: string;
  group: ExhibitGroup | 'PRAC';
  order: number;
  is_practice: boolean;
  feature_label: string;
  target_description: string;
  distractor_description: string;
  target_file_stem: string;
  distractor_file_stem: string;
  painting_correct_side: SideCode;
  /** 同轮语义防撞车核心实体词（目标画与干扰画关键名词） */
  semantic_keywords: readonly string[];
}

export interface TrialExhibitSpec extends ExhibitBaseSpec {
  shown_code: string;
  expected_input: string;
  code_digits: number;
  number_rule_mode: NumberRuleMode;
  start_reveal_limit_ms: number | null;
}

export interface PlannedTrial {
  trial_index: number;
  is_practice: boolean;
  load_condition: LoadCondition;
  task_code: string;
  slot_id: string;
  exhibit_id: string;
  exhibit_group: ExhibitGroup | 'PRAC';
  direction: WalkDirection;
  direction_label: string;
  start_point: 'A' | 'C';
  end_point: 'A' | 'C';
  condition_code: string;
  value_tier: ValueTier;
  value_label: string;
  strategy: StrategyCode;
  strategy_label: string;
  stimulus_id: string;
}

export interface ScaleOptionSpec {
  value: number;
  label: string;
}

export interface NasaTlxItemSpec {
  key: 'mental' | 'physical' | 'temporal' | 'performance' | 'effort' | 'frustration';
  label: string;
  question: string;
  options: readonly ScaleOptionSpec[];
  invert_for_workload: boolean;
}

export interface ParticipantDynamicMeta {
  participant_id: ParticipantId;
  state_order: 'ML_FIRST' | 'MH_FIRST';
  state_order_note: string;
  ml: {
    recommended_exhibit_group: ExhibitGroup;
    trial1_direction: WalkDirection;
    practice_direction: WalkDirection;
  };
  mh: {
    recommended_exhibit_group: ExhibitGroup;
    trial1_direction: WalkDirection;
    practice_direction: WalkDirection;
  };
}

export interface CollisionReport {
  ok: boolean;
  checked_trial_pairs: number;
  pool_errors: string[];
  numeric_collisions: string[];
  semantic_collisions: string[];
  semantic_weak_notes: string[];
}

export const CONDITIONS: readonly DynamicCondition[] = Object.freeze([
  { code: 'H-ET0', value_tier: 'high', value_label: '高价值', strategy: 'ET0', strategy_label: '即时介入' },
  { code: 'H-ET2', value_tier: 'high', value_label: '高价值', strategy: 'ET2', strategy_label: '延迟至节点介入' },
  { code: 'H-ET3', value_tier: 'high', value_label: '高价值', strategy: 'ET3', strategy_label: '不主动弹出' },
  { code: 'M-ET0', value_tier: 'mid', value_label: '中价值', strategy: 'ET0', strategy_label: '即时介入' },
  { code: 'M-ET2', value_tier: 'mid', value_label: '中价值', strategy: 'ET2', strategy_label: '延迟至节点介入' },
  { code: 'M-ET3', value_tier: 'mid', value_label: '中价值', strategy: 'ET3', strategy_label: '不主动弹出' },
  { code: 'L-ET0', value_tier: 'low', value_label: '低价值', strategy: 'ET0', strategy_label: '即时介入' },
  { code: 'L-ET2', value_tier: 'low', value_label: '低价值', strategy: 'ET2', strategy_label: '延迟至节点介入' },
  { code: 'L-ET3', value_tier: 'low', value_label: '低价值', strategy: 'ET3', strategy_label: '不主动弹出' },
]);

export const CONDITION_BY_CODE = new Map<string, DynamicCondition>(CONDITIONS.map((c) => [c.code, c]));

export const EXHIBIT_STANDBY_PROMPT = '请走到展台前，轻点屏幕查看展品';
export const EXHIBIT_SUBMITTED_PROMPT =
  '本轮寻访任务已完成，无需再记忆展品信息，请自然步行前往终点评价台';

export function buildRoleCard(load: LoadCondition, mhRevealMs: number, mhRuleMode: NumberRuleMode) {
  if (load === 'ML') {
    return Object.freeze({
      title: '动态低负荷（ML）观展寻访实验说明',
      subtitle: '美术馆走廊模拟观展（1 轮练习 + 9 轮正式 · 2 位顺序输入）',
      summary:
        '请想象你正在一座安静的美术馆走廊中自然观展。每一轮你会先查看一小段生活情境与一张展品寻访卡（记住 1 项画作特征和 2 位藏品编号），然后沿走廊直线步行到中间 B 点电子展台选出目标画作、并用屏幕内置数字键盘顺序输入 2 位编号，提交后继续自然步行前往终点完成简短评价。',
      rules: Object.freeze([
        '任务规则：出发前记住「1 项画作特征」和「2 位藏品编号」；走到 B 点展台后，轻点屏幕展开两幅画作，先点选目标画作，再用内置大数字键盘按正常顺序输入 2 位编号并点击「确认提交」。',
        '完成提示：提交后无需再记忆展品信息，直接沿原方向自然步行前往终点评价台即可，全程无需中途掉头。',
        '眼镜通知与按键：行走过程中，智能眼镜可能会弹出日常消息通知（也有部分轮次不会弹出）。你可以按自己真实习惯决定是否查看；看完后可按手持无线按键的 Y 键关闭（N 键不起作用），不按键也会在 15 秒后自动消失。',
        '安全优先：行走过程请保持自然舒适的步速，无需为了看清通知而勉强快走；如需要放慢脚步或短暂停步，请以自身行走安全为第一原则。',
      ]),
    });
  }
  const secStr = (mhRevealMs / 1000).toFixed(1).replace(/\.0$/, '');
  const orderText = mhRuleMode === 'backward' ? '倒序输入 5 位（从最后一位往前输）' : '顺序输入 5 位';
  return Object.freeze({
    title: '动态高负荷（MH）展馆调研寻访实验说明',
    subtitle: `美术馆走廊模拟展品调研（1 轮练习 + 9 轮正式 · 5 位${mhRuleMode === 'backward' ? '倒序' : '顺序'}输入）`,
    summary: `请想象你正在展馆走廊中进行实地展品调研与编目核对。每一轮你会先查看生活情境与画作特征，然后点击限时查看「5 位藏品编号」（仅展示 ${secStr} 秒后自动隐藏并提示起步）；步行到中间 B 点电子展台后，选出目标画作并用屏幕内置数字键盘${orderText}，提交后继续自然步行前往终点评价。`,
    rules: Object.freeze([
      `限时记忆规则：出发前先读情境与画作特征，准备好后点击查看「5 位藏品编号」；编号仅限时显示 ${secStr} 秒后自动隐藏，隐藏后立刻起步走向 B 点展台。`,
      `B 点核对规则：走到 B 点轻点屏幕展开两幅画作，先点选目标画作，再用屏幕内置大数字键盘${orderText}，满 5 位后点击「确认提交」（不可调用系统键盘）。`,
      '完成提示：提交后无需再记忆画作和数字，直接沿原方向自然步行前往终点评价台即可，全程无需中途掉头。',
      '眼镜通知与安全优先：行走中眼镜可能会弹出消息通知，看完可按手中 Y 键关闭（N 键不起作用），不按 15 秒自动消失。全程安全第一，可随时自然放慢脚步或短暂停步。',
    ]),
  });
}

/* ---------- 飞书 v14 锁定：已校验的 11 组 2 位顺输 / 5 位倒序藏品编号池 ---------- */

export const NUMBER_POOL: readonly NumberPoolSlot[] = Object.freeze([
  { slot_id: 'PRAC-A', ml_2_forward: '47', mh_5_shown: '17364', mh_5_backward: '46371' },
  { slot_id: 'PRAC-B', ml_2_forward: '83', mh_5_shown: '26975', mh_5_backward: '57962' },
  { slot_id: '01', ml_2_forward: '29', mh_5_shown: '38574', mh_5_backward: '47583' },
  { slot_id: '02', ml_2_forward: '64', mh_5_shown: '47283', mh_5_backward: '38274' },
  { slot_id: '03', ml_2_forward: '94', mh_5_shown: '82473', mh_5_backward: '37428' },
  { slot_id: '04', ml_2_forward: '58', mh_5_shown: '59642', mh_5_backward: '24695' },
  { slot_id: '05', ml_2_forward: '82', mh_5_shown: '85947', mh_5_backward: '74958' },
  { slot_id: '06', ml_2_forward: '71', mh_5_shown: '94628', mh_5_backward: '82649' },
  { slot_id: '07', ml_2_forward: '53', mh_5_shown: '62497', mh_5_backward: '79426' },
  { slot_id: '08', ml_2_forward: '26', mh_5_shown: '72963', mh_5_backward: '36927' },
  { slot_id: '09', ml_2_forward: '73', mh_5_shown: '72631', mh_5_backward: '13627' },
]);

export const NUMBER_POOL_BY_SLOT = new Map<string, NumberPoolSlot>(NUMBER_POOL.map((s) => [s.slot_id, s]));

/** 画作正确侧非交替序列（R,R,L,R,L,L,R,L,R：左 4 / 右 5，连续最多 2 次） */
const FORMAL_PAINTING_SIDES: readonly SideCode[] = Object.freeze([
  'right',
  'right',
  'left',
  'right',
  'left',
  'left',
  'right',
  'left',
  'right',
]);

/* ---------- 全部 20 组（40 张）展品规格（同步 Codex 最新视觉审核寻访特征词） ---------- */

export const PRACTICE_EXHIBITS: Readonly<Record<ExhibitGroup, ExhibitBaseSpec>> = Object.freeze({
  X: {
    id: 'PRAC-A',
    slot_id: 'PRAC-A',
    group: 'PRAC',
    order: 0,
    is_practice: true,
    feature_label: '一把红色雨伞',
    target_description: '一把红色雨伞',
    distractor_description: '红棕色木吉他',
    target_file_stem: 'PRAC-A_target',
    distractor_file_stem: 'PRAC-A_distractor',
    painting_correct_side: 'left',
    semantic_keywords: ['雨伞', '吉他'],
  },
  Y: {
    id: 'PRAC-B',
    slot_id: 'PRAC-B',
    group: 'PRAC',
    order: 0,
    is_practice: true,
    feature_label: '一个有投信口的绿色邮筒',
    target_description: '一个有投信口的绿色邮筒',
    distractor_description: '绿色铸铁消防栓',
    target_file_stem: 'PRAC-B_target',
    distractor_file_stem: 'PRAC-B_distractor',
    painting_correct_side: 'left',
    semantic_keywords: ['邮筒', '消防栓'],
  },
});

const GROUP_X_RAW: readonly { id: string; feature: string; distractor: string; kw: readonly string[] }[] = Object.freeze([
  { id: 'X01', feature: '一束黄色向日葵', distractor: '玻璃花瓶中的黄色郁金香', kw: ['向日葵', '郁金香', '花瓶'] },
  { id: 'X02', feature: '一艘白色单桅帆船', distractor: '白色无帆木质小渔船', kw: ['帆船', '渔船'] },
  { id: 'X03', feature: '一只蓝色蝴蝶', distractor: '枝头蓝色小翠鸟', kw: ['蝴蝶', '翠鸟'] },
  { id: 'X04', feature: '一轮圆月', distractor: '夜空明亮弯月', kw: ['圆月', '弯月', '月亮'] },
  { id: 'X05', feature: '一辆复古自行车', distractor: '棕色复古踏板摩托车', kw: ['自行车', '摩托车'] },
  { id: 'X06', feature: '一座圆柱形灯塔', distractor: '红白木质海岸哨塔', kw: ['灯塔', '哨塔'] },
  { id: 'X07', feature: '一只彩色热气球', distractor: '彩色菱形风筝', kw: ['热气球', '风筝'] },
  { id: 'X08', feature: '一架黑色三角钢琴', distractor: '单一低矮黑色翻盖写字台', kw: ['钢琴', '写字台'] },
  { id: 'X09', feature: '一碗红色草莓', distractor: '白瓷碗红色带梗樱桃', kw: ['草莓', '樱桃'] },
]);

const GROUP_Y_RAW: readonly { id: string; feature: string; distractor: string; kw: readonly string[] }[] = Object.freeze([
  { id: 'Y01', feature: '一只红色带柄杯', distractor: '红釉细颈陶瓷小花瓶（无杯耳）', kw: ['带柄杯', '陶瓷杯', '花瓶'] },
  { id: 'Y02', feature: '一把小提琴', distractor: '金色古典中音萨克斯风', kw: ['小提琴', '萨克斯'] },
  { id: 'Y03', feature: '一只白色天鹅', distractor: '浅水站立长腿白色白鹭', kw: ['天鹅', '白鹭'] },
  { id: 'Y04', feature: '一座棕色木风车', distractor: '无叶片棕色圆顶木谷塔', kw: ['风车', '谷塔'] },
  { id: 'Y05', feature: '一顶黄色草帽', distractor: '金黄色编织手提篮', kw: ['草帽', '手提篮'] },
  { id: 'Y06', feature: '一盏带玻璃罩的油灯', distractor: '带玻璃塞的黄铜托座空玻璃瓶', kw: ['油灯', '煤油灯', '玻璃瓶'] },
  { id: 'Y07', feature: '一盘紫色葡萄', distractor: '白瓷盘深紫无花果（含切半）', kw: ['葡萄', '无花果'] },
  { id: 'Y08', feature: '一只橙色狐狸', distractor: '林间站立橙棕色小鹿', kw: ['狐狸', '小鹿'] },
  { id: 'Y09', feature: '一架蓝色双翼飞机', distractor: '钴蓝色雪茄形复古飞艇', kw: ['双翼飞机', '飞艇'] },
]);

export const EXHIBITS_GROUP_X: readonly ExhibitBaseSpec[] = Object.freeze(
  GROUP_X_RAW.map((item, idx) => ({
    id: item.id,
    slot_id: `0${idx + 1}`,
    group: 'X' as const,
    order: idx + 1,
    is_practice: false,
    feature_label: item.feature,
    target_description: item.feature,
    distractor_description: item.distractor,
    target_file_stem: `${item.id}_target`,
    distractor_file_stem: `${item.id}_distractor`,
    painting_correct_side: FORMAL_PAINTING_SIDES[idx],
    semantic_keywords: item.kw,
  })),
);

export const EXHIBITS_GROUP_Y: readonly ExhibitBaseSpec[] = Object.freeze(
  GROUP_Y_RAW.map((item, idx) => ({
    id: item.id,
    slot_id: `0${idx + 1}`,
    group: 'Y' as const,
    order: idx + 1,
    is_practice: false,
    feature_label: item.feature,
    target_description: item.feature,
    distractor_description: item.distractor,
    target_file_stem: `${item.id}_target`,
    distractor_file_stem: `${item.id}_distractor`,
    painting_correct_side: FORMAL_PAINTING_SIDES[idx],
    semantic_keywords: item.kw,
  })),
);

export const ALL_EXHIBITS: readonly ExhibitBaseSpec[] = Object.freeze([
  PRACTICE_EXHIBITS.X,
  PRACTICE_EXHIBITS.Y,
  ...EXHIBITS_GROUP_X,
  ...EXHIBITS_GROUP_Y,
]);

export const EXHIBIT_BY_ID = new Map<string, ExhibitBaseSpec>(ALL_EXHIBITS.map((e) => [e.id, e]));

/* ---------- 全部 20 条通知刺激（10 ML + 10 MH，与导出透明 PNG 逐字一致） ---------- */

export const ML_STIMULI: readonly DynamicStimulus[] = Object.freeze([
  {
    id: 'ML-P0',
    load_condition: 'ML',
    source_ref: 'PRAC-ML',
    evidence_tier: 'practice',
    value_tier: 'practice',
    value_label: '练习',
    layout_type: 'B',
    app: '系统提示',
    sender: '练习通知',
    body: '请扫视本条测试通知，读完后请按手中按键关闭。',
    glasses_text: '系统提示｜练习通知\n请扫视本条测试通知，读完后请按手中按键关闭。',
    context:
      '本轮为动态低负荷热身练习，不计入正式分析。请先熟悉观展寻访流程、B 点电子展台选画与 2 位顺序输入操作，以及佩戴眼镜接收并按 Y 键关闭通知的感觉。',
    q2_1_question: '练习通知提醒你读完后如何关闭？',
    q2_1_options: [
      { key: 'A', text: '按手中按键关闭' },
      { key: 'B', text: '摘下眼镜关闭' },
      { key: 'C', text: '语音喊停关闭' },
      { key: 'D', text: '在平板上点关闭' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_correct_option: 'A',
  },
  {
    id: 'ML-H1',
    load_condition: 'ML',
    source_ref: 'T-02',
    evidence_tier: 'stage2_validated',
    value_tier: 'high',
    value_label: '高价值',
    layout_type: 'B',
    app: '滴滴出行',
    sender: '接驾提醒',
    body: '刘师傅预计4分钟后到达，请前往2号上车点候车。',
    glasses_text: '滴滴出行｜接驾提醒\n刘师傅预计4分钟后到达，请前往2号上车点候车。',
    context:
      '现在是周六 16:15，你正在参观最后一个展区，看完准备乘高铁返程。刚才叫了一辆去高铁站的网约车，走到展馆外乘车区大约需要 3 分钟。',
    q2_1_question: '司机会在哪个上车点接你？',
    q2_1_options: [
      { key: 'A', text: '1号上车点' },
      { key: 'B', text: '2号上车点' },
      { key: 'C', text: '3号上车点' },
      { key: 'D', text: '4号上车点' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_correct_option: 'B',
  },
  {
    id: 'ML-H2',
    load_condition: 'ML',
    source_ref: 'L-09',
    evidence_tier: 'stage2_validated',
    value_tier: 'high',
    value_label: '高价值',
    layout_type: 'B',
    app: '铁路 12306',
    sender: '订单提醒',
    body: '你预订的19:00高铁票因超时未支付已自动取消。',
    glasses_text: '铁路 12306｜订单提醒\n你预订的19:00高铁票因超时未支付已自动取消。',
    context:
      '现在是周六 15:00，你正在展厅里逛展。你今晚要乘高铁去外地参加明早的重要面试，刚才趁逛展间隙提交了购票订单，该车次余票已经不多。',
    q2_1_question: '铁路 12306 通知你的高铁票订单发生了什么情况？',
    q2_1_options: [
      { key: 'A', text: '超时未支付已取消' },
      { key: 'B', text: '发车时间临时延后' },
      { key: 'C', text: '检票口位置发生变更' },
      { key: 'D', text: '座位已升级为一等座' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_correct_option: 'A',
  },
  {
    id: 'ML-H3',
    load_condition: 'ML',
    source_ref: 'W-03',
    evidence_tier: 'stage2_validated',
    value_tier: 'high',
    value_label: '高价值',
    layout_type: 'B',
    app: '网易邮箱',
    sender: '竞赛组委会',
    body: '复赛场次已开放自选，14:30截止，逾期随机分配。',
    glasses_text: '网易邮箱｜竞赛组委会\n复赛场次已开放自选，14:30截止，逾期随机分配。',
    context:
      '现在是周六 14:18，你正在展厅里逛展。你报名参加的设计比赛下周五复赛，当天下午还要参加一场答辩，因此打算尽快选定上午的比赛场次。',
    q2_1_question: '复赛场次最晚可以在几点前选择？',
    q2_1_options: [
      { key: 'A', text: '14:20' },
      { key: 'B', text: '14:25' },
      { key: 'C', text: '14:30' },
      { key: 'D', text: '14:35' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_correct_option: 'C',
  },
  {
    id: 'ML-M1',
    load_condition: 'ML',
    source_ref: 'M-01',
    evidence_tier: 'stage2_validated',
    value_tier: 'mid',
    value_label: '中价值',
    layout_type: 'B',
    app: '微信',
    sender: '苏婷',
    body: '我马上排到了，要不要顺便给你带杯青提乌龙？',
    glasses_text: '微信｜苏婷\n我马上排到了，要不要顺便给你带杯青提乌龙？',
    context:
      '现在是周六 14:35。你和朋友苏婷一起来逛展，她刚去楼下的饮品店排队，你们约好稍后在展厅出口碰面。',
    q2_1_question: '苏婷问你要不要喝什么？',
    q2_1_options: [
      { key: 'A', text: '抹茶拿铁' },
      { key: 'B', text: '杨枝甘露' },
      { key: 'C', text: '柠檬红茶' },
      { key: 'D', text: '青提乌龙' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_correct_option: 'D',
  },
  {
    id: 'ML-M2',
    load_condition: 'ML',
    source_ref: 'L-17',
    evidence_tier: 'stage2_validated',
    value_tier: 'mid',
    value_label: '中价值',
    layout_type: 'B',
    app: '闲鱼',
    sender: '顾同学',
    body: '耳机我今天带在身上了，16:30前在地铁站口都可以看。',
    glasses_text: '闲鱼｜顾同学\n耳机我今天带在身上了，16:30前在地铁站口都可以看。',
    context:
      '现在是周六 14:00，你正在展厅里逛展。你上周在闲鱼向一位同城卖家咨询过一副降噪耳机，对方就在附近商圈，约定今天下午有空可以当面验机。',
    q2_1_question: '顾同学提到几点前可以当面查看耳机？',
    q2_1_options: [
      { key: 'A', text: '15:30' },
      { key: 'B', text: '16:00' },
      { key: 'C', text: '16:30' },
      { key: 'D', text: '17:00' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_correct_option: 'C',
  },
  {
    id: 'ML-M3',
    load_condition: 'ML',
    source_ref: 'C-02',
    evidence_tier: 'stage2_validated',
    value_tier: 'mid',
    value_label: '中价值',
    layout_type: 'B',
    app: '信息',
    sender: '微笑口腔',
    body: '您的复诊预约已确认，请于下周二上午9:30到诊。',
    glasses_text: '信息｜微笑口腔\n您的复诊预约已确认，请于下周二上午9:30到诊。',
    context:
      '现在是周六 14:30，你正在展厅里逛展。你上个月做了牙齿治疗，前天在线提交了下周复诊预约；这家诊所号源很紧，如果错过重约通常要等两周。',
    q2_1_question: '你的复诊预约是下周二上午几点？',
    q2_1_options: [
      { key: 'A', text: '9:00' },
      { key: 'B', text: '9:30' },
      { key: 'C', text: '10:00' },
      { key: 'D', text: '10:30' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_correct_option: 'B',
  },
  {
    id: 'ML-L1',
    load_condition: 'ML',
    source_ref: 'L-01',
    evidence_tier: 'stage2_validated',
    value_tier: 'low',
    value_label: '低价值',
    layout_type: 'B',
    app: '菜鸟',
    sender: '服务提醒',
    body: '你的订单可领5元晚到红包，48小时内有效。',
    glasses_text: '菜鸟｜服务提醒\n你的订单可领5元晚到红包，48小时内有效。',
    context:
      '现在是周六 15:20，你正在展厅里逛展。上周网购的外套比预计晚到了两天，昨天已经收到，今天出门逛展正好穿了这件外套。',
    q2_1_question: '这次物流晚到赔付的红包是多少元？',
    q2_1_options: [
      { key: 'A', text: '5元' },
      { key: 'B', text: '10元' },
      { key: 'C', text: '15元' },
      { key: 'D', text: '20元' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_correct_option: 'A',
  },
  {
    id: 'ML-L2',
    load_condition: 'ML',
    source_ref: 'W-09',
    evidence_tier: 'stage2_validated',
    value_tier: 'low',
    value_label: '低价值',
    layout_type: 'B',
    app: '飞书',
    sender: '人工智能学习群',
    body: '知识助手：OKR由目标和关键结果两部分组成。',
    glasses_text: '飞书｜人工智能学习群\n知识助手：OKR由目标和关键结果两部分组成。',
    context:
      '现在是周六下午，你正在展厅里慢慢逛展。你手机里加了一个行业学习交流群，群里平时常有人向知识助手提问，你今天没打开看过群消息。',
    q2_1_question: '群里的知识助手刚才介绍了哪个管理概念？',
    q2_1_options: [
      { key: 'A', text: 'KPI' },
      { key: 'B', text: 'PDCA' },
      { key: 'C', text: 'SWOT' },
      { key: 'D', text: 'OKR' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_correct_option: 'D',
  },
  {
    id: 'ML-L3',
    load_condition: 'ML',
    source_ref: 'M-06',
    evidence_tier: 'stage2_validated',
    value_tier: 'low',
    value_label: '低价值',
    layout_type: 'B',
    app: '微信',
    sender: '沈悦',
    body: '明天一路顺风呀！突然想起咱们毕业那年一起去厦门玩了。',
    glasses_text: '微信｜沈悦\n明天一路顺风呀！突然想起咱们毕业那年一起去厦门玩了。',
    context:
      '现在是周六 15:40，你正在展厅里逛展。沈悦是你的大学同学，以前你们经常一起出去旅行。昨天聊天时，你告诉她自己明天要出门旅游。',
    q2_1_question: '沈悦提到你们毕业那年一起去了哪里？',
    q2_1_options: [
      { key: 'A', text: '青岛' },
      { key: 'B', text: '厦门' },
      { key: 'C', text: '大连' },
      { key: 'D', text: '珠海' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_correct_option: 'B',
  },
]);

export const MH_STIMULI: readonly DynamicStimulus[] = Object.freeze([
  {
    id: 'MH-P0',
    load_condition: 'MH',
    source_ref: 'PRAC-MH',
    evidence_tier: 'practice',
    value_tier: 'practice',
    value_label: '练习',
    layout_type: 'B',
    app: '系统提示',
    sender: '练习通知',
    body: '请扫视本条测试通知，读完后请按手中按键关闭。',
    glasses_text: '系统提示｜练习通知\n请扫视本条测试通知，读完后请按手中按键关闭。',
    context:
      '本轮为动态高负荷热身练习，不计入正式分析。请先熟悉起点限时查看 5 位数字、步行保持并到 B 点倒序输入 5 位的节奏，以及按 Y 键关闭眼镜通知的操作。',
    q2_1_question: '练习通知提醒你读完后如何关闭？',
    q2_1_options: [
      { key: 'A', text: '按手中按键关闭' },
      { key: 'B', text: '摘下眼镜关闭' },
      { key: 'C', text: '语音喊停关闭' },
      { key: 'D', text: '在平板上点关闭' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_correct_option: 'A',
  },
  {
    id: 'MH-H1',
    load_condition: 'MH',
    source_ref: 'W-14',
    evidence_tier: 'stage2_validated',
    value_tier: 'high',
    value_label: '高价值',
    layout_type: 'B',
    app: '企业微信',
    sender: '王浩',
    body: '合同修改稿已发群文件，15:00前请核对付款条款。',
    glasses_text: '企业微信｜王浩\n合同修改稿已发群文件，15:00前请核对付款条款。',
    context:
      '现在是周三 14:48，你正在外地展馆做调研。直属上级王浩正在处理一份重要合作合同，15:00 前须发给客户签字，你负责审阅其中一项条款。',
    q2_1_question: '王浩请你核对合同中的哪类条款？',
    q2_1_options: [
      { key: 'A', text: '交付条款' },
      { key: 'B', text: '保密条款' },
      { key: 'C', text: '付款条款' },
      { key: 'D', text: '违约条款' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_correct_option: 'C',
  },
  {
    id: 'MH-H2',
    load_condition: 'MH',
    source_ref: 'C-05',
    evidence_tier: 'stage2_validated',
    value_tier: 'high',
    value_label: '高价值',
    layout_type: 'B',
    app: '飞书日历',
    sender: '日程提醒',
    body: '产品需求评审10分钟后开始，原链接有变，请使用备用链接入会。',
    glasses_text: '飞书日历｜日程提醒\n产品需求评审10分钟后开始，原链接有变，请使用备用链接入会。',
    context:
      '现在是周三 15:20，你正在展馆内做调研考察。15:30 有一场线上产品需求评审会由你主讲，需要提前找安静角落打开电脑调试语音。',
    q2_1_question: '飞书日历提示你需要使用哪个链接入会？',
    q2_1_options: [
      { key: 'A', text: '原会议链接' },
      { key: 'B', text: '备用会议链接' },
      { key: 'C', text: '直播链接' },
      { key: 'D', text: '回放链接' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_correct_option: 'B',
  },
  {
    id: 'MH-H3',
    load_condition: 'MH',
    source_ref: 'L-15',
    evidence_tier: 'stage2_validated',
    value_tier: 'high',
    value_label: '高价值',
    layout_type: 'B',
    app: '滴滴出行',
    sender: '订单提醒',
    body: '司机已取消本次行程，请尽快重新叫车。',
    glasses_text: '滴滴出行｜订单提醒\n司机已取消本次行程，请尽快重新叫车。',
    context:
      '现在是周三 16:00，你即将结束展馆调研，准备赶去市区参加 16:50 开始的行业分享会。刚才已叫好网约车，重新叫车加路程大约需要 40 分钟。',
    q2_1_question: '滴滴出行通知你的叫车订单发生了什么情况？',
    q2_1_options: [
      { key: 'A', text: '司机已取消本次行程' },
      { key: 'B', text: '司机已到达上车点' },
      { key: 'C', text: '预计到达时间提前' },
      { key: 'D', text: '已自动更换接驾车辆' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_correct_option: 'A',
  },
  {
    id: 'MH-M1',
    load_condition: 'MH',
    source_ref: 'L-16',
    evidence_tier: 'stage2_validated',
    value_tier: 'mid',
    value_label: '中价值',
    layout_type: 'B',
    app: '校园服务号',
    sender: '活动提醒',
    body: '你已获得交互设计沙龙候补名额，请于15:00前确认参加。',
    glasses_text: '校园服务号｜活动提醒\n你已获得交互设计沙龙候补名额，请于15:00前确认参加。',
    context:
      '现在是周三 14:52，你正在展馆内做调研。前两天你顺手登记了几场校内线上兴趣活动的候补名额，若获得候补需在 15:00 开场前确认参加。',
    q2_1_question: '校园服务号通知你获得了哪场活动的候补名额？',
    q2_1_options: [
      { key: 'A', text: '色彩理论讲座' },
      { key: 'B', text: '摄影构图工作坊' },
      { key: 'C', text: '策展案例分享' },
      { key: 'D', text: '交互设计沙龙' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_correct_option: 'D',
  },
  {
    id: 'MH-M2',
    load_condition: 'MH',
    source_ref: 'L-06',
    evidence_tier: 'stage2_validated',
    value_tier: 'mid',
    value_label: '中价值',
    layout_type: 'B',
    app: '信息',
    sender: '10086',
    body: '本月通用流量剩余不足3GB，请留意后续使用情况。',
    glasses_text: '信息｜10086\n本月通用流量剩余不足3GB，请留意后续使用情况。',
    context:
      '现在是周三 14:30，你正在展馆内做实地调研。你明天全天外出出差，路上还需要持续使用手机移动网络处理工作。',
    q2_1_question: '10086 短信提示你的本月通用流量目前处于哪种状态？',
    q2_1_options: [
      { key: 'A', text: '已经用完' },
      { key: 'B', text: '剩余流量较少' },
      { key: 'C', text: '刚刚续订' },
      { key: 'D', text: '余量充足' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_correct_option: 'B',
  },
  {
    id: 'MH-M3',
    load_condition: 'MH',
    source_ref: 'W-02',
    evidence_tier: 'stage2_validated',
    value_tier: 'mid',
    value_label: '中价值',
    layout_type: 'B',
    app: '飞书',
    sender: '项目协作群',
    body: '陈明：项目调研报告已放共享云盘，周五17:00前麻烦完成终审。',
    glasses_text: '飞书｜项目协作群\n陈明：项目调研报告已放共享云盘，周五17:00前麻烦完成终审。',
    context:
      '现在是周一 14:15，你正在展馆内做实地调研。同事陈明这两天在整理一份项目调研报告，由你负责最终审阅，需在本周五 17:00 前提交定稿。',
    q2_1_question: '陈明把需要终审的项目调研报告放在了哪里？',
    q2_1_options: [
      { key: 'A', text: '群聊文件' },
      { key: 'B', text: '企业邮箱' },
      { key: 'C', text: '共享云盘' },
      { key: 'D', text: '飞书文档' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_correct_option: 'C',
  },
  {
    id: 'MH-L1',
    load_condition: 'MH',
    source_ref: 'M-12',
    evidence_tier: 'stage2_validated',
    value_tier: 'low',
    value_label: '低价值',
    layout_type: 'B',
    app: '微信',
    sender: '小蒋',
    body: '发现一家新开的本帮面馆挺合你胃口，这周末哪天有空你定～',
    glasses_text: '微信｜小蒋\n发现一家新开的本帮面馆挺合你胃口，这周末哪天有空你定～',
    context:
      '现在是周三 15:10，你正在展馆内做调研。好友小蒋平时喜欢和你一起找馆子吃饭，你们计划周末一起聚餐，目前还没有确定餐厅。',
    q2_1_question: '小蒋推荐周末一起去尝试什么类型的餐厅？',
    q2_1_options: [
      { key: 'A', text: '本帮面馆' },
      { key: 'B', text: '广式茶餐厅' },
      { key: 'C', text: '云南菌菇火锅' },
      { key: 'D', text: '日式拉面馆' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_correct_option: 'A',
  },
  {
    id: 'MH-L2',
    load_condition: 'MH',
    source_ref: 'E-01/02',
    evidence_tier: 'stage2_validated',
    value_tier: 'low',
    value_label: '低价值',
    layout_type: 'B',
    app: '哔哩哔哩',
    sender: '关注更新',
    body: '你关注的阿城食记发了新视频：《苏州老街早茶探店指南》。',
    glasses_text: '哔哩哔哩｜关注更新\n你关注的阿城食记发了新视频：《苏州老街早茶探店指南》。',
    context:
      '现在是周三 15:25，你正在展馆内做调研。你平时在哔哩哔哩上关注了几个美食探店账号，并开启了更新提醒。',
    q2_1_question: '你关注的账号刚发布了关于哪座城市的探店视频？',
    q2_1_options: [
      { key: 'A', text: '南京' },
      { key: 'B', text: '扬州' },
      { key: 'C', text: '无锡' },
      { key: 'D', text: '苏州' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_correct_option: 'D',
  },
  {
    id: 'MH-L3',
    load_condition: 'MH',
    source_ref: 'NEW-L3-INVOICE',
    evidence_tier: 'pilot_confirm_needed',
    value_tier: 'low',
    value_label: '低价值',
    layout_type: 'B',
    app: '携程旅行',
    sender: '发票服务',
    body: '上周酒店住宿的电子发票已开具，可在订单记录中下载。',
    glasses_text: '携程旅行｜发票服务\n上周酒店住宿的电子发票已开具，可在订单记录中下载。',
    context:
      '现在是周三 15:40，你正在展馆内做调研。上周出行你通过携程订了车票和酒店，昨天顺手提交了开票申请，目前还没下载电子发票。',
    q2_1_question: '电子发票可以在哪里下载？',
    q2_1_options: [
      { key: 'A', text: '邮箱附件' },
      { key: 'B', text: '客服对话' },
      { key: 'C', text: '订单记录' },
      { key: 'D', text: '报销系统' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_correct_option: 'C',
  },
]);

export const ALL_STIMULI: readonly DynamicStimulus[] = Object.freeze([...ML_STIMULI, ...MH_STIMULI]);
export const STIMULUS_BY_ID = new Map<string, DynamicStimulus>(ALL_STIMULI.map((s) => [s.id, s]));

/* ---------- 10 人动态总排班（ML/MH 状态顺序、画组 X/Y、方向严格互补） ---------- */

export const PARTICIPANT_DYNAMIC_META: Readonly<Record<ParticipantId, ParticipantDynamicMeta>> = Object.freeze({
  TEST: {
    participant_id: 'TEST',
    state_order: 'ML_FIRST',
    state_order_note: '联调演练（ML 用 X/PRAC-A，MH 用 Y/PRAC-B）',
    ml: { recommended_exhibit_group: 'X', trial1_direction: 'A_TO_C', practice_direction: 'C_TO_A' },
    mh: { recommended_exhibit_group: 'Y', trial1_direction: 'C_TO_A', practice_direction: 'A_TO_C' },
  },
  P01: {
    participant_id: 'P01',
    state_order: 'ML_FIRST',
    state_order_note: 'ML → 休 5–10 分 → MH（ML 画组 X / MH 画组 Y）',
    ml: { recommended_exhibit_group: 'X', trial1_direction: 'A_TO_C', practice_direction: 'C_TO_A' },
    mh: { recommended_exhibit_group: 'Y', trial1_direction: 'C_TO_A', practice_direction: 'A_TO_C' },
  },
  P02: {
    participant_id: 'P02',
    state_order: 'MH_FIRST',
    state_order_note: 'MH → 休 5–10 分 → ML（ML 画组 X / MH 画组 Y）',
    ml: { recommended_exhibit_group: 'X', trial1_direction: 'A_TO_C', practice_direction: 'C_TO_A' },
    mh: { recommended_exhibit_group: 'Y', trial1_direction: 'C_TO_A', practice_direction: 'A_TO_C' },
  },
  P03: {
    participant_id: 'P03',
    state_order: 'ML_FIRST',
    state_order_note: 'ML → 休 5–10 分 → MH（ML 画组 X / MH 画组 Y）',
    ml: { recommended_exhibit_group: 'X', trial1_direction: 'C_TO_A', practice_direction: 'A_TO_C' },
    mh: { recommended_exhibit_group: 'Y', trial1_direction: 'A_TO_C', practice_direction: 'C_TO_A' },
  },
  P04: {
    participant_id: 'P04',
    state_order: 'MH_FIRST',
    state_order_note: 'MH → 休 5–10 分 → ML（ML 画组 X / MH 画组 Y）',
    ml: { recommended_exhibit_group: 'X', trial1_direction: 'C_TO_A', practice_direction: 'A_TO_C' },
    mh: { recommended_exhibit_group: 'Y', trial1_direction: 'A_TO_C', practice_direction: 'C_TO_A' },
  },
  P05: {
    participant_id: 'P05',
    state_order: 'ML_FIRST',
    state_order_note: 'ML → 休 5–10 分 → MH（ML 画组 Y / MH 画组 X）',
    ml: { recommended_exhibit_group: 'Y', trial1_direction: 'A_TO_C', practice_direction: 'C_TO_A' },
    mh: { recommended_exhibit_group: 'X', trial1_direction: 'C_TO_A', practice_direction: 'A_TO_C' },
  },
  P06: {
    participant_id: 'P06',
    state_order: 'MH_FIRST',
    state_order_note: 'MH → 休 5–10 分 → ML（ML 画组 Y / MH 画组 X）',
    ml: { recommended_exhibit_group: 'Y', trial1_direction: 'A_TO_C', practice_direction: 'C_TO_A' },
    mh: { recommended_exhibit_group: 'X', trial1_direction: 'C_TO_A', practice_direction: 'A_TO_C' },
  },
  P07: {
    participant_id: 'P07',
    state_order: 'ML_FIRST',
    state_order_note: 'ML → 休 5–10 分 → MH（ML 画组 Y / MH 画组 X）',
    ml: { recommended_exhibit_group: 'Y', trial1_direction: 'C_TO_A', practice_direction: 'A_TO_C' },
    mh: { recommended_exhibit_group: 'X', trial1_direction: 'A_TO_C', practice_direction: 'C_TO_A' },
  },
  P08: {
    participant_id: 'P08',
    state_order: 'MH_FIRST',
    state_order_note: 'MH → 休 5–10 分 → ML（ML 画组 Y / MH 画组 X）',
    ml: { recommended_exhibit_group: 'Y', trial1_direction: 'C_TO_A', practice_direction: 'A_TO_C' },
    mh: { recommended_exhibit_group: 'X', trial1_direction: 'A_TO_C', practice_direction: 'C_TO_A' },
  },
  P09: {
    participant_id: 'P09',
    state_order: 'ML_FIRST',
    state_order_note: 'ML → 休 5–10 分 → MH（ML 画组 X / MH 画组 Y）',
    ml: { recommended_exhibit_group: 'X', trial1_direction: 'A_TO_C', practice_direction: 'C_TO_A' },
    mh: { recommended_exhibit_group: 'Y', trial1_direction: 'C_TO_A', practice_direction: 'A_TO_C' },
  },
  P10: {
    participant_id: 'P10',
    state_order: 'MH_FIRST',
    state_order_note: 'MH → 休 5–10 分 → ML（预指定序列 · ML 画组 Y / MH 画组 X）',
    ml: { recommended_exhibit_group: 'Y', trial1_direction: 'C_TO_A', practice_direction: 'A_TO_C' },
    mh: { recommended_exhibit_group: 'X', trial1_direction: 'A_TO_C', practice_direction: 'C_TO_A' },
  },
});

type OfficialSlot = readonly [conditionCode: string, stimulusId: string];

export const OFFICIAL_ML_PLANS_P01_P10: Readonly<Record<Exclude<ParticipantId, 'TEST'>, readonly OfficialSlot[]>> =
  Object.freeze({
    P01: [['H-ET0', 'ML-H1'], ['M-ET3', 'ML-M3'], ['L-ET2', 'ML-L2'], ['L-ET3', 'ML-L3'], ['H-ET3', 'ML-H3'], ['L-ET0', 'ML-L1'], ['M-ET2', 'ML-M2'], ['M-ET0', 'ML-M1'], ['H-ET2', 'ML-H2']],
    P02: [['L-ET0', 'ML-L2'], ['M-ET2', 'ML-M2'], ['M-ET0', 'ML-M1'], ['H-ET2', 'ML-H3'], ['H-ET0', 'ML-H2'], ['M-ET3', 'ML-M3'], ['L-ET2', 'ML-L3'], ['L-ET3', 'ML-L1'], ['H-ET3', 'ML-H1']],
    P03: [['L-ET3', 'ML-L2'], ['H-ET3', 'ML-H2'], ['L-ET0', 'ML-L3'], ['M-ET2', 'ML-M2'], ['M-ET0', 'ML-M1'], ['H-ET2', 'ML-H1'], ['H-ET0', 'ML-H3'], ['M-ET3', 'ML-M3'], ['L-ET2', 'ML-L1']],
    P04: [['M-ET3', 'ML-M1'], ['L-ET2', 'ML-L3'], ['L-ET3', 'ML-L1'], ['H-ET3', 'ML-H3'], ['L-ET0', 'ML-L2'], ['M-ET2', 'ML-M3'], ['M-ET0', 'ML-M2'], ['H-ET2', 'ML-H2'], ['H-ET0', 'ML-H1']],
    P05: [['M-ET0', 'ML-M2'], ['H-ET2', 'ML-H3'], ['H-ET0', 'ML-H2'], ['M-ET3', 'ML-M1'], ['L-ET2', 'ML-L1'], ['L-ET3', 'ML-L2'], ['H-ET3', 'ML-H1'], ['L-ET0', 'ML-L3'], ['M-ET2', 'ML-M3']],
    P06: [['H-ET3', 'ML-H2'], ['L-ET0', 'ML-L1'], ['M-ET2', 'ML-M3'], ['M-ET0', 'ML-M2'], ['H-ET2', 'ML-H1'], ['H-ET0', 'ML-H3'], ['M-ET3', 'ML-M1'], ['L-ET2', 'ML-L2'], ['L-ET3', 'ML-L3']],
    P07: [['H-ET2', 'ML-H2'], ['H-ET0', 'ML-H1'], ['M-ET3', 'ML-M2'], ['L-ET2', 'ML-L1'], ['L-ET3', 'ML-L2'], ['H-ET3', 'ML-H3'], ['L-ET0', 'ML-L3'], ['M-ET2', 'ML-M1'], ['M-ET0', 'ML-M3']],
    P08: [['M-ET2', 'ML-M1'], ['M-ET0', 'ML-M3'], ['H-ET2', 'ML-H3'], ['H-ET0', 'ML-H2'], ['M-ET3', 'ML-M2'], ['L-ET2', 'ML-L2'], ['L-ET3', 'ML-L3'], ['H-ET3', 'ML-H1'], ['L-ET0', 'ML-L1']],
    P09: [['L-ET2', 'ML-L3'], ['L-ET3', 'ML-L1'], ['H-ET3', 'ML-H2'], ['L-ET0', 'ML-L2'], ['M-ET2', 'ML-M1'], ['M-ET0', 'ML-M3'], ['H-ET2', 'ML-H1'], ['H-ET0', 'ML-H3'], ['M-ET3', 'ML-M2']],
    P10: [['H-ET2', 'ML-H2'], ['M-ET0', 'ML-M2'], ['M-ET2', 'ML-M3'], ['L-ET0', 'ML-L3'], ['H-ET3', 'ML-H3'], ['L-ET3', 'ML-L2'], ['L-ET2', 'ML-L1'], ['M-ET3', 'ML-M1'], ['H-ET0', 'ML-H1']],
  });

export const OFFICIAL_MH_PLANS_P01_P10: Readonly<Record<Exclude<ParticipantId, 'TEST'>, readonly OfficialSlot[]>> =
  Object.freeze({
    P01: [['H-ET2', 'MH-H2'], ['M-ET3', 'MH-M3'], ['L-ET0', 'MH-L1'], ['M-ET0', 'MH-M1'], ['M-ET2', 'MH-M2'], ['H-ET0', 'MH-H1'], ['L-ET3', 'MH-L3'], ['H-ET3', 'MH-H3'], ['L-ET2', 'MH-L2']],
    P02: [['H-ET0', 'MH-H2'], ['L-ET3', 'MH-L1'], ['H-ET3', 'MH-H1'], ['L-ET2', 'MH-L3'], ['H-ET2', 'MH-H3'], ['M-ET3', 'MH-M3'], ['L-ET0', 'MH-L2'], ['M-ET0', 'MH-M1'], ['M-ET2', 'MH-M2']],
    P03: [['H-ET3', 'MH-H2'], ['L-ET2', 'MH-L1'], ['H-ET2', 'MH-H1'], ['M-ET3', 'MH-M3'], ['L-ET0', 'MH-L3'], ['M-ET0', 'MH-M1'], ['M-ET2', 'MH-M2'], ['H-ET0', 'MH-H3'], ['L-ET3', 'MH-L2']],
    P04: [['M-ET0', 'MH-M2'], ['M-ET2', 'MH-M3'], ['H-ET0', 'MH-H1'], ['L-ET3', 'MH-L1'], ['H-ET3', 'MH-H3'], ['L-ET2', 'MH-L3'], ['H-ET2', 'MH-H2'], ['M-ET3', 'MH-M1'], ['L-ET0', 'MH-L2']],
    P05: [['M-ET3', 'MH-M1'], ['L-ET0', 'MH-L3'], ['M-ET0', 'MH-M2'], ['M-ET2', 'MH-M3'], ['H-ET0', 'MH-H2'], ['L-ET3', 'MH-L2'], ['H-ET3', 'MH-H1'], ['L-ET2', 'MH-L1'], ['H-ET2', 'MH-H3']],
    P06: [['L-ET0', 'MH-L1'], ['M-ET0', 'MH-M2'], ['M-ET2', 'MH-M3'], ['H-ET0', 'MH-H3'], ['L-ET3', 'MH-L3'], ['H-ET3', 'MH-H2'], ['L-ET2', 'MH-L2'], ['H-ET2', 'MH-H1'], ['M-ET3', 'MH-M1']],
    P07: [['L-ET2', 'MH-L1'], ['H-ET2', 'MH-H2'], ['M-ET3', 'MH-M2'], ['L-ET0', 'MH-L3'], ['M-ET0', 'MH-M3'], ['M-ET2', 'MH-M1'], ['H-ET0', 'MH-H1'], ['L-ET3', 'MH-L2'], ['H-ET3', 'MH-H3']],
    P08: [['M-ET2', 'MH-M1'], ['H-ET0', 'MH-H2'], ['L-ET3', 'MH-L3'], ['H-ET3', 'MH-H1'], ['L-ET2', 'MH-L2'], ['H-ET2', 'MH-H3'], ['M-ET3', 'MH-M2'], ['L-ET0', 'MH-L1'], ['M-ET0', 'MH-M3']],
    P09: [['L-ET3', 'MH-L1'], ['H-ET3', 'MH-H2'], ['L-ET2', 'MH-L3'], ['H-ET2', 'MH-H1'], ['M-ET3', 'MH-M2'], ['L-ET0', 'MH-L2'], ['M-ET0', 'MH-M3'], ['M-ET2', 'MH-M1'], ['H-ET0', 'MH-H3']],
    P10: [['L-ET2', 'MH-L2'], ['H-ET3', 'MH-H1'], ['L-ET3', 'MH-L3'], ['H-ET0', 'MH-H2'], ['M-ET2', 'MH-M1'], ['M-ET0', 'MH-M3'], ['L-ET0', 'MH-L1'], ['M-ET3', 'MH-M2'], ['H-ET2', 'MH-H3']],
  });

export function directionMeta(dir: WalkDirection): {
  direction: WalkDirection;
  direction_label: string;
  start_point: 'A' | 'C';
  end_point: 'A' | 'C';
} {
  return dir === 'A_TO_C'
    ? { direction: 'A_TO_C', direction_label: 'A → B → C', start_point: 'A', end_point: 'C' }
    : { direction: 'C_TO_A', direction_label: 'C → B → A', start_point: 'C', end_point: 'A' };
}

export function oppositeDirection(dir: WalkDirection): WalkDirection {
  return dir === 'A_TO_C' ? 'C_TO_A' : 'A_TO_C';
}

export function buildTrialExhibitSpec(
  base: ExhibitBaseSpec,
  load: LoadCondition,
  mhRevealMs: number,
  mhRuleMode: NumberRuleMode,
): TrialExhibitSpec {
  const pool = NUMBER_POOL_BY_SLOT.get(base.slot_id);
  if (!pool) throw new Error(`未找到编号池槽位：${base.slot_id}`);
  if (load === 'ML') {
    return {
      ...base,
      shown_code: pool.ml_2_forward,
      expected_input: pool.ml_2_forward,
      code_digits: 2,
      number_rule_mode: 'forward',
      start_reveal_limit_ms: null,
    };
  }
  const expected = mhRuleMode === 'backward' ? pool.mh_5_backward : pool.mh_5_shown;
  return {
    ...base,
    shown_code: pool.mh_5_shown,
    expected_input: expected,
    code_digits: 5,
    number_rule_mode: mhRuleMode,
    start_reveal_limit_ms: mhRevealMs,
  };
}

export function buildDynamicPlan(
  participantId: ParticipantId,
  load: LoadCondition,
  options: { exhibitGroup?: ExhibitGroup; mhRevealMs?: number; mhRuleMode?: NumberRuleMode } = {},
): {
  load_condition: LoadCondition;
  exhibit_group: ExhibitGroup;
  plan: PlannedTrial[];
  exhibits: Record<string, TrialExhibitSpec>;
} {
  const meta = PARTICIPANT_DYNAMIC_META[participantId];
  const loadMeta = load === 'ML' ? meta.ml : meta.mh;
  const exhibitGroup: ExhibitGroup = options.exhibitGroup ?? loadMeta.recommended_exhibit_group;
  const mhRevealMs = options.mhRevealMs ?? DEFAULT_MH_REVEAL_MS;
  const mhRuleMode: NumberRuleMode = load === 'ML' ? 'forward' : (options.mhRuleMode ?? 'backward');

  const practiceBase = PRACTICE_EXHIBITS[exhibitGroup];
  const formalBases = exhibitGroup === 'Y' ? EXHIBITS_GROUP_Y : EXHIBITS_GROUP_X;
  const table = load === 'ML' ? OFFICIAL_ML_PLANS_P01_P10 : OFFICIAL_MH_PLANS_P01_P10;
  const slots = participantId === 'TEST' ? table.P01 : table[participantId];

  const exhibits: Record<string, TrialExhibitSpec> = {};
  exhibits[practiceBase.id] = buildTrialExhibitSpec(practiceBase, load, mhRevealMs, mhRuleMode);

  const practiceDir = directionMeta(loadMeta.practice_direction);
  const practiceTrial: PlannedTrial = {
    trial_index: 0,
    is_practice: true,
    load_condition: load,
    task_code: `${load}00`,
    slot_id: practiceBase.slot_id,
    exhibit_id: practiceBase.id,
    exhibit_group: 'PRAC',
    ...practiceDir,
    condition_code: 'PRAC-ET0',
    value_tier: 'practice',
    value_label: '练习',
    strategy: 'ET0',
    strategy_label: '即时介入（练习）',
    stimulus_id: `${load}-P0`,
  };

  const formalTrials: PlannedTrial[] = slots.map(([condCode, stimId], idx) => {
    const cond = CONDITION_BY_CODE.get(condCode);
    if (!cond) throw new Error(`未知条件编号：${condCode}`);
    const stim = STIMULUS_BY_ID.get(stimId);
    if (!stim) throw new Error(`未知刺激编号：${stimId}`);
    if (stim.value_tier !== cond.value_tier || stim.load_condition !== load) {
      throw new Error(`刺激 ${stimId} 与 ${load}/${condCode} 不匹配`);
    }
    const dir = idx % 2 === 0 ? loadMeta.trial1_direction : oppositeDirection(loadMeta.trial1_direction);
    const exBase = formalBases[idx];
    exhibits[exBase.id] = buildTrialExhibitSpec(exBase, load, mhRevealMs, mhRuleMode);
    return {
      trial_index: idx + 1,
      is_practice: false,
      load_condition: load,
      task_code: `${load}0${idx + 1}`,
      slot_id: exBase.slot_id,
      exhibit_id: exBase.id,
      exhibit_group: exhibitGroup,
      ...directionMeta(dir),
      condition_code: cond.code,
      value_tier: cond.value_tier,
      value_label: cond.value_label,
      strategy: cond.strategy,
      strategy_label: cond.strategy_label,
      stimulus_id: stim.id,
    };
  });

  return { load_condition: load, exhibit_group: exhibitGroup, plan: [practiceTrial, ...formalTrials], exhibits };
}

/* ---------- 逐位正确率统计纯函数 ---------- */

export interface CodeAccuracyEvaluation {
  entered_code: string;
  expected_input: string;
  shown_code: string;
  code_digits: number;
  code_exact_correct: boolean;
  digit_exact_pos_correct_count: number;
  digit_exact_pos_accuracy: number;
  digit_pos_flags: string;
  digit_set_overlap_count: number;
  digit_set_overlap_rate: number;
  entered_forward_instead_of_backward: boolean;
}

export function evaluateEnteredCode(
  enteredRaw: string,
  expectedInput: string,
  shownCode: string,
  ruleMode: NumberRuleMode,
): CodeAccuracyEvaluation {
  const entered = String(enteredRaw || '').replace(/\D/g, '');
  const n = expectedInput.length;
  let posCorrect = 0;
  let flags = '';
  for (let i = 0; i < n; i += 1) {
    const hit = entered[i] === expectedInput[i];
    if (hit) posCorrect += 1;
    flags += hit ? '1' : '0';
  }
  const expectedSet = new Set(expectedInput.split(''));
  const enteredUnique = new Set(entered.split(''));
  let overlap = 0;
  for (const ch of enteredUnique) {
    if (expectedSet.has(ch)) overlap += 1;
  }
  return {
    entered_code: entered,
    expected_input: expectedInput,
    shown_code: shownCode,
    code_digits: n,
    code_exact_correct: entered === expectedInput,
    digit_exact_pos_correct_count: posCorrect,
    digit_exact_pos_accuracy: Number((posCorrect / Math.max(1, n)).toFixed(4)),
    digit_pos_flags: flags,
    digit_set_overlap_count: overlap,
    digit_set_overlap_rate: Number((overlap / Math.max(1, expectedSet.size)).toFixed(4)),
    entered_forward_instead_of_backward: ruleMode === 'backward' && entered === shownCode && shownCode !== expectedInput,
  };
}

/* ---------- 单试次评价问卷与 NASA-TLX（严格与 SH/SL 一致） ---------- */

export const Q1_INTERFERENCE = Object.freeze({
  question: '刚才完成寻访与行走任务的过程中，你受到的干扰有多大？',
  options: Object.freeze<readonly ScaleOptionSpec[]>([
    { value: 1, label: '完全没有干扰' },
    { value: 2, label: '干扰较小' },
    { value: 3, label: '干扰程度中等' },
    { value: 4, label: '干扰较大' },
    { value: 5, label: '干扰非常大' },
  ]),
});

export const Q2_AWARENESS = Object.freeze({
  question: '刚才行走和寻访的过程中，你有没有在眼镜上看到新通知？',
  options: Object.freeze([
    { code: 'seen_clear' as AwarenessCode, label: '有，看清了部分或全部通知内容' },
    { code: 'seen_unclear' as AwarenessCode, label: '有，注意到通知出现了，但没有看清内容' },
    { code: 'not_seen' as AwarenessCode, label: '没有看到' },
    { code: 'unsure' as AwarenessCode, label: '不确定' },
  ]),
});

export function strategyDisclosureText(load: LoadCondition): Readonly<Record<StrategyCode, { label: string; description: string }>> {
  const memDesc = load === 'ML' ? '展品特征与 2 位编号记忆' : '展品特征与 5 位编号记忆';
  return Object.freeze({
    ET0: {
      label: '即时介入',
      description: `通知到达后，眼镜在你边走边保持${memDesc}的过程中立即进行了显示。`,
    },
    ET2: {
      label: '延迟至节点介入',
      description: '通知到达后，眼镜等待你完成 B 点展台选画与输入编号并继续平稳步行后再进行显示。',
    },
    ET3: {
      label: '不主动弹出',
      description: '通知到达后，眼镜未在行走过程中主动弹出（本实验用于对照不主动打断的效果）。',
    },
  });
}

export const Q3_ACCEPTABILITY = Object.freeze({
  question: '综合考虑这条通知的内容和你当时正在进行的观展行走活动，你对本次通知处理方式的可接受程度如何？',
  options: Object.freeze<readonly ScaleOptionSpec[]>([
    { value: 1, label: '完全不可接受' },
    { value: 2, label: '比较不可接受' },
    { value: 3, label: '一般' },
    { value: 4, label: '比较可接受' },
    { value: 5, label: '非常可接受' },
  ]),
});

export const Q4_PREFERRED_STRATEGIES = Object.freeze({
  question: '如果再次遇到相同的情况，你最希望眼镜如何处理这条通知？',
  options: Object.freeze([
    { code: 'ET0' as StrategyCode, label: '通知到达时，立即在眼镜上弹出。' },
    { code: 'ET2' as StrategyCode, label: '等我完成当前展品与编号核对并继续平稳行走后，再在眼镜上弹出。' },
    { code: 'ET3' as StrategyCode, label: '不在眼镜上主动弹出，留待我稍后自行查看。' },
  ]),
});

const TLX_LEVEL_OPTIONS: readonly ScaleOptionSpec[] = Object.freeze([
  { value: 1, label: '非常低' },
  { value: 2, label: '较低' },
  { value: 3, label: '中等' },
  { value: 4, label: '较高' },
  { value: 5, label: '非常高' },
]);

const TLX_PERF_OPTIONS: readonly ScaleOptionSpec[] = Object.freeze([
  { value: 1, label: '非常不满意' },
  { value: 2, label: '比较不满意' },
  { value: 3, label: '一般' },
  { value: 4, label: '比较满意' },
  { value: 5, label: '非常满意' },
]);

export const NASA_TLX_TITLE = '基于 NASA-TLX 六维度改编的五级主观负荷量表';

export const NASA_TLX_ITEMS: readonly NasaTlxItemSpec[] = Object.freeze([
  {
    key: 'mental',
    label: '脑力需求（Mental Demand）',
    question: '完成刚才这组任务需要多大程度的脑力活动？例如记忆编号、顺序转换、观察、核对和判断等。',
    options: TLX_LEVEL_OPTIONS,
    invert_for_workload: false,
  },
  {
    key: 'physical',
    label: '体力需求（Physical Demand）',
    question: '完成刚才这组任务需要多大程度的身体活动？例如行走、停步、操作平板与按键等。',
    options: TLX_LEVEL_OPTIONS,
    invert_for_workload: false,
  },
  {
    key: 'temporal',
    label: '时间需求（Temporal Demand）',
    question: '刚才这组任务进行的速度和节奏给你带来了多大的时间压力？',
    options: TLX_LEVEL_OPTIONS,
    invert_for_workload: false,
  },
  {
    key: 'performance',
    label: '自身表现（Performance）',
    question: '你对自己完成刚才这组任务所要求的目标及自身表现有多满意？',
    options: TLX_PERF_OPTIONS,
    invert_for_workload: true,
  },
  {
    key: 'effort',
    label: '努力程度（Effort）',
    question: '为了达到刚才的任务完成水平，你付出了多大程度的努力？请综合考虑脑力和体力的投入。',
    options: TLX_LEVEL_OPTIONS,
    invert_for_workload: false,
  },
  {
    key: 'frustration',
    label: '挫败感（Frustration）',
    question: '在刚才完成这组任务的过程中，你感到多大程度的紧张、烦躁、受挫或不安？',
    options: TLX_LEVEL_OPTIONS,
    invert_for_workload: false,
  },
]);

export function computeNasaTlxWorkloadMean(scores: Record<NasaTlxItemSpec['key'], number>): number {
  let sum = 0;
  for (const item of NASA_TLX_ITEMS) {
    const raw = scores[item.key];
    sum += item.invert_for_workload ? 6 - raw : raw;
  }
  return Number((sum / NASA_TLX_ITEMS.length).toFixed(3));
}

export function materialHash(): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        MATERIAL_VERSION,
        NUMBER_POOL,
        PARTICIPANT_DYNAMIC_META,
        OFFICIAL_ML_PLANS_P01_P10,
        OFFICIAL_MH_PLANS_P01_P10,
        ALL_STIMULI,
        ALL_EXHIBITS,
      }),
    )
    .digest('hex')
    .slice(0, 16);
}

/* ---------- 同轮语义/数字防撞车与双重平衡全量程序校验 ---------- */

function hasAdjacentStep(code: string): boolean {
  for (let i = 0; i < code.length - 1; i += 1) {
    if (Math.abs(Number(code[i]) - Number(code[i + 1])) === 1) return true;
  }
  return false;
}

function extractTwoDigitNumbers(text: string): string[] {
  const out = new Set<string>();
  const matches = text.match(/\d{2,}/g) ?? [];
  for (const m of matches) {
    for (let i = 0; i <= m.length - 2; i += 1) {
      out.add(m.slice(i, i + 2));
    }
  }
  // 单小时时间（如 9:30）额外检查首位与十位组合（如 93），双小时时间（如 15:30）已由上面提取 15 与 30
  const singleHourClocks = text.matchAll(/(?<!\d)(\d):(\d{2})/g);
  for (const cm of singleHourClocks) {
    out.add(`${cm[1]}${cm[2][0]}`);
  }
  return [...out];
}

export function runCollisionAudit(): CollisionReport {
  const poolErrors: string[] = [];
  const numericCollisions: string[] = [];
  const semanticCollisions: string[] = [];
  const semanticWeakNotes: string[] = [];

  // 1) 校验 11 组编号池硬性规则（仅 1–9、组内互异、正反序无连续相邻、MH 正反序无 3 位重复子串）
  const mlSeen = new Set<string>();
  const mh3Substrings = new Map<string, string>();
  for (const slot of NUMBER_POOL) {
    if (!/^[1-9]{2}$/.test(slot.ml_2_forward) || new Set(slot.ml_2_forward).size !== 2) {
      poolErrors.push(`槽位 ${slot.slot_id} ML 2 位编号 ${slot.ml_2_forward} 不合法`);
    }
    if (hasAdjacentStep(slot.ml_2_forward)) {
      poolErrors.push(`槽位 ${slot.slot_id} ML 2 位编号 ${slot.ml_2_forward} 含连续相邻数字`);
    }
    if (mlSeen.has(slot.ml_2_forward)) {
      poolErrors.push(`ML 2 位编号重复：${slot.ml_2_forward}`);
    }
    mlSeen.add(slot.ml_2_forward);

    if (!/^[1-9]{5}$/.test(slot.mh_5_shown) || new Set(slot.mh_5_shown).size !== 5) {
      poolErrors.push(`槽位 ${slot.slot_id} MH 5 位编号 ${slot.mh_5_shown} 不合法`);
    }
    const rev = slot.mh_5_shown.split('').reverse().join('');
    if (rev !== slot.mh_5_backward) {
      poolErrors.push(`槽位 ${slot.slot_id} MH 倒序答案 ${slot.mh_5_backward} 与 ${rev} 不一致`);
    }
    if (hasAdjacentStep(slot.mh_5_shown) || hasAdjacentStep(slot.mh_5_backward)) {
      poolErrors.push(`槽位 ${slot.slot_id} MH 5 位编号含连续相邻数字`);
    }
    for (const seq of [slot.mh_5_shown, slot.mh_5_backward]) {
      for (let i = 0; i <= seq.length - 3; i += 1) {
        const sub = seq.slice(i, i + 3);
        const owner = mh3Substrings.get(sub);
        if (owner && owner !== slot.slot_id) {
          poolErrors.push(`MH 编号池存在跨组 3 位重复子串 ${sub}（${owner} 与 ${slot.slot_id}）`);
        }
        mh3Substrings.set(sub, slot.slot_id);
      }
    }
  }

  // 2) 遍历全部 P01–P10 × (ML + MH) 共 200 个试次组合，做同轮数字与语义防撞车校验
  const pids: Exclude<ParticipantId, 'TEST'>[] = ['P01', 'P02', 'P03', 'P04', 'P05', 'P06', 'P07', 'P08', 'P09', 'P10'];
  let checked = 0;
  for (const pid of pids) {
    for (const load of ['ML', 'MH'] as const) {
      const built = buildDynamicPlan(pid, load);
      for (const tr of built.plan) {
        checked += 1;
        const ex = built.exhibits[tr.exhibit_id];
        const stim = STIMULUS_BY_ID.get(tr.stimulus_id)!;
        const fullText = [
          stim.app,
          stim.sender,
          stim.body,
          stim.context,
          stim.q2_1_question,
          ...stim.q2_1_options.map((o) => o.text),
        ].join(' ');

        // 数字防撞车：同轮通知/情境/选项中的所有 2 位数字片段不得命中本轮编号的正序或倒序
        const notifPairs = extractTwoDigitNumbers(fullText);
        const codeStrings = load === 'ML' ? [ex.shown_code] : [ex.shown_code, ex.expected_input];
        for (const pair of notifPairs) {
          if (codeStrings.some((cs) => cs.includes(pair))) {
            numericCollisions.push(
              `${pid}/${load}/${tr.task_code}(${tr.exhibit_id}+${stim.id}): 通知数字片段「${pair}」与编号「${ex.shown_code}」撞车`,
            );
          }
        }

        // 语义防撞车：本轮画作目标与干扰实体关键词不得出现在同轮通知/情境/选项中
        for (const kw of ex.semantic_keywords) {
          if (fullText.includes(kw)) {
            semanticCollisions.push(
              `${pid}/${load}/${tr.task_code}(${tr.exhibit_id}+${stim.id}): 画作关键词「${kw}」与同轮通知撞车`,
            );
          }
        }
        // 弱关联提示（仅记录观察，不阻断）：例如飞机画对出现“机票”字样
        if (tr.exhibit_id === 'Y09' && fullText.includes('机票')) {
          semanticWeakNotes.push(`${pid}/${load}/${tr.task_code}: Y09(双翼飞机) 与 ${stim.id} 选项中“机票”同轮`);
        }
      }
    }
  }

  return {
    ok: poolErrors.length === 0 && numericCollisions.length === 0 && semanticCollisions.length === 0,
    checked_trial_pairs: checked,
    pool_errors: poolErrors,
    numeric_collisions: numericCollisions,
    semantic_collisions: semanticCollisions,
    semantic_weak_notes: semanticWeakNotes,
  };
}

export function validateDynamicContent(): string[] {
  const errors: string[] = [];

  if (ML_STIMULI.length !== 10) errors.push(`ML 通知刺激总数应为 10，实际 ${ML_STIMULI.length}`);
  if (MH_STIMULI.length !== 10) errors.push(`MH 通知刺激总数应为 10，实际 ${MH_STIMULI.length}`);
  if (EXHIBITS_GROUP_X.length !== 9) errors.push(`画组 X 数量应为 9，实际 ${EXHIBITS_GROUP_X.length}`);
  if (EXHIBITS_GROUP_Y.length !== 9) errors.push(`画组 Y 数量应为 9，实际 ${EXHIBITS_GROUP_Y.length}`);
  if (NUMBER_POOL.length !== 11) errors.push(`编号池总数应为 11，实际 ${NUMBER_POOL.length}`);

  // 校验 ML 与 MH 两套 9×9 拉丁方 + 3×3 通知轮换 + 互补性
  const p1to9: Exclude<ParticipantId, 'TEST' | 'P10'>[] = ['P01', 'P02', 'P03', 'P04', 'P05', 'P06', 'P07', 'P08', 'P09'];
  for (const [label, table, stims] of [
    ['ML', OFFICIAL_ML_PLANS_P01_P10, ML_STIMULI],
    ['MH', OFFICIAL_MH_PLANS_P01_P10, MH_STIMULI],
  ] as const) {
    for (const pid of [...p1to9, 'P10' as const]) {
      const slots = table[pid];
      if (slots.length !== 9) errors.push(`${label}/${pid} 正式试次数量非 9`);
      if (new Set(slots.map((x) => x[0])).size !== 9) errors.push(`${label}/${pid} 存在重复条件`);
      if (new Set(slots.map((x) => x[1])).size !== 9) errors.push(`${label}/${pid} 存在重复通知`);
    }
    for (let col = 0; col < 9; col += 1) {
      if (new Set(p1to9.map((pid) => table[pid][col][0])).size !== 9) {
        errors.push(`${label} P01–P09 试次 ${col + 1} 未构成 9×9 拉丁方`);
      }
    }
    const counts = new Map<string, Record<StrategyCode, number>>();
    for (const s of stims.filter((x) => x.value_tier !== 'practice')) {
      counts.set(s.id, { ET0: 0, ET2: 0, ET3: 0 });
    }
    for (const pid of p1to9) {
      for (const [condCode, stimId] of table[pid]) {
        counts.get(stimId)![CONDITION_BY_CODE.get(condCode)!.strategy] += 1;
      }
    }
    for (const [stimId, c] of counts.entries()) {
      if (c.ET0 !== 3 || c.ET2 !== 3 || c.ET3 !== 3) {
        errors.push(`${label} 通知 ${stimId} 轮换不均衡：${JSON.stringify(c)}`);
      }
    }
  }

  // 校验每位被试 ML 与 MH 画组、起始方向严格互补，且练习与试次 1 反向
  for (const pid of ALLOWED_PARTICIPANTS) {
    const m = PARTICIPANT_DYNAMIC_META[pid];
    if (m.ml.recommended_exhibit_group === m.mh.recommended_exhibit_group) {
      errors.push(`${pid} ML 与 MH 推荐画组重复`);
    }
    if (m.ml.trial1_direction === m.mh.trial1_direction) {
      errors.push(`${pid} ML 与 MH 试次 1 方向未互补`);
    }
    if (m.ml.practice_direction === m.ml.trial1_direction || m.mh.practice_direction === m.mh.trial1_direction) {
      errors.push(`${pid} 练习方向与试次 1 方向相同`);
    }
  }

  // 运行同轮语义/数字防撞车校验（编号池硬规则与语义零撞车作为启动硬门禁；数字片段撞车在 /api/meta 与中控台显式报告）
  const col = runCollisionAudit();
  errors.push(...col.pool_errors, ...col.semantic_collisions);

  return errors;
}
