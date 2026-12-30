// A5-1 阶段二：真实通知价值评价实验协议与量表规范（60 条定案版 · 2026-12-25）
// 10 人 × 5 组 Williams 平衡拉丁方（每组 12 条）；单条评综合价值、重要性、紧迫性（含无法判断）；
// 不设个人偏好打分，综合价值选项不含介入时机词，避免与阶段三验证形成循环论证。

export const SURVEY_VERSION = 'stage2-v3-60-20261225';

export const PARTICIPANT_COUNT = 10;

// 10 人 × 5 组平衡拉丁方（每组在 5 个顺位各出现 2 次，全部 20 种有方向相邻过渡各出现 2 次）
export const LATIN_SQUARE_10X5 = [
  { participantId: 'P01', round: 1, row: 1, groups: ['G1', 'G2', 'G5', 'G3', 'G4'] },
  { participantId: 'P02', round: 1, row: 2, groups: ['G2', 'G3', 'G1', 'G4', 'G5'] },
  { participantId: 'P03', round: 1, row: 3, groups: ['G3', 'G4', 'G2', 'G5', 'G1'] },
  { participantId: 'P04', round: 1, row: 4, groups: ['G4', 'G5', 'G3', 'G1', 'G2'] },
  { participantId: 'P05', round: 1, row: 5, groups: ['G5', 'G1', 'G4', 'G2', 'G3'] },
  { participantId: 'P06', round: 2, row: 6, groups: ['G4', 'G3', 'G5', 'G2', 'G1'] },
  { participantId: 'P07', round: 2, row: 7, groups: ['G5', 'G4', 'G1', 'G3', 'G2'] },
  { participantId: 'P08', round: 2, row: 8, groups: ['G1', 'G5', 'G2', 'G4', 'G3'] },
  { participantId: 'P09', round: 2, row: 9, groups: ['G2', 'G1', 'G3', 'G5', 'G4'] },
  { participantId: 'P10', round: 2, row: 10, groups: ['G3', 'G2', 'G4', 'G1', 'G5'] }
];

export const SHARED_PREMISE =
  '除题目另有说明外，请想象这是一个普通工作日，您在公司或学校室内戴着智能眼镜，手机放在一旁、屏幕熄灭，您此刻没有使用手机。每题相互独立，题中的通知均已获准转发到眼镜，请先阅读当前情境与通知卡片，再根据您的真实判断作答。';

export const BUSINESS_CATEGORIES = [
  { key: 'schedule', code: 'C', name: '日程提醒', source: '日程通道' },
  { key: 'work', code: 'W', name: '工作消息与邮件', source: '第三方镜像' },
  { key: 'chat', code: 'M', name: '聊天消息与短信', source: '第三方镜像' },
  { key: 'travel', code: 'T', name: '交通与出行提醒', source: '第三方镜像' },
  { key: 'life', code: 'L', name: '消费与生活服务', source: '第三方镜像' }
];

export const DIMENSION_DEFINITIONS = {
  importance: {
    label: '重要性 I',
    definition: '指用户是否获知该通知所传递的信息，对其任务目标、个人利益及后续安排产生影响的程度',
    basis: '事项后果：依据用户错过该信息可能造成的实际利益损失、能否补救及补救成本高低'
  },
  urgency: {
    label: '紧迫性 U',
    definition: '指为保留通知信息的实际效用，用户需要在多短的时间内获知该信息或采取相应行动',
    basis: '时间限制：依据剩余可行动时间、信息有效期限以及延迟获知后信息效用的变化进行判断',
    formula: 'T = 有效截止时间 − 通知到达时间 − 必要准备及处理耗时',
    formulaExample: '例如：14:00 收到通知，14:30 停止入场，步行前往入口需要 25 分钟，则实际剩余可等待时间 T 仅为 5 分钟。'
  }
};

export const Q1_TITLE = '根据这一情境，获知这条通知对您总体有多大用处？';
export const Q1_VALUE_OPTIONS = [
  { value: 'high', label: '高价值', short: '高', desc: '获知这条信息对您有很大用处' },
  { value: 'medium', label: '中价值', short: '中', desc: '获知这条信息对您有一定用处' },
  { value: 'low', label: '低价值', short: '低', desc: '获知这条信息对您用处很小，或没有用处' }
];

