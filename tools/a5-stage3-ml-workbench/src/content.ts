import { createHash } from 'node:crypto';

export const EXPERIMENT_ID = 'a5-stage3-ml-pilot-v1';
export const MATERIAL_VERSION = 'a5-stage3-ml-20261228-v1';

/** 眼镜卡片默认最长显示时长（15 秒，与静态 SH/SL 及已验证显示端能力对齐） */
export const DISPLAY_DURATION_MS = 15000;
/** 带提示音且支持 Y 键主动关闭 */
export const DISPLAY_MODE = 'tone_timed_confirmable' as const;
/** ET0 默认自动触发延时：起点点击「开始出发」后固定 4000 毫秒自动触发 */
export const DEFAULT_ET0_DELAY_MS = 4000;
export const MIN_ET0_DELAY_MS = 0;
export const MAX_ET0_DELAY_MS = 12000;
/** ET2 默认自动触发延时：B 点提交后固定 3000 毫秒（备选 B 定稿） */
export const DEFAULT_ET2_DELAY_MS = 3000;
export const MIN_ET2_DELAY_MS = 0;
export const MAX_ET2_DELAY_MS = 10000;
/** 触发前 1500ms 静音预热音频 HAL */
export const AUDIO_PREWARM_LEAD_MS = 1500;
export const ET2_AUDIO_PREWARM_LEAD_MS = AUDIO_PREWARM_LEAD_MS;
/** 前置情境与寻访卡最小阅读防误触保护 */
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
export type ValueTier = 'high' | 'mid' | 'low' | 'practice';
export type StrategyCode = 'ET0' | 'ET2' | 'ET3';
export type AwarenessCode = 'seen_clear' | 'seen_unclear' | 'not_seen' | 'unsure';
export type WalkDirection = 'A_TO_C' | 'C_TO_A';
export type ExhibitGroup = 'X' | 'Y';
export type SideCode = 'left' | 'right';
export type BehaviorMarkerKind = 'slowdown' | 'stop' | 'drift';

export interface MlCondition {
  code: string;
  value_tier: ValueTier;
  value_label: string;
  strategy: StrategyCode;
  strategy_label: string;
}

