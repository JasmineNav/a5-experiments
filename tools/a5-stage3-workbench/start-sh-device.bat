@echo off
chcp 65001 >nul
setlocal
set "REPO_ROOT=%~dp0..\.."
pushd "%REPO_ROOT%"
set "PORT=5193"
set "HOST=127.0.0.1"
set "A5_GLASSES_MODE=device"
set "A5_GLASSES_SERIAL=BC9424977187542"
set "A5_ADB_PATH=E:\Android\platform-tools\adb.exe"
set "A5_RENDER_MODE=image"
set "A5_CARD_WIDTH_PX=422"
set "A5_STAGE3_RUNTIME_DIR=%REPO_ROOT%\.a5-local\stage3\2026-12-27"
echo 正在启动 A5 阶段三 SH 静态高负荷正式实验工作台（5193 · 雷鸟真机图片卡片模式）...
echo 如更换眼镜序列号或修改默认宽度，可编辑本文件 A5_GLASSES_SERIAL / A5_CARD_WIDTH_PX。
start "" "http://127.0.0.1:5193/admin"
node "%REPO_ROOT%\tools\a5-stage3-workbench\src\server.ts"
popd
pause
