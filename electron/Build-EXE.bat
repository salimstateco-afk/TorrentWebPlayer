@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required to build the .exe installer.
  echo Download Node.js LTS from https://nodejs.org/ and re-run this script.
  pause
  exit /b 1
)

echo [1/2] Installing Electron builder dependencies...
call npm install
if errorlevel 1 (
  echo Failed to install dependencies.
  pause
  exit /b 1
)

echo [2/2] Building Windows NSIS Installer and Portable .EXE...
call npm run build:win
if errorlevel 1 (
  echo Build failed.
  pause
  exit /b 1
)

echo.
echo Done! Your .exe files are ready in: "%~dp0dist"
if exist "%~dp0dist" explorer "%~dp0dist"
pause
