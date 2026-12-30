// A5-1 外部通知信息价值摆动赋权研究：真实原始数据与方法规范（严禁虚构未完成实验结果）

export const DIMENSIONS = {
  I: {
    key: 'I',
    code: 'A',
    name: '重要性',
    cardTitle: '重要性提高',
    en: 'Importance',
    color: '#007AFF',
    tint: 'rgba(0, 122, 255, 0.10)',
    definition: '是否获知该通知，对您的任务目标、实际利益及原有安排产生影响的程度。',
    focusHint: '关注事项后果：是否影响任务完成、是否造成实际损失、能否补救及补救成本高低。',
    basis: '错过这条通知，会对我产生多大影响？',
    low: '几乎没有实际影响',
    high: '关键目标无法完成，或造成重大损失',
    swingLabel: '重要性提高：错过这条通知，您将无法完成关键目标，或遭受重大损失。',
    swingChange: '错过这条通知，您将无法完成关键目标，或遭受重大损失。',
    swingKeep: ''
  },
  U: {
    key: 'U',
    code: 'B',
    name: '紧迫性',
    cardTitle: '紧迫性提高',
    en: 'Urgency',
    color: '#FF9500',
    tint: 'rgba(255, 149, 0, 0.12)',
    definition: '为保留通知信息的实际效用，您需要在多短的时间内获知该信息或采取相应行动。',
    focusHint: '关注时间要求：剩余可等待时间、信息有效期限，以及必要的准备与处理耗时。',
    basis: '我最迟需要在什么时候知道？',
    low: '一天后查看仍然有效',
    high: '需要在 5 分钟内获知，否则将错过处理机会',
    swingLabel: '紧迫性提高：您需要在 5 分钟内获知这条通知，之后信息将失去原有用途。',
    swingChange: '您需要在 5 分钟内获知这条通知，之后信息将失去原有用途。',
    swingKeep: ''
  },
  P: {
    key: 'P',
    code: 'C',
    name: '个人偏好',
    cardTitle: '个人关注程度提高',
    en: 'Personal Preference',
    color: '#34C759',
    tint: 'rgba(52, 199, 89, 0.12)',
    definition: '您基于自身兴趣、日常需求及人际关系，对特定通知类别、发送者或信息内容形成的相对稳定的关注倾向。',
    focusHint: '关注日常意愿：平时对某类通知、特定联系人或感兴趣内容的长期关注程度。',
    basis: '我平时有多关注这类信息？',
    low: '每 10 条中希望了解 0—1 条',
    high: '每 10 条中希望了解 9—10 条',
    swingLabel: '个人关注程度提高：这条通知属于您平时特别关注的信息，每 10 条中有 9—10 条您都希望了解。',
    swingChange: '这条通知属于您平时特别关注的信息，每 10 条中有 9—10 条您都希望了解。',
    swingKeep: ''
  }
};

export const BUSINESS_CATEGORIES = [
  { key: 'schedule', name: '日程提醒', source: '设备原生', corpusCount: 7, example: '次日日程预告、普通预约提醒' },
  { key: 'system', name: '系统与设备状态通知', source: '设备原生', corpusCount: 5, example: '设备充电完成、系统更新可用提示' },
  { key: 'work', name: '工作消息与邮件', source: '第三方镜像', corpusCount: 10, example: '一般工作动态、会议纪要生成通知' },
  { key: 'chat', name: '聊天消息与短信', source: '第三方镜像', corpusCount: 29, example: '日常问候、聊天内容分享' },
  { key: 'call', name: '通话事件', source: '第三方镜像', corpusCount: 10, example: '普通未接来电记录、通话记录更新' },
  { key: 'travel', name: '交通与出行提醒', source: '第三方镜像', corpusCount: 5, example: '后续行程预告、出行记录更新' },
  { key: 'life', name: '消费与生活服务', source: '第三方镜像', corpusCount: 23, example: '物流中转更新、普通订单进度更新' },
  { key: 'culture', name: '文化与休闲更新', source: '第三方镜像', corpusCount: 13, example: '新片资讯、本地展览资讯' }
];

