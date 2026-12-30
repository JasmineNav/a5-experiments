@echo off
chcp 65001 >nul
setlocal
set "REPO_ROOT=%~dp0..\.."
pushd "%REPO_ROOT%"
if "%PORT%"=="" set "PORT=5197"
if "%HOST%"=="" set "HOST=0.0.0.0"
set "A5_GLASSES_MODE=device"
if "%A5_GLASSES_SERIAL%"=="" set "A5_GLASSES_SERIAL=192.168.1.197:5555"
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
if "%A5_RENDER_MODE%"=="" set "A5_RENDER_MODE=image"
if "%A5_CARD_WIDTH_PX%"=="" set "A5_CARD_WIDTH_PX=295"
if "%A5_ET0_DELAY_MS%"=="" set "A5_ET0_DELAY_MS=4000"
if "%A5_ET2_DELAY_MS%"=="" set "A5_ET2_DELAY_MS=3000"
if "%A5_STAGE3_MH_RUNTIME_DIR%"=="" set "A5_STAGE3_MH_RUNTIME_DIR=%REPO_ROOT%\.a5-local\stage3\2026-12-28-mh"
echo ========================================================================
echo 正在启动 A5 阶段三 MH 动态高负荷正式实验工作台（端口 %PORT% · 雷鸟真机）
echo 当前 ADB：%A5_ADB_PATH% · 眼镜路由：%A5_GLASSES_SERIAL%
echo 如无线 IP 变化请覆盖环境变量，例如：set A5_GLASSES_SERIAL=192.168.1.xxx:5555
echo ========================================================================
start "" "http://127.0.0.1:%PORT%/admin"
node "%REPO_ROOT%\tools\a5-stage3-mh-workbench\src\server.ts"
popd
pause