export const Q2_TITLE = '如果错过这条通知所传递的信息，对您的任务目标、个人利益及后续安排会产生多大影响？';
export const Q2_IMPORTANCE_OPTIONS = [
  {
    score: 1,
    level: '极低',
    brief: '无实际影响',
    detail: '错过信息不会对任务、利益及后续安排产生实际影响，也无需额外处理',
    example: '已知订单状态的重复通知'
  },
  {
    score: 2,
    level: '低',
    brief: '轻微不便',
    detail: '错过信息仅造成轻微不便或较小利益损失，原有任务及安排仍可正常进行',
    example: '未领取小额优惠券，不影响原有购买计划'
  },
  {
    score: 3,
    level: '中等',
    brief: '需额外处理',
    detail: '错过信息会影响部分任务或安排，需要额外处理，但付出较小成本即可补救',
    example: '工作群评审材料需要修改补交'
  },
  {
    score: 4,
    level: '高',
    brief: '严重影响原计划',
    detail: '错过信息将严重影响原有计划，需要更换方案、重新安排或付出较大成本才能补救',
    example: '错过已购买的车次，需要重新购票并调整后续行程'
  },
  {
    score: 5,
    level: '极高',
    brief: '关键目标受损',
    detail: '错过信息将导致关键目标无法完成，或造成重大且难以挽回的损失',
    example: '错过本届唯一的参赛资格确认，无法补办'
  }
];

export const Q3_TITLE = '从现在开始，这条通知最晚在多久内看到，才不耽误处理或不会失效？';
export const Q3_URGENCY_OPTIONS = [
  {
    score: 1,
    level: '极低',
    window: '超过 24 小时，或无时间限制',
    detail: '较长时间后获知，信息仍然具有基本相同的效用',
    example: '无时限的常规物流中转更新'
  },
  {
    score: 2,
    level: '低',
    window: '超过 3 小时至 24 小时',
    detail: '可以推迟数小时获知，仍能保留信息的主要效用',
    example: '次日下午截止的复盘报告终审'
  },
  {
    score: 3,
    level: '中等',
    window: '超过 1 小时至 3 小时',
    detail: '具有明确的时间要求，但仍有一定的安排余量',
    example: '2 小时后的口腔复诊预约提醒'
  },
  {
    score: 4,
    level: '高',
    window: '超过 5 分钟至 1 小时',
    detail: '需要在较短时间内获知，继续等待可能无法完成处理',
    example: '评审会议 15 分钟后开始'
  },
  {
    score: 5,
    level: '极高',
    window: '0 至 5 分钟',
    detail: '几乎没有等待余量，稍晚获知就可能失去有效处理机会',
    example: '实时语音来电；网约车 4 分钟后到达'
  }
];

export const Q3_CANNOT_JUDGE_OPTION = {
  value: 'cannot_judge',
  label: '无法判断',
  detail: '当前情境缺少明确时效依据，难以估计最迟可等待时间'
};

// “这条我拿不准”可选标记：只用于定位评分标准的卡点，不影响作答
export const UNSURE_TARGETS = [
  { key: 'q1', label: '综合价值' },
  { key: 'q2', label: '重要性' },
  { key: 'q3', label: '紧迫性' },
  { key: 'info', label: '情境信息不足' }
];

export const FIGMA_REVIEW_NOTES = [
  {
    tag: '卡片 1:1 还原 · Figma 214:358（60 条定案版）',
    detail: '全部 60 张卡片同步自 Figma 214:358 最新定稿：422px 宽、30px 圆角、透明底 2px 纯白内描边、20px 内边距、40×40 专用图标（含手机日历 / 飞书日历 / 网易邮箱大师 / 携程旅行 / 飞猪旅行 / 校园服务号）、28/24/21px 统一字号阶梯、轻量 Lucide 语义图标与本地内嵌 PICO Sans SC 字体。'
  },
  {
    tag: '60 条定案版范围与平衡设计',
    detail: '结合 P01—P08 访谈结果移除可整应用关闭的娱乐更新、硬件状态及单列通话事件，保留 5 大业务分类共 60 条混合通道外部通知（54 条标准 + 6 条边界，57 条支持室内实验复用）；采用 10 人 × 5 组 Williams 平衡拉丁方（每组 12 条）。'
  }
];

export const REFERENCES = [
  {
    citation: 'ISO/TS 16951:2021 §5.2',
    role: '按“忽略后果严重性”界定重要性、按“剩余行动时间窗口”界定紧迫性的双维框架'
  },
  {
    citation: 'Alrashed 等（2019，WWW）',
    role: '1—5 分逐级情境描述的量表编写方式'
  },
  {
    citation: 'Weber 等（2018，MobileHCI；2019，MUM）',
    role: '移动通知高频推迟时长节点（5 分钟 / 30 分钟 / 1 小时）与重要性、紧迫性高相关的警示（r = 0.82）'
  },
  {
    citation: 'Cox 等（2020，HCI）',
    role: '分离操纵任务收益与处理期限，说明两维须分别评分'
  }
];
