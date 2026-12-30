import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TOOL_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(TOOL_ROOT, '..', '..');

const MD_PATH = path.join(
  REPO_ROOT,
  'A5-外部通知介入时机研究与设计策略_重构版',
  'A5-1阶段二_真实通知价值评价实验材料（70条正式版）.md'
);
const FINAL_FIGMA_PATH =
  process.env.FINAL_FIGMA_JSON ||
  'C:/Users/张雨欣/.gemini/antigravity/brain/04d6c63a-4530-43cc-bc40-edcf1db556ce/scratch/cards-70-final.json';
const SYNCED_PREV_PATH =
  'C:/Users/张雨欣/.gemini/antigravity/brain/04d6c63a-4530-43cc-bc40-edcf1db556ce/scratch/cards-70-synced.json';
const LUCIDE_PATH =
  'C:/Users/张雨欣/.gemini/antigravity/brain/04d6c63a-4530-43cc-bc40-edcf1db556ce/scratch/lucide-svgs.json';
const BRAND_6_PATH =
  'C:/Users/张雨欣/.gemini/antigravity/brain/04d6c63a-4530-43cc-bc40-edcf1db556ce/scratch/replace-6-svgs.json';
const SYS_CAL_PATH =
  'C:/Users/张雨欣/.gemini/antigravity/brain/04d6c63a-4530-43cc-bc40-edcf1db556ce/scratch/system-calendar.svg';

const CAT_META = {
  C: { key: 'schedule', code: 'C', name: '日程提醒', source: '设备原生' },
  S: { key: 'system', code: 'S', name: '系统与设备状态通知', source: '设备原生' },
  W: { key: 'work', code: 'W', name: '工作消息与邮件', source: '第三方镜像' },
  M: { key: 'chat', code: 'M', name: '聊天消息与短信', source: '第三方镜像' },
  P: { key: 'call', code: 'P', name: '通话事件', source: '第三方镜像' },
  T: { key: 'travel', code: 'T', name: '交通与出行提醒', source: '第三方镜像' },
  L: { key: 'life', code: 'L', name: '消费与生活服务', source: '第三方镜像' },
  E: { key: 'culture', code: 'E', name: '文化与休闲更新', source: '第三方镜像' }
};

const ICON_FILE_MAP = {
  'feishu.png': 'assets/icons/feishu.png',
  'mail.png': 'assets/icons/mail.png',
  'sms.png': 'assets/icons/sms.png',
  'dingtalk.png': 'assets/icons/dingtalk.png',
  'wechat.png': 'assets/icons/wechat.png',
  'phone.png': 'assets/icons/phone.png',
  'umetrip.png': 'assets/icons/umetrip.png',
  'xiaomi card.png': 'assets/icons/xiaomi-card.png',
  'cainiao.png': 'assets/icons/cainiao.png',
  'alipay.png': 'assets/icons/alipay.png',
  'taobao.png': 'assets/icons/taobao.png',
  'meituan.png': 'assets/icons/meituan.png',
  'bilibili.png': 'assets/icons/bilibili.png',
  'iqiyi.png': 'assets/icons/iqiyi.png',
  'douyin.png': 'assets/icons/douyin.png'
};

function parseMarkdown(md) {
  const displayMap = new Map();
  const metaMap = new Map();
  const lines = md.split(/\r?\n/);
  let section = 0;

  for (const raw of lines) {
    const line = raw.trim();
    if (line.startsWith('## 三、')) section = 3;
    else if (line.startsWith('## 四、')) section = 4;
    else if (line.startsWith('## 五、')) section = 5;

    if (!line.startsWith('|')) continue;
    const cols = line.split('|').slice(1, -1).map((s) => s.trim());
    if (cols.length < 4 || !/^[CSWMPTLE]-\d{2}$/.test(cols[0])) continue;

    if (section === 3) {
      displayMap.set(cols[0], {
        id: cols[0],
        group: cols[1],
        mdCardText: cols[2],
        context: cols[3]
      });
    } else if (section === 4 && cols.length >= 11) {
      const sampleType = cols[4].replace(/\*\*/g, '').trim();
      const prefRaw = cols[5];
      let prefRule = 'base';
      if (prefRaw.includes('特别关注')) prefRule = 'vip_contact';
      else if (prefRaw.includes('主动订阅')) prefRule = 'subscribed';
      else if (prefRaw.includes('营销推广')) prefRule = 'promo';
      const sourceNature = cols[3].includes('补充 D') || cols[2].startsWith('SUP-') ? '补充' : '原库';

      metaMap.set(cols[0], {
        origId: cols[2],
        sourceNature,
        sourceDetail: cols[3].replace(/\*\*/g, ''),
        sampleType,
        prefLabel: prefRaw,
        prefRule,
        waitCalc: cols[6],
        preI: Number(cols[7]),
        preU: Number(cols[8]),
        quadrant: cols[9],
        reuseScope: cols[10]
      });
    }
  }
  return { displayMap, metaMap };
}

