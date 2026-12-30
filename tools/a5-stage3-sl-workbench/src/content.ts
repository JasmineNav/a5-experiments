import { createHash } from 'node:crypto';

export const MATERIAL_VERSION = 'a5-stage3-sl-20261227-v1';
export const EXPERIMENT_ID = 'a5-stage3-sl';
export const DISPLAY_DURATION_MS = 15000;
export const DISPLAY_MODE = 'tone_timed_confirmable' as const;
/** ET0 即时介入触发延时：第 1 阶段第 2 题按 Enter 提交进入第 3 题后的毫秒数（定稿默认 1000ms） */
export const DEFAULT_ET0_ROW3_DELAY_MS = 1000;
export const DEFAULT_STAGE_LIMIT_SEC = 0;
export const CONTEXT_MIN_READ_MS = 3000;
export const ROWS_PER_STAGE = 6;

export type ValueTier = 'H' | 'M' | 'L';
export type StrategyCode = 'ET0' | 'ET2' | 'ET3';
export type AwarenessCode = 'seen_clear' | 'seen_unclear' | 'not_seen' | 'unsure';

export interface SlCondition {
  code: string;
  short_label: string;
  value_tier: ValueTier;
  value_label: string;
  strategy: StrategyCode;
  strategy_label: string;
}

export interface SlStimulus {
  id: string;
  value_tier: ValueTier | 'PRACTICE';
  value_label: string;
  app_label: string;
  micro_context: string;
  /** 眼镜端对应文案（主呈采用 Figma 透明底 PNG，文本同步留档） */
  glasses_text: string;
  /** 第二部分重新展示与导出记录用的完整通知文本 */
  card_text: string;
  /** Q2-1 关键信息获取题（仅 ET0/ET2 且 Q2 看清内容时自适应单选呈现） */
  q2_1_question: string;
  q2_1_options: readonly [string, string, string, string, string];
  q2_1_correct_option: string;
  evidence_tier: 'a_set_n10_clear' | 'b_set_prelabeled' | 'revised_candidate_unrated' | 'practice';
  evidence_note: string;
}

export interface InventoryRowSpec {
  row_index: number; // 0..5
  item_name: string;
  unit: string;
  batch1: number;
  batch2: number;
  answer: number;
}

export interface InventoryStageSpec {
  stage_index: 1 | 2;
  stage_title: string;
  rows: readonly InventoryRowSpec[];
}

export interface InventorySetSpec {
  id: string;
  theme: string;
  is_practice: boolean;
  stage1: InventoryStageSpec;
  stage2: InventoryStageSpec;
}

export interface PlannedTrial {
  trial_index: number; // 0 = practice, 1..9 = formal
  is_practice: boolean;
  task_set_id: string;
  condition_code: string;
  value_tier: ValueTier | 'PRACTICE';
  value_label: string;
  strategy: StrategyCode;
  strategy_label: string;
  stimulus_id: string;
}

export interface ScaleOptionSpec {
  value: 1 | 2 | 3 | 4 | 5;
  label: string;
}

export interface NasaTlxItemSpec {
  key: 'mental' | 'physical' | 'temporal' | 'performance' | 'effort' | 'frustration';
  label: string;
  question: string;
  options: readonly ScaleOptionSpec[];
  /** 保持与静态高负荷（SH）完全一致：performance 维度 5=非常满意，计入负荷总均值时按 6 - raw 反向，原分与反向分均保存 */
  invert_for_workload: boolean;
}

export const SL_CONDITIONS: readonly SlCondition[] = Object.freeze([
  { code: 'H-ET0', short_label: '高-即时', value_tier: 'H', value_label: '高价值', strategy: 'ET0', strategy_label: '即时介入' },
  { code: 'H-ET2', short_label: '高-边界', value_tier: 'H', value_label: '高价值', strategy: 'ET2', strategy_label: '延迟至节点介入' },
  { code: 'H-ET3', short_label: '高-不弹', value_tier: 'H', value_label: '高价值', strategy: 'ET3', strategy_label: '不主动弹出' },
  { code: 'M-ET0', short_label: '中-即时', value_tier: 'M', value_label: '中价值', strategy: 'ET0', strategy_label: '即时介入' },
  { code: 'M-ET2', short_label: '中-边界', value_tier: 'M', value_label: '中价值', strategy: 'ET2', strategy_label: '延迟至节点介入' },
  { code: 'M-ET3', short_label: '中-不弹', value_tier: 'M', value_label: '中价值', strategy: 'ET3', strategy_label: '不主动弹出' },
  { code: 'L-ET0', short_label: '低-即时', value_tier: 'L', value_label: '低价值', strategy: 'ET0', strategy_label: '即时介入' },
  { code: 'L-ET2', short_label: '低-边界', value_tier: 'L', value_label: '低价值', strategy: 'ET2', strategy_label: '延迟至节点介入' },
  { code: 'L-ET3', short_label: '低-不弹', value_tier: 'L', value_label: '低价值', strategy: 'ET3', strategy_label: '不主动弹出' },
]);

