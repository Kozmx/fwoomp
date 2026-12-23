@echo off
rem Double-click to install (first time only) and start Fwoomp.
cd /d "%~dp0"
if exist .venv\Scripts\fwoomp.exe goto start
where py >nul 2>nul && (py -3 -m venv .venv) || (python -m venv .venv)
if errorlevel 1 (
  echo Python 3.10 or newer is needed: https://www.python.org/downloads/
  pause
  exit /b 1
)
.venv\Scripts\python -m pip install --quiet -e ".[desktop]"
if errorlevel 1 (
  echo The install failed. The message above says why.
  pause
  exit /b 1
)
:start
.venv\Scripts\fwoomp.exe %*
if errorlevel 1 pause
