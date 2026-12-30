import { onCardSwipe } from './swipe.js';

// 设备端布局规则见 glasses-display 的 CardStyle.java 和 CardLayout.java。
const cardStyle = {
  width: 422,
  padding: 20,
  contentWidth: 382,
  radius: 30,
  gap: 4,
  backgroundOpacity: Math.round(0.28 * 255) / 255,
  title: { size: 21, weight: 700, lineHeight: 31.5, color: '#ccc' },
  body: { size: 28, weight: 400, lineHeight: 42, color: '#fff', maxLines: 7 },
};

const cardList = document.querySelector('#card');
const titleInput = document.querySelector('#title');
const bodyInput = document.querySelector('#body');
const textEditor = document.querySelector('#text-editor');
const importInput = document.querySelector('#import');
const imagesInput = document.querySelector('#images');
const importError = document.querySelector('#import-error');
const download = document.querySelector('#download');
const status = document.querySelector('#status');
const previous = document.querySelector('#previous');
const next = document.querySelector('#next');
const position = document.querySelector('#position');
const display = document.querySelector('#display');
const measure = document.querySelector('#measure');
const ctx = display.getContext('2d');
const segments = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' });
const encoder = new TextEncoder();
const cards = [];
let selected = 0;
let fontStatus = 'loading';

function setTextStyle(style) {
  const font = `${style.weight} ${style.size}px "PICO Sans SC"`;
  const letterSpacing = `${style.size * 0.002}px`;
  ctx.font = font;
  ctx.letterSpacing = letterSpacing;
  measure.style.font = font;
  measure.style.letterSpacing = letterSpacing;
  ctx.fillStyle = style.color;
}

function ellipsize(text) {
  let visible = '';
  for (const { segment } of segments.segment(text.trimEnd())) {
    if (ctx.measureText(`${visible}${segment}…`).width > cardStyle.contentWidth) break;
    visible += segment;
  }
  return `${visible.trimEnd()}…`;
}

function wrapBody(text) {
  const lines = [];
  const range = document.createRange();
  for (const paragraph of text.split('\n')) {
    if (lines.length === cardStyle.body.maxLines) return { lines, truncated: true };
    measure.textContent = paragraph;
    let start = 0;
    let lineTop;
    for (const { index, segment } of segments.segment(paragraph)) {
      range.setStart(measure.firstChild, index);
      range.setEnd(measure.firstChild, index + segment.length);
      const top = range.getBoundingClientRect().top;
      if (lineTop !== undefined && top !== lineTop) {
        lines.push(paragraph.slice(start, index).trimEnd());
        if (lines.length === cardStyle.body.maxLines) return { lines, truncated: true };
        start = index;
      }
      lineTop = top;
    }
    lines.push(paragraph.slice(start).trimEnd());
  }
  return { lines, truncated: false };
}

function drawFrame(left, top, height) {
  const { width, radius, backgroundOpacity } = cardStyle;
  ctx.fillStyle = `rgba(255, 255, 255, ${backgroundOpacity})`;
  ctx.beginPath();
  ctx.roundRect(left, top, width, height, radius);
  ctx.fill();

  const gradient = ctx.createLinearGradient(left + 0.0915 * width, top, left + 0.7215 * width, top + 1.0455 * height);
  gradient.addColorStop(0.08, 'rgba(255, 255, 255, 0.35)');
  gradient.addColorStop(0.20, 'rgba(255, 255, 255, 0.15)');
  gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.strokeStyle = gradient;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(left + 1, top + 1, width - 2, height - 2, radius - 1);
  ctx.stroke();
}

function drawLines(lines, x, top, style) {
  setTextStyle(style);
  const { fontBoundingBoxAscent, fontBoundingBoxDescent } = ctx.measureText('国');
  const baseline = top + (style.lineHeight + fontBoundingBoxAscent - fontBoundingBoxDescent) / 2;
  lines.forEach((line, index) => ctx.fillText(line, x, baseline + index * style.lineHeight));
}

function validate({ title, body }) {
  if (!title.trim() || title.length > 200 || /[\r\n]/u.test(title)) return '请输入单行标题，最多 200 个字符。';
  if (!body.trim() || encoder.encode(body).length > 15000) return '请输入正文，最多 15,000 字节。';
  return '';
}

async function readImage(name, blob) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    throw new Error(`无法读取图片 ${name}。`);
  }
  const width = Math.min(Math.max(bitmap.width, 100), 600, Math.floor(display.height * bitmap.width / bitmap.height));
  if (width < 100) {
    bitmap.close();
    throw new Error(`图片 ${name} 的宽高比超出单眼画布支持的范围。`);
  }
  return { name, bitmap, width };
}

function drawImage({ name, bitmap, width }) {
  const height = width * bitmap.height / bitmap.width;
  ctx.drawImage(bitmap, (display.width - width) / 2, (display.height - height) / 2, width, height);
  display.setAttribute('aria-label', `眼镜画面中的图片卡片 ${name}`);
  status.textContent = `${width} × ${Math.round(height)} px · ${name}`;
  download.disabled = false;
}

