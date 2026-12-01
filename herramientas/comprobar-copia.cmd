@echo off
set "C=%~1"
if "%C%"=="" set "C=%OneDrive%\Codiwork copias"
node "%~dp0recuperar.mjs" comprobar "%C%"
pause