export const SPECIAL_PREFERENCES = [
  {
    key: 'vip_contact',
    name: '特别关注联系人',
    desc: '您主动设为特别关注的联系人（如家人、伴侣、直属上级或密友）发来的日常问候或分享'
  },
  {
    key: 'subscribed',
    name: '主动订阅内容',
    desc: '您主动订阅的账号、主题或感兴趣栏目的日常更新'
  },
  {
    key: 'promo',
    name: '营销推广内容',
    desc: '未主动订阅的商品促销、商业广告或活动推广'
  }
];

export const PREFERENCE_SCALE_HEADERS = [
  { score: 1, label: '0—1 条', sub: '1 分' },
  { score: 2, label: '2—3 条', sub: '2 分' },
  { score: 3, label: '4—6 条', sub: '3 分' },
  { score: 4, label: '7—8 条', sub: '4 分' },
  { score: 5, label: '9—10 条', sub: '5 分' }
];

export const FULL_RUBRIC = {
  importance: [
    { score: 5, level: '极高', rule: '错过信息将导致关键目标无法完成，或造成重大且难以挽回的损失，没有可行的替代方案', example: '航班登机口临近起飞发生变更导致误机；唯一资格确认逾期且无法补办' },
    { score: 4, level: '高', rule: '错过信息将严重影响原有计划，需要更换主要方案、重新安排或付出较大成本才能补救', example: '口腔复诊预约错过需重新排队改约；大额异常资金交易未及时核查挂失' },
    { score: 3, level: '中等', rule: '错过信息会影响部分任务或安排，需要额外处理，但无需改动主要计划，付出较小成本即可补救并完成原有目标', example: '工作材料填写有误需重新提交，仍可正常办理；未接同事来电需稍后回拨' },
    { score: 2, level: '低', rule: '错过信息仅造成轻微不便或较小利益损失，原有任务与安排仍可正常进行', example: '错过好友顺路代买咖啡询问；未领取最高立减 6 元的小额红包' },
    { score: 1, level: '极低', rule: '错过信息不会对任务、利益及后续安排产生实际影响，也无需额外处理', example: '刷卡进站后的“行程进行中”状态提示；未订阅的广告或剧集推送' }
  ],
  urgency: [
    { score: 5, level: '极高', window: '实时响应或 0 至 5 分钟', rule: '几乎没有等待余量，稍晚获知就可能失去有效处理机会', example: '实时来电；网约车 4 分钟到达；好友咖啡店排队询问代买' },
    { score: 4, level: '高', window: '超过 5 分钟至 1 小时', rule: '需要在较短时间内获知，继续等待可能无法完成准备或处理', example: '15 分钟后评审会开始；10 分钟内取餐；半小时内服药' },
    { score: 3, level: '中等', window: '超过 1 小时至 3 小时', rule: '具有明确的时间要求，但仍保留一定的安排余量', example: '2 小时后口腔复诊提醒；1.5 小时后眼镜需要充电' },
    { score: 2, level: '低', window: '超过 3 小时至 24 小时', rule: '可以推迟数小时获知，仍能保留信息的主要效用', example: '上午预告下午 5 小时后的周会；次日下午截止的复盘报告终审' },
    { score: 1, level: '极低', window: '超过 24 小时，或无时间限制', rule: '较长时间后获知，信息仍然具有基本相同的效用', example: '自动生成的会议语音纪要；无时限的物流中转更新或娱乐推荐' }
  ],
  preference: [
    { score: 5, level: '极高', ratio: '9—10 条 / 10 条', rule: '对该类信息具有持续关注意愿，即使没有明确处理要求，也希望了解几乎所有相关更新' },
    { score: 4, level: '高', ratio: '7—8 条 / 10 条', rule: '对该类信息较为关注，希望了解其中大部分内容' },
    { score: 3, level: '中等', ratio: '4—6 条 / 10 条', rule: '对该类信息具有一定关注度，需要根据具体发送者或内容决定是否查看' },
    { score: 2, level: '低', ratio: '2—3 条 / 10 条', rule: '对该类信息整体关注程度较低，仅希望了解少数特定内容' },
    { score: 1, level: '极低', ratio: '0—1 条 / 10 条', rule: '对该类信息几乎没有主动关注意愿，通常不希望在眼镜端看到' }
  ]
};

