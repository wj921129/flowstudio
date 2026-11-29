@echo off
setlocal enabledelayedexpansion
title FlowStudio - Collaborative Diagram Platform

cd /d "%~dp0\.."

set "BG=0"
set "NO_BROWSER=0"
set "SKIP_BUILD=0"
set "NO_PAUSE=0"

:parse_args
if "%~1"=="" goto :args_done
if /i "%~1"=="--background" (
  set "BG=1"
  set "NO_BROWSER=1"
  set "NO_PAUSE=1"
) else if /i "%~1"=="--daemon" (
  set "BG=1"
  set "NO_BROWSER=1"
  set "NO_PAUSE=1"
) else if /i "%~1"=="-b" (
  set "BG=1"
  set "NO_BROWSER=1"
  set "NO_PAUSE=1"
) else if /i "%~1"=="--no-browser" (
  set "NO_BROWSER=1"
) else if /i "%~1"=="--skip-build" (
  set "SKIP_BUILD=1"
) else if /i "%~1"=="--no-pause" (
  set "NO_PAUSE=1"
)
shift
goto :parse_args

:args_done
if not defined PORT set "PORT=3000"

echo ========================================================
echo   FlowStudio - Collaborative Diagram Platform
echo   Starting server...
echo ========================================================

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [Error] Node.js is not found in PATH. Please install Node.js 20+ first.
  if "%NO_PAUSE%"=="0" pause
  exit /b 1
)

if "%SKIP_BUILD%"=="1" (
  if exist "packages\server\dist\index.js" (
    echo [Info] Skipping build ^(--skip-build^).
  ) else (
    echo [Info] Server build missing, running pnpm -r build...
    set "SKIP_BUILD=0"
  )
)

if "%SKIP_BUILD%"=="0" (
  echo Building workspace packages to ensure latest code is deployed...
  call pnpm -r build
  if !errorlevel! neq 0 (
    echo [Error] Monorepo build failed.
    if "%NO_PAUSE%"=="0" pause
    exit /b 1
  )
)

if not exist "data" mkdir data

if "%BG%"=="1" (
  powershell -NoProfile -Command "$port=[int]$env:PORT; $busy=Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue; if($busy){ Write-Host ('[Error] Port '+$port+' is already in use by PID '+(($busy.OwningProcess | Select-Object -Unique) -join ',')+'. Run scripts\stop.bat --yes first.'); exit 1 }; $root=(Get-Location).Path; $nodeExe=(Get-Command node -ErrorAction Stop).Source; $q=[char]34; $cmdLine=('cmd.exe /d /c '+$q+'set PORT='+$port+'&& '+$q+$nodeExe+$q+' packages\server\dist\index.js 1>data\server.log 2>data\server.err.log'+$q); $startup=New-CimInstance -ClassName Win32_ProcessStartup -Property @{ ShowWindow=[uint16]0 } -ClientOnly; $res=Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine=$cmdLine; CurrentDirectory=$root; ProcessStartupInformation=$startup }; if($res.ReturnValue -ne 0){ Write-Host ('[Error] Win32_Process.Create failed with code '+$res.ReturnValue); exit 1 }; $launcherPid=[int]$res.ProcessId; $deadline=(Get-Date).AddSeconds(15); $url=('http://127.0.0.1:'+$port+'/health'); while((Get-Date) -lt $deadline){ Start-Sleep -Milliseconds 300; try { $h=Invoke-RestMethod -Uri $url -TimeoutSec 2 -ErrorAction Stop; if($h.status -eq 'ok' -and $h.service -eq 'flowstudio'){ $listenPid=(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique | Select-Object -First 1); if(-not $listenPid){ $listenPid=$launcherPid }; Write-Host ('[OK] FlowStudio background server started (PID: '+$listenPid+')'); Write-Host ('     URL: http://127.0.0.1:'+$port); Write-Host ('     MCP: http://127.0.0.1:'+$port+'/mcp'); exit 0 } } catch {}; if(-not (Get-Process -Id $launcherPid -ErrorAction SilentlyContinue)){ break } }; Write-Host '[Error] FlowStudio background server failed to become healthy.'; if(Test-Path 'data\server.err.log'){ Get-Content 'data\server.err.log' -Tail 20 }; if(Test-Path 'data\server.log'){ Get-Content 'data\server.log' -Tail 20 }; Stop-Process -Id $launcherPid -Force -ErrorAction SilentlyContinue; exit 1"
  exit /b !errorlevel!
)

echo Checking port %PORT% availability...
netstat -ano | findstr :%PORT% >nul 2>nul
if %errorlevel% equ 0 (
  echo [Notice] Port %PORT% is currently occupied. The server will attempt binding or report conflicts.
)

if "%NO_BROWSER%"=="0" (
  start "" /b cmd /c "ping 127.0.0.1 -n 3 >nul && start http://127.0.0.1:%PORT%"
  echo.
  echo Server is launching. Browser will open at http://127.0.0.1:%PORT% shortly...
) else (
  echo.
  echo Server is launching at http://127.0.0.1:%PORT%...
)
echo (Close this window to stop the server)
echo.

node packages/server/dist/index.js
set "EXIT_CODE=%errorlevel%"

if %EXIT_CODE% neq 0 (
  echo.
  echo [Error] Server stopped with error code: %EXIT_CODE%
  if "%NO_PAUSE%"=="0" pause
)
exit /b %EXIT_CODE%
