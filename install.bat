@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\install_windows.ps1" %*
set "EXIT_CODE=%ERRORLEVEL%"
echo %* | findstr /I "NonInteractive" >nul && exit /b %EXIT_CODE%
pause
exit /b %EXIT_CODE%