export interface MlStimulus {
  id: string;
  source_ref: string;
  evidence_tier: 'stage2_validated' | 'practice';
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

export interface ExhibitPairSpec {
  id: string;
  group: ExhibitGroup | 'PRAC';
  order: number;
  is_practice: boolean;
  feature_label: string;
  target_description: string;
  distractor_description: string;
  target_file_stem: string;
  distractor_file_stem: string;
  correct_number: string;
  distractor_number: string;
  painting_correct_side: SideCode;
  number_correct_side: SideCode;
}

export interface PlannedTrial {
  trial_index: number;
  is_practice: boolean;
  task_code: string;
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

export interface ParticipantScheduleMeta {
  participant_id: ParticipantId;
  recommended_exhibit_group: ExhibitGroup;
  trial1_direction: WalkDirection;
  practice_direction: WalkDirection;
  state_order_note: string;
}

export const CONDITIONS: readonly MlCondition[] = Object.freeze([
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

export const CONDITION_BY_CODE = new Map<string, MlCondition>(CONDITIONS.map((c) => [c.code, c]));

export const ML_ROLE_CARD = Object.freeze({
  title: '动态低负荷观展寻访实验说明',
  subtitle: '美术馆走廊模拟观展（1 轮练习 + 9 轮正式）',
  summary:
    '请想象你正在一座安静的美术馆走廊中自然观展。每一轮你会先查看一小段生活情境与一张展品寻访卡（记住 1 项画作特征和 1 位藏品编号），然后沿走廊直线步行到中间 B 点电子展台选出目标画作与编号，提交后继续自然步行前往终点完成简短评价。',
  rules: Object.freeze([
    '任务规则：出发前记住「1 项画作特征」和「1 位藏品编号」；走到 B 点电子展台后，轻点屏幕展开两幅画作，选出对应画作与编号并点击「确认提交」。',
    '完成提示：提交后无需再记忆展品信息，直接沿原方向自然步行前往终点评价台即可，全程无需中途掉头。',
    '眼镜通知与按键：行走过程中，智能眼镜可能会弹出日常消息通知（也有部分轮次不会弹出）。你可以按自己真实习惯决定是否查看；看完后可按手持无线按键的 Y 键关闭（N 键不起作用），不按键也会在 15 秒后自动消失。',
    '安全优先：行走过程请保持自然舒适的步速，无需为了看清通知而勉强快走；如需要放慢脚步或短暂停步，请以自身行走安全为第一原则。',
  ]),
});

export const EXHIBIT_STANDBY_PROMPT = '请走到展台前，轻点屏幕查看展品';
export const EXHIBIT_SUBMITTED_PROMPT =
  '本轮寻访任务已完成，无需再记忆展品信息，请自然步行前往终点评价台';

export const ML_STIMULI: readonly MlStimulus[] = Object.freeze([
  {
    id: 'ML-P0',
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
      '本轮为热身练习，不计入正式分析。请先熟悉观展寻访流程、B 点电子展台点击操作以及佩戴眼镜接收并按 Y 键关闭通知的感觉。',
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

export const STIMULUS_BY_ID = new Map<string, MlStimulus>(ML_STIMULI.map((s) => [s.id, s]));

/* ---------- 展品画组：练习 PRAC-A + 画组 X（已全部落盘） + 画组 Y（规格预置，补图后即用） ---------- */

export const PRACTICE_EXHIBIT_ML: ExhibitPairSpec = Object.freeze({
  id: 'PRAC-A',
  group: 'PRAC',
  order: 0,
  is_practice: true,
  feature_label: '一把红色雨伞',
  target_description: '一把红色雨伞',
  distractor_description: '红棕色木吉他',
  target_file_stem: 'PRAC-A_target',
  distractor_file_stem: 'PRAC-A_distractor',
  correct_number: '5',
  distractor_number: '2',
  painting_correct_side: 'left',
  number_correct_side: 'right',
});

/**
 * 1 位藏品编号与左右侧正交规格（9 轮正式试次）：
 * - 正确编号与干扰编号均恰好覆盖 1–9 各一次，每对差值 >= 3；
 * - 画作正确侧（R,R,L,R,L,L,R,L,R：左4右5）与编号正确侧（L,R,R,L,L,R,L,L,R：左5右4）打破机械交替、连出最多2次，四格严格正交（LL=2, LR=2, RL=3, RR=2）。
 */
const FORMAL_NUMBER_SLOTS: readonly {
  correct_number: string;
  distractor_number: string;
  painting_correct_side: SideCode;
  number_correct_side: SideCode;
}[] = Object.freeze([
  { correct_number: '7', distractor_number: '4', painting_correct_side: 'right', number_correct_side: 'left' },
  { correct_number: '2', distractor_number: '6', painting_correct_side: 'right', number_correct_side: 'right' },
  { correct_number: '9', distractor_number: '5', painting_correct_side: 'left', number_correct_side: 'right' },
  { correct_number: '4', distractor_number: '1', painting_correct_side: 'right', number_correct_side: 'left' },
  { correct_number: '6', distractor_number: '9', painting_correct_side: 'left', number_correct_side: 'left' },
  { correct_number: '1', distractor_number: '8', painting_correct_side: 'left', number_correct_side: 'right' },
  { correct_number: '8', distractor_number: '3', painting_correct_side: 'right', number_correct_side: 'left' },
  { correct_number: '3', distractor_number: '7', painting_correct_side: 'left', number_correct_side: 'left' },
  { correct_number: '5', distractor_number: '2', painting_correct_side: 'right', number_correct_side: 'right' },
]);

const GROUP_X_SPECS: readonly { id: string; feature: string; distractor: string }[] = Object.freeze([
  { id: 'X01', feature: '一束黄色向日葵', distractor: '玻璃花瓶中的黄色郁金香' },
  { id: 'X02', feature: '一艘白色单桅帆船', distractor: '白色无帆木质小渔船' },
  { id: 'X03', feature: '一只蓝色蝴蝶', distractor: '枝头蓝色小翠鸟' },
  { id: 'X04', feature: '一轮圆月', distractor: '夜空明亮弯月' },
  { id: 'X05', feature: '一辆复古自行车', distractor: '棕色复古踏板摩托车' },
  { id: 'X06', feature: '一座圆柱形灯塔', distractor: '红白木质海岸哨塔' },
  { id: 'X07', feature: '一只彩色热气球', distractor: '彩色菱形风筝' },
  { id: 'X08', feature: '一架黑色三角钢琴', distractor: '单一低矮黑色翻盖写字台' },
  { id: 'X09', feature: '一碗红色草莓', distractor: '白瓷碗红色带梗樱桃' },
]);

const GROUP_Y_SPECS: readonly { id: string; feature: string; distractor: string }[] = Object.freeze([
  { id: 'Y01', feature: '一只红色带柄杯', distractor: '红釉细颈陶瓷小花瓶（无杯耳）' },
  { id: 'Y02', feature: '一把小提琴', distractor: '金色古典中音萨克斯风' },
  { id: 'Y03', feature: '一只白色天鹅', distractor: '浅水站立长腿白色白鹭' },
  { id: 'Y04', feature: '一座棕色木风车', distractor: '无叶片棕色圆顶木谷塔' },
  { id: 'Y05', feature: '一顶黄色草帽', distractor: '金黄色编织手提篮' },
  { id: 'Y06', feature: '一盏带玻璃罩的油灯', distractor: '带玻璃塞的黄铜托座空玻璃瓶' },
  { id: 'Y07', feature: '一盘紫色葡萄', distractor: '白瓷盘深紫无花果（含切半）' },
  { id: 'Y08', feature: '一只橙色狐狸', distractor: '林间站立橙棕色小鹿' },
  { id: 'Y09', feature: '一架蓝色双翼飞机', distractor: '钴蓝色雪茄形复古飞艇' },
]);

export const EXHIBITS_GROUP_X: readonly ExhibitPairSpec[] = Object.freeze(
  GROUP_X_SPECS.map((item, idx) => ({
    id: item.id,
    group: 'X' as const,
    order: idx + 1,
    is_practice: false,
    feature_label: item.feature,
    target_description: item.feature,
    distractor_description: item.distractor,
    target_file_stem: `${item.id}_target`,
    distractor_file_stem: `${item.id}_distractor`,
    ...FORMAL_NUMBER_SLOTS[idx],
  })),
);

export const EXHIBITS_GROUP_Y: readonly ExhibitPairSpec[] = Object.freeze(
  GROUP_Y_SPECS.map((item, idx) => ({
    id: item.id,
    group: 'Y' as const,
    order: idx + 1,
    is_practice: false,
    feature_label: item.feature,
    target_description: item.feature,
    distractor_description: item.distractor,
    target_file_stem: `${item.id}_target`,
    distractor_file_stem: `${item.id}_distractor`,
    ...FORMAL_NUMBER_SLOTS[idx],
  })),
);

export const ALL_EXHIBITS: readonly ExhibitPairSpec[] = Object.freeze([
  PRACTICE_EXHIBIT_ML,
  ...EXHIBITS_GROUP_X,
  ...EXHIBITS_GROUP_Y,
]);

export const EXHIBIT_BY_ID = new Map<string, ExhibitPairSpec>(ALL_EXHIBITS.map((e) => [e.id, e]));

/* ---------- 10 人动态总排班与双重平衡 ML 试次表（9×9 拉丁方 + 同价值 3×3 通知轮换） ---------- */

export const PARTICIPANT_SCHEDULE_META: Readonly<Record<ParticipantId, ParticipantScheduleMeta>> = Object.freeze({
  TEST: {
    participant_id: 'TEST',
    recommended_exhibit_group: 'X',
    trial1_direction: 'A_TO_C',
    practice_direction: 'C_TO_A',
    state_order_note: '联调演练（默认画组 X）',
  },
  P01: {
    participant_id: 'P01',
    recommended_exhibit_group: 'X',
    trial1_direction: 'A_TO_C',
    practice_direction: 'C_TO_A',
    state_order_note: 'ML → MH（ML 用画组 X）',
  },
  P02: {
    participant_id: 'P02',
    recommended_exhibit_group: 'X',
    trial1_direction: 'A_TO_C',
    practice_direction: 'C_TO_A',
    state_order_note: 'MH → ML（ML 用画组 X）',
  },
  P03: {
    participant_id: 'P03',
    recommended_exhibit_group: 'X',
    trial1_direction: 'C_TO_A',
    practice_direction: 'A_TO_C',
    state_order_note: 'ML → MH（ML 用画组 X）',
  },
  P04: {
    participant_id: 'P04',
    recommended_exhibit_group: 'X',
    trial1_direction: 'C_TO_A',
    practice_direction: 'A_TO_C',
    state_order_note: 'MH → ML（ML 用画组 X）',
  },
  P05: {
    participant_id: 'P05',
    recommended_exhibit_group: 'Y',
    trial1_direction: 'A_TO_C',
    practice_direction: 'C_TO_A',
    state_order_note: 'ML → MH（总表 ML 用画组 Y）',
  },
  P06: {
    participant_id: 'P06',
    recommended_exhibit_group: 'Y',
    trial1_direction: 'A_TO_C',
    practice_direction: 'C_TO_A',
    state_order_note: 'MH → ML（总表 ML 用画组 Y）',
  },
  P07: {
    participant_id: 'P07',
    recommended_exhibit_group: 'Y',
    trial1_direction: 'C_TO_A',
    practice_direction: 'A_TO_C',
    state_order_note: 'ML → MH（总表 ML 用画组 Y）',
  },
  P08: {
    participant_id: 'P08',
    recommended_exhibit_group: 'Y',
    trial1_direction: 'C_TO_A',
    practice_direction: 'A_TO_C',
    state_order_note: 'MH → ML（总表 ML 用画组 Y）',
  },
  P09: {
    participant_id: 'P09',
    recommended_exhibit_group: 'X',
    trial1_direction: 'A_TO_C',
    practice_direction: 'C_TO_A',
    state_order_note: 'ML → MH（ML 用画组 X）',
  },
  P10: {
    participant_id: 'P10',
    recommended_exhibit_group: 'Y',
    trial1_direction: 'C_TO_A',
    practice_direction: 'A_TO_C',
    state_order_note: 'MH → ML（预指定序列 · 总表 ML 用画组 Y）',
  },
});

type OfficialSlot = readonly [conditionCode: string, stimulusId: string];

/**
 * 严格遵循双重平衡（P01–P09 每个试次位 9 条件各 1 次；每条通知在 ET0/ET2/ET3 各出现 3 次），
 * P10 为预指定均衡序列；来源：ML 10 人正式试次安排表（表 4-2 定稿）。
 */
export const OFFICIAL_ML_PLANS_P01_P10: Readonly<Record<Exclude<ParticipantId, 'TEST'>, readonly OfficialSlot[]>> =
  Object.freeze({
    P01: [
      ['H-ET0', 'ML-H1'],
      ['M-ET3', 'ML-M3'],
      ['L-ET2', 'ML-L2'],
      ['L-ET3', 'ML-L3'],
      ['H-ET3', 'ML-H3'],
      ['L-ET0', 'ML-L1'],
      ['M-ET2', 'ML-M2'],
      ['M-ET0', 'ML-M1'],
      ['H-ET2', 'ML-H2'],
    ],
    P02: [
      ['L-ET0', 'ML-L2'],
      ['M-ET2', 'ML-M2'],
      ['M-ET0', 'ML-M1'],
      ['H-ET2', 'ML-H3'],
      ['H-ET0', 'ML-H2'],
      ['M-ET3', 'ML-M3'],
      ['L-ET2', 'ML-L3'],
      ['L-ET3', 'ML-L1'],
      ['H-ET3', 'ML-H1'],
    ],
    P03: [
      ['L-ET3', 'ML-L2'],
      ['H-ET3', 'ML-H2'],
      ['L-ET0', 'ML-L3'],
      ['M-ET2', 'ML-M2'],
      ['M-ET0', 'ML-M1'],
      ['H-ET2', 'ML-H1'],
      ['H-ET0', 'ML-H3'],
      ['M-ET3', 'ML-M3'],
      ['L-ET2', 'ML-L1'],
    ],
    P04: [
      ['M-ET3', 'ML-M1'],
      ['L-ET2', 'ML-L3'],
      ['L-ET3', 'ML-L1'],
      ['H-ET3', 'ML-H3'],
      ['L-ET0', 'ML-L2'],
      ['M-ET2', 'ML-M3'],
      ['M-ET0', 'ML-M2'],
      ['H-ET2', 'ML-H2'],
      ['H-ET0', 'ML-H1'],
    ],
    P05: [
      ['M-ET0', 'ML-M2'],
      ['H-ET2', 'ML-H3'],
      ['H-ET0', 'ML-H2'],
      ['M-ET3', 'ML-M1'],
      ['L-ET2', 'ML-L1'],
      ['L-ET3', 'ML-L2'],
      ['H-ET3', 'ML-H1'],
      ['L-ET0', 'ML-L3'],
      ['M-ET2', 'ML-M3'],
    ],
    P06: [
      ['H-ET3', 'ML-H2'],
      ['L-ET0', 'ML-L1'],
      ['M-ET2', 'ML-M3'],
      ['M-ET0', 'ML-M2'],
      ['H-ET2', 'ML-H1'],
      ['H-ET0', 'ML-H3'],
      ['M-ET3', 'ML-M1'],
      ['L-ET2', 'ML-L2'],
      ['L-ET3', 'ML-L3'],
    ],
    P07: [
      ['H-ET2', 'ML-H2'],
      ['H-ET0', 'ML-H1'],
      ['M-ET3', 'ML-M2'],
      ['L-ET2', 'ML-L1'],
      ['L-ET3', 'ML-L2'],
      ['H-ET3', 'ML-H3'],
      ['L-ET0', 'ML-L3'],
      ['M-ET2', 'ML-M1'],
      ['M-ET0', 'ML-M3'],
    ],
    P08: [
      ['M-ET2', 'ML-M1'],
      ['M-ET0', 'ML-M3'],
      ['H-ET2', 'ML-H3'],
      ['H-ET0', 'ML-H2'],
      ['M-ET3', 'ML-M2'],
      ['L-ET2', 'ML-L2'],
      ['L-ET3', 'ML-L3'],
      ['H-ET3', 'ML-H1'],
      ['L-ET0', 'ML-L1'],
    ],
    P09: [
      ['L-ET2', 'ML-L3'],
      ['L-ET3', 'ML-L1'],
      ['H-ET3', 'ML-H2'],
      ['L-ET0', 'ML-L2'],
      ['M-ET2', 'ML-M1'],
      ['M-ET0', 'ML-M3'],
      ['H-ET2', 'ML-H1'],
      ['H-ET0', 'ML-H3'],
      ['M-ET3', 'ML-M2'],
    ],
    P10: [
      ['H-ET2', 'ML-H2'],
      ['M-ET0', 'ML-M2'],
      ['M-ET2', 'ML-M3'],
      ['L-ET0', 'ML-L3'],
      ['H-ET3', 'ML-H3'],
      ['L-ET3', 'ML-L2'],
      ['L-ET2', 'ML-L1'],
      ['M-ET3', 'ML-M1'],
      ['H-ET0', 'ML-H1'],
    ],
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

export function buildMlPlanForParticipant(
  participantId: ParticipantId,
  exhibitGroupOverride?: ExhibitGroup,
): { exhibit_group: ExhibitGroup; plan: PlannedTrial[] } {
  const meta = PARTICIPANT_SCHEDULE_META[participantId];
  const exhibitGroup: ExhibitGroup = exhibitGroupOverride ?? meta.recommended_exhibit_group;
  const formalExhibits = exhibitGroup === 'Y' ? EXHIBITS_GROUP_Y : EXHIBITS_GROUP_X;
  const slots = participantId === 'TEST' ? OFFICIAL_ML_PLANS_P01_P10.P01 : OFFICIAL_ML_PLANS_P01_P10[participantId];

  const practiceDir = directionMeta(meta.practice_direction);
  const practiceTrial: PlannedTrial = {
    trial_index: 0,
    is_practice: true,
    task_code: 'ML00',
    exhibit_id: PRACTICE_EXHIBIT_ML.id,
    exhibit_group: 'PRAC',
    ...practiceDir,
    condition_code: 'PRAC-ET0',
    value_tier: 'practice',
    value_label: '练习',
    strategy: 'ET0',
    strategy_label: '即时介入（练习）',
    stimulus_id: 'ML-P0',
  };

  const formalTrials: PlannedTrial[] = slots.map(([condCode, stimId], idx) => {
    const cond = CONDITION_BY_CODE.get(condCode);
    if (!cond) throw new Error(`未知条件编号：${condCode}`);
    const stim = STIMULUS_BY_ID.get(stimId);
    if (!stim) throw new Error(`未知刺激编号：${stimId}`);
    if (stim.value_tier !== cond.value_tier) {
      throw new Error(`刺激 ${stimId} 价值等级与条件 ${condCode} 不匹配`);
    }
    const dir = idx % 2 === 0 ? meta.trial1_direction : oppositeDirection(meta.trial1_direction);
    const exhibit = formalExhibits[idx];
    return {
      trial_index: idx + 1,
      is_practice: false,
      task_code: `ML0${idx + 1}`,
      exhibit_id: exhibit.id,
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

  return { exhibit_group: exhibitGroup, plan: [practiceTrial, ...formalTrials] };
}

/* ---------- 单试次评价问卷与 NASA-TLX（严格与 SH/SL 保持 100% 口径一致） ---------- */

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

export const STRATEGY_DISCLOSURE_TEXT: Readonly<Record<StrategyCode, { label: string; description: string }>> =
  Object.freeze({
    ET0: {
      label: '即时介入',
      description: '通知到达后，眼镜在你边走边保持展品记忆的过程中立即进行了显示。',
    },
    ET2: {
      label: '延迟至节点介入',
      description: '通知到达后，眼镜等待你完成 B 点展台核对并继续平稳步行后再进行显示。',
    },
    ET3: {
      label: '不主动弹出',
      description: '通知到达后，眼镜未在行走过程中主动弹出（本实验用于对照不主动打断的效果）。',
    },
  });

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
    { code: 'ET2' as StrategyCode, label: '等我完成当前展品核对并继续平稳行走后，再在眼镜上弹出。' },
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
    question: '完成刚才这组观展寻访任务需要多大程度的脑力活动？例如记忆、观察、核对和判断等。',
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
        PARTICIPANT_SCHEDULE_META,
        OFFICIAL_ML_PLANS_P01_P10,
        ML_STIMULI,
        ALL_EXHIBITS,
      }),
    )
    .digest('hex')
    .slice(0, 16);
}

/** 校验双重平衡与展品正交不变量 */
export function validateMlContent(): string[] {
  const errors: string[] = [];

  if (ML_STIMULI.length !== 10) errors.push(`通知刺激总数应为 10，实际 ${ML_STIMULI.length}`);
  if (EXHIBITS_GROUP_X.length !== 9) errors.push(`画组 X 数量应为 9，实际 ${EXHIBITS_GROUP_X.length}`);
  if (EXHIBITS_GROUP_Y.length !== 9) errors.push(`画组 Y 数量应为 9，实际 ${EXHIBITS_GROUP_Y.length}`);

  // 1) 校验 1–9 编号全覆盖与差值 >= 3
  const correctNums = new Set(FORMAL_NUMBER_SLOTS.map((s) => s.correct_number));
  const distractorNums = new Set(FORMAL_NUMBER_SLOTS.map((s) => s.distractor_number));
  if (correctNums.size !== 9) errors.push('正式正确编号未完整覆盖 1–9');
  if (distractorNums.size !== 9) errors.push('正式干扰编号未完整覆盖 1–9');
  for (let i = 0; i < FORMAL_NUMBER_SLOTS.length; i += 1) {
    const s = FORMAL_NUMBER_SLOTS[i];
    if (Math.abs(Number(s.correct_number) - Number(s.distractor_number)) < 3) {
      errors.push(`正式第 ${i + 1} 轮编号差值小于 3`);
    }
  }
  const streak = (arr: readonly SideCode[]) => {
    let best = 0;
    let cur = 0;
    let prev: SideCode | null = null;
    for (const s of arr) {
      cur = s === prev ? cur + 1 : 1;
      prev = s;
      if (cur > best) best = cur;
    }
    return best;
  };
  if (streak(FORMAL_NUMBER_SLOTS.map((s) => s.painting_correct_side)) > 2) errors.push('画作正确侧连续超过 2 次');
  if (streak(FORMAL_NUMBER_SLOTS.map((s) => s.number_correct_side)) > 2) errors.push('编号正确侧连续超过 2 次');
  const quad = { ll: 0, lr: 0, rl: 0, rr: 0 };
  for (const s of FORMAL_NUMBER_SLOTS) {
    const k = `${s.painting_correct_side[0]}${s.number_correct_side[0]}` as keyof typeof quad;
    quad[k] += 1;
  }
  if (quad.ll !== 2 || quad.lr !== 2 || quad.rl !== 3 || quad.rr !== 2) {
    errors.push(`ML 画作/编号左右侧未满足正交分布：${JSON.stringify(quad)}`);
  }

  // 2) 校验每位被试 9 条件无重复 + 9 刺激无重复 + 价值等级一致
  const p1to9: Exclude<ParticipantId, 'TEST' | 'P10'>[] = ['P01', 'P02', 'P03', 'P04', 'P05', 'P06', 'P07', 'P08', 'P09'];
  for (const pid of [...p1to9, 'P10' as const]) {
    const slots = OFFICIAL_ML_PLANS_P01_P10[pid];
    if (slots.length !== 9) errors.push(`${pid} 正式试次数量非 9`);
    const conds = new Set(slots.map((x) => x[0]));
    const stims = new Set(slots.map((x) => x[1]));
    if (conds.size !== 9) errors.push(`${pid} 存在重复条件`);
    if (stims.size !== 9) errors.push(`${pid} 存在重复通知`);
    for (const [c, s] of slots) {
      const cond = CONDITION_BY_CODE.get(c);
      const stim = STIMULUS_BY_ID.get(s);
      if (!cond || !stim || cond.value_tier !== stim.value_tier) {
        errors.push(`${pid} 槽位 ${c}/${s} 不匹配`);
      }
    }
  }

  // 3) 校验 P01–P09 9×9 拉丁方：每个试次位（列）恰好覆盖 9 个条件各 1 次
  for (let col = 0; col < 9; col += 1) {
    const colConds = new Set(p1to9.map((pid) => OFFICIAL_ML_PLANS_P01_P10[pid][col][0]));
    if (colConds.size !== 9) errors.push(`P01–P09 试次 ${col + 1} 列条件未构成 9×9 拉丁方`);
  }

  // 4) 校验 P01–P09 同价值 3×3 通知轮换：每条正式通知在 ET0/ET2/ET3 各出现 3 次
  const stimStratCount = new Map<string, Record<StrategyCode, number>>();
  for (const s of ML_STIMULI.filter((x) => x.value_tier !== 'practice')) {
    stimStratCount.set(s.id, { ET0: 0, ET2: 0, ET3: 0 });
  }
  for (const pid of p1to9) {
    for (const [condCode, stimId] of OFFICIAL_ML_PLANS_P01_P10[pid]) {
      const cond = CONDITION_BY_CODE.get(condCode)!;
      stimStratCount.get(stimId)![cond.strategy] += 1;
    }
  }
  for (const [stimId, counts] of stimStratCount.entries()) {
    if (counts.ET0 !== 3 || counts.ET2 !== 3 || counts.ET3 !== 3) {
      errors.push(`通知 ${stimId} 在 P01–P09 中 ET0/ET2/ET3 次数不均衡：${JSON.stringify(counts)}`);
    }
  }

  // 5) 校验练习方向与试次 1 方向相反（零空走）
  for (const pid of ALLOWED_PARTICIPANTS) {
    const meta = PARTICIPANT_SCHEDULE_META[pid];
    if (meta.practice_direction === meta.trial1_direction) {
      errors.push(`${pid} 练习方向与试次 1 方向相同`);
    }
  }

  return errors;
}
