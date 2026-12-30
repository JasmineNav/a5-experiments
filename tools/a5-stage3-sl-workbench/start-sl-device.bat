@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion
set "REPO_ROOT=%~dp0..\.."
pushd "%REPO_ROOT%"
if "%PORT%"=="" set "PORT=5195"
if "%HOST%"=="" set "HOST=127.0.0.1"
set "A5_GLASSES_MODE=device"
if "%A5_ADB_PATH%"=="" (
  where adb >nul 2>nul
  if not errorlevel 1 (
    set "A5_ADB_PATH=adb"
  ) else if exist "%REPO_ROOT%\.a5-local\android\platform-tools\adb.exe" (
    set "A5_ADB_PATH=%REPO_ROOT%\.a5-local\android\platform-tools\adb.exe"
  ) else if exist "%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe" (
    set "A5_ADB_PATH=%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe"
  ) else if exist "E:\Android\platform-tools\adb.exe" (
    set "A5_ADB_PATH=E:\Android\platform-tools\adb.exe"
  ) else (
    set "A5_ADB_PATH=adb"
  )
)
if "%A5_GLASSES_SERIAL%"=="" (
  for /f "skip=1 tokens=1,2" %%A in ('call "%A5_ADB_PATH%" devices 2^>nul') do (
    if "%%B"=="device" if "!A5_GLASSES_SERIAL!"=="" set "A5_GLASSES_SERIAL=%%A"
  )
)
if "%A5_GLASSES_SERIAL%"=="" set "A5_GLASSES_SERIAL=BC9424977187542"
if "%A5_RENDER_MODE%"=="" set "A5_RENDER_MODE=image"
if "%A5_CARD_WIDTH_PX%"=="" set "A5_CARD_WIDTH_PX=295"
if "%A5_ET0_DELAY_MS%"=="" set "A5_ET0_DELAY_MS=1000"
if "%A5_STAGE3_SL_RUNTIME_DIR%"=="" set "A5_STAGE3_SL_RUNTIME_DIR=%REPO_ROOT%\.a5-local\stage3\2026-12-27-sl"
echo 正在启动 A5 阶段三 SL 静态低负荷正式实验工作台（%PORT% · 雷鸟真机图片卡片模式）...
echo 当前 ADB：%A5_ADB_PATH% · 眼镜路由：%A5_GLASSES_SERIAL%
echo 如更换眼镜序列号或调整默认宽度，可预先设置 A5_GLASSES_SERIAL / A5_CARD_WIDTH_PX / A5_ADB_PATH。
start "" "http://127.0.0.1:%PORT%/admin"
node "%REPO_ROOT%\tools\a5-stage3-sl-workbench\src\server.ts"
popd
pause
