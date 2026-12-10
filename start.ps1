<#
.SYNOPSIS
  Inicializador rápido do Portal Interativo no Windows PowerShell.
.EXAMPLE
  .\start.ps1
  .\start.ps1 --cli
#>
$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

$VenvPy = Join-Path $PSScriptRoot ".venv\Scripts\python.exe"

if (-not (Test-Path $VenvPy)) {
    Write-Host "[Portal] Preparando ambiente Python (.venv) no Windows..." -ForegroundColor Cyan
    if (Get-Command py -ErrorAction SilentlyContinue) {
        & py -3 -m venv .venv
    } elseif (Get-Command python -ErrorAction SilentlyContinue) {
        & python -m venv .venv
    } else {
        Write-Host "ERRO: Python 3.10+ não encontrado. Instale em https://www.python.org/downloads/ ou rode: winget install Python.Python.3.11" -ForegroundColor Red
        exit 1
    }

    & $VenvPy -m pip install --upgrade pip | Out-Null
    & $VenvPy -m pip install -r requirements.txt
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[Portal] Aplicando instalação rápida das dependências essenciais do Portal..." -ForegroundColor Yellow
        & $VenvPy -m pip install PyYAML python-dotenv requests rcon
    }
}

& $VenvPy -c "import yaml, dotenv, rcon, requests" 2>$null
if ($LASTEXITCODE -ne 0) {
    & $VenvPy -m pip install PyYAML python-dotenv requests rcon
}

& $VenvPy -m orchestrator.portal @args
