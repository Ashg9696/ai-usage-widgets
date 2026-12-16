param(
  [switch]$NoBrowser,
  [switch]$NoFloating,
  [switch]$NoTray
)

$root = $PSScriptRoot
$url = 'http://127.0.0.1:7420'

# 1. Asegura que el recolector esté corriendo
try { Invoke-WebRequest "$url/api/status" -UseBasicParsing -TimeoutSec 1 | Out-Null; $running = $true } catch { $running = $false }
if (-not $running) {
  Start-Process -WindowStyle Hidden -FilePath node -ArgumentList '--disable-warning=ExperimentalWarning', "`"$root\src\server.js`"" -WorkingDirectory $root
  Start-Sleep -Seconds 2
}

# 2. Si Rainmeter está instalado, sincroniza la skin en Documents\Rainmeter\Skins\AIUsage
$rmSkins = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Rainmeter\Skins'
if (Test-Path $rmSkins) {
  $dest = Join-Path $rmSkins 'AIUsage'
  $item = Get-Item $dest -ErrorAction SilentlyContinue
  if (-not $item) {
    New-Item -ItemType Junction -Path $dest -Target "$root\rainmeter\AIUsage" -ErrorAction SilentlyContinue | Out-Null
  } elseif (-not ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    Copy-Item "$root\rainmeter\AIUsage\*" $dest -Force -ErrorAction SilentlyContinue
  }
}

# 3. Lanza el widget flotante de escritorio (si no está corriendo)
if (-not $NoFloating) {
  $fl = Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like '*floating-widget.ps1*' }
  if (-not $fl) {
    Start-Process -WindowStyle Hidden -FilePath powershell -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$root\widgets\floating-widget.ps1`""
  }
}

# 4. Lanza el ícono en la bandeja del sistema (si no está corriendo)
if (-not $NoTray) {
  $tr = Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like '*tray-widget.ps1*' }
  if (-not $tr) {
    Start-Process -WindowStyle Hidden -FilePath powershell -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$root\widgets\tray-widget.ps1`""
  }
}

# 5. Abre el dashboard web
if (-not $NoBrowser) {
  Start-Process $url
}