const mdText = fs.readFileSync(MD_PATH, 'utf8');
const finalFigma = JSON.parse(fs.readFileSync(FINAL_FIGMA_PATH, 'utf8'));
const prevSynced = JSON.parse(fs.readFileSync(SYNCED_PREV_PATH, 'utf8'));
const prevById = new Map(prevSynced.cards.map((c) => [c.id, c]));
const lucideSvgs = JSON.parse(fs.readFileSync(LUCIDE_PATH, 'utf8'));
const brand6 = JSON.parse(fs.readFileSync(BRAND_6_PATH, 'utf8'));
const systemCalendarSvg = fs.readFileSync(SYS_CAL_PATH, 'utf8').trim();

const EXTRA_SVGS = {
  'battery-warning': '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#FF9F0A" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 17h.01"/><path d="M10 7v6"/><path d="M14 6h2a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2"/><path d="M22 11v2"/><path d="M6 18H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h2"/></svg>',
  'plane': '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/></svg>',
  'shopping-bag': '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>',
  'system-calendar': systemCalendarSvg,
  'brand-wecom': brand6['M-03'].svg,
  'brand-didi': brand6['T-02'].svg,
  'brand-12306': brand6['T-05'].svg,
  'brand-wechat-pay': brand6['L-04'].svg,
  'brand-stresswatch': brand6['L-10'].svg,
  'brand-xianyu': brand6['L-11'].svg
};

const BRAND_CARD_SVG_MAP = {
  'M-03': { svgKey: 'brand-wecom', label: '企业微信' },
  'T-02': { svgKey: 'brand-didi', label: '滴滴出行' },
  'T-05': { svgKey: 'brand-12306', label: '铁路 12306' },
  'L-04': { svgKey: 'brand-wechat-pay', label: '微信支付' },
  'L-10': { svgKey: 'brand-stresswatch', label: 'StressWatch' },
  'L-11': { svgKey: 'brand-xianyu', label: '闲鱼' }
};

const { displayMap, metaMap } = parseMarkdown(mdText);

