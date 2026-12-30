@echo off
chcp 65001 >nul
cd /d "%~dp0\..\.."

set PORT=5199
set HOST=0.0.0.0
set A5_GLASSES_MODE=device
if "%A5_GLASSES_SERIAL%"=="" set A5_GLASSES_SERIAL=192.168.1.198:5555
if "%A5_ADB_PATH%"=="" set A5_ADB_PATH=E:\Android\platform-tools\adb.exe
set A5_RENDER_MODE=image
set A5_CARD_WIDTH_PX=420
set A5_STAGE3_MH2_RUNTIME_DIR=%CD%\.a5-local\stage3\2026-12-29-mh-2back

echo [A5 阶段三动态高负荷 2-back 工作台 · 真机无线模式] 端口 %PORT% · 眼镜 %A5_GLASSES_SERIAL%
echo 电脑后台: http://127.0.0.1:%PORT%/admin
node tools/a5-stage3-mh-2back-workbench/src/server.ts
pause