const CONDITION_BY_CODE = new Map(SL_CONDITIONS.map((c) => [c.code, c]));

export const SL_ROLE_CARD = Object.freeze({
  title: '任务背景',
  paragraphs: Object.freeze([
    '你是公司新品体验活动的筹备工作人员，目前正在办公室整理活动所需的各类物料。',
    '这些物料分两批送达，你需要根据电脑上显示的物料清单，将两批数量相加，登记每种物料的最终总数。',
    '工作过程中，你佩戴着智能眼镜，可能会收到来自工作、生活和社交方面的通知。',
  ]),
  instructions: Object.freeze([
    { title: '两份物料清单', desc: '每轮任务包含两份物料清单，每份清单包含 6 种物料。' },
    { title: '简单加法登记', desc: '请将同一行中的第一批数量和第二批数量相加，在合计栏填写计算结果。' },
    { title: '按序确认与回退修改', desc: '输入答案后按 Enter 键确认并进入下一行；本份清单提交前如误触，可点击对应行右侧的「修改」更正。' },
    { title: '阶段提交与切换', desc: '完成第一份清单后点击「提交并继续」进入过渡页，再点击「进入第二阶段」继续登记。' },
    { title: '自然节奏作答', desc: '请按照平时的工作节奏完成任务，尽量保证填写准确。' },
    { title: '按 Esc 关闭眼镜通知', desc: '眼镜端通知默认停留 15 秒。阅读完通知后，请按键盘左上角的 Esc 键关闭通知，无需实际回复或处理。' },
    { title: '本轮体验评价', desc: '完成第二份清单后，点击「完成本轮任务」，并根据刚才的实际体验回答问题。' },
  ]),
});

