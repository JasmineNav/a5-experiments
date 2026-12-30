# 预生成播报音频（MH pilot 11.18 起）

语音合成方案还在选。程序已按「放进文件夹即可用」设计：有音频就播音频，缺哪段就用平板自带语音合成兜底，并在记录里注明。

## 目录与命名

```
f5-mh-pilot/audio/<材料版本>/            例如 audio/mh-pilot-2026-11-19-r1/（当前，183 段）
  P-01.mp3  P-02.mp3  P-03.mp3          练习 3 题
  MH01-01.mp3 … MH01-30.mp3             MH01 正式 30 题
  MH02-01.mp3 … MH02-30.mp3
  MH03-01.mp3 … MH03-30.mp3
  MH04-01.mp3 … MH06-30.mp3             11.19 起：MH04—MH06（P04—P06 用）
  manifest.json                          清单（用下面的工具生成）
  clips.tsv                              待合成文字表（工具生成，可选）
```

- 编号 = `P-题号`（练习）或 `任务编号-题号`（正式），题号两位数。
- 格式：mp3（默认）、m4a、aac、wav、ogg、opus、webm 均可；同一批用同一种。
- 一套音频只属于一个材料版本。材料版本变了（例如改了题面），就换一个新文件夹重新生成；旧文件夹不动，已开始的会话不受影响。

## 步骤

```sh
node f5-mh-pilot/src/mh1118/audio-tool.ts list                       # 生成 clips.tsv（编号、文件名、应朗读的文字）
# 按 clips.tsv 合成音频，文件放进 audio/<材料版本>/，文件名用表里的 file 列
node f5-mh-pilot/src/mh1118/audio-tool.ts manifest --ext mp3 --voice "音色名" --generator "工具/版本"
node f5-mh-pilot/src/mh1118/audio-tool.ts check                      # 按服务器同样的规则核对
```

`manifest.json` 每段记录 `id`、`file`、`text`（必须与题面逐字一致）、`sha256`。服务器启动时逐段核对：材料版本一致、文字一致、文件存在、sha256 相符，才交给平板；不符的段落在后台列出并退回语音合成。

## 程序怎么用这些音频

- 平板打开操作台时把全部音频预载到内存（之后断网也能播）。
- 每题播报记录 `audio.source`（clip / tts）、片段编号与 sha256；缺片段时记 `fallback_reason`（no_manifest / clip_missing / clip_load_failed / clip_play_failed）。
- 3 秒间隔从上一段音频**播完**起算；实验员记录晚于 3 秒时，记录后立即播放下一题。每题同时记录「距上一段播完」和「距上一题记录」两个间隔。
- 重播 = 重放同一个文件。
- 会话快照里保存当时使用的清单摘要（各段 sha256），之后替换文件不影响已有记录的可追溯性。

## 已有音频

- `mh-pilot-2026-11-18-r1/`：93 段（练习 + MH01—MH03），晓晓 zh-CN-XiaoxiaoNeural。
- `mh-pilot-2026-11-19-r1/`：183 段。练习与 MH01—MH03 的 93 段原样照搬 11.18（sha256 相同）；MH04—MH06 的 90 段用同一方法新生成：edge-tts 7.3.1、zh-CN-XiaoxiaoNeural 默认语速 → ffmpeg 两遍 loudnorm（I=-16、TP=-1.5、LRA=11、linear=true）→ 24 kHz 单声道 96 kbps mp3；离线识别（sherpa-onnx paraformer-zh）逐段核对数字与文字。核对表在仓库外（mh-1119/audio-xiaoxiao/verification.md）。
