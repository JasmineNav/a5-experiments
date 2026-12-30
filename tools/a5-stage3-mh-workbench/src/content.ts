import { createHash } from 'node:crypto';

export const EXPERIMENT_ID = 'a5-stage3-mh-pilot-v1';
export const MATERIAL_VERSION = 'a5-stage3-mh-20261228-v1';

/** 眼镜卡片默认最长显示时长（15 秒，与 SH/SL/ML 对齐） */
export const DISPLAY_DURATION_MS = 15000;
/** 带提示音且支持 Y 键主动关闭 */
export const DISPLAY_MODE = 'tone_timed_confirmable' as const;
/** ET0 默认自动触发延时：起点点击「开始出发」后固定 4000 毫秒 */
export const DEFAULT_ET0_DELAY_MS = 4000;
export const MIN_ET0_DELAY_MS = 0;
export const MAX_ET0_DELAY_MS = 12000;
/** ET2 默认自动触发延时：B 点提交后固定 3000 毫秒（备选 B 定稿） */
export const DEFAULT_ET2_DELAY_MS = 3000;
export const MIN_ET2_DELAY_MS = 0;
export const MAX_ET2_DELAY_MS = 10000;
/** 触发前 1500ms 静音预热音频 HAL */
export const AUDIO_PREWARM_LEAD_MS = 1500;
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

export interface MhCondition {
  code: string;
  value_tier: ValueTier;
  value_label: string;
  strategy: StrategyCode;
  strategy_label: string;
}

