@echo off
chcp 65001 >nul
setlocal
set "REPO_ROOT=%~dp0..\.."
pushd "%REPO_ROOT%"
set "PORT=5197"
set "HOST=0.0.0.0"
set "A5_GLASSES_MODE=mock"
set "A5_RENDER_MODE=image"
set "A5_CARD_WIDTH_PX=295"
set "A5_ET0_DELAY_MS=4000"
set "A5_ET2_DELAY_MS=3000"
set "A5_STAGE3_MH_RUNTIME_DIR=%REPO_ROOT%\.a5-local\stage3\2026-12-28-mh-mock"
echo 正在启动 A5 阶段三 MH 动态高负荷演练工作台（端口 5197 · 模拟眼镜，隔离数据库）...
start "" "http://127.0.0.1:5197/admin"
node "%REPO_ROOT%\tools\a5-stage3-mh-workbench\src\server.ts"
popd
pause
