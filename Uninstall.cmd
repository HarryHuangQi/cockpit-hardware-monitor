@echo off
cd /d "%~dp0"
python -B tools\release.py uninstall
if errorlevel 1 echo Operation failed
pause
