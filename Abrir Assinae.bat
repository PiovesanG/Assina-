@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

title Assinaê - Servidor Local

echo ============================================
echo   Assinaê — Assinatura Digital de PDF (A1)
echo ============================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [Erro] Node.js não encontrado no sistema.
  echo Baixe e instale a versão LTS em: https://nodejs.org/
  echo.
  pause
  exit /b 1
)

where npm >nul 2>&1
if errorlevel 1 (
  echo [Erro] npm não encontrado no sistema.
  echo Baixe e instale o Node.js LTS em: https://nodejs.org/
  echo.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [1/3] Instalando dependências do projeto...
  call npm install
  if errorlevel 1 (
    echo [Aviso] Tentando instalação compatível (--legacy-peer-deps)...
    call npm install --legacy-peer-deps
    if errorlevel 1 (
      echo.
      echo [Erro] Falha ao instalar dependências.
      pause
      exit /b 1
    )
  )
) else (
  echo [1/3] Dependências já instaladas.
)

if not exist ".env" (
  if exist ".env.example" (
    copy ".env.example" ".env" >nul
  )
)

echo [2/3] Preparando abertura do navegador em http://localhost:3000 ...
start "" /b node -e "const http=require('http'),{exec}=require('child_process');let n=0;const t=setInterval(()=>{n++;const r=http.get('http://127.0.0.1:3000/',res=>{res.resume();clearInterval(t);exec('start \"\" \"http://localhost:3000\"');});r.on('error',()=>{if(n>60)clearInterval(t);});},500);"

echo [3/3] Iniciando servidor local do Assinaê na porta 3000...
echo       Mantenha esta janela aberta enquanto usa o programa (Ctrl+C para encerrar).
echo.
call npm run dev
if errorlevel 1 (
  echo.
  echo [Erro] O servidor foi encerrado com erro.
  pause
  exit /b 1
)
