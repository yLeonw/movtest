@echo off
title Colocar token
cd /d "%~dp0"
if not exist "token.txt" type nul > "token.txt"
echo Vai abrir o Bloco de Notas.
echo  1. Apague o que estiver la e cole o token (Ctrl+V)
echo  2. Salve (Ctrl+S) e feche o Bloco de Notas
echo  3. Volte nesta janela e aperte uma tecla
start "" notepad "token.txt"
echo.
pause
echo.
node scripts\testar-token.mjs
echo.
pause
