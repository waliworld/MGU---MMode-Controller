@echo off
rem TBW M Setup - PC tool. Needs Python 3 (python.org; tick "Add python.exe to PATH") and the Windows OpenSSH client.
cd /d "%~dp0"
where py >nul 2>nul && (py -3 tbw_msetup_pc.py & goto :end)
where python >nul 2>nul && (python tbw_msetup_pc.py & goto :end)
echo Python 3 was not found. Install it from https://www.python.org/downloads/ and tick "Add python.exe to PATH".
pause
:end
if errorlevel 1 pause
