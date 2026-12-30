export const SURVEY_VERSION = 'a6-presentation-v1.0-4states-12items';

// Lucide 开源图标库官方 SVG（来自 unpkg.com/lucide-static@latest）
export const LUCIDE_SVGS = {
  glasses:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="15" r="4"/><circle cx="18" cy="15" r="4"/><path d="M14 15a2 2 0 0 0-2-2 2 2 0 0 0-2 2"/><path d="M2.5 13 5 7c.7-1.3 1.4-2 3-2"/><path d="M21.5 13 19 7c-.7-1.3-1.5-2-3-2"/></svg>',
  podcast:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v4"/><path d="M18 11a6 6 0 0 0-3-5.197"/><path d="M2 11a10 10 0 0 1 5-8.662"/><path d="M22 11a10 10 0 0 0-5-8.662"/><path d="M6 11a6 6 0 0 1 3-5.197"/><path d="M9 21h6"/><rect x="10" y="9" width="4" height="8" rx="2"/></svg>',
  car:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg>',
  graduationCap:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z"/><path d="M22 10v6"/><path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5"/></svg>',
  building2:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 12h4"/><path d="M10 8h4"/><path d="M14 21v-3a2 2 0 0 0-4 0v3"/><path d="M6 10H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-2"/><path d="M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16"/></svg>',
  bellOff:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M17 17H4a1 1 0 0 1-.74-1.673C4.59 13.956 6 12.499 6 8a6 6 0 0 1 .258-1.742"/><path d="m2 2 20 20"/><path d="M8.668 3.01A6 6 0 0 1 18 8c0 2.687.77 4.653 1.707 6.05"/></svg>',
  eye:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/></svg>',
  clock:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>',
  smartphone:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2" width="12" height="20" rx="2" ry="2"/><path d="M12 18h.01"/></svg>',
  checkCircle:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m16 9-5.5 5.5L8 12"/></svg>'
};

export const STATES = {
  SH: {
    code: 'SH',
    label: '静态高负荷',
    shortLabel: '静坐 · 专注计算',
    motion_type: 'static',
    load_level: 'high',
    scene: 'office',
    task_desc: '你正佩戴智能眼镜坐在工位上，专心进行桌面变量计算任务。'
  },
  SL: {
    code: 'SL',
    label: '静态低负荷',
    shortLabel: '静坐 · 轻松登记',
    motion_type: 'static',
    load_level: 'low',
    scene: 'office',
    task_desc: '你正佩戴智能眼镜坐在工位上，处理较为轻松的桌面清单核对与登记任务。'
  },
  ML: {
    code: 'ML',
    label: '动态低负荷',
    shortLabel: '行走 · 展品寻访',
    motion_type: 'dynamic',
    load_level: 'low',
    scene: 'corridor',
    task_desc: '你正佩戴智能眼镜在走廊步行，完成展品寻访与数字记忆核对任务。'
  },
  MH: {
    code: 'MH',
    label: '动态高负荷',
    shortLabel: '行走 · 连续听算',
    motion_type: 'dynamic',
    load_level: 'high',
    scene: 'corridor',
    task_desc: '你正佩戴智能眼镜在走廊持续往返步行，同时专注聆听数字并持续记忆判断。'
  }
};

// 4×4 Williams 平衡拉丁方，控制四类状态出场顺序与先后承接平衡
export const STATE_LATIN_SQUARE = [
  ['SH', 'SL', 'MH', 'ML'],
  ['SL', 'ML', 'SH', 'MH'],
  ['ML', 'MH', 'SL', 'SH'],
  ['MH', 'SH', 'ML', 'SL']
];

export const Q1_OPTIONS = [
  {
    key: 'icon',
    code: 'A',
    label: '仅显示图标，正文按需展开',
    shortLabel: '仅显示图标',
    desc: '镜片仅示来源图标与轻提示，不占正文视野，需要时再主动展开'
  },
  {
    key: 'summary',
    code: 'B',
    label: '显示核心摘要，详情按需展开',
    shortLabel: '核心摘要',
    desc: '镜片仅示 1—2 行核心要点（谁发来、发生了什么），细节留待展开'
  },
  {
    key: 'full',
    code: 'C',
    label: '直接显示完整信息',
    shortLabel: '完整信息',
    desc: '镜片一次呈现完整通知正文与全部关键细节，无需二次展开'
  },
  {
    key: 'none',
    code: 'D',
    label: '不在眼镜端主动显示',
    shortLabel: '不主动显示',
    desc: '眼镜镜片保持清空不主动弹出，不打断当前视野'
  }
];

