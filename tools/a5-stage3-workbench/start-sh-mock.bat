@echo off
chcp 65001 >nul
setlocal
set "REPO_ROOT=%~dp0..\.."
pushd "%REPO_ROOT%"
if "%PORT%"=="" set "PORT=5193"
if "%HOST%"=="" set "HOST=127.0.0.1"
set "A5_GLASSES_MODE=mock"
if "%A5_RENDER_MODE%"=="" set "A5_RENDER_MODE=image"
if "%A5_CARD_WIDTH_PX%"=="" set "A5_CARD_WIDTH_PX=422"
if "%A5_STAGE3_RUNTIME_DIR%"=="" set "A5_STAGE3_RUNTIME_DIR=%REPO_ROOT%\.a5-local\stage3\2026-12-27-sh-mock"
echo 正在启动 A5 阶段三 SH 静态高负荷演练工作台（%PORT% · Mock 模拟眼镜，隔离数据库）...
echo 主试总控台：http://127.0.0.1:%PORT%/admin
echo 被试端入口：http://127.0.0.1:%PORT%/sh
start "" "http://127.0.0.1:%PORT%/admin"
node "%REPO_ROOT%\tools\a5-stage3-workbench\src\server.ts"
popd
pause
