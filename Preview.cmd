@echo off
cd /d "%~dp0"
python -B tools\preview.py --offline
pause
