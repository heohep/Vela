@echo off
setlocal
python "%~dp0source\refresh.py"
if errorlevel 1 echo Update failed. Your existing copy is unchanged.
pause
