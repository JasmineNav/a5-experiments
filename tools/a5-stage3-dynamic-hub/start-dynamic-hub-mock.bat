@echo off
chcp 65001 >nul
cd /d "%~dp0\..\.."

set PORT=5199
set HOST=0.0.0.0
set A5_GLASSES_MODE=mock
set A5_RENDER_MODE=image
set A5_HUB_INITIAL_MODE=mh
set A5_MH_CARD_WIDTH_PX=420
set A5_ML_CARD_WIDTH_PX=422
set A5_ET0_DELAY_MS=4000
set A5_ET2_DELAY_MS=3000
set A5_MH_REVEAL_MS=4500
set A5_MH_RULE_MODE=backward

echo [A5 动态高低负荷统一整合工作台 · Mock 联调模式] 端口 %PORT%
echo 电脑中控台: http://127.0.0.1:%PORT%/admin
node tools/a5-stage3-dynamic-hub/src/server.ts
pause
