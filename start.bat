@echo off
setlocal

echo ============================================
echo   Quorum - One-Click Launch
echo ============================================
echo.

set "BACKEND_HOST=127.0.0.1"
set "BACKEND_PORT=18473"
set "CONDA_ENV=multi-agent-os"
set "PROJECT_ROOT=%~dp0"

echo [1/3] Activating conda env: %CONDA_ENV%
call "%USERPROFILE%\miniconda3\Scripts\activate.bat" %CONDA_ENV%
if errorlevel 1 (
    echo ERROR: Cannot activate conda env "%CONDA_ENV%"
    pause
    exit /b 1
)
echo       OK
python --version

echo.
echo [2/3] Starting backend on %BACKEND_HOST%:%BACKEND_PORT%...

set "SERVE_STATIC=1"
set "STATIC_DIR=%PROJECT_ROOT%frontend\dist"
set "FRONTEND_URL=http://%BACKEND_HOST%:%BACKEND_PORT%"
set "QUORUM_NO_BROWSER=1"

cd /d "%PROJECT_ROOT%backend"

REM Write a helper script for the backend process
set "BACKEND_SCRIPT=%TEMP%\quorum-backend.bat"
(
    echo @echo off
    echo call "%%USERPROFILE%%\miniconda3\Scripts\activate.bat" %CONDA_ENV%
    echo cd /d "%PROJECT_ROOT%backend"
    echo set "SERVE_STATIC=1"
    echo set "STATIC_DIR=%PROJECT_ROOT%frontend\dist"
    echo set "FRONTEND_URL=http://%BACKEND_HOST%:%BACKEND_PORT%"
    echo set "QUORUM_NO_BROWSER=1"
    echo python -m uvicorn main:app --host %BACKEND_HOST% --port %BACKEND_PORT% --log-level info
) > "%BACKEND_SCRIPT%"

start "Quorum Backend" /min cmd /c "%BACKEND_SCRIPT%"

echo.
echo [3/3] Waiting for backend to be ready...
set "URL=http://%BACKEND_HOST%:%BACKEND_PORT%"
set /a ATTEMPTS=0

:WAIT_LOOP
set /a ATTEMPTS+=1
if %ATTEMPTS% gtr 60 (
    echo ERROR: Backend did not start in 30 seconds.
    pause
    exit /b 1
)
curl -s %URL%/health >nul 2>&1
if errorlevel 1 (
    timeout /t 1 /nobreak >nul
    goto WAIT_LOOP
)

echo       Backend is ready!
echo.
echo ============================================
echo   Quorum is running at %URL%
echo   Opening browser...
echo ============================================
echo.

start "" "%URL%"

:KEEP_ALIVE
timeout /t 5 /nobreak >nul
goto KEEP_ALIVE

endlocal