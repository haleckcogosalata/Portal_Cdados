@echo off
cd /d "%~dp0"

rem Uso: iniciar.bat          -> liga o robo de coleta (outra janela) e o portal
rem      iniciar.bat robo     -> liga so o robo (usado internamente pela outra janela)
if /i "%~1"=="robo" goto :robo

title Portal CDADOS

set PORTA=5290

where node >nul 2>nul
if errorlevel 1 (
  echo [ERRO] Node.js nao encontrado. Instale a versao 22 ou superior em https://nodejs.org
  pause
  exit /b 1
)

where pnpm >nul 2>nul
if errorlevel 1 (
  echo pnpm nao encontrado. Instalando com npm...
  call npm install -g pnpm
  where pnpm >nul 2>nul
  if errorlevel 1 (
    echo [ERRO] Nao foi possivel instalar o pnpm. Instale manualmente: npm install -g pnpm
    echo        Se acabou de instalar, feche e abra este arquivo de novo para atualizar o PATH.
    pause
    exit /b 1
  )
)

if not exist ".env" (
  echo [ERRO] Arquivo .env nao encontrado na raiz do projeto.
  echo        Copie .env.example para .env e preencha as chaves e senhas.
  pause
  exit /b 1
)

netstat -ano | findstr /R /C:":%PORTA% .*LISTENING" >nul
if not errorlevel 1 (
  echo [AVISO] A porta %PORTA% ja esta em uso. Provavelmente o portal ja esta rodando.
  echo         Abrindo http://localhost:%PORTA% no navegador.
  start "" http://localhost:%PORTA%
  pause
  exit /b 0
)

if not exist "node_modules" (
  echo Instalando dependencias pela primeira vez...
  call pnpm install
  if errorlevel 1 (
    echo [ERRO] Falha ao instalar dependencias.
    pause
    exit /b 1
  )
)

rem Liga o robo de coleta em outra janela, se ainda nao estiver rodando.
powershell -NoProfile -Command "if (Get-CimInstance Win32_Process -Filter \"Name='python.exe'\" | Where-Object { $_.CommandLine -like '*worker.py*' }) { exit 0 } else { exit 1 }"
if errorlevel 1 (
  start "Robo CDADOS" "%~f0" robo
) else (
  echo O robo de coleta ja esta rodando.
)

echo Iniciando o Portal CDADOS em http://localhost:%PORTA%
echo Para encerrar, feche esta janela ou pressione Ctrl+C.
echo.

rem Abre o navegador depois de alguns segundos, quando o servidor ja subiu.
start "" /b cmd /c "timeout /t 4 /nobreak >nul & start "" http://localhost:%PORTA%"

call pnpm dev

echo.
echo O servidor foi encerrado.
pause
exit /b 0

:robo
title Robo CDADOS (coleta)

rem Prefere o launcher "py"; o "python" do Windows pode ser so um atalho da Microsoft Store.
set PY=py
py -c "pass" >nul 2>nul
if errorlevel 1 (
  set PY=python
  python -c "pass" >nul 2>nul
  if errorlevel 1 (
    echo [ERRO] Python nao encontrado. Instale o Python 3.11 ou superior em https://www.python.org
    pause
    exit /b 1
  )
)

if not exist ".env" (
  echo [ERRO] Arquivo .env nao encontrado na raiz do projeto.
  echo        Copie .env.example para .env e preencha as chaves e senhas.
  pause
  exit /b 1
)

rem "from supabase import create_client" de proposito: so "import supabase" passa com a pasta supabase/ do projeto.
%PY% -c "import playwright, openpyxl; from supabase import create_client" >nul 2>nul
if errorlevel 1 (
  echo Instalando as bibliotecas do robo pela primeira vez...
  %PY% -m pip install -r requirements.txt
  %PY% -m playwright install chromium
)

echo Robo de coleta ligado. Deixe esta janela aberta enquanto for coletar pela web.
echo.
%PY% worker.py

echo.
echo O robo foi encerrado.
pause
exit /b 0