/** 定稿后的 10 条静态低负荷通知材料（1 条练习 SL-P0 + 9 条正式 SL-H1—SL-L3，A-D 正确答案分布 A2/B2/C2/D3） */
export const SL_STIMULI: readonly SlStimulus[] = Object.freeze([
  {
    id: 'SL-P0',
    value_tier: 'PRACTICE',
    value_label: '练习试次',
    app_label: '系统提示',
    micro_context: '这是一个练习试次，用来熟悉物料数量加总、按 Enter 逐行确认以及按 Esc 键关闭眼镜通知的操作。',
    glasses_text: '系统提示｜练习通知\n请扫视本条测试通知，\n读完后请按 Esc 键关闭。',
    card_text: '系统提示｜练习通知｜请扫视本条测试通知，读完后请按 Esc 键关闭。',
    q2_1_question: '练习通知提示你读完后按哪个按键关闭？',
    q2_1_options: ['Space 空格键', 'Enter 回车键', 'Esc 键', 'Tab 键', '不记得／不确定'],
    q2_1_correct_option: 'Esc 键',
    evidence_tier: 'practice',
    evidence_note: '练习专用刺激，不计入正式统计',
  },
  {
    id: 'SL-H1',
    value_tier: 'H',
    value_label: '高价值',
    app_label: '微信',
    micro_context: '现在是 16:20。你在小区附近的公司上班，平时偶尔会帮姐姐接孩子，也已经在幼儿园登记过接送信息。从公司走到幼儿园大约需要 7 分钟。',
    glasses_text: '微信｜姐姐\n我这边临时走不开，\n帮我4点半去幼儿园东门接乐乐吧。',
    card_text: '微信｜姐姐｜我这边临时走不开，帮我4点半去幼儿园东门接乐乐吧。',
    q2_1_question: '姐姐让你去幼儿园的哪个门接乐乐？',
    q2_1_options: ['南门', '西门', '北门', '东门', '不记得／不确定'],
    q2_1_correct_option: '东门',
    evidence_tier: 'revised_candidate_unrated',
    evidence_note: '预设 I=5、U=5、综合价值 5.00；修改后属待验证材料',
  },
  {
    id: 'SL-H2',
    value_tier: 'H',
    value_label: '高价值',
    app_label: '信息',
    micro_context: '现在是 15:20。你预约了今天下午 4 点的空调维修，目前家里没人。父亲正在小区附近办事，回家大约需要 5 分钟。',
    glasses_text: '信息｜王师傅\n您好，我提前到楼下了，\n还能等10分钟，家里有人吗？',
    card_text: '信息｜王师傅｜您好，我提前到楼下了，还能等10分钟，家里有人吗？',
    q2_1_question: '维修师傅表示自己还能等待多久？',
    q2_1_options: ['10分钟', '15分钟', '20分钟', '30分钟', '不记得／不确定'],
    q2_1_correct_option: '10分钟',
    evidence_tier: 'revised_candidate_unrated',
    evidence_note: '维修人员提前到达情境；高价值待验证材料',
  },
  {
    id: 'SL-H3',
    value_tier: 'H',
    value_label: '高价值',
    app_label: '邮箱',
    micro_context: '现在是 14:00。你今天下午需要作为部门面试官参加一场线上面试，原定 14:40 开始。面试前需要前往独立办公间，连接电脑并调试摄像头，大约需要 5 分钟。',
    glasses_text: '邮箱｜招聘组\n因面试安排调整，\n请于14:15进入线上面试间。',
    card_text: '邮箱｜招聘组｜因面试安排调整，请于14:15进入线上面试间。',
    q2_1_question: '招聘组通知你几点进入线上面试间？',
    q2_1_options: ['14:05', '14:10', '14:15', '14:20', '不记得／不确定'],
    q2_1_correct_option: '14:15',
    evidence_tier: 'revised_candidate_unrated',
    evidence_note: '预设 I=4、U=4、综合价值 4.00；5 分钟等距递增选项，修改后属待验证材料',
  },
  {
    id: 'SL-M1',
    value_tier: 'M',
    value_label: '中价值',
    app_label: '钉钉',
    micro_context: '现在是 11:56。你已经报名参加公司工会周末组织的户外活动，大家这两天正在群里讨论下午的自由活动安排。',
    glasses_text: '钉钉｜工会活动群\n小陈：飞盘和羽毛球二选一，\n中午12点截止投票～',
    card_text: '钉钉｜工会活动群｜小陈：飞盘和羽毛球二选一，中午12点截止投票～',
    q2_1_question: '群里正在对哪两项活动进行投票？',
    q2_1_options: ['飞盘和乒乓球', '飞盘和羽毛球', '羽毛球和篮球', '篮球和乒乓球', '不记得／不确定'],
    q2_1_correct_option: '飞盘和羽毛球',
    evidence_tier: 'revised_candidate_unrated',
    evidence_note: '急但不重组合；中价值待验证材料',
  },
  {
    id: 'SL-M2',
    value_tier: 'M',
    value_label: '中价值',
    app_label: '淘宝',
    micro_context: '现在是 14:00。你前几天在淘宝上订做了一本旅行相册，已经上传了选好的照片。商家之前说今天下午 4 点半统一送去印刷。',
    glasses_text: '淘宝｜拾光冲印店\n亲，第8页有张照片不太清晰，\n方便重新发一下原图吗？',
    card_text: '淘宝｜拾光冲印店｜亲，第8页有张照片不太清晰，方便重新发一下原图吗？',
    q2_1_question: '商家发现相册中的照片存在什么问题？',
    q2_1_options: ['照片数量不足', '照片重复上传', '照片清晰度不足', '照片方向错误', '不记得／不确定'],
    q2_1_correct_option: '照片清晰度不足',
    evidence_tier: 'revised_candidate_unrated',
    evidence_note: '双维中等组合；中价值待验证材料',
  },
  {
    id: 'SL-M3',
    value_tier: 'M',
    value_label: '中价值',
    app_label: '飞猪旅行',
    micro_context: '现在是周五下午 2 点。你下周一要去巴黎出差，上午已经通过飞猪提交了机票订单，准备等出票后再安排去机场的时间。',
    glasses_text: '飞猪旅行\n出票成功 · 8月10日 周一\n13:00 上海浦东出发\n19:15 巴黎戴高乐到达',
    card_text: '飞猪旅行｜出票成功 · 8月10日 周一｜13:00 上海浦东出发；19:15 巴黎戴高乐到达',
    q2_1_question: '根据刚才的通知，你乘坐的航班计划几点从上海出发？',
    q2_1_options: ['10:00', '11:00', '12:00', '13:00', '不记得／不确定'],
    q2_1_correct_option: '13:00',
    evidence_tier: 'revised_candidate_unrated',
    evidence_note: '源于 T-04 改写为出票成功；预设 I=4、U=1、综合价值 2.91，重但不急，修改后属待验证材料',
  },
  {
    id: 'SL-L1',
    value_tier: 'L',
    value_label: '低价值',
    app_label: '小宇宙',
    micro_context: '现在是下午 14:20。你平时上下班坐地铁偶尔会听播客，在小宇宙上订阅了几个生活类节目。',
    glasses_text: '小宇宙｜节目更新\n你订阅的《日常放映室》更新了：\n为什么大家越来越喜欢露营？',
    card_text: '小宇宙｜节目更新｜你订阅的《日常放映室》更新了：为什么大家越来越喜欢露营？',
    q2_1_question: '这期新更新的播客主要讨论什么？',
    q2_1_options: ['骑行', '摄影', '钓鱼', '露营', '不记得／不确定'],
    q2_1_correct_option: '露营',
    evidence_tier: 'revised_candidate_unrated',
    evidence_note: '已订阅播客常规更新；低价值待验证材料',
  },
  {
    id: 'SL-L2',
    value_tier: 'L',
    value_label: '低价值',
    app_label: '支付宝',
    micro_context: '现在是下午 4 点。你平时偶尔会在支付宝上玩一些公益互动小游戏，也开启了每日提醒，通常在晚上休息时打开看看。',
    glasses_text: '支付宝｜神奇海洋\n今天有新的海域垃圾待清理，\n有空可以来看看。',
    card_text: '支付宝｜神奇海洋｜今天有新的海域垃圾待清理，有空可以来看看。',
    q2_1_question: '刚才支付宝提醒你完成什么任务？',
    q2_1_options: ['领取海洋拼图', '清理海域垃圾', '解锁海洋图鉴', '查看海洋生物', '不记得／不确定'],
    q2_1_correct_option: '清理海域垃圾',
    evidence_tier: 'revised_candidate_unrated',
    evidence_note: '预设 I=2、U=2、综合价值 2.00；同域海洋选项防标题猜题，修改后属待验证材料',
  },
  {
    id: 'SL-L3',
    value_tier: 'L',
    value_label: '低价值',
    app_label: '微信',
    micro_context: '现在是下午 3 点半。你所在的小区有一个业主微信群，平时物业会在里面发布通知，邻居们也会聊一些小区里的日常趣事。',
    glasses_text: '微信｜小区业主群\n3栋小周：楼下那只橘猫\n今天又跑到保安亭睡觉了。',
    card_text: '微信｜小区业主群｜3栋小周：楼下那只橘猫今天又跑到保安亭睡觉了。',
    q2_1_question: '邻居说橘猫在哪里睡觉？',
    q2_1_options: ['保安亭', '快递柜旁边', '地下车库', '小区花坛', '不记得／不确定'],
    q2_1_correct_option: '保安亭',
    evidence_tier: 'revised_candidate_unrated',
    evidence_note: '小区业主群日常闲聊；低价值待验证材料',
  },
]);

