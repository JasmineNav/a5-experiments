# a5-experiments

A5 实验程序总仓（课题组主仓：[zjut-id-research/a5-experiments](https://github.com/zjut-id-research/a5-experiments)；镜像同步：[JasmineNav/a5-experiments](https://github.com/JasmineNav/a5-experiments)）。

---

## 新电脑快速拉取与复现指南

本仓库依赖眼镜共享显示端通讯包 `vendor/glasses-display`（Git Submodule，指向私有仓库 [zjut-id-research/glasses-display](https://github.com/zjut-id-research/glasses-display)，固定版本 `v2.4.1`，提交 `c618242`，APK 校验值统一锁定在 [display-release.json](display-release.json)）。

### 1. 环境准备

- **Node.js 24+**（含 npm，直接运行 `.ts`，无需编译）
- **Git** 与 **GitHub CLI (`gh`)**（https://cli.github.com）
- **Android Platform-Tools (`adb`)**（仅连接雷鸟真机眼镜时需要；将其加入系统 `PATH`，或放到仓库内 `.a5-local/android/platform-tools/`）

### 2. 登录 GitHub 并连同子模块拉取

新电脑请先使用**具备 `zjut-id-research` 组织权限的 GitHub 账号**登录 `gh`（克隆私有主仓、拉取 `vendor/glasses-display` 子模块及自动下载显示端 APK 都需要该凭据）：

```bash
gh auth login
# 交互选项：GitHub.com -> HTTPS -> 允许 gh 作为 Git 凭据管理器

git clone --recurse-submodules https://github.com/zjut-id-research/a5-experiments.git
cd a5-experiments
git submodule update --init --recursive
npm ci
```

> 若从镜像仓库拉取，将上方 URL 替换为 `https://github.com/JasmineNav/a5-experiments.git` 即可；`vendor/glasses-display` 子模块仍从 `zjut-id-research/glasses-display` 拉取，因此同样需要先完成 `gh auth login`。

### 3. 一键校验安装完整性

```bash
npm run check                                           # 全部工作区 typecheck + test + doctor + 启动器测试
node --test tools/a5-stage3-workbench/tests/workbench.test.ts
node --test tools/a5-stage3-sl-workbench/tests/workbench.test.ts
node --test tools/a5-stage3-dynamic-hub/tests/hub.test.ts
```

### 4. 雷鸟 X3 Pro 真机整备（Mock 演练可跳过）

1. **安装眼镜显示端 APK（`v2.4.1`）**：运行 `npm run launcher`（Windows 可双击 `a5-experiments.bat`，macOS 双击 `a5-experiments.command`）→ 选择 `f5-sh-pilot` → `1 start`，启动器会自动通过已登录的 `gh` 从私有 Release 下载校验 `glasses-display-2.4.1-debug.apk` 并推送安装（离线环境也可手动将 APK 放入 `artifacts/glasses-display-2.4.1-debug.apk`）。
2. **USB 与无线 ADB**：
   - 静态实验（SH / SL）：USB 连接雷鸟 X3 Pro 并授权调试后，真机启动脚本会自动探测首个在线 ADB 设备，也可提前设置 `set A5_GLASSES_SERIAL=<设备序列号>`。
   - 动态无线实验（Dynamic Hub / MH / ML）：先用 USB 连眼镜执行 `adb tcpip 5555`，查看眼镜局域网 IP 后设置 `set A5_GLASSES_SERIAL=<眼镜IP>:5555` 再启动。

---

## 实验程序总览与启动方式

### 一、阶段三正式实验工作台（`tools/a5-stage3-*`，当前主线）

所有阶段三工作台共用根目录 `npm ci` 依赖（含 `@lab/glasses-display`），在仓库根目录运行或直接双击各自目录内的 `.bat` 脚本启动（均支持自动探测 `PATH` 中的 `adb`，无需改动代码）：

| 实验工作台 | 目录 | 默认端口 | 主要入口 | Windows 一键启动脚本 |
| --- | --- | --- | --- | --- |
| **SH 静态高负荷** | `tools/a5-stage3-workbench` | `5193` | `/admin`、`/sh` | `start-sh-device.bat`（真机）/ `start-sh-mock.bat`（模拟） |
| **SL 静态低负荷** | `tools/a5-stage3-sl-workbench` | `5195` | `/admin`、`/sl` | `start-sl-device.bat`（真机）/ `start-sl-mock.bat`（模拟） |
| **动态高低负荷统一整合台（推荐动态主入口）** | `tools/a5-stage3-dynamic-hub` | `5199` | `/admin`、`/mobile`、`/exhibit` | `start-dynamic-hub-device.bat` / `start-dynamic-hub-mock.bat` |
| **MH 动态高负荷（2-back）独立台** | `tools/a5-stage3-mh-2back-workbench` | `5199` | `/admin`、`/mobile` | `start-mh-2back-device.bat` / `start-mh-2back-mock.bat` |
| **动态统一工作台（ML+MH）** | `tools/a5-stage3-dynamic-workbench` | `5198` | `/admin`、`/mobile`、`/exhibit` | `start-dynamic-device.bat` / `start-dynamic-mock.bat` |
| **MH / ML 动态独立工作台** | `tools/a5-stage3-mh-workbench`、`tools/a5-stage3-ml-workbench` | `5197` / `5196` | `/admin` | `start-mh-device.bat` / `start-ml-device.bat`（及对应 `mock.bat`） |
| **动态展品素材 / SH UX 变体** | `tools/a5-stage3-dynamic-assets`、`tools/a5-stage3-workbench-ux` | — / `5193` | 供动态工作台引用 / `/admin` | — / `node tools/a5-stage3-workbench-ux/src/server.ts` |

命令行启动示例（macOS / Linux / Windows 通用）：

```bash
# Mock 模拟演练（无需连接眼镜）
A5_GLASSES_MODE=mock node tools/a5-stage3-workbench/src/server.ts
A5_GLASSES_MODE=mock node tools/a5-stage3-sl-workbench/src/server.ts
A5_GLASSES_MODE=mock node tools/a5-stage3-dynamic-hub/src/server.ts
```

### 二、眼镜实机操控与保活配套

| 工具 / 文档 | 目录 | 说明 |
| --- | --- | --- |
| **雷鸟眼镜操控台** | [a5-glasses-console](a5-glasses-console/README.md) | 电脑与平板实时监控/遥控眼镜画面（双击 `启动眼镜操控台.bat`，需自备 `scrcpy` 置于 `.a5-local/scrcpy`） |
| **眼镜连接与保活技术包** | [眼镜连接与保活技术包](眼镜连接与保活技术包/README.md) | 雷鸟连接保活思路、排障手册、源码参考与诊断脚本 |

### 三、调研问卷、评估与标注实验程序（`tools/`）

进入对应目录运行 `node server.mjs`（若启用云端 Vercel Blob 需先在该目录执行 `npm install` 并配置本地 `.env.local`；本地离线采集自动写入各自目录的 `exports/`）：

- `tools/a5-stage2-survey` — A5 阶段二场景问卷
- `tools/a5-swing-survey` — A5 摇摆场景问卷
- `tools/a5-value-eval` — A5 通知价值评估与编码工具
- `tools/a6-presentation-survey` — A6 呈现方式调研问卷
- `tools/notification-annotator` — 通知价值与介入时机辅助标注网页（详见目录内 `README.md`）
- `tools/proactive-annotator` — 主动服务介入时机标注网页

### 四、核心工作区与早期 Pilot / 正式分项（`f5-*-pilot` & `packages/`）

| 实验 | 场景 | 版本 / 独立入口 |
| --- | --- | --- |
| [f5-sh-pilot](f5-sh-pilot/README.md) | SH 静态高负荷 | Pilot（5173）、`pilot3`（5176）、`shformal`（5179） |
| [f5-sl-pilot](f5-sl-pilot/README.md) | SL 静态低负荷 | Pilot（5174）、`pilot3sl`（5177）、`sl1117`（5180） |
| [f5-mh-pilot](f5-mh-pilot/README.md) | MH 动态高负荷 | `pilot4mh`（5178）、`mh1118/1119`（5181，含预生成播报音频） |
| [f5-ml-pilot](f5-ml-pilot/README.md) | ML 动态低负荷 | `ml1120`（5182，寻路 + 眼镜信息 + 平板构建） |

| 公共包 | 内容 |
| --- | --- |
| [@a5/glasses](packages/a5-glasses) | 眼镜通信：契约、Mock 与共享显示端实验适配器、卡片预览工具；设备能力和 APK 统一来自 `vendor/glasses-display`。 |
| [@a5/desktop](packages/a5-desktop) | 静态桌面模拟：状态机、存储、导出、被试端与后台页。SH、SL 共用；分项差异由各自的 `config/experiment.json` 与 `content/tasks.json` 声明。 |

---

## 启动器与常用工作区命令

安装 Node.js 24+ 后，双击 `a5-experiments.command`（macOS）或 `a5-experiments.bat`（Windows），或运行 `npm run launcher`。先选择实验，再输入数字或指令：

`1 start [端口]` 启动 · `2 stop` 停止 · `3 restart` 重启 · `4 status` 状态 · `5 open` 打开后台 · `6 logs` 日志 · `7 check` 检查 · `8 doctor` 自检 · `i install` 安装依赖（npm ci） · `0 back` 返回 · `q quit` 退出（服务继续运行）

启动器只管理由它自己启动的服务，状态和日志保存在 `.launcher/<实验>/`。Windows 与 macOS 选择 SH 或 SL 的 `1` 启动或 `3` 重启先进入真机后台；`4` 可核对实际模式和连接状态；`9/mock` 是显式模拟入口。

```bash
npm run start --workspace=f5-sh-pilot          # SH 后台 http://127.0.0.1:5173/admin
npm run start:shformal --workspace=f5-sh-pilot # SH 正式入口 http://127.0.0.1:5179/admin
npm run start --workspace=f5-sl-pilot          # SL 后台 http://127.0.0.1:5174/admin
npm run start --workspace=f5-mh-pilot          # MH 后台 http://127.0.0.1:5178/admin
npm run start --workspace=f5-ml-pilot          # ML 后台 http://127.0.0.1:5182/admin
```

---

## 数据安全、换行符与共享显示端说明

- 各实验的 `runtime/`、`exports/`、`.a5-local/`、`.env*`、`.vercel/` 和依赖均已被 Git 忽略；正式实验数据请按各实验 README 单独备份。
- Windows 检出时请保留 `.gitattributes`：材料源文件 `f5-sh-pilot/docs/PRD.md` 必须保持 **LF** 换行，否则启动时的 SHA-256 完整性校验会失败。验收范围见 [TESTING.md](f5-sh-pilot/TESTING.md)。
- 共享显示端固定 `vendor/glasses-display` v2.4.1（版本、提交与 APK SHA-256 统一锁定在 [display-release.json](display-release.json)）；整备结构、构建产物、协议映射、测试与真机待验清单见 [迁移说明](docs/glasses-display-migration.md)。
