@echo off
cd /d "%~dp0"
python -B tools\release.py install
if errorlevel 1 echo Operation failed
pause
