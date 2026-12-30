@echo off
setlocal
cd /d "%~dp0"
set "out=%LOCALAPPDATA%\A5GlassesConsole"
if not exist "%out%" mkdir "%out%"
set "compiler=%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
set "app=%out%\Console.exe"
if exist "%app%" (
  powershell.exe -NoProfile -NonInteractive -Command "if ((Get-Item 'Console.cs').LastWriteTimeUtc -le (Get-Item $env:app).LastWriteTimeUtc) {exit 0} else {exit 1}"
  if not errorlevel 1 goto run
)
"%compiler%" /nologo /win32icon:glasses.ico /target:winexe /codepage:65001 /out:"%app%" Console.cs
if errorlevel 1 goto fail
:run
start "" "%app%" "%CD%\.."
exit /b
:fail
echo Cannot start A5 Console. Check .NET Framework or close the previous console.
pause
