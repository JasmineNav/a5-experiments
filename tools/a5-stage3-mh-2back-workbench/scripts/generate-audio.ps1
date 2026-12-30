param(
  [string]$OutDir = "tools\a5-stage3-mh-2back-workbench\assets\audio"
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Speech

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$zhVoice = $synth.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like "zh-*" } | Select-Object -First 1
if (-not $zhVoice) {
  throw "No zh-CN System.Speech voice installed."
}
$synth.SelectVoice($zhVoice.VoiceInfo.Name)
$synth.Volume = 100

$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(
  22050,
  [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,
  [System.Speech.AudioFormat.AudioChannel]::Mono
)

$items = @(
  @{ id = "digit_1"; text = "一"; rate = 0; leadMs = 15; trailMs = 35 },
  @{ id = "digit_2"; text = "二"; rate = 0; leadMs = 15; trailMs = 35 },
  @{ id = "digit_3"; text = "三"; rate = 0; leadMs = 15; trailMs = 35 },
  @{ id = "digit_4"; text = "四"; rate = 0; leadMs = 15; trailMs = 35 },
  @{ id = "digit_5"; text = "五"; rate = 0; leadMs = 15; trailMs = 35 },
  @{ id = "digit_6"; text = "六"; rate = 0; leadMs = 15; trailMs = 35 },
  @{ id = "digit_7"; text = "七"; rate = 0; leadMs = 15; trailMs = 35 },
  @{ id = "digit_8"; text = "八"; rate = 0; leadMs = 15; trailMs = 35 },
  @{ id = "digit_9"; text = "九"; rate = 0; leadMs = 15; trailMs = 35 },
  @{ id = "cue_stage1_done"; text = "第一组完成"; rate = 1; leadMs = 20; trailMs = 50 },
  @{ id = "cue_ready_next"; text = "如有通知请先关闭，准备好后按判断键继续"; rate = 2; leadMs = 20; trailMs = 60 },
  @{ id = "cue_stage2_start"; text = "第二组开始"; rate = 1; leadMs = 20; trailMs = 50 },
  @{ id = "cue_trial_done"; text = "本轮任务完成，请在安全位置缓步停下"; rate = 1; leadMs = 20; trailMs = 60 },
  @{ id = "cue_demo_done"; text = "示例结束"; rate = 1; leadMs = 20; trailMs = 50 }
)

foreach ($it in $items) {
  $rawPath = Join-Path $OutDir ($it.id + ".raw.wav")
  $synth.Rate = $it.rate
  $synth.SetOutputToWaveFile($rawPath, $fmt)
  $synth.Speak($it.text)
  $synth.SetOutputToNull()
}
$synth.Dispose()
Write-Output ("Generated " + $items.Count + " raw Mandarin WAV files using " + $zhVoice.VoiceInfo.Name)
