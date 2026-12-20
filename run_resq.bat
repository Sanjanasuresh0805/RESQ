@echo off
title RESQ server
cd /d "%~dp0backend"
if not exist .venv (
  echo Creating virtual environment...
  python -m venv .venv || (echo Python 3.11+ is required. & pause & exit /b 1)
)
call .venv\Scripts\activate.bat
echo Installing requirements...
pip install -q -r requirements.txt
start "" http://127.0.0.1:8000
python -m uvicorn app.main:app --port 8000
pause
