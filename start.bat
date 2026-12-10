@echo off
setlocal EnableExtensions
cd /d "%~dp0"

title TechFernandes - Portal Minecraft AI Guild (1 a 5 Agentes)

set "VENV_PY=.venv\Scripts\python.exe"

if exist "%VENV_PY%" goto :check_deps

echo [Portal] Preparando ambiente virtual Python (.venv) no Windows...
where py >nul 2>nul
if %ERRORLEVEL% EQU 0 (
    py -3 -m venv .venv
) else (
    where python >nul 2>nul
    if %ERRORLEVEL% NEQ 0 (
        echo ERRO: Python 3.10+ nao encontrado no Windows.
        echo Instale em https://www.python.org/downloads/ marcando "Add Python to PATH" ou rode: winget install Python.Python.3.11
        pause
        exit /b 1
    )
    python -m venv .venv
)

if not exist "%VENV_PY%" (
    echo ERRO: Falha ao criar o ambiente .venv. Verifique sua instalacao do Python.
    pause
    exit /b 1
)

"%VENV_PY%" -m pip install --upgrade pip >nul 2>nul
"%VENV_PY%" -m pip install -r requirements.txt
if %ERRORLEVEL% NEQ 0 (
    echo [Portal] Instalando pacote essencial leve do Portal...
    "%VENV_PY%" -m pip install PyYAML python-dotenv requests rcon
)

:check_deps
"%VENV_PY%" -c "import yaml, dotenv, rcon, requests" >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
    "%VENV_PY%" -m pip install PyYAML python-dotenv requests rcon
)

"%VENV_PY%" -m orchestrator.portal %*
if %ERRORLEVEL% NEQ 0 (
    echo.
    echo [Portal] Encerrado com codigo de erro %ERRORLEVEL%.
    pause
)
endlocal