export const Q2_OPTIONS = [
  {
    key: 'persist',
    code: 'A',
    label: '持续显示，直到事件结束或我主动关闭',
    shortLabel: '持续显示至主动关闭',
    desc: '一直停留在视野中，防止未看完或没来得及处理就消失'
  },
  {
    key: 'auto_dismiss',
    code: 'B',
    label: '显示一段时间后自动退出，也允许提前手动关闭',
    shortLabel: '短时预览后自动退出',
    desc: '短暂预览几秒后自动退场恢复视野，看完也可随时提前关闭'
  }
];

export const Q3_OPTIONS = [
  {
    key: 'phone_only',
    code: 'A',
    label: '仅手机端',
    shortLabel: '仅手机端',
    desc: '眼镜端退出即清空，仅在手机通知栏保留待查记录'
  },
  {
    key: 'glasses_only',
    code: 'B',
    label: '仅眼镜端',
    shortLabel: '仅眼镜端',
    desc: '仅在眼镜未读列表保留快捷入口，手机通知栏静默清除'
  },
  {
    key: 'both',
    code: 'C',
    label: '手机和眼镜两端',
    shortLabel: '手机和眼镜两端',
    desc: '眼镜端保留未读快捷入口方便抬眼找回，手机通知栏同步保留'
  },
  {
    key: 'neither',
    code: 'D',
    label: '两端都不保留通知入口',
    shortLabel: '两端都不保留',
    desc: '不留通知快捷入口，有需要时自行打开原应用查看'
  }
];

export const COLLECTION_BATCHES = [
  { key: 'immediate_after_a5', label: 'A5 实机实验后即时填答' },
  { key: 'retrospective_p01_p05', label: '前批已完成被试（P01—P05）回访补测' },
  { key: 'pilot_debug', label: '预试 / 联调测试（不计入正式统计）' }
];

