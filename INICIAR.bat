@echo off
title Mov Test
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 goto semnode

if exist "node_modules\maplibre-gl" if exist "node_modules\@phosphor-icons\core" goto dados
echo Instalando (so na primeira vez)...
call npm install
if errorlevel 1 goto erro

:dados
if exist "data\rede.json" if exist "public\vendor\icones.js" goto enderecos
echo Baixando linhas e paradas da SPTrans e da EMTU (pode demorar um pouco)...
call npm run build
if errorlevel 1 goto erro

:enderecos
if exist "data\enderecos.json" goto locais
call npm run enderecos

:locais
if exist "data\locais.json" goto token
call npm run locais

:token
if exist "apilib.txt" goto iniciar
if exist "token.txt" goto iniciar
if exist ".env" goto iniciar
echo Sem chaves por enquanto: o app abre sem rastreamento. Cole as chaves no proprio site.

:iniciar
echo.
echo Deixe esta janela aberta enquanto usa o app.
start "" cmd /c "timeout /t 2 >nul & start http://localhost:3000"
node server.mjs
goto fim

:semnode
echo Falta instalar o Node.js. Baixe a versao LTS em https://nodejs.org, instale e abra este arquivo de novo.
goto fim

:erro
echo.
echo Algo deu errado. Tire um print desta janela e mande no chat.

:fim
pause
