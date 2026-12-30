param([string]$BankPath)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
if (-not $BankPath) { $BankPath = Join-Path (Split-Path $PSScriptRoot) 'content/demo/bank.json' }
$bankRoot = Split-Path -Parent (Resolve-Path -LiteralPath $BankPath)
$bank = Get-Content -Raw -Encoding UTF8 -LiteralPath $BankPath | ConvertFrom-Json
$null = New-Item -ItemType Directory -Force (Join-Path $bankRoot 'audio')
$speaker = New-Object System.Speech.Synthesis.SpeechSynthesizer
function Say-Number([string]$number) {
  # Use Unicode code points for Windows PowerShell 5.1.
  if ($number -eq '100') { return [string][char]19968 + [char]30334 }
  $digits = @(38646,19968,20108,19977,22235,20116,20845,19971,20843,20061) | ForEach-Object { [string][char]$_ }
  $tens = [int]::Parse($number.Substring(0, 1))
  $ones = [int]::Parse($number.Substring(1, 1))
  $text = [string][char]21313
  if ($tens -gt 1) { $text = $digits[$tens] + $text }
  if ($ones -gt 0) { $text += $digits[$ones] }
  return $text
}
try {
  $speaker.SelectVoice('Microsoft Huihui Desktop')
  $speaker.Rate = -1
  $format = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(22050, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
  foreach ($q in $bank.questions) {
    if ($q.audio -notmatch '^audio/[A-Z0-9-]+\.wav$') { throw "Invalid audio path: $($q.id)" }
    if ($q.expression -notmatch '^(100|[1-9]\d)([+-])([1-9]\d)$') { throw "Invalid expression: $($q.id)" }
    $op = if ($Matches[2] -eq '+') { [char]21152 } else { [char]20943 }
    $prompt = (Say-Number $Matches[1]) + $op + (Say-Number $Matches[3]) + [char]31561 + [char]20110 + [char]22810 + [char]23569 + [char]65311
    $speaker.SetOutputToWaveFile((Join-Path $bankRoot $q.audio), $format)
    $speaker.Speak($prompt)
    $speaker.SetOutputToNull()
  }
} finally { $speaker.Dispose() }
