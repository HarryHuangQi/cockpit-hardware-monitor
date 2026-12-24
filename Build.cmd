@echo off
cd /d "%~dp0"
python -B tools\release.py build
if errorlevel 1 echo Operation failed
pause
