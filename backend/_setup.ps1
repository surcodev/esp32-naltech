# Prepara el venv y las dependencias (idempotente). Lo usan run_web.ps1 y run_sim.ps1.
$ErrorActionPreference = "Stop"
$backend = $PSScriptRoot

if (-not (Test-Path "$backend\.venv")) {
    Write-Host "Creando entorno virtual..." -ForegroundColor Cyan
    python -m venv "$backend\.venv"
}
& "$backend\.venv\Scripts\Activate.ps1"

if (-not (Test-Path "$backend\.venv\.deps_ok")) {
    Write-Host "Instalando dependencias..." -ForegroundColor Cyan
    python -m pip install --quiet --upgrade pip
    pip install --quiet -r "$backend\requirements.txt"
    New-Item -ItemType File "$backend\.venv\.deps_ok" | Out-Null
}

if (-not (Test-Path "$backend\.env")) {
    Copy-Item "$backend\.env.example" "$backend\.env"
    Write-Host "Creado backend\.env desde la plantilla. Ajusta tus datos de SQL Server." -ForegroundColor Yellow
}