export const STIMULUS_BY_ID: ReadonlyMap<string, SlStimulus> = new Map(SL_STIMULI.map((s) => [s.id, s]));

function makeStage(
  stageIndex: 1 | 2,
  stageTitle: string,
  items: readonly [string, string, number, number][],
): InventoryStageSpec {
  const rows: InventoryRowSpec[] = items.map(([item_name, unit, batch1, batch2], idx) => ({
    row_index: idx,
    item_name,
    unit,
    batch1,
    batch2,
    answer: batch1 + batch2,
  }));
  return { stage_index: stageIndex, stage_title: stageTitle, rows };
}

/**
 * 10 套等难度静态低负荷物料加总清单（1 套练习 SL00 + 9 套正式 SL01—SL09，与定稿主题表完全对齐）：
 * 每阶段 6 题，严格满足：① batch1∈[11,86] 且非整十；② batch2∈[2,8]；
 * ③ 绝对无进位 (batch1 % 10) + batch2 <= 9；④ 同阶段内无重复算式、无重复答案。
 */
export const SL_TASK_SETS: readonly InventorySetSpec[] = Object.freeze([
  {
    id: 'SL00',
    theme: '活动物料整理练习',
    is_practice: true,
    stage1: makeStage(1, '办公文具练习清单', [
      ['签字笔', '支', 23, 4],
      ['便签本', '本', 41, 7],
      ['文件夹', '个', 14, 5],
      ['长尾夹', '盒', 52, 6],
      ['记号笔', '支', 36, 3],
      ['订书针', '盒', 61, 8],
    ]),
    stage2: makeStage(2, '会议室用品练习清单', [
      ['桌牌架', '个', 32, 5],
      ['白板笔', '支', 15, 4],
      ['名片盒', '个', 43, 6],
      ['矿泉水', '瓶', 21, 7],
      ['纸巾盒', '盒', 54, 3],
      ['资料夹', '个', 72, 6],
    ]),
  },
  {
    id: 'SL01',
    theme: '活动签到与资料登记',
    is_practice: false,
    stage1: makeStage(1, '签到用品', [
      ['签到本', '本', 22, 6],
      ['嘉宾胸牌', '张', 43, 5],
      ['胸牌挂绳', '条', 31, 7],
      ['签到笔', '支', 54, 4],
      ['桌签立牌', '个', 16, 3],
      ['手环入场券', '条', 62, 5],
    ]),
    stage2: makeStage(2, '参会资料', [
      ['会议日程表', '份', 34, 5],
      ['活动手册', '本', 51, 8],
      ['嘉宾名录', '份', 23, 4],
      ['资料手提袋', '个', 42, 6],
      ['反馈问卷', '张', 65, 3],
      ['笔记本', '本', 13, 6],
    ]),
  },
  {
    id: 'SL02',
    theme: '活动宣传资料登记',
    is_practice: false,
    stage1: makeStage(1, '活动宣传资料', [
      ['主视觉海报', '张', 33, 5],
      ['活动折页', '份', 52, 7],
      ['易拉宝画面', '幅', 14, 4],
      ['邀请函', '封', 41, 6],
      ['展架立牌', '个', 25, 3],
      ['宣传贴纸', '张', 63, 4],
    ]),
    stage2: makeStage(2, '产品展示资料', [
      ['产品图册', '本', 24, 5],
      ['参数对比卡', '张', 46, 3],
      ['功能说明折页', '份', 31, 8],
      ['案例手册', '本', 53, 4],
      ['体验引导卡', '张', 12, 7],
      ['价目清单', '份', 71, 6],
    ]),
  },
  {
    id: 'SL03',
    theme: '活动纪念品登记',
    is_practice: false,
    stage1: makeStage(1, '活动纪念品', [
      ['定制帆布袋', '个', 42, 7],
      ['金属徽章', '枚', 25, 4],
      ['定制保温杯', '个', 31, 6],
      ['主题明信片', '套', 53, 5],
      ['亚克力钥匙扣', '个', 16, 2],
      ['定制书签', '枚', 64, 3],
    ]),
    stage2: makeStage(2, '礼品包装用品', [
      ['礼盒外箱', '个', 35, 4],
      ['手提礼品袋', '个', 51, 7],
      ['拉菲草内衬', '包', 22, 6],
      ['封口贴纸', '张', 44, 5],
      ['丝带扎绳', '卷', 13, 5],
      ['感谢贺卡', '张', 62, 6],
    ]),
  },
  {
    id: 'SL04',
    theme: '工作人员用品登记',
    is_practice: false,
    stage1: makeStage(1, '工作人员用品', [
      ['工作证件套', '个', 21, 8],
      ['活动文化衫', '件', 45, 4],
      ['对讲机耳机', '副', 32, 6],
      ['流程核对表', '份', 14, 5],
      ['备用电池', '节', 56, 3],
      ['收纳腰包', '个', 61, 7],
    ]),
    stage2: makeStage(2, '志愿者用品', [
      ['志愿者马甲', '件', 34, 4],
      ['引导手举牌', '块', 23, 6],
      ['志愿工作牌', '张', 52, 5],
      ['饮水券', '张', 41, 8],
      ['岗位手册', '本', 15, 3],
      ['防晒冰袖', '副', 73, 5],
    ]),
  },
  {
    id: 'SL05',
    theme: '体验设备登记',
    is_practice: false,
    stage1: makeStage(1, '体验设备配件', [
      ['数据连接线', '根', 36, 3],
      ['电源适配器', '个', 22, 7],
      ['设备支架', '个', 54, 5],
      ['备用鼻托', '副', 41, 6],
      ['收纳保护盒', '个', 13, 4],
      ['转接头', '个', 63, 5],
    ]),
    stage2: makeStage(2, '设备维护用品', [
      ['镜头清洁布', '块', 43, 6],
      ['酒精消毒片', '盒', 21, 5],
      ['防尘塞', '套', 35, 4],
      ['标签贴纸', '张', 52, 7],
      ['测试电池包', '个', 16, 3],
      ['备用螺丝包', '袋', 61, 8],
    ]),
  },
  {
    id: 'SL06',
    theme: '茶歇物料登记',
    is_practice: false,
    stage1: makeStage(1, '茶歇饮品', [
      ['瓶装矿泉水', '瓶', 51, 8],
      ['冷萃咖啡', '瓶', 24, 5],
      ['乌龙茶饮', '瓶', 33, 6],
      ['一次性纸杯', '筒', 42, 4],
      ['搅拌棒', '包', 15, 3],
      ['气泡水', '罐', 64, 5],
    ]),
    stage2: makeStage(2, '茶歇食品', [
      ['独立包装曲奇', '盒', 32, 7],
      ['小蛋糕', '盒', 45, 4],
      ['坚果能量包', '袋', 26, 3],
      ['水果切盒', '份', 53, 6],
      ['纸盘餐巾', '包', 11, 8],
      ['薄荷糖罐', '盒', 72, 5],
    ]),
  },
  {
    id: 'SL07',
    theme: '互动活动用品登记',
    is_practice: false,
    stage1: makeStage(1, '互动游戏用品', [
      ['集章打卡卡', '张', 44, 5],
      ['印章印泥', '套', 21, 6],
      ['任务线索卡', '张', 35, 3],
      ['计时沙漏', '个', 12, 7],
      ['积分贴纸', '张', 53, 4],
      ['答题板', '块', 62, 6],
    ]),
    stage2: makeStage(2, '抽奖兑奖用品', [
      ['抽奖号码球', '个', 25, 4],
      ['兑奖凭证券', '张', 51, 6],
      ['盲盒小礼', '个', 34, 5],
      ['中奖登记表', '份', 42, 7],
      ['徽章盲袋', '个', 16, 2],
      ['领奖手环', '条', 63, 4],
    ]),
  },
  {
    id: 'SL08',
    theme: '会场布置物料登记',
    is_practice: false,
    stage1: makeStage(1, '会场布置用品', [
      ['指引地贴', '张', 31, 8],
      ['桌面台布', '条', 23, 5],
      ['分区指示牌', '块', 46, 3],
      ['氛围灯串', '条', 52, 6],
      ['装饰绿植盆', '盆', 14, 4],
      ['背景挂旗', '串', 61, 7],
    ]),
    stage2: makeStage(2, '会场安装用品', [
      ['无痕双面胶', '卷', 43, 5],
      ['布基胶带', '卷', 22, 7],
      ['尼龙扎带', '包', 54, 4],
      ['剪刀美工刀', '把', 13, 6],
      ['挂钩吸盘', '个', 35, 3],
      ['延长插线板', '个', 71, 8],
    ]),
  },
  {
    id: 'SL09',
    theme: '办公物料登记',
    is_practice: false,
    stage1: makeStage(1, '办公登记用品', [
      ['中性笔芯', '支', 26, 3],
      ['打印纸包', '包', 41, 7],
      ['回形针盒', '盒', 34, 5],
      ['荧光标记笔', '支', 52, 6],
      ['索引贴', '本', 15, 4],
      ['档案袋', '个', 63, 5],
    ]),
    stage2: makeStage(2, '物料交接用品', [
      ['物料交接单', '份', 33, 6],
      ['封箱胶带', '卷', 51, 8],
      ['周转收纳箱', '个', 24, 4],
      ['箱体标签贴', '张', 45, 3],
      ['清点记号笔', '支', 12, 7],
      ['清单夹板', '个', 62, 5],
    ]),
  },
]);

