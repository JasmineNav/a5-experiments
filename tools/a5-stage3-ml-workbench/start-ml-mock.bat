@echo off
chcp 65001 >nul
setlocal
set "REPO_ROOT=%~dp0..\.."
pushd "%REPO_ROOT%"
set "PORT=5196"
set "HOST=0.0.0.0"
set "A5_GLASSES_MODE=mock"
set "A5_RENDER_MODE=image"
set "A5_CARD_WIDTH_PX=295"
set "A5_ET0_DELAY_MS=4000"
set "A5_ET2_DELAY_MS=3000"
set "A5_STAGE3_ML_RUNTIME_DIR=%REPO_ROOT%\.a5-local\stage3\2026-12-28-ml-mock"
echo 正在启动 A5 阶段三 ML 动态低负荷演练工作台（端口 5196 · 模拟眼镜，隔离数据库）...
start "" "http://127.0.0.1:5196/admin"
node "%REPO_ROOT%\tools\a5-stage3-ml-workbench\src\server.ts"
popd
pause
