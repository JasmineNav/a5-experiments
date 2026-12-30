param(
  [Parameter(Mandatory=$true)][string]$Adb,
  [Parameter(Mandatory=$true)][ValidatePattern('^[A-Za-z0-9_.:-]{1,128}$')][string]$Serial,
  [ValidatePattern('^[A-Za-z][A-Za-z0-9_.]*$')][string]$Package = 'link.ironip.a5.rayneo.localfix'
)
$ErrorActionPreference = 'Stop'
Write-Output '本脚本只读取诊断信息，不发送通知或修改设备设置。'
& $Adb version
if ($LASTEXITCODE -ne 0) { throw 'ADB无法运行，请检查完整platform-tools及依赖DLL。' }
& $Adb devices -l
$deviceState = & $Adb -s $Serial get-state
if ($LASTEXITCODE -ne 0 -or "$deviceState".Trim() -ne 'device') { throw '目标设备未连接或未授权。' }
Write-Output '【应用安装】'
& $Adb -s $Serial shell pm list packages $Package
Write-Output '【ADB转发】'
& $Adb -s $Serial forward --list
Write-Output '【前台焦点】'
& $Adb -s $Serial shell dumpsys window | Select-String 'mCurrentFocus|mFocusedApp'
Write-Output '【唤醒状态】'
& $Adb -s $Serial shell dumpsys power | Select-String 'mWakefulness=|mHoldingDisplaySuspendBlocker|Display Power'
Write-Output '【屏幕状态】'
& $Adb -s $Serial shell dumpsys display | Select-String 'mState=|mScreenState=|mActualState=' | Select-Object -First 12
Write-Output '【媒体音量】'
& $Adb -s $Serial shell media volume --stream 3 --get
Write-Output '诊断结束。转交输出前，请脱敏设备序列号等现场信息。'