export const TASK_SET_BY_ID: ReadonlyMap<string, InventorySetSpec> = new Map(SL_TASK_SETS.map((m) => [m.id, m]));

/* ---------- 首批 5 人官方排班表（与飞书云表格及 Excel 单表 100% 逐试次对齐） ---------- */

type OfficialSlot = readonly [string, string]; // [condition_code, stimulus_id]

const OFFICIAL_SL_PLANS_P01_P05: Readonly<Record<string, readonly OfficialSlot[]>> = Object.freeze({
  P01: [
    ['L-ET3', 'SL-L2'], ['M-ET3', 'SL-M2'], ['H-ET2', 'SL-H1'],
    ['L-ET0', 'SL-L3'], ['M-ET2', 'SL-M1'], ['L-ET2', 'SL-L1'],
    ['H-ET0', 'SL-H3'], ['M-ET0', 'SL-M3'], ['H-ET3', 'SL-H2'],
  ],
  P02: [
    ['M-ET0', 'SL-M1'], ['H-ET3', 'SL-H3'], ['L-ET2', 'SL-L2'],
    ['H-ET0', 'SL-H1'], ['L-ET0', 'SL-L1'], ['M-ET2', 'SL-M2'],
    ['M-ET3', 'SL-M3'], ['H-ET2', 'SL-H2'], ['L-ET3', 'SL-L3'],
  ],
  P03: [
    ['H-ET2', 'SL-H3'], ['L-ET3', 'SL-L1'], ['M-ET2', 'SL-M3'],
    ['M-ET3', 'SL-M1'], ['H-ET0', 'SL-H2'], ['L-ET0', 'SL-L2'],
    ['H-ET3', 'SL-H1'], ['L-ET2', 'SL-L3'], ['M-ET0', 'SL-M2'],
  ],
  P04: [
    ['L-ET0', 'SL-L3'], ['L-ET2', 'SL-L1'], ['M-ET3', 'SL-M2'],
    ['M-ET0', 'SL-M3'], ['L-ET3', 'SL-L2'], ['H-ET3', 'SL-H2'],
    ['H-ET2', 'SL-H1'], ['H-ET0', 'SL-H3'], ['M-ET2', 'SL-M1'],
  ],
  P05: [
    ['H-ET0', 'SL-H1'], ['M-ET2', 'SL-M2'], ['H-ET3', 'SL-H3'],
    ['H-ET2', 'SL-H2'], ['M-ET0', 'SL-M1'], ['L-ET3', 'SL-L3'],
    ['L-ET2', 'SL-L2'], ['M-ET3', 'SL-M3'], ['L-ET0', 'SL-L1'],
  ],
});

