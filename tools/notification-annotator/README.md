# 通知价值与介入时机动态辅助标注网页

用于结合“光学透视智能眼镜透明白边卡片规范”与“可替换第一人称真实场景背景图”，收集受试者对不同业务通知在具体场景下的重要性、紧急性与期望介入时机标注数据。

## 目录结构与素材放置位置

- **`assets/fonts/`**：请将 `PICO Sans SC` 字体文件（`.ttf` / `.otf` / `.woff2`）放入此目录。服务端启动后会自动检测并注册为页面首选字体（未放入时自动回退为本地清晰无衬线字体）。
- **`assets/icons/`**：请将你的彩色应用图标文件（`.png` / `.svg` / `.webp`，建议按 `40×40 px` 或更高分辨率正方形导出）放入此目录。建议文件命名与系统内置映射键一致：
  - `feishu`（飞书）、`wechat`（微信）、`dingtalk`（钉钉）、`phone`（电话/通话）、`sms`（短信/信息）、`calendar`（日程）、`mail`（邮件）、`umetrip`（航旅纵横）、`meituan`（美团）、`alipay`（支付宝）、`taobao`（淘宝，或 `shopping`）、`cainiao`（菜鸟）、`xiaohongshu`（小红书）、`douyin`（抖音）、`bilibili`（哔哩哔哩）、`iqiyi`（爱奇艺）、`health`（健康）、`system`（眼镜/系统状态）。
  - 未提供对应文件时，网页自动使用内置统一风格的彩色圆角矢量图标占位。
- **`assets/scenes/`**：存放场景背景图（支持 `.png` / `.jpg` / `.jpeg` / `.webp`）。预置了 `6` 类场景图（`social_meeting` 多人面对面交流、`restaurant_dining` 餐厅吃饭、`museum_visit` 博物馆参观、`desktop_assembly` 桌面装配产品、`warehouse_checking` 仓库核对货物、`corridor_walking` 走廊行走），也可在网页界面右上角直接上传替换。
- **`data/cases.json`**：通知样例数据源（已从 `outputs/visual-card-decisions/codex_summary.json` 整理导出 `116` 条眼镜端展示通知，可直接编辑筛选子集或中文本土化改写）。
- **`exports/`**：自动保存标注记录（`annotations.jsonl`）及可直接用 Excel 打开的统计结果（`annotations.csv`）。

## 启动方法

在仓库根目录或本目录下运行（无需安装额外依赖，需要 Node.js 20+）：

```sh
node tools/notification-annotator/server.mjs
```

然后在浏览器访问：`http://127.0.0.1:5188`