function render() {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, display.width, display.height);
  download.disabled = true;
  display.setAttribute('aria-label', '眼镜画面为空');
  const card = cards[selected];
  if (card.bitmap) {
    drawImage(card);
    return;
  }
  const { title, body } = card;
  const error = validate(card);
  if (fontStatus !== 'ready' || error) {
    status.textContent = fontStatus === 'loading' ? '正在加载显示端字体…'
      : fontStatus === 'failed' ? '显示端字体加载失败，请检查仓库子模块。' : error;
    return;
  }

  setTextStyle(cardStyle.title);
  const titleTruncated = ctx.measureText(title).width > cardStyle.contentWidth;
  const visibleTitle = titleTruncated ? ellipsize(title) : title;
  setTextStyle(cardStyle.body);
  const { lines, truncated } = wrapBody(body.replaceAll('\r\n', '\n'));
  if (truncated) lines[lines.length - 1] = ellipsize(lines.at(-1));

  const { width, padding, gap } = cardStyle;
  const height = 2 * padding + cardStyle.title.lineHeight + gap + cardStyle.body.lineHeight * lines.length;
  const left = (display.width - width) / 2;
  const top = (display.height - height) / 2;
  drawFrame(left, top, height);
  drawLines([visibleTitle], left + padding, top + padding, cardStyle.title);
  drawLines(lines, left + padding, top + padding + cardStyle.title.lineHeight + gap, cardStyle.body);

  const details = [`正文 ${lines.length} 行`];
  if (titleTruncated) details.push('标题已截断');
  if (truncated) details.push('正文已截断');
  status.textContent = details.join(' · ');
  display.setAttribute('aria-label', `${visibleTitle}　${lines.join(' ')}`);
  download.disabled = false;
}

function updateOption() {
  const { name, title } = cards[selected];
  cardList.options[selected].textContent = `${selected + 1}. ${(name ?? title.trim()).slice(0, 30) || '未命名卡片'}`;
}

function select(index) {
  selected = index;
  cardList.selectedIndex = index;
  titleInput.value = cards[index].title ?? '';
  bodyInput.value = cards[index].body ?? '';
  textEditor.hidden = Boolean(cards[index].bitmap);
  previous.disabled = index === 0;
  next.disabled = index === cards.length - 1;
  position.textContent = `${index + 1} / ${cards.length}`;
  render();
}

function advance(direction) {
  const index = selected + direction;
  if (index >= 0 && index < cards.length) select(index);
}

function appendCards(newCards) {
  const start = cards.length;
  for (const card of newCards) {
    cards.push(card);
    selected = cards.length - 1;
    cardList.add(new Option());
    updateOption();
  }
  select(start);
}

function readCards(text) {
  const data = JSON.parse(text.replace(/^\uFEFF/u, ''));
  const list = Array.isArray(data) ? data : data?.cards;
  if (!Array.isArray(list) || !list.length) throw new Error('请导入包含至少一张卡片的 JSON 文件。');
  return list.map((card, index) => {
    if (typeof card?.title !== 'string' || typeof card.body !== 'string') {
      throw new Error(`第 ${index + 1} 张卡片需要填写文本标题和正文。`);
    }
    const error = validate(card);
    if (error) throw new Error(`第 ${index + 1} 张卡片：${error}`);
    return { title: card.title, body: card.body };
  });
}

measure.style.width = `${cardStyle.contentWidth}px`;
ctx.direction = 'ltr';

try {
  const response = await fetch('./imported-cards.json');
  if (!response.ok) throw new Error();
  const saved = await response.json();
  const imported = await Promise.all(saved.map(async ({ name, url }) => {
    const image = await fetch(url);
    if (!image.ok) throw new Error();
    return readImage(name, await image.blob());
  }));
  if (imported.length) appendCards(imported);
} catch {
  importError.textContent = '本地图片卡片加载失败，请重新导入 PNG。';
  importError.hidden = false;
}
if (!cards.length) appendCards([{ title: '日程提醒', body: '图书馆还有 15 分钟闭馆。离开前请带好随身物品。' }]);

cardList.addEventListener('change', () => select(cardList.selectedIndex));
previous.addEventListener('click', () => advance(-1));
next.addEventListener('click', () => advance(1));
onCardSwipe(display, advance);
titleInput.addEventListener('input', () => {
  cards[selected].title = titleInput.value;
  updateOption();
  render();
});
bodyInput.addEventListener('input', () => {
  cards[selected].body = bodyInput.value;
  render();
});
document.querySelector('#add').addEventListener('click', () => {
  appendCards([{ title: '', body: '' }]);
  titleInput.focus();
});
importInput.addEventListener('change', async () => {
  const file = importInput.files[0];
  if (!file) return;
  importError.hidden = true;
  importInput.value = '';
  try {
    appendCards(readCards(await file.text()));
  } catch (error) {
    importError.textContent = error instanceof SyntaxError ? '文件格式有误，请导入有效的 JSON。' : error.message;
    importError.hidden = false;
  }
});
imagesInput.addEventListener('change', async () => {
  const files = Array.from(imagesInput.files);
  if (!files.length) return;
  importError.hidden = true;
  imagesInput.value = '';
  const loaded = [];
  try {
    for (const file of files) {
      if (!/\.png$/iu.test(file.name)) throw new Error('请选择 PNG 图片。');
      loaded.push(await readImage(file.name.slice(0, -4), file));
    }
    appendCards(loaded);
  } catch (error) {
    for (const { bitmap } of loaded) bitmap.close();
    importError.textContent = error.message;
    importError.hidden = false;
  }
});
download.addEventListener('click', () => {
  const card = cards[selected];
  const name = (card.name ?? card.title).trim().replace(/[<>:"/\\|?*\u0000-\u001f]/gu, '_').slice(0, 80);
  const link = document.createElement('a');
  link.download = `${name || '眼镜卡片'}.png`;
  link.href = display.toDataURL('image/png');
  link.click();
});

try {
  const fonts = await Promise.all([document.fonts.load('400 28px "PICO Sans SC"'), document.fonts.load('700 21px "PICO Sans SC"')]);
  fontStatus = fonts.every(faces => faces.length) ? 'ready' : 'failed';
} catch {
  fontStatus = 'failed';
}
render();