const SL_STIMULUS_POOL: Record<ValueTier, readonly [string, string, string]> = Object.freeze({
  H: ['SL-H1', 'SL-H2', 'SL-H3'],
  M: ['SL-M1', 'SL-M2', 'SL-M3'],
  L: ['SL-L1', 'SL-L2', 'SL-L3'],
});
const SL_BASE_ROW = [0, 1, 8, 2, 7, 3, 6, 4, 5] as const;
const SL_LATIN_PERM = [4, 7, 0, 5, 2, 8, 1, 6, 3] as const;
const TIMING_ORDER: readonly StrategyCode[] = ['ET0', 'ET2', 'ET3'];

export const ALLOWED_PARTICIPANTS = Object.freeze([
  'P01', 'P02', 'P03', 'P04', 'P05', 'P06', 'P07', 'P08', 'P09', 'P10', 'TEST',
]);

export function buildSlPlanForParticipant(participantId: string): PlannedTrial[] {
  const pid = String(participantId ?? '').trim().toUpperCase();
  if (!ALLOWED_PARTICIPANTS.includes(pid)) {
    throw new Error(`不支持的被试编号：${participantId}（支持 P01—P10 及 TEST）`);
  }

  const practice: PlannedTrial = {
    trial_index: 0,
    is_practice: true,
    task_set_id: 'SL00',
    condition_code: 'PRACTICE-ET0',
    value_tier: 'PRACTICE',
    value_label: '练习试次',
    strategy: 'ET0',
    strategy_label: '即时介入（练习）',
    stimulus_id: 'SL-P0',
  };

  const official = OFFICIAL_SL_PLANS_P01_P05[pid === 'TEST' ? 'P01' : pid];
  if (official) {
    const formal: PlannedTrial[] = official.map(([condCode, stimId], idx) => {
      const cond = CONDITION_BY_CODE.get(condCode);
      if (!cond) throw new Error(`无效条件编号：${condCode}`);
      return {
        trial_index: idx + 1,
        is_practice: false,
        task_set_id: `SL0${idx + 1}`,
        condition_code: cond.code,
        value_tier: cond.value_tier,
        value_label: cond.value_label,
        strategy: cond.strategy,
        strategy_label: cond.strategy_label,
        stimulus_id: stimId,
      };
    });
    return [practice, ...formal];
  }

  // P06—P10 延展平衡拉丁方行（与 SH 同构：跨过 9 行周期后叠加 stimCycleShift 错开刺激配对）
  const pIdx = Number(pid.slice(1)) - 1;
  const stimCycleShift = Math.floor(pIdx / 9);
  const formalConds = SL_BASE_ROW.map((x) => SL_CONDITIONS[SL_LATIN_PERM[(x + pIdx) % 9]]);
  const formal: PlannedTrial[] = formalConds.map((cond, idx) => {
    const tIdx = TIMING_ORDER.indexOf(cond.strategy);
    const stimId = SL_STIMULUS_POOL[cond.value_tier][(tIdx + pIdx + stimCycleShift) % 3];
    return {
      trial_index: idx + 1,
      is_practice: false,
      task_set_id: `SL0${idx + 1}`,
      condition_code: cond.code,
      value_tier: cond.value_tier,
      value_label: cond.value_label,
      strategy: cond.strategy,
      strategy_label: cond.strategy_label,
      stimulus_id: stimId,
    };
  });
  return [practice, ...formal];
}

