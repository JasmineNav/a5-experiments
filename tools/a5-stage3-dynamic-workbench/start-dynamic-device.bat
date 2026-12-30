@echo off
chcp 65001 >nul
cd /d "%~dp0\..\.."

set PORT=5198
set HOST=0.0.0.0
set A5_GLASSES_MODE=device
if "%A5_GLASSES_SERIAL%"=="" set A5_GLASSES_SERIAL=192.168.1.199:5555
if "%A5_ADB_PATH%"=="" set A5_ADB_PATH=E:\Android\platform-tools\adb.exe
set A5_RENDER_MODE=image
set A5_CARD_WIDTH_PX=295
set A5_ET0_DELAY_MS=4000
set A5_ET2_DELAY_MS=3000
set A5_MH_REVEAL_MS=4500
set A5_MH_RULE_MODE=backward
set A5_STAGE3_DYNAMIC_RUNTIME_DIR=%CD%\.a5-local\stage3\2026-12-28-dynamic

echo [A5 阶段三统一动态工作台 · 真机无线模式] 端口 %PORT% · 眼镜 %A5_GLASSES_SERIAL%
echo 电脑主控台: http://127.0.0.1:%PORT%/admin
node tools/a5-stage3-dynamic-workbench/src/server.ts
pause
