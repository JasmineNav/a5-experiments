# f5-mh-pilot · A5 pilot4（2）MH01 动态高负荷

寻路 + 语音计算的双任务 pilot。只导入一条路线（R1 = MH01：B栋天台 → A314 → A412）和 15 道计算题，**不连接眼镜、不呈现信息**，只记录 T0/T1/T2 候选时刻。

> **MH pilot（11.18 起，当前材料 11.19）是另一个独立入口**（端口 5181、独立数据库、眼镜信息；11.19 起 P01—P03 做 MH01—MH03，P04—P06 做 MH04—MH06），见下文「MH pilot（11.18 / 11.19）」和 `MH-PILOT-2026-11-18-完成情况.md`、`MH-PILOT-2026-11-19-完成情况.md`。下面先说明原有的 MH01 pilot（端口 5178），它保持不变。

实验员拿平板（或手机、笔记本）跟在被试身边，用浏览器里的「实验员操作台」完成以下操作：

- 播题：使用平板自带的语音合成，从平板外放。
- 记录作答：正确 / 错误 / 未作答。
- 标记路线事件、暂停、更正和撤销。

记录先保存在平板本机，再自动上传到实验电脑。断网时可以照常操作，恢复联网后会自动补传。

## 启动

```sh
npm ci                                                # 仓库根目录，首次
npm run start --workspace=f5-mh-pilot                 # 默认端口 5178，监听 0.0.0.0（平板可经局域网访问）
HOST=127.0.0.1 npm run start --workspace=f5-mh-pilot  # 只在本机笔记本上用
PORT=5190 npm run start --workspace=f5-mh-pilot       # 换端口
```

也可以用根目录启动器（`npm run launcher`），选择 `f5-mh-pilot` 后输入 `1` 启动。MH 不走眼镜真机链路。

- 本机操作台：`http://127.0.0.1:5178/`
- 后台：`http://127.0.0.1:5178/admin`
- 平板地址：启动时终端会打印，后台页顶部也会显示，形如 `http://192.168.x.x:5178/`。

按用户的局域网规则，本程序不加登录、密码或配对，访问范围只由 `HOST` 决定。

| 环境变量 | 作用 |
| --- | --- |
| `PORT` | 端口，默认 5178 |
| `HOST` | 监听地址。默认 `0.0.0.0`，所有网卡都可访问；设为 `127.0.0.1` 时只能在本机访问 |
| `A5_PILOT4_MH_RUNTIME_DIR` | 数据库目录，默认 `runtime/pilot4-mh-1115/`。测试时请指向临时目录 |
| `A5_PILOT4_MH_CONTENT` / `A5_PILOT4_MH_SITE` | 换用其他材料或位置配置文件（测试用） |

## 文件

| 路径 | 内容 |
| --- | --- |
| `content/pilot4mh/mh01.json` | 材料，版本 `mh-pilot4-2026-11-15-r1`。包括情景、任务要求、练习 3 题、正式 15 题、节奏、问卷、访谈占位提纲。旧版本放进 `archive/` 后仍可同步 |
| `config/site.json` | 现场位置：T0 预设点、平直路段入口，现场测量后填写 |
| `public/pilot4mh/core.js` | 事件归约，操作台与服务端共用：计算结束、T0/T1/T2、统计都从事件重新算 |
| `public/pilot4mh/console.*` | 实验员操作台（离线优先，`localStorage`） |
| `public/pilot4mh/admin.*` | 后台：会话列表、下载、平板地址 |
| `src/` | 服务端：收件存储（SQLite，只追加）、导出、自检 |

## 数据

- 每条记录都是一个事件，按 `seq` 编号。服务端只追加，同一事件重传不会重复入库；同一 `seq` 内容不同的会被拒收。
- 会话的第 1 条事件带整份材料和位置配置的快照。之后修改材料或位置，不影响已开始的会话。
- 导出四类 CSV（UTF-8 带 BOM，Excel 可以直接打开）：逐题记录、路线事件、信息事件（候选时刻；本 pilot 不发送信息）、试次汇总。另有完整的 JSON。
- 平板端可以随时「下载本机备份」。

更多说明（平板怎么打开、断网限制、默认规则、待确认事项）见 `PILOT4-MH-2026-11-15-完成情况.md`。

## MH pilot（11.18 / 11.19）

一次会话 = 一名被试：介绍 → 练习 3 题 → 本组 3 个任务（顺序固定）→ 统一访谈。当前材料 11.19：P01—P03 做 MH01 → MH02 → MH03，P04—P06 做 MH04 → MH05 → MH06（组别与路线、题目绑定，只做组内比较）。每个任务按拉丁方在 T0 / T1 / T2 之一给眼镜发一条信息（P01—P03 通知信息 N，P04—P06 主动服务信息 A），文字 + 提示音，15 秒后自动消失，被试不需要操作。

```sh
npm run start:mh1118 --workspace=f5-mh-pilot                                   # 端口 5181，眼镜 Mock
HOST=127.0.0.1 npm run start:mh1118 --workspace=f5-mh-pilot                    # 只在本机
A5_GLASSES_MODE=device A5_GLASSES_SERIAL=<序列号> npm run start:mh1118 --workspace=f5-mh-pilot   # 眼镜真机（共享显示端 v2.4.1）
```

- 后台：`http://127.0.0.1:5181/admin`（含拉丁方、会话、眼镜与音频状态、导出）；平板地址启动时打印。
- 数据库：`runtime/mh-pilot-1118/mh-pilot-1118.sqlite`（`A5_MH1118_RUNTIME_DIR` 可改；测试请指向临时目录）。
- 材料：`content/mh1119/mh-pilot-1119.json`（材料版本 `mh-pilot-2026-11-19-r1`，默认）；位置：`config/site-1119.json`（未现场测量）。11.18 的 `content/mh1118/mh-pilot-1118.json`、`config/site-1118.json` 原样保留。
- MH04—MH06 理解题第2题：集中在 `content/mh1119/comprehension-q2-mh04-mh06.json`，要改只改这个文件（并把 version 加一），重启服务即可。`A5_MH1118_CONTENT` / `A5_MH1118_SITE` / `A5_MH1118_AUDIO_ROOT` 可换文件。
- 预生成音频：放进 `audio/<材料版本>/`，见 `audio/README.md`；缺的题目用平板语音合成兜底。
- 启动器（`npm run launcher`）仍只启动原 MH01 pilot（5178），MH pilot（11.18 / 11.19）请用上面的命令。
- 代码：`src/mh1118/`、`public/mh1118/`、`tests/mh1118.test.ts`（11.18 材料）、`tests/mh1119.test.ts`（11.19 材料）；`npm run doctor` 同时自检两个入口。