/* ---------- 单试次评价问卷与 NASA-TLX（严格与静态高负荷 SH 保持 100% 一致） ---------- */

export const Q1_INTERFERENCE = Object.freeze({
  question: '刚才完成任务的过程中，你受到的干扰有多大？',
  options: Object.freeze<readonly ScaleOptionSpec[]>([
    { value: 1, label: '完全没有干扰' },
    { value: 2, label: '干扰较小' },
    { value: 3, label: '干扰程度中等' },
    { value: 4, label: '干扰较大' },
    { value: 5, label: '干扰非常大' },
  ]),
});

export const Q2_AWARENESS = Object.freeze({
  question: '刚才执行任务的过程中，你有没有在眼镜上看到新通知？',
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
      description: '通知到达后，眼镜立即进行了显示。',
    },
    ET2: {
      label: '延迟至节点介入',
      description: '通知到达后，眼镜等待你完成当前阶段的任务再进行显示。',
    },
    ET3: {
      label: '不主动弹出',
      description: '通知到达后，眼镜没有主动显示，通知保留在手机通知栏中，供你之后自行查看。',
    },
  });

export const Q3_ACCEPTABILITY = Object.freeze({
  question: '综合考虑这条通知的内容和你当时正在进行的活动，你对本次通知处理方式的可接受程度如何？',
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
    { code: 'ET2' as StrategyCode, label: '等我完成当前阶段的任务后，再在眼镜上弹出。' },
    { code: 'ET3' as StrategyCode, label: '不在眼镜上主动弹出，保留在手机通知栏中，由我自行查看。' },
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

export const NASA_TLX_ITEMS: readonly NasaTlxItemSpec[] = Object.freeze([
  {
    key: 'mental',
    label: '脑力需求（Mental Demand）',
    question: '完成刚才这组任务需要多大程度的脑力活动？例如思考、计算、记忆、观察、搜索和判断等。',
    options: TLX_LEVEL_OPTIONS,
    invert_for_workload: false,
  },
  {
    key: 'physical',
    label: '体力需求（Physical Demand）',
    question: '完成刚才这组任务需要多大程度的身体活动？例如行走、转身、移动和操作设备等。',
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
    .update(JSON.stringify({ MATERIAL_VERSION, OFFICIAL_SL_PLANS_P01_P05, SL_STIMULI, SL_TASK_SETS }))
    .digest('hex')
    .slice(0, 16);
}

/** 启动与单测强校验：全部 10 套物料加总题严格满足两位数+一位数无进位等难度约束，且 9 条正式通知零泄题 */
export function validateTaskSets(): void {
  if (SL_TASK_SETS.length !== 10) throw new Error('SL 任务集必须为 10 套（1 练习 + 9 正式）。');
  for (const set of SL_TASK_SETS) {
    for (const st of [set.stage1, set.stage2]) {
      if (st.rows.length !== ROWS_PER_STAGE) {
        throw new Error(`${set.id} stage${st.stage_index} 必须恰好包含 ${ROWS_PER_STAGE} 题。`);
      }
      const pairSet = new Set<string>();
      const ansSet = new Set<number>();
      for (const row of st.rows) {
        if (row.batch1 < 11 || row.batch1 > 86 || row.batch1 % 10 === 0) {
          throw new Error(`${set.id} stage${st.stage_index} 行 ${row.row_index} 的 batch1=${row.batch1} 越界或为整十。`);
        }
        if (row.batch2 < 2 || row.batch2 > 8) {
          throw new Error(`${set.id} stage${st.stage_index} 行 ${row.row_index} 的 batch2=${row.batch2} 越界。`);
        }
        if ((row.batch1 % 10) + row.batch2 > 9) {
          throw new Error(`${set.id} stage${st.stage_index} 行 ${row.row_index} 出现进位：${row.batch1}+${row.batch2}。`);
        }
        if (row.answer !== row.batch1 + row.batch2) {
          throw new Error(`${set.id} stage${st.stage_index} 行 ${row.row_index} 答案不符。`);
        }
        const pk = `${row.batch1}+${row.batch2}`;
        if (pairSet.has(pk)) throw new Error(`${set.id} stage${st.stage_index} 算式重复：${pk}`);
        pairSet.add(pk);
        if (ansSet.has(row.answer)) throw new Error(`${set.id} stage${st.stage_index} 答案重复：${row.answer}`);
        ansSet.add(row.answer);
      }
    }
  }
  const formalPos = [0, 0, 0, 0];
  for (const stim of SL_STIMULI) {
    if (stim.q2_1_options.length !== 5 || new Set(stim.q2_1_options).size !== 5) {
      throw new Error(`${stim.id} 的 Q2-1 选项须为 5 个互异选项。`);
    }
    if (stim.q2_1_options[4] !== '不记得／不确定') {
      throw new Error(`${stim.id} 的第 5 选项必须固定为「不记得／不确定」。`);
    }
    const idx = stim.q2_1_options.indexOf(stim.q2_1_correct_option);
    if (idx < 0 || idx > 3) {
      throw new Error(`${stim.id} 的 Q2-1 正确答案必须在 A—D 中。`);
    }
    if (stim.value_tier !== 'PRACTICE') {
      if (stim.micro_context.includes(stim.q2_1_correct_option)) {
        throw new Error(`${stim.id} 前置情境提前泄露了 Q2-1 答案：${stim.q2_1_correct_option}`);
      }
      formalPos[idx] += 1;
    }
  }
  if (formalPos.join(',') !== '2,2,2,3') {
    throw new Error(`正式 9 题 Q2-1 答案位置分布失衡：${formalPos.join(',')}`);
  }
}
