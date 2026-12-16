# Crea los accesos directos en el Escritorio, Menú Inicio e Inicio automático de Windows (shell:startup)
$RootDir      = Split-Path $PSScriptRoot -Parent
$StartPs1     = Join-Path $RootDir "start.ps1"
$IcoPath      = Join-Path $RootDir "assets\ai-usage.ico"
$DesktopLnk   = Join-Path ([Environment]::GetFolderPath('Desktop')) "AI Usage Widgets.lnk"
$StartMenuLnk = Join-Path ([Environment]::GetFolderPath('Programs')) "AI Usage Widgets.lnk"
$StartupLnk   = Join-Path ([Environment]::GetFolderPath('Startup')) "AI Usage Widgets.lnk"

$wsh = New-Object -ComObject WScript.Shell

foreach ($target in @(
  @{ Path = $DesktopLnk;   Args = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$StartPs1`"";            Desc = "Abrir AI Usage Widgets (Dashboard + Widget Flotante + Bandeja)" },
  @{ Path = $StartMenuLnk; Args = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$StartPs1`"";            Desc = "Abrir AI Usage Widgets (Dashboard + Widget Flotante + Bandeja)" },
  @{ Path = $StartupLnk;   Args = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$StartPs1`" -NoBrowser"; Desc = "AI Usage Widgets - Inicio automático en segundo plano" }
)) {
  $sc = $wsh.CreateShortcut($target.Path)
  $sc.TargetPath       = "powershell.exe"
  $sc.Arguments        = $target.Args
  $sc.WorkingDirectory = $RootDir
  $sc.WindowStyle      = 7
  if (Test-Path $IcoPath) { $sc.IconLocation = "$IcoPath,0" }
  $sc.Description      = $target.Desc
  $sc.Save()
  Write-Host "Acceso directo creado: $($target.Path)"
}
