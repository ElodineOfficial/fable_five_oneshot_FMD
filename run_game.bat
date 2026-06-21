@echo off
title The Ferryman's Due
echo.
echo    THE FERRYMAN'S DUE  --  a small night-river RPG
echo    ------------------------------------------------
echo    Opening the game in your default browser...
echo.
echo    (No installs, no downloads: the whole game is the
echo     game\ folder, and any browser can run it.)
echo.
if not exist "%~dp0game\index.html" (
  echo    [!] Can't find game\index.html next to this script.
  echo        Keep run_game.bat inside the FerrymansDue folder
  echo        ^(extract the whole zip, then double-click me^).
  echo.
  pause
  exit /b 1
)
start "" "%~dp0game\index.html"
exit /b 0
