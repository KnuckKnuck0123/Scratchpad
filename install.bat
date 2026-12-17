@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

echo ==================================================
echo   Scratchpad for ComfyUI Desktop - Windows Setup
echo ==================================================
echo.

set "COMFY_ROOT="

if exist "%APPDATA%\ComfyUI\config.json" (
    for /f "usebackq delims=" %%i in (`powershell -NoProfile -Command "try { $j = Get-Content -Raw -LiteralPath '%APPDATA%\ComfyUI\config.json' | ConvertFrom-Json; if ($j.basePath) { $j.basePath } } catch {}"`) do (
        if exist "%%i\custom_nodes" set "COMFY_ROOT=%%i"
        if exist "%%i\main.py" set "COMFY_ROOT=%%i"
    )
)

if not defined COMFY_ROOT if exist "%LOCALAPPDATA%\ComfyUI\config.json" (
    for /f "usebackq delims=" %%i in (`powershell -NoProfile -Command "try { $j = Get-Content -Raw -LiteralPath '%LOCALAPPDATA%\ComfyUI\config.json' | ConvertFrom-Json; if ($j.basePath) { $j.basePath } } catch {}"`) do (
        if exist "%%i\custom_nodes" set "COMFY_ROOT=%%i"
        if exist "%%i\main.py" set "COMFY_ROOT=%%i"
    )
)

if not defined COMFY_ROOT if exist "%USERPROFILE%\Documents\ComfyUI\custom_nodes" set "COMFY_ROOT=%USERPROFILE%\Documents\ComfyUI"
if not defined COMFY_ROOT if exist "%USERPROFILE%\ComfyUI\custom_nodes" set "COMFY_ROOT=%USERPROFILE%\ComfyUI"
if not defined COMFY_ROOT if exist "%LOCALAPPDATA%\Programs\@comfyorgcomfyui-electron\resources\ComfyUI\main.py" set "COMFY_ROOT=%LOCALAPPDATA%\Programs\@comfyorgcomfyui-electron\resources\ComfyUI"

:ask_root
if not defined COMFY_ROOT (
    echo Could not auto-detect your ComfyUI folder.
    echo Tip: Drag and drop your ComfyUI folder into this window and press Enter.
    set /p "COMFY_ROOT=ComfyUI folder path: "
)
set "COMFY_ROOT=!COMFY_ROOT:"=!"

if not exist "!COMFY_ROOT!\main.py" if not exist "!COMFY_ROOT!\custom_nodes" (
    echo.
    echo [ERROR] "!COMFY_ROOT!" does not look like a ComfyUI folder ^(missing main.py or custom_nodes^).
    set "COMFY_ROOT="
    goto ask_root
)

echo Found ComfyUI folder: "!COMFY_ROOT!"

set "PY_EXE="
if exist "!COMFY_ROOT!\.venv\Scripts\python.exe" set "PY_EXE=!COMFY_ROOT!\.venv\Scripts\python.exe"
if not defined PY_EXE if exist "!COMFY_ROOT!\..\.venv\Scripts\python.exe" set "PY_EXE=!COMFY_ROOT!\..\.venv\Scripts\python.exe"
if not defined PY_EXE if exist "!COMFY_ROOT!\..\python_embeded\python.exe" set "PY_EXE=!COMFY_ROOT!\..\python_embeded\python.exe"

if not defined PY_EXE (
    for /f "delims=" %%p in ('where python 2^>nul') do (
        "%%p" -c "import sys; raise SystemExit(0)" >nul 2>&1 && if not defined PY_EXE set "PY_EXE=%%p"
    )
)

if not defined PY_EXE (
    echo.
    echo [ERROR] Could not locate ComfyUI's Python executable under "!COMFY_ROOT!\.venv".
    echo Please launch ComfyUI Desktop once first so it finishes initializing Python.
    pause
    exit /b 1
)

echo Using Python: "!PY_EXE!"
echo Installing dependencies ^(fal-client, certifi^)...

set "UV_EXE="
for /f "delims=" %%u in ('where uv 2^>nul') do if not defined UV_EXE set "UV_EXE=%%u"
if not defined UV_EXE if exist "%LOCALAPPDATA%\Programs\@comfyorgcomfyui-electron\resources\uv\win\uv.exe" set "UV_EXE=%LOCALAPPDATA%\Programs\@comfyorgcomfyui-electron\resources\uv\win\uv.exe"

if defined UV_EXE (
    "!UV_EXE!" pip install --python "!PY_EXE!" -r "requirements.txt"
) else (
    "!PY_EXE!" -m pip install -r "requirements.txt"
)
if errorlevel 1 (
    echo.
    echo [ERROR] Dependency installation failed.
    pause
    exit /b 1
)

echo Installing Scratchpad into custom_nodes\scratchpad...
"!PY_EXE!" ".\tools\install_studio.py" --comfy-root "!COMFY_ROOT!"
if errorlevel 1 (
    echo.
    echo [ERROR] Scratchpad installation failed.
    pause
    exit /b 1
)

echo.
echo ==================================================
echo   Scratchpad installed cleanly!
echo   1. Restart ComfyUI Desktop
echo   2. Click "Scratchpad" -^> "Open Scratchpad"
echo   3. Connect your Fal key in Settings
echo ==================================================
echo.
pause
