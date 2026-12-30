import { createHash } from 'node:crypto';

export const EXPERIMENT_ID = 'a5_stage3_mh_2back_v1';
export const MATERIAL_VERSION = '2026-12-29-mh-2back-planb-v3-2500ms-24d';

// 方案 B 每组 24 个数字，每 2.5 秒一个，时长参数以毫秒计。
export const DISPLAY_DURATION_MS = 15_000;
export const DISPLAY_MODE = 'tone_timed_confirmable' as const;
export const STARTUP_LEAD_MS = 5_000;
export const DIGIT_INTERVAL_MS = 2_500;
export const DIGITS_PER_STAGE = 24;
export const STAGE_DURATION_MS = DIGITS_PER_STAGE * DIGIT_INTERVAL_MS;
export const STAGE1_END_MS = STARTUP_LEAD_MS + STAGE_DURATION_MS;
// 第 15 个数字起播 600 毫秒后模拟到达，保留至节点通知的 25.6 秒间隔。
export const SIMULATED_ARRIVAL_MS = STARTUP_LEAD_MS + 14 * DIGIT_INTERVAL_MS + 600;
export const ET0_DISPATCH_MS = SIMULATED_ARRIVAL_MS;
export const ET2_DISPATCH_MS = STAGE1_END_MS + 1_200;
export const READY_CUE_MS = ET2_DISPATCH_MS + 2_000;
export const STAGE2_LEAD_AFTER_N_MS = 2_000;
export const HIDE_RECEIPT_TIMEOUT_MS = 18_000; // Anomaly detection ONLY (never auto-unlocks!)
export const AUDIO_PREWARM_LEAD_MS = 1_200;
export const RT_WINDOW_MIN_MS = 200;
export const RT_WINDOW_MAX_MS = 2_500; // [200, 2500)

export type ValueTier = 'HIGH' | 'MID' | 'LOW' | 'PRACTICE';
export type TimingStrategy = 'ET0' | 'ET2' | 'ET3';
export type TargetPattern = 'A' | 'B';
export type NonTargetRepeatType = 'none' | 'lag3_lure' | 'lag4plus_repeat';
export type AnalysisSegment =
  | 'non_scored_1_2'
  | 'pre_3_14'
  | 'boundary_15'
  | 'notif_16_21'
  | 'tail_22_24'
  | 'recover_3_6'
  | 'post_7_24';

export interface NotificationItem {
  id: string;
  is_practice: boolean;
  value_tier: ValueTier;
  value_tier_cn: string;
  prototype_id: string | null;
  prototype_note: string;
  stage2_form: 'A卷' | 'B卷' | null;
  stage2_n_raters: number | null;
  stage2_v_mean: number | null;
  stage2_v_sd: number | null;
  stage2_i_mean: number | null;
  stage2_u_mean: number | null;
  stage2_dual_benchmark: boolean;
  context: string;
  title: string;
  body_lines: readonly [string, string];
  fallback_text: string;
  q2_1_prompt: string;
  q2_1_options: readonly { key: 'A' | 'B' | 'C' | 'D' | 'E'; text: string }[];
  q2_1_answer: 'A' | 'B' | 'C' | 'D';
}

export interface SequenceBlock {
  digits: readonly number[];
  targets: readonly number[]; // 1-based positions
  non_target_repeats: readonly { pos: number; digit: number; type: 'lag3_lure' | 'lag4plus_repeat' }[];
}

export interface SequencePair {
  id: string;
  is_practice: boolean;
  pattern: TargetPattern;
  stage1: SequenceBlock;
  stage2: SequenceBlock;
}

export interface PlannedTrial {
  trial_index: number; // 0 = practice, 1..9 = formal
  is_practice: boolean;
  condition_code: string;
  condition_cn: string;
  value_tier: ValueTier;
  strategy: TimingStrategy;
  notification_id: string;
  sequence_id: string;
  target_pattern: TargetPattern;
  start_direction: 'A→C' | 'C→A';
}

export interface ParticipantSchedule {
  participant_id: string;
  practice_start_direction: 'A→C' | 'C→A';
  trial1_start_direction: 'A→C' | 'C→A';
  trials: readonly PlannedTrial[];
}

export const ALLOWED_PARTICIPANTS = ['P01', 'P02', 'P03', 'P04', 'P05', 'P06'] as const;
export type ParticipantId = (typeof ALLOWED_PARTICIPANTS)[number];

export const DEMO_STAGE1_DIGITS = [3, 5, 3, 8, 6, 8] as const;
export const DEMO_STAGE2_DIGITS = [7, 2, 7, 4, 3, 4] as const;

