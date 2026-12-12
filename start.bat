@echo off
title LayerForge
rem Start LayerForge's dev server and open it in your browser.
rem Close this window (or press Ctrl+C) to stop LayerForge.

cd /d "%~dp0"

where npm >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Get it from https://nodejs.org and run this again.
  pause
  exit /b 1
)

rem Already running? Just open it.
netstat -ano | findstr /r /c:":5180 .*LISTENING" >nul
if not errorlevel 1 (
  echo LayerForge is already running. Opening it in your browser...
  start "" http://localhost:5180
  exit /b 0
)

rem First run on this PC: install the libraries.
if not exist "node_modules\" (
  echo Installing libraries for the first time, this takes a minute...
  call npm install
  if errorlevel 1 (
    echo Library install failed. Check your internet connection and try again.
    pause
    exit /b 1
  )
)

echo Starting LayerForge at http://localhost:5180
echo Keep this window open while you use LayerForge. Close it to stop.
echo.
call npm run dev -- --open
pause