export interface MhStimulus {
  id: string;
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
  distractor_mutation_note: string;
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

export const CONDITIONS: readonly MhCondition[] = Object.freeze([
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

export const CONDITION_BY_CODE = new Map<string, MhCondition>(CONDITIONS.map((c) => [c.code, c]));

export const MH_ROLE_CARD = Object.freeze({
  title: '动态高负荷展馆调研寻访实验说明',
  subtitle: '美术馆走廊模拟展品调研（1 轮练习 + 9 轮正式）',
  summary:
    '请想象你正在一座展馆的走廊中进行实地展品调研与藏品编目核对。每一轮你会先查看一小段生活情境与一张展品寻访卡（记住 1 项画作特征和 6 位无规律藏品编号），然后沿走廊直线步行到中间 B 点电子展台选出目标画作与准确的 6 位编号，提交后继续自然步行前往终点完成简短评价。',
  rules: Object.freeze([
    '任务规则：出发前准确记住「1 项画作特征」和「6 位藏品编号」；走到 B 点电子展台后，轻点屏幕展开两幅画作与两个非常接近的 6 位编号，选出准确画作与编号并点击「确认提交」。',
    '完成提示：提交后无需再记忆展品信息与编号，直接沿原方向自然步行前往终点评价台即可，全程无需中途掉头。',
    '眼镜通知与按键：行走过程中，智能眼镜可能会弹出日常消息通知（也有部分轮次不会弹出）。你可以按自己真实习惯决定是否查看；看完后可按手持无线按键的 Y 键关闭（N 键不起作用），不按键也会在 15 秒后自动消失。',
    '安全优先：行走过程请保持自然舒适的步速，无需为了看清通知而勉强快走；如需要放慢脚步或短暂停步，请以自身行走安全为第一原则。',
  ]),
});

export const EXHIBIT_STANDBY_PROMPT = '请走到展台前，轻点屏幕查看展品';
export const EXHIBIT_SUBMITTED_PROMPT =
  '本轮寻访任务已完成，无需再记忆展品信息，请自然步行前往终点评价台';

/**
 * 10 条动态高负荷（MH）通知（1 练习 + 9 正式）：
 * - 全部 9 道 Q2-1 零数字记忆考察，全部考通知中新出现的语义关键信息；
 * - 全部文本与 tools/a5-stage3-mh-workbench/assets/cards/MH-*.png 逐字一致；
 * - MH-L1 与 MH-L3 前置情境均已剔除延后暗示词。
 */
export const MH_STIMULI: readonly MhStimulus[] = Object.freeze([
  {
    id: 'MH-P0',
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
      '本轮为动态高负荷热身练习，不计入正式分析。请先熟悉记忆 6 位藏品编号、B 点电子展台核对操作以及佩戴眼镜接收并按 Y 键关闭通知的感觉。',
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

export const STIMULUS_BY_ID = new Map<string, MhStimulus>(MH_STIMULI.map((s) => [s.id, s]));

/* ---------- 展品画组：MH 练习 PRAC-B + 画组 Y/X 全部 40 张实图规格与 6 位防组块编号 ---------- */

export const PRACTICE_EXHIBIT_MH: ExhibitPairSpec = Object.freeze({
  id: 'PRAC-B',
  group: 'PRAC',
  order: 0,
  is_practice: true,
  feature_label: '一个有投信口的绿色邮筒',
  target_description: '一个有投信口的绿色邮筒',
  distractor_description: '绿色铸铁消防栓',
  target_file_stem: 'PRAC-B_target',
  distractor_file_stem: 'PRAC-B_distractor',
  correct_number: '638194',
  distractor_number: '638914',
  distractor_mutation_note: '中后段邻换（19→91）',
  painting_correct_side: 'left',
  number_correct_side: 'right',
});

/**
 * 6 位防组块无规律藏品编号与左右侧正交规格（9 轮正式试次 · 全邻位互换定稿）：
 * - 不含 0、6 位互不重复、无 3 位连续升降顺号；
 * - 全部 10 组（含练习 MH00）统一采用「相邻两位互换」，杜绝单数字替换引入的熟悉度或重复数字线索；
 * - 正式 9 轮覆盖全部 5 组邻位（1–2×2、2–3×1、3–4×2、4–5×2、5–6×2）；
 * - 画作正确侧（R,R,L,R,L,L,R,L,R：左4右5）与编号正确侧（L,R,R,L,L,R,L,L,R：左5右4）打破机械交替、连出最多2次，四格严格正交（LL=2, LR=2, RL=3, RR=2）。
 */
const FORMAL_MH_NUMBER_SLOTS: readonly {
  correct_number: string;
  distractor_number: string;
  distractor_mutation_note: string;
  painting_correct_side: SideCode;
  number_correct_side: SideCode;
}[] = Object.freeze([
  { correct_number: '749285', distractor_number: '742985', distractor_mutation_note: '邻位互换（第3–4位 92→29）', painting_correct_side: 'right', number_correct_side: 'left' },
  { correct_number: '382619', distractor_number: '832619', distractor_mutation_note: '邻位互换（第1–2位 38→83）', painting_correct_side: 'right', number_correct_side: 'right' },
  { correct_number: '517946', distractor_number: '517964', distractor_mutation_note: '邻位互换（第5–6位 46→64）', painting_correct_side: 'left', number_correct_side: 'right' },
  { correct_number: '864153', distractor_number: '846153', distractor_mutation_note: '邻位互换（第2–3位 64→46）', painting_correct_side: 'right', number_correct_side: 'left' },
  { correct_number: '295738', distractor_number: '295378', distractor_mutation_note: '邻位互换（第4–5位 73→37）', painting_correct_side: 'left', number_correct_side: 'left' },
  { correct_number: '471826', distractor_number: '471862', distractor_mutation_note: '邻位互换（第5–6位 26→62）', painting_correct_side: 'left', number_correct_side: 'right' },
  { correct_number: '936481', distractor_number: '934681', distractor_mutation_note: '邻位互换（第3–4位 64→46）', painting_correct_side: 'right', number_correct_side: 'left' },
  { correct_number: '158374', distractor_number: '158734', distractor_mutation_note: '邻位互换（第4–5位 37→73）', painting_correct_side: 'left', number_correct_side: 'left' },
  { correct_number: '627593', distractor_number: '267593', distractor_mutation_note: '邻位互换（第1–2位 62→26）', painting_correct_side: 'right', number_correct_side: 'right' },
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
    ...FORMAL_MH_NUMBER_SLOTS[idx],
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
    ...FORMAL_MH_NUMBER_SLOTS[idx],
  })),
);

export const ALL_EXHIBITS: readonly ExhibitPairSpec[] = Object.freeze([
  PRACTICE_EXHIBIT_MH,
  ...EXHIBITS_GROUP_X,
  ...EXHIBITS_GROUP_Y,
]);

export const EXHIBIT_BY_ID = new Map<string, ExhibitPairSpec>(ALL_EXHIBITS.map((e) => [e.id, e]));

/* ---------- 10 人动态总排班与双重平衡 MH 试次表（画组与方向严格与 ML 互补无重复） ---------- */

export const PARTICIPANT_SCHEDULE_META: Readonly<Record<ParticipantId, ParticipantScheduleMeta>> = Object.freeze({
  TEST: {
    participant_id: 'TEST',
    recommended_exhibit_group: 'Y',
    trial1_direction: 'C_TO_A',
    practice_direction: 'A_TO_C',
    state_order_note: '联调演练（默认画组 Y）',
  },
  P01: {
    participant_id: 'P01',
    recommended_exhibit_group: 'Y',
    trial1_direction: 'C_TO_A',
    practice_direction: 'A_TO_C',
    state_order_note: 'ML → MH（MH 用画组 Y，与 ML 零重复）',
  },
  P02: {
    participant_id: 'P02',
    recommended_exhibit_group: 'Y',
    trial1_direction: 'C_TO_A',
    practice_direction: 'A_TO_C',
    state_order_note: 'MH → ML（MH 用画组 Y，与 ML 零重复）',
  },
  P03: {
    participant_id: 'P03',
    recommended_exhibit_group: 'Y',
    trial1_direction: 'A_TO_C',
    practice_direction: 'C_TO_A',
    state_order_note: 'ML → MH（MH 用画组 Y，与 ML 零重复）',
  },
  P04: {
    participant_id: 'P04',
    recommended_exhibit_group: 'Y',
    trial1_direction: 'A_TO_C',
    practice_direction: 'C_TO_A',
    state_order_note: 'MH → ML（MH 用画组 Y，与 ML 零重复）',
  },
  P05: {
    participant_id: 'P05',
    recommended_exhibit_group: 'X',
    trial1_direction: 'C_TO_A',
    practice_direction: 'A_TO_C',
    state_order_note: 'ML → MH（MH 用画组 X，与 ML 零重复）',
  },
  P06: {
    participant_id: 'P06',
    recommended_exhibit_group: 'X',
    trial1_direction: 'C_TO_A',
    practice_direction: 'A_TO_C',
    state_order_note: 'MH → ML（MH 用画组 X，与 ML 零重复）',
  },
  P07: {
    participant_id: 'P07',
    recommended_exhibit_group: 'X',
    trial1_direction: 'A_TO_C',
    practice_direction: 'C_TO_A',
    state_order_note: 'ML → MH（MH 用画组 X，与 ML 零重复）',
  },
  P08: {
    participant_id: 'P08',
    recommended_exhibit_group: 'X',
    trial1_direction: 'A_TO_C',
    practice_direction: 'C_TO_A',
    state_order_note: 'MH → ML（MH 用画组 X，与 ML 零重复）',
  },
  P09: {
    participant_id: 'P09',
    recommended_exhibit_group: 'Y',
    trial1_direction: 'C_TO_A',
    practice_direction: 'A_TO_C',
    state_order_note: 'ML → MH（MH 用画组 Y，与 ML 零重复）',
  },
  P10: {
    participant_id: 'P10',
    recommended_exhibit_group: 'X',
    trial1_direction: 'A_TO_C',
    practice_direction: 'C_TO_A',
    state_order_note: 'MH → ML（预指定序列 · MH 用画组 X）',
  },
});

type OfficialSlot = readonly [conditionCode: string, stimulusId: string];

/**
 * 严格遵循双重平衡（P01–P09 每个试次位 9 条件各 1 次；每条通知在 ET0/ET2/ET3 各出现 3 次），
 * P10 为预指定均衡序列；来源：MH 10 人正式试次安排表（表 4-3 定稿）。
 */
export const OFFICIAL_MH_PLANS_P01_P10: Readonly<Record<Exclude<ParticipantId, 'TEST'>, readonly OfficialSlot[]>> =
  Object.freeze({
    P01: [
      ['H-ET2', 'MH-H2'],
      ['M-ET3', 'MH-M3'],
      ['L-ET0', 'MH-L1'],
      ['M-ET0', 'MH-M1'],
      ['M-ET2', 'MH-M2'],
      ['H-ET0', 'MH-H1'],
      ['L-ET3', 'MH-L3'],
      ['H-ET3', 'MH-H3'],
      ['L-ET2', 'MH-L2'],
    ],
    P02: [
      ['H-ET0', 'MH-H2'],
      ['L-ET3', 'MH-L1'],
      ['H-ET3', 'MH-H1'],
      ['L-ET2', 'MH-L3'],
      ['H-ET2', 'MH-H3'],
      ['M-ET3', 'MH-M3'],
      ['L-ET0', 'MH-L2'],
      ['M-ET0', 'MH-M1'],
      ['M-ET2', 'MH-M2'],
    ],
    P03: [
      ['H-ET3', 'MH-H2'],
      ['L-ET2', 'MH-L1'],
      ['H-ET2', 'MH-H1'],
      ['M-ET3', 'MH-M3'],
      ['L-ET0', 'MH-L3'],
      ['M-ET0', 'MH-M1'],
      ['M-ET2', 'MH-M2'],
      ['H-ET0', 'MH-H3'],
      ['L-ET3', 'MH-L2'],
    ],
    P04: [
      ['M-ET0', 'MH-M2'],
      ['M-ET2', 'MH-M3'],
      ['H-ET0', 'MH-H1'],
      ['L-ET3', 'MH-L1'],
      ['H-ET3', 'MH-H3'],
      ['L-ET2', 'MH-L3'],
      ['H-ET2', 'MH-H2'],
      ['M-ET3', 'MH-M1'],
      ['L-ET0', 'MH-L2'],
    ],
    P05: [
      ['M-ET3', 'MH-M1'],
      ['L-ET0', 'MH-L3'],
      ['M-ET0', 'MH-M2'],
      ['M-ET2', 'MH-M3'],
      ['H-ET0', 'MH-H2'],
      ['L-ET3', 'MH-L2'],
      ['H-ET3', 'MH-H1'],
      ['L-ET2', 'MH-L1'],
      ['H-ET2', 'MH-H3'],
    ],
    P06: [
      ['L-ET0', 'MH-L1'],
      ['M-ET0', 'MH-M2'],
      ['M-ET2', 'MH-M3'],
      ['H-ET0', 'MH-H3'],
      ['L-ET3', 'MH-L3'],
      ['H-ET3', 'MH-H2'],
      ['L-ET2', 'MH-L2'],
      ['H-ET2', 'MH-H1'],
      ['M-ET3', 'MH-M1'],
    ],
    P07: [
      ['L-ET2', 'MH-L1'],
      ['H-ET2', 'MH-H2'],
      ['M-ET3', 'MH-M2'],
      ['L-ET0', 'MH-L3'],
      ['M-ET0', 'MH-M3'],
      ['M-ET2', 'MH-M1'],
      ['H-ET0', 'MH-H1'],
      ['L-ET3', 'MH-L2'],
      ['H-ET3', 'MH-H3'],
    ],
    P08: [
      ['M-ET2', 'MH-M1'],
      ['H-ET0', 'MH-H2'],
      ['L-ET3', 'MH-L3'],
      ['H-ET3', 'MH-H1'],
      ['L-ET2', 'MH-L2'],
      ['H-ET2', 'MH-H3'],
      ['M-ET3', 'MH-M2'],
      ['L-ET0', 'MH-L1'],
      ['M-ET0', 'MH-M3'],
    ],
    P09: [
      ['L-ET3', 'MH-L1'],
      ['H-ET3', 'MH-H2'],
      ['L-ET2', 'MH-L3'],
      ['H-ET2', 'MH-H1'],
      ['M-ET3', 'MH-M2'],
      ['L-ET0', 'MH-L2'],
      ['M-ET0', 'MH-M3'],
      ['M-ET2', 'MH-M1'],
      ['H-ET0', 'MH-H3'],
    ],
    P10: [
      ['L-ET2', 'MH-L2'],
      ['H-ET3', 'MH-H1'],
      ['L-ET3', 'MH-L3'],
      ['H-ET0', 'MH-H2'],
      ['M-ET2', 'MH-M1'],
      ['M-ET0', 'MH-M3'],
      ['L-ET0', 'MH-L1'],
      ['M-ET3', 'MH-M2'],
      ['H-ET2', 'MH-H3'],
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

export function buildMhPlanForParticipant(
  participantId: ParticipantId,
  exhibitGroupOverride?: ExhibitGroup,
): { exhibit_group: ExhibitGroup; plan: PlannedTrial[] } {
  const meta = PARTICIPANT_SCHEDULE_META[participantId];
  const exhibitGroup: ExhibitGroup = exhibitGroupOverride ?? meta.recommended_exhibit_group;
  const formalExhibits = exhibitGroup === 'Y' ? EXHIBITS_GROUP_Y : EXHIBITS_GROUP_X;
  const slots = participantId === 'TEST' ? OFFICIAL_MH_PLANS_P01_P10.P01 : OFFICIAL_MH_PLANS_P01_P10[participantId];

  const practiceDir = directionMeta(meta.practice_direction);
  const practiceTrial: PlannedTrial = {
    trial_index: 0,
    is_practice: true,
    task_code: 'MH00',
    exhibit_id: PRACTICE_EXHIBIT_MH.id,
    exhibit_group: 'PRAC',
    ...practiceDir,
    condition_code: 'PRAC-ET0',
    value_tier: 'practice',
    value_label: '练习',
    strategy: 'ET0',
    strategy_label: '即时介入（练习）',
    stimulus_id: 'MH-P0',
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
      task_code: `MH0${idx + 1}`,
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

/* ---------- 单试次评价问卷与 NASA-TLX（严格与 SH/SL/ML 保持 100% 口径一致） ---------- */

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
      description: '通知到达后，眼镜在你边走边保持展品特征与 6 位编号记忆的过程中立即进行了显示。',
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
  question: '综合考虑这条通知的内容和你当时正在进行的展馆调研行走活动，你对本次通知处理方式的可接受程度如何？',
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
    question: '完成刚才这组展馆调研寻访任务需要多大程度的脑力活动？例如记忆 6 位编号、观察、核对和判断等。',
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
        OFFICIAL_MH_PLANS_P01_P10,
        MH_STIMULI,
        ALL_EXHIBITS,
      }),
    )
    .digest('hex')
    .slice(0, 16);
}

function hasThreeDigitRun(code: string): boolean {
  for (let i = 0; i <= code.length - 3; i += 1) {
    const a = Number(code[i]);
    const b = Number(code[i + 1]);
    const c = Number(code[i + 2]);
    if ((b === a + 1 && c === b + 1) || (b === a - 1 && c === b - 1)) return true;
  }
  return false;
}

function findSingleAdjacentSwapIndex(a: string, b: string): number {
  if (a.length !== b.length) return -1;
  const diffs: number[] = [];
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) diffs.push(i);
  }
  if (diffs.length !== 2 || diffs[1] !== diffs[0] + 1) return -1;
  const i = diffs[0];
  return a[i] === b[i + 1] && a[i + 1] === b[i] ? i : -1;
}

function maxSideStreak(sides: readonly SideCode[]): number {
  let best = 0;
  let cur = 0;
  let prev: SideCode | null = null;
  for (const s of sides) {
    cur = s === prev ? cur + 1 : 1;
    prev = s;
    if (cur > best) best = cur;
  }
  return best;
}

/** 校验 MH 双重平衡、全邻位互换 6 位防组块编码与展品非交替正交不变量 */
export function validateMhContent(): string[] {
  const errors: string[] = [];

  if (MH_STIMULI.length !== 10) errors.push(`通知刺激总数应为 10，实际 ${MH_STIMULI.length}`);
  if (EXHIBITS_GROUP_X.length !== 9) errors.push(`画组 X 数量应为 9，实际 ${EXHIBITS_GROUP_X.length}`);
  if (EXHIBITS_GROUP_Y.length !== 9) errors.push(`画组 Y 数量应为 9，实际 ${EXHIBITS_GROUP_Y.length}`);

  // 1) 校验全部 10 组 6 位编号防组块 + 严格相邻两位互换规则
  const formalSwapCounts = [0, 0, 0, 0, 0];
  for (const slot of [
    { label: 'MH00', correct: PRACTICE_EXHIBIT_MH.correct_number, dist: PRACTICE_EXHIBIT_MH.distractor_number, formal: false },
    ...FORMAL_MH_NUMBER_SLOTS.map((s, i) => ({
      label: `MH0${i + 1}`,
      correct: s.correct_number,
      dist: s.distractor_number,
      formal: true,
    })),
  ]) {
    if (!/^[1-9]{6}$/.test(slot.correct) || new Set(slot.correct).size !== 6) {
      errors.push(`${slot.label} 正确编号 ${slot.correct} 不满足 6 位非零互异规则`);
    }
    if (!/^[1-9]{6}$/.test(slot.dist) || new Set(slot.dist).size !== 6 || slot.dist === slot.correct) {
      errors.push(`${slot.label} 干扰编号 ${slot.dist} 不满足 6 位非零互异规则`);
    }
    if (hasThreeDigitRun(slot.correct)) {
      errors.push(`${slot.label} 正确编号 ${slot.correct} 含 3 位连续顺号`);
    }
    const swapIdx = findSingleAdjacentSwapIndex(slot.correct, slot.dist);
    if (swapIdx < 0) {
      errors.push(`${slot.label} 干扰编号 ${slot.dist} 不是相邻两位互换`);
    } else if (slot.formal) {
      formalSwapCounts[swapIdx] += 1;
    }
  }
  if (formalSwapCounts.some((c) => c < 1 || c > 2)) {
    errors.push(`正式 9 轮邻位互换槽位分布不均：${JSON.stringify(formalSwapCounts)}`);
  }

  // 1b) 校验正式 9 轮左右侧连出 <= 2 且四格严格正交（LL=2, LR=2, RL=3, RR=2）
  const pSides = FORMAL_MH_NUMBER_SLOTS.map((s) => s.painting_correct_side);
  const nSides = FORMAL_MH_NUMBER_SLOTS.map((s) => s.number_correct_side);
  if (maxSideStreak(pSides) > 2) errors.push('正式画作正确侧连续超过 2 次');
  if (maxSideStreak(nSides) > 2) errors.push('正式编号正确侧连续超过 2 次');
  const quad = { ll: 0, lr: 0, rl: 0, rr: 0 };
  for (const s of FORMAL_MH_NUMBER_SLOTS) {
    const k = `${s.painting_correct_side[0]}${s.number_correct_side[0]}` as keyof typeof quad;
    quad[k] += 1;
  }
  if (quad.ll !== 2 || quad.lr !== 2 || quad.rl !== 3 || quad.rr !== 2) {
    errors.push(`正式画作/编号左右侧未满足正交分布（期望 2/2/3/2，实际 ${JSON.stringify(quad)}）`);
  }

  // 2) 校验每位被试 9 条件无重复 + 9 刺激无重复 + 价值等级一致
  const p1to9: Exclude<ParticipantId, 'TEST' | 'P10'>[] = ['P01', 'P02', 'P03', 'P04', 'P05', 'P06', 'P07', 'P08', 'P09'];
  for (const pid of [...p1to9, 'P10' as const]) {
    const slots = OFFICIAL_MH_PLANS_P01_P10[pid];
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

  // 3) 校验 P01–P09 9×9 拉丁方
  for (let col = 0; col < 9; col += 1) {
    const colConds = new Set(p1to9.map((pid) => OFFICIAL_MH_PLANS_P01_P10[pid][col][0]));
    if (colConds.size !== 9) errors.push(`P01–P09 试次 ${col + 1} 列条件未构成 9×9 拉丁方`);
  }

  // 4) 校验 P01–P09 同价值 3×3 通知轮换
  const stimStratCount = new Map<string, Record<StrategyCode, number>>();
  for (const s of MH_STIMULI.filter((x) => x.value_tier !== 'practice')) {
    stimStratCount.set(s.id, { ET0: 0, ET2: 0, ET3: 0 });
  }
  for (const pid of p1to9) {
    for (const [condCode, stimId] of OFFICIAL_MH_PLANS_P01_P10[pid]) {
      const cond = CONDITION_BY_CODE.get(condCode)!;
      stimStratCount.get(stimId)![cond.strategy] += 1;
    }
  }
  for (const [stimId, counts] of stimStratCount.entries()) {
    if (counts.ET0 !== 3 || counts.ET2 !== 3 || counts.ET3 !== 3) {
      errors.push(`通知 ${stimId} 在 P01–P09 中 ET0/ET2/ET3 次数不均衡：${JSON.stringify(counts)}`);
    }
  }

  // 5) 校验练习方向与试次 1 方向相反
  for (const pid of ALLOWED_PARTICIPANTS) {
    const meta = PARTICIPANT_SCHEDULE_META[pid];
    if (meta.practice_direction === meta.trial1_direction) {
      errors.push(`${pid} 练习方向与试次 1 方向相同`);
    }
  }

  return errors;
}