const cases = finalFigma.cards.map((card) => {
  const id = card.id;
  const prefix = id[0];
  const cat = CAT_META[prefix];
  const disp = displayMap.get(id);
  const meta = metaMap.get(id);
  const prev = prevById.get(id);
  if (!disp || !meta) {
    throw new Error(`Missing markdown entry for ${id}`);
  }

  let iconRender;
  if (prefix === 'C') {
    iconRender = { type: 'svg', size: 40, svgKey: 'system-calendar', label: id === 'C-04' ? '系统日程' : '系统日历' };
  } else if (BRAND_CARD_SVG_MAP[id]) {
    const b = BRAND_CARD_SVG_MAP[id];
    iconRender = { type: 'svg', size: 40, svgKey: b.svgKey, label: b.label };
  } else if (prev?.icon?.kind === 'lucide' && prev.icon.lucideName) {
    iconRender = { type: 'svg', size: 32, svgKey: prev.icon.lucideName, label: prev.icon.label };
  } else if (prev?.icon?.sourceNodeId === '177:123') {
    iconRender = { type: 'svg', size: 32, svgKey: 'battery-warning', label: '设备低电量' };
  } else if (prev?.icon?.sourceNodeId === '178:505') {
    iconRender = { type: 'svg', size: 32, svgKey: 'plane', label: '航班提醒' };
  } else if (prev?.icon?.sourceNodeId === '22:547') {
    iconRender = { type: 'svg', size: 32, svgKey: 'shopping-bag', label: '二手平台' };
  } else if (prev?.icon?.sourceName && ICON_FILE_MAP[prev.icon.sourceName]) {
    iconRender = {
      type: 'img',
      size: 40,
      src: ICON_FILE_MAP[prev.icon.sourceName],
      label: card.icon?.containerName?.replace(/^图标\s*\/\s*/, '') || prev.icon.label
    };
  } else {
    throw new Error(`Unmapped icon for ${id}: ${JSON.stringify(card.icon)}`);
  }

  const layers = (card.layers || []).map((t) => ({
    name: t.name,
    text: t.text,
    fontFamily: t.fontFamily,
    fontStyle: t.fontStyle,
    fontSize: t.fontSize,
    lineHeightPx: t.lineHeightPx,
    letterSpacingPercent: Number((t.letterSpacingPercent ?? 0).toFixed(3)),
    opacity: Number((t.opacity ?? 1).toFixed(2))
  }));

  const layout =
    card.hasDivider ? 'D_DIV' :
    layers.some((l) => l.name.startsWith('结构行')) ? 'D' :
    layers.length === 1 ? 'A' :
    layers.length === 2 ? (layers[0].name === 'body' ? 'A_SUB' : 'B') :
    layers.some((l) => l.name === 'meta') ? 'B_SUB' : 'C';

  return {
    id,
    nodeId: card.nodeId,
    group: disp.group,
    categoryCode: cat.code,
    categoryKey: cat.key,
    categoryName: cat.name,
    categorySource: cat.source,
    layout,
    width: card.width,
    cornerRadius: card.cornerRadius,
    strokeWeight: card.strokeWeight,
    padding: card.paddingTop,
    itemSpacing: card.itemSpacing,
    contentSpacing: card.contentSpacing,
    hasDivider: Boolean(card.hasDivider),
    dividerIndex: card.dividerIndex ?? -1,
    icon: {
      ...iconRender,
      needsReplacement: false,
      placeholderFor: null
    },
    layers,
    cardPlainText: layers.map((l) => l.text).join('｜'),
    mdCardText: disp.mdCardText,
    context: disp.context,
    origId: meta.origId,
    sourceNature: meta.sourceNature,
    sourceDetail: meta.sourceDetail,
    sampleType: meta.sampleType,
    prefLabel: meta.prefLabel,
    prefRule: meta.prefRule,
    waitCalc: meta.waitCalc,
    preI: meta.preI,
    preU: meta.preU,
    quadrant: meta.quadrant,
    reuseScope: meta.reuseScope
  };
});

if (cases.length !== 70) {
  throw new Error(`Expected 70 cases, got ${cases.length}`);
}

const outContent = `// 自动同步自 Figma 214:358 终稿快照（cards-70-final.json）与《A5-1阶段二_真实通知价值评价实验材料（70条正式版）.md》
// 共 70 条正式实验材料，100% 1:1 还原 Figma 尺寸、字体（PICO Sans SC）与图标，严禁虚构未完成实验结果

export const SYNC_META = {
  figmaFileKey: "bjWQ0nvvS7eTeC0e766zRu",
  figmaSectionId: "214:358",
  totalCases: 70,
  standardCases: 65,
  boundaryCases: 5,
  originalCorpusCases: 67,
  supplementCases: 3,
  allPicoFont: ${cases.every((c) => c.layers.every((l) => l.fontFamily === 'PICO Sans SC'))},
  pendingIconCount: 0
};

export const CARD_SVGS = ${JSON.stringify({ ...lucideSvgs, ...EXTRA_SVGS }, null, 2)};

export const STAGE2_CASES = ${JSON.stringify(cases, null, 2)};
`;

fs.mkdirSync(path.join(TOOL_ROOT, 'public'), { recursive: true });
fs.writeFileSync(path.join(TOOL_ROOT, 'public', 'cases-data.js'), outContent, 'utf8');
console.log(
  `Generated public/cases-data.js (FINAL 1:1): ${cases.length} cases, ` +
    `allPicoFont=${cases.every((c) => c.layers.every((l) => l.fontFamily === 'PICO Sans SC'))}, ` +
    `pendingIcons=0`
);
