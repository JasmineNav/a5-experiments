@echo off
chcp 65001 >nul
cd /d "%~dp0\..\.."

set PORT=5199
set HOST=0.0.0.0
set A5_GLASSES_MODE=mock
set A5_RENDER_MODE=image
set A5_CARD_WIDTH_PX=295
set A5_STAGE3_MH2_RUNTIME_DIR=%CD%\.a5-local\stage3\2026-12-29-mh-2back-mock

echo [A5 阶段三动态高负荷 2-back 工作台 · 模拟调试模式] 端口 %PORT%
echo 电脑后台: http://127.0.0.1:%PORT%/admin
echo 手机端  : http://127.0.0.1:%PORT%/mobile
node tools/a5-stage3-mh-2back-workbench/src/server.ts
pause
