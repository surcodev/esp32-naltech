# Proceso 1/2: servidor web + dashboard.  Uso:  .\run_web.ps1
$ErrorActionPreference = "Stop"
$backend = Join-Path $PSScriptRoot "backend"
Set-Location $backend
& "$backend\_setup.ps1"
Write-Host "Dashboard en http://localhost:8000  (abre esto en el navegador)" -ForegroundColor Green
uvicorn web:app --host 0.0.0.0 --port 8000
