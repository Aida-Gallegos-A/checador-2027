# Instala la copia externa diaria en esta computadora. Se ejecuta con instalar-copia.cmd (doble clic).
param([string]$Conexion, [string]$Carpeta)
$ErrorActionPreference = 'Stop'
try {
  $node = (Get-Command node -ErrorAction SilentlyContinue).Source
  if (-not $node) { throw 'Falta Node.js. Instalalo desde https://nodejs.org y vuelve a intentarlo.' }

  if (-not $Conexion) {
    $desc = (New-Object -ComObject Shell.Application).NameSpace('shell:Downloads').Self.Path
    $f = Get-ChildItem $desc -Filter 'codiwork-conexion*.json' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $f) { throw "No encontre codiwork-conexion.json en $desc. Descargalo desde la plataforma, en Copia externa." }
    $Conexion = $f.FullName
  }
  $c = Get-Content -Raw -Encoding UTF8 $Conexion | ConvertFrom-Json
  if (-not $c.url -or -not $c.token) { throw 'El archivo de conexion no es valido.' }
  if (-not $Carpeta) {
    if (-not $env:OneDrive) { throw 'No encontre OneDrive. Ejecuta: instalar-copia.cmd -Carpeta "D:\Codiwork copias"' }
    $Carpeta = Join-Path $env:OneDrive 'Codiwork copias'
  }

  # Fuera de OneDrive y solo para este usuario.
  $dir = Join-Path $env:LOCALAPPDATA 'Codiwork'
  New-Item -ItemType Directory -Force $dir | Out-Null
  $destino = Join-Path $dir 'conexion.json'
  $json = [ordered]@{ url = $c.url; token = $c.token; carpeta = $Carpeta } | ConvertTo-Json
  [IO.File]::WriteAllText($destino, $json, (New-Object Text.UTF8Encoding $false))
  $yo = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  icacls $destino /inheritance:r /grant:r "*${yo}:F" | Out-Null
  Copy-Item (Join-Path $PSScriptRoot 'copia-externa.mjs') (Join-Path $dir 'copia-externa.mjs') -Force

  Write-Host "Haciendo la primera copia en $Carpeta ..."
  & $node (Join-Path $dir 'copia-externa.mjs')
  if ($LASTEXITCODE -ne 0) { throw 'La primera copia no termino bien. No se instalo la tarea.' }

  $accion = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument "--headless `"$node`" `"$(Join-Path $dir 'copia-externa.mjs')`"" -WorkingDirectory $dir
  $diario = New-ScheduledTaskTrigger -Daily -At 10:00
  $op = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RunOnlyIfNetworkAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 2)
  Register-ScheduledTask -TaskName 'Codiwork copia externa' -Action $accion -Trigger $diario -Settings $op -Description 'Baja la copia cifrada de Codiwork' -Force | Out-Null
  Remove-Item $Conexion -Force
  Write-Host ''
  Write-Host 'LISTO. Se copiara todos los dias a las 10:00, o al encender la computadora si estaba apagada.' -ForegroundColor Green
  Write-Host 'Ahora comprueba tu frase con comprobar-copia.cmd.'
} catch {
  Write-Host ''
  Write-Host "No se pudo: $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
