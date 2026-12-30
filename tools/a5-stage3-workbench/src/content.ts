import { createHash } from 'node:crypto';

export const MATERIAL_VERSION = 'a5-stage3-sh-20261227-v3';
export const EXPERIMENT_ID = 'a5-stage3-sh';
export const DISPLAY_DURATION_MS = 15000;
export const DISPLAY_MODE = 'tone_timed_confirmable' as const;
export const DEFAULT_ET0_STEP2_DELAY_MS = 5000;
export const DEFAULT_STAGE_LIMIT_SEC = 0;
export const CONTEXT_MIN_READ_MS = 3000;

export type ValueTier = 'H' | 'M' | 'L';
export type StrategyCode = 'ET0' | 'ET2' | 'ET3';
export type AwarenessCode = 'seen_clear' | 'seen_unclear' | 'not_seen' | 'unsure';

export interface ShCondition {
  code: string;
  short_label: string;
  value_tier: ValueTier;
  value_label: string;
  strategy: StrategyCode;
  strategy_label: string;
}

export interface ShStimulus {
  id: string;
  value_tier: ValueTier | 'PRACTICE';
  value_label: string;
  app_label: string;
  micro_context: string;
  /** 发往雷鸟眼镜 show_text 的规范换行文本（每行约 12—13 全角字，3—4 行，防 device_text_does_not_fit） */
  glasses_text: string;
  /** 第二部分重新展示与导出记录用的完整通知文本 */
  card_text: string;
  /** Q2-1 关键信息获取题（仅 ET0/ET2 且 Q2 看清内容时自适应单选呈现） */
  q2_1_question: string;
  q2_1_options: readonly [string, string, string, string, string];
  q2_1_correct_option: string;
  evidence_tier: 'a_set_n10_clear' | 'a_set_n10_split' | 'b_set_prelabeled' | 'revised_candidate_unrated' | 'practice';
  evidence_note: string;
}

export interface MathStageSpec {
  stage_index: 1 | 2;
  var_names: readonly [string, string, string, string, string];
  vars: readonly [number, number, number, number, number];
  step_labels: readonly [string, string, string];
  formulas: readonly [string, string, string];
  answers: readonly [number, number, number];
}

export interface MathSetSpec {
  id: string;
  is_practice: boolean;
  stage1: MathStageSpec;
  stage2: MathStageSpec;
}

export interface PlannedTrial {
  trial_index: number; // 0 = practice, 1..9 = formal
  is_practice: boolean;
  math_set_id: string;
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
  /** performance 维度 5=非常满意（高绩效），计入负荷总均值时按 6 - raw 反向，原分与反向分均保存 */
  invert_for_workload: boolean;
}