export const PREFERENCE_PRIORITY_RULES = [
  { step: '①', condition: '来自用户明确设置的特别关注联系人', target: '特别关注联系人偏好分', source: 'Q5-2', note: '不含用户专门开启“始终立即提醒”的强制紧急白名单（硬穿透直接跳过加权）' },
  { step: '②', condition: '属于用户主动订阅的账号、主题或栏目更新', target: '主动订阅内容偏好分', source: 'Q5-2', note: '若主动订阅来源推送纯商业推广内容，归属优先级留待阶段二真实案例检验' },
  { step: '③', condition: '属于未主动订阅的商业促销或营销推广信息', target: '营销推广内容偏好分', source: 'Q5-2', note: '用户已明确关闭的通知渠道直接遵循关闭设置，不再进入低偏好评分' },
  { step: '④', condition: '未匹配上述三项特殊情形', target: '所属 8 类通知业务的基础偏好分', source: 'Q5-1', note: '无法可靠识别发送者或内容特征时，默认采用所属业务类别基础偏好分' }
];

export const WEIGHT_REFERENCES = [
  {
    source: 'ISO/TS 16951:2021 §5.2',
    setting: '严重程度与紧迫性默认各取 1（1∶1 等权），允许依据实证数据确定权重系数',
    scene: '车载信息与控制系统消息优先级',
    adoption: '借鉴等权对照思想，以三维度等权（1/3∶1/3∶1/3）作为基础对照基线',
    boundary: '原标准面向驾驶安全且仅含二维，迁移至日常智能眼镜通知时调整时间尺度并纳入个人偏好。'
  },
  {
    source: '美国国家公路交通安全管理局（NHTSA，2007）',
    setting: '采用 1∶1 或 1∶2（后者更侧重紧迫性）',
    scene: '车辆碰撞与安全预警',
    adoption: '作为高时效场景下紧迫性权重偏高的理论参照方案',
    boundary: '安全碰撞预警场景强时效偏置，不能直接套用于日常混合型通知。'
  },
  {
    source: 'Citrix（US11314563B1，2022）',
    setting: '到期时间 35%、用户情境 30%、严重程度 25%、历史行为 10%',
    scene: '企业办公通知管理',
    adoption: '借鉴多维度显性加权的计算结构，不直接沿用其固定数值比例',
    boundary: '面向特定桌面办公企业产品，需在本研究场景下实证测定权重。'
  },
  {
    source: 'SoftBank（US20260288828A1，2026）',
    setting: '基础评分结合用户历史行为进行个性化权重调整',
    scene: '多应用消息管理',
    adoption: '佐证必须将用户个人偏好纳入通知综合价值评估体系',
    boundary: '专利未公开面向光学智能眼镜的权重实验数据。'
  },
  {
    source: '直接点数分配法 / 恒定总和法（Frontiers in Sustainability，2023，§3.2.3）',
    setting: '将固定总分 100 分按各维度对整体价值判断的影响大小直接分配，除以 100 得到个体权重',
    scene: '多准则决策分析主观赋权',
    adoption: '直接作为本研究阶段一的正式赋权操作方法；前置保留三维度定义与 1—5 分评分标准，以弥补该方法对评分范围考虑较弱的局限',
    boundary: '相比摆动赋权法更直观、作答负担更低，但三维度线性加权适用性及分级阈值仍需由阶段二真实通知评价进一步检验。'
  },
  {
    source: 'Edwards & Barron（1994）；英国政府 MCDA 指南；Patel 等（2024）',
    setting: '假设全最低基准 → 逐轮单选排序 → 首位赋 100 分相对估计 → 归一化',
    scene: '多准则决策分析与线上偏好权重问卷',
    adoption: '用于早期试填版方法参照（旧版预试记录已单独归档，不与新版直接点数分配数据混合统计）',
    boundary: '摆动赋权操作步骤较长、试填负担偏重，经导师建议收敛为更直观的 100 分直接点数分配法。'
  },
  {
    source: 'Alrashed 等（2019，WWW）',
    setting: '单向 1—5 分情境锚定量表；对照模型预测与用户标注重要度',
    scene: '电子邮件重要度评估',
    adoption: '借鉴逐级情境描述编写方式与阶段二人工标注对照逻辑',
    boundary: '原文将时间要求与阅读意愿混入单一重要度分，本研究将其剥离为三维度。'
  },
  {
    source: 'Weber 等（2018，MobileHCI；2019，MUM）',
    setting: '推迟高频时长 5 分钟（29.32%）、1 小时（16.88%）、30 分钟（14.99%）；重要性与紧迫性相关 r = 0.82',
    scene: '智能手机真实通知',
    adoption: '参考高频时长节点与双维高相关警示（本团队前期 70 条预实验 r = 0.959）',
    boundary: '推迟时长反映用户自主选择习惯，仅作紧迫性分档初始参考。'
  },
  {
    source: 'Cox 等（2020，HCI）',
    setting: '通过任务收益与处理期限（20 分钟 / 3 小时 / 24 小时）分离操纵重要性与紧迫性',
    scene: '电子邮件回复优先级实验',
    adoption: '借鉴两维分离操纵与 3 小时 / 24 小时时间档位',
    boundary: '原文证实紧迫线索会诱发优先回复低重要急件，印证两维必须分评。'
  },
  {
    source: 'Lin 等（2021，CHI）；Chang 等（2024，MobileHCI）',
    setting: '测量内容与发送者吸引力；探索按应用、发送者与内容自定义提醒偏好',
    scene: '智能手机通知排序与提醒管理',
    adoption: '支撑在 8 类基础业务之外补充特别关注联系人、主动订阅与营销推广三项特殊偏好',
    boundary: '两篇论文均未直接验证本研究提出的四步优先覆盖规则，需由阶段二检验。'
  }
];