export const ALL_NOTIFICATIONS: readonly NotificationItem[] = [
  {
    id: 'MH2-P0',
    is_practice: true,
    value_tier: 'PRACTICE',
    value_tier_cn: '练习专用',
    prototype_id: null,
    prototype_note: '练习流程体验专用（不计入正式价值统计）',
    stage2_form: null,
    stage2_n_raters: null,
    stage2_v_mean: null,
    stage2_v_sd: null,
    stage2_i_mean: null,
    stage2_u_mean: null,
    stage2_dual_benchmark: false,
    context:
      '这是一轮熟悉流程的练习任务。行走过程中，眼镜会在第一组数字判断结束后弹出一条练习提示，供你体验先阅读并按关闭键关闭通知，再按判断键进入第二组的完整操作。',
    title: '系统提示｜练习通知',
    body_lines: ['第一组练习已完成，', '请按关闭键关闭通知，再按判断键继续。'],
    fallback_text: '系统提示｜练习通知\n第一组练习已完成，请按关闭键关闭通知，再按判断键继续。',
    q2_1_prompt: '刚才练习通知提示你已经完成了哪一阶段？',
    q2_1_options: [
      { key: 'A', text: '第一组练习' },
      { key: 'B', text: '全部正式实验' },
      { key: 'C', text: '设备电量校准' },
      { key: 'D', text: '问卷信息提交' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_answer: 'A',
  },
  {
    id: 'MH2-H1',
    is_practice: false,
    value_tier: 'HIGH',
    value_tier_cn: '高价值',
    prototype_id: 'M-03',
    prototype_note: '阶段二“均可”双基准原型改写（保留上级演示前急问在位、来意不明原意）',
    stage2_form: 'B卷',
    stage2_n_raters: 9,
    stage2_v_mean: 2.89,
    stage2_v_sd: 0.33,
    stage2_i_mean: 4.22,
    stage2_u_mean: 4.67,
    stage2_dual_benchmark: true,
    context:
      '现在距离客户现场演示只剩十分钟。李强是你的直属上级，即将向客户演示团队负责的产品模块，目前你还不清楚他找你是什么事。',
    title: '企业微信｜李强',
    body_lines: ['现在在工位吗？', '演示前有点情况，方便到前台大厅见一面吗？'],
    fallback_text: '企业微信｜李强\n现在在工位吗？\n演示前有点情况，方便到前台大厅见一面吗？',
    q2_1_prompt: '李强希望你去哪里和他见一面？',
    q2_1_options: [
      { key: 'A', text: '前台大厅' },
      { key: 'B', text: '样品展厅' },
      { key: 'C', text: '阶梯教室' },
      { key: 'D', text: '会议茶室' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_answer: 'A',
  },
  {
    id: 'MH2-H2',
    is_practice: false,
    value_tier: 'HIGH',
    value_tier_cn: '高价值',
    prototype_id: 'C-01',
    prototype_note: '阶段二“均可”双基准原型改写（采用日历 D 版式，保留日常晚餐时间段与地点；Q2.1 仍考查餐厅名而非数字）',
    stage2_form: 'A卷',
    stage2_n_raters: 10,
    stage2_v_mean: 2.7,
    stage2_v_sd: 0.48,
    stage2_i_mean: 2.9,
    stage2_u_mean: 4.4,
    stage2_dual_benchmark: true,
    context: '下班后你和爸妈约在公司附近吃晚饭，他们已经提前到了餐厅就座，马上就要开餐。',
    title: '和爸妈吃晚饭',
    body_lines: ['今天 18:30–19:30', '公司旁的松月餐厅'],
    fallback_text: '日历｜和爸妈吃晚饭\n时间：今天 18:30–19:30\n地点：公司旁的松月餐厅',
    q2_1_prompt: '日历提醒你去哪家餐厅吃晚饭？',
    q2_1_options: [
      { key: 'A', text: '兰溪餐厅' },
      { key: 'B', text: '竹影餐厅' },
      { key: 'C', text: '松月餐厅' },
      { key: 'D', text: '荷风餐厅' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_answer: 'C',
  },
  {
    id: 'MH2-H3',
    is_practice: false,
    value_tier: 'HIGH',
    value_tier_cn: '高价值',
    prototype_id: 'L-18',
    prototype_note: '阶段二“均可”双基准原型去数字改写（保留当面急件签收语义）',
    stage2_form: 'A卷',
    stage2_n_raters: 10,
    stage2_v_mean: 2.9,
    stage2_v_sd: 0.32,
    stage2_i_mean: 3.9,
    stage2_u_mean: 4.7,
    stage2_dual_benchmark: true,
    context: '你上午网购了一批实验耗材，已与快递员约定须本人当面签收，从所在楼层下楼取件大约需要几分钟。',
    title: '信息｜顺丰配送员',
    body_lines: ['我在办公楼西侧门厅，', '马上要去下一站，您现在能下来签收吗？'],
    fallback_text: '信息｜顺丰配送员\n我在办公楼西侧门厅，\n马上要去下一站，您现在能下来签收吗？',
    q2_1_prompt: '快递员在哪个位置等你签收？',
    q2_1_options: [
      { key: 'A', text: '办公楼东侧门厅' },
      { key: 'B', text: '办公楼西侧门厅' },
      { key: 'C', text: '办公楼南侧门厅' },
      { key: 'D', text: '办公楼北侧门厅' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_answer: 'B',
  },
  {
    id: 'MH2-M1',
    is_practice: false,
    value_tier: 'MID',
    value_tier_cn: '中价值',
    prototype_id: 'M-08',
    prototype_note: '阶段二“均可”原型（高紧迫—中等重要）',
    stage2_form: 'B卷',
    stage2_n_raters: 9,
    stage2_v_mean: 2.44,
    stage2_v_sd: 0.53,
    stage2_i_mean: 3.33,
    stage2_u_mean: 5.0,
    stage2_dual_benchmark: false,
    context: '姐姐是你设为特别关注的家人。妈妈此刻正在超市采购晚饭食材，预计不久后就会结账离开。',
    title: '微信｜姐姐',
    body_lines: ['妈妈没接电话，', '你能提醒她顺便买洋葱和黑胡椒吗？'],
    fallback_text: '微信｜姐姐\n妈妈没接电话，你能提醒她顺便买洋葱和黑胡椒吗？',
    q2_1_prompt: '姐姐希望你提醒妈妈顺便买什么？',
    q2_1_options: [
      { key: 'A', text: '番茄和白砂糖' },
      { key: 'B', text: '土豆和干辣椒' },
      { key: 'C', text: '胡萝卜和生抽' },
      { key: 'D', text: '洋葱和黑胡椒' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_answer: 'D',
  },
  {
    id: 'MH2-M2',
    is_practice: false,
    value_tier: 'MID',
    value_tier_cn: '中价值',
    prototype_id: 'M-05',
    prototype_note: '阶段二“均可”原型（中紧迫—中等重要，保留原物品“手机”）',
    stage2_form: 'A卷',
    stage2_n_raters: 10,
    stage2_v_mean: 2.1,
    stage2_v_sd: 0.57,
    stage2_i_mean: 2.5,
    stage2_u_mean: 3.6,
    stage2_dual_benchmark: false,
    context: '同事阿普正在楼下大堂布展，下午晚些时候才会结束离开。他刚才发现有件常用物品落在了工位上，正用电脑给你发消息。',
    title: '微信｜阿普',
    body_lines: ['稍后下楼时，', '能顺手把落在工位的手机带下来吗？'],
    fallback_text: '微信｜阿普\n稍后下楼时，能顺手把落在工位的手机带下来吗？',
    q2_1_prompt: '阿普希望你顺手帮他带什么物品下楼？',
    q2_1_options: [
      { key: 'A', text: '雨伞' },
      { key: 'B', text: '手机' },
      { key: 'C', text: '耳机' },
      { key: 'D', text: '钥匙' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_answer: 'B',
  },
  {
    id: 'MH2-M3',
    is_practice: false,
    value_tier: 'MID',
    value_tier_cn: '中价值',
    prototype_id: 'W-06',
    prototype_note: '阶段二“均可”原型改写（偏重要—低紧迫，贴近钉钉实际推送风格）',
    stage2_form: 'B卷',
    stage2_n_raters: 9,
    stage2_v_mean: 2.44,
    stage2_v_sd: 0.53,
    stage2_i_mean: 3.11,
    stage2_u_mean: 2.33,
    stage2_dual_benchmark: false,
    context: '部门周例会刚刚结束，会上分配给你两项后续任务，下周初前提交即可，你需要借助会议文字记录来核对具体要求。',
    title: '钉钉｜AI 听记',
    body_lines: ['《部门周例会》纪要已生成，', '自动存入团队知识库，点击查看。'],
    fallback_text: '钉钉｜AI 听记\n《部门周例会》纪要已生成，自动存入团队知识库，点击查看。',
    q2_1_prompt: '会议纪要已经自动存入了哪里？',
    q2_1_options: [
      { key: 'A', text: '个人云空间' },
      { key: 'B', text: '部门收件箱' },
      { key: 'C', text: '团队知识库' },
      { key: 'D', text: '项目群相册' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_answer: 'C',
  },
  {
    id: 'MH2-L1',
    is_practice: false,
    value_tier: 'LOW',
    value_tier_cn: '低价值',
    prototype_id: 'L-05',
    prototype_note: '阶段二“均可”原型（纯在途物流更新）',
    stage2_form: 'A卷',
    stage2_n_raters: 10,
    stage2_v_mean: 1.5,
    stage2_v_sd: 0.53,
    stage2_i_mean: 1.6,
    stage2_u_mean: 1.6,
    stage2_dual_benchmark: false,
    context: '你前两天在网上买了一个电源适配器，包裹还在跨城运输途中，送达代收点后会再发送正式取件提醒。',
    title: '菜鸟｜物流提醒',
    body_lines: ['您的中通快递包裹已到本地分拨中心，', '正在安排干线转运。'],
    fallback_text: '菜鸟｜物流提醒\n您的中通快递包裹已到本地分拨中心，正在安排干线转运。',
    q2_1_prompt: '快递包裹目前到达了哪个物流环节？',
    q2_1_options: [
      { key: 'A', text: '本地分拨中心' },
      { key: 'B', text: '城郊航空货站' },
      { key: 'C', text: '社区代收驿站' },
      { key: 'D', text: '发货地揽收点' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_answer: 'A',
  },
  {
    id: 'MH2-L2',
    is_practice: false,
    value_tier: 'LOW',
    value_tier_cn: '低价值',
    prototype_id: 'T-07',
    prototype_note: '阶段二“均可”双基准原型去数字改写（避开厦门城市重叠）',
    stage2_form: 'A卷',
    stage2_n_raters: 10,
    stage2_v_mean: 1.3,
    stage2_v_sd: 0.48,
    stage2_i_mean: 1.4,
    stage2_u_mean: 1.5,
    stage2_dual_benchmark: true,
    context: '现在是工作日午后。你近期并没有明确的周末出游计划，手机上收到一条此前未订阅过的出行平台促销推送。',
    title: '携程旅行｜特价推荐',
    body_lines: ['周末畅游成都和大理特惠直飞上线，', '限量优惠抢购。'],
    fallback_text: '携程旅行｜特价推荐\n周末畅游成都和大理特惠直飞上线，限量优惠抢购。',
    q2_1_prompt: '这条特价推荐主打哪两个旅游城市？',
    q2_1_options: [
      { key: 'A', text: '昆明和丽江' },
      { key: 'B', text: '重庆和贵阳' },
      { key: 'C', text: '西安和长沙' },
      { key: 'D', text: '成都和大理' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_answer: 'D',
  },
  {
    id: 'MH2-L3',
    is_practice: false,
    value_tier: 'LOW',
    value_tier_cn: '低价值',
    prototype_id: 'L-14',
    prototype_note: '阶段二“均可”双基准原型去数字改写（保留原生发泡沫剂品类）',
    stage2_form: 'A卷',
    stage2_n_raters: 10,
    stage2_v_mean: 1.3,
    stage2_v_sd: 0.48,
    stage2_i_mean: 1.5,
    stage2_u_mean: 1.2,
    stage2_dual_benchmark: true,
    context: '今天是普通工作日。这是你此前没有订阅过的电商平台商家促销短信，促销活动持续数日。',
    title: '信息｜天猫买药',
    body_lines: ['独家获批生发泡沫剂限时优惠，', '下单即抽超市购物卡。'],
    fallback_text: '信息｜天猫买药\n独家获批生发泡沫剂限时优惠，下单即抽超市购物卡。',
    q2_1_prompt: '这条促销短信推荐的是哪种商品？',
    q2_1_options: [
      { key: 'A', text: '护发精油霜' },
      { key: 'B', text: '生发泡沫剂' },
      { key: 'C', text: '洁面慕斯液' },
      { key: 'D', text: '防晒喷雾乳' },
      { key: 'E', text: '不记得／不确定' },
    ],
    q2_1_answer: 'B',
  },
];

export const NOTIFICATIONS_BY_ID = new Map(ALL_NOTIFICATIONS.map((n) => [n.id, n]));

function makeBlock(digits: readonly number[]): SequenceBlock {
  const targets: number[] = [];
  const nonTargetRepeats: { pos: number; digit: number; type: 'lag3_lure' | 'lag4plus_repeat' }[] = [];
  const seen = new Set<number>();
  for (let i = 0; i < digits.length; i += 1) {
    const d = digits[i];
    const isTarget = i >= 2 && d === digits[i - 2];
    if (isTarget) {
      targets.push(i + 1);
    } else if (seen.has(d)) {
      const isLag3 = i >= 3 && d === digits[i - 3];
      nonTargetRepeats.push({ pos: i + 1, digit: d, type: isLag3 ? 'lag3_lure' : 'lag4plus_repeat' });
    }
    seen.add(d);
  }
  return { digits, targets, non_target_repeats: nonTargetRepeats };
}

export const ALL_SEQUENCES: readonly SequencePair[] = [
  {
    id: 'SEQ-00',
    is_practice: true,
    pattern: 'A',
    stage1: makeBlock([6, 4, 6, 3, 4, 7, 9, 7, 1, 3, 9, 3, 4, 9, 6, 9, 1, 6, 2, 8, 2, 7, 2, 1]),
    stage2: makeBlock([7, 3, 2, 8, 2, 3, 8, 9, 3, 9, 2, 5, 4, 5, 6, 5, 9, 6, 3, 6, 7, 4, 8, 4]),
  },
  {
    id: 'SEQ-01',
    is_practice: false,
    pattern: 'A',
    stage1: makeBlock([7, 2, 1, 7, 1, 8, 3, 8, 7, 1, 7, 9, 2, 8, 3, 2, 3, 4, 6, 4, 9, 4, 3, 9]),
    stage2: makeBlock([8, 7, 8, 9, 7, 3, 9, 5, 8, 5, 7, 5, 4, 1, 2, 1, 4, 2, 7, 2, 3, 4, 3, 9]),
  },
  {
    id: 'SEQ-02',
    is_practice: false,
    pattern: 'A',
    stage1: makeBlock([2, 7, 5, 9, 8, 9, 5, 8, 2, 8, 7, 2, 7, 5, 6, 7, 6, 1, 6, 4, 2, 4, 9, 1]),
    stage2: makeBlock([8, 7, 2, 7, 1, 8, 7, 6, 8, 6, 3, 9, 3, 5, 3, 2, 6, 1, 5, 1, 9, 5, 2, 5]),
  },
  {
    id: 'SEQ-03',
    is_practice: false,
    pattern: 'A',
    stage1: makeBlock([8, 2, 1, 2, 8, 6, 2, 1, 2, 3, 6, 1, 6, 5, 8, 5, 7, 4, 7, 3, 4, 7, 4, 5]),
    stage2: makeBlock([6, 8, 5, 6, 5, 7, 5, 2, 1, 4, 9, 4, 8, 4, 7, 8, 2, 6, 2, 9, 7, 1, 9, 1]),
  },
  {
    id: 'SEQ-04',
    is_practice: false,
    pattern: 'A',
    stage1: makeBlock([8, 1, 9, 3, 1, 3, 5, 4, 8, 4, 3, 5, 4, 5, 9, 4, 9, 2, 9, 6, 8, 1, 8, 2]),
    stage2: makeBlock([1, 6, 1, 7, 2, 3, 1, 5, 3, 5, 9, 5, 7, 9, 7, 8, 2, 7, 2, 6, 3, 6, 8, 9]),
  },
  {
    id: 'SEQ-05',
    is_practice: false,
    pattern: 'A',
    stage1: makeBlock([3, 4, 9, 4, 2, 8, 6, 8, 9, 6, 9, 8, 6, 3, 2, 7, 2, 1, 2, 6, 1, 4, 1, 3]),
    stage2: makeBlock([9, 6, 5, 6, 1, 5, 1, 9, 5, 7, 1, 7, 3, 4, 3, 8, 4, 9, 4, 1, 8, 6, 8, 3]),
  },
  {
    id: 'SEQ-06',
    is_practice: false,
    pattern: 'A',
    stage1: makeBlock([5, 8, 7, 8, 1, 4, 1, 3, 8, 7, 3, 7, 5, 3, 4, 3, 2, 9, 2, 5, 9, 4, 9, 1]),
    stage2: makeBlock([4, 5, 8, 1, 6, 1, 2, 1, 8, 2, 9, 4, 9, 7, 4, 7, 5, 7, 9, 5, 6, 2, 6, 8]),
  },
  {
    id: 'SEQ-07',
    is_practice: false,
    pattern: 'B',
    stage1: makeBlock([7, 3, 1, 5, 1, 3, 7, 9, 7, 5, 9, 5, 2, 9, 3, 4, 3, 9, 4, 8, 4, 2, 1, 2]),
    stage2: makeBlock([9, 6, 9, 4, 6, 3, 1, 6, 1, 7, 1, 3, 9, 8, 2, 8, 1, 8, 3, 7, 2, 7, 4, 2]),
  },
  {
    id: 'SEQ-08',
    is_practice: false,
    pattern: 'B',
    stage1: makeBlock([9, 5, 7, 5, 1, 8, 1, 4, 8, 9, 8, 4, 9, 7, 8, 7, 2, 4, 3, 2, 3, 1, 5, 1]),
    stage2: makeBlock([2, 8, 2, 5, 6, 7, 5, 7, 4, 6, 4, 3, 8, 1, 3, 1, 4, 8, 1, 8, 6, 7, 5, 7]),
  },
  {
    id: 'SEQ-09',
    is_practice: false,
    pattern: 'B',
    stage1: makeBlock([6, 3, 8, 1, 9, 1, 6, 4, 6, 3, 4, 8, 4, 1, 8, 4, 8, 5, 7, 5, 6, 9, 3, 9]),
    stage2: makeBlock([2, 7, 2, 3, 8, 6, 3, 9, 3, 7, 9, 1, 9, 5, 7, 5, 2, 6, 5, 6, 1, 8, 1, 9]),
  },
];

export const SEQUENCES_BY_ID = new Map(ALL_SEQUENCES.map((s) => [s.id, s]));

const TIER_MAP: Record<string, ValueTier> = { H: 'HIGH', M: 'MID', L: 'LOW' };
const COND_CN_MAP: Record<string, string> = {
  'H-ET0': '高-即时',
  'H-ET2': '高-节点',
  'H-ET3': '高-不弹',
  'M-ET0': '中-即时',
  'M-ET2': '中-节点',
  'M-ET3': '中-不弹',
  'L-ET0': '低-即时',
  'L-ET2': '低-节点',
  'L-ET3': '低-不弹',
};

function buildParticipantSchedule(
  pid: ParticipantId,
  practiceDir: 'A→C' | 'C→A',
  formalSpec: readonly [string, string, string][],
): ParticipantSchedule {
  const trial1Dir: 'A→C' | 'C→A' = practiceDir === 'A→C' ? 'C→A' : 'A→C';
  const trials: PlannedTrial[] = [
    {
      trial_index: 0,
      is_practice: true,
      condition_code: 'PRAC-ET2',
      condition_cn: '练习-节点',
      value_tier: 'PRACTICE',
      strategy: 'ET2',
      notification_id: 'MH2-P0',
      sequence_id: 'SEQ-00',
      target_pattern: 'A',
      start_direction: practiceDir,
    },
  ];
  formalSpec.forEach(([cond, notifId, seqId], idx) => {
    const seq = SEQUENCES_BY_ID.get(seqId);
    if (!seq) throw new Error(`Unknown sequence ${seqId}`);
    const dir: 'A→C' | 'C→A' = idx % 2 === 0 ? trial1Dir : practiceDir;
    trials.push({
      trial_index: idx + 1,
      is_practice: false,
      condition_code: cond,
      condition_cn: COND_CN_MAP[cond] ?? cond,
      value_tier: TIER_MAP[cond[0]],
      strategy: cond.slice(2) as TimingStrategy,
      notification_id: notifId,
      sequence_id: seqId,
      target_pattern: seq.pattern,
      start_direction: dir,
    });
  });
  return {
    participant_id: pid,
    practice_start_direction: practiceDir,
    trial1_start_direction: trial1Dir,
    trials,
  };
}

export const PARTICIPANT_SCHEDULES: Record<ParticipantId, ParticipantSchedule> = {
  P01: buildParticipantSchedule('P01', 'A→C', [
    ['L-ET0', 'MH2-L3', 'SEQ-05'],
    ['M-ET2', 'MH2-M3', 'SEQ-02'],
    ['H-ET3', 'MH2-H3', 'SEQ-01'],
    ['H-ET2', 'MH2-H2', 'SEQ-08'],
    ['L-ET2', 'MH2-L1', 'SEQ-04'],
    ['H-ET0', 'MH2-H1', 'SEQ-03'],
    ['L-ET3', 'MH2-L2', 'SEQ-09'],
    ['M-ET3', 'MH2-M1', 'SEQ-06'],
    ['M-ET0', 'MH2-M2', 'SEQ-07'],
  ]),
  P02: buildParticipantSchedule('P02', 'C→A', [
    ['L-ET2', 'MH2-L2', 'SEQ-01'],
    ['H-ET2', 'MH2-H3', 'SEQ-09'],
    ['H-ET0', 'MH2-H2', 'SEQ-04'],
    ['M-ET0', 'MH2-M3', 'SEQ-06'],
    ['M-ET3', 'MH2-M2', 'SEQ-08'],
    ['L-ET3', 'MH2-L3', 'SEQ-03'],
    ['M-ET2', 'MH2-M1', 'SEQ-02'],
    ['L-ET0', 'MH2-L1', 'SEQ-07'],
    ['H-ET3', 'MH2-H1', 'SEQ-05'],
  ]),
  P03: buildParticipantSchedule('P03', 'A→C', [
    ['H-ET3', 'MH2-H2', 'SEQ-07'],
    ['M-ET0', 'MH2-M1', 'SEQ-09'],
    ['L-ET0', 'MH2-L2', 'SEQ-04'],
    ['M-ET3', 'MH2-M3', 'SEQ-03'],
    ['H-ET2', 'MH2-H1', 'SEQ-06'],
    ['M-ET2', 'MH2-M2', 'SEQ-05'],
    ['H-ET0', 'MH2-H3', 'SEQ-02'],
    ['L-ET2', 'MH2-L3', 'SEQ-08'],
    ['L-ET3', 'MH2-L1', 'SEQ-01'],
  ]),
  P04: buildParticipantSchedule('P04', 'C→A', [
    ['H-ET0', 'MH2-H1', 'SEQ-08'],
    ['H-ET3', 'MH2-H2', 'SEQ-02'],
    ['L-ET3', 'MH2-L1', 'SEQ-09'],
    ['L-ET0', 'MH2-L3', 'SEQ-06'],
    ['M-ET0', 'MH2-M2', 'SEQ-01'],
    ['H-ET2', 'MH2-H3', 'SEQ-05'],
    ['M-ET3', 'MH2-M3', 'SEQ-04'],
    ['M-ET2', 'MH2-M1', 'SEQ-07'],
    ['L-ET2', 'MH2-L2', 'SEQ-03'],
  ]),
  P05: buildParticipantSchedule('P05', 'A→C', [
    ['M-ET2', 'MH2-M2', 'SEQ-04'],
    ['L-ET3', 'MH2-L2', 'SEQ-07'],
    ['M-ET0', 'MH2-M3', 'SEQ-08'],
    ['L-ET2', 'MH2-L3', 'SEQ-01'],
    ['H-ET3', 'MH2-H3', 'SEQ-06'],
    ['M-ET3', 'MH2-M1', 'SEQ-05'],
    ['L-ET0', 'MH2-L1', 'SEQ-02'],
    ['H-ET0', 'MH2-H2', 'SEQ-03'],
    ['H-ET2', 'MH2-H1', 'SEQ-09'],
  ]),
  P06: buildParticipantSchedule('P06', 'C→A', [
    ['H-ET3', 'MH2-H1', 'SEQ-01'],
    ['M-ET2', 'MH2-M3', 'SEQ-05'],
    ['H-ET2', 'MH2-H2', 'SEQ-06'],
    ['M-ET0', 'MH2-M1', 'SEQ-03'],
    ['L-ET3', 'MH2-L3', 'SEQ-04'],
    ['H-ET0', 'MH2-H3', 'SEQ-07'],
    ['M-ET3', 'MH2-M2', 'SEQ-09'],
    ['L-ET2', 'MH2-L1', 'SEQ-08'],
    ['L-ET0', 'MH2-L2', 'SEQ-02'],
  ]),
};

export const Q1_OPTIONS = [
  { value: 1, label: '1 · 完全没有干扰' },
  { value: 2, label: '2 · 干扰较小' },
  { value: 3, label: '3 · 干扰程度中等' },
  { value: 4, label: '4 · 干扰较大' },
  { value: 5, label: '5 · 干扰非常大' },
] as const;

export const Q2_OPTIONS = [
  { key: 'A', label: '有，看清了部分或全部通知内容', triggers_q2_1: true },
  { key: 'B', label: '有，注意到通知出现，但没有看清内容', triggers_q2_1: true },
  { key: 'C', label: '没有看到', triggers_q2_1: false },
  { key: 'D', label: '不确定', triggers_q2_1: false },
] as const;

export const Q3_OPTIONS = [
  { value: 1, label: '1 · 完全不可接受' },
  { value: 2, label: '2 · 较不可接受' },
  { value: 3, label: '3 · 一般' },
  { value: 4, label: '4 · 较可接受' },
  { value: 5, label: '5 · 非常可接受' },
] as const;

export const Q4_OPTIONS = [
  { key: 'ET0', label: '通知到达时立即在眼镜上弹出' },
  { key: 'ET2', label: '等我完成当前一组数字判断任务后，在下一组开始前弹出' },
  { key: 'ET3', label: '不在眼镜上主动弹出，留待我稍后自行查看' },
] as const;

export const DISCLOSURE_TEXTS: Record<TimingStrategy, string> = {
  ET0: '这条通知到达时，你正在完成第一组数字判断任务，眼镜立即显示了这条通知。',
  ET2: '这条通知到达时，你正在完成第一组数字判断任务。眼镜等待你完成第一组任务后，在第二组开始前显示了这条通知。',
  ET3: '这条通知到达时，你正在完成数字判断任务。眼镜没有主动弹出这条通知。',
};

export const NASA_TLX_TITLE = '整组主观任务负荷评价（基于 NASA-TLX 六维度改编的五级量表）';
export const NASA_TLX_ITEMS = [
  { key: 'mental', label: '脑力需求', desc: '持续记忆、更新数字与判断所需的脑力投入程度', low: '非常低', high: '非常高' },
  { key: 'physical', label: '体力需求', desc: '持续往返行走、转身与操作手柄所需的体力投入程度', low: '非常低', high: '非常高' },
  { key: 'temporal', label: '时间需求', desc: '每 2.5 秒一次数字播报与判断节奏带来的时间压力', low: '非常低', high: '非常高' },
  {
    key: 'performance',
    label: '自身表现满意度',
    desc: '你对自己完成两组数字判断任务情况的满意程度（1=非常不满意，5=非常满意）',
    low: '非常不满意',
    high: '非常满意',
  },
  { key: 'effort', label: '努力程度', desc: '为达到当前表现所付出的综合努力程度', low: '非常低', high: '非常高' },
  { key: 'frustration', label: '挫败感', desc: '过程中的紧张、烦躁、不安或受挫程度', low: '非常低', high: '非常高' },
] as const;

export const INTERVIEW_PROMPTS = [
  '1. 数字判断过程中收到通知，是否影响了你记忆前面的数字？',
  '2. 你有没有为了完成数字判断而主动忽略通知？',
  '3. 在两组任务之间收到通知，是否比任务进行中更容易查看？',
  '4. 通知没有关闭时无法进入下一组，你觉得是否影响了自己的任务节奏？',
  '5. 如果通知比较重要，你是否愿意等待约 26 秒，在第一组结束后再查看？什么情况下不愿意等待？',
] as const;

export const GUIDANCE_PARAGRAPHS = [
  '接下来，你需要佩戴智能眼镜，在走廊两端之间按照平时的速度自然往返行走，同时完成数字判断任务。',
  `每轮实验包含两组数字，每组会连续播放 ${DIGITS_PER_STAGE} 个数字，数字之间间隔 2.5 秒。`,
  '请从第三个数字开始，判断当前数字与前面第二个数字是否相同。如果相同，请按一下 N 键；如果不同，不需要进行任何操作。例如，听到 3、5、3，第三个数字与第一个数字相同，就需要按一下 N 键。',
  '第一组结束后，手机会播报完成提示。此时不需要再记住之前的数字，请继续自然行走。听到可以继续的提示后，准备好即可按 N 键进入第二组。如果此时眼镜中出现通知，请先阅读并按 Y 键关闭通知，再按 N 键继续。',
  '第二组会从一串全新的数字开始，判断规则与第一组完全相同。在数字判断过程中，眼镜也可能收到通知。你可以根据自己的习惯查看通知，阅读完成后按 Y 键关闭，同时尽量继续完成数字判断。',
  '当听到“本轮任务完成，请在安全位置缓步停下”后，请在安全位置缓步停下，完成本轮评价。实验过程中请优先保证行走安全；如果漏掉一个数字，请继续听后面的数字，不需要停下来。',
] as const;

export function getAnalysisSegment(stage: 1 | 2, digitPos: number): AnalysisSegment {
  if (digitPos <= 2) return 'non_scored_1_2';
  if (stage === 1) {
    if (digitPos <= 14) return 'pre_3_14';
    if (digitPos === 15) return 'boundary_15';
    if (digitPos <= 21) return 'notif_16_21';
    return 'tail_22_24';
  }
  return digitPos <= 6 ? 'recover_3_6' : 'post_7_24';
}

export function getRepeatType(block: SequenceBlock, digitPos: number): NonTargetRepeatType {
  const hit = block.non_target_repeats.find((r) => r.pos === digitPos);
  return hit ? hit.type : 'none';
}

export function materialHash(): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        EXPERIMENT_ID,
        MATERIAL_VERSION,
        ALL_NOTIFICATIONS,
        ALL_SEQUENCES,
        PARTICIPANT_SCHEDULES,
      }),
    )
    .digest('hex')
    .slice(0, 16);
}

export function validateMh2BackContent(): string[] {
  const errs: string[] = [];
  if (ALL_NOTIFICATIONS.length !== 10) errs.push(`Expected 10 notifications, got ${ALL_NOTIFICATIONS.length}`);
  if (ALL_SEQUENCES.length !== 10) errs.push(`Expected 10 sequence pairs, got ${ALL_SEQUENCES.length}`);

  // Zero digits in card titles, body lines (except user-approved MH2-H2 calendar time slot), and ALL Q2.1 options
  const ALLOW_CARD_DIGITS_IDS = new Set(['MH2-H2']);
  for (const n of ALL_NOTIFICATIONS) {
    const joined = `${n.title}\n${n.body_lines.join('\n')}`;
    if (!ALLOW_CARD_DIGITS_IDS.has(n.id) && /[0-9]/.test(joined)) {
      errs.push(`Notification ${n.id} card contains Arabic digit`);
    }
    for (const opt of n.q2_1_options) {
      if (/[0-9]/.test(opt.text)) errs.push(`Notification ${n.id} option ${opt.key} contains Arabic digit`);
    }
    if (!n.q2_1_options.some((o) => o.key === n.q2_1_answer)) errs.push(`Notification ${n.id} invalid answer`);
  }

  // 每组 24 个数字，8 种数字首次出现，6 个目标，10 个非目标重复（含 3 个三阶诱饵）。
  for (const s of ALL_SEQUENCES) {
    for (const [label, blk] of [
      ['S1', s.stage1],
      ['S2', s.stage2],
    ] as const) {
      if (blk.digits.length !== DIGITS_PER_STAGE) errs.push(`${s.id} ${label} length != ${DIGITS_PER_STAGE}`);
      if (blk.targets.length !== 6) errs.push(`${s.id} ${label} targets != 6`);
      if (blk.non_target_repeats.length !== 10) errs.push(`${s.id} ${label} non_target_repeats != 10`);
      if (blk.non_target_repeats.filter((r) => r.type === 'lag3_lure').length !== 3) {
        errs.push(`${s.id} ${label} 3-back lures != 3`);
      }
      if (new Set(blk.digits).size !== 8) errs.push(`${s.id} ${label} distinct digits != 8`);
      for (let i = 1; i < DIGITS_PER_STAGE; i += 1) {
        if (blk.digits[i] === blk.digits[i - 1]) errs.push(`${s.id} ${label} adjacent 1-back repeat`);
        if (i >= 3 && blk.digits[i] === blk.digits[i - 2] && blk.digits[i - 1] === blk.digits[i - 3]) {
          errs.push(`${s.id} ${label} mechanical A-B-A-B alternation`);
        }
      }
    }
    if (s.stage1.targets.includes(15)) errs.push(`${s.id} S1 has target on boundary #15`);
    if (s.stage1.targets.filter((p) => p >= 3 && p <= 14).length !== 3) errs.push(`${s.id} S1 pre_3_14 targets != 3`);
    const s1WinTargets = s.stage1.targets.filter((p) => p >= 16 && p <= 21);
    if (s1WinTargets.length !== 2) errs.push(`${s.id} S1 notif_16_21 targets != 2`);
    if (!s1WinTargets.some((p) => p === 16 || p === 17)) errs.push(`${s.id} S1 notif_16_21 missing early onset target #16/#17`);
    const s1TailTargets = s.stage1.targets.filter((p) => p >= 22 && p <= 24);
    if (s1TailTargets.length !== 1) errs.push(`${s.id} S1 tail_22_24 targets != 1`);
    if (s.pattern === 'B' && !s.stage1.targets.includes(DIGITS_PER_STAGE)) errs.push(`${s.id} Pattern B missing final target #24`);
    if (s.pattern === 'A' && s.stage1.targets.includes(DIGITS_PER_STAGE)) errs.push(`${s.id} Pattern A should not place target on #24`);
    const s2EarlyTargets = s.stage2.targets.filter((p) => p >= 3 && p <= 6);
    if (s2EarlyTargets.length !== 1) errs.push(`${s.id} S2 recover_3_6 targets != 1`);
    if (s.stage2.digits.slice(0, 2).some((d) => s.stage1.digits.slice(-2).includes(d))) {
      errs.push(`${s.id} cross-stage carryover`);
    }
  }

  // Validate 5-participant schedule invariants
  const trans = new Set<string>();
  const notifSeq = new Set<string>();
  const repWinByStrat: Record<TimingStrategy, number> = { ET0: 0, ET2: 0, ET3: 0 };
  const lureWinByStrat: Record<TimingStrategy, number> = { ET0: 0, ET2: 0, ET3: 0 };
  for (const pid of ALLOWED_PARTICIPANTS) {
    const sch = PARTICIPANT_SCHEDULES[pid];
    if (sch.trials.length !== 10) errs.push(`${pid} trials != 10`);
    const formal = sch.trials.filter((t) => !t.is_practice);
    if (new Set(formal.map((t) => t.condition_code)).size !== 9) errs.push(`${pid} duplicate cond`);
    if (new Set(formal.map((t) => t.notification_id)).size !== 9) errs.push(`${pid} duplicate notif`);
    if (new Set(formal.map((t) => t.sequence_id)).size !== 9) errs.push(`${pid} duplicate seq`);
    formal.forEach((t, i) => {
      if (i > 0) trans.add(`${formal[i - 1].condition_code}->${t.condition_code}`);
      notifSeq.add(`${t.notification_id}|${t.sequence_id}`);
      const seq = SEQUENCES_BY_ID.get(t.sequence_id)!;
      for (const r of seq.stage1.non_target_repeats) {
        if (r.pos >= 16 && r.pos <= 21) {
          repWinByStrat[t.strategy] += 1;
          if (r.type === 'lag3_lure') lureWinByStrat[t.strategy] += 1;
        }
      }
    });
  }
  const nP = ALLOWED_PARTICIPANTS.length;
  if (trans.size !== nP * 8) errs.push(`Adjacent transitions ${trans.size} != ${nP * 8}`);
  if (notifSeq.size !== nP * 9) errs.push(`Notif x Seq pairs ${notifSeq.size} != ${nP * 9}`);
  if (repWinByStrat.ET0 !== nP * 6 || repWinByStrat.ET2 !== nP * 6 || repWinByStrat.ET3 !== nP * 6) {
    errs.push(`S1 notif_16_21 repeats imbalanced: ${JSON.stringify(repWinByStrat)}`);
  }
  if (lureWinByStrat.ET0 !== nP * 3 || lureWinByStrat.ET2 !== nP * 3 || lureWinByStrat.ET3 !== nP * 3) {
    errs.push(`S1 notif_16_21 3-back lures imbalanced: ${JSON.stringify(lureWinByStrat)}`);
  }

  return errs;
}
