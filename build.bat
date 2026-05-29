@echo off
setlocal

echo ============================================
echo   Quorum Desktop Build
echo ============================================

:: 0. Find Python with deps
set "PYTHON_EXE="
if exist "%USERPROFILE%\miniconda3\python.exe" (
    set "PYTHON_EXE=%USERPROFILE%\miniconda3\python.exe"
)
if "%PYTHON_EXE%"=="" set "PYTHON_EXE=python"

:: 1. Build frontend
echo.
echo [1/4] Building frontend...
cd /d "%~dp0frontend"
call npm run build
if errorlevel 1 (
    echo ERROR: Frontend build failed
    exit /b 1
)

:: 2. Create build venv + PyInstaller
echo.
echo [2/4] Building backend exe...
cd /d "%~dp0backend"
if exist build_venv rmdir /s /q build_venv
"%PYTHON_EXE%" -m venv build_venv
call build_venv\Scripts\pip.exe install -e . --quiet
call build_venv\Scripts\pip.exe install pyinstaller --quiet
:: 确保 data/sessions 目录存在
if not exist data\sessions mkdir data\sessions
call build_venv\Scripts\python.exe -m PyInstaller quorum.spec --clean -y --distpath dist
if errorlevel 1 (
    echo ERROR: PyInstaller build failed
    exit /b 1
)
rmdir /s /q build_venv

:: 3. Install desktop deps
echo.
echo [3/4] Installing desktop dependencies...
cd /d "%~dp0desktop"
call npm install
if errorlevel 1 (
    echo ERROR: npm install failed
    exit /b 1
)

:: 4. Build Electron app
echo.
echo [4/4] Building desktop app...
call npx electron-builder --win
if errorlevel 1 (
    echo ERROR: electron-builder failed
    exit /b 1
)

echo.
echo ============================================
echo   Build complete!
echo   Output: desktop\dist\
echo ============================================

endlocal