export const ENGINEERING_LIMITS = [
  { platform: 'Android 营销标识', status: '有条件可用', detail: '提供 CATEGORY_PROMO 等通知类别字段，但高度依赖第三方应用开发者规范声明。' },
  { platform: 'Apple 通知转发（ANCS）', status: '部分受限', detail: '蓝牙通知协议提供来电、社交、日程等基础大类，不直接透传完整营销标签或个人偏好分类；且转发范围受 iOS 授权限制。' },
  { platform: '特别关注联系人', status: '需配套配置', detail: '需结合手机系统联系人权限、应用支持或眼镜配套应用端的主动白名单设置实现。' },
  { platform: '已关闭渠道与强制紧急白名单', status: '硬规则优先', detail: '已关闭渠道直接拦截，用户显式开启的强制紧急白名单直接穿透，均跳过三维度加权评分。' }
];

export const COGNITIVE_INTERVIEW_CHECKS = [
  { item: '重要性与紧迫性区分', criterion: '参与者能否用自己的话清晰解释两者差异，不将高紧迫混同于高重要' },
  { item: '个人偏好独立判断', criterion: '评价 Q5-1、Q5-2 时能否排除事项后果与时间限制；重点观察较少接触类别与“通话事件”的可评价性' },
  { item: '100 分直接分配理解', criterion: '能否结合前文 1—5 分评分标准独立分配 100 分，理解允许相同权重且合计须为 100 分' },
  { item: '整体作答体验与时长', criterion: '记录实际完成时长、出现停顿犹豫或反复回读的具体题项位置' }
];

