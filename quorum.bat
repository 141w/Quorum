@echo off
:: Quorum — one-click launcher
:: Usage: quorum [requirement | subcommand]
::   quorum                    -> TUI mode (interactive)
::   quorum "design a system"  -> one-shot
::   quorum repl               -> classic REPL
::   quorum tui                -> explicit TUI mode
::   quorum --help             -> show help

set ROOT=%~dp0

:: --- Find Python with backend dependencies ---
:: The CLI's Python (e.g. pipx) may lack pydantic_settings/crewai etc.
:: Probe candidates in priority order.

set PYTHON_EXE=python

:: Check conda base
if exist "C:\Users\L\miniconda3\python.exe" (
    C:\Users\L\miniconda3\python.exe -c "import pydantic_settings, sqlmodel, uvicorn" >nul 2>&1
    if not errorlevel 1 set PYTHON_EXE=C:\Users\L\miniconda3\python.exe
)

:: Skip frontend for commands that don't need it
if "%1"=="--help" goto :skip_frontend
if "%1"=="--version" goto :skip_frontend
if "%1"=="agents" goto :skip_frontend
if "%1"=="history" goto :skip_frontend
if "%1"=="tokens" goto :skip_frontend

:: Start frontend dev server in background (minimized window)
start /min "Quorum Frontend" cmd /c "cd /d %ROOT%frontend && npm run dev"

:: Wait a moment for frontend to start binding
timeout /t 1 /nobreak >nul

:skip_frontend
:: Launch Quorum CLI (auto-starts backend if not running)
cd /d %ROOT%backend
%PYTHON_EXE% -m cli %*