export const SH_CONDITIONS: readonly ShCondition[] = Object.freeze([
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

/**
 * 经位置均衡优化的 9×9 拉丁方（P01—P05 取前 5 行，后续 P06—P09 取后 4 行无缝衔接）：
 * - P01—P05 内：ET0 平均序位 5.00、ET2 平均序位 4.93、ET3 平均序位 5.07；H=5.07、M=5.00、L=4.93；
 * - 每人每行精确包含全部 9 个条件各 1 次；每列 5 人互不重复；每条通知跨三种策略轮换。
 */
const SH_BASE_ROW = [0, 1, 8, 2, 7, 3, 6, 4, 5] as const;
export const SH_LATIN_PERM = [7, 2, 1, 6, 5, 3, 4, 8, 0] as const;
export const SH_LATIN_ROWS = [6, 7, 8, 2, 3, 4, 0, 1, 5] as const;

export const SH_STIMULUS_POOL: Record<ValueTier, readonly [string, string, string]> = Object.freeze({
  H: ['SH-H1', 'SH-H2', 'SH-H3'],
  M: ['SH-M1', 'SH-M2', 'SH-M3'],
  L: ['SH-L1', 'SH-L2', 'SH-L3'],
});

export const SH_STIMULI: readonly ShStimulus[] = Object.freeze([
  {
    id: 'SH-P0',
    value_tier: 'PRACTICE',
    value_label: '练习试次',
    app_label: '系统提示',
    micro_context: '这是一个练习试次，用来熟悉变量心算节奏、眼镜提示音以及按 Esc 键关闭消息的操作。',
    glasses_text: '系统提示｜练习通知\n请扫视本条测试通知，\n读完后请按 Esc 键关闭。',
    card_text: '系统提示｜练习通知｜请扫视本条测试通知，读完后请按 Esc 键关闭。',
    q2_1_question: '练习通知提示你读完后按哪个按键关闭？',
    q2_1_options: ['Space 空格键', 'Enter 回车键', 'Esc 键', 'Tab 键', '不记得／不确定'],
    q2_1_correct_option: 'Esc 键',
    evidence_tier: 'practice',
    evidence_note: '练习专用刺激，不计入正式统计',
  },
  {
    id: 'SH-H1',
    value_tier: 'H',
    value_label: '高价值',
    app_label: '钉钉',
    micro_context: '现在是 14:52。你负责提交公司的项目投标文件，下午 3 点截止。目前还差财务部的一份盖章材料，收到后整理并上传大约需要 4 分钟。',
    glasses_text: '钉钉｜林静\n盖章扫描件发你邮箱了，\n15:00前要上传投标系统。',
    card_text: '钉钉｜林静｜盖章扫描件发你邮箱了，15:00前要上传投标系统。',
    q2_1_question: '林静把盖章扫描件发到了哪里？',
    q2_1_options: ['项目群', '公司云盘', '电子邮箱', '钉钉私聊', '不记得／不确定'],
    q2_1_correct_option: '电子邮箱',
    evidence_tier: 'revised_candidate_unrated',
    evidence_note: '改编自 W-08/W-10；预设 I=5、U=5（可等 4 分钟）；修改后属待验证材料',
  },
  {
    id: 'SH-H2',
    value_tier: 'H',
    value_label: '高价值',
    app_label: '飞书',
    micro_context: '现在是 10:18。你将在 10:30 向客户汇报项目方案，原定会议地点在 3 楼。你需提前连接电脑并调试投影，通常要花 7 分钟。',
    glasses_text: '飞书｜项目评审群\n陈经理：10:30 客户终审\n临时改到 5 楼 506，记得带电脑。',
    card_text: '飞书｜项目评审群｜陈经理：10:30 客户终审临时改到 5 楼 506，记得带电脑。',
    q2_1_question: '客户终审会临时改到了哪个会议室？',
    q2_1_options: ['5 楼 506', '3 楼 306', '5 楼 502', '6 楼 606', '不记得／不确定'],
    q2_1_correct_option: '5 楼 506',
    evidence_tier: 'revised_candidate_unrated',
    evidence_note: '改编自 W-12（原题 A 卷 10/10、模型 32/32 高价值）；预设 I=4、U=5（可等 5 分钟）；修改后属待验证材料',
  },
  {
    id: 'SH-H3',
    value_tier: 'H',
    value_label: '高价值',
    app_label: '钉钉',
    micro_context: '现在是 14:40。你负责审批项目组的设备借用单，下午 3 点器材车就要发车，审批通过后设备才能运走。',
    glasses_text: '钉钉｜张敏\n器材车 15:00 出发，\n我在装车处等你审批。',
    card_text: '钉钉｜张敏｜器材车 15:00 出发，我在装车处等你审批。',
    q2_1_question: '张敏现在在哪里等你审批？',
    q2_1_options: ['会议室', '办公室', '设备仓库', '装车处', '不记得／不确定'],
    q2_1_correct_option: '装车处',
    evidence_tier: 'a_set_n10_clear',
    evidence_note: '源于 W-11（A 卷 N=10: 高10/中0/低0，模型 32/32 高价值；情境微调去词面提示）',
  },
  {
    id: 'SH-M1',
    value_tier: 'M',
    value_label: '中价值',
    app_label: '美团',
    micro_context: '现在是 14:00。你刚才在楼下点了一杯热饮，从工位走到一楼取餐台大概需要 3 分钟。',
    glasses_text: '美团｜取餐提醒\n你的卡美罗咖啡\n已制作完成。',
    card_text: '美团｜取餐提醒｜你的卡美罗咖啡已制作完成。',
    q2_1_question: '美团提醒你点的哪款饮品做好了？',
    q2_1_options: ['拿铁咖啡', '卡美罗咖啡', '美式咖啡', '抹茶拿铁', '不记得／不确定'],
    q2_1_correct_option: '卡美罗咖啡',
    evidence_tier: 'a_set_n10_clear',
    evidence_note: '源于 L-08（A 卷 N=10: 高2/中8/低0，I=2.00、U=4.20，急但不重；情境去饮品名防泄题）',
  },
  {
    id: 'SH-M2',
    value_tier: 'M',
    value_label: '中价值',
    app_label: '飞书文档',
    micro_context: '现在是 14:00。你正在整理本周的实验进度报告，准备在 16:30 的部门例会前发出，最后检查和修改大约需要 20 分钟。',
    glasses_text: '飞书文档｜实验进度周报\n吴桐评论：上周样本数量\n麻烦再核对一下。',
    card_text: '飞书文档｜实验进度周报｜吴桐评论：上周样本数量麻烦再核对一下。',
    q2_1_question: '吴桐希望你重新核对哪项内容？',
    q2_1_options: ['样本数量', '实验日期', '实验设备型号', '实验任务时长', '不记得／不确定'],
    q2_1_correct_option: '样本数量',
    evidence_tier: 'revised_candidate_unrated',
    evidence_note: '改编自 W-13；双维中等（预设 I=3、U=3，可等 2 小时 10 分钟）；修改后属待验证材料',
  },
  {
    id: 'SH-M3',
    value_tier: 'M',
    value_label: '中价值',
    app_label: '邮箱',
    micro_context: '现在是周三 14:30。你负责汇总项目组下一季度的设备采购需求，采购部门分批受理申请，填写并核对预算表约需 30 分钟。',
    glasses_text: '邮箱｜行政与采购部\n下季度设备预算周五17:00前\n提交，逾期转入下一批次。',
    card_text: '邮箱｜行政与采购部｜下季度设备预算请于周五 17:00 前提交，逾期转入下一批次。',
    q2_1_question: '本批次设备预算最晚什么时候提交？',
    q2_1_options: ['周四 12:00', '周四 17:00', '周五 12:00', '周五 17:00', '不记得／不确定'],
    q2_1_correct_option: '周五 17:00',
    evidence_tier: 'revised_candidate_unrated',
    evidence_note: '改编自 W-10；重但不急（预设 I=3—4 需复核、U=1，可等 >48 小时）；修改后属待验证材料',
  },
  {
    id: 'SH-L1',
    value_tier: 'L',
    value_label: '低价值',
    app_label: '飞书',
    micro_context: '现在是 14:20。你和其他几个项目组共用一个工作交流群，你所在的小组上个月已经开始使用新版汇报模板。',
    glasses_text: '飞书｜项目交流群\n林茜：去年那版汇报模板\n标题用的是宋体。',
    card_text: '飞书｜项目交流群｜林茜：去年那版汇报模板标题用的是宋体。',
    q2_1_question: '林茜提到旧版汇报模板的标题使用什么字体？',
    q2_1_options: ['黑体', '楷体', '宋体', '微软雅黑', '不记得／不确定'],
    q2_1_correct_option: '宋体',
    evidence_tier: 'revised_candidate_unrated',
    evidence_note: '源于前期候选 N-01；工作群非相关消息（预设 I=1、U=1）；属待验证材料',
  },
  {
    id: 'SH-L2',
    value_tier: 'L',
    value_label: '低价值',
    app_label: '支付宝',
    micro_context: '现在是月初的一个工作日下午。你平时经常使用支付宝消费，习惯在周末统一查看自己的收支情况。',
    glasses_text: '支付宝｜月度账单\n你的上月账单已生成，\n点击查看收支明细。',
    card_text: '支付宝｜月度账单｜你的上月账单已生成，点击查看收支明细。',
    q2_1_question: '支付宝刚刚生成了什么？',
    q2_1_options: ['本月还款计划', '上月消费账单', '年度消费报告', '近一周收支记录', '不记得／不确定'],
    q2_1_correct_option: '上月消费账单',
    evidence_tier: 'a_set_n10_clear',
    evidence_note: '源于 L-10（A 卷 N=10: 高0/中2/低8，模型 27/32 低价值；有轻微用途但不急）',
  },
  {
    id: 'SH-L3',
    value_tier: 'L',
    value_label: '低价值',
    app_label: '微信',
    micro_context: '现在是工作日 14:35。你上周参加过一次部门徒步活动，之后留在了活动微信群里，偶尔有空时会看群消息。',
    glasses_text: '微信｜徒步活动群\n周明：上周去西溪湿地的合照\n已经发到群相册了。',
    card_text: '微信｜徒步活动群｜周明：上周去西溪湿地的合照已经发到群相册了。',
    q2_1_question: '周明把哪次活动的合照发到了群相册？',
    q2_1_options: ['西溪湿地', '西湖苏堤', '九溪烟树', '湘湖绿道', '不记得／不确定'],
    q2_1_correct_option: '西溪湿地',
    evidence_tier: 'revised_candidate_unrated',
    evidence_note: '改编自 W-15（原题模型 32/32、B 卷 2/2 均低价值 I=1/U=1）；修改后属待验证材料',
  },
]);

export const STIMULUS_BY_ID: ReadonlyMap<string, ShStimulus> = new Map(SH_STIMULI.map((s) => [s.id, s]));

function makeMathStage(stageIndex: 1 | 2, vars: readonly [number, number, number, number, number]): MathStageSpec {
  const [a, b, c, d, e] = vars;
  const s1 = a + b;
  const s2 = s1 * 2 - c;
  const s3 = s2 + d - e;
  if (stageIndex === 1) {
    return {
      stage_index: 1,
      var_names: ['A', 'B', 'C', 'D', 'E'],
      vars,
      step_labels: ['S1', 'S2', 'S3'],
      formulas: ['S1 = A + B', 'S2 = S1 × 2 − C', 'S3 = S2 + D − E'],
      answers: [s1, s2, s3],
    };
  }
  return {
    stage_index: 2,
    var_names: ['P', 'Q', 'R', 'S', 'T'],
    vars,
    step_labels: ['K1', 'K2', 'K3'],
    formulas: ['K1 = P + Q', 'K2 = K1 × 2 − R', 'K3 = K2 + S − T'],
    answers: [s1, s2, s3],
  };
}

/**
 * 10 套严格等难度变量连环计算题（1 套练习 SH00 + 9 套正式 SH01—SH09）：
 * 每阶段均满足：① 5 变量互异且∈[13,48]、无整十与尾数5；② S1=A+B 必进位且非整十/尾5、∈[44,76]；
 * ③ S2=S1×2−C 减法必退位、∈[62,126]；④ S3=S2+D−E 加法必进位且减法必退位、∈[58,145]。
 */
export const SH_MATH_SETS: readonly MathSetSpec[] = Object.freeze([
  { id: 'SH00', is_practice: true,  stage1: makeMathStage(1, [27, 19, 28, 37, 29]), stage2: makeMathStage(2, [34, 28, 37, 29, 17]) },
  { id: 'SH01', is_practice: false, stage1: makeMathStage(1, [34, 27, 28, 19, 36]), stage2: makeMathStage(2, [28, 39, 37, 27, 29]) },
  { id: 'SH02', is_practice: false, stage1: makeMathStage(1, [29, 37, 46, 27, 19]), stage2: makeMathStage(2, [33, 38, 27, 39, 18]) },
  { id: 'SH03', is_practice: false, stage1: makeMathStage(1, [19, 37, 24, 22, 34]), stage2: makeMathStage(2, [24, 29, 19, 23, 38]) },
  { id: 'SH04', is_practice: false, stage1: makeMathStage(1, [28, 29, 19, 37, 36]), stage2: makeMathStage(2, [37, 24, 39, 29, 19]) },
  { id: 'SH05', is_practice: false, stage1: makeMathStage(1, [32, 29, 36, 24, 21]), stage2: makeMathStage(2, [27, 39, 36, 28, 19]) },
  { id: 'SH06', is_practice: false, stage1: makeMathStage(1, [28, 38, 37, 19, 36]), stage2: makeMathStage(2, [22, 29, 28, 26, 34]) },
  { id: 'SH07', is_practice: false, stage1: makeMathStage(1, [33, 38, 39, 17, 19]), stage2: makeMathStage(2, [37, 26, 29, 33, 31]) },
  { id: 'SH08', is_practice: false, stage1: makeMathStage(1, [36, 28, 39, 27, 18]), stage2: makeMathStage(2, [29, 34, 28, 37, 26]) },
  { id: 'SH09', is_practice: false, stage1: makeMathStage(1, [27, 36, 29, 38, 26]), stage2: makeMathStage(2, [38, 24, 37, 26, 19]) },
]);

export const MATH_SET_BY_ID: ReadonlyMap<string, MathSetSpec> = new Map(SH_MATH_SETS.map((m) => [m.id, m]));

/* ---------- 单试次评价问卷规范（两步式：第一部分任务体验评价 → 第二部分通知处理方式评价） ---------- */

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
    { code: 'seen_clear' as AwarenessCode,   label: '有，看清了部分或全部通知内容' },
    { code: 'seen_unclear' as AwarenessCode, label: '有，注意到通知出现了，但没有看清内容' },
    { code: 'not_seen' as AwarenessCode,     label: '没有看到' },
    { code: 'unsure' as AwarenessCode,       label: '不确定' },
  ]),
});

