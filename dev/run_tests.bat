@echo off
title The Ferryman's Due -- balance harness
echo.
echo    BALANCE HARNESS  --  drives the exact engine the game ships with
echo    -----------------------------------------------------------------
where node >nul 2>nul
if errorlevel 1 (
  echo    [!] Node.js is needed for the TEST harness only -- the game
  echo        itself needs nothing. Grab it free at https://nodejs.org
  echo        then double-click this again.
  echo.
  pause
  exit /b 1
)
echo.
echo    [1/2] Scripted smoke playthrough (seed 7):
echo.
node "%~dp0sim.js" smoke 7
echo.
echo    [2/2] Monte-Carlo balance table (N=800 full runs per policy):
echo.
node "%~dp0sim.js" mc 800
echo.
pause