// 12 条正式刺激材料（全部直接取自阶段三 SH / SL / ML / MH 真实实验快照）
export const SURVEY_ITEMS = [
  // ---------- 静态高负荷 SH ----------
  {
    id: 'A6-SH-H',
    orig_id: 'SH-H2',
    state_code: 'SH',
    value_tier: 'high',
    value_label: '高价值',
    app_label: '飞书',
    icon: { type: 'img', src: 'assets/icons/feishu.png', label: '飞书' },
    micro_context:
      '现在是 10:18。你将在 10:30 向客户汇报项目方案，原定会议地点在 3 楼。你需提前连接电脑并调试投影，通常要花 7 分钟。',
    icon_badge_text: '1 条新消息',
    summary_title: '飞书｜项目评审群',
    summary_body: '10:30 终审会议地点临时变更',
    full_title: '飞书｜项目评审群',
    full_body: '陈经理：10:30 客户终审临时改到 5 楼 506，记得带电脑。'
  },
  {
    id: 'A6-SH-M',
    orig_id: 'SH-M3',
    state_code: 'SH',
    value_tier: 'mid',
    value_label: '中价值',
    app_label: '邮箱',
    icon: { type: 'img', src: 'assets/icons/mail.png', label: '邮箱' },
    micro_context:
      '现在是周三 14:30。你负责汇总项目组下一季度的设备采购需求，采购部门分批受理申请，填写并核对预算表约需 30 分钟。',
    icon_badge_text: '1 封新邮件',
    summary_title: '邮箱｜行政与采购部',
    summary_body: '下季度设备预算提交通知',
    full_title: '邮箱｜行政与采购部',
    full_body: '下季度设备预算请于周五 17:00 前提交，逾期转入下一批次。'
  },
  {
    id: 'A6-SH-L',
    orig_id: 'SH-L2',
    state_code: 'SH',
    value_tier: 'low',
    value_label: '低价值',
    app_label: '支付宝',
    icon: { type: 'img', src: 'assets/icons/alipay.png', label: '支付宝' },
    micro_context:
      '现在是月初的一个工作日下午。你平时经常使用支付宝消费，习惯在周末统一查看自己的收支情况。',
    icon_badge_text: '1 条新通知',
    summary_title: '支付宝｜月度账单',
    summary_body: '上月消费账单已生成',
    full_title: '支付宝｜月度账单',
    full_body: '你的上月账单已生成，点击查看收支明细。'
  },

  // ---------- 静态低负荷 SL ----------
  {
    id: 'A6-SL-H',
    orig_id: 'SL-H1',
    state_code: 'SL',
    value_tier: 'high',
    value_label: '高价值',
    app_label: '微信',
    icon: { type: 'img', src: 'assets/icons/wechat.png', label: '微信' },
    micro_context:
      '现在是 16:20。你在小区附近的公司上班，平时偶尔会帮姐姐接孩子，也已经在幼儿园登记过接送信息。从公司走到幼儿园大约需要 7 分钟。',
    icon_badge_text: '1 条新消息',
    summary_title: '微信｜姐姐',
    summary_body: '请求帮忙去幼儿园接乐乐',
    full_title: '微信｜姐姐',
    full_body: '我这边临时走不开，帮我4点半去幼儿园东门接乐乐吧。'
  },
  {
    id: 'A6-SL-M',
    orig_id: 'SL-M3',
    state_code: 'SL',
    value_tier: 'mid',
    value_label: '中价值',
    app_label: '飞猪旅行',
    icon: { type: 'img', src: 'assets/icons/fliggy.jpg', label: '飞猪旅行' },
    micro_context:
      '现在是周五下午 2 点。你下周一要去巴黎出差，上午已经通过飞猪提交了机票订单，准备等出票后再安排去机场的时间。',
    icon_badge_text: '1 条新通知',
    summary_title: '飞猪旅行｜订单提醒',
    summary_body: '8月10日巴黎航班已出票',
    full_title: '飞猪旅行｜出票成功 · 8月10日 周一',
    full_body: '13:00 上海浦东出发；19:15 巴黎戴高乐到达'
  },
  {
    id: 'A6-SL-L',
    orig_id: 'SL-L1',
    state_code: 'SL',
    value_tier: 'low',
    value_label: '低价值',
    app_label: '小宇宙',
    icon: { type: 'lucide', svgKey: 'podcast', bg: '#2563EB', label: '小宇宙' },
    micro_context:
      '现在是下午 14:20。你平时上下班坐地铁偶尔会听播客，在小宇宙上订阅了几个生活类节目。',
    icon_badge_text: '1 条更新',
    summary_title: '小宇宙｜节目更新',
    summary_body: '《日常放映室》有新节目更新',
    full_title: '小宇宙｜节目更新',
    full_body: '你订阅的《日常放映室》更新了：为什么大家越来越喜欢露营？'
  },

  // ---------- 动态低负荷 ML（原库历史编号前缀 MH-） ----------
  {
    id: 'A6-ML-H',
    orig_id: 'MH-H3',
    state_code: 'ML',
    value_tier: 'high',
    value_label: '高价值',
    app_label: '滴滴出行',
    icon: { type: 'lucide', svgKey: 'car', bg: '#EA580C', label: '滴滴出行' },
    micro_context:
      '现在是周三 16:00，你即将结束展馆调研，准备赶去市区参加 16:50 开始的行业分享会。刚才已叫好网约车，重新叫车加路程大约需要 40 分钟。',
    icon_badge_text: '1 条行程提醒',
    summary_title: '滴滴出行｜订单提醒',
    summary_body: '当前订单状态变更',
    full_title: '滴滴出行｜订单提醒',
    full_body: '司机已取消本次行程，请尽快重新叫车。'
  },
  {
    id: 'A6-ML-M',
    orig_id: 'MH-M1',
    state_code: 'ML',
    value_tier: 'mid',
    value_label: '中价值',
    app_label: '校园服务号',
    icon: { type: 'lucide', svgKey: 'graduationCap', bg: '#0F766E', label: '校园服务号' },
    micro_context:
      '现在是周三 14:52，你正在展馆内做调研。前两天你顺手登记了几场校内线上兴趣活动的候补名额，若获得候补需在 15:00 开场前确认参加。',
    icon_badge_text: '1 条活动提醒',
    summary_title: '校园服务号｜活动提醒',
    summary_body: '交互设计沙龙候补成功',
    full_title: '校园服务号｜活动提醒',
    full_body: '你已获得交互设计沙龙候补名额，请于15:00前确认参加。'
  },
  {
    id: 'A6-ML-L',
    orig_id: 'MH-L3',
    state_code: 'ML',
    value_tier: 'low',
    value_label: '低价值',
    app_label: '携程旅行',
    icon: { type: 'img', src: 'assets/icons/ctrip.jpg', label: '携程旅行' },
    micro_context:
      '现在是周三 15:40，你正在展馆内做调研。上周出行你通过携程订了车票和酒店，昨天顺手提交了开票申请，目前还没下载电子发票。',
    icon_badge_text: '1 条发票通知',
    summary_title: '携程旅行｜发票服务',
    summary_body: '电子发票已开具',
    full_title: '携程旅行｜发票服务',
    full_body: '上周酒店住宿的电子发票已开具，可在订单记录中下载。'
  },

  // ---------- 动态高负荷 MH ----------
  {
    id: 'A6-MH-H',
    orig_id: 'MH2-H1',
    state_code: 'MH',
    value_tier: 'high',
    value_label: '高价值',
    app_label: '企业微信',
    icon: { type: 'lucide', svgKey: 'building2', bg: '#0284C7', label: '企业微信' },
    micro_context:
      '现在距离客户现场演示只剩十分钟。李强是你的直属上级，即将向客户演示团队负责的产品模块，目前你还不清楚他找你是什么事。',
    icon_badge_text: '1 条新消息',
    summary_title: '企业微信｜李强',
    summary_body: '演示前有情况找你',
    full_title: '企业微信｜李强',
    full_body: '现在在工位吗？演示前有点情况，方便到前台大厅见一面吗？'
  },
  {
    id: 'A6-MH-M',
    orig_id: 'MH2-M3',
    state_code: 'MH',
    value_tier: 'mid',
    value_label: '中价值',
    app_label: '钉钉',
    icon: { type: 'img', src: 'assets/icons/dingtalk.png', label: '钉钉' },
    micro_context:
      '部门周例会刚刚结束，会上分配给你两项后续任务，下周初前提交即可，你需要借助会议文字记录来核对具体要求。',
    icon_badge_text: '1 条新通知',
    summary_title: '钉钉｜AI 听记',
    summary_body: '《部门周例会》纪要已生成',
    full_title: '钉钉｜AI 听记',
    full_body: '《部门周例会》纪要已生成，自动存入团队知识库，点击查看。'
  },
  {
    id: 'A6-MH-L',
    orig_id: 'MH2-L3',
    state_code: 'MH',
    value_tier: 'low',
    value_label: '低价值',
    app_label: '信息',
    icon: { type: 'img', src: 'assets/icons/sms.png', label: '信息' },
    micro_context:
      '今天是普通工作日。这是你此前没有订阅过的电商平台商家促销短信，促销活动持续数日。',
    icon_badge_text: '1 条新短信',
    summary_title: '信息｜天猫买药',
    summary_body: '限时优惠活动推送',
    full_title: '信息｜天猫买药',
    full_body: '独家获批生发泡沫剂限时优惠，下单即抽超市购物卡。'
  }
];

export const INTERVIEW_PROMPTS = [
  '对比刚才选“显示核心摘要”和“直接显示完整信息”的条目，什么情况下只看摘要还不够？首屏最不能省掉哪些关键要素？',
  '哪类通知如果几秒后自动退出视野会让你担心遗漏？之前实机佩戴时卡片最长停留 15 秒，你觉得偏长、偏短还是刚好？',
  '通知退出主视野后，什么信息值得留在眼镜端未读入口，什么信息只需留在手机通知栏？',
  '对比你在静坐任务与行走任务下的实际选择，为什么在边走边听数字时改变了（或没有改变）对首显信息量和退出方式的偏好？'
];