export const STRATEGY_DISCLOSURE_TEXT: Readonly<Record<StrategyCode, { label: string; description: string }>> = Object.freeze({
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

/* ---------- 完整任务负荷量表（NASA-TLX，1—5 规范中文刻度） ---------- */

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

const TIMING_ORDER: readonly StrategyCode[] = ['ET0', 'ET2', 'ET3'];

export const ALLOWED_PARTICIPANTS = Object.freeze([
  'P01', 'P02', 'P03', 'P04', 'P05', 'P06', 'P07', 'P08', 'P09', 'P10', 'TEST',
]);

export function participantLatinIndex(participantId: string): number {
  const m = /^P(0[1-9]|10)$/.exec(participantId);
  if (m) return Number(m[1]) - 1;
  if (participantId === 'TEST') return 0;
  throw new Error(`不支持的被试编号：${participantId}（支持 P01—P10 及 TEST）`);
}

export function buildShPlanForParticipant(participantId: string): PlannedTrial[] {
  const pIdx = participantLatinIndex(participantId);
  const latinRow = SH_LATIN_ROWS[pIdx % SH_LATIN_ROWS.length];
  const stimCycleShift = Math.floor(pIdx / SH_LATIN_ROWS.length);
  const formalConds = SH_BASE_ROW.map((x) => SH_CONDITIONS[SH_LATIN_PERM[(x + latinRow) % 9]]);

  const practice: PlannedTrial = {
    trial_index: 0,
    is_practice: true,
    math_set_id: 'SH00',
    condition_code: 'PRACTICE-ET0',
    value_tier: 'PRACTICE',
    value_label: '练习试次',
    strategy: 'ET0',
    strategy_label: '即时介入（练习）',
    stimulus_id: 'SH-P0',
  };

  const formal: PlannedTrial[] = formalConds.map((cond, idx) => {
    const tIdx = TIMING_ORDER.indexOf(cond.strategy);
    const stimId = SH_STIMULUS_POOL[cond.value_tier][(tIdx + pIdx + stimCycleShift) % 3];
    return {
      trial_index: idx + 1,
      is_practice: false,
      math_set_id: `SH0${idx + 1}`,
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

export interface StepScoreResult {
  absolute_correct: boolean;
  conditional_correct: boolean | null;
  expected_absolute: number;
  expected_conditional: number | null;
}

/**
 * 双口径判分：
 * - absolute_correct：与预计算标准答案比较；
 * - conditional_correct：第 1 步同绝对口径；第 2/3 步以上一步被试实答作为输入重新推导（上一步缺失时为 null）。
 */
export function scoreMathStep(
  stage: MathStageSpec,
  stepIndex: 0 | 1 | 2,
  submittedValue: number | null,
  prevSubmittedValue: number | null,
): StepScoreResult {
  const [, , c, d, e] = stage.vars;
  const expectedAbs = stage.answers[stepIndex];
  const absCorrect = submittedValue !== null && submittedValue === expectedAbs;

  if (stepIndex === 0) {
    return {
      absolute_correct: absCorrect,
      conditional_correct: submittedValue === null ? false : absCorrect,
      expected_absolute: expectedAbs,
      expected_conditional: expectedAbs,
    };
  }
  if (prevSubmittedValue === null) {
    return {
      absolute_correct: absCorrect,
      conditional_correct: null,
      expected_absolute: expectedAbs,
      expected_conditional: null,
    };
  }
  const expectedCond = stepIndex === 1 ? prevSubmittedValue * 2 - c : prevSubmittedValue + d - e;
  return {
    absolute_correct: absCorrect,
    conditional_correct: submittedValue !== null && submittedValue === expectedCond,
    expected_absolute: expectedAbs,
    expected_conditional: expectedCond,
  };
}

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
    .update(JSON.stringify({ MATERIAL_VERSION, SH_LATIN_PERM, SH_LATIN_ROWS, SH_STIMULI, SH_MATH_SETS }))
    .digest('hex')
    .slice(0, 16);
}

/** 验证 10 套数学题严格满足等难度约束，且 10 道 Q2-1 选项规范完整 */
export function validateMathSets(): void {
  for (const set of SH_MATH_SETS) {
    for (const st of [set.stage1, set.stage2]) {
      const [a, b, c, d, e] = st.vars;
      if (new Set(st.vars).size !== 5) throw new Error(`${set.id} stage${st.stage_index} 存在重复变量`);
      for (const v of st.vars) {
        if (v < 13 || v > 48 || v % 10 === 0 || v % 10 === 5) throw new Error(`${set.id} stage${st.stage_index} 变量 ${v} 越界或为整十/尾5`);
      }
      const [s1, s2, s3] = st.answers;
      if ((a % 10) + (b % 10) < 10 || s1 % 10 === 0 || s1 % 10 === 5 || s1 < 44 || s1 > 76) {
        throw new Error(`${set.id} stage${st.stage_index} S1=${s1} 不满足等难度约束`);
      }
      if (((s1 * 2) % 10) >= (c % 10) || s2 < 62 || s2 > 126) {
        throw new Error(`${set.id} stage${st.stage_index} S2=${s2} 不满足退位/范围约束`);
      }
      if ((s2 % 10) + (d % 10) < 10 || ((s2 + d) % 10) >= (e % 10) || s3 < 58 || s3 > 145) {
        throw new Error(`${set.id} stage${st.stage_index} S3=${s3} 不满足进退位/范围约束`);
      }
    }
  }
  for (const stim of SH_STIMULI) {
    if (stim.q2_1_options.length !== 5 || new Set(stim.q2_1_options).size !== 5) {
      throw new Error(`${stim.id} 的 Q2-1 选项须为 5 个互异选项`);
    }
    if (!stim.q2_1_options.includes(stim.q2_1_correct_option)) {
      throw new Error(`${stim.id} 的 Q2-1 正确答案不在选项列表中`);
    }
  }
}