// 来自《竞品案例补充库 (2).xlsx》主表（102 条）清洗抽选的 32 条阶段二候选素材池（用于研究检索与核查）
export const SAMPLE_CASES = [
  { id: 'S-01', orig: 'NOT-001', category: '系统与设备状态通知', special: '无', pSource: 'Q5-1', text: '系统通知｜眼镜电量仅剩 5%，即将自动关机', bg: '正在外出佩戴使用眼镜记录信息。', deadline: '约 5—10 分钟内关机', consequence: '关机后无法继续使用眼镜功能，未同步记录可能中断。' },
  { id: 'S-02', orig: 'NOT-003', category: '系统与设备状态通知', special: '无', pSource: 'Q5-1', text: '系统通知｜网络连接异常，请前往手机应用检查', bg: '日常佩戴中，手机在随身口袋内。', deadline: '下次使用联网同步功能前', consequence: '暂停接收联网同步消息，基础时间显示不受影响。' },
  { id: 'S-03', orig: 'NOT-002', category: '系统与设备状态通知', special: '无', pSource: 'Q5-1', text: '系统通知｜眼镜电量还剩 30%', bg: '身处室内且充电盒在包内，预计还可续航约 1.5 小时。', deadline: '1—2 小时内充电即可', consequence: '暂不影响当前使用。' },
  { id: 'S-04', orig: 'NOT-004', category: '系统与设备状态通知', special: '无', pSource: 'Q5-1', text: '系统通知｜配套控制戒指已断开连接', bg: '当前未使用戒指交互，也可直接通过镜腿触控替代。', deadline: '下次使用戒指前重连即可', consequence: '仅戒指快捷控制暂不可用。' },

  { id: 'C-01', orig: 'NOT-042', category: '日程提醒', special: '无', pSource: 'Q5-1', text: '日历｜家庭晚餐预约｜10 分钟后开始｜步行约 5 分钟到达餐厅', bg: '尚未离开当前位置，需步行前往餐厅。', deadline: '约 5 分钟内须动身出发', consequence: '迟到并可能导致订座超时取消。' },
  { id: 'C-02', orig: 'NOT-095', category: '日程提醒', special: '无', pSource: 'Q5-1', text: '日历｜17:30｜按时服药提醒', bg: '药品在随身包中，当前时间 17:30。', deadline: '建议半小时内服用', consequence: '漏服影响规律疗程，稍晚十余分钟影响较小。' },
  { id: 'C-03', orig: 'NOT-041', category: '日程提醒', special: '无', pSource: 'Q5-1', text: '日历｜口腔复诊预约｜今天 10:30—11:30｜市口腔医院', bg: '当前时间上午 08:30，提前 2 小时提醒，路程约 30 分钟。', deadline: '10:00 前出发即可', consequence: '错过须重新排队改约，但当下无需立即动身。' },
  { id: 'C-04', orig: 'NOT-044', category: '日程提醒', special: '无', pSource: 'Q5-1', text: '日历｜部门常规周会（视频会议）｜今天 14:00', bg: '当前时间上午 09:00，仅需线上旁听。', deadline: '下午 14:00 前入会即可', consequence: '上午暂不查看无即时影响。' },

  { id: 'W-01', orig: 'NOT-026', category: '工作消息与邮件', special: '无', pSource: 'Q5-1', text: '办公群｜项目负责人：10 分钟后开始评审会，大家开会前先核对界面方案第 3 页', bg: '您负责在评审会上就第 3 页内容发表核对意见。', deadline: '10 分钟内开会', consequence: '会前未核对可能导致讨论准备不足。' },
  { id: 'W-02', orig: 'NOT-025', category: '工作消息与邮件', special: '无', pSource: 'Q5-1', text: '办公群｜同事陈明：第三季度营销复盘报告已上传云盘，请于明天下午 5 点前完成终审', bg: '您是终审签字人之一，当前距截止约 24 小时。', deadline: '次日 17:00 前', consequence: '逾期会影响部门正式提交，但当下无需立即处理。' },
  { id: 'W-03', orig: 'NOT-097', category: '工作消息与邮件', special: '无', pSource: 'Q5-1', text: '办公应用｜会议语音记录助手：您有一篇新的会议纪要已生成', bg: '刚结束例会的自动语音转写已整理完毕并永久留存。', deadline: '无时间限制', consequence: '稍后或次日查阅不影响工作进度。' },
  { id: 'W-04', orig: 'NOT-086', category: '工作消息与邮件', special: '营销推广', pSource: 'Q5-2', text: '短信｜【云服务平台】2026 年度高校创意设计大赛开启报名，入围可获现金激励', bg: '平台群发的公开商业/赛事活动推广，未主动订阅。', deadline: '报名周期 30 天', consequence: '非工作任务要求，忽略无任何损失。' },

  { id: 'M-01', orig: 'NOT-011', category: '聊天消息与短信', special: '无', pSource: 'Q5-1', text: '微信｜项目协作群｜同事林涛 @你：发给客户的附件缺少你负责的数据表，5 分钟内要打包发送', bg: '只有您手头存有该份最新数据表格。', deadline: '5 分钟内发送', consequence: '延误对外正式交付时间。' },
  { id: 'M-02', orig: 'NOT-016', category: '聊天消息与短信', special: '特别关注联系人', pSource: 'Q5-2', text: '微信｜密友小周：我在楼下咖啡店正在排队，要不要帮你带一杯？', bg: '对方为您特别关注的好友，当前正在点单队伍中。', deadline: '约 3 分钟内回复', consequence: '错过仅是少一次顺路代买，无实质损失。' },
  { id: 'M-03', orig: 'NOT-014', category: '聊天消息与短信', special: '无', pSource: 'Q5-1', text: '微信｜朋友陈静：明天下午有空吗？一起去附近美术馆看新展吧', bg: '平时常联系的普通朋友发起次日休闲邀约。', deadline: '今晚睡前回复即可', consequence: '延迟数小时回复无明显影响。' },
  { id: 'M-04', orig: 'NOT-102', category: '聊天消息与短信', special: '无', pSource: 'Q5-1', text: '微信｜学院通知大群｜群成员分享链接：秋季新生定向赛开启报名，欢迎大家组队', bg: '上百人的公共通知群内转发的自愿参与活动链接。', deadline: '本周内自愿报名', consequence: '不查看无任何影响。' },

  { id: 'P-01', orig: 'NOT-031', category: '通话事件', special: '特别关注联系人', pSource: 'Q5-2', text: '电话来电｜家人（或直属上级）赵明宇｜呼入中', bg: '您设为特别关注的重要联系人发起实时语音来电。', deadline: '约 30—45 秒响铃窗口', consequence: '未接可能延误对方需即时沟通的事项。' },
  { id: 'P-02', orig: 'NOT-033', category: '通话事件', special: '无', pSource: 'Q5-1', text: '微信｜朋友小潘邀请你进行视频通话', bg: '熟悉的朋友日常发起视频通话，事先未预约时间。', deadline: '约 30—60 秒响铃窗口', consequence: '未接可稍后回拨或发文字解释。' },
  { id: 'P-03', orig: 'NOT-032', category: '通话事件', special: '无', pSource: 'Q5-1', text: '电话来电｜本地陌生号码（未存通讯录）｜呼入中', bg: '今日未预约快递上门、外卖配送或客服回访。', deadline: '约 30 秒响铃窗口', consequence: '可能为推销电话或未知联系，挂断后会留存未接记录。' },
  { id: 'P-04', orig: 'NOT-051', category: '通话事件', special: '无', pSource: 'Q5-1', text: '电话通知｜3 分钟前未接来电 1 通（来自同事）', bg: '通话响铃已经结束，当前为事后状态记录。', deadline: '无即时接通窗口，方便时回电即可', consequence: '延迟半小时回电通常不扩大影响。' },

  { id: 'T-01', orig: 'NOT-039', category: '交通与出行提醒', special: '无', pSource: 'Q5-1', text: '出行应用｜登机口变更：您乘坐的 MH608 次航班，登机口由 M01 变更为 M16', bg: '已在机场候机厅，距开始登机仅剩 15 分钟。', deadline: '15 分钟内步行至新登机口', consequence: '未及时获知可能走错区域甚至误机。' },
  { id: 'T-02', orig: 'NOT-040', category: '交通与出行提醒', special: '无', pSource: 'Q5-1', text: '打车应用｜网约车预计 4 分钟后到达 2 号上车点｜白色轿车｜车牌尾号 53AF', bg: '刚下单叫车，仍在建筑物内准备出门。', deadline: '4 分钟内到达上车点', consequence: '延迟可能产生等候费或被取消订单。' },
  { id: 'T-03', orig: 'NOT-047', category: '交通与出行提醒', special: '无', pSource: 'Q5-1', text: '出行应用｜今日航班提醒：MU6868，18:30 上海虹桥 2 号航站楼起飞', bg: '当前时间 12:00，距出发前往机场还有约 4 小时，您已知晓行程。', deadline: '16:00 前出发即可', consequence: '此刻暂不查看不影响登机。' },
  { id: 'T-04', orig: 'NOT-061', category: '交通与出行提醒', special: '无', pSource: 'Q5-1', text: '交通卡｜城市地铁互联互通卡｜刷卡进站成功，行程中', bg: '刚刚亲自刷卡过闸机进入地铁站，系统自动同步状态。', deadline: '无时间限制', consequence: '不查看完全不影响正常乘车出站。' },

  { id: 'L-01', orig: 'NOT-037', category: '消费与生活服务', special: '无', pSource: 'Q5-1', text: '支付通知｜账户新增一笔 4,500 元交易入账/扣款，点击核对详情', bg: '涉及较大额账户资金变动，需核实是否本人预期交易。', deadline: '当日内核对（若属异常需尽快挂失）', consequence: '若为异常交易未及时核查可能造成资金损失。' },
  { id: 'L-02', orig: 'NOT-038', category: '消费与生活服务', special: '无', pSource: 'Q5-1', text: '点餐提醒｜您的现磨咖啡已制作完成，请前往柜台凭码取餐', bg: '您在门店附近刚下单等候自提。', deadline: '建议 5—10 分钟内领取', consequence: '久置饮品变凉影响口感，无其他财产损失。' },
  { id: 'L-03', orig: 'NOT-084', category: '消费与生活服务', special: '营销推广', pSource: 'Q5-2', text: '支付平台｜限时立减红包发放中：10 分钟内到店使用最高减 6 元，逾期失效', bg: '平台随机推送的小额限时券，当前并无计划消费。', deadline: '10 分钟后过期', consequence: '错过仅少领少量优惠，无实质影响。' },
  { id: 'L-04', orig: 'NOT-053', category: '消费与生活服务', special: '无', pSource: 'Q5-1', text: '物流应用｜您有 2 个在途快递包裹更新了中转进度，点击查看', bg: '网购日用品处于正常运输途中，预计后天送达。', deadline: '无操作要求', consequence: '不查看不影响正常派送。' },

  { id: 'E-01', orig: 'NOT-093', category: '文化与休闲更新', special: '主动订阅内容', pSource: 'Q5-2', text: '视频平台｜您订阅的赛事频道更新：2026 总决赛实时战报，主队 2-0 率先取得赛点', bg: '您主动订阅了该赛事频道，比赛正在进行中。', deadline: '赛后看回放会降低实时观赛体验', consequence: '无现实事务损失，影响取决于个人关注程度。' },
  { id: 'E-02', orig: 'NOT-088', category: '文化与休闲更新', special: '主动订阅内容', pSource: 'Q5-2', text: '视频平台｜您关注的音乐创作者发布了新曲臻品音质版本', bg: '您主动订阅了该创作者更新，内容长期留存。', deadline: '无时间限制', consequence: '稍后或夜间查看无任何影响。' },
  { id: 'E-03', orig: 'NOT-083', category: '文化与休闲更新', special: '无', pSource: 'Q5-1', text: '资讯应用｜本地生活：杭州秋季菊花展正式开放，展期一个月', bg: '平台推送的同城休闲展览信息。', deadline: '展期持续一个月', consequence: '忽略无任何影响。' },
  { id: 'E-04', orig: 'NOT-090', category: '文化与休闲更新', special: '营销推广', pSource: 'Q5-2', text: '视频平台｜限时活动：参与抽奖赢取热门游戏角色皮肤', bg: '系统自动群发的娱乐推广，您未主动订阅。', deadline: '无迫切处理期限', consequence: '忽略无任何影响。' }
];
