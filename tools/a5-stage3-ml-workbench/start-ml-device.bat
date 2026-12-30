@echo off
chcp 65001 >nul
setlocal
set "REPO_ROOT=%~dp0..\.."
pushd "%REPO_ROOT%"
set "PORT=5196"
set "HOST=0.0.0.0"
set "A5_GLASSES_MODE=device"
if "%A5_GLASSES_SERIAL%"=="" set "A5_GLASSES_SERIAL=192.168.1.197:5555"
if "%A5_ADB_PATH%"=="" set "A5_ADB_PATH=E:\Android\platform-tools\adb.exe"
set "A5_RENDER_MODE=image"
set "A5_CARD_WIDTH_PX=295"
set "A5_ET0_DELAY_MS=4000"
set "A5_ET2_DELAY_MS=3000"
set "A5_STAGE3_ML_RUNTIME_DIR=%REPO_ROOT%\.a5-local\stage3\2026-12-28-ml"
echo ========================================================================
echo 正在启动 A5 阶段三 ML 动态低负荷正式实验工作台（端口 5196 · 雷鸟真机）
echo 当前眼镜路由 A5_GLASSES_SERIAL=%A5_GLASSES_SERIAL%
echo 无线走廊实验请改为眼镜无线地址，例如：set A5_GLASSES_SERIAL=192.168.1.xxx:5555
echo ========================================================================
start "" "http://127.0.0.1:5196/admin"
node "%REPO_ROOT%\tools\a5-stage3-ml-workbench\src\server.ts"
popd
pause
