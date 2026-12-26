# Levanta el dashboard web (lee SQL Server que llena Optix).  Uso:  .\start.ps1
# La maquina la simula Optix (NetLogic SimuladorMezcladora), no este proceso.
$raiz = $PSScriptRoot
Start-Process powershell -ArgumentList "-NoExit","-File","`"$raiz\run_web.ps1`""
Write-Host "Dashboard iniciado. Abre http://localhost:8000" -ForegroundColor Green
