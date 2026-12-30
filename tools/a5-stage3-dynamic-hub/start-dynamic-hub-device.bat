@echo off
chcp 65001 >nul
setlocal
set "REPO_ROOT=%~dp0..\.."
pushd "%REPO_ROOT%"

if "%PORT%"=="" set "PORT=5199"
if "%HOST%"=="" set "HOST=0.0.0.0"
set "A5_GLASSES_MODE=device"
if "%A5_GLASSES_SERIAL%"=="" set "A5_GLASSES_SERIAL=192.168.1.198:5555"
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
if "%A5_HUB_INITIAL_MODE%"=="" set "A5_HUB_INITIAL_MODE=mh"
if "%A5_MH_CARD_WIDTH_PX%"=="" set "A5_MH_CARD_WIDTH_PX=420"
if "%A5_ML_CARD_WIDTH_PX%"=="" set "A5_ML_CARD_WIDTH_PX=422"
if "%A5_ET0_DELAY_MS%"=="" set "A5_ET0_DELAY_MS=4000"
if "%A5_ET2_DELAY_MS%"=="" set "A5_ET2_DELAY_MS=3000"
if "%A5_MH_REVEAL_MS%"=="" set "A5_MH_REVEAL_MS=4500"
if "%A5_MH_RULE_MODE%"=="" set "A5_MH_RULE_MODE=backward"
if "%A5_STAGE3_MH2_RUNTIME_DIR%"=="" set "A5_STAGE3_MH2_RUNTIME_DIR=%CD%\.a5-local\stage3\2026-12-29-mh-2back"
if "%A5_STAGE3_DYNAMIC_RUNTIME_DIR%"=="" set "A5_STAGE3_DYNAMIC_RUNTIME_DIR=%CD%\.a5-local\stage3\2026-12-28-dynamic"

echo [A5 动态高低负荷统一整合工作台 · 真机无线模式] 端口 %PORT% · ADB %A5_ADB_PATH% · 眼镜 %A5_GLASSES_SERIAL%
echo 如眼镜无线 IP 变化，运行前执行：set A5_GLASSES_SERIAL=^<眼镜IP^>:5555
echo 电脑中控台: http://127.0.0.1:%PORT%/admin
echo 随行手机端: http://^<本机局域网IP^>:%PORT%/mobile
echo B 点平板端: http://^<本机局域网IP^>:%PORT%/exhibit
node tools/a5-stage3-dynamic-hub/src/server.ts
popd
pause
