@echo off
setlocal
set "APPDIR=%~dp0"
cd /d "%APPDIR%"

if exist "%APPDIR%node_modules\electron\dist\electron.exe" (
  start "" "%APPDIR%node_modules\electron\dist\electron.exe" "%APPDIR%"
  exit /b 0
)

if exist "%APPDIR%node_modules\.bin\electron.cmd" (
  start "" cmd /c "\"%APPDIR%node_modules\.bin\electron.cmd\" ."
  exit /b 0
)

if exist "%APPDIR%package.json" (
  start "" cmd /c "cd /d \"%APPDIR%\" && npm start"
  exit /b 0
)

echo Could not launch overlay from:
echo   %APPDIR%
echo.
echo Try once in terminal:
echo   cd /d "%APPDIR%"
echo   npm install
echo   npm start
pause
