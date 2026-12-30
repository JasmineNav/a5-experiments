@echo off
chcp 65001 >nul
setlocal
set "REPO_ROOT=%~dp0..\.."
pushd "%REPO_ROOT%"
set "PORT=5195"
set "HOST=127.0.0.1"
set "A5_GLASSES_MODE=device"
set "A5_GLASSES_SERIAL=BC9424977187542"
set "A5_ADB_PATH=E:\Android\platform-tools\adb.exe"
set "A5_RENDER_MODE=image"
set "A5_CARD_WIDTH_PX=295"
set "A5_ET0_DELAY_MS=1000"
set "A5_STAGE3_SL_RUNTIME_DIR=%REPO_ROOT%\.a5-local\stage3\2026-12-27-sl"
echo 正在启动 A5 阶段三 SL 静态低负荷正式实验工作台（5195 · 雷鸟真机图片卡片模式）...
echo 如更换眼镜序列号或调整默认宽度，可编辑本文件 A5_GLASSES_SERIAL / A5_CARD_WIDTH_PX。
start "" "http://127.0.0.1:5195/admin"
node "%REPO_ROOT%\tools\a5-stage3-sl-workbench\src\server.ts"
popd
pause
