@echo off
setlocal
title FlowStudio - Restart
cd /d "%~dp0\.."

call "%~dp0stop.bat" --yes
if %errorlevel% neq 0 exit /b %errorlevel%

call "%~dp0start.bat" --background %*
exit /b %errorlevel%
